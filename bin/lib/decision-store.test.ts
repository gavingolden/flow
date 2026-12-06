import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDecision,
  decisionDir,
  listDecisions,
  pauseKeyForPhase,
  pauseStamp,
  readDecisionMeta,
  updateDecisionMeta,
  type DecisionMeta,
} from "./decision-store";
import type { PipelineState } from "./state";

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "dstore-"));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

function meta(id: string, over: Partial<DecisionMeta> = {}): DecisionMeta {
  return {
    id,
    repo: "flow",
    slug: "alpha",
    kind: "plan",
    pauseKey: "plan-approval",
    stamp: "plan-pending-review@2026-12-01T00:00:00.000Z",
    state: "queued",
    createdAt: "2026-12-01T00:00:00.000Z",
    taskPaths: ["bin/lib/a.ts"],
    evidenceKey: "k1",
    ...over,
  };
}

describe("pauseKeyForPhase", () => {
  it("should map each pause phase to its key", () => {
    expect(pauseKeyForPhase("triage-pending-interview")).toBe(
      "first-questions",
    );
    expect(pauseKeyForPhase("triage-pending-clarification")).toBe(
      "first-questions",
    );
    expect(pauseKeyForPhase("plan-pending-interview")).toBe("plan-interview");
    expect(pauseKeyForPhase("plan-pending-review")).toBe("plan-approval");
    expect(pauseKeyForPhase("approval-pending-clarification")).toBe(
      "plan-approval",
    );
    expect(pauseKeyForPhase("gated")).toBe("gate");
  });

  it("should return null for a phase that is not a pause", () => {
    expect(pauseKeyForPhase("implementing")).toBeNull();
    expect(pauseKeyForPhase("")).toBeNull();
  });
});

describe("pauseStamp", () => {
  const base: PipelineState = {
    slug: "alpha",
    phase: "plan-pending-review",
    repo: "/work/flow",
    updatedAt: "2026-12-01T09:00:00.000Z",
  };

  it("should use the latest phaseLog entry for the phase", () => {
    const state: PipelineState = {
      ...base,
      phaseLog: [
        { phase: "plan-pending-review", at: "2026-12-01T01:00:00.000Z" },
        { phase: "planning", at: "2026-12-01T02:00:00.000Z" },
        { phase: "plan-pending-review", at: "2026-12-01T03:00:00.000Z" },
      ],
    };
    expect(pauseStamp(state)).toBe(
      "plan-pending-review@2026-12-01T03:00:00.000Z",
    );
  });

  it("should fall back to updatedAt without a phaseLog entry", () => {
    expect(pauseStamp(base)).toBe(
      "plan-pending-review@2026-12-01T09:00:00.000Z",
    );
  });
});

describe("decision records", () => {
  it("should create then read a decision under decisions/<id>", () => {
    createDecision(home, meta("d1"));
    expect(fs.existsSync(path.join(decisionDir(home, "d1"), "meta.json"))).toBe(
      true,
    );
    expect(readDecisionMeta(home, "d1")).toEqual(meta("d1"));
  });

  it("should read null for a missing or torn record", () => {
    expect(readDecisionMeta(home, "nope")).toBeNull();
    fs.mkdirSync(decisionDir(home, "torn"), { recursive: true });
    fs.writeFileSync(path.join(decisionDir(home, "torn"), "meta.json"), "{");
    expect(readDecisionMeta(home, "torn")).toBeNull();
  });

  it("should refuse to create the same decision twice", () => {
    createDecision(home, meta("d1"));
    expect(() => createDecision(home, meta("d1"))).toThrow();
  });

  it("should patch a record and keep its id", () => {
    createDecision(home, meta("d1"));
    const next = updateDecisionMeta(home, "d1", {
      state: "running",
      pid: 42,
      startedAt: "2026-12-01T00:01:00.000Z",
    });
    expect(next).toMatchObject({ id: "d1", state: "running", pid: 42 });
    expect(readDecisionMeta(home, "d1")?.state).toBe("running");
  });

  it("should return null when patching a missing decision", () => {
    expect(updateDecisionMeta(home, "ghost", { state: "finished" })).toBeNull();
  });

  it("should list decisions oldest first and skip stray entries", () => {
    createDecision(home, meta("b", { createdAt: "2026-12-02T00:00:00.000Z" }));
    createDecision(home, meta("a", { createdAt: "2026-12-01T00:00:00.000Z" }));
    fs.writeFileSync(path.join(home, "decisions", "note.txt"), "x");
    expect(listDecisions(home).map((d) => d.id)).toEqual(["a", "b"]);
    expect(listDecisions(path.join(home, "none"))).toEqual([]);
  });

  it("should reject an id that would leave the decisions folder", () => {
    expect(() => decisionDir(home, "../x")).toThrow();
    expect(() => decisionDir(home, "a/b")).toThrow();
  });
});
