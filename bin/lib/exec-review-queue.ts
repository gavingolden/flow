/**
 * The start rule for judgments and the detached spawn. Two plans that share a
 * FILE are judged in turn; a shared directory alone never blocks a start. The
 * decision folders are the queue: no daemon, no queue service.
 */

import * as path from "node:path";
import {
  decisionDir,
  decisionOrder,
  listDecisions,
  readDecisionMeta,
  transitionDecision,
  updateDecisionMeta,
  type DecisionMeta,
} from "./decision-store";
import { judgeRoot } from "./exec-review-docs";
import { budgetReached, queuedLimit } from "./exec-review-gates";
import { overlap, sharesFile } from "./exec-review-overlap";
import { prepareDied, readPipelineState } from "./exec-review-recheck";
import { withFileLockSync } from "./lock";
import { EXEC_TIMEOUT_SEC, type ExecReviewDeps } from "./exec-review-shared";

export const MAX_CONCURRENT_JUDGMENTS = 4;

const STALE_GRACE_SEC = 60;
// A live pid past this many limits is not our judge (the pid was reused, as after a reboot) or a hung one.
const LIVE_PID_LIMITS = 3;

export function canStart(
  meta: DecisionMeta,
  all: DecisionMeta[],
  alive?: (pid: number) => boolean,
): { ok: true } | { ok: false; blockedBy: string } {
  const others = all.filter((d) => d.id !== meta.id);
  const blocker = others.find((d) => {
    const ahead =
      d.state === "running" ||
      d.state === "landed" ||
      (d.state === "queued" &&
        decisionOrder(d, meta) < 0 &&
        !(alive !== undefined && prepareDied(d, alive)));
    return ahead && sharesFile(overlap(meta.taskPaths, d.taskPaths));
  });
  if (blocker) return { ok: false, blockedBy: blocker.id };
  const running = others.filter((d) => d.state === "running").length;
  if (running >= MAX_CONCURRENT_JUDGMENTS) {
    return { ok: false, blockedBy: "slots" };
  }
  return { ok: true };
}

/** How long a running judgment may run before it counts as stale; a live pid gets more limits. */
export function staleAfterMs(meta: Pick<DecisionMeta, "pid">): number {
  const limitMs = (EXEC_TIMEOUT_SEC + STALE_GRACE_SEC) * 1000;
  return meta.pid === undefined ? limitMs : LIVE_PID_LIMITS * limitMs;
}

export function isStale(
  meta: DecisionMeta,
  nowMs: number,
  alive: (pid: number) => boolean,
): boolean {
  if (meta.state !== "running") return false;
  if (meta.pid !== undefined && !alive(meta.pid)) return true;
  const ranMs = nowMs - Date.parse(meta.startedAt ?? "");
  return !Number.isNaN(ranMs) && ranMs > staleAfterMs(meta);
}

export type StartResult =
  | { kind: "started"; pid: number }
  | { kind: "lost" }
  | { kind: "blocked"; blockedBy: string }
  | { kind: "spawn-failed" };

const START_LOCK = { timeoutMs: 5000, pollMs: 25 };

type Claim = { kind: "claimed"; meta: DecisionMeta; root: string };

/** Runs `fn` holding the one start lock per repo home that `claim` and a packet promotion share. */
export function withStartLock<T>(home: string, fn: () => T): T {
  return withFileLockSync(path.join(home, "start.lock"), fn, START_LOCK);
}

/** The start rule, the exchange and commitment limits, the daily budget and the claim, as one step under one lock per repo home. */
function claim(
  home: string,
  id: string,
  deps: ExecReviewDeps,
): Claim | Exclude<StartResult, { kind: "started" }> {
  return withStartLock(home, () => {
    const meta = readDecisionMeta(home, id);
    if (meta === null || meta.state !== "queued") return { kind: "lost" };
    const read = readPipelineState(meta.slug, deps);
    if (read.kind === "unreadable") {
      return { kind: "blocked", blockedBy: "state-unreadable" };
    }
    if (
      read.kind === "gone" ||
      (!read.state.worktree && meta.pauseKey !== "first-questions")
    ) {
      return { kind: "spawn-failed" };
    }
    const root = judgeRoot(read.state);
    const start = canStart(meta, listDecisions(home), deps.pidAlive);
    if (!start.ok) return { kind: "blocked", blockedBy: start.blockedBy };
    const limit = queuedLimit(home, meta, read.state, deps);
    if (limit !== null) return { kind: "blocked", blockedBy: limit };
    if (budgetReached(home, deps, id)) {
      return { kind: "blocked", blockedBy: "budget" };
    }
    const claimed = transitionDecision(home, id, ["queued"], {
      state: "running",
      startedAt: deps.now().toISOString(),
    });
    return claimed === null
      ? { kind: "lost" }
      : { kind: "claimed", meta, root };
  });
}

/** Claims queued -> running under the start lock, then spawns the registered detached judge outside it. */
export function startJudge(
  home: string,
  id: string,
  deps: ExecReviewDeps,
): StartResult {
  const c = claim(home, id, deps);
  if (c.kind !== "claimed") return c;
  const dir = decisionDir(home, id);
  const spawned = deps.spawnDetached([
    "flow-spawn",
    "--detach",
    "--class",
    "default",
    "--slug",
    c.meta.slug,
    "--stdout",
    `${dir}/judge.out`,
    "--stderr",
    `${dir}/judge.err`,
    "--cwd",
    c.root,
    "--",
    "flow-exec-review",
    "judge",
    "--repo",
    c.meta.repo,
    "--decision",
    id,
  ]);
  if (spawned === null) return { kind: "spawn-failed" };
  updateDecisionMeta(home, id, { pid: spawned.pid });
  return { kind: "started", pid: spawned.pid };
}
