import { describe, expect, it } from "vitest";
import {
  COUNT_KEEPING_PHASES,
  OWNER_PAUSE_PHASES,
  loopsAfterCiPass,
  loopsAfterPhaseWrite,
} from "./fix-loops";
import { AWAITING_HUMAN_PHASES, PENDING_PHASES } from "./state";

const SPENT = { ciFix: 3, reviewFix: 2 };
const OWNER_PAUSES = [
  "needs-human",
  "gated",
  "plan-pending-review",
  "plan-pending-interview",
  "approval-pending-clarification",
];

describe(loopsAfterPhaseWrite, () => {
  it.each(OWNER_PAUSES)(
    "leaving %s for a working phase clears both",
    (from) => {
      expect(loopsAfterPhaseWrite(from, "implementing", SPENT)).toEqual({
        ciFix: 0,
        reviewFix: 0,
      });
    },
  );

  it.each([
    ["needs-human", "cancelled"],
    ["gated", "merged"],
    ["needs-human", "needs-human"],
    ["plan-pending-review", "plan-pending-review"],
    ["ci-wait-pending", "implementing"],
    ["browser-retry-pending", "reviewing"],
    ["plan-review-pending", "planning"],
    ["ci-wait", "implementing"],
    ["reviewing", "gating"],
  ])("%s -> %s keeps the counts", (from, to) => {
    expect(loopsAfterPhaseWrite(from, to, SPENT)).toEqual(SPENT);
  });

  it("classifies every pending and awaiting-human phase exactly once", () => {
    expect([...OWNER_PAUSE_PHASES, ...COUNT_KEEPING_PHASES].sort()).toEqual(
      [...PENDING_PHASES, ...AWAITING_HUMAN_PHASES].sort(),
    );
  });

  it("leaves an absent record absent", () => {
    expect(
      loopsAfterPhaseWrite("needs-human", "verifying", undefined),
    ).toBeUndefined();
  });
});

describe(loopsAfterCiPass, () => {
  it("clears ciFix only", () => {
    expect(loopsAfterCiPass(SPENT)).toEqual({ ciFix: 0, reviewFix: 2 });
  });

  it("leaves an absent record absent", () => {
    expect(loopsAfterCiPass(undefined)).toBeUndefined();
  });
});
