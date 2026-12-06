/**
 * `flow-manager-ctl status`: the status table with each covered pipeline's run
 * cost. It is the only place run costs are computed, because they read session
 * transcripts and the waiter's status write runs on every pass.
 */

import { computeCost, type CostBreakdown } from "./cost";
import { readManagerRecord } from "./manager-record";
import { readScope, stateInScope } from "./manager-scope";
import { renderManagerStatus, type RunCost } from "./manager-status";
import { approvedBy, statusFacts } from "./manager-status-facts";
import { readManagerLog } from "./manager-log";
import { listStates, FINISHED_PHASE_SET } from "./state";

export type StatusDeps = {
  home: string;
  now: Date;
  stateDir?: string;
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
  return renderManagerStatus(
    states,
    d.now,
    { ...statusFacts(states, d.home, d.now), costs },
    { inScope },
  );
}
