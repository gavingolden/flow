import { TERMINAL_PHASE_SET, type PipelineState } from "./state";

export type FixLoops = NonNullable<PipelineState["loops"]>;

// The caps stop three failures in a row. Green CI clears only ciFix, because CI
// goes green between review rounds; an owner reply clears both. Machine waits
// (ci-wait-pending, plan-review-pending) are deliberately not owner pauses.
const OWNER_PAUSE_PHASES: ReadonlySet<string> = new Set([
  "needs-human",
  "gated",
  "browser-retry-pending",
  "plan-pending-review",
  "plan-pending-interview",
  "approval-pending-clarification",
]);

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
  return loops && ownerReplied ? { ciFix: 0, reviewFix: 0 } : loops;
}
