/**
 * What the rows of the send check share: the payload as read, the facts the
 * rows learn on the way, and the refusal a row returns.
 */

import type { DecisionMeta, PauseKey } from "./decision-store";
import type { DecisionLogPayload, ManagerLogEntry } from "./manager-log";
import { canonicalMessage, parseMessageHead } from "./manager-message";
import type { SendCheckDeps, SendRefusal } from "./manager-send-check";
import type { PipelineState } from "./state";

export type Head = NonNullable<ReturnType<typeof parseMessageHead>>;
export type Refusal = {
  reason: SendRefusal;
  detail: string;
  requeued?: string;
};

export type Ctx = {
  deps: SendCheckDeps;
  slug: string;
  message: string;
  canonical: string;
  head: Head | null;
  state?: PipelineState | null;
  log?: ManagerLogEntry[];
  logged?: DecisionLogPayload;
  meta?: DecisionMeta;
  pauseKey?: PauseKey;
  ownerPromptId?: string;
  answeredEscalation?: string;
};

export type Row = { id: SendRefusal; run: (c: Ctx) => Refusal | null };

export function parseHead(message: string): Pick<Ctx, "canonical" | "head"> {
  const canonical = canonicalMessage(message);
  return { canonical, head: parseMessageHead(canonical) };
}

export const no = (reason: SendRefusal, detail: string): Refusal => ({
  reason,
  detail,
});
