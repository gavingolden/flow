import { describe, expect, it } from "vitest";
import { MESSAGE_KINDS } from "./manager-message";
import { kindLegal } from "./manager-message-phases";

const PHASES = [
  "plan-pending-review",
  "plan-pending-interview",
  "triage-pending-interview",
  "triage-pending-clarification",
  "approval-pending-clarification",
  "implementing",
  "gated",
  "merging",
  "merged",
];

const LEGAL: Record<string, string[]> = {
  approve: ["plan-pending-review"],
  redirect: [
    "plan-pending-review",
    "plan-pending-interview",
    "triage-pending-interview",
    "triage-pending-clarification",
    "approval-pending-clarification",
  ],
  answer: [
    "plan-pending-interview",
    "triage-pending-interview",
    "triage-pending-clarification",
    "approval-pending-clarification",
  ],
  ask: [
    "plan-pending-review",
    "plan-pending-interview",
    "triage-pending-interview",
    "triage-pending-clarification",
    "approval-pending-clarification",
  ],
  cancel: [
    "plan-pending-review",
    "plan-pending-interview",
    "triage-pending-interview",
    "triage-pending-clarification",
    "approval-pending-clarification",
  ],
  note: PHASES,
};

describe("kindLegal", () => {
  for (const kind of MESSAGE_KINDS) {
    for (const by of ["manager", "owner"] as const) {
      for (const phase of PHASES) {
        const expected =
          LEGAL[kind].includes(phase) && !(kind === "cancel" && by !== "owner");
        it(`should say ${expected} for ${by} ${kind} at ${phase}`, () => {
          expect(kindLegal(kind, by, phase)).toBe(expected);
        });
      }
    }
  }

  it("should allow a manager approve at plan-pending-review but not at gated", () => {
    expect(kindLegal("approve", "manager", "plan-pending-review")).toBe(true);
    expect(kindLegal("approve", "manager", "gated")).toBe(false);
  });

  it("should never allow a manager cancel", () => {
    for (const phase of PHASES) {
      expect(kindLegal("cancel", "manager", phase)).toBe(false);
    }
  });

  it("should allow an owner cancel at plan-pending-review and a note at implementing", () => {
    expect(kindLegal("cancel", "owner", "plan-pending-review")).toBe(true);
    expect(kindLegal("note", "manager", "implementing")).toBe(true);
  });
});
