/**
 * The manager's scope-free home, `~/.flow/manager/`: grants, decision log,
 * scope, notes, proposals and status. It sits beside (not under) the state
 * dir, so `listStates` never sees it.
 *
 * Resolved at call time on purpose: a module-level constant would freeze the
 * real `$HOME` at import and escape the test sandbox's HOME.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export function managerHome(): string {
  return path.join(os.homedir(), ".flow", "manager");
}

export function managerFile(
  name: string,
  home: string = managerHome(),
): string {
  return path.join(home, name);
}

export function managerLockPath(
  name: string,
  home: string = managerHome(),
): string {
  return path.join(home, `${name}.lock`);
}

/** Write-to-temp then rename, so a reader never sees a half-written file. */
export function writeTextAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/** The file's text, or "" when it cannot be read (not written yet). */
export function readTextOrEmpty(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

export function writeJsonAtomic(file: string, value: unknown): void {
  writeTextAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

export const RESERVED_HOME_NAMES: readonly string[] = ["rulings", "checkpoint"];

const REPO_HOME_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The per-repo manager home, `<root>/<repo>`; refuses names that would collide with a single-home entry or escape the root. */
export function repoManagerHome(
  repo: string,
  root: string = managerHome(),
): string {
  if (RESERVED_HOME_NAMES.includes(repo)) {
    throw new Error(`repo name "${repo}" is reserved in the manager home`);
  }
  if (!REPO_HOME_NAME.test(repo)) {
    throw new Error(`repo name "${repo}" is not a valid manager home name`);
  }
  return path.join(root, repo);
}

/** The per-repo home of the manager window running this process; null when `FLOW_MANAGER_REPO` is unset or not a valid repo name. */
export function windowHome(
  env: NodeJS.ProcessEnv = process.env,
  root?: string,
): string | null {
  const repo = env.FLOW_MANAGER_REPO;
  if (!repo) return null;
  try {
    return repoManagerHome(repo, root);
  } catch {
    return null;
  }
}
