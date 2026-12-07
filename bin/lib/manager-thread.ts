/**
 * The thread record: one JSONL file per pipeline and pause key,
 * `<home>/threads/<slug>/<pauseKey>.jsonl`. Appended by the decision helper's
 * Finish step (and later by the pipeline's turn-end hook); a missing file is
 * an empty thread and a malformed line is skipped.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { PauseKey } from "./decision-store";

export type ThreadEntry = {
  ts: string;
  from: "manager" | "owner" | "pipeline";
  decisionId?: string;
  text: string;
};

export function threadPath(
  home: string,
  slug: string,
  pauseKey: PauseKey,
): string {
  return path.join(home, "threads", slug, `${pauseKey}.jsonl`);
}

export function appendThread(
  home: string,
  slug: string,
  pauseKey: PauseKey,
  entry: ThreadEntry,
): void {
  const file = threadPath(home, slug, pauseKey);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

export function isEntry(v: unknown): v is ThreadEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as ThreadEntry;
  return (
    typeof e.ts === "string" &&
    typeof e.text === "string" &&
    (e.from === "manager" || e.from === "owner" || e.from === "pipeline")
  );
}

export function readThread(
  home: string,
  slug: string,
  pauseKey: PauseKey,
): ThreadEntry[] {
  let raw: string;
  try {
    raw = fs.readFileSync(threadPath(home, slug, pauseKey), "utf8");
  } catch {
    return [];
  }
  const out: ThreadEntry[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const v: unknown = JSON.parse(line);
      if (isEntry(v)) out.push(v);
    } catch {
      // skip a torn line
    }
  }
  return out;
}
