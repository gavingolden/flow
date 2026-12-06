/**
 * `flow manage`: the front door to one repo's orchestrator. One tmux window
 * named `manager-<repo>` runs a long-lived Claude session in the repo's main
 * checkout (`FLOW_MANAGER=1 FLOW_MANAGER_REPO=<repo>`) that is woken only by
 * `flow-manager-wait`; its state lives under `~/.flow/manager/<repo>/`. It
 * drives by default, `--watch` starts it (or switches a running one) to
 * watching only. A re-run changes the words or the mode and never opens a
 * second window. tmux only: the window, the launch-line seed and the
 * `@flow-kind` pane option all need it.
 *
 *   flow manage ["<what to cover>"] [--repo <name>] [--watch] [--scope <scope>]…
 *               [--model <alias>] [--effort <level>] [--heartbeat <dur>]
 *               [--stop-when-idle]
 *   flow manage [--repo <name>] --stop
 */

import * as fs from "node:fs";
import { resolveManagerModelEffort } from "./epic-manager-model";
import { argsContainHelp, printVerbHelp } from "./help";
import { resolveLauncherBackend } from "./launcher-config";
import {
  MANAGER_CHECKIN_TIMEOUT_MS,
  awaitManagerCheckIn,
  makeCheckInProgress,
  managerAddDirs,
  managerLaunchConsumed,
  reportTrustDialog,
} from "./manage-checkin";
import { parseManageArgs } from "./manage-args";
import { drivingLine, launchCommand, openIn } from "./manage-launch";
import { rerun } from "./manage-rerun";
import { knownRepos, mainCheckoutOf, resolveRepo } from "./manage-repo";
import { readManagerConfig } from "./manager-config";
import { managerFile, managerHome, repoManagerHome } from "./manager-home";
import { MEDIAN_RUN_COST_USD } from "./manager-limits";
import { defaultRearmDeps, rearmIfDead } from "./manager-rearm";
import {
  managerRecordPath,
  readManagerRecord,
  updateManagerRecord,
  writeManagerRecord,
  type ManagerMode,
  type ManagerRecord,
} from "./manager-record";
import { FINISHED_PHASE_SET, listStates, type PipelineState } from "./state";
import {
  formatScope,
  leavesRepo,
  originsFor,
  parseScope,
  readScope,
  scopeWidens,
  stateInScope,
  updateScope,
} from "./manager-scope";
import { ensureManagerSettings } from "./manager-settings";
import { wakePath } from "./manager-waiter";
import {
  pluginBinPath,
  pluginDirArgs,
  scanPluginRoots,
  withPluginPath,
} from "./plugin-root";
import { sleepSync } from "./sleep";
import {
  capturePaneBySlug,
  createWindowVerified,
  isPaneAlive,
  killWindow,
  setPaneKind,
  windowExists,
  type VerifiedLaunchResult,
} from "./tmux";
import { detectTrustDialog } from "./trust-dialog";

const LEGACY_WINDOW = "manager";
const SEED = "/flow-manage";
const LAUNCH_ATTEMPTS = 3;

/** The tmux window of one repo's orchestrator; distinct from the epic sequencer's `manage-<epic>`. */
export function orchestratorWindowName(repo: string): string {
  return `manager-${repo}`;
}

export type ManageOptions = {
  env?: NodeJS.ProcessEnv;
  root?: string;
  cwd?: string;
  isTTY?: boolean;
  stateDir?: string;
  now?: () => Date;
  tmuxOnPath?: () => boolean;
  windowExists?: (name: string) => boolean;
  killWindow?: (name: string) => boolean;
  /** Re-arm seam for an orchestrator whose waiter died (default: type the resume line into its window). */
  rearm?: (home: string, record: ManagerRecord) => unknown;
  setPaneKind?: (name: string, kind: "manager") => unknown;
  launch?: (command: string[], cwd: string) => VerifiedLaunchResult;
  retrySleepMs?: number;
  command?: string[];
  isAlive?: (name: string) => boolean;
  readPane?: (name: string) => string;
  sleep?: (ms: number) => void;
  checkInTimeoutMs?: number;
};

