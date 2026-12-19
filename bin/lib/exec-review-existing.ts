/**
 * The decision a repeat `decide` is answered with instead of a new judgment.
 * One is the decision for the same evidence; a finished one counts only while
 * the judged documents are still those it screened. A finished decision that
 * prepared a message also stands for a repeat after Finish, which appended the
 * message to the thread and so changed the evidence key, for as long as nothing
 * new has reached the pause: the same stamp, the same documents, no newer owner
 * prompt, and no pipeline reply after the message or its send. A finished
 * first-questions opinion stands for its pipeline, stamp and documents whatever
 * the thread does, because the pipeline's reply to the note would otherwise
 * read as new evidence and buy a second call.
 */

import {
  listDecisions,
  type DecisionMeta,
  type PauseKey,
} from "./decision-store";
import { screenedDocsUnchanged } from "./exec-review-recheck";
import type { ExecReviewDeps } from "./exec-review-shared";
import { readManagerLog } from "./manager-log";
import { readThread } from "./manager-thread";
import type { PipelineState } from "./state";

function quiet(
  home: string,
  d: DecisionMeta,
  pauseKey: PauseKey,
  newestOwnerPromptId: string | null,
): boolean {
  if ((d.prep?.newestOwnerPromptId ?? null) !== newestOwnerPromptId) {
    return false;
  }
  const thread = readThread(home, d.slug, pauseKey);
  const prepared = thread.find(
    (t) => t.from === "manager" && t.decisionId === d.id,
  );
  if (prepared === undefined) return false;
  const sentAt = readManagerLog({ slug: d.slug }, home)
    .filter((e) => e.kind === "manager-send" && e.decisionId === d.id)
    .map((e) => e.ts);
  const since = [prepared.ts, ...sentAt].reduce((a, b) => (a > b ? a : b));
  return !thread.some((t) => t.from === "pipeline" && t.ts > since);
}

export function existingDecision(a: {
  home: string;
  state: PipelineState;
  kind: "plan" | "interview";
  pauseKey: PauseKey;
  stamp: string;
  evidenceKey: string;
  newestOwnerPromptId: string | null;
  watch: boolean;
  deps: ExecReviewDeps;
}): DecisionMeta | undefined {
  const docsUnchanged = (d: DecisionMeta) =>
    screenedDocsUnchanged(d, a.state, a.deps);
  return listDecisions(a.home).find((d) => {
    if (d.state === "refused" || (d.state === "watched" && !a.watch)) {
      return false;
    }
    if (d.state === "finished" && !docsUnchanged(d)) return false;
    if (
      d.state === "finished" &&
      d.result?.opinion === true &&
      d.prep?.opinion !== undefined &&
      d.slug === a.state.slug &&
      d.stamp === a.stamp &&
      (d.prep.newestOwnerPromptId ?? null) === a.newestOwnerPromptId
    ) {
      return true;
    }
    if (d.evidenceKey === a.evidenceKey) return true;
    return (
      d.state === "finished" &&
      d.slug === a.state.slug &&
      d.kind === a.kind &&
      d.stamp === a.stamp &&
      d.result?.messagePath !== undefined &&
      quiet(a.home, d, a.pauseKey, a.newestOwnerPromptId)
    );
  });
}
