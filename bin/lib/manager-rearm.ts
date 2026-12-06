/**
 * Re-arming an orchestrator window whose waiter has died. A waiter wakes its
 * window only as that session's own background task, so nothing here starts
 * one: the only way back is to type the resume line into the window, where its
 * own session starts the waiter again. It types once, never over an owner who
 * is typing, and never twice within the debounce.
 */

import { readOwnerWords } from "./manager-owner-words";
import { updateManagerRecord, type ManagerRecord } from "./manager-record";
import { readWaiter, waiterLive } from "./manager-waiter";
import { resumeSeedFor } from "./resume-seed";
import { deliverSeed } from "./seed-delivery";
import { sleepSync } from "./sleep";
import { capturePaneBySlug, sendKeysBySlug, windowExists } from "./tmux";

export const REARM_DEAD_MS = 120_000;
export const REARM_DEBOUNCE_MS = 600_000;
export const REARM_OWNER_QUIET_MS = 120_000;

export type RearmDeps = {
  now: () => number;
  windowExists: (name: string) => boolean;
  deliver: (window: string) => void;
};

export type RearmOutcome =
  | "rearmed"
  | "live"
  | "debounced"
  | "owner-active"
  | "no-window";

const ms = (iso: string | undefined): number =>
  iso === undefined ? 0 : Date.parse(iso) || 0;

export function rearmIfDead(
  home: string,
  record: ManagerRecord,
  deps: RearmDeps,
): RearmOutcome {
  const now = deps.now();
  const waiter = readWaiter(home);
  const lastProof = Math.max(
    ms(waiter?.aliveAt),
    ms(record.lastSeenAt),
    ms(record.startedAt),
  );
  if (now - lastProof < REARM_DEAD_MS || waiterLive(waiter, now)) {
    return "live";
  }
  if (!deps.windowExists(record.window)) return "no-window";
  const lastOwner = Math.max(0, ...readOwnerWords(home).map((w) => ms(w.ts)));
  if (now - lastOwner < REARM_OWNER_QUIET_MS) return "owner-active";
  let claimed = false;
  updateManagerRecord(home, (r) => {
    if (now - ms(r.lastRearmAt) < REARM_DEBOUNCE_MS) return r;
    claimed = true;
    return { ...r, lastRearmAt: new Date(now).toISOString() };
  });
  if (!claimed) return "debounced";
  deps.deliver(record.window);
  return "rearmed";
}

/** The resume line, typed and submitted through the window's own pane; a line queued into a busy window is harmless, the stop guard re-arms at the turn's end. */
function typeResumeLine(window: string): void {
  const sent = deliverSeed(resumeSeedFor(window, "manager"), {
    capture: () => capturePaneBySlug(window),
    send: (keys, literal) => sendKeysBySlug(window, keys, literal),
    sleep: sleepSync,
  });
  if (sent.delivered) sendKeysBySlug(window, "Enter", false);
}

export const defaultRearmDeps = (): RearmDeps => ({
  now: () => Date.now(),
  windowExists: (name) => windowExists(name),
  deliver: typeResumeLine,
});
