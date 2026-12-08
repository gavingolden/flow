/**
 * Renders every plan escalation's head lines and replies block, and the full
 * text for a plan stopped by its pre-checks (with the advisory judge's read
 * when one ran): three standalone head lines, one block per failed check with
 * the plan's own words, and the replies legal at the pipeline's pause. Every
 * default is one of those replies and never contains `?` or a line break.
 */

import {
  adviceLines,
  judgeDefault,
  spendLine,
  type Advice,
} from "./exec-review-advice-text";
import { OWNER_TEXT, replyText } from "./exec-review-owner-text";
import type { PreconditionFailure } from "./exec-review-preconditions";
import { MECHANICAL } from "./exec-review-reasons";
import type { MessageKind } from "./manager-message";
import { kindLegal } from "./manager-message-phases";

const STATEMENT =
  "write it as a statement: a line with ? is read as a question";
const KINDS = ["approve", "redirect", "answer", "cancel"] as const;
const NO_REPLY = "The pipeline already left this pause; no reply is needed.";
const ALREADY_SENT = "Already sent back once; it failed again.";
const QUOTE_ITEMS = 3;
const QUOTE_CHARS = 200;
const LONG_QUOTE_CHARS = 800;

export function headLines(a: {
  slug: string;
  kind: "plan" | "interview";
  id: string;
  stopped: string;
  defaultLine: string;
}): string[] {
  return [
    `# Needs you: ${a.slug} (${a.kind}, decision ${a.id})`,
    `Stopped: ${a.stopped}`,
    a.defaultLine,
  ];
}

function noDefaultOn(subject: string): string {
  return `No default: only you can rule on ${subject}`;
}

export function noDefaultLine(kind: "plan" | "interview"): string {
  return noDefaultOn(kind === "plan" ? "this plan" : "these questions");
}

/** The `Stopped:` text, one line, cut the way every quoted plan text is. */
export function stoppedLine(text: string): string {
  return cut(text.replace(/\s+/g, " ").trim(), QUOTE_CHARS);
}

function legal(kind: MessageKind, phase: string): boolean {
  return kindLegal(kind, "owner", phase);
}

export function replyLines(slug: string, phase: string): string[] {
  const out: string[] = [];
  if (legal("approve", phase)) {
    out.push(`- \`ok ${slug}\` — approve the plan as it stands.`);
  }
  if (legal("redirect", phase)) {
    out.push(
      `- \`${slug}: <what to change>\` — send the pipeline back with a change; ${STATEMENT}.`,
    );
  }
  if (legal("answer", phase)) {
    out.push(
      `- \`${slug}: <your answer>\` — answer what the pipeline asked; ${STATEMENT}.`,
    );
  }
  if (legal("cancel", phase)) {
    out.push(`- \`cancel ${slug}\` — stop the pipeline.`);
  }
  return out;
}

export function repliesBlock(slug: string, phase: string): string[] {
  const lines = replyLines(slug, phase);
  return lines.length === 0
    ? [NO_REPLY]
    : ["**Replies you can give:**", ...lines];
}

type Kind = "redirect" | "answer" | "none";

function effectiveKind(f: PreconditionFailure, redirectsSent: number): Kind {
  if (
    redirectsSent >= 1 &&
    (f.reason === "review-stale" || f.reason === "review-unstamped")
  ) {
    return "none";
  }
  return OWNER_TEXT[f.reason].default.kind;
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}

/** Each distinct fix a prepared redirect to the pipeline carries, in the planner's own words (paths and lines kept). */
export function fixPointList(failures: PreconditionFailure[]): string[] {
  return dedupe(
    failures.flatMap((f) => {
      const point = OWNER_TEXT[f.reason].default.point;
      return point ? [point(f)] : [];
    }),
  );
}

export function fixPoints(failures: PreconditionFailure[]): string {
  return dedupe(fixPointList(failures).map(replyText)).join(" ");
}

function stoppedTitles(failures: PreconditionFailure[]): string {
  const titles = dedupe(failures.map((f) => OWNER_TEXT[f.reason].title));
  let shown = "";
  for (let i = 0; i < titles.length; i++) {
    const next = shown ? `${shown}; ${titles[i]}` : titles[i];
    if (shown && next.length > QUOTE_CHARS) {
      return `${shown}; and ${titles.length - i} more`;
    }
    shown = next;
  }
  return shown;
}

function replyKinds(phase: string): boolean {
  return KINDS.some((k) => legal(k, phase));
}

