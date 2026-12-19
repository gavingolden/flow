/**
 * One decision's folder and record under `<home>/decisions/<id>/`, and the
 * pause key that groups a pipeline's re-entries into one decision point.
 * `home` is a per-repo manager home (`repoManagerHome`).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { PreconditionFailure } from "./exec-review-preconditions";
import { withFileLockSync } from "./lock";
import { writeJsonAtomic, writeTextAtomic } from "./manager-home";
import { phaseEnteredAt, type PipelineState } from "./state";

export type PauseKey =
  | "first-questions"
  | "plan-interview"
  | "plan-approval"
  | "gate";

const PAUSE_KEY_BY_PHASE: Record<string, PauseKey> = {
  "triage-pending-interview": "first-questions",
  "triage-pending-clarification": "first-questions",
  "plan-pending-interview": "plan-interview",
  "plan-pending-review": "plan-approval",
  "approval-pending-clarification": "plan-approval",
  gated: "gate",
};

/** How an owner-carried decision came about; the send check judges the owner's line by it. */
export const DECISION_ORIGINS = ["owner-reply", "reverse", "note"] as const;
export type DecisionOrigin = (typeof DECISION_ORIGINS)[number];

export function pauseKeyForPhase(phase: string): PauseKey | null {
  return PAUSE_KEY_BY_PHASE[phase] ?? null;
}

export function pauseStamp(state: PipelineState): string {
  return `${state.phase}@${phaseEnteredAt(state)}`;
}

export type DecisionState =
  | "queued"
  | "running"
  | "landed"
  | "finished"
  | "refused"
  | "watched";

/** What Prepare and the packet step learned, kept for Finish's one log line. */
export type DecisionPrep = {
  settle: string[];
  finalExchange: boolean;
  oneWay: {
    words: Array<{ pattern: string; line: string; where: "command" | "prose" }>;
    paths: string[];
  };
  packetPath?: string;
  packetChars?: number;
  movedOut?: number;
  overlap?: { siblings: number; files: number; dirs: number };
  newestOwnerPromptId?: string | null;
  /** A prepared screen redirect: the plain-words line the owner reads under it, written by code and printed by `outbox`. */
  ownerNote?: string;
  /** The line the owner reads when an opinion note goes stale before it is sent. */
  lateNote?: string;
  /** Set on a first-questions opinion: the round's fingerprint. The pipeline's picks are never stored here, because the judge may read this folder; Finish recomputes them from the pipeline's record. */
  opinion?: { fingerprint: string };
  /** Set when the judge runs as advice only on an owner-ruling fit failure: Finish writes an escalation and sends nothing. */
  advisory?: { failures: PreconditionFailure[] };
};

/** How Finish ended a decision, so a second Finish can report it unchanged. */
export type DecisionResult = {
  action:
    | "approve"
    | "redirect"
    | "answer"
    | "ask"
    | "cancel"
    | "note"
    | "escalate"
    | "no-verdict";
  messagePath?: string;
  messageKind?: string;
  messageSha256?: string;
  /** Set on a first-questions opinion's ending, whatever it was: one opinion decision stands for its round. */
  opinion?: true;
  /** The numbered conditions of an approve, word for word, so the pipeline's receipt check never parses the message body. */
  conditions?: string[];
  escalationPath?: string;
};

export type DecisionMeta = {
  id: string;
  repo: string;
  slug: string;
  kind: "plan" | "interview";
  /** Absent only on a `note` prepared for a pipeline that is not at a pause. */
  pauseKey?: PauseKey;
  /** Set on an owner-driven action's decision; absent on a judged one. */
  origin?: DecisionOrigin;
  stamp: string;
  state: DecisionState;
  createdAt: string;
  startedAt?: string;
  snapshotAt?: string;
  /** When `outbox` told the owner this decision's owner line, so it is told once. */
  ownerToldAt?: string;
  /** The process preparing this decision; a dead one before `snapshotAt` means Prepare was interrupted. */
  preparePid?: number;
  /** Queue passes in which starting this decision threw; at the limit it is escalated. */
  passFailures?: number;
  pid?: number;
  taskPaths: string[];
  evidenceKey: string;
  /** sha256 of the judged documents as Prepare screened them. */
  screenedSha?: string;
  prep?: DecisionPrep;
  result?: DecisionResult;
};

