/**
 * The orchestrator window's first check-in: `flow manage` waits for the
 * window's first `flow-manager-ctl scope show` (it stamps `lastSeenAt`) before
 * it says the window started. Pane text only picks the message, never the
 * outcome of a check-in.
 */

import { dimStderr } from "./color";
import { readManagerRecord } from "./manager-record";
import { flowClaudeHome } from "./paths";
import {
  detectTrustDialog,
  tildePath,
  trustDialogSteps,
  type TrustDialog,
} from "./trust-dialog";

export const MANAGER_CHECKIN_TIMEOUT_MS = 90_000;
const CHECKIN_POLL_MS = 1000;
const CHECKIN_PROGRESS_MS = 15_000;

export type ManagerCheckIn =
  | { status: "trust-prompt"; dialog: TrustDialog }
  | { status: "checked-in" | "dead" | "timeout" };

export const managerAddDirs = (): string[] => [flowClaudeHome()];

/** The window has no state file, so the skill's first `flow-manager-ctl scope show` stamping `lastSeenAt` is the proof the seed was read. */
export function managerLaunchConsumed(
  home: string,
  startedAt: string,
): boolean {
  const seen = readManagerRecord(home)?.lastSeenAt;
  return !!seen && Date.parse(seen) > Date.parse(startedAt);
}

export function awaitManagerCheckIn(opts: {
  consumed: () => boolean;
  isAlive: () => boolean;
  readPane: () => string;
  sleep: (ms: number) => void;
  timeoutMs: number;
  onProgress?: (elapsedMs: number) => void;
}): ManagerCheckIn {
  for (let elapsed = 0; ; elapsed += CHECKIN_POLL_MS) {
    if (opts.consumed()) return { status: "checked-in" };
    if (!opts.isAlive()) return { status: "dead" };
    const dialog = detectTrustDialog(opts.readPane(), managerAddDirs());
    if (dialog) return { status: "trust-prompt", dialog };
    if (elapsed >= opts.timeoutMs) return { status: "timeout" };
    opts.onProgress?.(elapsed);
    opts.sleep(CHECKIN_POLL_MS);
  }
}

export function reportTrustDialog(
  dialog: TrustDialog,
  repoPath: string,
  window: string,
): void {
  const asking =
    dialog.kind === "folder"
      ? `whether you trust ${tildePath(repoPath)}`
      : `to add ${dialog.folder ? tildePath(dialog.folder) : "a folder"}`;
  console.error(
    `flow manage: the orchestrator has not started — Claude Code is asking ${asking}`,
  );
  trustDialogSteps(window, dialog, {
    addedFolders: managerAddDirs(),
  }).forEach((step, i) => console.error(`  ${i + 1}. ${step}`));
}

export function makeCheckInProgress(): (elapsedMs: number) => void {
  const tty = process.stderr.isTTY === true;
  let lastBucket = -1;
  return (elapsedMs) => {
    const secs = Math.round(elapsedMs / 1000);
    const line = `flow manage: waiting for the orchestrator to check in (${secs}s)…`;
    if (tty) {
      process.stderr.write(`\r\x1b[2K${dimStderr(line)}`);
      return;
    }
    const bucket = Math.floor(elapsedMs / CHECKIN_PROGRESS_MS);
    if (bucket <= lastBucket || bucket === 0) return;
    lastBucket = bucket;
    process.stderr.write(`${dimStderr(line)}\n`);
  };
}
