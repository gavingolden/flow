/**
 * Turns a landed decision's two files, `verdict.json` and `judge.json`, into
 * what Finish records. Nothing here knows who wrote the verdict file.
 */

import * as path from "node:path";
import {
  DECISION_FILES,
  decisionDir,
  type DecisionMeta,
  type DecisionResult,
} from "./decision-store";
import {
  normalizeDecision,
  parseEnvelope,
  type NormalizedDecision,
} from "./exec-review-envelope";
import { headLines, repliesBlock } from "./exec-review-escalation-text";
import { evidenceAnchorResolves } from "./exec-review-preconditions";
import type { ExecReviewDeps } from "./exec-review-shared";
import { readOptional } from "./exec-review-docs";
import type { DecisionLogPayload } from "./manager-log";

export type JudgeRecord = {
  exitCode: number;
  costUsd: number | null;
  ms: number;
  verdictReturned: boolean;
  timedOut: boolean;
  note?: string;
};

export type Interpretation = {
  action: Exclude<DecisionResult["action"], "cancel" | "note">;
  normalized: NormalizedDecision | null;
  reason: string;
  recommendation: string;
};

export function readJudgeRecord(
  home: string,
  id: string,
  deps: Pick<ExecReviewDeps, "readFile">,
): JudgeRecord | null {
  const raw = readOptional(
    deps,
    path.join(decisionDir(home, id), DECISION_FILES.judge),
  );
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Partial<JudgeRecord>;
    return {
      exitCode: typeof v.exitCode === "number" ? v.exitCode : -1,
      costUsd: typeof v.costUsd === "number" ? v.costUsd : null,
      ms: typeof v.ms === "number" ? v.ms : 0,
      verdictReturned: v.verdictReturned === true,
      timedOut: v.timedOut === true,
      ...(typeof v.note === "string" ? { note: v.note } : {}),
    };
  } catch {
    return null;
  }
}

export function interpretVerdict(
  meta: DecisionMeta,
  raw: string | null,
  judge: JudgeRecord | null,
  anchorResolves: (evidence: string[]) => boolean,
): Interpretation {
  if (raw === null) {
    return {
      action: "no-verdict",
      normalized: null,
      reason:
        judge?.note ??
        (judge?.timedOut
          ? "the call ran out of time before it returned a verdict"
          : "the call ended without returning a verdict"),
      recommendation: "read the packet and decide yourself",
    };
  }
  const parsed = parseEnvelope(raw, meta.kind);
  if (!parsed.ok) {
    return {
      action: "escalate",
      normalized: null,
      reason: `the verdict was malformed: ${parsed.reason}`,
      recommendation: "read the packet and decide yourself",
    };
  }
  const normalized = normalizeDecision(parsed.envelope, {
    kind: meta.kind,
    settle: meta.prep?.settle ?? [],
    finalExchange: meta.prep?.finalExchange ?? false,
    anchorResolves,
  });
  const reason = normalized.demotedFrom
    ? `the judge proposed ${normalized.demotedFrom}, but it did not meet the bar for acting on it: ${normalized.reason}`
    : normalized.reason;
  return {
    action: normalized.action,
    normalized,
    reason,
    recommendation: normalized.recommendation,
  };
}

export function anchorCheck(
  worktree: string,
  also: string[],
  deps: ExecReviewDeps,
): (evidence: string[]) => boolean {
  return (evidence) =>
    evidenceAnchorResolves(evidence, worktree, deps.preconditions, also);
}

export function escalationText(
  meta: DecisionMeta,
  i: Interpretation,
  phase: string,
): string {
  const stopped = i.reason.replace(/\s+/g, " ").trim();
  const lines = [
    ...headLines({
      slug: meta.slug,
      kind: meta.kind,
      id: meta.id,
      stopped: stopped.length > 200 ? `${stopped.slice(0, 200)}...` : stopped,
      defaultLine: `No default: only you can rule on ${meta.kind === "plan" ? "this plan" : "these questions"}`,
    }),
    "",
    `**Why:** ${i.reason}`,
    "",
    `**Recommendation:** ${i.recommendation || "none given"}`,
  ];
  if (meta.prep?.finalExchange && i.normalized) {
    lines.push(
      "",
      "**Both positions (last exchange):**",
      `- The judge: ${i.normalized.reason}`,
      `- What it would ask next: ${i.normalized.text ?? "(nothing)"}`,
    );
  }
  lines.push(
    "",
    "Nothing was sent to the pipeline.",
    "",
    ...repliesBlock(meta.slug, phase),
  );
  return `${lines.join("\n")}\n`;
}

export function logPayload(a: {
  home: string;
  meta: DecisionMeta;
  i: Interpretation;
  judge: JudgeRecord | null;
  raw: string | null;
  model?: string;
  effort?: string;
  message?: { kind: string; sha256: string };
}): DecisionLogPayload {
  const { meta, i, judge } = a;
  const prep = meta.prep;
  return {
    decisionId: meta.id,
    kind: meta.kind,
    pauseKey: meta.pauseKey,
    stamp: meta.stamp,
    action: i.action,
    reason: i.reason,
    ...(prep?.packetPath ? { packetPath: prep.packetPath } : {}),
    ...(prep?.packetChars !== undefined
      ? { packetChars: prep.packetChars }
      : {}),
    ...(prep?.movedOut !== undefined ? { movedOut: prep.movedOut } : {}),
    ...(a.raw !== null
      ? {
          verdictPath: path.join(
            decisionDir(a.home, meta.id),
            DECISION_FILES.verdict,
          ),
        }
      : {}),
    verdictReturned: a.raw !== null,
    ...(judge?.costUsd != null ? { costUsd: judge.costUsd } : {}),
    ...(judge ? { msToVerdict: judge.ms } : {}),
    debateReply: i.normalized?.debateReply ?? false,
    conditions: i.normalized?.conditions.length ?? 0,
    ...(i.action === "escalate" ? { stoppedBy: "judge" as const } : {}),
    errorTypes: i.normalized?.errorTypes ?? [],
    oneWay: prep?.oneWay ?? { words: [], paths: [] },
    overlap: prep?.overlap ?? { siblings: 0, files: 0, dirs: 0 },
    newestOwnerPromptId: prep?.newestOwnerPromptId ?? null,
    ...(a.message
      ? { messageKind: a.message.kind, messageSha256: a.message.sha256 }
      : {}),
    ...(a.model ? { model: a.model } : {}),
    ...(a.effort ? { effort: a.effort } : {}),
  };
}
