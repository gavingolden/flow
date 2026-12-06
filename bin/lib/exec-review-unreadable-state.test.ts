import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDecisionMeta } from "./decision-store";
import { startPrepared, startQueued } from "./exec-review-finish";
import { startJudge } from "./exec-review-judge";
import { makeEnv, type Env } from "./exec-review-test-deps";
import { readManagerLog } from "./manager-log";

let e: Env;
beforeEach(() => {
  e = makeEnv();
  e.seed({ id: "plan-q" });
});
afterEach(() => e.cleanup());

const stateFile = () => path.join(e.stateDir, "feat.json");
const state = () => readDecisionMeta(e.repoHome, "plan-q")?.state;
const refusals = () =>
  readManagerLog({ repo: e.repoName }, e.repoHome).filter(
    (l) => l.decision?.action === "refused",
  );
const tear = (ageMs = 30_000) => {
  fs.writeFileSync(stateFile(), '{"slug":"feat","phase":"pla');
  const t = new Date(e.deps().now().getTime() - ageMs);
  fs.utimesSync(stateFile(), t, t);
};

describe("a pipeline state file caught mid-write", () => {
  it("leaves the queued decision alone: no refusal, no escalation, no start", () => {
    tear();

    expect(startQueued(e.repoHome, e.deps())).toEqual([]);

    expect(state()).toBe("queued");
    expect(refusals()).toHaveLength(0);
    expect(e.spawns).toHaveLength(0);
  });

  it("blocks the claim as state-unreadable rather than failing the start", () => {
    tear();

    expect(startJudge(e.repoHome, "plan-q", e.deps())).toEqual({
      kind: "blocked",
      blockedBy: "state-unreadable",
    });
    expect(state()).toBe("queued");
  });

  it("keeps the decision queued when the packet build meets it, instead of escalating", () => {
    tear();

    expect(startPrepared(e.repoHome, "plan-q", e.deps())).toMatchObject({
      state: "queued",
      blockedBy: "state-unreadable",
    });
    expect(state()).toBe("queued");
  });

  it("is refused as pause-changed once it has stayed unreadable past the grace", () => {
    tear();
    const old = new Date(e.deps().now().getTime() - 3 * 60 * 1000);
    fs.utimesSync(stateFile(), old, old);

    startQueued(e.repoHome, e.deps());

    expect(state()).toBe("refused");
    expect(refusals()[0].decision).toMatchObject({
      failedCheck: "pause-changed",
    });
  });
});

describe("a pipeline state file that is gone", () => {
  it("is refused as pause-changed", () => {
    fs.rmSync(stateFile());

    startQueued(e.repoHome, e.deps());

    expect(state()).toBe("refused");
    expect(refusals()[0].decision).toMatchObject({
      failedCheck: "pause-changed",
    });
  });
});
