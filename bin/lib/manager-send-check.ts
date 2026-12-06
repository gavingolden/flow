/**
 * The one check before a message reaches a pipeline. It fails closed: any
 * thrown error, unreadable input or unknown value is a refusal, never an
 * allow. The rows run in a fixed order and the first one that fails names the
 * refusal. A refused send writes nothing, so it never counts as an exchange.
 */

import type { DecisionMeta, PauseKey } from "./decision-store";
import type { ManagerLogEntry } from "./manager-log";
import type { MessageKind } from "./manager-message";
import type { OwnerWords } from "./manager-owner-words";
import type { Ctx, Refusal } from "./manager-send-ctx";
import { parseHead, ROWS } from "./manager-send-rows";
import type { StandingRecord } from "./manager-standing";
import { isValidSlug } from "./slug";
import type { PipelineState } from "./state";

export type SendRefusal =
  | "malformed"
  | "not-a-slug"
  | "out-of-scope"
  | "no-head"
  | "watch-mode"
  | "unknown-decision"
  | "wrong-target"
  | "already-sent"
  | "state-unreadable"
  | "stale-stamp"
  | "kind-not-legal"
  | "body-mismatch"
  | "document-changed"
  | "owner-line-since"
  | "owner-line-invalid"
  | "exchange-limit"
  | "commitment-limit";

export type SendCheckDeps = {
  readState: (slug: string) => PipelineState | null;
  inScope: (slug: string, state: PipelineState | null) => boolean;
  mode: () => "drive" | "watch" | null;
  readLog: () => ManagerLogEntry[];
  readMeta: (decisionId: string) => DecisionMeta | null;
  readMessage: (decisionId: string) => string | null;
  readOwnerWords: () => OwnerWords[];
  readEscalations: () => StandingRecord[];
  liveEscalations: () => StandingRecord[];
  docsUnchanged: (meta: DecisionMeta, state: PipelineState) => boolean;
  requeue: (slug: string, kind: "plan" | "interview") => string | null;
  limits: () => { maxExchangesPerPause: number; maxCommitments: number };
};

export type SendVerdict =
  | {
      allow: true;
      slug: string;
      decisionId: string;
      kind: MessageKind;
      by: "manager" | "owner";
      pauseKey?: PauseKey;
      ownerPromptId?: string;
      answeredEscalation?: string;
    }
  | {
      allow: false;
      reason: SendRefusal;
      detail: string;
      requeued?: string;
      kind?: MessageKind;
      by?: "manager" | "owner";
    };

/** `my-slug [ref]` -> `my-slug`. */
export function peerSlug(name: string): string {
  return name.replace(/\s*\[[^\]]*\]\s*$/, "").trim();
}

const refuse = (reason: SendRefusal, detail: string): SendVerdict => ({
  allow: false,
  reason,
  detail,
});

function parseInput(input: unknown): { to: string; message: string } | string {
  if (input === null || typeof input !== "object") {
    return "the SendMessage payload is not an object";
  }
  const obj = input as { tool_name?: unknown; tool_input?: unknown };
  if (obj.tool_name !== "SendMessage") {
    return "this check only judges SendMessage calls";
  }
  const ti = obj.tool_input as { to?: unknown; message?: unknown } | null;
  if (ti === null || typeof ti !== "object") {
    return "the SendMessage payload has no tool_input";
  }
  if (typeof ti.to !== "string") return "the SendMessage target is missing";
  if (typeof ti.message !== "string" || ti.message.trim() === "") {
    return "the SendMessage message is missing";
  }
  return { to: ti.to, message: ti.message };
}

export function checkSend(input: unknown, deps: SendCheckDeps): SendVerdict {
  let ctx: Ctx;
  try {
    const parsed = parseInput(input);
    if (typeof parsed === "string") return refuse("malformed", parsed);
    const slug = peerSlug(parsed.to);
    if (!isValidSlug(slug)) {
      return refuse(
        "not-a-slug",
        `'${parsed.to}' is not a pipeline slug, so it may not be messaged`,
      );
    }
    ctx = { deps, slug, message: parsed.message, ...parseHead(parsed.message) };
  } catch (e) {
    return refuse("malformed", `could not read the call: ${String(e)}`);
  }
  for (const row of ROWS) {
    let r: Refusal | null;
    try {
      r = row.run(ctx);
    } catch (e) {
      r = { reason: row.id, detail: `could not be checked: ${String(e)}` };
    }
    if (r !== null) {
      return {
        allow: false,
        ...r,
        ...(ctx.head ? { kind: ctx.head.kind, by: ctx.head.by } : {}),
      };
    }
  }
  const head = ctx.head as NonNullable<Ctx["head"]>;
  return {
    allow: true,
    slug: ctx.slug,
    decisionId: head.decisionId,
    kind: head.kind,
    by: head.by,
    ...(ctx.pauseKey ? { pauseKey: ctx.pauseKey } : {}),
    ...(ctx.ownerPromptId ? { ownerPromptId: ctx.ownerPromptId } : {}),
    ...(ctx.answeredEscalation
      ? { answeredEscalation: ctx.answeredEscalation }
      : {}),
  };
}
