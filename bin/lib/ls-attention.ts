/**
 * The two lists `flow ls` prints after its table: the pipelines waiting on
 * the owner, and the watchers (orchestrator waiters, epic sequencers) that would
 * notice a pause. Pure — callers pass the records already read, so the table
 * rows, recovery footer and sort order are untouched.
 */

import { managerHealth, type ManagerState } from "./epic-manage-state";
import type { ManagerRecord } from "./manager-record";
import { waiterLive, type WaiterRecord } from "./manager-waiter";
import { OWNER_NEEDED_PHASES, REASON_BY_PHASE } from "./owner-needed-phases";
import { phaseEnteredAt, type PipelineState } from "./state";
import { formatDuration } from "./time";

export type WaitingLine = {
  slug: string;
  phase: string;
  reason: string;
  waitedMs: number;
};

export type WatcherLine = {
  name: string;
  kind: "manager-waiter" | "sequencer";
  state: "live" | "stalled" | "stopped";
  heartbeatAgeMs: number | null;
};

const ageSince = (iso: string | undefined, nowMs: number): number | null => {
  const at = iso === undefined ? NaN : Date.parse(iso);
  return Number.isFinite(at) ? Math.max(0, nowMs - at) : null;
};

const span = (ms: number): string => formatDuration(ms) || "0s";

/** Longest wait first. A pipeline that needs a resume stays in the resume footer, not here. */
export function waitingLines(
  states: PipelineState[],
  nowMs: number,
  needsResume: (slug: string) => boolean,
): WaitingLine[] {
  return states
    .filter((s) => OWNER_NEEDED_PHASES.has(s.phase) && !needsResume(s.slug))
    .map((s) => ({
      slug: s.slug,
      phase: s.phase,
      reason: REASON_BY_PHASE[s.phase] ?? s.phase,
      waitedMs: ageSince(phaseEnteredAt(s), nowMs) ?? 0,
    }))
    .sort((a, b) => b.waitedMs - a.waitedMs);
}

export function watcherLines(
  input: {
    orchestrators: Array<{
      record: ManagerRecord;
      waiter: WaiterRecord | null;
    }>;
    sequencers: ManagerState[];
  },
  nowMs: number,
  deps: {
    waiterLive?: typeof waiterLive;
    health?: typeof managerHealth;
  } = {},
): WatcherLine[] {
  const lines: WatcherLine[] = [];
  for (const { record, waiter } of input.orchestrators) {
    const live = (deps.waiterLive ?? waiterLive)(waiter, nowMs);
    lines.push({
      name: `${record.window} waiter`,
      kind: "manager-waiter",
      state: live ? "live" : "stopped",
      heartbeatAgeMs: ageSince(waiter?.aliveAt, nowMs),
    });
  }
  for (const m of input.sequencers) {
    const state = (deps.health ?? managerHealth)(m, nowMs).kind;
    // A finished epic's sequencer exits on purpose; it is not a dead watcher.
    if (m.status === "done" && state === "stopped") continue;
    lines.push({
      name: `epic ${m.epicSlug} sequencer`,
      kind: "sequencer",
      state,
      heartbeatAgeMs: ageSince(m.heartbeatAt, nowMs),
    });
  }
  return lines;
}

export function renderAttention(
  waiting: WaitingLine[],
  watchers: WatcherLine[],
  notifyOn: boolean,
): string[] {
  const out: string[] = [];
  if (waiting.length > 0) {
    out.push("", "Waiting on you");
    for (const w of waiting) {
      out.push(`  ${w.slug} — ${w.reason} (waiting ${span(w.waitedMs)})`);
    }
    if (!notifyOn) {
      out.push(
        "  desktop notices are off — set FLOW_NOTIFY=1 before `flow feature create` to be told when a pipeline waits",
      );
    }
  }
  if (watchers.length > 0) {
    out.push("", "Watchers");
    for (const w of watchers) {
      const age =
        w.heartbeatAgeMs === null
          ? ""
          : ` (last heartbeat ${span(w.heartbeatAgeMs)} ago)`;
      out.push(`  ${w.name} — ${w.state}${age}`);
    }
  }
  return out;
}
