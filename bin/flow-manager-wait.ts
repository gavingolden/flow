#!/usr/bin/env bun
/**
 * A manager window's background waiter, one per repo. The window's skill
 * starts it with `run_in_background`; it polls the pipeline state files and
 * the repo home with ZERO model calls, settles briefly to batch co-occurring
 * events, then prints one JSON line and exits, which wakes the window's
 * session. Unbounded by default: a background Bash command has no time limit
 * locally, so there is no 9-minute re-arm turn.
 *
 *   flow-manager-wait [--ensure] [--interval <s=5>] [--settle <s=10>]
 *                     [--heartbeat <s>] [--stop-when-idle] [--max-sec <s=0>]
 *
 * The repo home comes from `FLOW_MANAGER_REPO` (exit 2 when unset).
 * `flow manage --stop-when-idle` is recorded in `manager.json`; the waiter
 * honours it without the flag, so the skill never has to pass it.
 *
 * Wake events: a finished decision (`message.md` or `escalation.md` in its
 * folder), a pipeline reply, a pipeline transition, a mode change, a limit
 * alert. Every QUEUE_PASS_SEC it also runs the queue pass (no model call,
 * no wake). An event that needs nothing from the window is logged only.
 *
 * `--ensure` is a foreground probe the skill runs at every turn end: it prints
 * `already-running` when a live waiter exists and `start-needed` otherwise,
 * and never becomes the long waiter itself. Events are written to `wake.json`
 * the moment they are found and stay there until `flow-manager-ctl ack`, so a
 * crash or `/clear` mid-wake loses nothing; a re-armed waiter re-emits them.
 * Exit 0 always, 2 on bad arguments. It exits with outcome `manager-gone` when
 * the manager record, its tmux window or its owning `claude` is gone.
 */

import * as fs from "node:fs";
import { OWNER_NEEDED_PHASES } from "./lib/owner-needed-phases";
import { defaultExec, type ExecFn } from "./lib/epic-manage-observe";
import { defaultExecDeps } from "./lib/exec-review-shared";
import { reapStale } from "./lib/exec-review-finish";
import { readManagerConfig } from "./lib/manager-config";
import {
  fetchPrStates,
  mergedOutOfBand,
  type PrState,
} from "./lib/manager-heartbeat";
import { windowHome } from "./lib/manager-home";
import { WAIT_HELP, parseArgs } from "./lib/manager-wait-args";
import { claimManagerLogKey, logPath } from "./lib/manager-log";
import { notifyOwnerNeeded } from "./lib/manager-owner-notify";
import { defaultNotify } from "./lib/owner-needed-announce";
import {
  readManagerRecord,
  updateManagerRecord,
  type ManagerRecord,
} from "./lib/manager-record";
import { readScope, repoNameForPath, stateInScope } from "./lib/manager-scope";
import { alertBudgetReached } from "./lib/exec-review-gates";
import { budgetReached } from "./lib/manager-spend";
import { writeManagerStatus } from "./lib/manager-status";
import {
  collectFeed,
  readFeedCursor,
  writeFeedCursor,
} from "./lib/manager-wait-feed";
import {
  QUEUE_PASS_SEC,
  diffSnapshot,
  readSeen,
  writeSeen,
  type WakeEvent,
} from "./lib/manager-wait";
import {
  mergeEvents,
  readWaiter,
  readWake,
  waiterLive,
  writeWaiter,
  writeWake,
  wakePath,
} from "./lib/manager-waiter";
import { flowStateDir } from "./lib/paths";
import { listStates, type PipelineState } from "./lib/state";
import { recordEvent, type TelemetryEventName } from "./lib/telemetry";
import { pidStartEpoch } from "./lib/liveness";
import { tmuxAvailable, windowExists } from "./lib/tmux";
import { pidExists, readPpid } from "./lib/parent-watch";
import { ownerGone, owningClaude } from "./lib/wait-loop";
import type { OrphanProc } from "./lib/worktree-orphans";
import { listOrphanProcs } from "./lib/worktree-orphans-ps";

const REREAD = "wake-protocol.md";

export type WaitDeps = {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  home?: string;
  stateDir?: string;
  pid?: number;
  /** The waiter's current parent pid; 1 means it was reparented (default: read from the process table). */
  ppid?: () => number | null;
  kill?: (pid: number, signal: 0) => void;
  exec?: ExecFn;
  notify?: (args: string[]) => void;
  out?: (line: string) => void;
  record?: (event: TelemetryEventName, attrs: Record<string, unknown>) => void;
  /** Process table for finding the owning `claude` (undefined when unreadable). */
  procs?: () => OrphanProc[] | undefined;
  startEpochOf?: (pid: number) => number | null;
  alive?: (pid: number) => boolean;
  /** True only when the manager's tmux window is known to be gone. */
  windowGone?: (name: string) => boolean;
  /** The queue pass: reap landed or dead decisions, start the queued ones the rule now allows. */
  reap?: (home: string) => void;
};

