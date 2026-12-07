/**
 * Which open escalations still matter: one stays open until the send guard
 * closes it, but a pipeline that has since moved past its pause no longer
 * waits on the owner for it.
 */

import { pauseKeyForPhase, readDecisionMeta } from "./decision-store";
import type { LimitEscalation } from "./manager-limits";
import { activeRecords, readStandingRecords } from "./manager-standing";
import type { StandingRecord } from "./manager-standing";
import { readState } from "./state";

export function splitEscalations(
  home: string,
  stateDir?: string,
): { live: StandingRecord[]; gone: StandingRecord[] } {
  const live: StandingRecord[] = [];
  const gone: StandingRecord[] = [];
  for (const r of activeRecords(readStandingRecords(home))) {
    if (r.kind !== "escalation" || r.slug === undefined) continue;
    const state = readState(r.slug, stateDir);
    const meta = r.decisionId ? readDecisionMeta(home, r.decisionId) : null;
    const atPause =
      state !== null &&
      meta?.pauseKey !== undefined &&
      pauseKeyForPhase(state.phase) === meta.pauseKey;
    (atPause ? live : gone).push(r);
  }
  return { live, gone };
}

/** Every escalation record, open or closed, in the shape the limit counts read. */
export function limitEscalations(records: StandingRecord[]): LimitEscalation[] {
  return records
    .filter((r) => r.kind === "escalation" && r.slug !== undefined)
    .map((r) => ({
      id: r.id,
      slug: r.slug as string,
      ...(r.pr === undefined ? {} : { pr: r.pr }),
      ...(r.shownAt === undefined ? {} : { shownAt: r.shownAt }),
      ...(r.closedAt === undefined ? {} : { closedAt: r.closedAt }),
    }));
}
