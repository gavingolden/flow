/**
 * What the status table shows beyond the pipeline rows: the counts against
 * their limits, the day's decision spend and how many of the manager's
 * approvals were later undone. Every number is read from the repo's own home;
 * none is stored.
 */

import { pauseKeyForPhase, pauseStamp } from "./decision-store";
import { readFirstSeen } from "./exec-review-gates";
import {
  callCount,
  commitmentCount,
  exchangeCount,
  money,
  type CountArgs,
} from "./manager-limits";
import { readManagerConfig } from "./manager-config";
import { readManagerLog, type ManagerLogEntry } from "./manager-log";
import { names, readOwnerWords } from "./manager-owner-words";
import type { PauseEvidence } from "./manager-pause-holder";
import { readPauseEvidence } from "./manager-pause-evidence";
import { limitEscalations } from "./manager-escalations";
import { activeRecords, readStandingRecords } from "./manager-standing";
import { dailySpendFrom } from "./manager-spend";
import type { ReadConfigFile } from "./modules-config";
import {
  FINISHED_PHASE_SET,
  phaseEnteredAt,
  type PipelineState,
} from "./state";

export type LimitsView = {
  atExchangeLimit: string[];
  commitments: number;
  commitmentCap: number;
  spentUsd: number;
  budgetUsd: number;
};

export type StatusFacts = {
  limits: LimitsView;
  reversals: number;
  /** Pipelines whose pause the manager leaves to the owner: an active hold, or parked and not named by the owner since. */
  ownerHeld: string[];
  /** Per pipeline at a decidable pause: the records that name who holds it. */
  evidence: Record<string, PauseEvidence>;
};

export type RunCost = {
  approvedBy: "owner" | "manager" | "-";
  /** Null when the run has no recorded spend. */
  usd: number | null;
};

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function medianLine(
  costs: Record<string, RunCost>,
  slugs: string[],
): string {
  const part = (who: "owner" | "manager") => {
    const xs = slugs
      .map((s) => costs[s])
      .filter(
        (c): c is RunCost & { usd: number } =>
          c?.approvedBy === who && c.usd !== null,
      )
      .map((c) => c.usd);
    return `${who} ${xs.length ? `${money(median(xs))} (${xs.length} run${xs.length === 1 ? "" : "s"})` : "none"}`;
  };
  return `Median run cost by who approved the plan: ${part("owner")} · ${part("manager")}`;
}

type Approval = { id: string; slug: string; ts: string };

function orchestratorApprovals(log: ManagerLogEntry[]): Approval[] {
  const out: Approval[] = [];
  for (const e of log) {
    const d = e.decision;
    if (e.kind !== "decision" || e.slug === undefined || d === undefined) {
      continue;
    }
    if (d.action === "approve" && d.by !== "owner") {
      out.push({ id: d.decisionId, slug: e.slug, ts: e.ts });
    }
  }
  return out;
}

/** Manager approvals later undone: the owner reversed it, or the pipeline went back to planning. Each approval counts once. */
export function reversedApprovals(
  log: ManagerLogEntry[],
  states: PipelineState[],
): number {
  const reversed = new Set(
    log.filter((e) => e.kind === "decision-reversed").map((e) => e.decisionId),
  );
  const bySlug = new Map(states.map((s) => [s.slug, s]));
  let count = 0;
  for (const a of orchestratorApprovals(log)) {
    const s = bySlug.get(a.slug);
    const back = [
      ...(s?.phaseLog ?? []),
      ...(s ? [{ phase: s.phase, at: s.updatedAt }] : []),
    ].some(
      (p) => p.phase === "planning" && Date.parse(p.at) > Date.parse(a.ts),
    );
    if (reversed.has(a.id) || back) count++;
  }
  return count;
}

/** Who approved the pipeline's plan last: the owner, the manager, or nobody yet. */
export function approvedBy(
  log: ManagerLogEntry[],
  slug: string,
): "owner" | "manager" | "-" {
  let by: "owner" | "manager" | "-" = "-";
  for (const e of log) {
    const d = e.decision;
    if (e.kind !== "decision" || e.slug !== slug || d === undefined) continue;
    if (d.kind === "plan" && d.action === "approve") {
      by = d.by === "owner" ? "owner" : "manager";
    }
  }
  return by;
}

export function statusFacts(
  states: PipelineState[],
  home: string,
  now: Date,
  read?: ReadConfigFile,
  stateDir?: string,
): StatusFacts {
  const cfg = readManagerConfig(read);
  const log = readManagerLog({}, home);
  const ownerPrompts = readOwnerWords(home);
  const escalations = limitEscalations(readStandingRecords(home));
  const atExchangeLimit: string[] = [];
  const ownerHeld: string[] = [];
  const holds = new Set(
    activeRecords(readStandingRecords(home))
      .filter((r) => r.kind === "hold" && r.slug)
      .map((r) => r.slug),
  );
  const firstSeen = readFirstSeen(home);
  for (const state of states) {
    const pauseKey = pauseKeyForPhase(state.phase);
    if (pauseKey === null || FINISHED_PHASE_SET.has(state.phase)) continue;
    const counted: CountArgs = {
      log,
      ownerPrompts,
      escalations,
      state,
      pauseKey,
    };
    const used = Math.max(exchangeCount(counted), callCount(counted));
    if (used >= cfg.maxExchangesPerPause) atExchangeLimit.push(state.slug);
    const held = holds.has(state.slug);
    const sight = firstSeen[`${state.slug}|${pauseStamp(state)}`];
    const since = Date.parse(phaseEnteredAt(state));
    const woken = ownerPrompts.some(
      (p) => Date.parse(p.ts) >= since && names(p.text, state.slug),
    );
    if (held || (sight?.parked === true && !woken)) ownerHeld.push(state.slug);
  }
  return {
    limits: {
      atExchangeLimit: atExchangeLimit.sort(),
      commitments: commitmentCount({ log, ownerPrompts }),
      commitmentCap: cfg.maxCommitments,
      spentUsd: dailySpendFrom(log, now),
      budgetUsd: cfg.dailyBudgetUsd,
    },
    reversals: reversedApprovals(log, states),
    ownerHeld: ownerHeld.sort(),
    evidence: readPauseEvidence(states, home, log, stateDir),
  };
}
