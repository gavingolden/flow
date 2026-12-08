import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDecisionMeta } from "./decision-store";
import { reapStale } from "./exec-review-finish";
import { startJudge } from "./exec-review-judge";
import { makeEnv, type Env } from "./exec-review-test-deps";
import { appendManagerLog } from "./manager-log";
import { readStandingRecords } from "./manager-standing";
import { appendThread } from "./manager-thread";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const config = (manager: object) => () => ({ manager });
const pass = (manager: object) =>
  reapStale(e.repoHome, e.deps({ readConfig: config(manager) }));
const state = (id: string) => readDecisionMeta(e.repoHome, id)?.state;
const openEscalations = () =>
  readStandingRecords(e.repoHome).filter(
    (r) => r.kind === "escalation" && r.closedAt === undefined,
  );

function launch(slug: string): void {
  appendManagerLog(
    {
      ts: "2026-10-25T00:00:00.000Z",
      kind: "launch",
      repo: e.repoName,
      slug,
    },
    { home: e.repoHome },
  );
}

function ownerSays(text: string): void {
  fs.appendFileSync(
    path.join(e.repoHome, "owner-words.jsonl"),
    `${JSON.stringify({ id: "o1", ts: "2026-10-26T00:30:00.000Z", text })}\n`,
  );
}

function exchange(): void {
  appendManagerLog(
    {
      ts: "2026-10-26T00:10:00.000Z",
      kind: "manager-send",
      repo: e.repoName,
      slug: "feat",
      pauseKey: "plan-approval",
      decisionId: "plan-old",
    },
    { home: e.repoHome },
  );
}

describe("a judgment queued when the commitment limit is reached", () => {
  it("makes no call and stays queued, then starts after a line that is not a question", () => {
    launch("other");
    e.seed({ id: "plan-q" });

    pass({ maxCommitments: 1 });

    expect(e.spawns).toHaveLength(0);
    expect(state("plan-q")).toBe("queued");

    ownerSays("go on with the rest");
    pass({ maxCommitments: 1 });

    expect(e.spawns).toHaveLength(1);
    expect(state("plan-q")).toBe("running");
  });

  it("stays queued and logs nothing per pass", () => {
    launch("other");
    e.seed({ id: "plan-q" });
    pass({ maxCommitments: 1 });
    const before = fs.readFileSync(path.join(e.repoHome, "log.jsonl"), "utf8");

    pass({ maxCommitments: 1 });

    expect(fs.readFileSync(path.join(e.repoHome, "log.jsonl"), "utf8")).toBe(
      before,
    );
  });
});

describe("the claim itself", () => {
  it("blocks at the commitment limit with no spawn", () => {
    launch("other");
    e.seed({ id: "plan-q" });

    const r = startJudge(
      e.repoHome,
      "plan-q",
      e.deps({ readConfig: config({ maxCommitments: 1 }) }),
    );

    expect(r).toEqual({ kind: "blocked", blockedBy: "commitment-limit" });
    expect(e.spawns).toHaveLength(0);
    expect(state("plan-q")).toBe("queued");
  });

  it("blocks at the exchange limit with no spawn", () => {
    exchange();
    e.seed({ id: "plan-q" });

    const r = startJudge(
      e.repoHome,
      "plan-q",
      e.deps({ readConfig: config({ maxExchangesPerPause: 1 }) }),
    );

    expect(r).toEqual({ kind: "blocked", blockedBy: "exchange-limit" });
    expect(e.spawns).toHaveLength(0);
    expect(state("plan-q")).toBe("queued");
  });
});

describe("a judgment held by the commitment limit on a day whose budget is spent", () => {
  it("stays queued rather than being refused as budget-reached", () => {
    launch("other");
    appendManagerLog(
      {
        ts: "2026-10-26T00:20:00.000Z",
        kind: "decision",
        repo: e.repoName,
        slug: "other",
        decision: { decisionId: "d-spent", costUsd: 50 } as never,
      },
      { home: e.repoHome },
    );
    e.seed({ id: "plan-q" });

    pass({ maxCommitments: 1, dailyBudgetUsd: 1 });

    expect(state("plan-q")).toBe("queued");
    expect(e.spawns).toHaveLength(0);
  });
});

