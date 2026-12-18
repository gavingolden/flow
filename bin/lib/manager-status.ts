/**
 * `~/.flow/manager/status.md`: a regenerated snapshot of every unfinished
 * pipeline, owner-needed first and oldest first, under one limits line.
 * `renderManagerStatus` is pure text in, text out; `writeManagerStatus` is the
 * one writer the waiter and `flow-manager-prune` both call, so the shared list
 * is never left filtered once the manager is gone.
 */

import * as fs from "node:fs";
import { OWNER_NEEDED_PHASES } from "./owner-needed-phases";
import { managerFile, writeTextAtomic } from "./manager-home";
import { MEDIAN_RUN_COST_USD, money, reservedSpendUsd } from "./manager-limits";
import {
  holderCell,
  pauseHolder,
  type HolderContext,
  type PauseEvidence,
  type PauseHolder,
} from "./manager-pause-holder";
import { readManagerRecord, type ManagerMode } from "./manager-record";
import { readScope, repoNameForPath, stateInScope } from "./manager-scope";
import {
  medianLine,
  statusFacts,
  type LimitsView,
  type RunCost,
} from "./manager-status-facts";
import { FINISHED_PHASE_SET, type PipelineState } from "./state";

function waitingSince(s: PipelineState): number {
  const entry = [...(s.phaseLog ?? [])]
    .reverse()
    .find((e) => e.phase === s.phase);
  const t = Date.parse(entry?.at ?? s.updatedAt);
  return Number.isFinite(t) ? t : Date.parse(s.updatedAt) || 0;
}

