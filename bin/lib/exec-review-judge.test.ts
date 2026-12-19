import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readDecisionMeta,
  updateDecisionMeta,
  type DecisionMeta,
} from "./decision-store";
import { finishDecision } from "./exec-review-finish";
import {
  canStart,
  isStale,
  MAX_CONCURRENT_JUDGMENTS,
  runJudge,
  startJudge,
} from "./exec-review-judge";
import { prepareDecision } from "./exec-review-plan";
import { withFinishLock } from "./exec-review-reap";
import {
  firstQuestions,
  goodVerdict,
  makeEnv,
  type Env,
} from "./exec-review-test-deps";
import { readManagerLog } from "./manager-log";
import { dailySpendUsd } from "./manager-spend";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const meta = (over: Partial<DecisionMeta>): DecisionMeta => ({
  id: "plan-x",
  repo: "myrepo",
  slug: "s",
  kind: "plan",
  pauseKey: "plan-approval",
  stamp: "st",
  state: "queued",
  createdAt: "2026-10-26T00:00:10.000Z",
  taskPaths: [],
  evidenceKey: "k",
  ...over,
});
const file = (id: string, name: string) =>
  path.join(e.repoHome, "decisions", id, name);

describe("canStart", () => {
  it("blocks a fifth concurrent decision with slots", () => {
    const all = Array.from({ length: MAX_CONCURRENT_JUDGMENTS }, (_, i) =>
      meta({ id: `r${i}`, state: "running", taskPaths: [`d${i}/a.ts`] }),
    );
    const mine = meta({ taskPaths: ["z/a.ts"] });
    expect(canStart(mine, [...all, mine])).toEqual({
      ok: false,
      blockedBy: "slots",
    });
  });

  it("blocks one that shares a file with a running decision, by that decision's id", () => {
    const run = meta({ id: "run", state: "running", taskPaths: ["a/x.ts"] });
    const mine = meta({ taskPaths: ["a/x.ts", "b/y.ts"] });
    expect(canStart(mine, [run, mine])).toEqual({
      ok: false,
      blockedBy: "run",
    });
  });

  it("starts one that shares only a directory with a running decision", () => {
    const run = meta({ id: "run", state: "running", taskPaths: ["a/x.ts"] });
    const mine = meta({ taskPaths: ["a/other.ts"] });
    expect(canStart(mine, [run, mine])).toEqual({ ok: true });
  });

  it("blocks behind a landed-not-finished and an earlier queued decision that share a file", () => {
    const landed = meta({ id: "l", state: "landed", taskPaths: ["a/x.ts"] });
    const early = meta({
      id: "q0",
      createdAt: "2026-10-26T00:00:01.000Z",
      taskPaths: ["a/x.ts"],
    });
    const mine = meta({ taskPaths: ["a/x.ts"] });
    expect(canStart(mine, [landed, mine])).toMatchObject({ blockedBy: "l" });
    expect(canStart(mine, [early, mine])).toMatchObject({ blockedBy: "q0" });
    expect(canStart(early, [early, mine])).toEqual({ ok: true });
  });

  it("does not wait on a finished decision", () => {
    const done = meta({ id: "f", state: "finished", taskPaths: ["a/x.ts"] });
    expect(canStart(meta({ taskPaths: ["a/x.ts"] }), [done])).toEqual({
      ok: true,
    });
  });
});

describe("startJudge", () => {
  it("spawns the registered detached judge with the contract argv and records the pid", () => {
    const m = e.seed({ id: "plan-1" });
    const pid = startJudge(e.repoHome, m.id, e.deps());
    const dir = path.join(e.repoHome, "decisions", m.id);
    expect(pid).toEqual({ kind: "started", pid: 4242 });
    expect(e.spawns[0]).toEqual([
      "flow-spawn",
      "--detach",
      "--class",
      "default",
      "--slug",
      "feat",
      "--stdout",
      `${dir}/judge.out`,
      "--stderr",
      `${dir}/judge.err`,
      "--cwd",
      e.wt,
      "--",
      "flow-exec-review",
      "judge",
      "--repo",
      "myrepo",
      "--decision",
      "plan-1",
    ]);
    expect(readDecisionMeta(e.repoHome, m.id)).toMatchObject({
      state: "running",
      pid: 4242,
    });
  });

  it("never starts a finished decision again", () => {
    const m = e.seed({ id: "plan-1", state: "finished" });
    expect(startJudge(e.repoHome, m.id, e.deps())).toEqual({ kind: "lost" });
    expect(e.spawns).toHaveLength(0);
  });
});

