/**
 * Transition detection for a manager window's waiter: a pure diff of the
 * seen store (`<home>/waiter-seen.json`) against the current state
 * files. The first pass (no store), and a paused pipeline entering the scope,
 * raise a `new` event for each in-scope pipeline paused on the owner other
 * than checkpoint-pending-clear, so a fresh manager works the pauses already
 * waiting; the first pass raises nothing else. Only in-scope pipelines produce events; out-of-scope ones stay in the
 * store so a later scope change never replays old transitions. The one
 * exception is `new-candidate`, a names-only event for a newly seen
 * out-of-scope pipeline while a focus note says the owner is still deciding
 * what to cover.
 */

import * as fs from "node:fs";
import { OWNER_NEEDED_PHASES } from "./owner-needed-phases";
import { managerFile, writeJsonAtomic } from "./manager-home";
import { isWakePhase } from "./manager-phases";
import { repoNameForPath, type ScopeFile } from "./manager-scope";
import {
  FINISHED_PHASE_SET,
  phaseEnteredAt,
  type PipelineState,
} from "./state";

export type SeenEntry = {
  phase: string;
  phaseEnteredAt: string;
  repo: string;
  missingPolls?: number;
  staleProposedAt?: string;
  /** Whether the pipeline was in scope on the last poll, so `gone` stays scoped without its state file. */
  scoped?: boolean;
  /** The PR state a `merged-out-of-band` event already fired for. */
  oobFired?: string;
};

export type SeenStore = {
  version: 1;
  baselinedAt: string;
  scopeUpdatedAt?: string;
  pipelines: Record<string, SeenEntry>;
};

export type WakeEventKind =
  | "transition"
  | "new"
  | "gone"
  | "merged-out-of-band"
  | "stale"
  | "idle"
  | "scope-changed"
  | "new-candidate"
  | "decision-ready"
  | "reply"
  | "mode-changed"
  | "limit-reached";

export type WakeEvent = {
  kind: WakeEventKind;
  slug?: string;
  repo?: string;
  epic?: string;
  from?: string;
  to?: string;
  /** `decision-ready` and `reply`: the decision the message belongs to. */
  decisionId?: string;
  /** `limit-reached` only: the summary the owner is to read, when the log line carries one. */
  text?: string;
  /** `decision-ready` only: what Finish left in the decision folder. */
  outcome?: "message" | "escalation" | "owner-line";
};

export const STALE_DAYS = 7;
export const QUEUE_PASS_SEC = 60;
const GONE_AFTER_POLLS = 2;
const DAY_MS = 86_400_000;

/** A pause the owner is already holding: raised as `new` on the baseline and on scope entry. */
function inheritedPause(s: PipelineState): boolean {
  return (
    OWNER_NEEDED_PHASES.has(s.phase) && s.phase !== "checkpoint-pending-clear"
  );
}

function lastActivityMs(s: PipelineState): number {
  const last = s.phaseLog?.[s.phaseLog.length - 1]?.at ?? s.updatedAt;
  const t = Date.parse(last);
  return Number.isFinite(t) ? t : Date.parse(s.updatedAt) || 0;
}

