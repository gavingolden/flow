/**
 * Pure diff arithmetic for review coverage: whole-file parts, name-by-name
 * coverage, and a shortening that never loses a file.
 */

import { capDiff, splitIntoBlocks } from "../flow-pr-diff";

export const PART_MAX_LINES = 2000;
export const PART_MAX_BYTES = 60_000;
export const EMBED_MAX_BYTES = 700_000;
const FIT_LINE_LIMITS = [200, 150, 100, 60, 30, 10];

export type DiffPart = {
  part: number;
  start_line: number;
  end_line: number;
  files: string[];
};

export type DiffFiles = {
  expected: number;
  delivered: number;
  shortened: number;
  missing: string[];
  source: "github" | "local";
  read?: number;
  unread?: string[];
  shorter_copy?: string[];
  /** Counted over the files a re-review covers, not the whole pull request. */
  since_last_review?: boolean;
};

const ESCAPES: Record<string, number> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  "\\": 92,
};

/** Decodes git's C-quoted path form (`"caf\303\251"`); plain paths pass through. */
export function unquotePath(token: string): string {
  if (!token.startsWith('"') || !token.endsWith('"')) return token;
  const body = token.slice(1, -1);
  const chunks: Buffer[] = [];
  const pattern = /\\([0-7]{1,3}|.)|([^\\]+)/g;
  for (const [, escape, plain] of body.matchAll(pattern)) {
    if (plain !== undefined) chunks.push(Buffer.from(plain, "utf8"));
    else if (/^[0-7]/.test(escape)) {
      chunks.push(Buffer.from([Number.parseInt(escape, 8)]));
    } else chunks.push(Buffer.from([ESCAPES[escape] ?? escape.charCodeAt(0)]));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sidePath(raw: string): string | null {
  // git appends a tab after a `---`/`+++` name that contains spaces.
  const name = unquotePath(raw.replace(/\t$/, ""));
  return name === "/dev/null" ? null : name.replace(/^[ab]\//, "");
}

function headerPath(line: string): string {
  const rest = line.slice("diff --git ".length);
  const quoted = /("(?:[^"\\]|\\.)*")$/.exec(rest);
  if (quoted) return unquotePath(quoted[1]).replace(/^b\//, "");
  // `a/P b/P`: the two halves have equal length, which survives spaces in P.
  const half = (rest.length - 5) / 2;
  const same = rest.slice(2, 2 + half);
  if (rest === `a/${same} b/${same}`) return same;
  return rest.slice(rest.lastIndexOf(" b/") + 3);
}

function blockNames(block: string[]): { path: string; renamedFrom?: string } {
  let renamedFrom: string | undefined;
  let renamedTo: string | undefined;
  let oldSide: string | null = null;
  let newSide: string | null = null;
  for (const line of block.slice(1)) {
    if (line.startsWith("@@") || line.startsWith("... [")) break;
    if (line.startsWith("rename from "))
      renamedFrom = unquotePath(line.slice(12));
    else if (line.startsWith("rename to "))
      renamedTo = unquotePath(line.slice(10));
    else if (line.startsWith("copy to "))
      renamedTo = unquotePath(line.slice(8));
    else if (line.startsWith("--- ")) oldSide = sidePath(line.slice(4));
    else if (line.startsWith("+++ ")) newSide = sidePath(line.slice(4));
  }
  return {
    path: renamedTo ?? newSide ?? oldSide ?? headerPath(block[0]),
    renamedFrom,
  };
}

export function diffFilePaths(diff: string): string[] {
  return splitIntoBlocks(diff).blocks.map((b) => blockNames(b).path);
}

export function splitDiffParts(diff: string): DiffPart[] {
  const { preamble, blocks } = splitIntoBlocks(diff);
  const units =
    blocks.length === 0
      ? [{ lines: preamble, files: [] as string[] }]
      : blocks.map((block, i) => ({
          lines: i === 0 ? [...preamble, ...block] : block,
          files: [blockNames(block).path],
        }));

  const parts: DiffPart[] = [];
  let bytes = 0;
  let line = 0;
  for (const unit of units) {
    if (unit.lines.length === 0) continue;
    const size = Buffer.byteLength(unit.lines.join("\n")) + 1;
    const current = parts[parts.length - 1];
    const fits =
      current !== undefined &&
      line + unit.lines.length - current.start_line < PART_MAX_LINES &&
      bytes + size <= PART_MAX_BYTES;
    line += unit.lines.length;
    if (fits) {
      current.end_line = line;
      current.files.push(...unit.files);
      bytes += size;
    } else {
      parts.push({
        part: parts.length + 1,
        start_line: line - unit.lines.length + 1,
        end_line: line,
        files: [...unit.files],
      });
      bytes = size;
    }
  }
  return parts;
}

export function countCoverage(input: {
  diff: string;
  expectedFiles: string[];
  shortened: number;
  source: DiffFiles["source"];
}): DiffFiles {
  // A local rename block stands for both names when GitHub listed the same
  // change as a removal plus an addition.
  const present = new Set<string>();
  for (const block of splitIntoBlocks(input.diff).blocks) {
    const { path, renamedFrom } = blockNames(block);
    present.add(path);
    if (renamedFrom) present.add(renamedFrom);
  }
  const expected = [...new Set(input.expectedFiles)];
  const missing = expected.filter((file) => !present.has(file));
  return {
    expected: expected.length,
    delivered: expected.length - missing.length,
    shortened: input.shortened,
    missing,
    source: input.source,
  };
}

function statOnly(block: string[]): string[] {
  let added = 0;
  let removed = 0;
  let inHunk = false;
  for (const line of block) {
    if (line.startsWith("@@")) inHunk = true;
    else if (!inHunk) continue;
    else if (line.startsWith("+")) added++;
    else if (line.startsWith("-")) removed++;
  }
  return [block[0], `[+${added}/-${removed} lines]`];
}

export function fitDiffToBytes(
  diff: string,
  maxBytes: number,
  prNumber = 0,
): string {
  const fits = (text: string): boolean => Buffer.byteLength(text) <= maxBytes;
  if (fits(diff)) return diff;
  for (const limit of FIT_LINE_LIMITS) {
    const capped = capDiff(diff, limit, 0, prNumber);
    if (fits(capped)) return capped;
  }
  return splitIntoBlocks(diff).blocks.flatMap(statOnly).join("\n") + "\n";
}

export function changedFilesNoun(d: DiffFiles): string {
  return d.since_last_review
    ? "files changed since the last review"
    : "changed files";
}

export function coverageText(d: DiffFiles): string {
  const noun = changedFilesNoun(d);
  const base =
    d.read === undefined
      ? `${d.delivered} of ${d.expected} ${noun} in the diff`
      : `${d.read} of ${d.expected} ${noun} read by at least one reviewer`;
  const shortened = d.shortened > 0 ? ` (${d.shortened} shortened)` : "";
  const shorter = d.shorter_copy?.length
    ? `; a shorter copy went to ${d.shorter_copy.join(", ")}`
    : "";
  return `${base}${shortened}${shorter}`;
}
