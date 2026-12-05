import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readDecisionMeta,
  transitionDecision,
  updateDecisionMeta,
} from "./decision-store";
import { finishDecision, startQueued } from "./exec-review-finish";
import { runJudge, startJudge } from "./exec-review-judge";
import { prepareDecision } from "./exec-review-plan";
import {
  goodVerdict,
  makeEnv,
  planWith,
  type Env,
} from "./exec-review-test-deps";
import { appendManagerLog } from "./manager-log";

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
    expect(startJudge(e.repoHome, m.id, deps)).toBeNull();
    expect(e.spawns).toHaveLength(0);
  });

  it("never starts a decision that is already running", () => {
    const m = e.seed({ id: "plan-1", state: "running" });
    expect(startJudge(e.repoHome, m.id, e.deps())).toBeNull();
    expect(e.spawns).toHaveLength(0);
  });
});

describe("a judge that outlives its decision", () => {
  it("leaves a decision finished by another process finished and acts on nothing", () => {
    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      e.deps(),
    );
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
          const id = path.basename(path.dirname(p));
          seen = { state: state(id), started: startQueued(e.repoHome, base) };
        }
        base.writeFile(p, c);
      },
    });
    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: true },
      deps,
    );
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
    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      deps,
    );
    expect(during).toEqual([]);
    expect(r.state).toBe("started");
    expect(e.spawns).toHaveLength(1);
  });
});

describe("finishing once", () => {
  it("reports an already-finished decision unchanged and logs nothing twice", () => {
    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      e.deps(),
    );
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

  it("holds a queued decision back when the day's spend has reached the budget", () => {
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
    expect(state("plan-q")).toBe("queued");
    expect(e.spawns).toHaveLength(0);
  });

  it("counts queued decisions as reserved when a new one asks", () => {
    e.seed({ id: "plan-q", slug: "other", state: "queued" });
    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      e.deps({ readConfig: () => ({ manager: { dailyBudgetUsd: 3 } }) }),
    );
    expect(r).toMatchObject({ state: "refused", failed: "budget-reached" });
  });

  it("starts a queued decision when the budget has room", () => {
    e.seed({ id: "plan-q", state: "queued" });
    expect(startQueued(e.repoHome, e.deps({ readConfig: () => cfg }))).toEqual([
      "plan-q",
    ]);
  });
});
