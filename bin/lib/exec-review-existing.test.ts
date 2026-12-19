import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existingDecision } from "./exec-review-existing";
import { makeEnv, type Env } from "./exec-review-test-deps";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

describe("existingDecision for a finished opinion", () => {
  const ask = (newestOwnerPromptId: string | null) => {
    const state = e.addPipeline("feat");
    const stamp = "plan-pending-review@2026-10-26T00:00:00.000Z";
    return existingDecision({
      home: e.repoHome,
      state,
      kind: "plan",
      pauseKey: "plan-approval",
      stamp,
      evidenceKey: "fresh-key",
      newestOwnerPromptId,
      watch: false,
      deps: e.deps(),
    });
  };

  it("should reuse a first-questions opinion while no newer owner prompt exists", () => {
    const seeded = e.seed({
      state: "finished",
      result: { action: "note", opinion: true },
      prep: {
        settle: [],
        finalExchange: false,
        oneWay: { words: [], paths: [] },
        opinion: { fingerprint: "f" },
        newestOwnerPromptId: "p1",
      },
    });
    expect(ask("p1")?.id).toBe(seeded.id);
  });

  it("should not reuse an advised plan note once the owner has typed a newer prompt", () => {
    e.seed({
      state: "finished",
      result: { action: "note", opinion: true },
      prep: {
        settle: [],
        finalExchange: false,
        oneWay: { words: [], paths: [] },
        newestOwnerPromptId: "p1",
      },
    });
    expect(ask("p2")).toBeUndefined();
  });
});
