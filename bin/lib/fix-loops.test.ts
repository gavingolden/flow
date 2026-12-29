import { describe, expect, it } from "vitest";
import { loopsAfterCiPass, loopsAfterPhaseWrite } from "./fix-loops";

const SPENT = { ciFix: 3, reviewFix: 2 };
const OWNER_PAUSES = [
  "needs-human",
  "gated",
  "browser-retry-pending",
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
    ["plan-review-pending", "planning"],
    ["ci-wait", "implementing"],
    ["reviewing", "gating"],
  ])("%s -> %s keeps the counts", (from, to) => {
    expect(loopsAfterPhaseWrite(from, to, SPENT)).toEqual(SPENT);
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
