/**
 * Measure how full the live Claude Code session's context window is, from
 * its own transcript: the usage block on the newest top-level assistant turn
 * is the context the next request carries. Best-effort — every miss returns
 * null and nothing is ever written to stderr.
 */

import * as fs from "node:fs";
import * as path from "node:path";

/** At or above this many context tokens a fresh start is worth recommending. */
export const CLEAR_ADVICE_THRESHOLD_TOKENS = 300_000;

const SESSION_ID_RE = /^[A-Za-z0-9-]+$/;

/** First `<projectsRoot>/*\/<sessionId>.jsonl` that exists, else null. */
export function findSessionTranscript(
  sessionId: string,
  projectsRoot: string,
): string | null {
  if (!SESSION_ID_RE.test(sessionId)) return null;
  let dirs: string[];
  try {
    dirs = fs.readdirSync(projectsRoot);
  } catch {
    return null;
  }
  for (const d of dirs) {
    const file = path.join(projectsRoot, d, `${sessionId}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function readTail(file: string, tailBytes: number): string {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - tailBytes);
    const buf = Buffer.alloc(size - start);
    let got = 0;
    while (got < buf.length) {
      const n = fs.readSync(fd, buf, got, buf.length - got, start + got);
      if (n === 0) break;
      got += n;
    }
    let text = buf.subarray(0, got).toString("utf8");
    if (start > 0) {
      const nl = text.indexOf("\n");
      text = nl === -1 ? "" : text.slice(nl + 1);
    }
    return text;
  } finally {
    fs.closeSync(fd);
  }
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/**
 * Context tokens (input + cache read + cache creation) of the newest
 * top-level assistant entry carrying usage, from the last `tailBytes` of the
 * transcript. Null when none is found or on any IO error.
 */
export function readContextTokens(
  file: string,
  tailBytes = 512 * 1024,
): number | null {
  try {
    const lines = readTail(file, tailBytes).split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof entry !== "object" || entry === null) continue;
      const e = entry as {
        type?: unknown;
        isSidechain?: unknown;
        message?: { usage?: Record<string, unknown> };
      };
      if (e.type !== "assistant" || e.isSidechain === true) continue;
      const usage = e.message?.usage;
      if (typeof usage !== "object" || usage === null) continue;
      return (
        num(usage.input_tokens) +
        num(usage.cache_read_input_tokens) +
        num(usage.cache_creation_input_tokens)
      );
    }
    return null;
  } catch {
    return null;
  }
}

/** Context tokens of the session named by `CLAUDE_CODE_SESSION_ID`, or null. */
export function sessionContextTokens(
  env: NodeJS.ProcessEnv,
  projectsRoot: string,
): number | null {
  const id = env.CLAUDE_CODE_SESSION_ID;
  if (!id) return null;
  const file = findSessionTranscript(id, projectsRoot);
  return file === null ? null : readContextTokens(file);
}
