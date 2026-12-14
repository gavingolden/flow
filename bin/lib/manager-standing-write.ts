/**
 * Writer for `<home>/standing.jsonl`. The model supplies only a short label;
 * a standing instruction's or hold's text is copied here, by code, from the
 * owner-prompt record. An update is a full record appended again under the
 * same id, which `readStandingRecords` folds.
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { readDecisionMeta } from "./decision-store";
import { withFileLockSync } from "./lock";
import { managerLockPath } from "./manager-home";
import { readOwnerWords } from "./manager-owner-words";
import {
  activeRecords,
  readStandingRecords,
  standingPath,
  type StandingRecord,
} from "./manager-standing";

export const LABEL_MAX_CHARS = 80;

const LOCK = { timeoutMs: 2000, pollMs: 25 };

function locked<T>(home: string, fn: () => T): T {
  return withFileLockSync(managerLockPath("standing", home), fn, LOCK);
}

function append(home: string, rec: StandingRecord): void {
  fs.appendFileSync(standingPath(home), `${JSON.stringify(rec)}\n`);
}

const newId = (prefix: string) => `${prefix}-${randomBytes(3).toString("hex")}`;

export function addRecord(
  home: string,
  a: {
    kind: "standing" | "hold";
    label: string;
    ownerPromptId?: string;
    slug?: string;
  },
  now: Date,
): StandingRecord | { error: "no-owner-prompt" | "label-too-long" } {
  if ([...a.label].length > LABEL_MAX_CHARS) return { error: "label-too-long" };
  const prompts = readOwnerWords(home);
  const prompt =
    a.ownerPromptId === undefined
      ? prompts.at(-1)
      : prompts.find((p) => p.id === a.ownerPromptId);
  if (prompt === undefined) return { error: "no-owner-prompt" };
  const rec: StandingRecord = {
    id: newId(a.kind === "hold" ? "h" : "s"),
    kind: a.kind,
    label: a.label,
    text: prompt.text,
    ownerPromptId: prompt.id,
    ts: now.toISOString(),
    ...(a.slug === undefined ? {} : { slug: a.slug }),
  };
  locked(home, () => {
    fs.mkdirSync(home, { recursive: true });
    append(home, rec);
  });
  return rec;
}

/**
 * One open escalation per decision, and per pause instance: a second call for
 * the same decision, or for a decision at the same pause stamp, returns the
 * record refreshed with the new text instead of adding another.
 */
export function openEscalation(
  home: string,
  a: { decisionId: string; slug: string; pr?: number; text: string },
  now: Date,
): StandingRecord {
  return locked(home, () => {
    const records = readStandingRecords(home);
    const existing = records.find(
      (r) => r.kind === "escalation" && r.decisionId === a.decisionId,
    );
    if (existing !== undefined) return existing;
    const stamp = readDecisionMeta(home, a.decisionId)?.stamp;
    if (typeof stamp === "string" && stamp !== "none") {
      const samePause = activeRecords(records)
        .filter(
          (r) =>
            r.kind === "escalation" &&
            r.slug === a.slug &&
            r.decisionId !== undefined &&
            readDecisionMeta(home, r.decisionId)?.stamp === stamp,
        )
        .sort((x, y) =>
          x.ts < y.ts
            ? -1
            : x.ts > y.ts
              ? 1
              : x.id < y.id
                ? -1
                : x.id > y.id
                  ? 1
                  : 0,
        )
        .at(-1);
      if (samePause !== undefined) {
        const refreshed: StandingRecord = {
          ...samePause,
          text: a.text,
          decisionId: a.decisionId,
          ...(a.pr === undefined ? {} : { pr: a.pr }),
        };
        append(home, refreshed);
        return refreshed;
      }
    }
    const rec: StandingRecord = {
      id: newId("e"),
      kind: "escalation",
      label: a.slug,
      text: a.text,
      ownerPromptId: "",
      ts: now.toISOString(),
      slug: a.slug,
      decisionId: a.decisionId,
      ...(a.pr === undefined ? {} : { pr: a.pr }),
    };
    fs.mkdirSync(home, { recursive: true });
    append(home, rec);
    return rec;
  });
}

/** Appends the record with `patch` applied; false when it is missing or `patch` returns null. */
function update(
  home: string,
  id: string,
  patch: (r: StandingRecord) => Partial<StandingRecord> | null,
): boolean {
  return locked(home, () => {
    const cur = readStandingRecords(home).find((r) => r.id === id);
    if (cur === undefined) return false;
    const change = patch(cur);
    if (change === null) return false;
    append(home, { ...cur, ...change });
    return true;
  });
}

export function markShown(home: string, id: string, now: Date): void {
  update(home, id, (r) =>
    r.shownAt === undefined ? { shownAt: now.toISOString() } : null,
  );
}

export function closeRecord(
  home: string,
  id: string,
  now: Date,
  answerPromptId?: string,
): boolean {
  return update(home, id, (r) =>
    r.closedAt === undefined
      ? {
          closedAt: now.toISOString(),
          ...(answerPromptId === undefined ? {} : { answerPromptId }),
        }
      : null,
  );
}

export function revokeRecord(home: string, id: string, now: Date): boolean {
  return update(home, id, (r) =>
    r.revokedAt === undefined ? { revokedAt: now.toISOString() } : null,
  );
}
