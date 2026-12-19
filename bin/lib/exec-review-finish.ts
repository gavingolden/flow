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
  readOwnerLine,
  updateDecisionMeta,
  type DecisionState,
} from "./decision-store";
import { writePacket } from "./exec-review-assemble";
import { budgetReached, queuedLimit } from "./exec-review-gates";
import {
  dropIfInterrupted,
  dropIfPauseChanged,
  dropIfSpendExhausted,
  readPipelineState,
  refuseQueued,
} from "./exec-review-recheck";
import { canStart, startJudge } from "./exec-review-queue";
import { conclude, noVerdict, reapOnly } from "./exec-review-reap";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { FinishResult, PrepareResult } from "./exec-review-types";
import { repoManagerHome } from "./manager-home";

export type { FinishResult };

/** A queued decision whose start fails in this many queue passes in a row is ended with the error as its reason. */
export const PASS_FAILURE_LIMIT = 3;

/** Starts, earliest first, every queued decision the start rule now allows. One decision's error is written to stderr and leaves it queued for the next pass; it never ends the pass for the others. */
export function startQueued(
  home: string,
  deps: ExecReviewDeps,
  counted: Set<string> = new Set(),
): string[] {
  const started: string[] = [];
  for (const queued of listDecisions(home).filter(
    (d) => d.state === "queued",
  )) {
    try {
      const startedId = passOne(home, queued.id, deps);
      if (startedId) started.push(startedId);
      clearFailedPasses(home, queued.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(
        `exec-review: could not start decision ${queued.id}: ${message}\n`,
      );
      if (!counted.has(queued.id)) {
        counted.add(queued.id);
        countFailedPass(home, queued.id, message, deps, counted);
      }
    }
  }
  return started;
}

/** One decision's queue pass: the id when it started, else null (dropped, blocked or skipped). One held by the commitment limit stays queued, as one held by the day's budget does; one at the exchange limit is refused, because that limit ends in an escalation. */
function passOne(
  home: string,
  id: string,
  deps: ExecReviewDeps,
): string | null {
  const meta = readDecisionMeta(home, id);
  if (meta === null || meta.state !== "queued") return null;
  if (dropIfInterrupted(home, meta, deps)) return null;
  if (meta.snapshotAt === undefined) return null;
  if (dropIfPauseChanged(home, meta, deps)) return null;
  const read = readPipelineState(meta.slug, deps);
  if (read.kind !== "ok") return null;
  const limit = queuedLimit(home, meta, read.state, deps);
  if (limit === "commitment-limit") return null;
  if (limit === "exchange-limit") {
    refuseQueued(home, meta, read.state, limit, deps);
    return null;
  }
  if (dropIfSpendExhausted(home, meta, deps)) return null;
  if (!canStart(meta, listDecisions(home), deps.pidAlive).ok) return null;
  if (budgetReached(home, deps, meta.id)) return null;
  return startPrepared(home, meta.id, deps).state === "started" ? id : null;
}

/** A pass that did not throw breaks the run of failures, so only consecutive failed passes escalate. Best effort. */
function clearFailedPasses(home: string, id: string): void {
  try {
    if (readDecisionMeta(home, id)?.passFailures) {
      updateDecisionMeta(home, id, { passFailures: 0 });
    }
  } catch {
    // the next clean pass clears it
  }
}

/** Best effort, never throws: counts the failed pass, and ends the decision at the limit so a start that always fails stops holding its neighbours. */
function countFailedPass(
  home: string,
  id: string,
  message: string,
  deps: ExecReviewDeps,
  counted: Set<string>,
): void {
  try {
    const failures = (readDecisionMeta(home, id)?.passFailures ?? 0) + 1;
    if (failures < PASS_FAILURE_LIMIT) {
      updateDecisionMeta(home, id, { passFailures: failures });
      return;
    }
    escalated(
      home,
      id,
      deps,
      `the judgment could not be started: ${message}`,
      ["queued"],
      counted,
    );
  } catch {
    // the next pass counts again
  }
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
  counted?: Set<string>,
): PrepareResult {
  const ended = noVerdict(home, id, deps, note, from);
  if (ended) startQueued(home, deps, counted);
  const meta = readDecisionMeta(home, id);
  if (ended && meta?.prep?.opinion !== undefined) {
    return {
      state: "no-opinion",
      decisionId: id,
      repo: meta.repo,
      ownerLine: readOwnerLine(home, id) ?? "",
    };
  }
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
  if (!built.ok) {
    if (built.lost) return { state: "existing", ...base };
    if (built.retry) {
      return { state: "queued", ...base, blockedBy: "state-unreadable" };
    }
    return escalated(home, id, deps, built.reason, ["queued"]);
  }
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
