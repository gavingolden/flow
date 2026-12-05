/**
 * The last look before a queued judgment starts: the pipeline must still be at
 * the pause Prepare screened, with the same judged documents. A decision that
 * fails is refused with no call and no spend.
 */

import {
  pauseStamp,
  transitionDecision,
  type DecisionMeta,
} from "./decision-store";
import { judgedDigest } from "./exec-review-docs";
import { refuse } from "./exec-review-refuse";
import type { ExecReviewDeps } from "./exec-review-shared";
import { readState, type PipelineState } from "./state";

/** True when the judged documents are exactly those Prepare screened. */
export function screenedDocsUnchanged(
  meta: DecisionMeta,
  state: PipelineState | null,
  deps: ExecReviewDeps,
): boolean {
  return (
    !!state?.worktree &&
    judgedDigest(meta.kind, state, deps) === meta.screenedSha
  );
}

/** True when the queued decision no longer matches what was screened (it is then refused, not started). */
export function dropIfPauseChanged(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): boolean {
  const state = readState(meta.slug, deps.stateDir);
  if (
    state !== null &&
    pauseStamp(state) === meta.stamp &&
    screenedDocsUnchanged(meta, state, deps)
  ) {
    return false;
  }
  if (transitionDecision(home, meta.id, ["queued"], { state: "refused" })) {
    refuse(
      {
        id: meta.id,
        repo: meta.repo,
        slug: meta.slug,
        kind: meta.kind,
        stamp: meta.stamp,
        home,
        pauseKey: meta.pauseKey,
        ...(state?.epic ? { epic: state.epic.slug } : {}),
        ...(meta.prep ? { oneWay: meta.prep.oneWay } : {}),
        taskPaths: meta.taskPaths,
        evidenceKey: meta.evidenceKey,
      },
      "pause-changed",
      deps,
    );
  }
  return true;
}
