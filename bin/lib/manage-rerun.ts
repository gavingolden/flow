import { drivingLine, openIn } from "./manage-launch";
import {
  managerAddDirs,
  managerLaunchConsumed,
  reportTrustDialog,
} from "./manage-checkin";
import type { ManageArgs } from "./manage-args";
import {
  readManagerRecord,
  updateManagerRecord,
  type ManagerMode,
} from "./manager-record";
import {
  originsFor,
  readScope,
  scopeWidens,
  updateScope,
} from "./manager-scope";
import type { PipelineState } from "./state";
import { capturePaneBySlug } from "./tmux";
import { detectTrustDialog } from "./trust-dialog";
import type { ManageOptions } from "./manage";

export type RerunCtx = {
  p: ManageArgs;
  home: string;
  repo: string;
  repoPath: string;
  window: string;
  mode: ManagerMode;
  now: Date;
  states: PipelineState[];
  options: ManageOptions;
  env: NodeJS.ProcessEnv;
};

/** The window is already open: change the words, the mode or the scope; never launch a second one. */
export function rerun(c: RerunCtx): number {
  const { p, home, window, mode } = c;
  const fail = (msg: string): number => {
    console.error(`flow manage: ${msg}`);
    return 2;
  };
  const open = readManagerRecord(home);
  if (!open || !managerLaunchConsumed(home, open.startedAt)) {
    const dialog = detectTrustDialog(
      (c.options.readPane ?? ((n) => capturePaneBySlug(n)))(window),
      managerAddDirs(),
    );
    if (dialog) {
      reportTrustDialog(dialog, c.repoPath, window);
      return 2;
    }
    return fail(
      `the manager window is open but has not started yet — attach (flow attach ${window}) and answer what is on screen, or close it with flow manage --stop`,
    );
  }
  if (open.repoPath !== c.repoPath) {
    return fail(
      `the running manager covers ${open.repoPath}, not ${c.repoPath} — flow manage --stop first`,
    );
  }
  const agent =
    !(c.options.isTTY ?? process.stdin.isTTY === true) || !!c.env.CLAUDECODE;
  const have = readScope(home)?.scopes ?? [];
  const widens = p.scopes.length > 0 && scopeWidens(have, p.scopes, c.states);
  const toDrive = open.mode === "watch" && mode === "drive";
  if (agent && (toDrive || widens)) {
    return fail(
      "switching to drive or widening the scope has to come from you, in a plain terminal outside any Claude session. Nothing was changed.",
    );
  }
  const restart = (flag: string) =>
    `flow manage --stop, then flow manage${mode === "watch" ? " --watch" : ""} ${flag}`;
  if (p.model) {
    console.error(
      `flow manage: --model ${p.model} was not applied: a running manager keeps the model it started with (${open.model}). To switch now, type /model ${p.model} in its window (flow attach ${window}); to restart on it, run ${restart(`--model ${p.model}`)}; a restart raises every pause still waiting once more, answering ones already judged from their stored decision.`,
    );
  }
  if (p.effort) {
    console.error(
      `flow manage: --effort ${p.effort} was not applied: a running manager keeps the effort it started with (${open.effort}). To change it, run ${restart(`--effort ${p.effort}`)}; a restart raises every pause still waiting once more, answering ones already judged from their stored decision.`,
    );
  }
  const changes: string[] = [];
  if (p.scopes.length > 0) {
    updateScope(
      (cur) => ({
        version: 1,
        scopes: p.scopes,
        updatedAt: c.now.toISOString(),
        source: "cli",
        origins: originsFor(cur, p.scopes, p.scopes, "flag"),
      }),
      home,
    );
    changes.push(`scope ${p.scopes.join(", ")}`);
  }
  if (p.words) changes.push("words");
  if (open.mode !== mode) changes.push(`mode ${open.mode} to ${mode}`);
  if (p.heartbeatSec !== undefined) changes.push("heartbeat");
  updateManagerRecord(home, (r) => ({
    ...r,
    mode,
    ...(p.words ? { words: p.words } : {}),
    ...(p.heartbeatSec !== undefined ? { heartbeatSec: p.heartbeatSec } : {}),
    ...(p.stopWhenIdle ? { stopWhenIdle: true } : {}),
  }));
  if (toDrive) {
    console.log(
      drivingLine(openIn(p.scopes.length ? p.scopes : have, c.states)),
    );
  }
  console.log(
    changes.length > 0
      ? `manager updated: ${changes.join(", ")}`
      : `manager already running (${mode}) — attach with: flow attach ${window}`,
  );
  return 0;
}
