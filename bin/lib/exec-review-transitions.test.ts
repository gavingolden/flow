import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  listDecisions,
  readDecisionMeta,
  transitionDecision,
  updateDecisionMeta,
} from "./decision-store";
import {
  finishDecision,
  startPrepared,
  startQueued,
} from "./exec-review-finish";
import { runJudge, startJudge } from "./exec-review-judge";
import { taskPaths } from "./exec-review-overlap";
import { prepareDecision } from "./exec-review-plan";
import {
  goodVerdict,
  makeEnv,
  planWith,
  type Env,
} from "./exec-review-test-deps";
import { appendManagerLog } from "./manager-log";
import { writeManagerRecord } from "./manager-record";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const state = (id: string) => readDecisionMeta(e.repoHome, id)?.state;

describe("transitionDecision", () => {
  it("writes only from a listed state and leaves the record alone otherwise", () => {
    const m = e.seed({ id: "plan-1", state: "finished" });
    expect(
      transitionDecision(e.repoHome, m.id, ["running"], { state: "landed" }),
    ).toBeNull();
    expect(state(m.id)).toBe("finished");
    expect(
      transitionDecision(e.repoHome, m.id, ["finished"], { pid: 9 }),
    ).toMatchObject({ pid: 9 });
  });
});

describe("two starters racing for one queued decision", () => {
  it("spawns one judge when another process claims it between the read and the claim", () => {
    const m = e.seed({ id: "plan-1" });
    let raced = false;
    const deps = e.deps({
      now: () => {
        if (!raced) {
          raced = true;
          updateDecisionMeta(e.repoHome, m.id, { state: "running" });
        }
        return new Date(Date.UTC(2026, 9, 26, 1, 2, 3));
      },
    });
    expect(startJudge(e.repoHome, m.id, deps)).toEqual({ kind: "lost" });
    expect(e.spawns).toHaveLength(0);
  });

  it("never starts a decision that is already running", () => {
    const m = e.seed({ id: "plan-1", state: "running" });
    expect(startJudge(e.repoHome, m.id, e.deps())).toEqual({ kind: "lost" });
    expect(e.spawns).toHaveLength(0);
  });

  it("leaves the winner's running decision alone when the loser reaches the claim second", () => {
    const m = e.seed({ id: "plan-1" });
    let other: string | null = null;
    const base = e.deps();
    const deps = e.deps({
      writeFile: (p, c) => {
        if (p.endsWith("packet.md") && other === null) {
          other = startPrepared(e.repoHome, m.id, base).state;
        }
        base.writeFile(p, c);
      },
    });
    expect(startPrepared(e.repoHome, m.id, deps)).toMatchObject({
      state: "existing",
    });
    expect(other).toBe("started");
    expect(state(m.id)).toBe("running");
    expect(e.spawns).toHaveLength(1);
    const dir = path.join(e.repoHome, "decisions", m.id);
    expect(fs.existsSync(path.join(dir, "judge.json"))).toBe(false);
  });

  it("still escalates a decision whose spawn fails", () => {
    const m = e.seed({ id: "plan-1" });
    e.spawn.result = null;
    expect(startPrepared(e.repoHome, m.id, e.deps())).toMatchObject({
      state: "escalated",
    });
    expect(state(m.id)).toBe("finished");
  });
});

describe("starters that read the same running count", () => {
  const seedRunning = (n: number) => {
    for (let k = 0; k < n; k++) {
      e.seed({ id: `plan-r${k}`, state: "running", pid: 100 + k });
    }
  };
  const running = () =>
    listDecisions(e.repoHome).filter((d) => d.state === "running").length;

  it("end with at most four running whichever calls the start step directly", () => {
    seedRunning(3);
    e.seed({ id: "plan-q1" });
    e.seed({ id: "plan-q2" });
    expect(startPrepared(e.repoHome, "plan-q1", e.deps()).state).toBe(
      "started",
    );
    expect(startPrepared(e.repoHome, "plan-q2", e.deps())).toMatchObject({
      state: "queued",
      blockedBy: "slots",
    });
    expect(running()).toBe(4);
    expect(e.spawns).toHaveLength(1);
    expect(state("plan-q2")).toBe("queued");
  });

  it("do not start a decision once the day's budget is used up by the other", () => {
    seedRunning(1);
    e.seed({ id: "plan-q1" });
    const deps = e.deps({
      readConfig: () => ({ manager: { dailyBudgetUsd: 3 } }),
    });
    expect(startJudge(e.repoHome, "plan-q1", deps)).toEqual({
      kind: "blocked",
      blockedBy: "budget",
    });
    expect(state("plan-q1")).toBe("queued");
    expect(e.spawns).toHaveLength(0);
  });
});

describe("a judge that outlives its decision", () => {
  it("leaves a decision finished by another process finished and acts on nothing", () => {
    const r = prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
    e.reply.result = goodVerdict();
    const base = e.deps();
    const deps = e.deps({
      spawnHeadless: (argv, opts) => {
        updateDecisionMeta(e.repoHome, r.decisionId, { state: "finished" });
        return base.spawnHeadless(argv, opts);
      },
    });
    expect(runJudge(e.repoHome, r.decisionId, deps)).toBe(0);
    expect(state(r.decisionId)).toBe("finished");
    expect(
      fs.existsSync(
        path.join(e.repoHome, "decisions", r.decisionId, "judge.json"),
      ),
    ).toBe(false);
  });
});

