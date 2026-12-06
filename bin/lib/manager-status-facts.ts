/**
 * What the status table shows beyond the pipeline rows: the counts against
 * their limits, the day's decision spend and how many of the orchestrator's
 * approvals were later undone. Every number is read from the repo's own home;
 * none is stored.
 */

import { pauseKeyForPhase } from "./decision-store";
import {
  callCount,
  commitmentCount,
  exchangeCount,
  type CountArgs,
} from "./manager-limits";
import { readManagerConfig } from "./manager-config";
import { readManagerLog, type ManagerLogEntry } from "./manager-log";
import { readOwnerWords } from "./manager-owner-words";
import { limitEscalations } from "./manager-escalations";
import { readStandingRecords } from "./manager-standing";
import { dailySpendFrom } from "./manager-spend";
import type { ReadConfigFile } from "./modules-config";
import { FINISHED_PHASE_SET, type PipelineState } from "./state";

export type LimitsView = {
  atExchangeLimit: string[];
  commitments: number;
  commitmentCap: number;
  spentUsd: number;
  budgetUsd: number;
};

export type StatusFacts = { limits: LimitsView; reversals: number };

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

/** Orchestrator approvals later undone: the owner reversed it, or the pipeline went back to planning. Each approval counts once. */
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

/** Who approved the pipeline's plan last: the owner, the orchestrator, or nobody yet. */
export function approvedBy(
  log: ManagerLogEntry[],
  slug: string,
): "owner" | "orchestrator" | "-" {
  let by: "owner" | "orchestrator" | "-" = "-";
  for (const e of log) {
    const d = e.decision;
    if (e.kind !== "decision" || e.slug !== slug || d === undefined) continue;
    if (d.kind === "plan" && d.action === "approve") {
      by = d.by === "owner" ? "owner" : "orchestrator";
    }
  }
  return by;
}

export function statusFacts(
  states: PipelineState[],
  home: string,
  now: Date,
  read?: ReadConfigFile,
): StatusFacts {
  const cfg = readManagerConfig(read);
  const log = readManagerLog({}, home);
  const ownerPrompts = readOwnerWords(home);
  const escalations = limitEscalations(readStandingRecords(home));
  const atExchangeLimit: string[] = [];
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
  };
}
