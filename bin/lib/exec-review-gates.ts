/**
 * The refusals that need no document: a pause that waited too long, and the
 * exchange, commitment and spend limits. The counts come from the per-repo
 * records through `manager-limits`; nothing here decides a reset.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { decisionOrder, listDecisions, type PauseKey } from "./decision-store";
import { readJudgeRecord } from "./exec-review-outcome";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { RefusalId } from "./exec-review-types";
import { readManagerConfig } from "./manager-config";
import { writeJsonAtomic } from "./manager-home";
import {
  callCount,
  commitmentCount,
  exchangeCount,
  reservedSpendUsd,
} from "./manager-limits";
import { readManagerLog } from "./manager-log";
import { names, readOwnerWords } from "./manager-owner-words";
import {
  alertBudgetOnce,
  dailySpendFrom,
  dailySpendUsd,
} from "./manager-spend";
import { phaseEnteredAt, type PipelineState } from "./state";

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

export function gateRefusal(a: {
  home: string;
  repo: string;
  state: PipelineState;
  pauseKey: PauseKey;
  stamp: string;
  deps: ExecReviewDeps;
}):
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
  const log = readManagerLog({ repo: a.repo }, home);
  const used = Math.max(
    exchangeCount({ log, ownerPrompts, state, pauseKey: a.pauseKey }),
    callCount({ log, ownerPrompts, state, pauseKey: a.pauseKey }),
  );
  if (used >= cfg.maxExchangesPerPause) {
    return { failed: "exchange-limit", finalExchange: false };
  }
  if (commitmentCount({ log, ownerPrompts }) >= cfg.maxCommitments) {
    return { failed: "commitment-limit", finalExchange: false };
  }
  if (budgetReached(home, deps)) {
    alertBudgetOnce(deps.now(), deps.notify, home, deps.readConfig, a.repo);
    return { failed: "budget-reached", finalExchange: false };
  }
  return { failed: null, finalExchange: used + 1 >= cfg.maxExchangesPerPause };
}
