/**
 * Finish: turns a landed decision into one log line and one prepared file,
 * reading only `verdict.json` and `judge.json`. It then starts every queued
 * decision that the freed slot allows, and finishes any running decision whose
 * process died. A second Finish of the same decision changes nothing.
 */

import * as path from "node:path";
import { withFileLockSync } from "./lock";
import {
  DECISION_FILES,
  decisionDir,
  listDecisions,
  readDecisionMeta,
  transitionDecision,
  updateDecisionMeta,
  type DecisionState,
} from "./decision-store";
import { writePacket } from "./exec-review-assemble";
import { writeOutcome } from "./exec-review-conclude";
import { readOptional } from "./exec-review-docs";
import { budgetReached } from "./exec-review-gates";
import { dropIfPauseChanged } from "./exec-review-recheck";
import { canStart, isStale, startJudge } from "./exec-review-queue";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { FinishResult, PrepareResult } from "./exec-review-types";
import { repoManagerHome } from "./manager-home";

export type { FinishResult };

const FINISH_LOCK = { timeoutMs: 5000, pollMs: 25 };

function conclude(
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

/** Starts, in order, every queued decision the start rule now allows. */
export function startQueued(home: string, deps: ExecReviewDeps): string[] {
  const started: string[] = [];
  for (const queued of listDecisions(home).filter(
    (d) => d.state === "queued",
  )) {
    const meta = readDecisionMeta(home, queued.id);
    if (meta === null || meta.state !== "queued") continue;
    if (meta.snapshotAt === undefined) continue;
    if (dropIfPauseChanged(home, meta, deps)) continue;
    if (!canStart(meta, listDecisions(home)).ok) continue;
    if (budgetReached(home, deps, meta.id)) continue;
    if (startPrepared(home, meta.id, deps).state === "started") {
      started.push(meta.id);
    }
  }
  return started;
}

/** Ends a decision that has no verdict; false, with nothing written, when another process already moved it out of `from`. */
function noVerdict(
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

function reapOnly(home: string, deps: ExecReviewDeps): string[] {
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

/** Concludes each landed decision nobody is finishing, and each running one whose process is gone (or, with no recorded process, past its time limit), as one with no verdict. */
export function reapStale(home: string, deps: ExecReviewDeps): string[] {
  const reaped = reapOnly(home, deps);
  if (reaped.length > 0) startQueued(home, deps);
  return reaped;
}

function escalated(
  home: string,
  id: string,
  deps: ExecReviewDeps,
  note: string,
  from: DecisionState[],
): PrepareResult {
  const ended = noVerdict(home, id, deps, note, from);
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
