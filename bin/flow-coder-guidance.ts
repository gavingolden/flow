#!/usr/bin/env bun
/**
 * Merges the UI, metrics and system-design rule paths each edit-set entry must
 * read into that entry's `skill_docs`, in place, so `/flow-coder` hands the
 * coding agent a complete edit-set without the caller composing the paths.
 *
 * Usage:
 *   flow-coder-guidance --worktree <path> --plan <path|none> --edit-set-file <path>
 *
 * Prints `{"added":N,"skips":[...]}` and exits 0. Exit 2 (file untouched) on a
 * bad argument, an unreadable plan, or an unreadable / non-array edit-set.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  computeGuidance,
  resolveViaModuleStatus,
  type Resolve,
} from "./lib/coder-guidance";

const USAGE =
  "usage: flow-coder-guidance --worktree <path> --plan <path|none> --edit-set-file <path>";

const FLAGS = ["--worktree", "--plan", "--edit-set-file"] as const;

function parseArgs(argv: string[]): Record<string, string> | string {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!(FLAGS as readonly string[]).includes(flag)) {
      return `unknown argument '${flag}'`;
    }
    const value = argv[i + 1];
    if (value === undefined) return `${flag} needs a value`;
    args[flag] = value;
    i++;
  }
  for (const f of FLAGS) if (!args[f]) return `${f} is required`;
  return args;
}

export function run(
  argv: string[],
  io: { stdout: (s: string) => void; stderr: (s: string) => void } = {
    stdout: (s) => console.log(s),
    stderr: (s) => console.error(s),
  },
  deps: { resolve?: Resolve } = {},
): number {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    io.stderr(`flow-coder-guidance: ${args}\n${USAGE}`);
    return 2;
  }
  try {
    const planText =
      args["--plan"] === "none"
        ? null
        : fs.readFileSync(args["--plan"], "utf8");
    const editSetFile = args["--edit-set-file"];
    const editSet: unknown = JSON.parse(fs.readFileSync(editSetFile, "utf8"));
    if (!Array.isArray(editSet))
      throw new Error("edit-set must be a JSON array");

    const files = editSet.flatMap((e) =>
      typeof e?.file === "string" ? [e.file as string] : [],
    );
    const metricsPath = path.join(args["--worktree"], ".flow", "metrics.md");
    const { guidance, skips } = computeGuidance({
      planText,
      files,
      resolve: deps.resolve ?? resolveViaModuleStatus,
      metricsDoc: fs.existsSync(metricsPath) ? metricsPath : null,
    });

    let added = 0;
    for (const e of editSet) {
      const planned =
        typeof e?.file === "string" ? guidance[e.file] : undefined;
      if (!planned || planned.length === 0) continue;
      const rawExisting: string[] = Array.isArray(e.skill_docs)
        ? e.skill_docs.filter((x: unknown) => typeof x === "string")
        : [];
      const existing = [...new Set(rawExisting)];
      const merged = [...new Set([...existing, ...planned])];
      added += merged.length - existing.length;
      if (
        merged.length !== existing.length ||
        existing.length !== rawExisting.length
      )
        e.skill_docs = merged;
    }
    fs.writeFileSync(editSetFile, `${JSON.stringify(editSet, null, 2)}\n`);
    io.stdout(JSON.stringify({ added, skips }));
    return 0;
  } catch (e) {
    io.stderr(`flow-coder-guidance: ${(e as Error).message}`);
    return 2;
  }
}

if (import.meta.main) {
  process.exit(run(process.argv.slice(2)));
}
