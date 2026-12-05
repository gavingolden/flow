/**
 * Reader for the owner's standing instructions, holds and escalations,
 * `<home>/standing.jsonl`. Reader only; the record `text` is never altered.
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
  const out: StandingRecord[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const v: unknown = JSON.parse(line);
      if (isRecord(v)) out.push(v);
    } catch {
      // skip a torn line
    }
  }
  return out;
}

export function activeRecords(all: StandingRecord[]): StandingRecord[] {
  return all.filter((r) => r.revokedAt === undefined);
}
