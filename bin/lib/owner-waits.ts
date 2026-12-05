/**
 * `flow ls --waits`: how long owner-needed pauses lasted, derived from the
 * `phase.transition` telemetry the phase writer already records. A row's
 * `since_prev_ms` is the dwell time in the phase being left, so a row whose
 * `from` is an owner-needed phase measures one pause — including pauses that
 * ended in a cancel or a redirect rather than an answer.
 */

import * as fs from "node:fs";
import { OWNER_NEEDED_PHASES, REASON_BY_PHASE } from "./owner-needed-phases";
import { formatDuration } from "./time";

export type OwnerWait = {
  slug: string;
  phase: string;
  ms: number;
  ts: string;
  repo: string | null;
};

export type OwnerWaitFilter = {
  /** `YYYY-MM-DD`; keeps rows at or after it. */
  since?: string;
  /** Keeps a row when its recorded repo path matches; a row with no repo is dropped. */
  sameRepo?: (repo: string) => boolean;
};

export function ownerWaitsFrom(
  lines: string[],
  opts: OwnerWaitFilter = {},
): OwnerWait[] {
  const waits: OwnerWait[] = [];
  const parsed = (line: string): Record<string, unknown> | null => {
    try {
      return JSON.parse(line) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  // A row written from a session that is not the pipeline's own (a /clear after PR open) has slug and repo nulled; its repo is the one the slug's other rows carry.
  const repoBySlug = new Map<string, string>();
  for (const line of lines) {
    const r = parsed(line);
    if (r && typeof r.slug === "string" && typeof r.repo === "string") {
      repoBySlug.set(r.slug, r.repo);
    }
  }
  for (const line of lines) {
    if (line.trim() === "") continue;
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (e.event !== "phase.transition") continue;
    const attrs = (e.attrs ?? {}) as Record<string, unknown>;
    const { from, to, since_prev_ms: ms } = attrs;
    const slug =
      typeof e.slug === "string" && e.slug !== ""
        ? e.slug
        : typeof attrs.unmatched_slug === "string"
          ? attrs.unmatched_slug
          : "";
    if (slug === "") continue;
    if (typeof from !== "string" || !OWNER_NEEDED_PHASES.has(from)) continue;
    if (to === from) continue;
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) continue;
    const ts = typeof e.ts === "string" ? e.ts : "";
    if (opts.since !== undefined && ts < opts.since) continue;
    const repo =
      typeof e.repo === "string" ? e.repo : (repoBySlug.get(slug) ?? null);
    if (opts.sameRepo && (repo === null || !opts.sameRepo(repo))) continue;
    waits.push({ slug, phase: from, ms, ts, repo });
  }
  return waits;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const duration = (ms: number | null): string =>
  ms === null ? "n/a" : formatDuration(ms) || "0s";

export function renderWaitSummary(waits: OwnerWait[]): string {
  if (waits.length === 0) return "no waits on you recorded in this repo yet";
  const byPhase = new Map<string, number[]>();
  for (const w of waits) {
    byPhase.set(w.phase, [...(byPhase.get(w.phase) ?? []), w.ms]);
  }
  const row = (label: string, ms: number[]): string =>
    `  ${label} — ${ms.length} ${ms.length === 1 ? "pause" : "pauses"}, median ${duration(median(ms))}`;
  return [
    "Time each pipeline spent waiting on you, by pause:",
    ...[...byPhase]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([phase, ms]) => row(REASON_BY_PHASE[phase] ?? phase, ms)),
    row(
      "all pauses waiting on you",
      waits.map((w) => w.ms),
    ),
  ].join("\n");
}

/** Reads the telemetry log (absent or unreadable reads as empty) and prints the summary. */
export function runWaitSummary(
  logPath: string,
  opts: OwnerWaitFilter = {},
): string {
  let raw = "";
  try {
    raw = fs.readFileSync(logPath, "utf8");
  } catch {
    // no log yet: the summary says there are no waits
  }
  return renderWaitSummary(ownerWaitsFrom(raw.split("\n"), opts));
}
