/**
 * The checks Prepare runs before a decision is created, apart from the shared
 * pause and limit gates: the plan's preconditions (a plan pause), and the
 * readability of the round's record (a first-questions pause).
 */

import * as path from "node:path";
import { blindRound, roundFingerprint } from "./exec-review-blind";
import { planPath, readOptional, readRequest } from "./exec-review-docs";
import {
  checkPlanPreconditions,
  type PreconditionFailure,
} from "./exec-review-preconditions";
import { MECHANICAL, OWNER_RULING_FIT } from "./exec-review-reasons";
import {
  refuse,
  screenRedirect,
  type RefusalContext,
} from "./exec-review-refuse";
import type { ExecReviewDeps } from "./exec-review-shared";
import { refusalText } from "./exec-review-skip-text";
import type { PrepareResult, RefusalId } from "./exec-review-types";
import type { DecisionLogPayload } from "./manager-log";
import { planOneWayPaths } from "./one-way-paths";
import type { PipelineState } from "./state";

export type FirstQuestionsRound =
  | { ok: true; fingerprint: string }
  | {
      ok: false;
      failed: "questions-unreadable" | "brief-not-blind";
      detail: string;
    };

/** Reads the round Prepare would screen: the request and the questions, as code can hide the pipeline's picks from them. Nothing is spent. */
export function firstQuestionsRound(
  state: PipelineState,
  deps: Pick<ExecReviewDeps, "readFile" | "stateDir">,
): FirstQuestionsRound {
  if (readRequest(state, deps) === null) {
    return {
      ok: false,
      failed: "questions-unreadable",
      detail: "the original request could not be read",
    };
  }
  const round = blindRound(state.interview ?? "");
  return round.ok
    ? { ok: true, fingerprint: roundFingerprint(round.questions) }
    : { ok: false, failed: round.reason, detail: round.detail };
}

export type PlanChecks =
  | { done: PrepareResult }
  | {
      settle: string[];
      oneWay: DecisionLogPayload["oneWay"];
      advisory?: PreconditionFailure[];
    };

/** The plan pause's preconditions: the refusal or redirect they end in, or what the judge is told to settle and the one-way steps found. */
export function planChecks(a: {
  ctx: RefusalContext;
  deps: ExecReviewDeps;
  worktree: string;
  planText: string | null;
  blocked: RefusalId | null;
  watch: boolean;
  redirectsSent: number;
}): PlanChecks {
  const { ctx, deps, worktree, planText, blocked, watch, redirectsSent } = a;
  let failures: PreconditionFailure[] = [];
  let settle: string[] = [];
  let oneWay: DecisionLogPayload["oneWay"] = { words: [], paths: [] };
  if (planText === null) {
    failures = [
      {
        failed: "plan-lint",
        reason: "plan-unreadable",
        detail: "the plan file could not be read",
        quotes: [planPath(worktree)],
      },
    ];
  } else {
    const pre = checkPlanPreconditions(
      {
        planText,
        runRecordText: readOptional(
          deps,
          path.join(worktree, ".flow-tmp", "plan-review.md.run.json"),
        ),
        worktree,
      },
      deps.preconditions,
    );
    oneWay = {
      words: pre.oneWayHits,
      paths: planOneWayPaths(ctx.taskPaths ?? []),
    };
    ctx.oneWay = oneWay;
    if (pre.ok) settle = pre.settle;
    else failures = pre.failures;
  }
  if (failures.length === 0) return { settle, oneWay };
  const ruling = failures.every((f) => OWNER_RULING_FIT.has(f.reason));
  if (blocked !== null) {
    if (!ruling || watch) return { done: refuse(ctx, blocked, deps) };
    return {
      done: refuse(ctx, blocked, deps, {
        screen: true,
        detail: failures[0].detail,
        failures,
        redirectsSent,
        advice: { ran: false, why: refusalText(blocked), spent: false },
      }),
    };
  }
  if (
    !watch &&
    redirectsSent === 0 &&
    failures.every((f) => MECHANICAL.has(f.reason))
  ) {
    return { done: screenRedirect(ctx, deps, failures) };
  }
  if (watch || !ruling) {
    return {
      done: refuse(ctx, failures[0].failed, deps, {
        screen: true,
        detail: failures[0].detail,
        failures,
        redirectsSent,
      }),
    };
  }
  return { settle, oneWay, advisory: failures };
}
