/**
 * What a manager waiter learns from its repo home without scanning
 * history: new lines of the decision log (a finished decision, a limit alert),
 * new pipeline replies in the thread files, and a change of the record's mode.
 * A cursor file keeps byte offsets, so the cost follows what is new and a
 * restarted waiter still sees what finished while none was running.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { DECISION_FILES, decisionDir } from "./decision-store";
import { managerFile, writeJsonAtomic } from "./manager-home";
import { logPath, parseLogLines, type ManagerLogEntry } from "./manager-log";
import type { ManagerMode } from "./manager-record";
import { isEntry } from "./manager-thread";
import type { WakeEvent } from "./manager-wait";

export type FeedCursor = {
  version: 1;
  log: number;
  threads: Record<string, number>;
  mode: ManagerMode;
};

const cursorPath = (home: string): string =>
  managerFile("waiter-cursor.json", home);

export function readFeedCursor(home: string): FeedCursor | null {
  try {
    const v = JSON.parse(
      fs.readFileSync(cursorPath(home), "utf8"),
    ) as FeedCursor;
    return v?.version === 1 &&
      typeof v.log === "number" &&
      typeof v.threads === "object" &&
      v.threads !== null &&
      (v.mode === "drive" || v.mode === "watch")
      ? v
      : null;
  } catch {
    return null;
  }
}

export function writeFeedCursor(home: string, cursor: FeedCursor): void {
  writeJsonAtomic(cursorPath(home), cursor);
}

const sizeOf = (file: string): number => {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
};

/** The complete lines written after `offset`, and the offset past them; a shrunken file reads as nothing new. */
function readNew(
  file: string,
  offset: number,
): { text: string; end: number } | null {
  const size = sizeOf(file);
  if (size < offset) return { text: "", end: size };
  if (size === offset) return null;
  const buf = Buffer.alloc(size - offset);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buf, 0, buf.length, offset);
  } finally {
    fs.closeSync(fd);
  }
  const cut = buf.lastIndexOf(0x0a) + 1;
  return { text: buf.subarray(0, cut).toString("utf8"), end: offset + cut };
}

function outcomeOf(
  home: string,
  id: string,
): "message" | "escalation" | "owner-line" | undefined {
  try {
    const dir = decisionDir(home, id);
    if (fs.existsSync(path.join(dir, DECISION_FILES.message))) return "message";
    if (fs.existsSync(path.join(dir, DECISION_FILES.escalation))) {
      return "escalation";
    }
    if (fs.existsSync(path.join(dir, DECISION_FILES.ownerLine))) {
      return "owner-line";
    }
  } catch {
    // an id that is not a folder name has no outcome
  }
  return undefined;
}

function logEvents(
  home: string,
  repo: string,
  entries: ManagerLogEntry[],
): WakeEvent[] {
  const events: WakeEvent[] = [];
  for (const e of entries) {
    if (e.kind === "limit-alert") {
      events.push({
        kind: "limit-reached",
        repo,
        to: e.key ?? "",
        ...(e.reason ? { text: e.reason } : {}),
      });
    } else if (e.kind === "decision" && e.decision) {
      const outcome = outcomeOf(home, e.decision.decisionId);
      if (outcome === undefined) continue;
      events.push({
        kind: "decision-ready",
        ...(e.slug ? { slug: e.slug } : {}),
        repo,
        decisionId: e.decision.decisionId,
        outcome,
      });
    }
  }
  return events;
}

function threadFiles(home: string, slugs: string[]): Map<string, string> {
  const files = new Map<string, string>();
  for (const slug of slugs) {
    let names: string[];
    try {
      names = fs.readdirSync(path.join(home, "threads", slug));
    } catch {
      continue;
    }
    for (const n of names) {
      if (n.endsWith(".jsonl")) {
        files.set(`${slug}/${n}`, path.join(home, "threads", slug, n));
      }
    }
  }
  return files;
}

function replies(repo: string, key: string, text: string): WakeEvent[] {
  const [slug, name] = key.split("/");
  const events: WakeEvent[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isEntry(v) || v.from !== "pipeline") continue;
    events.push({
      kind: "reply",
      slug,
      repo,
      to: name.replace(/\.jsonl$/, ""),
      ...(v.decisionId ? { decisionId: v.decisionId } : {}),
    });
  }
  return events;
}

/** The events new since `cursor`; with no cursor yet, a baseline of what exists now and no events. */
export function collectFeed(a: {
  home: string;
  repo: string;
  mode: ManagerMode;
  slugs: string[];
  cursor: FeedCursor | null;
}): { events: WakeEvent[]; cursor: FeedCursor } {
  const files = threadFiles(a.home, a.slugs);
  const log = logPath(a.home);
  if (a.cursor === null) {
    const threads: Record<string, number> = {};
    for (const [key, file] of files) threads[key] = sizeOf(file);
    return {
      events: [],
      cursor: { version: 1, log: sizeOf(log), threads, mode: a.mode },
    };
  }
  const events: WakeEvent[] = [];
  const next: FeedCursor = {
    ...a.cursor,
    threads: { ...a.cursor.threads },
    mode: a.mode,
  };
  const fresh = readNew(log, a.cursor.log);
  if (fresh) {
    next.log = fresh.end;
    events.push(...logEvents(a.home, a.repo, parseLogLines(fresh.text)));
  }
  for (const [key, file] of files) {
    const got = readNew(file, a.cursor.threads[key] ?? 0);
    if (!got) continue;
    next.threads[key] = got.end;
    events.push(...replies(a.repo, key, got.text));
  }
  if (a.cursor.mode !== a.mode) {
    events.push({
      kind: "mode-changed",
      repo: a.repo,
      from: a.cursor.mode,
      to: a.mode,
    });
  }
  return { events, cursor: next };
}
