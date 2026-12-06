/**
 * Reader for the owner's standing instructions, holds and escalations,
 * `<home>/standing.jsonl`. The writer appends an update as a new line, so the
 * reader folds lines by id (last wins). The record `text` is never altered.
 */

import * as fs from "node:fs";
import * as path from "node:path";

export type StandingRecord = {
  id: string;
  kind: "standing" | "hold" | "escalation";
  label: string;
  text: string;
  ownerPromptId: string;
  ts: string;
  slug?: string;
  revokedAt?: string;
  decisionId?: string;
  pr?: number;
  shownAt?: string;
  closedAt?: string;
  answerPromptId?: string;
};

export function standingPath(home: string): string {
  return path.join(home, "standing.jsonl");
}

function isRecord(v: unknown): v is StandingRecord {
  if (typeof v !== "object" || v === null) return false;
  const r = v as StandingRecord;
  return (
    typeof r.id === "string" &&
    (r.kind === "standing" || r.kind === "hold" || r.kind === "escalation") &&
    typeof r.text === "string" &&
    typeof r.ts === "string"
  );
}

export function readStandingRecords(home: string): StandingRecord[] {
  let raw: string;
  try {
    raw = fs.readFileSync(standingPath(home), "utf8");
  } catch {
    return [];
  }
  const byId = new Map<string, StandingRecord>();
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const v: unknown = JSON.parse(line);
      if (isRecord(v)) byId.set(v.id, v);
    } catch {
      // skip a torn line
    }
  }
  return [...byId.values()];
}

export function activeRecords(all: StandingRecord[]): StandingRecord[] {
  return all.filter(
    (r) => r.revokedAt === undefined && r.closedAt === undefined,
  );
}
