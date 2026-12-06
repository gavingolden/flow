/**
 * The refusals that need no document: a pause that waited too long, and the
 * exchange, commitment and spend limits. The counts come from the per-repo
 * records through `manager-limits`; nothing here decides a reset.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  decisionOrder,
  listDecisions,
  type DecisionMeta,
  type PauseKey,
} from "./decision-store";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { RefusalId } from "./exec-review-types";
import { readManagerConfig } from "./manager-config";
import { limitEscalations } from "./manager-escalations";
import { writeJsonAtomic } from "./manager-home";
import {
  callCount,
  commitmentCount,
  exchangeCount,
  lastCommitmentReset,
  limitSummary,
  reservedSpendUsd,
} from "./manager-limits";
import { readManagerLog } from "./manager-log";
import { names, readOwnerWords, type OwnerWords } from "./manager-owner-words";
import { readStandingRecords } from "./manager-standing";
import { alertLimitOnce, dailySpendUsd } from "./manager-spend";
import { phaseEnteredAt, readState, type PipelineState } from "./state";

const DAY_MS = 86_400_000;

type FirstSeen = Record<string, { at: string; parked: boolean }>;

function firstSeenFile(home: string): string {
  return path.join(home, "first-seen.json");
}

function readFirstSeen(home: string): FirstSeen {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(firstSeenFile(home), "utf8"));
    return typeof v === "object" && v !== null ? (v as FirstSeen) : {};
  } catch {
    return {};
  }
}

/** Records the first time the helper saw this pause; parked when it was already older than the limit then. */
export function firstSight(
  home: string,
  state: PipelineState,
  stamp: string,
  now: Date,
  parkedAfterDays: number,
): { at: string; parked: boolean } {
  const key = `${state.slug}|${stamp}`;
  const seen = readFirstSeen(home);
  if (seen[key]) return seen[key];
  const entered = Date.parse(phaseEnteredAt(state));
  const entry = {
    at: now.toISOString(),
    parked:
      !Number.isNaN(entered) &&
      now.getTime() - entered > parkedAfterDays * DAY_MS,
  };
  writeJsonAtomic(firstSeenFile(home), { ...seen, [key]: entry });
  return entry;
}

/**
 * True when today's spend plus the reservation reaches the daily budget. With
 * no `forId` (a decision that does not exist yet) every running and queued
 * judgment is reserved. For an existing decision only the other running ones
 * and the queued ones ahead of it in line are, so the one first in line can
 * always start when there is room for one call.
 */
export function budgetReached(
  home: string,
  deps: ExecReviewDeps,
  forId?: string,
): boolean {
  const cfg = readManagerConfig(deps.readConfig);
  const all = listDecisions(home);
  const me = forId === undefined ? undefined : all.find((d) => d.id === forId);
  const reserved = all.filter((d) => {
    if (forId === undefined)
      return d.state === "running" || d.state === "queued";
    if (d.id === forId) return false;
    if (d.state === "running") return true;
    return (
      d.state === "queued" && (me === undefined || decisionOrder(d, me) < 0)
    );
  }).length;
  return (
    dailySpendUsd(deps.now(), home) + reservedSpendUsd(reserved) >=
    cfg.dailyBudgetUsd
  );
}

type LimitArgs = {
  home: string;
  repo: string;
  state: PipelineState;
  pauseKey: PauseKey;
  deps: ExecReviewDeps;
};

function limitCounts(
  a: LimitArgs,
  ownerPrompts: OwnerWords[],
): { used: number; commitments: number } {
  const { home, state } = a;
  const log = readManagerLog({ repo: a.repo }, home);
  const escalations = limitEscalations(readStandingRecords(home));
  const counted = {
    log,
    ownerPrompts,
    escalations,
    state,
    pauseKey: a.pauseKey,
  };
  return {
    used: Math.max(exchangeCount(counted), callCount(counted)),
    commitments: commitmentCount({ log, ownerPrompts }),
  };
}

function reachedLimit(
  counts: { used: number; commitments: number },
  deps: ExecReviewDeps,
): "exchange-limit" | "commitment-limit" | null {
  const cfg = readManagerConfig(deps.readConfig);
  if (counts.used >= cfg.maxExchangesPerPause) return "exchange-limit";
  if (counts.commitments >= cfg.maxCommitments) return "commitment-limit";
  return null;
}

/** The exchange or commitment limit this pause has reached, or null; reads the records and changes nothing. */
export function limitRefusal(
  a: LimitArgs,
): "exchange-limit" | "commitment-limit" | null {
  return reachedLimit(limitCounts(a, readOwnerWords(a.home)), a.deps);
}

/** The limit a queued decision has reached before it starts; null when it has no pause or its pipeline is gone. */
export function queuedLimit(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): "exchange-limit" | "commitment-limit" | null {
  const state = readState(meta.slug, deps.stateDir);
  if (state === null || meta.pauseKey === undefined) return null;
  return limitRefusal({
    home,
    repo: meta.repo,
    state,
    pauseKey: meta.pauseKey,
    deps,
  });
}

export function gateRefusal(
  a: LimitArgs & { stamp: string },
):
  | { failed: RefusalId; finalExchange: false }
  | { failed: null; finalExchange: boolean } {
  const { home, state, deps } = a;
  const cfg = readManagerConfig(deps.readConfig);
  const ownerPrompts = readOwnerWords(home);
  const sight = firstSight(
    home,
    state,
    a.stamp,
    deps.now(),
    cfg.parkedAfterDays,
  );
  if (sight.parked) {
    const since = Date.parse(phaseEnteredAt(state));
    const woken = ownerPrompts.some(
      (p) => Date.parse(p.ts) >= since && names(p.text, state.slug),
    );
    if (!woken) return { failed: "parked", finalExchange: false };
  }
  const counts = limitCounts(a, ownerPrompts);
  const limit = reachedLimit(counts, deps);
  const alert = {
    home,
    repo: a.repo,
    now: deps.now(),
    notify: deps.notify,
  };
  if (limit === "exchange-limit") {
    return { failed: limit, finalExchange: false };
  }
  if (limit === "commitment-limit") {
    alertLimitOnce({
      ...alert,
      at: "commitment",
      text: limitSummary({
        at: "commitment",
        commitments: counts.commitments,
        cap: cfg.maxCommitments,
        spentUsd: dailySpendUsd(alert.now, home),
        budgetUsd: cfg.dailyBudgetUsd,
      }),
      resetAt: lastCommitmentReset(ownerPrompts),
    });
    return { failed: limit, finalExchange: false };
  }
  if (budgetReached(home, deps)) {
    alertLimitOnce({
      ...alert,
      at: "budget",
      text: limitSummary({
        at: "budget",
        commitments: counts.commitments,
        cap: cfg.maxCommitments,
        spentUsd: dailySpendUsd(alert.now, home),
        budgetUsd: cfg.dailyBudgetUsd,
      }),
      resetAt: "",
    });
    return { failed: "budget-reached", finalExchange: false };
  }
  return {
    failed: null,
    finalExchange: counts.used + 1 >= cfg.maxExchangesPerPause,
  };
}
