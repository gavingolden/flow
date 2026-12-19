/**
 * `flow-manager-ctl outbox`: what the window may send now. The decision
 * folders are denied to the window's shell, so this is the only way it reads
 * a prepared message, and it prints the text byte for byte between delimiter
 * lines. It sends nothing.
 */

import {
  listDecisions,
  pauseStamp,
  readMessage,
  readOwnerLine,
  updateDecisionMeta,
  type DecisionMeta,
  type PauseKey,
} from "./decision-store";
import { classifyEscalations } from "./manager-escalations";
import { readManagerLog, type ManagerLogEntry } from "./manager-log";
import { parseMessageHead, type MessageKind } from "./manager-message";
import { markShown } from "./manager-standing-write";
import { readThread } from "./manager-thread";
import { readState } from "./state";

export const SENT_NO_REPLY_SEC = 900;

/** A send with no reply for more than the limit; an unreadable time is never quiet. The outbox and the status table share it. */
export const sentQuiet = (nowMs: number, sentAt: string): boolean =>
  nowMs - Date.parse(sentAt) > SENT_NO_REPLY_SEC * 1000;

/** A stale prepared message older than this is forgotten rather than listed on every call. */
const DROPPED_LISTED_MS = 86_400_000;

export type OutboxDeps = {
  now: Date;
  stateDir?: string;
  slugInScope: (slug: string) => boolean;
};

export type OutboxResult = {
  messages: Array<{
    slug: string;
    decisionId: string;
    kind: MessageKind;
    by: string;
    text: string;
    /** The plain-words line the owner reads under a prepared screen redirect; printed after the message block, never inside it. */
    ownerNote?: string;
  }>;
  escalations: Array<{ id: string; slug: string; pr?: number; text: string }>;
  /** A line the owner must be told that no message or escalation carries: each is listed once. */
  told: Array<{ slug: string; decisionId: string; text: string }>;
  dropped: Array<{ decisionId: string; reason: string }>;
  noReply: Array<{ slug: string; decisionId: string; sentAt: string }>;
};

function stampCurrent(meta: DecisionMeta, stateDir?: string): string | null {
  const state = readState(meta.slug, stateDir);
  if (state === null) return "the pipeline's state is gone";
  return pauseStamp(state) === meta.stamp
    ? null
    : `the pipeline moved on to ${state.phase}`;
}

export type SendInfo = { sentAt: string; messageKind?: string };

/** The latest `manager-send` line per decision. */
export function sendsByDecision(log: ManagerLogEntry[]): Map<string, SendInfo> {
  const sent = new Map<string, SendInfo>();
  for (const e of log) {
    if (e.kind === "manager-send" && e.decisionId) {
      sent.set(e.decisionId, {
        sentAt: e.ts,
        ...(e.messageKind === undefined ? {} : { messageKind: e.messageKind }),
      });
    }
  }
  return sent;
}

/** The first pipeline reply in the pause's thread after `sentAt`, if any. */
export function pipelineRepliedAfter(
  home: string,
  slug: string,
  pauseKey: PauseKey,
  sentAt: string,
): string | undefined {
  return readThread(home, slug, pauseKey).find(
    (t) => t.from === "pipeline" && Date.parse(t.ts) > Date.parse(sentAt),
  )?.ts;
}

/** The line for the owner a decision owes: its owner line when it sent no message, or the late line of an opinion note that went stale before it was sent. */
function toldText(
  home: string,
  meta: DecisionMeta,
  sent: Map<string, SendInfo>,
  stateDir?: string,
): string | null {
  if (readMessage(home, meta.id) === null) return readOwnerLine(home, meta.id);
  return meta.result?.opinion === true &&
    meta.prep?.lateNote !== undefined &&
    !sent.has(meta.id) &&
    stampCurrent(meta, stateDir) !== null
    ? meta.prep.lateNote
    : null;
}

