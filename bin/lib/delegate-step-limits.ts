/**
 * The pure limit pieces of the two detached, serial Google-plan steps (plan
 * review and the blind survey): resolve each reviewer's / judge's limit from
 * config and derive the give-up the supervisor waits before killing the run.
 * They live here, not in `bin/flow-plan-review.ts` / `bin/flow-blind-survey.ts`,
 * so `flow config models` can import the same formulas without a lib module
 * importing a top-level helper; both helpers re-export them.
 *
 * Both steps run their two calls serially (`concurrency: 1`, measured: a
 * parallel pair loses a reviewer), so the worst case is the SUM of the two
 * limits plus a slack for startup and the fan-out's own overhead.
 */

import { godurToSec, resolveDelegateTimeout } from "./delegate-timeouts";
import type { ReadConfigFile } from "./models-config";

// Covers bun startup, two agy spawns and the fan-out's overhead, none of which
// count against either call's own limit.
const WORKER_SLACK_SEC = 300;

export type ReviewerLimitsSec = { r1: number; r2: number };

/** Each reviewer's `--timeout` string, exactly as the agy call receives it. */
export function resolveReviewerTimeouts(read: ReadConfigFile): {
  r1: string;
  r2: string;
} {
  return {
    r1: resolveDelegateTimeout("planReview", read),
    r2: resolveDelegateTimeout("planReviewSecond", read),
  };
}

export function resolveReviewerLimits(read: ReadConfigFile): ReviewerLimitsSec {
  const t = resolveReviewerTimeouts(read);
  return { r1: godurToSec(t.r1), r2: godurToSec(t.r2) };
}

/**
 * The wall-clock cap `--check` gives a detached plan-review worker before
 * declaring it `review-timed-out`: reviewer 1 (+ reviewer 2 on the deep tier)
 * + slack. Never a hardcoded number, so it follows the configured limits.
 */
export function maxElapsedSec(
  depth: "standard" | "deep",
  limits: ReviewerLimitsSec,
): number {
  return limits.r1 + (depth === "deep" ? limits.r2 : 0) + WORKER_SLACK_SEC;
}

/** The survey's give-up: judge A + judge B + slack. */
export function judgeGiveUpSec(judgeASec: number, judgeBSec: number): number {
  return judgeASec + judgeBSec + WORKER_SLACK_SEC;
}

export function resolveJudgeLimits(read: ReadConfigFile): {
  judgeA: string;
  judgeB: string;
  giveUpSec: number;
} {
  const judgeA = resolveDelegateTimeout("blindSurvey", read);
  const judgeB = resolveDelegateTimeout("blindSurveySecond", read);
  return {
    judgeA,
    judgeB,
    giveUpSec: judgeGiveUpSec(godurToSec(judgeA), godurToSec(judgeB)),
  };
}
