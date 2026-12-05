/**
 * The start rule for judgments and the detached spawn. Two plans that share a
 * FILE are judged in turn; a shared directory alone never blocks a start. The
 * decision folders are the queue: no daemon, no queue service.
 */

import {
  decisionDir,
  readDecisionMeta,
  transitionDecision,
  updateDecisionMeta,
  type DecisionMeta,
} from "./decision-store";
import { overlap, sharesFile } from "./exec-review-overlap";
import { EXEC_TIMEOUT_SEC, type ExecReviewDeps } from "./exec-review-shared";
import { readState } from "./state";

export const MAX_CONCURRENT_JUDGMENTS = 4;

const STALE_GRACE_SEC = 60;

const before = (a: DecisionMeta, b: DecisionMeta) =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

export function canStart(
  meta: DecisionMeta,
  all: DecisionMeta[],
): { ok: true } | { ok: false; blockedBy: string } {
  const others = all.filter((d) => d.id !== meta.id);
  const blocker = others.find((d) => {
    const ahead =
      d.state === "running" ||
      d.state === "landed" ||
      (d.state === "queued" && before(d, meta) < 0);
    return ahead && sharesFile(overlap(meta.taskPaths, d.taskPaths));
  });
  if (blocker) return { ok: false, blockedBy: blocker.id };
  const running = others.filter((d) => d.state === "running").length;
  if (running >= MAX_CONCURRENT_JUDGMENTS) {
    return { ok: false, blockedBy: "slots" };
  }
  return { ok: true };
}

export function isStale(
  meta: DecisionMeta,
  nowMs: number,
  alive: (pid: number) => boolean,
): boolean {
  if (meta.state !== "running") return false;
  if (meta.pid !== undefined && !alive(meta.pid)) return true;
  const started = Date.parse(meta.startedAt ?? "");
  return (
    !Number.isNaN(started) &&
    nowMs - started > (EXEC_TIMEOUT_SEC + STALE_GRACE_SEC) * 1000
  );
}

/** Claims queued -> running, then spawns the registered detached judge; null when the claim was lost or the spawn failed. */
export function startJudge(
  home: string,
  id: string,
  deps: ExecReviewDeps,
): { pid: number } | null {
  const meta = readDecisionMeta(home, id);
  if (meta === null || meta.state !== "queued") return null;
  const worktree = readState(meta.slug, deps.stateDir)?.worktree;
  if (!worktree) return null;
  const dir = decisionDir(home, id);
  const claimed = transitionDecision(home, id, ["queued"], {
    state: "running",
    startedAt: deps.now().toISOString(),
  });
  if (claimed === null) return null;
  const spawned = deps.spawnDetached([
    "flow-spawn",
    "--detach",
    "--class",
    "default",
    "--slug",
    meta.slug,
    "--stdout",
    `${dir}/judge.out`,
    "--stderr",
    `${dir}/judge.err`,
    "--cwd",
    worktree,
    "--",
    "flow-exec-review",
    "judge",
    "--repo",
    meta.repo,
    "--decision",
    id,
  ]);
  if (spawned !== null) updateDecisionMeta(home, id, { pid: spawned.pid });
  return spawned;
}