export function diffSnapshot(
  seen: SeenStore | null,
  states: PipelineState[],
  now: Date,
  opts: {
    inScope: (s: PipelineState) => boolean;
    scope: ScopeFile | null;
    stopWhenIdle?: boolean;
    /** Wake events already raised and not yet acked: idle waits until the manager has worked them. */
    outstanding?: boolean;
  },
): { events: WakeEvent[]; next: SeenStore } {
  const events: WakeEvent[] = [];
  const pipelines: Record<string, SeenEntry> = {};
  const baseline = seen === null;
  const hasFocus = (opts.scope?.focus?.length ?? 0) > 0;
  const live = new Set(states.map((s) => s.slug));

  for (const s of states) {
    const prior = seen?.pipelines[s.slug];
    const entered = phaseEnteredAt(s);
    const scoped = opts.inScope(s);
    const repo = repoNameForPath(s.repo);
    const entry: SeenEntry = {
      phase: s.phase,
      phaseEnteredAt: entered,
      repo,
      scoped,
    };
    if (prior?.staleProposedAt) entry.staleProposedAt = prior.staleProposedAt;
    if (prior?.oobFired && prior.phase === s.phase) {
      entry.oobFired = prior.oobFired;
    }
    pipelines[s.slug] = entry;
    if (baseline) {
      if (scoped && inheritedPause(s)) {
        events.push({ kind: "new", slug: s.slug, repo, to: s.phase });
      }
      continue;
    }

    if (!prior) {
      if (scoped) {
        events.push({ kind: "new", slug: s.slug, repo, to: s.phase });
      } else if (hasFocus && !FINISHED_PHASE_SET.has(s.phase)) {
        events.push({
          kind: "new-candidate",
          slug: s.slug,
          repo,
          ...(s.epic ? { epic: s.epic.slug } : {}),
        });
      }
      continue;
    }
    if (!scoped) continue;
    if (prior.scoped === false && inheritedPause(s)) {
      events.push({ kind: "new", slug: s.slug, repo, to: s.phase });
      continue;
    }

    const changed = prior.phase !== s.phase || prior.phaseEnteredAt !== entered;
    if (
      changed &&
      isWakePhase(s.phase) &&
      s.phase !== "checkpoint-pending-clear"
    ) {
      events.push({
        kind: "transition",
        slug: s.slug,
        repo,
        from: prior.phase,
        to: s.phase,
      });
    }
    if (
      !FINISHED_PHASE_SET.has(s.phase) &&
      !entry.staleProposedAt &&
      now.getTime() - lastActivityMs(s) >= STALE_DAYS * DAY_MS
    ) {
      entry.staleProposedAt = now.toISOString();
      events.push({ kind: "stale", slug: s.slug, repo, to: s.phase });
    }
  }

  if (seen) {
    for (const [slug, prior] of Object.entries(seen.pipelines)) {
      if (live.has(slug)) continue;
      const missing = (prior.missingPolls ?? 0) + 1;
      if (missing >= GONE_AFTER_POLLS) {
        if (prior.scoped) {
          events.push({
            kind: "gone",
            slug,
            repo: prior.repo,
            from: prior.phase,
          });
        }
        continue;
      }
      pipelines[slug] = { ...prior, missingPolls: missing };
    }
  }

  const scopeUpdatedAt = opts.scope?.updatedAt;
  if (
    !baseline &&
    opts.scope?.source === "cli" &&
    seen.scopeUpdatedAt !== undefined &&
    scopeUpdatedAt !== seen.scopeUpdatedAt
  ) {
    events.push({ kind: "scope-changed" });
  }

  if (!baseline && opts.stopWhenIdle && !opts.outstanding) {
    // An empty or unmatched scope has nothing to be idle about: it never stops the manager.
    const everScoped =
      states.some((s) => opts.inScope(s)) ||
      Object.values(seen?.pipelines ?? {}).some((p) => p.scoped);
    const idle = states
      .filter((s) => opts.inScope(s) && !FINISHED_PHASE_SET.has(s.phase))
      .every((s) => OWNER_NEEDED_PHASES.has(s.phase));
    if (everScoped && idle) events.push({ kind: "idle" });
  }

  return {
    events,
    next: {
      version: 1,
      baselinedAt: seen?.baselinedAt ?? now.toISOString(),
      ...(scopeUpdatedAt ? { scopeUpdatedAt } : {}),
      pipelines,
    },
  };
}

function seenPath(home: string): string {
  return managerFile("waiter-seen.json", home);
}

/** Tolerant: a missing or malformed store reads as null, which re-baselines silently. */
export function readSeen(home: string): SeenStore | null {
  try {
    const v = JSON.parse(fs.readFileSync(seenPath(home), "utf8")) as SeenStore;
    if (
      v?.version === 1 &&
      typeof v.baselinedAt === "string" &&
      typeof v.pipelines === "object" &&
      v.pipelines !== null
    ) {
      return v;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeSeen(store: SeenStore, home: string): void {
  writeJsonAtomic(seenPath(home), store);
}
