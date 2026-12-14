/**
 * What the owner was last shown, and how each pipeline that has since left
 * the table ended. The snapshot (`<home>/status-printed.json`) is written only
 * from the manager window; every "how it ended" string is derived from
 * pipeline state here, so no model composes it.
 */

import * as fs from "node:fs";
import { managerFile, writeJsonAtomic } from "./manager-home";
import type { ManagerMode } from "./manager-record";
import type { PipelineState } from "./state";

type Rows = Record<string, { phase: string; pr?: number }>;

export type PrintedSnapshot = {
  version: 1;
  printedAt: string;
  mode: ManagerMode | null;
  rows: Rows;
  /** The lines the manager's final message has to carry, copied from the print. */
  mustShow: string[];
  verified: boolean;
  /** The last verified baseline, so departures carry forward until a verified print. */
  since: { at: string; rows: Rows };
};

export function printedPath(home: string): string {
  return managerFile("status-printed.json", home);
}

const isRows = (v: unknown): v is Rows =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function readPrinted(home: string): PrintedSnapshot | null {
  try {
    const v = JSON.parse(
      fs.readFileSync(printedPath(home), "utf8"),
    ) as PrintedSnapshot;
    if (
      v?.version === 1 &&
      typeof v.printedAt === "string" &&
      isRows(v.rows) &&
      Array.isArray(v.mustShow) &&
      typeof v.verified === "boolean" &&
      typeof v.since?.at === "string" &&
      isRows(v.since.rows)
    ) {
      return v;
    }
    return null;
  } catch {
    return null;
  }
}

export function writePrinted(s: PrintedSnapshot, home: string): void {
  writeJsonAtomic(printedPath(home), s);
}

export function markVerified(home: string): void {
  const s = readPrinted(home);
  if (s && !s.verified) writePrinted({ ...s, verified: true }, home);
}

const hhmm = (iso: string) => new Date(iso).toISOString().slice(11, 16);

function phaseBefore(s: PipelineState, phase: string): string | undefined {
  const log = s.phaseLog ?? [];
  const at = log.map((e) => e.phase).lastIndexOf(phase);
  return at > 0 ? log[at - 1]!.phase : undefined;
}

export function howEnded(
  lastPhase: string,
  state: PipelineState | null,
  inScope: boolean,
): string {
  if (state === null) {
    return `closed — how it ended is not on record (last shown at ${lastPhase})`;
  }
  if (!inScope) return "left the scope";
  if (state.phase === "merged") {
    const o = state.gateOverride;
    if (o !== undefined && o.pr === state.pr) {
      return `merged: you overrode the gate (confirmed ${hhmm(o.confirmedAt)} UTC)`;
    }
    const before = phaseBefore(state, "merging");
    if (before === "gating") {
      return "auto-merged by its pipeline after its gate passed";
    }
    if (before === "gated")
      return "merged from gated with no override on record";
    return "merged — how it merged is not on record";
  }
  if (state.phase === "cancelled") {
    return `cancelled at ${phaseBefore(state, "cancelled") ?? lastPhase}`;
  }
  return `no longer listed (now ${state.phase})`;
}

export function departureBaseline(
  prev: PrintedSnapshot | null,
): { at: string; rows: Rows } | null {
  if (prev === null) return null;
  return prev.verified ? { at: prev.printedAt, rows: prev.rows } : prev.since;
}

export function departureLines(
  prev: PrintedSnapshot | null,
  shown: Set<string>,
  read: (slug: string) => PipelineState | null,
  inScope: (s: PipelineState) => boolean,
): string[] {
  const base = departureBaseline(prev);
  if (base === null) return [];
  return Object.entries(base.rows)
    .filter(([slug]) => !shown.has(slug))
    .map(([slug, { phase, pr: shownPr }]) => {
      const state = read(slug);
      const how = howEnded(phase, state, state ? inScope(state) : true);
      const pr = state?.pr ?? shownPr;
      return `- ${pr !== undefined ? `#${pr} ` : ""}${slug} — ${how}`;
    });
}
