/**
 * The one module that decides every count and every reset, from the decision
 * log, the owner-prompt record and the pipeline's phase history. `shouldReset`
 * is the only place a reset is decided; the counts call it. No model call.
 */

import type { PauseKey } from "./decision-store";
import { EXEC_MAX_BUDGET_USD } from "./exec-review-shared";
import type { ManagerLogEntry } from "./manager-log";
import {
  escalationAnswered,
  names,
  type OpenEscalation,
  type OwnerWords,
} from "./manager-owner-words";
import { phaseEnteredAt, type PipelineState } from "./state";

/** Median dollars one pipeline run costs; the first-start line multiplies it by the run ceiling. */
export const MEDIAN_RUN_COST_USD = 46.42;

export const QUESTION_FIRST_WORDS: readonly string[] = [
  "what",
  "why",
  "how",
  "which",
  "who",
  "when",
  "where",
  "is",
  "are",
  "did",
  "does",
  "can",
  "show",
  "status",
  "list",
];

export function isQuestion(text: string): boolean {
  if (text.includes("?")) return true;
  const first = text.trim().split(/\s+/)[0] ?? "";
  return QUESTION_FIRST_WORDS.includes(first.toLowerCase());
}

export type ResetEvent =
  | {
      kind: "owner-prompt";
      text: string;
      namesTarget: boolean;
      answersEscalation: boolean;
    }
  | { kind: "moved-past" };

export function shouldReset(
  count: "exchange" | "commitment" | "screen-redirect",
  event: ResetEvent,
): boolean {
  if (count === "commitment") {
    return event.kind === "owner-prompt" && !isQuestion(event.text);
  }
  if (event.kind === "moved-past") return true;
  if (count === "screen-redirect" && isQuestion(event.text)) return false;
  return event.namesTarget || event.answersEscalation;
}

const GATE_RANK = 4;
const PAUSE_RANK: Record<PauseKey, number> = {
  "first-questions": 0,
  "plan-interview": 1,
  "plan-approval": 2,
  gate: GATE_RANK,
};
const POST_APPROVAL = [
  "checkpoint-pending-clear",
  "implementing",
  "installing-skills",
  "verifying",
  "ci-wait",
  "ci-wait-pending",
  "reviewing",
  "browser-retry-pending",
  "gating",
];
const PAST_GATE = ["merging", "merged", "cancelled"];

/** A phase's place in the pipeline, or -1 for one a redirect can pass through. */
function phaseRank(phase: string): number {
  if (phase === "plan-review-pending") return PAUSE_RANK["plan-approval"];
  if (POST_APPROVAL.includes(phase)) return PAUSE_RANK["plan-approval"] + 1;
  if (PAST_GATE.includes(phase)) return GATE_RANK + 1;
  switch (phase) {
    case "triage-pending-interview":
    case "triage-pending-clarification":
      return PAUSE_RANK["first-questions"];
    case "plan-pending-interview":
      return PAUSE_RANK["plan-interview"];
    case "plan-pending-review":
    case "approval-pending-clarification":
      return PAUSE_RANK["plan-approval"];
    case "gated":
      return GATE_RANK;
    default:
      return -1;
  }
}

function at(ts: string): number {
  const t = Date.parse(ts);
  return Number.isNaN(t) ? 0 : t;
}

/** When the pipeline last entered a phase beyond this pause, after `sinceTs`; null when it has not. */
function lastMovedPastAt(
  state: PipelineState,
  pauseKey: PauseKey,
  sinceTs: string,
): string | null {
  const rank = PAUSE_RANK[pauseKey];
  const entries = [
    ...(state.phaseLog ?? []).map((e) => ({ phase: e.phase, at: e.at })),
    { phase: state.phase, at: phaseEnteredAt(state) },
  ];
  let latest: string | null = null;
  for (const e of entries) {
    if (at(e.at) <= at(sinceTs) || phaseRank(e.phase) <= rank) continue;
    if (latest === null || at(e.at) > at(latest)) latest = e.at;
  }
  return latest;
}

export function movedPast(
  state: PipelineState,
  pauseKey: PauseKey,
  sinceTs: string,
): boolean {
  return lastMovedPastAt(state, pauseKey, sinceTs) !== null;
}

/** Every escalation record of the repo, open or closed; a closed one still counts as answered for the prompts typed before it closed. */
export type LimitEscalation = OpenEscalation & { closedAt?: string };

export type CountArgs = {
  log: ManagerLogEntry[];
  ownerPrompts: OwnerWords[];
  escalations: LimitEscalation[];
  state: PipelineState;
  pauseKey: PauseKey;
};

const EPOCH = new Date(0).toISOString();

function sortedPrompts(prompts: OwnerWords[]): OwnerWords[] {
  return [...prompts].sort((a, b) => at(a.ts) - at(b.ts));
}

