/**
 * Who holds a waiting pipeline's pause: the manager (a judgment is live or its
 * answer is ready to send), the pipeline (the answer was sent and is being
 * picked up), or the owner. Owner is the default: every manager- or
 * pipeline-held state has a time limit, so no row hides past it. Pure: the
 * evidence and the clock come in; `manager-pause-evidence.ts` reads them.
 */

import { pauseKeyForPhase, type DecisionMeta } from "./decision-store";
import { staleAfterMs } from "./exec-review-queue";
import { SENT_NO_REPLY_SEC, sentQuiet } from "./manager-ctl-outbox";
import type { ManagerMode } from "./manager-record";
import { REASON_BY_PHASE } from "./owner-needed-phases";
import type { PipelineState } from "./state";

export type PauseHolder =
  | { who: "manager"; why: "deciding" | "answer-ready" }
  | { who: "pipeline"; sentAt: string }
  | {
      who: "owner";
      why:
        | "phase"
        | "refused"
        | "not-picked-up"
        | "stalled"
        | "commitment-limit"
        | "budget";
    }
  | { who: "owner"; why: "escalated"; escalationId: string };

export type EvidenceDecision = Pick<
  DecisionMeta,
  "id" | "state" | "createdAt" | "startedAt" | "pid"
> & {
  action?: string;
  messageKind?: string;
  hasMessage: boolean;
  /** True for a first-questions opinion, which the commitment limit does not hold back. */
  opinion?: boolean;
  finishedAt?: string;
  landedAt?: string;
  sentAt?: string;
  pipelineRepliedAt?: string;
};

export type PauseEvidence = {
  /** Only the decisions at the pipeline's current pause stamp, oldest first. */
  decisions: EvidenceDecision[];
  liveEscalation?: { id: string; ts: string };
};

export type HolderContext = {
  mode: ManagerMode | null | undefined;
  /** Held and parked slugs. */
  ownerHeld: ReadonlySet<string>;
  /** Slugs whose exchange limit is reached: no new judgment starts, but one in flight still lands. */
  atExchangeLimit: ReadonlySet<string>;
  commitmentsFull: boolean;
  budgetReached: boolean;
  nowMs: number;
};

export const PICKUP_MS = SENT_NO_REPLY_SEC * 1000;
/** A queued judgment the waiter never starts: same limit as a running one with no pid. */
export const QUEUED_LIMIT_MS = staleAfterMs({ pid: undefined });

const ANSWERS = new Set(["approve", "redirect", "answer", "ask"]);
const OWNER_PHASE: PauseHolder = { who: "owner", why: "phase" };
const STALLED: PauseHolder = { who: "owner", why: "stalled" };
const deciding: PauseHolder = { who: "manager", why: "deciding" };

const within = (nowMs: number, since: string | undefined, limitMs: number) =>
  nowMs - Date.parse(since ?? "") < limitMs;

export function pauseHolder(
  s: PipelineState,
  ev: PauseEvidence | undefined,
  ctx: HolderContext,
): PauseHolder {
  if (
    ctx.mode !== "drive" ||
    pauseKeyForPhase(s.phase) === null ||
    s.phase === "gated" ||
    ctx.ownerHeld.has(s.slug)
  ) {
    return OWNER_PHASE;
  }
  const ds = ev?.decisions ?? [];
  const newest = ds[ds.length - 1];
  const esc = ev?.liveEscalation;
  if (
    esc !== undefined &&
    (newest === undefined || Date.parse(esc.ts) > Date.parse(newest.createdAt))
  ) {
    return { who: "owner", why: "escalated", escalationId: esc.id };
  }
  const oldestQueued = ds.find((d) => d.state === "queued");
  if (oldestQueued !== undefined) {
    if (ctx.atExchangeLimit.has(s.slug)) return OWNER_PHASE;
    if (ctx.commitmentsFull && oldestQueued.opinion !== true) {
      return { who: "owner", why: "commitment-limit" };
    }
    if (ctx.budgetReached) return { who: "owner", why: "budget" };
    return within(ctx.nowMs, oldestQueued.createdAt, QUEUED_LIMIT_MS)
      ? deciding
      : STALLED;
  }
  let expired = false;
  for (const d of ds) {
    if (d.state === "running") {
      if (within(ctx.nowMs, d.startedAt ?? d.createdAt, staleAfterMs(d))) {
        return deciding;
      }
      expired = true;
    } else if (d.state === "landed") {
      if (
        within(ctx.nowMs, d.landedAt ?? d.startedAt ?? d.createdAt, PICKUP_MS)
      ) {
        return deciding;
      }
      expired = true;
    }
  }
  if (expired) return STALLED;
  if (newest?.state === "refused") return { who: "owner", why: "refused" };
  const answer = ds
    .filter((d) => ANSWERS.has(d.action ?? "") && d.messageKind !== "note")
    .pop();
  if (answer?.state === "finished" && answer.hasMessage) {
    if (answer.sentAt === undefined) {
      const since = answer.finishedAt ?? answer.landedAt ?? answer.createdAt;
      return within(ctx.nowMs, since, PICKUP_MS)
        ? { who: "manager", why: "answer-ready" }
        : STALLED;
    }
    if (answer.pipelineRepliedAt !== undefined) return OWNER_PHASE;
    return Number.isNaN(Date.parse(answer.sentAt)) ||
      sentQuiet(ctx.nowMs, answer.sentAt)
      ? { who: "owner", why: "not-picked-up" }
      : { who: "pipeline", sentAt: answer.sentAt };
  }
  return OWNER_PHASE;
}

export function holderCell(s: PipelineState, h: PauseHolder): string {
  const window = `answer in window ${s.slug}`;
  if (h.who === "manager") {
    return h.why === "deciding"
      ? "the manager is deciding"
      : "answer ready — manager sending";
  }
  if (h.who === "pipeline") return "answer sent — pipeline picking it up";
  switch (h.why) {
    case "escalated":
      return `manager escalated (${h.escalationId}) — ${window}`;
    case "refused":
      return `manager can't decide this — ${window}`;
    case "not-picked-up":
      return `manager's answer not picked up — ${window}`;
    case "commitment-limit":
      return `manager's commitment limit reached — ${window}`;
    case "stalled":
      return `manager's judgment stalled — ${window}`;
    case "budget":
      return `manager's daily budget reached — ${window}`;
    case "phase":
      return REASON_BY_PHASE[s.phase] ?? s.phase;
  }
}