describe("a watch decision", () => {
  it("is not startable while its packet is being written", () => {
    let seen: { state?: string; started: string[] } | null = null;
    const base = e.deps();
    const deps = e.deps({
      writeFile: (p, c) => {
        if (p.endsWith("packet.md") && seen === null) {
          const id = /decisions\/([^/]+)\//.exec(p)?.[1] as string;
          seen = { state: state(id), started: startQueued(e.repoHome, base) };
        }
        base.writeFile(p, c);
      },
    });
    writeManagerRecord(
      {
        version: 2,
        repo: e.repoName,
        repoPath: "/r/myrepo",
        window: `manager-${e.repoName}`,
        mode: "watch",
        startedAt: "2026-10-26T00:00:00.000Z",
        model: "opus",
        effort: "high",
        heartbeatSec: 900,
      },
      e.repoHome,
    );
    const r = prepareDecision({ slug: "feat", kind: "plan" }, deps);
    expect(r.state).toBe("watched");
    expect(seen).toEqual({ state: "watched", started: [] });
    expect(e.spawns).toHaveLength(0);
  });
});

describe("a decision whose snapshot is still being written", () => {
  it("is not started by another process, and starts once Prepare has recorded it", () => {
    e.addPipeline("sib", { phase: "implementing" }, planWith(["src/sib.ts"]));
    let during: string[] | null = null;
    const base = e.deps();
    const deps = e.deps({
      writeFile: (p, c) => {
        if (p.includes("siblings") && during === null) {
          during = startQueued(e.repoHome, base);
        }
        base.writeFile(p, c);
      },
    });
    const r = prepareDecision({ slug: "feat", kind: "plan" }, deps);
    expect(during).toEqual([]);
    expect(r.state).toBe("started");
    expect(e.spawns).toHaveLength(1);
  });
});

describe("finishing once", () => {
  it("reports an already-finished decision unchanged and logs nothing twice", () => {
    const r = prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
    const dir = path.join(e.repoHome, "decisions", r.decisionId);
    fs.writeFileSync(
      path.join(dir, "judge.json"),
      JSON.stringify({
        exitCode: 0,
        costUsd: 0.1,
        ms: 1,
        verdictReturned: false,
        timedOut: false,
      }),
    );
    updateDecisionMeta(e.repoHome, r.decisionId, { state: "landed" });
    const args = { repo: e.repoName, decisionId: r.decisionId };
    const first = finishDecision(args, e.deps());
    const second = finishDecision(args, e.deps());
    expect(first.already).toBeFalsy();
    expect(second).toMatchObject({ already: true, started: [] });
    expect(second.action).toBe(first.action);
    expect(state(r.decisionId)).toBe("finished");
  });
});

describe("the daily budget and the queue", () => {
  const cfg = { manager: { dailyBudgetUsd: 10 } };

  it("refuses a queued decision, with no call, when the day's spend has reached the budget", () => {
    appendManagerLog(
      {
        ts: "2026-10-26T01:00:00.000Z",
        kind: "decision",
        repo: e.repoName,
        slug: "other",
        decision: { costUsd: 10 },
      } as never,
      { home: e.repoHome },
    );
    e.seed({ id: "plan-q", state: "queued" });
    expect(startQueued(e.repoHome, e.deps({ readConfig: () => cfg }))).toEqual(
      [],
    );
    expect(state("plan-q")).toBe("refused");
    expect(e.spawns).toHaveLength(0);
  });

  it("does not refuse a new decision at the gate for the calls ahead of it, and holds it at the claim", () => {
    e.addPipeline("other", {}, planWith(["src/shared.ts"]));
    const files = taskPaths(planWith(["src/shared.ts"]));
    e.seed({
      id: "plan-r",
      slug: "other",
      state: "running",
      pid: 100,
      taskPaths: files,
    });
    e.alive.add(100);
    e.seed({ id: "plan-q", slug: "other", state: "queued", taskPaths: files });
    const r = prepareDecision(
      { slug: "feat", kind: "plan" },
      e.deps({ readConfig: () => ({ manager: { dailyBudgetUsd: 5 } }) }),
    );
    expect(state("plan-q")).toBe("queued");
    expect(r).toMatchObject({ state: "queued", blockedBy: "budget" });
    expect(e.spawns).toHaveLength(0);
  });

  describe("with room for exactly one more call", () => {
    const room = { manager: { dailyBudgetUsd: 3 } };
    const seedTwo = () => {
      e.addPipeline("other", {}, planWith(["src/other.ts"]));
      e.seed({ id: "plan-a" });
      e.seed({ id: "plan-b", slug: "other" });
    };

    it("starts the earlier queued decision and holds the later one for it", () => {
      seedTwo();
      const deps = e.deps({ readConfig: () => room });
      expect(startJudge(e.repoHome, "plan-a", deps).kind).toBe("started");
      expect(startJudge(e.repoHome, "plan-b", deps)).toEqual({
        kind: "blocked",
        blockedBy: "budget",
      });
      expect(state("plan-b")).toBe("queued");
      expect(e.spawns).toHaveLength(1);
    });

    it("still starts exactly one when the later one asks first", () => {
      seedTwo();
      const deps = e.deps({ readConfig: () => room });
      expect(startJudge(e.repoHome, "plan-b", deps)).toEqual({
        kind: "blocked",
        blockedBy: "budget",
      });
      expect(startJudge(e.repoHome, "plan-a", deps).kind).toBe("started");
      expect(e.spawns).toHaveLength(1);
      expect(state("plan-a")).toBe("running");
    });
  });

  it("starts a queued decision when the budget has room", () => {
    e.seed({ id: "plan-q", state: "queued" });
    expect(startQueued(e.repoHome, e.deps({ readConfig: () => cfg }))).toEqual([
      "plan-q",
    ]);
  });
});
