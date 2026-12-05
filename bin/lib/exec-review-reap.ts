/**
 * The lower half of Finish: concluding one decision under its own lock, ending
 * a decision that has no verdict, and reaping the ones nobody is finishing.
 * None of it starts a judgment; `exec-review-finish.ts` runs the queue above it.
 */

import * as path from "node:path";
import { withFileLockSync } from "./lock";
import {
  DECISION_FILES,
  decisionDir,
  listDecisions,
  readDecisionMeta,
  transitionDecision,
  type DecisionState,
} from "./decision-store";
import { writeOutcome } from "./exec-review-conclude";
import { readOptional } from "./exec-review-docs";
import { isStale } from "./exec-review-queue";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { FinishResult } from "./exec-review-types";

const FINISH_LOCK = { timeoutMs: 5000, pollMs: 25 };

export function conclude(
  home: string,
  id: string,
  deps: ExecReviewDeps,
): Omit<FinishResult, "started"> {
  return withFileLockSync(
    path.join(decisionDir(home, id), "finish.lock"),
    () => {
      const meta = readDecisionMeta(home, id);
      if (meta === null) throw new Error(`unknown decision ${id}`);
      if (!["running", "landed"].includes(meta.state)) {
        return {
          decisionId: id,
          action: "no-verdict" as const,
          ...meta.result,
          already: true,
        } as Omit<FinishResult, "started">;
      }
      return writeOutcome(home, meta, deps);
    },
    FINISH_LOCK,
  );
}

/** Ends a decision that has no verdict; false, with nothing written, when another process already moved it out of `from`. */
export function noVerdict(
  home: string,
  id: string,
  deps: ExecReviewDeps,
  note: string,
  from: DecisionState[],
): boolean {
  if (transitionDecision(home, id, from, { state: "landed" }) === null) {
    return false;
  }
  const file = path.join(decisionDir(home, id), DECISION_FILES.judge);
  if (readOptional(deps, file) === null) {
    deps.writeFile(
      file,
      JSON.stringify({
        exitCode: -1,
        costUsd: null,
        ms: 0,
        verdictReturned: false,
        timedOut: false,
        note,
      }),
    );
  }
  conclude(home, id, deps);
  return true;
}

export function reapOnly(home: string, deps: ExecReviewDeps): string[] {
  const reaped: string[] = [];
  for (const meta of listDecisions(home)) {
    if (meta.state === "landed") {
      conclude(home, meta.id, deps);
      reaped.push(meta.id);
    } else if (
      isStale(meta, deps.now().getTime(), deps.pidAlive) &&
      noVerdict(
        home,
        meta.id,
        deps,
        "the judge process ended without returning a verdict",
        ["running"],
      )
    ) {
      reaped.push(meta.id);
    }
  }
  return reaped;
}
