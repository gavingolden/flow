/**
 * The one message the manager sends a paused pipeline. Line 1 is typed and
 * line 3 comes from a fixed table, so the model writes neither; the body is
 * the verdict's own words, numbered where it is a list.
 */

import { createHash } from "node:crypto";
import type { NormalizedDecision } from "./exec-review-envelope";

export const MESSAGE_KINDS = ["approve", "redirect", "answer", "ask"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const UNDO_LINES: Record<MessageKind, string> = {
  approve:
    "send this pipeline a redirect naming what to change; nothing is merged by this message.",
  redirect:
    "send this pipeline an approve, or tell it to keep its earlier plan; nothing is merged by this message.",
  answer:
    "send this pipeline a redirect with the corrected answer; nothing is merged by this message.",
  ask: "answer the question yourself in this window, or tell the pipeline to carry on without one.",
};

const HEAD = new RegExp(
  `^flow-manager (${MESSAGE_KINDS.join("|")}) decision=(\\S+) stamp=(\\S+) by=(manager|owner)$`,
);

const numbered = (items: string[]) =>
  items.map((item, i) => `${i + 1}. ${item}`).join("\n");

function body(d: NormalizedDecision & { action: MessageKind }): string {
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

export function messageSha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function prepareMessage(a: {
  decision: NormalizedDecision;
  decisionId: string;
  stamp: string;
  by: "manager" | "owner";
  slug: string;
}): { kind: MessageKind; text: string; sha256: string } {
  const d = a.decision;
  if (d.action === "escalate") {
    throw new Error("no message is prepared for an escalate decision");
  }
  if (/\s/.test(a.decisionId) || /\s/.test(a.stamp)) {
    throw new Error("decisionId and stamp must not contain whitespace");
  }
  const kind: MessageKind = d.action;
  const why = d.reason.replace(/\s+/g, " ").trim();
  const text = [
    `flow-manager ${kind} decision=${a.decisionId} stamp=${a.stamp} by=${a.by}`,
    `Why: ${why}`,
    `Undo: ${UNDO_LINES[kind]}`,
    "",
    body({ ...d, action: kind }),
  ].join("\n");
  return { kind, text, sha256: messageSha256(text) };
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