export function runManageCli(
  args: string[],
  options: ManageOptions = {},
): number {
  if (argsContainHelp(args)) return printVerbHelp("manage");
  const env = options.env ?? process.env;
  const root = options.root ?? managerHome();
  const now = (options.now ?? (() => new Date()))();
  const fail = (msg: string): number => {
    console.error(`flow manage: ${msg}`);
    return 2;
  };
  const p = parseManageArgs(args);
  if ("error" in p) return fail(p.error);

  const cwd = options.cwd ?? process.cwd();
  const known = knownRepos({ stateDir: options.stateDir, root, cwd });
  const resolved = resolveRepo(
    { cwd: mainCheckoutOf(cwd) ?? cwd, flag: p.repo, words: p.words },
    known,
  );
  if (!resolved.ok) {
    const names = resolved.known.map((k) => k.name).join(", ") || "none yet";
    const why =
      resolved.reason === "unknown"
        ? `no repo named '${p.repo}'`
        : resolved.reason === "ambiguous"
          ? "your words name more than one repo"
          : "run it inside a repo or say which one";
    return fail(`${why} — use --repo <name>. Known repos: ${names}`);
  }
  const repo = resolved.repo.name;
  const repoPath = mainCheckoutOf(resolved.repo.path) ?? resolved.repo.path;
  let home: string;
  try {
    home = repoManagerHome(repo, root);
  } catch (e) {
    return fail((e as Error).message);
  }
  const window = orchestratorWindowName(repo);
  const exists = options.windowExists ?? ((n) => windowExists(n));
  const kill = options.killWindow ?? ((n) => killWindow(n));
  const leftover = exists(LEGACY_WINDOW);

  if (p.stop) {
    if (leftover) {
      console.log(`closing the old global window '${LEGACY_WINDOW}'`);
      kill(LEGACY_WINDOW);
    }
    const name = readManagerRecord(home)?.window ?? window;
    fs.rmSync(managerRecordPath(home), { force: true });
    kill(name);
    console.log(`orchestrator for ${repo} stopped`);
    return 0;
  }

  const backend = resolveLauncherBackend({
    flag: "tmux",
    tmuxOnPath: options.tmuxOnPath,
  });
  if (backend.id !== "tmux") {
    return fail(
      "the orchestrator needs tmux — tmux is not installed or not on PATH",
    );
  }
  if (leftover) {
    console.log(
      `flow manage: an old global window '${LEGACY_WINDOW}' is still open — flow manage --stop closes it`,
    );
  }

  const mode: ManagerMode = p.watch ? "watch" : "drive";
  const states = listStates(options.stateDir);
  const outside = p.scopes
    .map((s) => parseScope(s)!)
    .find((s) => leavesRepo(s, states, repo));
  if (outside) {
    return fail(
      `${formatScope(outside)} is outside ${repo}; an orchestrator covers one repo only`,
    );
  }

  if (exists(window)) {
    const open = readManagerRecord(home);
    if (open) {
      (
        options.rearm ??
        ((h, r) =>
          rearmIfDead(h, r, {
            ...defaultRearmDeps(),
            now: () => now.getTime(),
            windowExists: exists,
          }))
      )(home, open);
    }
    return rerun({
      p,
      home,
      repo,
      repoPath,
      window,
      mode,
      now,
      states,
      options,
      env,
    });
  }

  const current = readScope(home)?.scopes ?? [];
  const scopes =
    p.scopes.length > 0
      ? p.scopes
      : current.length > 0
        ? current
        : [`repo:${repo}`];
  updateScope(
    (cur) => ({
      version: 1,
      scopes,
      updatedAt: now.toISOString(),
      source: "cli",
      origins: originsFor(cur, scopes, scopes, "flag"),
    }),
    home,
  );
  console.log(`scope: ${scopes.join(", ")}`);
  if (mode === "drive") console.log(drivingLine(openIn(scopes, states)));
  if (env.FLOW_NOTIFY !== "1") {
    console.log(
      "daily reminders are off — set FLOW_NOTIFY=1 in your shell to turn them on",
    );
  }

  const me = resolveManagerModelEffort({
    flagModel: p.model,
    flagEffort: p.effort,
  });
  const record: ManagerRecord = {
    version: 2,
    repo,
    repoPath,
    window,
    mode,
    ...(p.words ? { words: p.words } : {}),
    startedAt: now.toISOString(),
    model: me.model,
    effort: me.effort,
    heartbeatSec: p.heartbeatSec ?? readManagerConfig().heartbeatSec,
    stopWhenIdle: p.stopWhenIdle,
  };
  fs.mkdirSync(home, { recursive: true });
  // A new session must not replay the last one's baseline or unacked wake.
  fs.rmSync(managerFile("waiter-seen.json", home), { force: true });
  fs.rmSync(wakePath(home), { force: true });
  writeManagerRecord(record, home);

  const command =
    options.command ?? launchCommand(record, ensureManagerSettings(home), env);
  const launch =
    options.launch ??
    ((cmd: string[], dir: string) =>
      createWindowVerified(window, dir, cmd, SEED, {
        consumed: () => managerLaunchConsumed(home, record.startedAt),
        consumeAttempts: 1,
      }));
  let result: VerifiedLaunchResult = { status: "failed", stderr: "" };
  for (let attempt = 0; attempt < LAUNCH_ATTEMPTS; attempt++) {
    if (attempt > 0 && options.retrySleepMs !== 0) {
      sleepSync(options.retrySleepMs ?? 1000 * 2 ** (attempt - 1));
    }
    result = launch(command, repoPath);
    if (result.status !== "failed") break;
  }
  if (result.status === "failed") {
    fs.rmSync(managerRecordPath(home), { force: true });
    console.error(
      "flow manage: claude exited immediately after launch — the tmux window did not stay up.",
    );
    if (result.stderr) console.error(`  ${result.stderr}`);
    return 2;
  }
  (options.setPaneKind ?? ((n, k) => setPaneKind(n, k)))(window, "manager");
  const checkInMs = options.checkInTimeoutMs ?? MANAGER_CHECKIN_TIMEOUT_MS;
  const checkIn = awaitManagerCheckIn({
    consumed: () => managerLaunchConsumed(home, record.startedAt),
    isAlive: () => (options.isAlive ?? ((n) => isPaneAlive(n)))(window),
    readPane: () => (options.readPane ?? ((n) => capturePaneBySlug(n)))(window),
    sleep: options.sleep ?? sleepSync,
    timeoutMs: checkInMs,
    onProgress: makeCheckInProgress(),
  });
  if (process.stderr.isTTY === true) process.stderr.write("\r\x1b[2K");
  if (checkIn.status === "checked-in") {
    console.log(
      `orchestrator for ${repo} started (${mode}) — attach with: flow attach ${window}`,
    );
    return 0;
  }
  if (checkIn.status === "trust-prompt") {
    reportTrustDialog(checkIn.dialog, repoPath, window);
    return 2;
  }
  if (checkIn.status === "timeout") {
    console.error(
      `flow manage: the orchestrator window opened but has not checked in after ${Math.round(checkInMs / 1000)}s — it may still be starting`,
    );
    console.error("  1. run flow manage again to check");
    console.error(
      `  2. if /flow-manage sits in the input box: flow attach ${window}, then press Enter`,
    );
    console.error("  3. to give up: flow manage --stop");
    return 2;
  }
  fs.rmSync(managerRecordPath(home), { force: true });
  kill(window);
  return fail(
    "claude exited before the orchestrator checked in — nothing is lost, your scope is saved; run flow manage again to retry",
  );
}
