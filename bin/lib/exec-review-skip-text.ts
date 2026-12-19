/**
 * Plain-language wording for the epic executive's skip and defer pauses, so
 * the owner never reads a raw reason id.
 */

import type { PauseKey } from "./decision-store";
import type { PreconditionId } from "./exec-review-preconditions";
import type { RefusalId } from "./exec-review-types";

export const PRECONDITION_SKIP_TEXT: Record<PreconditionId, string> = {
  "cross-model-unavailable": "the outside-model review never ran for this plan",
  "cross-model-not-engaged":
    "the outside-model review did not engage enough of the plan to count",
  "cross-model-stale":
    "the outside-model review is older than the current plan",
  "anchor-unresolved": "the plan cites a file or line that is not in the repo",
  "plan-lint": "the plan has structural gaps its own checker flagged",
  "needs-user-input": "the plan still has an open question only you can settle",
  "plan-deviates-from-request":
    "the plan departs from what you originally asked for",
  "one-way-action":
    "the plan has a step that cannot be undone (production, a shared database, or spend)",
};

export const NEW_REFUSAL_TEXT: Record<
  Exclude<RefusalId, PreconditionId>,
  string
> = {
  "not-paused":
    "the pipeline is not stopped at a plan or a question, so there is nothing to decide yet",
  "kind-mismatch":
    "the pipeline is stopped at a different kind of pause than the one asked about, so nothing was started",
  parked:
    "the pipeline was already past the parked limit when the manager first saw it, so it waits for you; name it in a message to the manager to wake it",
  "exchange-limit":
    "the manager has already sent or asked as many times at this pause as it may, so it is yours now; name the pipeline to the manager to reset the count",
  "commitment-limit":
    "the manager has committed to as many pipelines as it may without hearing from you; type continue, or anything that is not a question, to go on",
  "budget-reached":
    "today's spending limit for this repo's manager decisions is reached, so this decision is yours",
  charter:
    "your product brief has no usable Deciding on my behalf section, or it is too long, so nothing was started",
  "packet-unavailable":
    "the decision packet could not be built (the review prompt or the pipeline's worktree is missing), so nothing was started",
  "pause-changed":
    "the plan or the questions changed, or the pipeline moved on, while this judgment waited its turn, so it was dropped without a call and the next decision judges the current version",
  "prepare-interrupted":
    "the preparation of this judgment was interrupted before it finished, so it was dropped; nothing was judged or spent, and the next decision starts a fresh one",
  "repo-name":
    "the pipeline's repository name cannot be used as a manager folder name, so nothing was started",
  "owner-clarification":
    "the pipeline is asking you to clarify what you meant, which only you can answer; answer it in the pipeline's window",
  "questions-unreadable":
    "the pipeline's record of this round does not hold its questions with their options, so the manager gave no opinion rather than guess; nothing was spent",
  "brief-not-blind":
    "the pipeline's own picks could not be hidden from the manager for this round, so it gave no opinion rather than echo them; nothing was spent",
};

const FIRST_QUESTIONS_EXCHANGE_LIMIT =
  "the manager has given its opinion on as many rounds of this interview as it may, so this round is yours; answer it in the pipeline's window";

export function refusalText(id: RefusalId, pauseKey?: PauseKey): string {
  if (id === "exchange-limit" && pauseKey === "first-questions") {
    return FIRST_QUESTIONS_EXCHANGE_LIMIT;
  }
  return id in NEW_REFUSAL_TEXT
    ? NEW_REFUSAL_TEXT[id as keyof typeof NEW_REFUSAL_TEXT]
    : PRECONDITION_SKIP_TEXT[id as PreconditionId];
}

// Headless reasons mirror what flow-claude-headless forwards
// (bin/flow-deliberate.ts SKIP_REASONS).
const SKIP_REASON_TEXT: Record<string, string> = {
  "no-grant": "you have not granted the executive autonomy over this pipeline",
  "other-epic": "this feature belongs to a different epic",
  "unknown-feature": "the epic manifest does not list this feature",
  "state-missing": "this pipeline's state file is missing",
  "plan-unreadable": "the plan or the epic manifest could not be read",
  "charter-missing":
    "your product brief has no Deciding on my behalf section yet",
  "charter-too-long":
    "your Deciding on my behalf section is too long to review against",
  "prompt-unavailable": "the executive's review prompt could not be loaded",
  "envelope-invalid": "the executive's answer was not in the expected shape",
  "headless-error": "the executive's review did not return an answer",
  "no-new-evidence":
    "nothing new has happened since the executive last looked at this plan, so the manager's request did not spend another review",
  "daily-budget-reached":
    "today's spending limit for executive reviews is reached, so this decision is yours",
  "bad-args": "the executive's review was launched with invalid arguments",
  "headless-depth-exceeded":
    "the executive's review was blocked by the nested-session limit",
  "claude-timeout": "the executive's review timed out",
  "claude-not-logged-in": "Claude is not logged in for the executive's review",
  "claude-not-found": "the claude CLI was not found for the executive's review",
  "claude-error": "the executive's review failed to run",
  "incomplete-result": "the executive's review ended without a complete answer",
};

export function skipTextFor(
  skipReason: string,
  failedPrecondition?: PreconditionId,
): string {
  if (failedPrecondition) return PRECONDITION_SKIP_TEXT[failedPrecondition];
  return (
    SKIP_REASON_TEXT[skipReason] ??
    `the executive's review could not run (${skipReason})`
  );
}

export const UNANCHORED_APPROVE_DEFER_TEXT =
  "the executive approved, but none of its evidence points at a real file and line in the repo, so it is asking you instead";