describe("a judgment queued when the exchange limit is reached", () => {
  it("makes no call, refuses the decision and opens one escalation with both positions", () => {
    exchange();
    appendThread(e.repoHome, "feat", "plan-approval", {
      ts: "2026-10-26T00:20:00.000Z",
      from: "pipeline",
      text: "the pipeline disagrees about scope",
    });
    e.seed({ id: "plan-q" });

    pass({ maxExchangesPerPause: 1 });

    expect(e.spawns).toHaveLength(0);
    expect(e.calls).toHaveLength(0);
    expect(state("plan-q")).toBe("refused");
    const open = openEscalations();
    expect(open).toHaveLength(1);
    expect(open[0].slug).toBe("feat");
    expect(open[0].text).toContain("Both positions");
    expect(open[0].text).toContain("the pipeline disagrees about scope");
    expect(open[0].text).toContain("**Check that stopped it:** exchange-limit");
    expect(open[0].text.split("\n").slice(0, 3)).toEqual([
      expect.stringContaining("# Needs you: feat"),
      expect.stringContaining("Stopped: the manager and the pipeline reached"),
      expect.stringMatching(/^No default/),
    ]);
    expect(open[0].text).toContain("`ok feat`");
    expect(open[0].text).toContain("`cancel feat`");
    expect(open[0].text).not.toContain("answer the pipeline yourself");
  });

  it("opens no second escalation when another decision for that pause is refused or a pass repeats", () => {
    exchange();
    e.seed({ id: "plan-q" });
    pass({ maxExchangesPerPause: 1 });
    e.seed({ id: "plan-r" });

    pass({ maxExchangesPerPause: 1 });
    pass({ maxExchangesPerPause: 1 });

    expect(state("plan-r")).toBe("refused");
    expect(openEscalations()).toHaveLength(1);
  });

  it("leaves another pipeline's queued decision alone", () => {
    exchange();
    e.addPipeline("sib");
    e.seed({ id: "plan-q" });
    e.seed({ id: "plan-s", slug: "sib" });

    pass({ maxExchangesPerPause: 1 });

    expect(state("plan-q")).toBe("refused");
    expect(state("plan-s")).toBe("running");
    expect(openEscalations().map((r) => r.slug)).toEqual(["feat"]);
  });
});

describe("a judgment queued under no limit", () => {
  it("still starts", () => {
    e.seed({ id: "plan-q" });

    pass({});

    expect(e.spawns).toHaveLength(1);
    expect(state("plan-q")).toBe("running");
  });
});

describe("a queued advisory judgment whose day's budget runs out", () => {
  it("ends in the fixed fit escalation saying the judge could not run as advice", () => {
    appendManagerLog(
      {
        ts: "2026-10-26T00:20:00.000Z",
        kind: "decision",
        repo: e.repoName,
        slug: "other",
        decision: { decisionId: "d-spent", costUsd: 50 } as never,
      },
      { home: e.repoHome },
    );
    e.seed({
      id: "plan-q",
      prep: {
        settle: [],
        finalExchange: false,
        oneWay: { words: [], paths: [] },
        advisory: {
          failures: [
            {
              failed: "plan-deviates-from-request",
              reason: "fit-scope-change",
              detail: "the plan's recommendation is not Proceed",
              quotes: ["**Reconsider scope** — narrower."],
            },
          ],
        },
      },
    });

    pass({ dailyBudgetUsd: 1 });

    expect(state("plan-q")).toBe("refused");
    expect(e.spawns).toHaveLength(0);
    const open = openEscalations();
    expect(open).toHaveLength(1);
    expect(open[0].text).toContain("The judge could not run as advice");
    expect(open[0].text).toContain("> **Reconsider scope** — narrower.");
  });
});