// The manager is tmux-only by hard gate (`flow manage` refuses without
// tmux), so its window vanishing means it is gone. When tmux itself cannot be
// run, absence is unknowable and the waiter keeps waiting.
const defaultWindowGone = (name: string): boolean =>
  tmuxAvailable() && !windowExists(name);

const defaultReap = (home: string): void => {
  reapStale(home, defaultExecDeps());
};

const hhmm = (d: Date): string =>
  `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

function mtime(file: string): number {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

export async function run(
  argv: string[],
  deps: WaitDeps = {},
): Promise<number> {
  const args = parseArgs(argv);
  if ("error" in args) {
    if (args.error === "help") {
      console.log(WAIT_HELP);
      return 0;
    }
    console.error(`flow-manager-wait: ${args.error}`);
    console.error(WAIT_HELP);
    return 2;
  }
  const home = deps.home ?? windowHome();
  if (home === null) {
    console.error(
      "flow-manager-wait: FLOW_MANAGER_REPO is not set; run it from a manager window",
    );
    return 2;
  }
  const nowMs = deps.now ?? (() => Date.now());
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out = deps.out ?? ((l: string) => console.log(l));
  const notify = deps.notify ?? defaultNotify;
  const exec = deps.exec ?? defaultExec;
  const record = deps.record ?? ((e, a) => recordEvent(e, a));
  const reap = deps.reap ?? defaultReap;
  const wakeFile = wakePath(home);
  const emit = (outcome: string, events: WakeEvent[] = []): void =>
    out(JSON.stringify({ outcome, events, wakeFile, reread: REREAD }));

  if (args.ensure) {
    // The stop guard's rule: a waiter from before this manager launched does not count.
    const waiter = readWaiter(home);
    const launched = Date.parse(readManagerRecord(home)?.startedAt ?? "");
    const fresh =
      !Number.isFinite(launched) ||
      Date.parse(waiter?.startedAt ?? "") >= launched;
    const live = fresh && waiterLive(waiter, nowMs(), deps.kill);
    emit(live ? "already-running" : "start-needed");
    return 0;
  }

  const unacked = readWake(home)?.events ?? [];
  if (unacked.length > 0) {
    record("manager.wake", {
      events: unacked.length,
      kinds: [...new Set(unacked.map((e) => e.kind))],
      settleMs: 0,
    });
    emit("wake", unacked);
    return 0;
  }

  const startMs = nowMs();
  const startedAt = new Date(startMs).toISOString();
  const pid = deps.pid ?? process.pid;
  const heartbeatMs =
    (args.heartbeatSec ??
      readManagerRecord(home)?.heartbeatSec ??
      readManagerConfig().heartbeatSec) * 1000;
  const stopWhenIdle = readManagerRecord(home)?.stopWhenIdle === true;
  const priorBeat = Date.parse(readWaiter(home)?.heartbeatAt ?? "");
  let heartbeatAt =
    Number.isFinite(priorBeat) && priorBeat <= startMs ? priorBeat : startMs;
  const stamp = (alive: string): void =>
    writeWaiter(
      {
        version: 1,
        pid,
        startedAt,
        aliveAt: alive,
        heartbeatAt: new Date(heartbeatAt).toISOString(),
      },
      home,
    );
  stamp(startedAt);

  // The manager's `claude` can crash while its pane survives; `ppid === 1`
  // never fires then because the `zsh` wrapper stays the waiter's parent, so
  // watch the recorded `claude` itself. With no `claude` ancestor found, fall
  // back to the reparent-to-PID-1 signal.
  const owner = (() => {
    const table = (deps.procs ?? listOrphanProcs)();
    return table
      ? owningClaude(pid, table, deps.startEpochOf ?? pidStartEpoch)
      : null;
  })();
  const alive = deps.alive ?? pidExists;
  const startEpochOf = deps.startEpochOf ?? pidStartEpoch;
  // One failed `tmux list-windows` reads as "window gone", so only a window
  // missing on two consecutive ticks ends the waiter.
  let windowMisses = 0;
  const managerGone = (rec: ManagerRecord): boolean => {
    if ((deps.windowGone ?? defaultWindowGone)(rec.window)) {
      windowMisses += 1;
      if (windowMisses >= 2) return true;
    } else {
      windowMisses = 0;
    }
    return ownerGone(owner, {
      alive,
      startEpochOf,
      parentPid: deps.ppid ?? (() => readPpid(pid)),
    });
  };

  let signaled = false;
  const onSignal = (): void => {
    signaled = true;
  };
  process.once("SIGTERM", onSignal);
  process.once("SIGINT", onSignal);

  let pending: WakeEvent[] = [];
  let firstEventMs = 0;
  let budgetStamp = -1;
  let budgetLine: string | undefined;
  let lastSeenJson = "";
  let lastCursorJson = "";
  let cursor = readFeedCursor(home);
  let lastPassMs = startMs;

  try {
    for (;;) {
      if (signaled) return 0;
      const ms = nowMs();
      const now = new Date(ms);
      const mine = readWaiter(home);
      if (mine && mine.startedAt !== startedAt) {
        emit("superseded");
        return 0;
      }
      const rec = readManagerRecord(home);
      if (rec === null || managerGone(rec)) {
        emit("manager-gone");
        return 0;
      }
      stamp(now.toISOString());

      const states = listStates(deps.stateDir ?? flowStateDir());
      const scope = readScope(home);
      const inScope = (s: PipelineState): boolean =>
        repoNameForPath(s.repo) === rec.repo && stateInScope(s, scope);
      const scoped = states.filter(inScope);

      const diff = diffSnapshot(readSeen(home), states, now, {
        inScope,
        scope,
        stopWhenIdle: args.stopWhenIdle || stopWhenIdle,
        outstanding: (readWake(home)?.events ?? []).some(
          (e) => e.kind !== "idle",
        ),
      });
      const bySlug = new Map(states.map((s) => [s.slug, s]));
      const events: WakeEvent[] = [];
      for (const e of diff.events) {
        const s = e.slug ? bySlug.get(e.slug) : undefined;
        if (e.kind === "stale" && (!s || OWNER_NEEDED_PHASES.has(s.phase))) {
          continue;
        }
        if (e.kind === "transition" && e.to === "merged" && e.slug) {
          claimManagerLogKey(
            e.slug,
            {
              ts: now.toISOString(),
              kind: "merged-observed",
              repo: rec.repo,
              slug: e.slug,
              phase: "merged",
              key: `merged:${e.slug}`,
            },
            { home },
          );
          continue;
        }
        events.push(e);
      }

      const feed = collectFeed({
        home,
        repo: rec.repo,
        mode: rec.mode,
        slugs: scoped.map((s) => s.slug),
        cursor,
      });
      cursor = feed.cursor;
      events.push(...feed.events);

      if (ms - heartbeatAt >= heartbeatMs) {
        heartbeatAt = ms;
        stamp(now.toISOString());
        updateManagerRecord(home, (r) => ({
          ...r,
          lastSeenAt: now.toISOString(),
        }));
        const prStates: Map<string, PrState> = await fetchPrStates(
          scoped,
          exec,
        );
        const oob = mergedOutOfBand(scoped, prStates);
        for (const e of oob) {
          const entry = e.slug ? diff.next.pipelines[e.slug] : undefined;
          if (!entry || entry.oobFired === e.to) continue;
          entry.oobFired = e.to;
          events.push(e);
        }
        record("manager.heartbeat", {
          targets: scoped.length,
          mergedOutOfBand: oob.length,
        });
      }

      const seenJson = JSON.stringify(diff.next);
      if (seenJson !== lastSeenJson) {
        writeSeen(diff.next, home);
        lastSeenJson = seenJson;
      }
      notifyOwnerNeeded(events, states, notify, now, home);

      const logStamp = mtime(logPath(home));
      if (logStamp !== budgetStamp) {
        budgetStamp = logStamp;
        const b = budgetReached(now, { home });
        if (b.reached) {
          alertBudgetReached(home, rec.repo, {
            ...defaultExecDeps(),
            notify,
            now: () => now,
          });
          budgetLine = `Executive reviews are paused: today's $${b.capUsd.toFixed(2)} limit is reached ($${b.spentUsd.toFixed(2)} spent).`;
        } else budgetLine = undefined;
      }

      writeManagerStatus(
        states,
        now,
        {
          aliveAt: hhmm(now),
          ...(budgetLine ? { budgetLine } : {}),
        },
        home,
        deps.stateDir,
      );

      if (events.length > 0) {
        const merged = mergeEvents(readWake(home)?.events ?? [], events);
        writeWake(merged, now, home);
        if (pending.length === 0) firstEventMs = ms;
        pending = mergeEvents(pending, events);
      }
      const cursorJson = JSON.stringify(cursor);
      if (cursorJson !== lastCursorJson) {
        writeFeedCursor(home, cursor);
        lastCursorJson = cursorJson;
      }

      if (ms - lastPassMs >= QUEUE_PASS_SEC * 1000) {
        lastPassMs = ms;
        try {
          reap(home);
        } catch (err) {
          console.error(
            `flow-manager-wait: queue pass failed: ${(err as Error).message}`,
          );
        }
      }

      if (pending.length > 0 && ms - firstEventMs >= args.settleSec * 1000) {
        const all = readWake(home)?.events ?? pending;
        record("manager.wake", {
          events: all.length,
          kinds: [...new Set(all.map((e) => e.kind))],
          settleMs: ms - firstEventMs,
        });
        emit("wake", all);
        return 0;
      }
      if (args.maxSec > 0 && ms - startMs >= args.maxSec * 1000) {
        emit("timeout");
        return 0;
      }
      await sleep(args.intervalSec * 1000);
    }
  } finally {
    process.removeListener("SIGTERM", onSignal);
    process.removeListener("SIGINT", onSignal);
  }
}

if (import.meta.main) {
  run(process.argv.slice(2)).then((code) => process.exit(code));
}
