/**
 * The one message the manager sends a paused pipeline. Line 1 is typed and
 * line 3 comes from a fixed table, so the model writes neither; the body is
 * the verdict's own words, numbered where it is a list.
 */

import { createHash } from "node:crypto";
import type { NormalizedDecision } from "./exec-review-envelope";

export const MESSAGE_KINDS = [
  "approve",
  "redirect",
  "answer",
  "ask",
  "cancel",
  "note",
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const UNDO_LINES: Record<MessageKind, string> = {
  approve:
    "send this pipeline a redirect naming what to change; nothing is merged by this message.",
  redirect:
    "send this pipeline an approve, or tell it to keep its earlier plan; nothing is merged by this message.",
  answer:
    "send this pipeline a redirect with the corrected answer; nothing is merged by this message.",
  ask: "answer the question yourself in this window, or tell the pipeline to carry on without one.",
  cancel:
    "start the work again as a new pipeline; this message only stops the one it names.",
  note: "tell this pipeline to ignore the note; nothing is merged by this message.",
};

/** The one sentence a plan-review request carries; fixed here so the model never words it. */
export const REVIEW_REQUEST_POINT =
  "Run the cross-model plan review on this plan, fold in what it finds, and pause for approval again.";

export type Prepared = { kind: MessageKind; text: string; sha256: string };

const HEAD = new RegExp(
  `^flow-manager (${MESSAGE_KINDS.join("|")}) decision=(\\S+) stamp=(\\S+) by=(manager|owner)$`,
);

const numbered = (items: string[]) =>
  items.map((item, i) => `${i + 1}. ${item}`).join("\n");

function body(
  d: NormalizedDecision & { action: "approve" | "redirect" | "answer" | "ask" },
): string {
  switch (d.action) {
    case "approve":
      return d.conditions.length > 0
        ? `Go ahead with these conditions:\n${numbered(d.conditions)}`
        : "Go ahead.";
    case "redirect":
      return `Change these points:\n${numbered(d.points)}`;
    case "answer":
    case "ask":
      return d.text ?? "";
  }
}

/** Trailing spaces on a line and trailing blank lines do not change what a message says. */
export function canonicalMessage(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  return lines.map((l) => l.trimEnd()).join("\n");
}

export function messageSha256(text: string): string {
  return createHash("sha256").update(canonicalMessage(text)).digest("hex");
}

function assemble(
  kind: MessageKind,
  a: { decisionId: string; stamp: string; by: "manager" | "owner" },
  why: string,
  bodyText: string,
): Prepared {
  if (/\s/.test(a.decisionId) || /\s/.test(a.stamp)) {
    throw new Error("decisionId and stamp must not contain whitespace");
  }
  const text = [
    `flow-manager ${kind} decision=${a.decisionId} stamp=${a.stamp} by=${a.by}`,
    `Why: ${why.replace(/\s+/g, " ").trim()}`,
    `Undo: ${UNDO_LINES[kind]}`,
    "",
    bodyText,
  ].join("\n");
  return { kind, text, sha256: messageSha256(text) };
}

const OWNER_LEAD: Record<"approve" | "redirect" | "answer" | "cancel", string> =
  {
    approve: "The owner approves. Go ahead.",
    redirect: "The owner asks for a change. Make the change they name.",
    answer: "The owner answers your question.",
    cancel: "The owner cancels this pipeline. Stop work on it.",
  };

export function prepareOwnerMessage(a: {
  kind: "approve" | "redirect" | "answer" | "cancel";
  decisionId: string;
  stamp: string;
  ownerLine: string;
  why: string;
}): Prepared {
  return assemble(
    a.kind,
    { decisionId: a.decisionId, stamp: a.stamp, by: "owner" },
    a.why,
    [
      OWNER_LEAD[a.kind],
      "The owner's words, unchanged:",
      "<<<",
      a.ownerLine,
      ">>>",
    ].join("\n"),
  );
}

export function prepareNote(a: {
  decisionId: string;
  stamp: string;
  by: "manager" | "owner";
  text: string;
  why?: string;
}): Prepared {
  const why =
    a.why ??
    (a.by === "owner"
      ? "the owner's own words, passed on unchanged"
      : "an instruction the owner gave that applies to this pipeline");
  return assemble("note", a, why, a.text);
}

export function prepareMessage(a: {
  decision: NormalizedDecision;
  decisionId: string;
  stamp: string;
  by: "manager" | "owner";
  slug: string;
}): Prepared {
  const d = a.decision;
  if (d.action === "escalate") {
    throw new Error("no message is prepared for an escalate decision");
  }
  return assemble(d.action, a, d.reason, body({ ...d, action: d.action }));
}

export function parseMessageHead(text: string): {
  kind: MessageKind;
  decisionId: string;
  stamp: string;
  by: "manager" | "owner";
} | null {
  const m = HEAD.exec(text.split("\n", 1)[0] ?? "");
  if (m === null) return null;
  return {
    kind: m[1] as MessageKind,
    decisionId: m[2],
    stamp: m[3],
    by: m[4] as "manager" | "owner",
  };
}

/** The owner's words as an owner-carried message holds them: between `<<<` and `>>>`, or the whole body of a note. */
export function ownerLineOf(
  canonical: string,
  kind: MessageKind,
): string | null {
  const lines = canonical.split("\n");
  if (kind === "note") return lines.slice(4).join("\n");
  const open = lines.indexOf("<<<");
  const close = lines.lastIndexOf(">>>");
  return open < 0 || close < open
    ? null
    : lines.slice(open + 1, close).join("\n");
}
