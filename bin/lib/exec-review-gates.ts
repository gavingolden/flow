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
import { readJudgeRecord } from "./exec-review-outcome";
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
  screenRedirectCount,
} from "./manager-limits";
import { readManagerLog } from "./manager-log";
import { names, readOwnerWords, type OwnerWords } from "./manager-owner-words";
import { readStandingRecords } from "./manager-standing";
import { alertLimitOnce, dailySpendFrom, dailySpendUsd } from "./manager-spend";
import { phaseEnteredAt, type PipelineState } from "./state";

const DAY_MS = 86_400_000;

type FirstSeen = Record<string, { at: string; parked: boolean }>;

function firstSeenFile(home: string): string {
  return path.join(home, "first-seen.json");
}

export function readFirstSeen(home: string): FirstSeen {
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
 * True when today's spend plus the reservation would pass the daily budget.
 * With no `forId` (the decide-time gate, for a decision that does not exist
 * yet) the reservation is the one arriving call: a judgment that fits today's
 * actual spend is created and waits queued behind the running ones. For an
 * existing decision it is its own call, the other running ones, the queued ones
 * ahead of it in line, and each landed one whose log line is not written yet
 * (at its recorded cost when it has one), so the one first in line can always
 * start when there is room for one call.
 */
export function budgetReached(
  home: string,
  deps: ExecReviewDeps,
  forId?: string,
): boolean {
  const cfg = readManagerConfig(deps.readConfig);
  if (forId === undefined) {
    return (
      dailySpendUsd(deps.now(), home) + reservedSpendUsd(1) > cfg.dailyBudgetUsd
    );
  }
  const entries = readManagerLog({}, home);
  const spend = dailySpendFrom(entries, deps.now());
  const all = listDecisions(home);
  const me = all.find((d) => d.id === forId);
  const calls = all.filter((d) => {
    if (d.id === forId) return false;
    if (d.state === "running") return true;
    return (
      d.state === "queued" && (me === undefined || decisionOrder(d, me) < 0)
    );
  }).length;
  const landed = all.filter((d) => d.state === "landed");
  const logged = new Set(
    landed.length === 0
      ? []
      : entries
          .filter((l) => l.kind === "decision" && l.repo === landed[0].repo)
          .map((l) => l.decision?.decisionId),
  );
  const unlogged = landed
    .filter((d) => !logged.has(d.id))
    .reduce(
      (sum, d) =>
        sum +
        (readJudgeRecord(home, d.id, deps)?.costUsd ?? reservedSpendUsd(1)),
      0,
    );
  return spend + reservedSpendUsd(1 + calls) + unlogged > cfg.dailyBudgetUsd;
}

/** Logs and notifies the repo's one budget summary of the local day. */
export function alertBudgetReached(
  home: string,
  repo: string,
  deps: ExecReviewDeps,
): boolean {
  const cfg = readManagerConfig(deps.readConfig);
  const now = deps.now();
  return alertLimitOnce({
    at: "budget",
    home,
    repo,
    now,
    notify: deps.notify,
    text: limitSummary({
      at: "budget",
      commitments: commitmentCount({
        log: readManagerLog({ repo }, home),
        ownerPrompts: readOwnerWords(home),
      }),
      cap: cfg.maxCommitments,
      spentUsd: dailySpendUsd(now, home),
      budgetUsd: cfg.dailyBudgetUsd,
    }),
    resetAt: "",
  });
}

type LimitArgs = {
  home: string;
  repo: string;
  state: PipelineState;
  pauseKey: PauseKey;
  deps: ExecReviewDeps;
  /** An opinion commits the owner to nothing, so the commitment limit never holds it. */
  opinion?: boolean;
};

function limitCounts(
  a: LimitArgs,
  ownerPrompts: OwnerWords[],
): { used: number; commitments: number; screenRedirects: number } {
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
    screenRedirects: screenRedirectCount(counted),
  };
}

function reachedLimit(
  counts: { used: number; commitments: number },
  deps: ExecReviewDeps,
  opinion = false,
): "exchange-limit" | "commitment-limit" | null {
  const cfg = readManagerConfig(deps.readConfig);
  if (counts.used >= cfg.maxExchangesPerPause) return "exchange-limit";
  if (!opinion && counts.commitments >= cfg.maxCommitments) {
    return "commitment-limit";
  }
  return null;
}

/** The exchange or commitment limit this pause has reached, or null; reads the records and changes nothing. */
export function limitRefusal(
  a: LimitArgs,
): "exchange-limit" | "commitment-limit" | null {
  return reachedLimit(
    limitCounts(a, readOwnerWords(a.home)),
    a.deps,
    a.opinion,
  );
}

/** The limit a queued decision has reached before it starts, against the pipeline state its caller just read; null when it has no pause. */
export function queuedLimit(
  home: string,
  meta: DecisionMeta,
  state: PipelineState,
  deps: ExecReviewDeps,
): "exchange-limit" | "commitment-limit" | null {
  if (meta.pauseKey === undefined) return null;
  return limitRefusal({
    home,
    repo: meta.repo,
    state,
    pauseKey: meta.pauseKey,
    deps,
    opinion: meta.prep?.opinion !== undefined,
  });
}

export function gateRefusal(
  a: LimitArgs & { stamp: string },
):
  | { failed: RefusalId; finalExchange: false; screenRedirects: number }
  | { failed: null; finalExchange: boolean; screenRedirects: number } {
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
    if (!woken) {
      return { failed: "parked", finalExchange: false, screenRedirects: 0 };
    }
  }
  const counts = limitCounts(a, ownerPrompts);
  const limit = reachedLimit(counts, deps, a.opinion);
  const alert = {
    home,
    repo: a.repo,
    now: deps.now(),
    notify: deps.notify,
  };
  const { screenRedirects } = counts;
  if (limit === "exchange-limit") {
    return { failed: limit, finalExchange: false, screenRedirects };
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
    return { failed: limit, finalExchange: false, screenRedirects };
  }
  if (budgetReached(home, deps)) {
    alertBudgetReached(home, a.repo, deps);
    return { failed: "budget-reached", finalExchange: false, screenRedirects };
  }
  return {
    failed: null,
    finalExchange: counts.used + 1 >= cfg.maxExchangesPerPause,
    screenRedirects,
  };
}
