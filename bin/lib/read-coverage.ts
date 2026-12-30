/**
 * Which parts of a split review diff at least one reviewer read, from the
 * reviewers' own artifacts.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { DiffFiles, DiffPart } from "./diff-parts";

export type ReviewerOutput = {
  lens: string;
  parts_read?: unknown;
  diff_copy?: unknown;
};

export type ReadCoverage = {
  read: number;
  unread_parts: number[];
  unread_files: string[];
  shorter_copy: string[];
};

export function readCoverage(input: {
  parts: DiffPart[];
  outputs: ReviewerOutput[];
}): ReadCoverage {
  const { parts, outputs } = input;
  const seen = new Set<number>();
  const shorter: string[] = [];
  for (const output of outputs) {
    if (output.diff_copy === "shortened") {
      shorter.push(output.lens);
      continue;
    }
    if (
      output.diff_copy === "whole" ||
      (parts.length === 1 && output.diff_copy === undefined)
    ) {
      for (const p of parts) seen.add(p.part);
      continue;
    }
    if (Array.isArray(output.parts_read)) {
      for (const n of output.parts_read) {
        if (Number.isInteger(n)) seen.add(n as number);
      }
    }
  }
  const unread = parts.filter((p) => !seen.has(p.part));
  const readFiles = parts
    .filter((p) => seen.has(p.part))
    .flatMap((p) => p.files);
  return {
    read: readFiles.length,
    unread_parts: unread.map((p) => p.part),
    unread_files: unread.flatMap((p) => p.files),
    shorter_copy: shorter,
  };
}

/**
 * The scope's file count with what reviewers read added. Null when the scope
 * has no part index or no reviewer was due, so there is nothing to hold the
 * review to.
 */
export function countReadFiles(
  tmpDir: string,
  scope: unknown,
): DiffFiles | null {
  const s = scope as {
    diff_files?: DiffFiles;
    diff_parts?: DiffPart[];
    gates?: Record<string, { run?: boolean }>;
  } | null;
  if (!s?.diff_files || !Array.isArray(s.diff_parts)) return null;
  if (!Object.values(s.gates ?? {}).some((g) => g?.run === true)) return null;
  const coverage = readCoverage({
    parts: s.diff_parts,
    outputs: loadReviewerOutputs(tmpDir),
  });
  return {
    ...s.diff_files,
    read: coverage.read,
    unread: coverage.unread_files,
    shorter_copy: coverage.shorter_copy,
  };
}

/**
 * Skips gated placeholders, unparsable files, intent guesses, and files older
 * than the scope file (left from before a widen rewrote the parts).
 */
export function loadReviewerOutputs(tmpDir: string): ReviewerOutput[] {
  let names: string[];
  let scopeTime: number;
  try {
    scopeTime = fs.statSync(path.join(tmpDir, "review-scope.json")).mtimeMs;
    names = fs.readdirSync(tmpDir).sort();
  } catch {
    return [];
  }
  const outputs: ReviewerOutput[] = [];
  for (const name of names) {
    const match = /^agent-output-(.+)\.json$/.exec(name);
    if (!match || match[1].startsWith("intent")) continue;
    const file = path.join(tmpDir, name);
    try {
      if (fs.statSync(file).mtimeMs < scopeTime) continue;
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!parsed || typeof parsed !== "object" || "gated" in parsed) continue;
      outputs.push({
        lens: match[1],
        parts_read: parsed.parts_read,
        diff_copy: parsed.diff_copy,
      });
    } catch {
      continue;
    }
  }
  return outputs;
}
