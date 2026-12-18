/**
 * `flow-manager-ctl status`: the status table with each covered pipeline's run
 * cost. It is the only place run costs are computed, because they read session
 * transcripts and the waiter's status write runs on every pass. It also lists
 * the pipelines that left the table since the last verified print, and, only
 * from the manager window (`FLOW_MANAGER=1`), records what it printed.
 */

import { computeCost, type CostBreakdown } from "./cost";
import { readManagerRecord } from "./manager-record";
import { readScope, stateInScope } from "./manager-scope";
import {
  holdersFor,
  renderManagerStatus,
  statusHeadLines,
} from "./manager-status";
import {
  departureBaseline,
  departureLines,
  readPrinted,
  writePrinted,
} from "./manager-status-departures";
import { approvedBy, statusFacts, type RunCost } from "./manager-status-facts";
import { readManagerLog } from "./manager-log";
import { listStates, readState, FINISHED_PHASE_SET } from "./state";

export type StatusDeps = {
  home: string;
  now: Date;
  stateDir?: string;
  /** Defaults to process.env; only `FLOW_MANAGER=1` records the print snapshot. */
  env?: NodeJS.ProcessEnv;
  cost?: typeof computeCost;
};

export async function statusText(d: StatusDeps): Promise<string> {
  const scope = readScope(d.home);
  const inScope =
    scope && readManagerRecord(d.home)
      ? (s: Parameters<typeof stateInScope>[0]) => stateInScope(s, scope)
      : () => true;
  const states = listStates(d.stateDir).filter(inScope);
  const log = readManagerLog({}, d.home);
  const cost = d.cost ?? computeCost;
  const costs: Record<string, RunCost> = {};
  for (const s of states) {
    if (FINISHED_PHASE_SET.has(s.phase)) continue;
    const c: CostBreakdown = await cost(s);
    costs[s.slug] = {
      approvedBy: approvedBy(log, s.slug),
      usd: c.hasData ? c.total : null,
    };
  }
  const mode = readManagerRecord(d.home)?.mode ?? null;
  const facts = statusFacts(states, d.home, d.now, undefined, d.stateDir);
  const table = renderManagerStatus(
    states,
    d.now,
    { ...facts, costs, mode },
    { inScope },
  );
  const live = states.filter((s) => !FINISHED_PHASE_SET.has(s.phase));
  const shown = new Set(live.map((s) => s.slug));
  const prev = readPrinted(d.home);
  const departures = departureLines(
    prev,
    shown,
    (slug) => readState(slug, d.stateDir),
    inScope,
  );
  const base = departureBaseline(prev);
  const text = departures.length
    ? `${table}\nLeft the table since ${base!.at.slice(11, 16)} UTC:\n${departures.join("\n")}\n`
    : table;
  if ((d.env ?? process.env).FLOW_MANAGER === "1") {
    const rows = Object.fromEntries(
      live.map((s) => [
        s.slug,
        s.pr === undefined ? { phase: s.phase } : { phase: s.phase, pr: s.pr },
      ]),
    );
    writePrinted(
      {
        version: 1,
        printedAt: d.now.toISOString(),
        mode,
        rows,
        mustShow: [
          ...statusHeadLines(
            live,
            mode,
            holdersFor(live, { ...facts, mode }, d.now),
          ),
          ...departures,
        ],
        verified: false,
        since: base ?? { at: d.now.toISOString(), rows },
      },
      d.home,
    );
  }
  return text;
}
