/**
 * Which kind of message, from whom, is legal at which pipeline phase. Pure;
 * the send guard and the owner actions call it; the pipeline's receipt check
 * relies on the stamp matching the pause the guard checked.
 */

import type { MessageKind } from "./manager-message";

const PLAN_REVIEW = ["plan-pending-review"];
const FREE_TEXT_REPLY = [
  "triage-pending-interview",
  "plan-pending-interview",
  "triage-pending-clarification",
  "approval-pending-clarification",
];
const PAUSES = [...PLAN_REVIEW, ...FREE_TEXT_REPLY];

const PHASES: Record<Exclude<MessageKind, "note">, readonly string[]> = {
  approve: PLAN_REVIEW,
  redirect: [...PLAN_REVIEW, ...FREE_TEXT_REPLY],
  answer: FREE_TEXT_REPLY,
  ask: PAUSES,
  cancel: PAUSES,
};

export function kindLegal(
  kind: MessageKind,
  by: "manager" | "owner",
  phase: string,
): boolean {
  if (kind === "note") return true;
  if (kind === "cancel" && by !== "owner") return false;
  return PHASES[kind].includes(phase);
}
