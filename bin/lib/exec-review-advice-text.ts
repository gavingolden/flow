/**
 * The words an escalation adds when the judge ran as advice only on a plan
 * that failed request fit. The owner rules; nothing here is sent to the
 * pipeline. Only a scope change may take the judge's points as its default,
 * and the restate-as-Proceed clause keeps the next screen from failing again.
 */

import { replyText } from "./exec-review-owner-text";
import type { OwnerReason } from "./exec-review-reasons";

export type Advice =
  | {
      ran: true;
      action: string;
      recommendation: string;
      reason: string;
      points: string[];
      costUsd: number;
    }
  | { ran: false; why: string; spent: boolean };

const RESTATE =
  "then restate the recommendation as Proceed on the settled scope";
const READ_CHARS = 800;

const flat = (s: string): string => s.replace(/\s+/g, " ").trim();

function cut(s: string): string {
  return s.length > READ_CHARS ? `${s.slice(0, READ_CHARS)}… (cut)` : s;
}

/** The line that replaces "nothing was spent" once a judge started. */
export function spendLine(advice: Advice): string {
  if (advice.ran) {
    return `The judge ran as advice (about $${advice.costUsd.toFixed(2)}); nothing was sent to the pipeline.`;
  }
  return advice.spent
    ? `The judge could not finish as advice: ${flat(advice.why)}. Nothing was sent to the pipeline.`
    : `The judge could not run as advice: ${flat(advice.why)}. Nothing was sent to the pipeline and nothing was spent.`;
}

/** The judge's read and, on a plan the owner must rule on, what the judge would have sent. */
export function adviceLines(advice: Advice, reason: OwnerReason): string[] {
  if (!advice.ran) return [];
  const read = cut(
    flat(`${advice.action} — ${advice.recommendation}. ${advice.reason}`),
  );
  const lines = [`The judge's read (advice only; nothing was sent): ${read}`];
  const points = advice.points.map(flat).filter(Boolean);
  if (
    advice.action === "redirect" &&
    points.length > 0 &&
    reason !== "fit-scope-change"
  ) {
    lines.push(`The judge would send: ${replyText(points.join(" "))}`);
  }
  return lines;
}

/** The judge's own default for a scope change, or null when the fixed one stands. `agrees` marks an approve. */
export function judgeDefault(
  slug: string,
  advice: Advice | undefined,
  reason: OwnerReason,
): { reply: string } | { agrees: true } | null {
  if (!advice?.ran || reason !== "fit-scope-change") return null;
  if (advice.action === "approve") return { agrees: true };
  const points = advice.points.map(flat).filter(Boolean);
  if (advice.action !== "redirect" || points.length === 0) return null;
  return { reply: `${slug}: ${replyText(`${points.join(" ")}; ${RESTATE}`)}` };
}
