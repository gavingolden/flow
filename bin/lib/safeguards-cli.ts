/**
 * File-touching halves of the `flow-safeguards` subcommands, kept out of the
 * dispatcher so `bin/flow-safeguards.ts` stays a thin switch.
 */
import * as fs from "node:fs";
import * as path from "node:path";

import { parseAgentFailure } from "./agent-failure";
import {
  decideLost,
  recoveredRecord,
  type AgentRun,
  type LostDecision,
} from "./agent-lost";
import { collapsePadding } from "./guidance-padding";
import { parseRetryLog, type RetryRecord } from "./safeguards-stop";

export type CompactEntry = {
  path: string;
  copy: string;
  bytesBefore: number;
  bytesAfter: number;
  compacted: boolean;
  // The collapse differs from what a reader of the earlier copy (or, with no
  // earlier copy, of the original) already saw.
  changedFromRead: boolean;
};

export class WriteTargetError extends Error {}

function realpathOfExisting(p: string): string {
  let cur = path.resolve(p);
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...tail.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(p);
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

/** Refuse a write target outside the current working directory tree. */
export function assertInside(p: string, root = process.cwd()): void {
  const rel = path.relative(realpathOfExisting(root), realpathOfExisting(p));
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new WriteTargetError(
      `refusing to write outside the working directory (${root}): ${p}`,
    );
  }
}

export function copyName(file: string, cwd = process.cwd()): string {
  const abs = path.resolve(file);
  const rel = path.relative(cwd, abs);
  const inside = rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  return (inside ? rel : path.basename(abs)).split(path.sep).join("__");
}

export function compactFiles(
  paths: string[],
  opts: {
    outDir?: string;
    inPlace?: boolean;
    force?: boolean;
    noMarker?: boolean;
  },
): {
  files: CompactEntry[];
  anyCompacted: boolean;
  anyChangedFromRead: boolean;
  copies: Record<string, string>;
} {
  if (opts.inPlace) paths.forEach((p) => assertInside(p));
  if (opts.outDir) assertInside(opts.outDir);
  const files = paths.map((p): CompactEntry => {
    let text: string;
    try {
      text = fs.readFileSync(p, "utf8");
    } catch {
      return {
        path: p,
        copy: p,
        bytesBefore: 0,
        bytesAfter: 0,
        compacted: false,
        changedFromRead: false,
      };
    }
    const before = Buffer.byteLength(text);
    const res = collapsePadding(text, {
      force: opts.force,
      preserveForPrettier: opts.inPlace === true && opts.noMarker !== true,
    });
    if (!res.changed) {
      return {
        path: p,
        copy: p,
        bytesBefore: before,
        bytesAfter: before,
        compacted: false,
        changedFromRead: false,
      };
    }
    let copy = p;
    let read = text;
    if (opts.inPlace) {
      fs.writeFileSync(p, res.text);
    } else if (opts.outDir) {
      fs.mkdirSync(opts.outDir, { recursive: true });
      copy = path.resolve(opts.outDir, copyName(p));
      read = readTextOrNull(copy) ?? text;
      fs.writeFileSync(copy, res.text);
    }
    return {
      path: p,
      copy,
      bytesBefore: before,
      bytesAfter: Buffer.byteLength(res.text),
      compacted: true,
      changedFromRead: read !== res.text,
    };
  });
  return {
    files,
    anyCompacted: files.some((f) => f.compacted),
    anyChangedFromRead: files.some((f) => f.changedFromRead),
    copies: Object.fromEntries(
      files.filter((f) => f.compacted).map((f) => [f.path, f.copy]),
    ),
  };
}

function readTextOrNull(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

export function appendRecord(log: string, record: RetryRecord): void {
  assertInside(log);
  fs.mkdirSync(path.dirname(path.resolve(log)), { recursive: true });
  fs.appendFileSync(log, JSON.stringify(record) + "\n");
}

type RunFlags = Pick<
  AgentRun,
  "site" | "shape" | "droppedGuidance" | "paddedFiles"
> & { log: string };

// The run's boundary comes from the files beside the log.
function readRun({ log, ...flags }: RunFlags): AgentRun {
  const beside = (name: string) => path.join(path.dirname(log), name);
  const scope = readJsonOrNull(beside("review-scope.json")) as {
    started_at?: unknown;
  } | null;
  const startedAt = scope?.started_at;
  return {
    ...flags,
    records: parseRetryLog(readTextOrNull(log) ?? ""),
    startedAt:
      typeof startedAt === "string" && !Number.isNaN(Date.parse(startedAt))
        ? startedAt
        : null,
    coderRetryPending: fs.existsSync(beside("coder-edit-set.retry.json")),
    now: new Date().toISOString(),
  };
}

export function runAgentLost(
  opts: RunFlags & {
    textFile: string;
    noRetry: boolean;
    retryNotRun: boolean;
    headSha?: string;
  },
): LostDecision["output"] {
  const { textFile, noRetry, retryNotRun, headSha, ...flags } = opts;
  const text = readTextOrNull(textFile);
  if (text === null) {
    process.stderr.write(
      `--text-file ${textFile} cannot be read; the cause is recorded as unknown\n`,
    );
  }
  const { record, skip, output } = decideLost({
    ...readRun(flags),
    failure: parseAgentFailure(text ?? ""),
    noRetry,
    retryNotRun,
    headSha,
  });
  appendRecord(flags.log, record);
  if (skip) {
    const file = path.join(
      path.dirname(flags.log),
      `lens-skip-${skip.lens}.json`,
    );
    assertInside(file);
    fs.writeFileSync(file, JSON.stringify(skip, null, 2) + "\n");
  }
  return output;
}

export function runAgentRecovered(opts: RunFlags): { ok: boolean } {
  const record = recoveredRecord(readRun(opts));
  if (record === null) return { ok: false };
  appendRecord(opts.log, record);
  return { ok: true };
}

export function readJsonOrNull(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