/** Coarse on purpose: minutes under an hour, hours under two days, then days. */
function waitingLabel(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");

export type StatusView = {
  /** List only the pipelines this accepts. */
  inScope?: (s: PipelineState) => boolean;
};

type StatusExtra = {
  limits: LimitsView;
  /** The manager's mode, or null when no manager record exists. */
  mode?: ManagerMode | null;
  /** Manager approvals the owner or the pipeline later undid. */
  reversals: number;
  /** Per-run cost by slug; only `flow-manager-ctl status` computes it, since it reads transcripts. */
  costs?: Record<string, RunCost>;
  /** Local HH:MM of the waiter's last pass, bucketed to the minute so liveness alone rewrites the file at most once a minute. */
  aliveAt?: string;
  /** One line shown under the header, e.g. the executive's daily limit being reached. */
  budgetLine?: string;
  /** Pipelines the manager leaves to the owner: an active hold, or parked. */
  ownerHeld?: string[];
  /** Who holds each pause, from `statusFacts`; no evidence reads as the owner's. */
  evidence?: Record<string, PauseEvidence>;
};

export type WriteExtra = Pick<StatusExtra, "aliveAt" | "budgetLine">;

/** Named constants, not config keys: revisit if a week of prints flags more than one in four live rows. */
export const AGE_FLAG_MS = 24 * 3_600_000;
export const COST_FLAG_MULTIPLE = 1.5;

export function costFlag(usd: number): string | null {
  if (usd < COST_FLAG_MULTIPLE * MEDIAN_RUN_COST_USD) return null;
  return `${money(usd)} (${(usd / MEDIAN_RUN_COST_USD).toFixed(1)}x a typical run, ${money(MEDIAN_RUN_COST_USD)})`;
}

export function ageFlag(waitedMs: number): string | null {
  if (waitedMs < AGE_FLAG_MS) return null;
  return `waiting ${Math.floor(waitedMs / AGE_FLAG_MS)}d on you`;
}

const MODE_LINE = {
  drive: "Mode: drive — prepared messages are sent to pipelines",
  watch: "Mode: watch — nothing is sent to pipelines except a note",
  none: "Mode: no manager running",
};

/** Who holds each owner-needed row's pause, from the evidence; the one map the cells, age flags and head-line counts all read. */
export function holdersFor(
  states: PipelineState[],
  extra: Pick<StatusExtra, "mode" | "limits" | "ownerHeld" | "evidence">,
  now: Date,
): Record<string, PauseHolder> {
  const l = extra.limits;
  const ctx: HolderContext = {
    mode: extra.mode,
    ownerHeld: new Set([...l.atExchangeLimit, ...(extra.ownerHeld ?? [])]),
    commitmentsFull: l.commitments >= l.commitmentCap,
    budgetReached: l.spentUsd + reservedSpendUsd(1) > l.budgetUsd,
    nowMs: now.getTime(),
  };
  return Object.fromEntries(
    states
      .filter((s) => OWNER_NEEDED_PHASES.has(s.phase))
      .map((s) => [s.slug, pauseHolder(s, extra.evidence?.[s.slug], ctx)]),
  );
}

/** The two lines every status print opens with: the mode, and how many live pipelines need whom. */
export function statusHeadLines(
  rows: PipelineState[],
  mode: ManagerMode | null | undefined,
  holders: Record<string, PauseHolder>,
): string[] {
  const who = (w: PauseHolder["who"]) =>
    rows.filter((s) => holders[s.slug]?.who === w).length;
  return [
    MODE_LINE[mode ?? "none"],
    `Live pipelines: ${rows.length} · ${who("owner")} need you${mode === "drive" ? ` · ${who("manager")} awaiting the manager's decision · ${who("pipeline")} with the pipeline (answer sent)` : ""}`,
  ];
}

export function limitsLine(a: LimitsView): string {
  const atLimit = a.atExchangeLimit.length
    ? a.atExchangeLimit.join(", ")
    : "none";
  return `Limits: ${a.commitments}/${a.commitmentCap} runs committed · ${money(a.spentUsd)} of ${money(a.budgetUsd)} decision calls today (window turns not included) · at exchange limit: ${atLimit}`;
}

export function renderManagerStatus(
  states: PipelineState[],
  now: Date,
  extra: StatusExtra,
  view: StatusView = {},
): string {
  const visible = (s: PipelineState) => view.inScope?.(s) ?? true;
  const rows = states
    .filter((s) => !FINISHED_PHASE_SET.has(s.phase) && visible(s))
    .map((s) => ({
      s,
      since: waitingSince(s),
      needed: OWNER_NEEDED_PHASES.has(s.phase),
    }))
    .sort(
      (a, b) =>
        Number(b.needed) - Number(a.needed) ||
        a.since - b.since ||
        a.s.slug.localeCompare(b.s.slug),
    );

  const live = rows.map((r) => r.s);
  const holders = holdersFor(live, extra, now);
  const lines = [
    "# Manager status",
    "",
    `Generated ${now.toISOString()}${extra.aliveAt ? ` · watcher last alive at ${extra.aliveAt}` : ""}`,
    "",
    ...statusHeadLines(live, extra.mode, holders),
    limitsLine(extra.limits),
    `Manager approvals later redirected or cancelled: ${extra.reversals}`,
    ...(extra.costs
      ? [
          medianLine(
            extra.costs,
            rows.map((r) => r.s.slug),
          ),
        ]
      : []),
    "",
    ...(extra.budgetLine ? [extra.budgetLine, ""] : []),
  ];
  const costs = extra.costs;
  if (rows.length === 0) {
    const hidden = view.inScope
      ? states.filter((s) => !FINISHED_PHASE_SET.has(s.phase) && !visible(s))
          .length
      : 0;
    lines.push(
      hidden > 0
        ? `No unfinished pipelines in scope (${hidden} not in scope — flow ls lists them).`
        : "No unfinished pipelines.",
    );
  } else {
    lines.push(
      `| Pipeline | Repo | Epic | Phase | Owner action | Waiting |${costs ? " Plan approved by | Run cost |" : ""}`,
      `| --- | --- | --- | --- | --- | --- |${costs ? " --- | --- |" : ""}`,
    );
    for (const { s, since, needed } of rows) {
      const holder = holders[s.slug];
      const age =
        needed && holder?.who === "owner"
          ? ageFlag(now.getTime() - since)
          : null;
      const longWait = age ? ` — ${age}` : "";
      const what = cell(holder === undefined ? s.phase : holderCell(s, holder));
      const action = needed
        ? `${s.pr !== undefined ? `#${s.pr} ` : ""}${what}${longWait}`
        : "-";
      const c = costs?.[s.slug];
      const extraCells = costs
        ? ` ${c?.approvedBy ?? "-"} | ${c?.usd == null ? "-" : (costFlag(c.usd) ?? money(c.usd))} |`
        : "";
      lines.push(
        `| ${cell(s.slug)} | ${cell(repoNameForPath(s.repo))} | ${cell(s.epic?.slug ?? "-")} | ${cell(s.phase)} | ${action} | ${waitingLabel(now.getTime() - since)} |${extraCells}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Regenerates `status.md`. Filtered to the manager's scope only while a manager record exists and a scope file is readable; otherwise the full table. Run costs are not computed here: they read transcripts, and this runs on every waiter pass. */
export function writeManagerStatus(
  states: PipelineState[],
  now: Date,
  extra: WriteExtra,
  home: string,
): { path: string; changed: boolean } {
  const scope = readScope(home);
  const record = readManagerRecord(home);
  const view: StatusView =
    scope && record
      ? { inScope: (s: PipelineState) => stateInScope(s, scope) }
      : {};
  const shown = states.filter((s) => view.inScope?.(s) ?? true);
  const text = renderManagerStatus(
    states,
    now,
    { ...extra, mode: record?.mode ?? null, ...statusFacts(shown, home, now) },
    view,
  );
  const file = managerFile("status.md", home);
  const stamp = (t: string) => t.replace(/^Generated \S+/m, "Generated");
  let before = "";
  try {
    before = fs.readFileSync(file, "utf8");
  } catch {
    // first write
  }
  const changed = stamp(before) !== stamp(text);
  if (changed) writeTextAtomic(file, text);
  return { path: file, changed };
}
