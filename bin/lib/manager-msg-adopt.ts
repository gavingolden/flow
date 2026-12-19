/**
 * Adds an advised plan approval's conditions once the owner has typed
 * `approve`. A plan opinion note carries conditions the receipt check never
 * applies (it adds them only for a manager `approve`), so they reach the plan
 * only through this call, which the pipeline makes after the owner's approve.
 */

import { pauseStamp } from "./decision-store";
import { withConditions, type MsgDeps } from "./manager-msg-check";

export type AdoptRefusal =
  | "stale-stamp"
  | "not-received"
  | "not-a-plan-opinion";

export function adoptConditions(
  a: { slug: string; id: string; stamp: string },
  deps: MsgDeps,
): { ok: true; ids: string[] } | { ok: false; reason: AdoptRefusal } {
  const done = adopt(a, deps);
  deps.record({
    kind: "adopt",
    ok: done.ok,
    reason: done.ok ? "none" : done.reason,
  });
  return done;
}

function adopt(
  a: { slug: string; id: string; stamp: string },
  deps: MsgDeps,
): { ok: true; ids: string[] } | { ok: false; reason: AdoptRefusal } {
  const state = deps.readState(a.slug);
  if (
    state === null ||
    (state.phase !== "plan-pending-review" &&
      state.phase !== "approval-pending-clarification")
  ) {
    return { ok: false, reason: "stale-stamp" };
  }
  if (!state.appliedDecisions?.includes(a.id)) {
    return { ok: false, reason: "not-received" };
  }
  const meta = deps.readMeta(a.id);
  if (
    meta === null ||
    meta.slug !== a.slug ||
    meta.kind !== "plan" ||
    meta.result?.opinion !== true
  ) {
    return { ok: false, reason: "not-a-plan-opinion" };
  }
  const samePause =
    meta.stamp === a.stamp &&
    (pauseStamp(state) === a.stamp ||
      (state.phase === "approval-pending-clarification" &&
        (meta.screenedSha === undefined || deps.docsUnchanged(meta, state))));
  if (!samePause) {
    return { ok: false, reason: "stale-stamp" };
  }
  const conditions = meta.result.conditions ?? [];
  const held = (state.approvalConditions ?? []).filter(
    (c) => c.decisionId === a.id,
  );
  if (conditions.length === 0 || held.length > 0) {
    return { ok: true, ids: held.map((c) => c.id) };
  }
  const next = withConditions(a.id, conditions, state, deps);
  deps.writeState({
    ...state,
    approvalConditions: next.approvalConditions,
  });
  return {
    ok: true,
    ids: (next.approvalConditions ?? [])
      .filter((c) => c.decisionId === a.id)
      .map((c) => c.id),
  };
}
