/**
 * `~/.flow/manager/status.md`: a regenerated snapshot of every unfinished
 * pipeline, owner-needed first and oldest first, under one limits line.
 * `renderManagerStatus` is pure text in, text out; `writeManagerStatus` is the
 * one writer the waiter and `flow-manager-prune` both call, so the shared list
 * is never left filtered once the manager is gone.
 */

import * as fs from "node:fs";
import { OWNER_NEEDED_PHASES, REASON_BY_PHASE } from "./owner-needed-phases";
import { managerFile, writeTextAtomic } from "./manager-home";
import { money } from "./manager-limits";
import { readManagerRecord } from "./manager-record";
import { readScope, repoNameForPath, stateInScope } from "./manager-scope";
import { statusFacts, type LimitsView } from "./manager-status-facts";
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

export type RunCost = {
  approvedBy: "owner" | "orchestrator" | "-";
  /** Null when the run has no recorded spend. */
  usd: number | null;
};

type StatusExtra = {
  limits: LimitsView;
  /** Orchestrator approvals the owner or the pipeline later undid. */
  reversals: number;
  /** Per-run cost by slug; only `flow-manager-ctl status` computes it, since it reads transcripts. */
  costs?: Record<string, RunCost>;
  /** Local HH:MM of the waiter's last pass, bucketed to the minute so liveness alone rewrites the file at most once a minute. */
  aliveAt?: string;
  /** One line shown under the header, e.g. the executive's daily limit being reached. */
  budgetLine?: string;
  /** Pipelines whose manager ruling went unaccepted for 15 minutes: the owner answers in their window. */
  unpicked?: string[];
};

export type WriteExtra = Pick<
  StatusExtra,
  "aliveAt" | "budgetLine" | "unpicked"
>;

const SEVEN_DAYS_MS = 7 * 86_400_000;

export function limitsLine(a: LimitsView): string {
  const atLimit = a.atExchangeLimit.length
    ? a.atExchangeLimit.join(", ")
    : "none";
  return `Limits: ${a.commitments}/${a.commitmentCap} runs committed · ${money(a.spentUsd)} of ${money(a.budgetUsd)} decision calls today (window turns not included) · at exchange limit: ${atLimit}`;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function medianLine(costs: Record<string, RunCost>, slugs: string[]): string {
  const part = (who: "owner" | "orchestrator") => {
    const xs = slugs
      .map((s) => costs[s])
      .filter(
        (c): c is RunCost & { usd: number } =>
          c?.approvedBy === who && c.usd !== null,
      )
      .map((c) => c.usd);
    return `${who} ${xs.length ? `${money(median(xs))} (${xs.length} run${xs.length === 1 ? "" : "s"})` : "none"}`;
  };
  return `Median run cost by who approved the plan: ${part("owner")} · ${part("orchestrator")}`;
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

  const lines = [
    "# Manager status",
    "",
    `Generated ${now.toISOString()}${extra.aliveAt ? ` · watcher last alive at ${extra.aliveAt}` : ""}`,
    "",
    limitsLine(extra.limits),
    `Orchestrator approvals later redirected or cancelled: ${extra.reversals}`,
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
      const reason = extra.unpicked?.includes(s.slug)
        ? `approval not picked up — answer in window ${s.slug}`
        : (REASON_BY_PHASE[s.phase] ?? s.phase);
      const longWait =
        needed && now.getTime() - since >= SEVEN_DAYS_MS
          ? " — waited 7+ days on you"
          : "";
      const action = needed
        ? `${s.pr !== undefined ? `#${s.pr} ` : ""}${cell(reason)}${longWait}`
        : "-";
      const c = costs?.[s.slug];
      const extraCells = costs
        ? ` ${c?.approvedBy ?? "-"} | ${c?.usd == null ? "-" : money(c.usd)} |`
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
  const record = scope ? readManagerRecord(home) : null;
  const view: StatusView =
    scope && record
      ? { inScope: (s: PipelineState) => stateInScope(s, scope) }
      : {};
  const shown = states.filter((s) => view.inScope?.(s) ?? true);
  const text = renderManagerStatus(
    states,
    now,
    { ...extra, ...statusFacts(shown, home, now) },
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
