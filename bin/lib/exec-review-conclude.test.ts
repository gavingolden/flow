import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDecisionMeta, updateDecisionMeta } from "./decision-store";
import { finishDecision } from "./exec-review-finish";
import { goodVerdict, makeEnv, type Env } from "./exec-review-test-deps";
import { dailySpendUsd } from "./manager-spend";
import { readManagerLog } from "./manager-log";
import { readThread } from "./manager-thread";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

describe("a conclude that ran twice for one decision", () => {
  it("logs, threads and reports it once and counts its cost once", () => {
    // Arrange: a landed decision with a good verdict and a $0.75 call
    const m = e.seed({ id: "plan-a", state: "landed" });
    const dir = path.join(e.repoHome, "decisions", m.id);
    fs.writeFileSync(
      path.join(dir, "judge.json"),
      JSON.stringify({
        exitCode: 0,
        costUsd: 0.75,
        ms: 10,
        verdictReturned: true,
        timedOut: false,
      }),
    );
    fs.writeFileSync(
      path.join(dir, "verdict.json"),
      JSON.stringify(goodVerdict()),
    );
    const finish = () =>
      finishDecision({ repo: e.repoName, decisionId: m.id }, e.deps());

    // Act: finish, then put the decision back as a death before the finished mark would
    finish();
    updateDecisionMeta(e.repoHome, m.id, { state: "landed" });
    finish();

    // Assert
    expect(readDecisionMeta(e.repoHome, m.id)?.state).toBe("finished");
    const lines = readManagerLog({ repo: e.repoName }, e.repoHome).filter(
      (l) => l.kind === "decision",
    );
    expect(lines).toHaveLength(1);
    expect(readThread(e.repoHome, m.slug, "plan-approval")).toHaveLength(1);
    expect(e.events).toHaveLength(1);
    expect(dailySpendUsd(e.deps().now(), e.repoHome)).toBeCloseTo(0.75);
  });
});