export function defaultReply(
  slug: string,
  phase: string,
  failures: PreconditionFailure[],
  redirectsSent: number,
): string {
  if (!replyKinds(phase)) return "No default: no reply is needed.";
  const kinds = failures.map((f) => {
    const k = effectiveKind(f, redirectsSent);
    return k === "answer" && !legal("answer", phase) ? "none" : k;
  });
  const ruling = failures.filter((_, i) => kinds[i] === "none");
  if (ruling.length > 0) {
    return noDefaultOn(stoppedTitles(ruling));
  }
  const points = fixPoints(failures);
  const parts = [kinds.includes("answer") ? "<your answer>" : "", points];
  return `${slug}: ${parts.filter(Boolean).join(" ")}`;
}

function isSuggestion(failures: PreconditionFailure[]): boolean {
  return failures.some((f) => OWNER_TEXT[f.reason].default.suggestion);
}

function cut(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}… (cut)` : s;
}

function quoteLimit(f: PreconditionFailure, quote: string): number {
  const long =
    f.reason === "owner-question" ||
    (f.reason.startsWith("fit-") && !quote.startsWith("Request-vetting"));
  return long ? LONG_QUOTE_CHARS : QUOTE_CHARS;
}

/** Plan or record text, every line `> `-prefixed so it can never pass for one of the outbox's own header lines. */
function quoted(f: PreconditionFailure): string[] {
  const exempt = f.reason === "owner-question" || f.reason === "one-way-step";
  const items = f.quotes.length > 0 ? f.quotes : [f.detail];
  const shown = exempt ? items : items.slice(0, QUOTE_ITEMS);
  const out = shown.flatMap((q) =>
    cut(q, quoteLimit(f, q))
      .split("\n")
      .map((l) => `> ${l}`),
  );
  if (shown.length < items.length) {
    out.push(`…and ${items.length - shown.length} more, not shown.`);
  }
  return out;
}

export function sentBackLine(
  slug: string,
  failures: PreconditionFailure[],
): string {
  const labels = dedupe(
    failures.flatMap((f) => OWNER_TEXT[f.reason].fixLabel ?? []),
  );
  const joined =
    labels.length > 1
      ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`
      : (labels[0] ?? "fix what its checks reported");
  return `Sent back to ${slug} automatically: ${joined}.`;
}

export function screenEscalationText(a: {
  slug: string;
  kind: "plan" | "interview";
  id: string;
  phase: string;
  failures: PreconditionFailure[];
  redirectsSent: number;
  /** Set when the judge ran (or could not run) as advice on an owner-ruling fit failure. */
  advice?: Advice;
}): string {
  const { slug, phase, failures, redirectsSent, advice } = a;
  const judged =
    failures.length === 1 && replyKinds(phase)
      ? judgeDefault(slug, advice, failures[0].reason)
      : null;
  const reply =
    judged !== null && "reply" in judged
      ? judged.reply
      : defaultReply(slug, phase, failures, redirectsSent);
  const none = reply.startsWith("No default");
  const label = isSuggestion(failures)
    ? `Suggested default (your call)${judged !== null && "agrees" in judged ? " (the judge agrees)" : ""}: `
    : "Default: ";
  const lines = headLines({
    slug,
    kind: a.kind,
    id: a.id,
    stopped: stoppedTitles(failures),
    defaultLine: none ? reply : `${label}${reply}`,
  });
  if (redirectsSent >= 1 && failures.some((f) => MECHANICAL.has(f.reason))) {
    lines.push(ALREADY_SENT);
  }
  const started = advice !== undefined && (advice.ran || advice.spent);
  lines.push(
    "",
    started
      ? spendLine(advice)
      : "Stopped before any model call; nothing was sent to the pipeline and nothing was spent.",
  );
  if (advice && !started) lines.push(spendLine(advice));
  for (const f of failures) {
    const text = OWNER_TEXT[f.reason];
    lines.push("", `**${text.title}**`, text.meaning, ...quoted(f));
    const stale =
      f.reason === "review-stale" || f.reason === "review-unstamped";
    if (stale && redirectsSent >= 1 && legal("approve", phase)) {
      lines.push(
        `\`ok ${slug}\` approves without a fresh review. That skips the outside review.`,
      );
    }
  }
  if (none && replyKinds(phase)) {
    const fixes = fixPoints(
      failures.filter(
        (f) =>
          MECHANICAL.has(f.reason) &&
          effectiveKind(f, redirectsSent) === "redirect",
      ),
    );
    if (fixes) lines.push("", `Fixes to include in any redirect: ${fixes}`);
  }
  if (advice && failures.length === 1) {
    const read = adviceLines(advice, failures[0].reason);
    if (read.length > 0) lines.push("", ...read);
  }
  const unreadable = failures.some((f) => f.reason === "plan-unreadable");
  lines.push(
    "",
    unreadable ? "No other check could run." : "Every other check passed.",
    "",
    ...repliesBlock(slug, phase),
  );
  return `${lines.join("\n")}\n`;
}