/** Timestamp of this pause's last reset: an owner prompt that names it or answers its escalation, or the pipeline moving past it. The screen-redirect count ignores owner questions. */
function lastReset(
  a: CountArgs,
  count: "exchange" | "screen-redirect",
): string {
  const { slug, pr } = a.state;
  let reset = EPOCH;
  for (const p of sortedPrompts(a.ownerPrompts)) {
    const open = a.escalations.filter(
      (e) => e.closedAt === undefined || at(e.closedAt) >= at(p.ts),
    );
    const answered = escalationAnswered(p, open);
    const hit = shouldReset(count, {
      kind: "owner-prompt",
      text: p.text,
      namesTarget:
        names(p.text, slug) || (pr !== undefined && names(p.text, `#${pr}`)),
      answersEscalation:
        "id" in answered &&
        open.find((e) => e.id === answered.id)?.slug === slug,
    });
    if (hit) reset = p.ts;
  }
  const moved = lastMovedPastAt(a.state, a.pauseKey, reset);
  if (moved !== null && shouldReset(count, { kind: "moved-past" })) {
    reset = moved;
  }
  return reset;
}

export function exchangeCount(a: CountArgs): number {
  const since = at(lastReset(a, "exchange"));
  return a.log.filter(
    (e) =>
      e.kind === "manager-send" &&
      e.slug === a.state.slug &&
      e.pauseKey === a.pauseKey &&
      at(e.ts) > since,
  ).length;
}

type DecisionLine = NonNullable<ManagerLogEntry["decision"]>;

function isScreenRedirect(d: DecisionLine): boolean {
  return (
    d.stoppedBy === "screen" &&
    d.action === "redirect" &&
    (d.costUsd ?? 0) === 0
  );
}

export function callCount(a: CountArgs): number {
  const since = at(lastReset(a, "exchange"));
  return a.log.filter(
    (e) =>
      e.kind === "decision" &&
      e.slug === a.state.slug &&
      e.decision !== undefined &&
      e.decision.pauseKey === a.pauseKey &&
      e.decision.action !== "refused" &&
      e.decision.action !== "watched" &&
      !isScreenRedirect(e.decision) &&
      at(e.ts) > since,
  ).length;
}

/** Automatic screen redirects prepared for this pipeline and pause since the owner last replied (a question does not count as a reply). */
export function screenRedirectCount(a: CountArgs): number {
  const since = at(lastReset(a, "screen-redirect"));
  return a.log.filter(
    (e) =>
      e.kind === "decision" &&
      e.slug === a.state.slug &&
      e.decision !== undefined &&
      e.decision.pauseKey === a.pauseKey &&
      isScreenRedirect(e.decision) &&
      e.decision.by !== "owner" &&
      at(e.ts) > since,
  ).length;
}

export function reservedSpendUsd(running: number): number {
  return running * EXEC_MAX_BUDGET_USD;
}

/** A send commits the manager only when its own decision was an approve it made itself. */
function sentApprove(log: ManagerLogEntry[], send: ManagerLogEntry): boolean {
  if (send.decisionId === undefined) return false;
  const d = log.find(
    (e) =>
      e.kind === "decision" &&
      e.slug === send.slug &&
      e.decision?.decisionId === send.decisionId,
  )?.decision;
  return d?.action === "approve" && d.by !== "owner";
}

/** Timestamp of the owner prompt that last reset the commitment count; the epoch when none did. */
export function lastCommitmentReset(ownerPrompts: OwnerWords[]): string {
  let reset = EPOCH;
  for (const p of sortedPrompts(ownerPrompts)) {
    const hit = shouldReset("commitment", {
      kind: "owner-prompt",
      text: p.text,
      namesTarget: false,
      answersEscalation: false,
    });
    if (hit) reset = p.ts;
  }
  return reset;
}

export const money = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The one summary the owner reads when a commitment or budget limit is reached. */
export function limitSummary(a: {
  at: "commitment" | "budget";
  commitments: number;
  cap: number;
  spentUsd: number;
  budgetUsd: number;
}): string {
  const spend = `Decision calls today: ${money(a.spentUsd)} of ${money(a.budgetUsd)}.`;
  if (a.at === "budget") {
    return `Today's decision budget is reached. ${spend} Decisions resume tomorrow, or when manager.dailyBudgetUsd is raised.`;
  }
  const committed = money(a.commitments * MEDIAN_RUN_COST_USD);
  return `The manager has committed to ${a.commitments} of ${a.cap} pipelines since you last answered, about ${committed} at the median ${money(MEDIAN_RUN_COST_USD)} a run. ${spend} Type continue, or anything that is not a question, to go on.`;
}

export function commitmentCount(a: {
  log: ManagerLogEntry[];
  ownerPrompts: OwnerWords[];
}): number {
  const reset = lastCommitmentReset(a.ownerPrompts);
  const committed = new Set<string>();
  for (const e of a.log) {
    if (e.slug === undefined || at(e.ts) <= at(reset)) continue;
    if (e.kind === "launch") committed.add(e.slug);
    else if (e.kind === "manager-send" && sentApprove(a.log, e)) {
      committed.add(e.slug);
    }
  }
  return committed.size;
}