describe("runJudge", () => {
  const started = () => {
    const r = prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
    expect(r.state).toBe("started");
    return r.decisionId;
  };

  it("leaves no verdict.json for a reply with no JSON and records a judge.json without one", () => {
    const id = started();
    e.reply = { env: { ran: true, total_cost_usd: 0.4 }, result: "no idea" };

    expect(runJudge(e.repoHome, id, e.deps())).toBe(0);

    expect(fs.existsSync(file(id, "verdict.json"))).toBe(false);
    expect(
      JSON.parse(fs.readFileSync(file(id, "judge.json"), "utf8")),
    ).toMatchObject({
      verdictReturned: false,
      costUsd: 0.4,
      timedOut: false,
    });
    expect(fs.existsSync(file(id, "escalation.md"))).toBe(true);
  });

  it("writes verdict.json for a JSON reply and Finish leaves a prepared message with no second command", () => {
    const id = started();
    e.reply = {
      env: { ran: true, total_cost_usd: 0.5 },
      result: goodVerdict(),
    };

    runJudge(e.repoHome, id, e.deps());

    expect(
      JSON.parse(fs.readFileSync(file(id, "verdict.json"), "utf8")),
    ).toMatchObject({
      decision: "approve",
    });
    expect(fs.existsSync(file(id, "message.md"))).toBe(true);
    expect(readDecisionMeta(e.repoHome, id)?.state).toBe("finished");
  });

  it("makes one read-only call in the worktree with the repo home added and the packet as its prompt", () => {
    const id = started();
    e.reply = { env: { ran: true }, result: goodVerdict() };

    runJudge(e.repoHome, id, e.deps());

    expect(e.calls).toHaveLength(1);
    const [call] = e.calls;
    const at = (f: string) => call.argv[call.argv.indexOf(f) + 1];
    expect(call.cwd).toBe(e.wt);
    expect(at("--add-dir")).toBe(e.repoHome);
    expect(at("--allowed-tools")).toBe("Read,Grep,Glob");
    expect(at("--prompt-file")).toBe(file(id, "packet.md"));
  });

  it("runs a first-questions judge in the repo checkout when the pipeline has no worktree", () => {
    firstQuestions(e);
    const r = prepareDecision({ slug: "feat", kind: "interview" }, e.deps());
    if (r.state !== "started") throw new Error(`not started: ${r.state}`);
    e.reply = { env: { ran: true }, result: "no idea" };

    runJudge(e.repoHome, r.decisionId, e.deps());

    expect(e.calls[0].cwd).toBe(path.join(e.root, e.repoName));
  });

  it("records a timeout in judge.json", () => {
    const id = started();
    e.reply = { env: { ran: false, skipReason: "claude-timeout" } };
    runJudge(e.repoHome, id, e.deps());
    expect(
      JSON.parse(fs.readFileSync(file(id, "judge.json"), "utf8")),
    ).toMatchObject({
      timedOut: true,
      verdictReturned: false,
    });
  });

  it("writes no file and records its $0.30 once on a decision-cost line when an outside finish ended the decision during the call", () => {
    const id = started();
    e.reply = {
      env: { ran: true, total_cost_usd: 0.3 },
      result: goodVerdict(),
    };
    const before = dailySpendUsd(e.deps().now(), e.repoHome);
    const deps = e.deps({
      spawnHeadless: (argv, opts) => {
        finishDecision({ repo: "myrepo", decisionId: id }, e.deps());
        return e.deps().spawnHeadless(argv, opts);
      },
    });

    runJudge(e.repoHome, id, deps);

    expect(fs.existsSync(file(id, "verdict.json"))).toBe(false);
    const placeholder = JSON.parse(
      fs.readFileSync(file(id, "judge.json"), "utf8"),
    );
    expect(placeholder.note).toContain("ended by hand");
    const lines = readManagerLog({ repo: "myrepo" }, e.repoHome);
    const costs = lines.filter((l) => l.kind === "decision-cost");
    expect(costs).toHaveLength(1);
    expect(costs[0].decision?.costUsd).toBe(0.3);
    expect(lines.filter((l) => l.kind === "decision")).toHaveLength(1);
    expect(dailySpendUsd(e.deps().now(), e.repoHome) - before).toBeCloseTo(0.3);
  });

  it("records no cost line when the ended call cost nothing", () => {
    const id = started();
    e.reply = { env: { ran: true }, result: goodVerdict() };
    const deps = e.deps({
      spawnHeadless: (argv, opts) => {
        updateDecisionMeta(e.repoHome, id, { state: "finished" });
        return e.deps().spawnHeadless(argv, opts);
      },
    });

    runJudge(e.repoHome, id, deps);

    expect(
      readManagerLog({ repo: "myrepo" }, e.repoHome).filter(
        (l) => l.kind === "decision-cost",
      ),
    ).toHaveLength(0);
  });

  it("holds the finish lock while it writes its files, so no outcome can be recorded before they are final", () => {
    const id = started();
    e.reply = {
      env: { ran: true, total_cost_usd: 0.2 },
      result: goodVerdict(),
    };
    const probes: boolean[] = [];
    const deps = e.deps({
      writeFile: (p, c) => {
        if (p === file(id, "verdict.json")) {
          try {
            withFinishLock(e.repoHome, id, () => probes.push(false), {
              timeoutMs: 50,
              pollMs: 10,
            });
          } catch {
            probes.push(true);
          }
        }
        fs.writeFileSync(p, c);
      },
    });

    runJudge(e.repoHome, id, deps);

    expect(probes).toEqual([true]);
    expect(readDecisionMeta(e.repoHome, id)?.state).toBe("finished");
  });

  it("does not call again for a decision already finished", () => {
    const id = started();
    e.reply = { env: { ran: true }, result: goodVerdict() };
    runJudge(e.repoHome, id, e.deps());
    runJudge(e.repoHome, id, e.deps());
    expect(e.calls).toHaveLength(1);
  });
});

