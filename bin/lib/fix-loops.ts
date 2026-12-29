import {
  AWAITING_HUMAN_PHASES,
  TERMINAL_PHASE_SET,
  type PipelineState,
} from "./state";

export type FixLoops = NonNullable<PipelineState["loops"]>;

// The caps stop three failures in a row. Green CI clears only ciFix, because CI
// goes green between review rounds; an owner reply clears both.
export const OWNER_PAUSE_PHASES: ReadonlySet<string> = new Set([
  ...AWAITING_HUMAN_PHASES,
  "plan-pending-review",
  "plan-pending-interview",
  "approval-pending-clarification",
]);

// Leaving these keeps the counts: each is a machine wait or retry, or a pause
// where no feature fix loop can have run yet (triage, checkpoint, epic).
export const COUNT_KEEPING_PHASES: ReadonlySet<string> = new Set([
  "triaged-no-change",
  "triage-pending-clarification",
  "triage-pending-interview",
  "plan-review-pending",
  "ci-wait-pending",
  "browser-retry-pending",
  "checkpoint-pending-clear",
  "epic-plan-review-pending",
  "epic-design-pending-review",
]);

export function clearedLoops(
  loops: FixLoops | undefined,
): FixLoops | undefined {
  return loops && { ciFix: 0, reviewFix: 0 };
}

export function loopsAfterCiPass(
  loops: FixLoops | undefined,
): FixLoops | undefined {
  return loops && { ...loops, ciFix: 0 };
}

export function loopsAfterPhaseWrite(
  from: string,
  to: string,
  loops: FixLoops | undefined,
): FixLoops | undefined {
  const ownerReplied =
    OWNER_PAUSE_PHASES.has(from) && to !== from && !TERMINAL_PHASE_SET.has(to);
  return ownerReplied ? clearedLoops(loops) : loops;
}
