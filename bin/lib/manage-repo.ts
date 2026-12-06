/**
 * Which repo `flow manage` means: the current repo, else `--repo <name>`, else
 * exactly one known repo name found in the words, else the list of known repos.
 * `resolveRepo` does no I/O; `knownRepos` reads the state dir and the manager
 * root only (plus one git probe for `cwd` when it is given).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  RESERVED_HOME_NAMES,
  managerHome,
  repoManagerHome,
} from "./manager-home";
import { names } from "./manager-owner-words";
import { readManagerRecord } from "./manager-record";
import { canonicalRepoName, repoNameForPath } from "./manager-scope";
import { resolveGitCommonDir } from "./repo-root";
import { listStates } from "./state";

export type KnownRepo = { name: string; path: string };

export type ResolvedRepo =
  | { ok: true; repo: KnownRepo }
  | {
      ok: false;
      reason: "none" | "unknown" | "ambiguous";
      known: KnownRepo[];
    };

/** The main checkout of the repo `cwd` is in (a linked worktree resolves to its repo's main checkout), or null outside a git repo. */
export function mainCheckoutOf(cwd: string): string | null {
  const common = resolveGitCommonDir(cwd);
  if (!common) return null;
  return path.basename(common) === ".git" ? path.dirname(common) : common;
}

/**
 * Repos of pipeline state files plus the per-repo home folders under the
 * manager root (reserved names skipped). A home folder with no known path
 * takes the path from its record, else it is skipped. `cwd` adds the repo it
 * is in.
 */
export function knownRepos(deps: {
  stateDir?: string;
  root?: string;
  cwd?: string;
}): KnownRepo[] {
  const byName = new Map<string, KnownRepo>();
  const add = (name: string, p: string) => {
    if (name && !byName.has(name)) byName.set(name, { name, path: p });
  };
  for (const s of listStates(deps.stateDir)) {
    if (s.repo) add(repoNameForPath(s.repo), s.repo);
  }
  if (deps.cwd) {
    const top = mainCheckoutOf(deps.cwd);
    const name = canonicalRepoName(deps.cwd);
    if (top && name) add(name, top);
  }
  const root = deps.root ?? managerHome();
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    // no manager root yet
  }
  for (const e of entries) {
    if (!e.isDirectory() || RESERVED_HOME_NAMES.includes(e.name)) continue;
    let home: string;
    try {
      home = repoManagerHome(e.name, root);
    } catch {
      continue;
    }
    const known = byName.get(e.name);
    const recorded = readManagerRecord(home)?.repoPath;
    if (!known && recorded) add(e.name, recorded);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const within = (cwd: string, repoPath: string): boolean =>
  cwd === repoPath || cwd.startsWith(repoPath.replace(/\/+$/, "") + path.sep);

/** `cwd` matches by path, so a caller in a linked worktree passes {@link mainCheckoutOf}`(cwd)`. */
export function resolveRepo(
  a: { cwd: string; flag?: string; words?: string },
  known: KnownRepo[],
): ResolvedRepo {
  const here = known
    .filter((k) => within(a.cwd, k.path))
    .sort((x, y) => y.path.length - x.path.length)[0];
  if (here) return { ok: true, repo: here };
  if (a.flag !== undefined) {
    const hit = known.find((k) => k.name === a.flag);
    return hit
      ? { ok: true, repo: hit }
      : { ok: false, reason: "unknown", known };
  }
  const named = a.words ? known.filter((k) => names(a.words!, k.name)) : [];
  if (named.length === 1) return { ok: true, repo: named[0] };
  return {
    ok: false,
    reason: named.length > 1 ? "ambiguous" : "none",
    known,
  };
}