describe("isStale", () => {
  const alive = (set: number[]) => (pid: number) => set.includes(pid);
  const t0 = Date.UTC(2026, 9, 26, 0, 0, 0);
  const run = meta({
    state: "running",
    pid: 7,
    startedAt: new Date(t0).toISOString(),
  });

  it("is stale when the process is gone", () => {
    expect(isStale(run, t0 + 1000, alive([]))).toBe(true);
    expect(isStale(run, t0 + 1000, alive([7]))).toBe(false);
  });

  it("is not stale just past the time limit while its process lives, and is stale past three limits (a reused pid)", () => {
    expect(isStale(run, t0 + 541_000, alive([7]))).toBe(false);
    expect(isStale(run, t0 + 3 * 540_000, alive([7]))).toBe(false);
    expect(isStale(run, t0 + 3 * 540_000 + 1000, alive([7]))).toBe(true);
  });

  it("is stale past the call's time limit plus a minute when no process was recorded", () => {
    const noPid = { ...run, pid: undefined };
    expect(isStale(noPid, t0 + 540_000, alive([]))).toBe(false);
    expect(isStale(noPid, t0 + 541_000, alive([]))).toBe(true);
  });

  it("is never stale unless running", () => {
    expect(isStale({ ...run, state: "finished" }, t0 + 9e9, alive([]))).toBe(
      false,
    );
  });
});
