/**
 * The manager's decision log. The root file, `~/.flow/manager/log.jsonl`, is
 * written by the sequencer (f1), the executive (f5), grants and prune; the
 * decision helper writes each repo's own, `~/.flow/manager/<repo>/log.jsonl`.
 * Every entry carries `repo`, and `epic` / `slug` / `scope` when they apply.
 * Readers filter — a prompt-packet builder must always pass at least one filter
 * key, since the root file holds every repo's entries.
 */

import * as fs from "node:fs";
import type { DecisionOrigin, PauseKey } from "./decision-store";
import { withFileLockSync, type LockOptions } from "./lock";
import { managerFile, managerHome, managerLockPath } from "./manager-home";

export type ManagerLogKind =
  | "started"
  | "stopped"
  | "launch"
  | "launch-failed"
  | "hold"
  | "drift-halt"
  | "merged-observed"
  | "owner-needed"
  | "grant"
  | "grant-withdrawn"
  | "exec-decision"
  | "exec-challenge"
  | "exec-challenge-outcome"
  | "exec-skip"
  | "exec-owner-reply"
  | "decision"
  | "decision-cost"
  | "rollup"
  | "budget-alert"
  | "manager-send"
  | "manager-decision"
  | "proposal-added"
  | "proposal-answered"
  | "reminder"
  | "ruling-written"
  | "ruling-accepted"
  | "ruling-refused"
  | "decision-reversed"
  | "one-way-disposition"
  | "limit-alert"
  | "message-applied"
  | "message-refused";

export type ExecLogPayload = {
  decisionId: string;
  reviewKind: "plan" | "wave";
  round?: number;
  decision?: string;
  action?: string;
  doorType?: "two-way" | "one-way";
  confidence?: "high" | "medium" | "low";
  rationale?: string;
  recommendation?: string;
  recommendationAction?: "approve" | "redirect";
  ownerReply?: "accept" | "approve" | "redirect" | "cancel";
  accepted?: boolean;
  wrongApproval?: boolean;
  undo?: string;
  challengeId?: string;
  closed?: boolean;
  actedOn?: boolean;
  order?: string[];
  proposal?: {
    kind: "defer" | "cut" | "add" | "goal";
    featureId?: string;
    text: string;
  };
  mergedFeatureIds?: string[];
  baselineMerged?: string[];
  model?: string;
  effort?: string;
  costUsd?: number;
  backstop?: boolean;
};

export type DecisionLogPayload = {
  decisionId: string;
  kind: "plan" | "interview";
  /** Absent on a refusal because the pipeline was not at a pause. */
  pauseKey?: PauseKey;
  stamp: string;
  action:
    | "approve"
    | "redirect"
    | "answer"
    | "ask"
    | "cancel"
    | "note"
    | "escalate"
    | "refused"
    | "watched"
    | "no-verdict";
  reason: string;
  packetPath?: string;
  packetChars?: number;
  movedOut?: number;
  verdictPath?: string;
  verdictReturned: boolean;
  costUsd?: number;
  msToVerdict?: number;
  debateReply: boolean;
  conditions: number;
  stoppedBy?: "screen" | "judge";
  failedCheck?: string;
  errorTypes: string[];
  oneWay: {
    words: Array<{ pattern: string; line: string; where: "command" | "prose" }>;
    paths: string[];
  };
  overlap: { siblings: number; files: number; dirs: number };
  newestOwnerPromptId: string | null;
  messageKind?: string;
  messageSha256?: string;
  /** Who decided: absent means the orchestrator; `owner` for an owner-carried message. */
  by?: "manager" | "owner";
  /** Set on an owner-driven action's decision: how the message came about. */
  origin?: DecisionOrigin;
  ownerPromptId?: string;
  model?: string;
  effort?: string;
};

export type ManagerLogEntry = {
  ts: string;
  kind: ManagerLogKind;
  /** Required: the repo name as `canonicalRepoName` / `identityForState` report it. */
  repo: string;
  epic?: string;
  scope?: string;
  featureId?: string;
  slug?: string;
  pr?: number;
  reason?: string;
  key?: string;
  phase?: string;
  window?: string;
  exec?: ExecLogPayload;
  decision?: DecisionLogPayload;
  /** `manager-send` lines: the pause the message was sent at. */
  pauseKey?: PauseKey;
  /** `manager-send` lines: the decision whose prepared message was sent. */
  decisionId?: string;
  /** `manager-send` lines: the kind of the message sent and who decided it. */
  messageKind?: string;
  by?: "manager" | "owner";
  /** `rollup` lines only: `YYYY-MM` and counts by kind then outcome. */
  month?: string;
  counts?: Record<string, Record<string, number>>;
};

/** The sequencer appends from its tick, so its lock wait stays well under a second (Ctrl-C exits promptly). */
export const SEQUENCER_LOG_LOCK: LockOptions = { timeoutMs: 500, pollMs: 25 };

export function logPath(home: string = managerHome()): string {
  return managerFile("log.jsonl", home);
}

export function logLockPath(home: string = managerHome()): string {
  return managerLockPath("log", home);
}

export function appendManagerLog(
  entry: ManagerLogEntry,
  opts: { home?: string; lock?: LockOptions } = {},
): void {
  const home = opts.home ?? managerHome();
  fs.mkdirSync(home, { recursive: true });
  withFileLockSync(
    logLockPath(home),
    () => {
      fs.appendFileSync(logPath(home), `${JSON.stringify(entry)}\n`);
    },
    opts.lock ?? {},
  );
}

/**
 * Append `entry` only when no entry for the same slug already carries its
 * `key`, deciding and writing under one hold of the log lock so two writers
 * racing on one pause cannot both win. True iff this call appended.
 */
export function claimManagerLogKey(
  slug: string,
  entry: ManagerLogEntry & { key: string },
  opts: { home?: string; lock?: LockOptions } = {},
): boolean {
  const home = opts.home ?? managerHome();
  fs.mkdirSync(home, { recursive: true });
  return withFileLockSync(
    logLockPath(home),
    () => {
      const taken = readManagerLog({ slug }, home).some(
        (e) => e.key === entry.key,
      );
      if (taken) return false;
      fs.appendFileSync(logPath(home), `${JSON.stringify(entry)}\n`);
      return true;
    },
    opts.lock ?? {},
  );
}

/** Tolerant: unparseable or shapeless lines are skipped; unknown kinds pass through. */
export function parseLogLines(raw: string): ManagerLogEntry[] {
  const out: ManagerLogEntry[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const v: unknown = JSON.parse(line);
      if (
        typeof v === "object" &&
        v !== null &&
        typeof (v as ManagerLogEntry).ts === "string" &&
        typeof (v as ManagerLogEntry).kind === "string"
      ) {
        out.push(v as ManagerLogEntry);
      }
    } catch {
      // skip a torn or hand-edited line
    }
  }
  return out;
}

export type ManagerLogFilter = { epic?: string; slug?: string; repo?: string };

export function readManagerLog(
  filter: ManagerLogFilter = {},
  home: string = managerHome(),
): ManagerLogEntry[] {
  let raw: string;
  try {
    raw = fs.readFileSync(logPath(home), "utf8");
  } catch {
    return [];
  }
  return parseLogLines(raw).filter(
    (e) =>
      (filter.epic === undefined || e.epic === filter.epic) &&
      (filter.slug === undefined || e.slug === filter.slug) &&
      (filter.repo === undefined || e.repo === filter.repo),
  );
}
