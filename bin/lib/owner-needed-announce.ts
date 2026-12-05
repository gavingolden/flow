/**
 * The phase writer's own owner-needed announcement. When a pipeline enters a
 * pause only the owner can clear and nothing is watching it, `flow-state-update`
 * sends the same `flow-notify` the manager waiter and the epic sequencer would,
 * once. All three claim the pause's `owner-needed` key in the manager log, so
 * whichever writer claims it first notifies and the others stay quiet.
 * Opt-in: only when the pipeline's own environment carries `FLOW_NOTIFY=1`.
 */

import { spawn } from "node:child_process";
import { claimManagerLogKey, SEQUENCER_LOG_LOCK } from "./manager-log";
import { repoNameForPath } from "./manager-scope";
import { ownerNeededKey } from "./owner-needed-key";
import { NOTIFY_PHASES, REASON_BY_PHASE } from "./owner-needed-phases";
import type { PipelineState } from "./state";

export type AnnounceDeps = {
  env: Record<string, string | undefined>;
  notify: (args: string[]) => void;
  now: Date;
  managerHome?: string;
};

/** Spawns `flow-notify` detached so a slow notifier never delays a phase write. */
export function defaultNotify(args: string[]): void {
  try {
    const child = spawn("flow-notify", args, {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    // a missing flow-notify never fails a phase write
  }
}

/** True when a notice was sent. A claim that cannot take the log lock still notifies: a repeated notice beats a missed one. */
export function announceOwnerNeededEntry(
  prev: PipelineState,
  next: PipelineState,
  deps: AnnounceDeps,
): boolean {
  if (deps.env.FLOW_NOTIFY !== "1") return false;
  if (!NOTIFY_PHASES.has(next.phase) || next.phase === prev.phase) return false;
  const reason = `${REASON_BY_PHASE[next.phase] ?? next.phase} (${next.phase})`;
  let claimed = true;
  try {
    claimed = claimManagerLogKey(
      next.slug,
      {
        ts: deps.now.toISOString(),
        kind: "owner-needed",
        repo: repoNameForPath(next.repo),
        ...(next.epic ? { epic: next.epic.slug } : {}),
        slug: next.slug,
        phase: next.phase,
        key: ownerNeededKey(next),
        window: next.slug,
        reason,
      },
      { home: deps.managerHome, lock: SEQUENCER_LOG_LOCK },
    );
  } catch {
    // a failed claim falls back to notifying, same as the epic sequencer
  }
  if (!claimed) return false;
  deps.notify(["--status", "waiting", "--slug", next.slug, "--reason", reason]);
  return true;
}
