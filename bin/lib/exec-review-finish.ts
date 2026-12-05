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
    if (!canStart(meta, listDecisions(home)).ok) continue;
    if (budgetReached(home, deps, meta.id)) continue;
    if (dropIfPauseChanged(home, meta, deps)) continue;
    startPrepared(home, meta.id, deps);
    started.push(meta.id);
  }
  return started;
}

function noVerdict(
  home: string,
  id: string,
  deps: ExecReviewDeps,
  note: string,
): void {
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
  transitionDecision(home, id, ["queued", "running"], { state: "landed" });
  conclude(home, id, deps);
}

function reapOnly(home: string, deps: ExecReviewDeps): string[] {
  const reaped: string[] = [];
  for (const meta of listDecisions(home)) {
    if (!isStale(meta, deps.now().getTime(), deps.pidAlive)) continue;
    noVerdict(
      home,
      meta.id,
      deps,
      "the judge process ended without returning a verdict",
    );
    reaped.push(meta.id);
  }
  return reaped;
}

/** Finishes each running decision whose process is gone or past its time limit, as one with no verdict. */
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
): PrepareResult {
  noVerdict(home, id, deps, note);
  const meta = readDecisionMeta(home, id);
  return {
    state: "escalated",
    decisionId: id,
    repo: meta?.repo ?? "",
    escalationPath: meta?.result?.escalationPath,
  };
}

/** Builds the packet from the records as they stand now, then starts the judge; a failed spawn ends as an escalation. */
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
  if (!built.ok) return escalated(home, id, deps, built.reason);
  updateDecisionMeta(home, id, {
    prep: {
      settle: [],
      finalExchange: false,
      oneWay: { words: [], paths: [] },
      ...meta.prep,
      ...built.prep,
    },
  });
  if (startJudge(home, id, deps) === null) {
    return escalated(home, id, deps, "the judge process could not be started");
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
