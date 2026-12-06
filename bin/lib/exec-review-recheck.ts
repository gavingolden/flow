/**
 * The last look before a queued judgment starts: the pipeline must still be at
 * the pause Prepare screened, with the same judged documents. A decision that
 * fails is refused with no call and no spend. A queued decision whose Prepare
 * died before recording its snapshot is dropped once it is clearly orphaned.
 */

import {
  pauseStamp,
  transitionDecision,
  type DecisionMeta,
} from "./decision-store";
import { judgedDigest } from "./exec-review-docs";
import { refuse } from "./exec-review-refuse";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { RefusalId } from "./exec-review-types";
import { readState, type PipelineState } from "./state";

/** The snapshot is a few local file copies; a queued decision with none after this long lost its Prepare. */
export const SNAPSHOT_GRACE_MS = 2 * 60 * 1000;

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

export function refuseQueued(
  home: string,
  meta: DecisionMeta,
  state: PipelineState | null,
  failed: RefusalId,
  deps: ExecReviewDeps,
): void {
  if (!transitionDecision(home, meta.id, ["queued"], { state: "refused" })) {
    return;
  }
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
    failed,
    deps,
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
  refuseQueued(home, meta, state, "pause-changed", deps);
  return true;
}

/** True when the queued decision has no snapshot and is older than the grace (it is then refused, not started); a younger one is a Prepare still at work and is left alone. */
export function dropIfInterrupted(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): boolean {
  if (meta.snapshotAt !== undefined) return false;
  const age = deps.now().getTime() - Date.parse(meta.createdAt);
  if (Number.isNaN(age) || age <= SNAPSHOT_GRACE_MS) return false;
  refuseQueued(
    home,
    meta,
    readState(meta.slug, deps.stateDir),
    "prepare-interrupted",
    deps,
  );
  return true;
}
