import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareDecision } from "./exec-review-plan";
import { startQueued } from "./exec-review-finish";
import { startJudge } from "./exec-review-judge";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";
import { appendManagerLog } from "./manager-log";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const limit = (usd: number) => () => ({ manager: { dailyBudgetUsd: usd } });
const spent = (usd: number) =>
  appendManagerLog(
    {
      ts: "2026-10-26T01:00:00.000Z",
      kind: "decision",
      repo: e.repoName,
      slug: "other",
      decision: { decisionId: "plan-old", costUsd: usd },
    } as never,
    { home: e.repoHome },
  );
const logged = (id: string, slug: string) =>
  appendManagerLog(
    {
      ts: "2026-10-26T01:00:00.000Z",
      kind: "decision",
      repo: e.repoName,
      slug,
      decision: { decisionId: id, costUsd: 0 },
    } as never,
    { home: e.repoHome },
  );
const judgeCost = (id: string, costUsd: number | null) =>
  fs.writeFileSync(
    path.join(e.repoHome, "decisions", id, "judge.json"),
    JSON.stringify({
      exitCode: 0,
      costUsd,
      ms: 1,
      verdictReturned: true,
      timedOut: false,
    }),
  );

describe("the daily limit counts the call that is starting", () => {
  it("refuses at the gate when $2.99 of $3 is spent, and blocks a queued decision at the claim", () => {
    spent(2.99);
    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      e.deps({ readConfig: limit(3) }),
    );
    expect(r).toMatchObject({ state: "refused", failed: "budget-reached" });

    e.seed({ id: "plan-q" });
    expect(
      startJudge(e.repoHome, "plan-q", e.deps({ readConfig: limit(3) })),
    ).toEqual({
      kind: "blocked",
      blockedBy: "budget",
    });
  });

  it("starts the first call when $0 of $3 is spent", () => {
    e.seed({ id: "plan-q" });
    expect(
      startJudge(e.repoHome, "plan-q", e.deps({ readConfig: limit(3) })).kind,
    ).toBe("started");
  });

  it("does not refuse at the gate for a call already running, and holds the new one at the claim", () => {
    e.addPipeline("other", {}, planWith(["src/other.ts"]));
    e.seed({ id: "plan-run", slug: "other", state: "running", pid: 100 });
    e.alive.add(100);
    const deps = e.deps({ readConfig: limit(5) });

    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      deps,
    );

    expect(r).toMatchObject({ state: "queued", blockedBy: "budget" });
  });

  it("refuses a queued decision once its running neighbour lands and today's spend leaves no room", () => {
    e.seed({ id: "plan-q" });
    spent(2.5);

    startQueued(e.repoHome, e.deps({ readConfig: limit(5) }));

    expect(
      JSON.parse(
        fs.readFileSync(
          path.join(e.repoHome, "decisions", "plan-q", "meta.json"),
          "utf8",
        ),
      ).state,
    ).toBe("refused");
  });
});

describe("a landed decision whose line is not logged yet", () => {
  const room = limit(5);

  it("is reserved at $3 and blocks a start with room for one call, until its line is logged", () => {
    e.addPipeline("other", {}, planWith(["src/other.ts"]));
    e.seed({ id: "plan-l", slug: "other", state: "landed" });
    e.seed({ id: "plan-q" });
    const deps = () => e.deps({ readConfig: room });

    expect(startJudge(e.repoHome, "plan-q", deps())).toEqual({
      kind: "blocked",
      blockedBy: "budget",
    });

    logged("plan-l", "other");
    expect(startJudge(e.repoHome, "plan-q", deps()).kind).toBe("started");
  });

  it("is reserved at the cost its judge.json records when it has one", () => {
    e.addPipeline("other", {}, planWith(["src/other.ts"]));
    e.seed({ id: "plan-l", slug: "other", state: "landed" });
    e.seed({ id: "plan-q" });
    judgeCost("plan-l", 0.5);

    expect(
      startJudge(e.repoHome, "plan-q", e.deps({ readConfig: room })).kind,
    ).toBe("started");
  });
});
