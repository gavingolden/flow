import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDecisionMeta } from "./decision-store";
import { reapStale } from "./exec-review-finish";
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
