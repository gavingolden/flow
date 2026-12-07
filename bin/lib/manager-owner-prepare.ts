/**
 * Records one prepared message the owner-driven actions produce: the decision
 * folder with `message.md`, the thread entry and the one `decision` log line.
 * Nothing here sends; the send guard checks the folder and the log later.
 */

import { randomBytes } from "node:crypto";
import {
  createDecision,
  pauseKeyForPhase,
  pauseStamp,
  updateDecisionMeta,
  writeMessage,
  type DecisionMeta,
  type DecisionOrigin,
} from "./decision-store";
import { appendManagerLog } from "./manager-log";
import type { Prepared } from "./manager-message";
import { appendThread } from "./manager-thread";
import type { PipelineState } from "./state";

export const newDecisionId = (): string =>
  `o-${randomBytes(4).toString("hex")}`;

export type ActionDeps = {
  repo: string;
  now: Date;
  stateDir?: string;
  slugInScope: (slug: string) => boolean;
};

export type Result =
  | { ok: true; decisionId: string; slug: string }
  | { ok: false; reason: string; say: string };

export const fail = (reason: string, say: string): Result => ({
  ok: false,
  reason,
  say,
});

export function recordPrepared(
  home: string,
  a: {
    deps: ActionDeps;
    state: PipelineState;
    decisionId: string;
    prepared: Prepared;
    by: "manager" | "owner";
    origin: DecisionOrigin;
    reason: string;
    ownerPromptId: string;
    oneWay?: {
      words: Array<{
        pattern: string;
        line: string;
        where: "command" | "prose";
      }>;
      paths: string[];
    };
  },
): void {
  const { state, prepared, deps } = a;
  const pauseKey = pauseKeyForPhase(state.phase) ?? undefined;
  const ts = deps.now.toISOString();
  const meta: DecisionMeta = {
    id: a.decisionId,
    repo: deps.repo,
    slug: state.slug,
    kind:
      pauseKey === "plan-approval" || pauseKey === "gate"
        ? "plan"
        : "interview",
    ...(pauseKey ? { pauseKey } : {}),
    origin: a.origin,
    stamp: pauseStamp(state),
    state: "finished",
    createdAt: ts,
    taskPaths: [],
    evidenceKey: "",
  };
  createDecision(home, meta);
  const messagePath = writeMessage(home, a.decisionId, prepared.text);
  updateDecisionMeta(home, a.decisionId, {
    result: {
      action: prepared.kind,
      messagePath,
      messageKind: prepared.kind,
      messageSha256: prepared.sha256,
    },
  });
  if (pauseKey) {
    appendThread(home, state.slug, pauseKey, {
      ts,
      from: a.by,
      decisionId: a.decisionId,
      text: prepared.text,
    });
  }
  appendManagerLog(
    {
      ts,
      kind: "decision",
      repo: deps.repo,
      slug: state.slug,
      ...(state.epic ? { epic: state.epic.slug } : {}),
      decision: {
        decisionId: a.decisionId,
        kind: meta.kind,
        ...(pauseKey ? { pauseKey } : {}),
        stamp: meta.stamp,
        action: prepared.kind,
        reason: a.reason,
        verdictReturned: false,
        debateReply: false,
        conditions: 0,
        errorTypes: [],
        oneWay: a.oneWay ?? { words: [], paths: [] },
        overlap: { siblings: 0, files: 0, dirs: 0 },
        newestOwnerPromptId: a.ownerPromptId,
        messageKind: prepared.kind,
        messageSha256: prepared.sha256,
        by: a.by,
        origin: a.origin,
        ownerPromptId: a.ownerPromptId,
      },
    },
    { home },
  );
}
