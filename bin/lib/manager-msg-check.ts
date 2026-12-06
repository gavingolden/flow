/**
 * The pipeline's receipt check for an orchestrator message. The pipeline hands
 * over only the sender, the decision id and the stamp; everything it is told
 * to do comes from the repo's own logged decision, so a forged body with a real
 * decision id moves nothing. A refusal changes neither plan nor state.
 */

import { pauseStamp, type DecisionMeta } from "./decision-store";
import { appendConditions } from "./manager-conditions";
import { ORCHESTRATOR_UNAVAILABLE_SEC } from "./manager-config";
import type { ManagerLogEntry } from "./manager-log";
import {
  canonicalMessage,
  MESSAGE_KINDS,
  ownerLineOf,
  type MessageKind,
} from "./manager-message";
import type { ManagerRecord } from "./manager-record";
import type { PipelineState } from "./state";

export type MsgRefusal =
  | "wrong-sender"
  | "stale-stamp"
  | "unknown-decision"
  | "not-sent"
  | "document-changed"
  | "already-applied";

export type MsgDeps = {
  /** The pipeline's own repo name; null when its state is unreadable. */
  repo: string | null;
  now: () => Date;
  readState: (slug: string) => PipelineState | null;
  writeState: (state: PipelineState) => void;
  readLog: () => ManagerLogEntry[];
  readMeta: (decisionId: string) => DecisionMeta | null;
  readMessage: (decisionId: string) => string | null;
  docsUnchanged: (meta: DecisionMeta, state: PipelineState) => boolean;
  readPlan: (state: PipelineState) => string | null;
  writePlan: (state: PipelineState, text: string) => void;
  appendLog: (entry: ManagerLogEntry) => void;
  record: (attrs: Record<string, unknown>) => void;
};

export type MsgResult =
  | {
      ok: true;
      kind: MessageKind;
      by: "manager" | "owner";
      decisionId: string;
      text: string;
      conditions: string[];
      ownerLine?: string;
    }
  | { ok: false; reason: MsgRefusal };

type Args = { slug: string; from: string; id: string; stamp: string };

const orchestratorName = (repo: string) => `manager-${repo}`;

function judge(a: Args, deps: MsgDeps): MsgResult {
  const no = (reason: MsgRefusal): MsgResult => ({ ok: false, reason });
  if (deps.repo === null || a.from !== orchestratorName(deps.repo)) {
    return no("wrong-sender");
  }
  const log = deps.readLog().filter((e) => e.slug === a.slug);
  const decided = log.some(
    (e) => e.kind === "decision" && e.decision?.decisionId === a.id,
  );
  if (!decided) return no("unknown-decision");
  const sent = log.find(
    (e) => e.kind === "manager-send" && e.decisionId === a.id,
  );
  if (sent === undefined) return no("not-sent");
  const state = deps.readState(a.slug);
  if (state === null) return no("stale-stamp");
  if (state.appliedDecisions?.includes(a.id)) return no("already-applied");
  if (a.stamp !== pauseStamp(state)) return no("stale-stamp");
  const meta = deps.readMeta(a.id);
  const logged = deps.readMessage(a.id);
  const kind = MESSAGE_KINDS.find((k) => k === sent.messageKind);
  if (meta === null || logged === null || kind === undefined) {
    return no("unknown-decision");
  }
  const by = sent.by === "owner" ? "owner" : "manager";
  const conditions =
    kind === "approve" && by === "manager"
      ? (meta.result?.conditions ?? [])
      : [];
  if (
    meta.screenedSha !== undefined &&
    !deps.docsUnchanged(meta, state) &&
    !planCarriesConditions(a.id, conditions, state, deps)
  ) {
    return no("document-changed");
  }
  const ownerLine =
    by === "owner"
      ? (ownerLineOf(canonicalMessage(logged), kind) ?? undefined)
      : undefined;
  apply(a.id, conditions, state, deps);
  return {
    ok: true,
    kind,
    by,
    decisionId: a.id,
    text: logged,
    conditions,
    ...(ownerLine === undefined ? {} : { ownerLine }),
  };
}

/** True when an earlier attempt already wrote this decision's conditions into the plan, so the plan differs from the screened one by that write alone. */
function planCarriesConditions(
  id: string,
  conditions: string[],
  state: PipelineState,
  deps: MsgDeps,
): boolean {
  if (conditions.length === 0) return false;
  const plan = deps.readPlan(state);
  if (plan === null) return false;
  const r = appendConditions(plan, conditions, id);
  return r.text === plan && r.ids.length > 0;
}

/** Plan first, then state: a retry after a failed state write finds the conditions already in the plan and adds nothing. */
function apply(
  id: string,
  conditions: string[],
  state: PipelineState,
  deps: MsgDeps,
): void {
  const held = state.approvalConditions ?? [];
  let added: NonNullable<PipelineState["approvalConditions"]> = [];
  if (conditions.length > 0) {
    const plan = deps.readPlan(state);
    let ids: string[];
    if (plan !== null) {
      const r = appendConditions(plan, conditions, id);
      if (r.text !== plan) deps.writePlan(state, r.text);
      ids = r.ids;
    } else {
      ids = conditions.map((_, i) => `C${held.length + i + 1}`);
    }
    added = ids.map((cid, i) => ({
      id: cid,
      text: conditions[i] ?? "",
      decisionId: id,
    }));
  }
  deps.writeState({
    ...state,
    appliedDecisions: [...(state.appliedDecisions ?? []), id],
    ...(added.length > 0 ? { approvalConditions: [...held, ...added] } : {}),
  });
}

export function checkMessage(a: Args, deps: MsgDeps): MsgResult {
  const result = judge(a, deps);
  const reason = result.ok ? "none" : result.reason;
  deps.record({
    kind: result.ok ? result.kind : "none",
    ok: result.ok,
    reason,
  });
  if (deps.repo !== null) {
    try {
      deps.appendLog({
        ts: deps.now().toISOString(),
        kind: result.ok ? "message-applied" : "message-refused",
        repo: deps.repo,
        slug: a.slug,
        decisionId: a.id,
        ...(result.ok
          ? { messageKind: result.kind, by: result.by }
          : { reason }),
      });
    } catch {
      // the receipt is already decided; an unwritable log only loses the line
    }
  }
  return result;
}

export type CoverDeps = {
  now: () => Date;
  readState: (slug: string) => PipelineState | null;
  readRecord: () => ManagerRecord | null;
  inScope: (slug: string, state: PipelineState | null) => boolean;
  /** When the orchestrator's waiter last proved it was alive. */
  waiterAliveAt: () => string | undefined;
};

export type Coverage = {
  covered: boolean;
  reason?: "no-orchestrator" | "watch-mode" | "out-of-scope" | "unavailable";
};

export function covered(slug: string, deps: CoverDeps): Coverage {
  const record = deps.readRecord();
  if (record === null) return { covered: false, reason: "no-orchestrator" };
  if (record.mode !== "drive") return { covered: false, reason: "watch-mode" };
  if (!deps.inScope(slug, deps.readState(slug))) {
    return { covered: false, reason: "out-of-scope" };
  }
  const seen = Math.max(
    ...[deps.waiterAliveAt(), record.lastSeenAt].map((t) =>
      t === undefined ? 0 : Date.parse(t) || 0,
    ),
  );
  return deps.now().getTime() - seen <= ORCHESTRATOR_UNAVAILABLE_SEC * 1000
    ? { covered: true }
    : { covered: false, reason: "unavailable" };
}
