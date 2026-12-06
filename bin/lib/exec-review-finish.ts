/**
 * Finish: turns a landed decision into one log line and one prepared file,
 * reading only `verdict.json` and `judge.json`. It then starts every queued
 * decision that the freed slot allows, and finishes any running decision whose
 * process died. A second Finish of the same decision changes nothing. The queue
 * pass also runs on every Prepare and after a start that fails, so a queued
 * decision with nothing running is never left waiting.
 */

import {
  listDecisions,
  readDecisionMeta,
  updateDecisionMeta,
  type DecisionState,
} from "./decision-store";
import { writePacket } from "./exec-review-assemble";
import { budgetReached, queuedLimit } from "./exec-review-gates";
import {
  dropIfInterrupted,
  dropIfPauseChanged,
  refuseQueued,
} from "./exec-review-recheck";
import { canStart, startJudge } from "./exec-review-queue";
import { conclude, noVerdict, reapOnly } from "./exec-review-reap";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { FinishResult, PrepareResult } from "./exec-review-types";
import { repoManagerHome } from "./manager-home";
import { readState } from "./state";

export type { FinishResult };

/** Starts, earliest first, every queued decision the start rule now allows. One held by the commitment limit stays queued, as one held by the day's budget does; one at the exchange limit is refused, because that limit ends in an escalation. */
export function startQueued(home: string, deps: ExecReviewDeps): string[] {
  const started: string[] = [];
  for (const queued of listDecisions(home).filter(
    (d) => d.state === "queued",
  )) {
    const meta = readDecisionMeta(home, queued.id);
    if (meta === null || meta.state !== "queued") continue;
    if (dropIfInterrupted(home, meta, deps)) continue;
    if (meta.snapshotAt === undefined) continue;
    if (dropIfPauseChanged(home, meta, deps)) continue;
    const limit = queuedLimit(home, meta, deps);
    if (limit === "commitment-limit") continue;
    if (limit === "exchange-limit") {
      refuseQueued(
        home,
        meta,
        readState(meta.slug, deps.stateDir),
        limit,
        deps,
      );
      continue;
    }
    if (!canStart(meta, listDecisions(home)).ok) continue;
    if (budgetReached(home, deps, meta.id)) continue;
    if (startPrepared(home, meta.id, deps).state === "started") {
      started.push(meta.id);
    }
  }
  return started;
}

/** Concludes each landed decision nobody is finishing, and each running one whose process is gone (or, with no recorded process, past its time limit), as one with no verdict; then runs the queue pass whether or not it reaped anything. */
export function reapStale(home: string, deps: ExecReviewDeps): string[] {
  const reaped = reapOnly(home, deps);
  startQueued(home, deps);
  return reaped;
}

/** Ends a decision with no verdict and gives whatever waited behind it a start attempt; each escalation ends one decision, so the nested queue passes end. */
function escalated(
  home: string,
  id: string,
  deps: ExecReviewDeps,
  note: string,
  from: DecisionState[],
): PrepareResult {
  const ended = noVerdict(home, id, deps, note, from);
  if (ended) startQueued(home, deps);
  const meta = readDecisionMeta(home, id);
  return {
    state: ended ? "escalated" : "existing",
    decisionId: id,
    repo: meta?.repo ?? "",
    ...(ended ? { escalationPath: meta?.result?.escalationPath } : {}),
  };
}

/** Builds the packet from the records as they stand now, then starts the judge. A lost claim is the other starter's running decision, left alone; a failed spawn ends as an escalation. */
export function startPrepared(
  home: string,
  id: string,
  deps: ExecReviewDeps,
): PrepareResult {
  const meta = readDecisionMeta(home, id);
  if (meta === null) throw new Error(`unknown decision ${id}`);
  const base = { decisionId: id, repo: meta.repo };
  if (meta.state !== "queued") return { state: "existing", ...base };
  const built = writePacket(home, meta, deps);
  if (!built.ok) return escalated(home, id, deps, built.reason, ["queued"]);
  updateDecisionMeta(home, id, {
    prep: {
      settle: [],
      finalExchange: false,
      oneWay: { words: [], paths: [] },
      ...meta.prep,
      ...built.prep,
    },
  });
  const s = startJudge(home, id, deps);
  if (s.kind === "lost") return { state: "existing", ...base };
  if (s.kind === "blocked") {
    return { state: "queued", ...base, blockedBy: s.blockedBy };
  }
  if (s.kind === "spawn-failed") {
    return escalated(home, id, deps, "the judge process could not be started", [
      "queued",
      "running",
    ]);
  }
  return {
    state: "started",
    ...base,
    packetPath: built.prep.packetPath,
    packetChars: built.prep.packetChars,
  };
}

export function finishDecision(
  a: { repo: string; decisionId: string },
  deps: ExecReviewDeps,
): FinishResult {
  const home = repoManagerHome(a.repo, deps.managerHome);
  const done = conclude(home, a.decisionId, deps);
  if (done.already) return { ...done, started: [] };
  reapOnly(home, deps);
  return { ...done, started: startQueued(home, deps) };
}
