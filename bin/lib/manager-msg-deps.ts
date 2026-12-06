/**
 * The real inputs of the pipeline's receipt check: the repo's manager home is
 * found from the pipeline's own state, so the pipeline never names a home.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { readDecisionMeta, readMessage } from "./decision-store";
import { planPath } from "./exec-review-docs";
import { screenedDocsUnchanged } from "./exec-review-recheck";
import { defaultExecDeps } from "./exec-review-shared";
import { appendManagerLog, readManagerLog } from "./manager-log";
import { repoManagerHome, writeTextAtomic } from "./manager-home";
import type { CoverDeps, MsgDeps } from "./manager-msg-check";
import { readManagerRecord } from "./manager-record";
import { repoNameForPath } from "./manager-scope";
import { inScopeFor } from "./manager-send-deps";
import { readWaiter } from "./manager-waiter";
import type { ReadConfigFile } from "./modules-config";
import { readState, writeState } from "./state";
import { recordEvent } from "./telemetry";

export type MsgOptions = {
  /** Root of the per-repo homes; the real one is `~/.flow/manager`. */
  root?: string;
  stateDir?: string;
  readConfig?: ReadConfigFile;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  /** Test seam for the `manager.msg` event. */
  record?: (attrs: Record<string, unknown>) => void;
};

function homeOf(
  slug: string,
  o: MsgOptions,
): { repo: string; home: string } | null {
  const state = readState(slug, o.stateDir);
  if (state === null) return null;
  const repo = repoNameForPath(state.repo);
  try {
    return { repo, home: repoManagerHome(repo, o.root) };
  } catch {
    return null;
  }
}

export function msgDeps(slug: string, o: MsgOptions = {}): MsgDeps {
  const at = homeOf(slug, o);
  const home = at?.home ?? "";
  const exec = () => ({
    ...defaultExecDeps(),
    stateDir: o.stateDir,
    managerHome: at === null ? undefined : path.dirname(at.home),
    readConfig: o.readConfig,
  });
  return {
    repo: at?.repo ?? null,
    now: o.now ?? (() => new Date()),
    readState: (s) => readState(s, o.stateDir),
    writeState: (s) => writeState(s, o.stateDir),
    readLog: () => (at === null ? [] : readManagerLog({ repo: at.repo }, home)),
    readMeta: (id) => readDecisionMeta(home, id),
    readMessage: (id) => readMessage(home, id),
    docsUnchanged: (meta, state) => screenedDocsUnchanged(meta, state, exec()),
    readPlan: (state) => {
      if (!state.worktree) return null;
      try {
        return fs.readFileSync(planPath(state.worktree), "utf8");
      } catch {
        return null;
      }
    },
    writePlan: (state, text) =>
      writeTextAtomic(planPath(state.worktree as string), text),
    appendLog: (entry) => appendManagerLog(entry, { home }),
    record:
      o.record ??
      ((attrs) =>
        recordEvent("manager.msg", attrs, o.env ? { env: o.env } : {})),
  };
}

export function coverDeps(slug: string, o: MsgOptions = {}): CoverDeps {
  const at = homeOf(slug, o);
  return {
    now: o.now ?? (() => new Date()),
    readState: (s) => readState(s, o.stateDir),
    readRecord: () => (at === null ? null : readManagerRecord(at.home)),
    inScope: at === null ? () => false : inScopeFor(at.home, at.repo),
    waiterAliveAt: () =>
      at === null ? undefined : readWaiter(at.home)?.aliveAt,
  };
}
