/**
 * The decision id a pipeline's PR body must carry after its manager window
 * approved the plan: the latest plan approve for the slug in the repo's own
 * log that was sent and applied on the pipeline and not reversed since.
 */

import { repoManagerHome } from "./manager-home";
import { readManagerLog, type ManagerLogEntry } from "./manager-log";
import { repoNameForPath } from "./manager-scope";
import { readState } from "./state";

export function appliedApproveId(
  slug: string,
  log: ManagerLogEntry[],
): string | null {
  const has = (kind: ManagerLogEntry["kind"], id: string) =>
    log.some((e) => e.kind === kind && e.decisionId === id);
  const approves = log.filter(
    (e) =>
      e.kind === "decision" &&
      e.slug === slug &&
      e.decision?.kind === "plan" &&
      e.decision.action === "approve" &&
      has("manager-send", e.decision.decisionId) &&
      has("message-applied", e.decision.decisionId),
  );
  const id = approves.at(-1)?.decision?.decisionId;
  return id === undefined || has("decision-reversed", id) ? null : id;
}

export function managerApproveId(
  slug: string,
  opts: { stateDir?: string; managerHome?: string } = {},
): string | null {
  const state = readState(slug, opts.stateDir);
  if (state === null) return null;
  try {
    const repo = repoNameForPath(state.repo);
    const home = repoManagerHome(repo, opts.managerHome);
    return appliedApproveId(slug, readManagerLog({ repo, slug }, home));
  } catch {
    return null;
  }
}