export function outbox(home: string, deps: OutboxDeps): OutboxResult {
  const now = deps.now.getTime();
  const sent = sendsByDecision(readManagerLog({}, home));
  const out: OutboxResult = {
    messages: [],
    escalations: [],
    told: [],
    dropped: [],
    noReply: [],
  };
  for (const meta of listDecisions(home)) {
    if (!deps.slugInScope(meta.slug)) continue;
    const text = readMessage(home, meta.id);
    const head = text === null ? null : parseMessageHead(text);
    if (text === null || head === null) continue;
    const stale = stampCurrent(meta, deps.stateDir);
    const sentAt = sent.get(meta.id)?.sentAt;
    if (sentAt !== undefined) {
      const quiet =
        sentQuiet(now, sentAt) &&
        meta.pauseKey !== undefined &&
        pipelineRepliedAfter(home, meta.slug, meta.pauseKey, sentAt) ===
          undefined;
      if (stale === null && quiet) {
        out.noReply.push({ slug: meta.slug, decisionId: meta.id, sentAt });
      }
    } else if (stale === null) {
      out.messages.push({
        slug: meta.slug,
        decisionId: meta.id,
        kind: head.kind,
        by: head.by,
        text,
        ...(meta.prep?.ownerNote ? { ownerNote: meta.prep.ownerNote } : {}),
      });
    } else if (now - Date.parse(meta.createdAt) < DROPPED_LISTED_MS) {
      out.dropped.push({ decisionId: meta.id, reason: stale });
    }
  }
  for (const meta of listDecisions(home)) {
    if (!deps.slugInScope(meta.slug) || meta.ownerToldAt !== undefined)
      continue;
    const text = toldText(home, meta, sent, deps.stateDir);
    if (text === null) continue;
    out.told.push({ slug: meta.slug, decisionId: meta.id, text });
    updateDecisionMeta(home, meta.id, { ownerToldAt: deps.now.toISOString() });
  }
  for (const c of classifyEscalations(home, deps.stateDir)) {
    const r = c.record;
    if (!deps.slugInScope(r.slug as string)) continue;
    if (c.live) {
      if (r.shownAt === undefined) markShown(home, r.id, deps.now);
      out.escalations.push({
        id: r.id,
        slug: r.slug as string,
        ...(r.pr === undefined ? {} : { pr: r.pr }),
        text: r.text,
      });
      continue;
    }
    if (now - Date.parse(r.ts) >= DROPPED_LISTED_MS) continue;
    out.dropped.push({
      decisionId: r.decisionId ?? r.id,
      reason:
        c.supersededBy === undefined
          ? `escalation ${r.id}: the pipeline moved past that pause`
          : `escalation ${r.id}: an older copy of ${r.slug}'s question, replaced by the newer one for the same pause`,
    });
  }
  return out;
}

export function renderOutbox(r: OutboxResult): string {
  const lines: string[] = [];
  for (const m of r.messages) {
    lines.push(
      `MESSAGE to ${m.slug} - decision ${m.decisionId}, kind ${m.kind}, by ${m.by}`,
      `=== begin message ${m.decisionId} ===`,
      m.text,
      `=== end message ${m.decisionId} ===`,
      ...(m.ownerNote ? [`TELL THE OWNER: ${m.ownerNote}`] : []),
      "",
    );
  }
  for (const t of r.told) {
    lines.push(
      `TELL THE OWNER about ${t.slug} (decision ${t.decisionId}): ${t.text}`,
      "",
    );
  }
  for (const e of r.escalations) {
    lines.push(
      `ESCALATION ${e.id} - ${e.slug}${e.pr === undefined ? "" : ` #${e.pr}`}`,
      e.text,
    );
  }
  if (r.dropped.length > 0) {
    lines.push("DROPPED as stale:");
    for (const d of r.dropped) lines.push(`- ${d.decisionId}: ${d.reason}`);
    lines.push("");
  }
  if (r.noReply.length > 0) {
    lines.push(`SENT over ${SENT_NO_REPLY_SEC} s ago with no reply yet:`);
    for (const n of r.noReply) {
      lines.push(`- ${n.slug}, decision ${n.decisionId}, sent ${n.sentAt}`);
    }
    lines.push("");
  }
  return lines.length > 0 ? lines.join("\n").trimEnd() : "nothing to send";
}