export const DECISION_FILES = {
  meta: "meta.json",
  packet: "packet.md",
  verdict: "verdict.json",
  judge: "judge.json",
  message: "message.md",
  escalation: "escalation.md",
  ownerLine: "owner-line.md",
  prBody: "pr-body.md",
  siblingsDir: "siblings",
  movedDir: "moved",
} as const;

const DECISION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function decisionsRoot(home: string): string {
  return path.join(home, "decisions");
}

export function decisionDir(home: string, id: string): string {
  if (!DECISION_ID.test(id)) {
    throw new Error(`decision id "${id}" is not a valid folder name`);
  }
  return path.join(decisionsRoot(home), id);
}

export function readMessage(home: string, id: string): string | null {
  try {
    return fs.readFileSync(
      path.join(decisionDir(home, id), DECISION_FILES.message),
      "utf8",
    );
  } catch {
    return null;
  }
}

export function writeMessage(home: string, id: string, text: string): string {
  const file = path.join(decisionDir(home, id), DECISION_FILES.message);
  writeTextAtomic(file, text);
  return file;
}

/** The one line the owner reads for a decision that sends no message and opens no escalation. */
export function writeOwnerLine(home: string, id: string, text: string): void {
  writeTextAtomic(
    path.join(decisionDir(home, id), DECISION_FILES.ownerLine),
    text,
  );
}

export function readOwnerLine(home: string, id: string): string | null {
  try {
    return fs.readFileSync(
      path.join(decisionDir(home, id), DECISION_FILES.ownerLine),
      "utf8",
    );
  } catch {
    return null;
  }
}

export function siblingPlanPath(
  home: string,
  id: string,
  slug: string,
): string {
  return path.join(
    decisionDir(home, id),
    DECISION_FILES.siblingsDir,
    `${slug}.plan.md`,
  );
}

export function movedPath(home: string, id: string, name: string): string {
  return path.join(
    decisionDir(home, id),
    DECISION_FILES.movedDir,
    `${name}.md`,
  );
}

function metaPath(home: string, id: string): string {
  return path.join(decisionDir(home, id), DECISION_FILES.meta);
}

export function createDecision(home: string, meta: DecisionMeta): void {
  const dir = decisionDir(home, meta.id);
  fs.mkdirSync(decisionsRoot(home), { recursive: true });
  fs.mkdirSync(dir);
  writeJsonAtomic(metaPath(home, meta.id), meta);
}

export function readDecisionMeta(
  home: string,
  id: string,
): DecisionMeta | null {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(metaPath(home, id), "utf8"));
    if (
      typeof v === "object" &&
      v !== null &&
      (v as DecisionMeta).id === id &&
      typeof (v as DecisionMeta).slug === "string" &&
      typeof (v as DecisionMeta).state === "string"
    ) {
      return v as DecisionMeta;
    }
  } catch {
    // missing or torn: not a decision
  }
  return null;
}

/**
 * Read-modify-write under the decision's own lock; null when the decision does
 * not exist, when `from` is given and the decision is not in one of those
 * states, or when `when` is given and returns false for the current record
 * (nothing is written then).
 */
export function transitionDecision(
  home: string,
  id: string,
  from: DecisionState[] | null,
  patch: Partial<Omit<DecisionMeta, "id">>,
  when?: (cur: DecisionMeta) => boolean,
): DecisionMeta | null {
  return withFileLockSync(
    path.join(decisionDir(home, id), "meta.lock"),
    () => {
      const cur = readDecisionMeta(home, id);
      if (cur === null) return null;
      if (from !== null && !from.includes(cur.state)) return null;
      if (when !== undefined && !when(cur)) return null;
      const next: DecisionMeta = { ...cur, ...patch, id };
      writeJsonAtomic(metaPath(home, id), next);
      return next;
    },
    { timeoutMs: 2000, pollMs: 25 },
  );
}

export function updateDecisionMeta(
  home: string,
  id: string,
  patch: Partial<Omit<DecisionMeta, "id">>,
): DecisionMeta | null {
  return transitionDecision(home, id, null, patch);
}

/** The one line-up order for decisions: oldest first, ties by id. */
export function decisionOrder(a: DecisionMeta, b: DecisionMeta): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

export function listDecisions(home: string): DecisionMeta[] {
  let names: string[];
  try {
    names = fs.readdirSync(decisionsRoot(home));
  } catch {
    return [];
  }
  const out: DecisionMeta[] = [];
  for (const name of names) {
    if (!DECISION_ID.test(name)) continue;
    const meta = readDecisionMeta(home, name);
    if (meta !== null) out.push(meta);
  }
  return out.sort(decisionOrder);
}
