/** Phases where the owner must act before the feature can advance (OQ3). */
export const OWNER_NEEDED_PHASES: ReadonlySet<string> = new Set([
  "gated",
  "needs-human",
  "plan-pending-review",
  "plan-pending-interview",
  "triage-pending-interview",
  "triage-pending-clarification",
  "approval-pending-clarification",
  "checkpoint-pending-clear",
  "browser-retry-pending",
  "triaged-no-change",
]);

/** Pipelines announce gated / needs-human / browser-retry through their own terminal notices; these remaining phases are announced once by whichever of the phase writer, waiter or sequencer claims the owner-needed key first. */
export const NOTIFY_PHASES: ReadonlySet<string> = new Set(
  [...OWNER_NEEDED_PHASES].filter(
    (p) => !["gated", "needs-human", "browser-retry-pending"].includes(p),
  ),
);

export const REASON_BY_PHASE: Record<string, string> = {
  gated: "PR is gated — validate its open Test Steps, then merge",
  "needs-human": "needs a human decision",
  "plan-pending-review": "plan is waiting for your approval",
  "plan-pending-interview": "plan interview is waiting for your answers",
  "triage-pending-interview": "triage interview is waiting for your answers",
  "triage-pending-clarification": "triage needs a clarification from you",
  "approval-pending-clarification": "approval needs a clarification from you",
  "checkpoint-pending-clear": "checkpoint is waiting for you to clear it",
  "browser-retry-pending": "browser checks did not run — retry or accept",
  "triaged-no-change": "triage found nothing to change — confirm or redirect",
};
