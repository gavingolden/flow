/**
 * What two plans' task lists share, with no model. A shared file makes two
 * judgments run in turn; a shared directory only chooses which tasks go into
 * a packet in whole.
 */

import * as path from "node:path";
import { joinLogicalLine } from "./plan-runtime-surface";

const FILES_LINE = /^[ \t]*- \*\*Files:\*\*/gm;
const FILES_PREFIX = /^- \*\*Files:\*\*\s*/;
const VERBS = new Set(["edit", "create", "delete", "rename"]);
const TASK_START = /^### Task \d+/m;

export type Overlap = { files: string[]; dirs: string[] };

function pathTokens(line: string): string[] {
  const body = line.replace(FILES_PREFIX, "").replace(/\([^)]*\)/g, " ");
  const out: string[] = [];
  for (const segment of body.split(/[,;]/)) {
    for (const raw of segment.split(/\s+/)) {
      const tok = raw
        .replace(/`/g, "")
        .replace(/[.,;:)\]]+$/, "")
        .replace(/\/+$/, "");
      if (tok === "" || VERBS.has(tok.toLowerCase())) continue;
      if (!/[/.]/.test(tok) || tok === "->") continue;
      out.push(tok);
    }
  }
  return out;
}

export function taskPaths(planText: string): string[] {
  const seen = new Set<string>();
  for (const m of planText.matchAll(FILES_LINE)) {
    for (const p of pathTokens(joinLogicalLine(planText, m.index ?? 0))) {
      seen.add(p);
    }
  }
  return [...seen];
}

function parentDir(p: string): string | null {
  const dir = path.posix.dirname(p);
  return dir === "." || dir === "/" ? null : dir;
}

function dirSet(paths: string[]): Set<string> {
  const dirs = new Set<string>();
  for (const p of paths) {
    const d = parentDir(p);
    if (d !== null) dirs.add(d);
  }
  return dirs;
}

export function overlap(a: string[], b: string[]): Overlap {
  const bFiles = new Set(b);
  const bDirs = dirSet(b);
  return {
    files: [...new Set(a.filter((p) => bFiles.has(p)))].sort(),
    dirs: [...dirSet(a)].filter((d) => bDirs.has(d)).sort(),
  };
}

export function overlaps(o: Overlap): boolean {
  return o.files.length > 0 || o.dirs.length > 0;
}

export function sharesFile(o: Overlap): boolean {
  return o.files.length > 0;
}

function taskBlocks(planText: string): string[] {
  const blocks: string[] = [];
  const re = new RegExp(TASK_START.source, "gm");
  for (const m of planText.matchAll(re)) {
    const start = m.index ?? 0;
    const rest = planText.slice(start + m[0].length);
    const next = rest.search(/^#{1,3} /m);
    const end = next === -1 ? planText.length : start + m[0].length + next;
    blocks.push(planText.slice(start, end));
  }
  return blocks;
}

export function tasksTouching(planText: string, o: Overlap): string {
  const files = new Set(o.files);
  const dirs = new Set(o.dirs);
  return taskBlocks(planText)
    .filter((block) =>
      taskPaths(block).some((p) => {
        const d = parentDir(p);
        return files.has(p) || (d !== null && dirs.has(d));
      }),
    )
    .join("");
}
