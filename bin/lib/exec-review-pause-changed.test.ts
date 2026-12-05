import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDecisionMeta, updateDecisionMeta } from "./decision-store";
import { finishDecision } from "./exec-review-finish";
import { prepareDecision } from "./exec-review-plan";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";
import { readManagerLog } from "./manager-log";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const shared = planWith(["src/shared.ts"]);

/** A runs, B waits behind it on a shared file; returns both ids. */
function waiting() {
  e.addPipeline("feat", {}, shared);
  e.addPipeline("other", {}, shared);
  const a = prepareDecision(
    { slug: "feat", kind: "plan", watch: false },
    e.deps(),
  );
  expect(a.state).toBe("started");
  e.alive.add(4242);
  const b = prepareDecision(
    { slug: "other", kind: "plan", watch: false },
    e.deps(),
  );
  expect(b.state).toBe("queued");
  e.spawns.length = 0;
  return { a: a.decisionId, b: b.decisionId };
}

function finishA(id: string) {
  fs.writeFileSync(
    path.join(e.repoHome, "decisions", id, "judge.json"),
    JSON.stringify({
      exitCode: 0,
      costUsd: 0.1,
      ms: 1,
      verdictReturned: false,
      timedOut: false,
    }),
  );
  updateDecisionMeta(e.repoHome, id, { state: "landed" });
  return finishDecision({ repo: e.repoName, decisionId: id }, e.deps());
}

const linesFor = (id: string) =>
  readManagerLog({ repo: e.repoName }, e.repoHome).filter(
    (l) => l.decision?.decisionId === id,
  );

function expectDropped(b: string) {
  expect(readDecisionMeta(e.repoHome, b)?.state).toBe("refused");
  expect(e.spawns).toHaveLength(0);
  const lines = linesFor(b);
  expect(lines).toHaveLength(1);
  expect(lines[0].decision).toMatchObject({
    action: "refused",
    failedCheck: "pause-changed",
    costUsd: 0,
  });
}

describe("a queued decision whose pause moved while it waited", () => {
  it("is refused with no call when its plan was rewritten", () => {
    const { a, b } = waiting();
    e.addPipeline("other", {}, planWith(["src/shared.ts"], { extra: "x\n" }));
    expect(finishA(a).started).toEqual([]);
    expectDropped(b);
  });

  it("is refused with no call when the pipeline's phase advanced", () => {
    const { a, b } = waiting();
    e.addPipeline("other", { phase: "implementing" }, shared);
    expect(finishA(a).started).toEqual([]);
    expectDropped(b);
  });

  it("lets the next decide at that pause create a new decision", () => {
    const { a, b } = waiting();
    e.addPipeline("other", {}, planWith(["src/shared.ts"], { extra: "x\n" }));
    finishA(a);
    const again = prepareDecision(
      { slug: "other", kind: "plan", watch: false },
      e.deps(),
    );
    expect(again.state).not.toBe("existing");
    expect(again.decisionId).not.toBe(b);
  });

  it("still starts when nothing changed", () => {
    const { a, b } = waiting();
    expect(finishA(a).started).toEqual([b]);
    expect(e.spawns).toHaveLength(1);
    expect(linesFor(b)).toHaveLength(0);
  });
});
