/**
 * The last look before a queued judgment starts: the pipeline must still be at
 * the pause Prepare screened, with the same judged documents. A decision that
 * fails is refused with no call and no spend. A queued decision whose Prepare
 * died before recording its snapshot is dropped as soon as its process is gone.
 */

import * as fs from "node:fs";
import {
  pauseStamp,
  transitionDecision,
  type DecisionMeta,
} from "./decision-store";
import { judgedDigest } from "./exec-review-docs";
import { alertBudgetReached, budgetReached } from "./exec-review-gates";
import { refuse } from "./exec-review-refuse";
import { refusalText } from "./exec-review-skip-text";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { RefusalId } from "./exec-review-types";
import { readState, statePath, type PipelineState } from "./state";

/** The snapshot is a few local file copies; a queued decision with no recorded Prepare process and no snapshot after this long lost its Prepare. A state file that does not parse and was written within it may be a write in progress. */
export const SNAPSHOT_GRACE_MS = 2 * 60 * 1000;

/** A live process past this long is not the one preparing the decision (a reused process id, as after a reboot) or is hung. */
export const PREPARE_LIVE_CEILING_MS = 30 * 60 * 1000;

/** True for a queued decision with no snapshot whose recorded preparing process is gone. */
export function prepareDied(
  meta: DecisionMeta,
  alive: (pid: number) => boolean,
): boolean {
  return (
    meta.state === "queued" &&
    meta.snapshotAt === undefined &&
    meta.preparePid !== undefined &&
    !alive(meta.preparePid)
  );
}

/** Present, gone, or unreadable: the file exists, does not parse into a pipeline state, and was written within the grace (a future mtime counts as within), so it may be a write in progress. */
export function readPipelineState(
  slug: string,
  deps: Pick<ExecReviewDeps, "stateDir" | "now">,
):
  | { kind: "ok"; state: PipelineState }
  | { kind: "gone" }
  | { kind: "unreadable" } {
  const state = readState(slug, deps.stateDir);
  if (state !== null) return { kind: "ok", state };
  try {
    const age =
      deps.now().getTime() -
      fs.statSync(statePath(slug, deps.stateDir)).mtimeMs;
    return age <= SNAPSHOT_GRACE_MS ? { kind: "unreadable" } : { kind: "gone" };
  } catch {
    return { kind: "gone" };
  }
}

/** True when the judged documents are exactly those Prepare screened. */
export function screenedDocsUnchanged(
  meta: DecisionMeta,
  state: PipelineState | null,
  deps: ExecReviewDeps,
): boolean {
  return (
    !!state &&
    (!!state.worktree || meta.pauseKey === "first-questions") &&
    judgedDigest(meta.kind, state, deps) === meta.screenedSha
  );
}

/** A queued advisory judgment stopped by the day's budget still owes the owner the fixed request-fit text, with one line saying the judge could not run. */
function advisoryFallback(
  meta: DecisionMeta,
  failed: RefusalId,
): Parameters<typeof refuse>[3] {
  const failures = meta.prep?.advisory?.failures;
  if (failed !== "budget-reached" || !failures?.length) return {};
  return {
    screen: true,
    detail: failures[0].detail,
    failures,
    redirectsSent: 0,
    advice: { ran: false, why: refusalText(failed), spent: false },
  };
}

export function refuseQueued(
  home: string,
  meta: DecisionMeta,
  state: PipelineState | null,
  failed: RefusalId,
  deps: ExecReviewDeps,
  when?: (cur: DecisionMeta) => boolean,
): boolean {
  if (
    !transitionDecision(home, meta.id, ["queued"], { state: "refused" }, when)
  ) {
    return false;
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
    advisoryFallback(meta, failed),
  );
  return true;
}

/** True when the queued decision must not start in this pass: it was refused because the pause or the judged documents changed, or its pipeline state is unreadable right now (left queued for the next pass). */
export function dropIfPauseChanged(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): boolean {
  const read = readPipelineState(meta.slug, deps);
  if (read.kind === "unreadable") return true;
  const state = read.kind === "ok" ? read.state : null;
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

/** True when the queued decision's Prepare was interrupted and the decision was refused for it: its process is gone, or (30 minutes when that process seems alive, two minutes when none was recorded) it has no snapshot. The drop re-checks `snapshotAt` under the decision's lock, so a Prepare that just recorded it is never refused. */
export function dropIfInterrupted(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): boolean {
  if (meta.snapshotAt !== undefined) return false;
  if (!prepareDied(meta, deps.pidAlive)) {
    const age = deps.now().getTime() - Date.parse(meta.createdAt);
    const limit =
      meta.preparePid === undefined
        ? SNAPSHOT_GRACE_MS
        : PREPARE_LIVE_CEILING_MS;
    if (Number.isNaN(age) || age <= limit) return false;
  }
  return refuseQueued(
    home,
    meta,
    readState(meta.slug, deps.stateDir),
    "prepare-interrupted",
    deps,
    (cur) => cur.snapshotAt === undefined,
  );
}

/** True when the queued decision was refused because today's actual spend leaves no room for one more call: the decide-time rule, applied again once the calls that held it back have landed. A decision held only by other judgments' reservations keeps waiting. */
export function dropIfSpendExhausted(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): boolean {
  if (!budgetReached(home, deps)) return false;
  alertBudgetReached(home, meta.repo, deps);
  return refuseQueued(
    home,
    meta,
    readState(meta.slug, deps.stateDir),
    "budget-reached",
    deps,
  );
}
