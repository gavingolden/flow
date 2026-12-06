/**
 * `flow ls` — join state files (~/.flow/state/<slug>.json) with tmux
 * windows from the flow session and print a status table.
 *
 * State source: a single global JSON file per pipeline. The supervisor
 * (PR 2) updates `phase` + `updatedAt` (and `pr` after step 5, `worktree`
 * after step 2) at every transition via `flow-state-update`. PR 1 wrote
 * the initial state with `phase: "starting"` from `flow feature create`.
 *
 * Annotation rule (phase-first, then liveness):
 *   - a TERMINAL phase (see `bin/lib/state.ts`) is checked FIRST, ahead of
 *     any liveness read: a dead/absent supervisor process is the EXPECTED
 *     end state there, not a crash. A FINISHED phase (merged, cancelled,
 *     epic-approved) renders "(done)"; an AWAITING_HUMAN phase (gated,
 *     needs-human) renders no annotation — the PHASE column already says
 *     what's outstanding. Carve-out: a row whose KIND is "epic-run" renders
 *     no "(done)" even at a FINISHED phase — its shared state.json's phase
 *     describes the *design* lifecycle, not run progress, so a live run
 *     window can sit at `epic-approved` (see `resolveStateKind` in `./state`).
 *   - otherwise, drift handling by liveness/window presence:
 *     - state file but no window → "(no window)" (likely a crashed session)
 *     - window but no state file → "(no state)" (manual creation)
 *     - both, and the recorded process is dead/stale → "(crashed)" (the
 *       file-signal liveness check — see `bin/lib/liveness.ts` — caught a
 *       window whose owning process died without the window itself closing)
 *     - both, and the process is alive (or no liveness signal is recorded)
 *       → no annotation
 */

import * as path from "node:path";

import { computeCost, EMPTY_COST, type CostBreakdown } from "./cost";
import { defaultProjectsRoot } from "./session-discovery";
import { friendlyName } from "./cost-pricing";
import { readLatestRunAttributions } from "./run-attribution-record";
import { argsContainHelp, printVerbHelp } from "./help";
import {
  listStates,
  TERMINAL_PHASE_SET,
  FINISHED_PHASE_SET,
  AWAITING_HUMAN_PHASE_SET,
  resolveStateKind,
  type PipelineState,
  type PipelineKind,
} from "./state";
import { livenessOf, type Liveness, type LivenessDeps } from "./liveness";
import {
  listManagers,
  managerHealth,
  type ManagerState,
} from "./epic-manage-state";
import { recoveryCommandFor } from "./recovery-command";
import { reapStartingOrphans, STARTING_ORPHAN_GRACE_MS } from "./reap-orphans";
import { relativeTime } from "./time";
import { flowTelemetryLogPath } from "./paths";
import { runWaitSummary } from "./owner-waits";
import { renderAttention, waitingLines, watcherLines } from "./ls-attention";
import { managerHome } from "./manager-home";
import { defaultRearmDeps, rearmIfDead } from "./manager-rearm";
import { listManagerRecords, type ManagerRecord } from "./manager-record";
import { readWaiter, waiterLive } from "./manager-waiter";
import { closeVerdict, type CloseVerdict } from "./close-verdict";
import { findWindowBySlug, listWindows, type TmuxWindow } from "./tmux";
import { resolveRepoRoot, makeSameRepository } from "./repo-root";
import { dim, dimStderr } from "./color";
import { linkLabel, resolveLinkMode, visibleLength } from "./link";
import {
  checkForUpdate,
  formatUpdateNotice,
  type UpdateCheckResult,
} from "./update-check";
import {
  checkInstallDrift,
  formatDriftNotice,
  type InstallDriftResult,
} from "./install-drift";

export type LsOptions = {
  cost?: boolean;
  detail?: boolean;
  /** Include every repository's pipelines, dropping the default repo scope. */
  allRepos?: boolean;
  /** Override for tests; defaults to process.cwd(). */
  cwd?: string;
  /** Override for tests; defaults to ~/.claude/projects/. */
  projectsRoot?: string;
  /** Test seam: run-attribution.jsonl path for the pruned-session fallback. */
  attributionLogPath?: string;
  /** Injectable for tests; defaults to the real read-only update check. */
  checkUpdate?: () => UpdateCheckResult;
  /** Required (no default): the real read-only install-drift check. */
  checkDrift: () => InstallDriftResult;
  /** Process-liveness seam for sequencer rows (test only). */
  liveness?: LivenessDeps;
  /** Manager root holding one `<repo>/manager.json` per orchestrator (test only). Defaults to the real one. */
  managerHome?: string;
  /** Re-arm seam for an orchestrator whose waiter died (test only). Defaults to typing into its window. */
  rearm?: (home: string, record: ManagerRecord) => unknown;
  /** Whether desktop notices are on in this shell (test only). Defaults to `FLOW_NOTIFY=1`. */
  notifyOn?: boolean;
};

const WAITS_USAGE =
  "usage: flow ls [--cost [--detail]] [--all-repos] [--all|-a] [--waits [--since <YYYY-MM-DD>]]";

const isCalendarDate = (v: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(new Date(`${v}T00:00:00Z`).getTime()) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export type Row = {
  name: string;
  repo: string;
  /**
   * Which supervisor kind this row is: `feature` / `epic-design` /
   * `epic-run` / `manager`, sourced from `state.kind` (falling back to
   * `resolveStateKind`'s phase-derived default) — NEVER from the `@flow-kind`
   * tmux pane option. Empty ONLY for the unmanaged "(no state)" rows built
   * from a window with no state file, which have no PipelineState to read.
   * `epic-manage` is a `flow epic manage` sequencer row (built from its
   * `manager.json`, not a pipeline state).
   */
  kind: PipelineKind | "epic-manage" | "";
  /** Epic slug from state.epic, or "" when this pipeline isn't epic-launched. */
  epic: string;
  phase: string;
  pr: string;
  /** state.prUrl, when persisted (flow-open-pr writes it at PR-open time). Absent ⇒ the PR cell stays bare. */
  prUrl?: string;
  lastActivity: string;
  annotation: "" | "(no window)" | "(no state)" | "(crashed)" | "(done)";
  /** The `CLOSE?` cell: `yes` / `no: …` for feature rows, `—` for everything else. */
  close: string;
  /** True only when this row is a genuine crashed/orphaned session the user
   * should resume — derived once here in buildRows so the footer (below)
   * never has to re-infer eligibility from the display string. */
  needsResumeHint: boolean;
  waitForCopilot: boolean;
  cost?: CostBreakdown;
};

/**
 * CLI shim for `bin/flow`'s `ls` verb. Intercepts --help / -h before any
 * state/tmux read, then parses --cost / --detail / --all-repos /
 * --all|-a and dispatches to `runLs`. The previous inline `runLsVerb`
 * lived in `bin/flow`.
 */
export async function runLsCli(args: string[]): Promise<number> {
  if (argsContainHelp(args)) {
    printVerbHelp("ls");
    return 0;
  }
  const allowed = new Set([
    "--cost",
    "--detail",
    "--all-repos",
    "--all",
    "-a",
    "--waits",
  ]);
  let since: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--since") {
      since = args[++i];
      if (since === undefined || !isCalendarDate(since)) {
        console.error("flow ls: --since needs a date written YYYY-MM-DD");
        return 2;
      }
      continue;
    }
    if (!allowed.has(arg)) {
      console.error(`flow ls: unknown option '${arg}'`);
      console.error(WAITS_USAGE);
      return 2;
    }
  }
  const cost = args.includes("--cost");
  const detail = args.includes("--detail");
  const waits = args.includes("--waits");
  const allRepos =
    args.includes("--all-repos") ||
    args.includes("--all") ||
    args.includes("-a");
  if (detail && !cost) {
    console.error("flow ls: --detail requires --cost");
    return 2;
  }
  if (since !== undefined && !waits) {
    console.error("flow ls: --since requires --waits");
    return 2;
  }
  if (waits && (cost || detail)) {
    console.error(
      "flow ls: --waits cannot be combined with --cost or --detail",
    );
    return 2;
  }
  if (waits) {
    const sameRepo = allRepos ? undefined : makeSameRepository(process.cwd());
    console.log(runWaitSummary(flowTelemetryLogPath(), { since, sameRepo }));
    return 0;
  }
  return await runLs({ cost, detail, allRepos, checkDrift: checkInstallDrift });
}

export async function runLs(opts: LsOptions): Promise<number> {
  const now = Date.now();
  const windows = listWindows();
  // Lazy orphan sweep BEFORE buildRows: reap never-started orphans (phase
  // `starting`, no live window, stale) so they are neither shown nor counted.
  // Conservative — past-`starting` (no window) crashes keep their resume hint.
  const allStates = listStates();
  const reaped = new Set(
    reapStartingOrphans(allStates, windows, now, STARTING_ORPHAN_GRACE_MS),
  );
  const survivors = allStates.filter((s) => !reaped.has(s.slug));

  // THEN, and only then, apply the repo scope — the reap above always sees
  // every repo's states so a foreign repo's never-started orphan is still
  // cleaned up under a bare `flow ls`.
  const allRepos = opts.allRepos === true;
  const cwd = opts.cwd ?? process.cwd();
  let states = survivors;
  let hidden: PipelineState[] = [];
  let managers = listManagers();
  let hiddenManagers: ManagerState[] = [];
  if (!allRepos) {
    const currentRepo = resolveRepoRoot(cwd);
    if (currentRepo === null) {
      // Fail OPEN (deliberately not the epic-side fail-closed behavior):
      // outside a git repo there's no scope to apply, so show everything —
      // the note goes to stderr so stdout stays a clean table.
      console.error(
        dimStderr(
          "flow ls: not in a git repo — showing every pipeline (scope with 'flow ls' inside a repo)",
        ),
      );
    } else {
      const sameRepo = makeSameRepository(cwd);
      states = survivors.filter((s) => sameRepo(s.repo));
      hidden = survivors.filter((s) => !sameRepo(s.repo));
      hiddenManagers = managers.filter((m) => !sameRepo(m.repo));
      managers = managers.filter((m) => sameRepo(m.repo));
    }
  }

  // Hide windows claimed by hidden (foreign-repo) states before handing
  // `windows` to buildRows — otherwise its unclaimed-window loop (which
  // only knows about the repo-filtered `states`, not `hidden`) re-emits
  // every hidden pipeline's window as a synthetic `<slug> (no state)` row,
  // contradicting the "N pipelines in other repos hidden" footer below.
  const hiddenWindowIds = new Set(
    [...hidden.map((s) => s.slug), ...hiddenManagers.map((m) => m.window)]
      .map((slug) => findWindowBySlug(windows, slug)?.id)
      .filter((id): id is string => id !== undefined),
  );
  const visibleWindows =
    hiddenWindowIds.size === 0
      ? windows
      : windows.filter((w) => !hiddenWindowIds.has(w.id));

  const orchestrators = listManagerRecords(opts.managerHome ?? managerHome());
  const rearm =
    opts.rearm ??
    ((home: string, record: ManagerRecord) =>
      rearmIfDead(home, record, defaultRearmDeps()));
  for (const { home, record } of orchestrators) rearm(home, record);

  const rows = await buildRows(states, visibleWindows, now, opts, managers);
  const attention = (): string[] => {
    const resume = new Set(
      rows.filter((r) => r.needsResumeHint).map((r) => r.name),
    );
    return renderAttention(
      waitingLines(states, now, (slug) => resume.has(slug)),
      watcherLines(
        {
          orchestrators: orchestrators.map(({ home, record }) => ({
            record,
            waiter: readWaiter(home),
          })),
          sequencers: managers,
        },
        now,
        opts.liveness
          ? { health: (m, t) => managerHealth(m, t, opts.liveness) }
          : {},
      ),
      opts.notifyOn ?? process.env.FLOW_NOTIFY === "1",
    );
  };

  if (rows.length === 0) {
    if (hidden.length === 0) {
      console.log(dim("flow ls: no active pipelines"));
    } else {
      const needsResumeCount = hidden.filter((s) =>
        needsResume(s, findWindowBySlug(windows, s.slug)),
      ).length;
      const resumeVerb = needsResumeCount === 1 ? "needs" : "need";
      const resumeSuffix =
        needsResumeCount > 0
          ? ` (${needsResumeCount} ${resumeVerb} resume)`
          : "";
      console.log(
        dim(
          `flow ls: no pipelines in this repo (${hidden.length} in other repos${resumeSuffix} — show them with 'flow ls --all-repos')`,
        ),
      );
    }
    for (const line of attention()) console.log(line);
    emitUpdateNotice(opts);
    return 0;
  }

  printTable(rows, opts);
  printOrphanRecovery(rows);
  printCloseFooter(rows);
  printHiddenRepos(hidden, windows);
  for (const line of attention()) console.log(line);
  if (opts.cost && opts.detail) printDetail(rows);
  warnUnknownModels(rows);
  emitUpdateNotice(opts);
  return 0;
}

/**
 * Prints a post-table recovery footnote for orphaned pipelines — rows whose
 * `needsResumeHint` is true (state file with no tmux window, typically a
 * crashed `flow feature create` whose window never stayed up, OR a window
 * that survived but the recorded process is dead/stale). Each gets its
 * one-command restart line (the kind's own command via
 * `recoveryCommandFor` — never `flow feature resume` for an epic row). Kept BELOW the table (not inlined into the NAME
 * cell) because printTable derives column widths from cell lengths, so a
 * long `flow feature resume <slug>` string in the cell would widen the
 * whole table for every row. No-op when no orphan rows exist, so healthy
 * output is unchanged.
 *
 * Eligibility is read from `needsResumeHint`, a logical property set once
 * in `buildRows`, deliberately NOT inferred here from the `(crashed)` /
 * `(no window)` display strings. Decoupling the two is what makes the
 * phase-first branch (the fix for the mislabeling bug this PR addresses)
 * safe to add: footer eligibility stays a logical property computed
 * alongside the display string rather than re-derived from it, so a future
 * change to either one can't silently desync the other.
 */
export function printOrphanRecovery(rows: Row[]): void {
  const orphans = rows.filter((r) => r.needsResumeHint);
  if (orphans.length === 0) return;
  console.log("");
  console.log(
    dim("pipelines needing resume (no window, or crashed) — resume with:"),
  );
  for (const row of orphans) {
    const kind =
      row.kind === "" || row.kind === "epic-manage" ? "feature" : row.kind;
    console.log(dim(`  ${recoveryCommandFor(row.name, kind)}`));
  }
}

/**
 * Names how many pipelines from other repos were hidden by the default repo
 * scope, with a `(N needs resume)` parenthetical when any of them would show
 * up in `printOrphanRecovery`'s footer under `--all-repos`. Calls the SAME
 * `needsResume` predicate `buildRows` uses for `needsResumeHint` — never a
 * parallel re-derivation — so this footer and an `--all-repos` run's table
 * can never disagree on which rows need resuming. No-op when nothing was
 * hidden.
 */
function printHiddenRepos(
  hidden: PipelineState[],
  windows: TmuxWindow[],
): void {
  if (hidden.length === 0) return;
  const needsResumeCount = hidden.filter((s) =>
    needsResume(s, findWindowBySlug(windows, s.slug)),
  ).length;
  const resumeVerb = needsResumeCount === 1 ? "needs" : "need";
  const resumeSuffix =
    needsResumeCount > 0 ? ` (${needsResumeCount} ${resumeVerb} resume)` : "";
  const plural = hidden.length === 1 ? "" : "s";
  console.log("");
  console.log(
    dim(
      `${hidden.length} pipeline${plural} in other repos hidden${resumeSuffix} — show them with 'flow ls --all-repos'`,
    ),
  );
}

/**
 * Whether a state row is a genuine crashed/orphaned session eligible for
 * `flow feature resume` — the single source of truth for eligibility,
 * called from `buildRows` (per-row `needsResumeHint`) and `printHiddenRepos`
 * (the hidden-repos footer's resume count) so the two can never disagree.
 * Mirrors `buildRows`'s own phase-first-then-liveness branching (see its
 * comment) rather than re-deriving eligibility from the phase or the
 * `(crashed)` / `(no window)` display strings.
 *
 * `knownVerdict` is an optional pre-resolved liveness verdict: `buildRows`
 * already calls `livenessOf` while deriving the row's annotation, so passing
 * it through here avoids a second `ps` spawn for the same row. It is looked
 * up lazily (not as a parameter default) so a TERMINAL-phase row — which
 * short-circuits before ever needing a verdict — never triggers a `ps`
 * spawn either way; `printHiddenRepos`, which has no verdict on hand, omits
 * it and gets one resolved on demand.
 */
function needsResume(
  state: PipelineState,
  window: TmuxWindow | undefined,
  knownVerdict?: Liveness,
): boolean {
  if (TERMINAL_PHASE_SET.has(state.phase)) return false;
  const verdict = knownVerdict ?? livenessOf(state);
  if (verdict === "alive") return false;
  if (verdict === "dead" || verdict === "stale") return true;
  return !window;
}

/** Print the staleness + drift notices to STDERR so stdout stays a clean table. */
function emitUpdateNotice(opts: LsOptions): void {
  const notice = formatUpdateNotice((opts.checkUpdate ?? checkForUpdate)());
  if (notice) console.error(notice);
  const driftNotice = formatDriftNotice(opts.checkDrift());
  if (driftNotice) console.error(dimStderr(driftNotice));
}

export async function buildRows(
  states: PipelineState[],
  windows: TmuxWindow[],
  nowMs: number,
  opts: LsOptions,
  managers: ManagerState[] = [],
): Promise<Row[]> {
  const projectsRoot = opts.projectsRoot ?? defaultProjectsRoot();

  const rows: Row[] = [];

  // Each pipeline's collection is synchronous, so these run one after another;
  // the events log read is memoised across pipelines in run-attribution-events.
  const latest = opts.cost
    ? readLatestRunAttributions({
        logPath: opts.attributionLogPath,
        slugs: new Set(states.map((s) => s.slug)),
      })
    : null;
  const costs = opts.cost
    ? await Promise.all(
        states.map((s) =>
          computeCost(s, projectsRoot, latest?.get(s.slug) ?? null),
        ),
      )
    : null;

  // The state↔window join keys off the @flow-slug user option (with a
  // name fallback for pre-upgrade windows). Joining by display name
  // would silently drop after a `tmux ,` rename.
  const matchedWindowIds = new Set<string>();
  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    const window = findWindowBySlug(windows, state.slug);
    if (window) matchedWindowIds.add(window.id);
    // Phase-first, THEN liveness: a terminal phase means a dead supervisor
    // process is the EXPECTED end state, so the label is independent of
    // whether the state file even carries a pid — checking liveness first
    // would otherwise read a finished pipeline's absent process as a
    // "crash". Only a non-terminal phase falls through to the liveness
    // check below (the file-signal verdict outranks window existence there,
    // so a live PLAIN pipeline — no tmux window by design — is never
    // reaped-looking: `alive` ⇒ healthy "" (window or not); `dead`/`stale`
    // ⇒ "(crashed)"; only `unknown` — no pid signal, a legacy tmux-era
    // state — degrades to the window-existence check).
    //
    // needsResumeHint is derived by the shared `needsResume` function
    // (below), alongside annotation, so the two can never disagree — the
    // footer(s) merely call the same function rather than re-deriving
    // eligibility from the phase or the display string.
    const rowKind = resolveStateKind(state);
    const closeV = closeVerdict(state);
    let annotation: Row["annotation"];
    let verdict: Liveness | undefined;
    if (TERMINAL_PHASE_SET.has(state.phase)) {
      // Two buckets, both with a real call site: FINISHED -> "(done)",
      // AWAITING_HUMAN (gated/needs-human) -> no annotation (the pipeline
      // isn't "done" in the sense flow-ls should label it). An "epic-run"
      // row is a THIRD, sibling carve-out, but ONLY while its run window is
      // still live: its shared state.json describes the *design*
      // lifecycle's phase, not the run's — `phase` can sit at a FINISHED
      // value (e.g. `epic-approved`) while the run window is still live, so
      // "(done)" would mislabel it. Once the window is gone (finished or
      // never launched), there is nothing left to distinguish from a truly
      // finished row, so "(done)" is correct again — suppress only when a
      // window is actually present. Mirrors `autoResumesAfterClear`'s
      // `kind === "epic-run"` carve-out (`bin/lib/state.ts:643`) — the two
      // predicates answer different questions (whether to auto-resume vs.
      // how to label) and only happen to agree here, so this is a
      // documented sibling, not a shared helper. Deliberately does NOT fall
      // through to `livenessOf` below: no pid is recorded for the run
      // window, so a live run would misread as "(crashed)".
      // A feature row earns "(done)" only when nothing is left undecided
      // (the CLOSE? verdict); epic rows keep today's logic untouched.
      const finishedLabel =
        rowKind !== "feature" || closeV.kind === "safe-to-close";
      annotation =
        FINISHED_PHASE_SET.has(state.phase) &&
        !(rowKind === "epic-run" && window) &&
        finishedLabel
          ? "(done)"
          : AWAITING_HUMAN_PHASE_SET.has(state.phase)
            ? ""
            : "";
    } else {
      verdict = livenessOf(state);
      if (verdict === "alive") {
        annotation = "";
      } else if (verdict === "dead" || verdict === "stale") {
        annotation = "(crashed)";
      } else {
        annotation = window ? "" : "(no window)";
      }
    }
    const needsResumeHint = needsResume(state, window, verdict);
    rows.push({
      name: state.slug,
      repo: path.basename(state.repo),
      kind: rowKind,
      // A non-feature row (epic-design/epic-run) has no `state.epic`
      // membership of its own — it falls back to its OWN slug, mirroring
      // `epic.ts`'s `setWindowEpic(slug, slug)` self-publish rationale, so
      // an epic supervisor's row still shows something under EPIC. A
      // feature row's absent membership stays "" (not epic-launched).
      epic: state.epic?.slug ?? (rowKind === "feature" ? "" : state.slug),
      phase: state.phase || "—",
      pr: state.pr ? `#${state.pr}` : "—",
      prUrl: state.prUrl,
      lastActivity: lastActivityFrom(state.updatedAt, nowMs),
      annotation,
      close: formatCloseCell(closeV, annotation === "(crashed)"),
      needsResumeHint,
      waitForCopilot: state.waitForCopilot === true,
      cost: costs ? costs[i] : undefined,
    });
  }

  // A live or stalled `flow epic manage` sequencer claims its window so it no
  // longer renders as "(no state)".
  const sequencers = managerRows(managers, windows, nowMs, opts);
  rows.push(...sequencers.rows);
  for (const id of sequencers.claimed) matchedWindowIds.add(id);

  // An orchestrator window has no state file; claim it so it doesn't render
  // as "(no state)". Its `manager-<repo>` name is not a valid slug, so no
  // pipeline window can be mistaken for it.
  for (const { home, record } of listManagerRecords(
    opts.managerHome ?? managerHome(),
  )) {
    const o = orchestratorRow(home, record, windows, nowMs, opts);
    if (!o) continue;
    rows.push(o.row);
    matchedWindowIds.add(o.windowId);
  }

  // Surface windows that no state row claimed. They're not pipelines
  // flow owns, so fall back to the tmux-reported activity so the user
  // still sees something. Display the user-visible window name (the
  // slug column would be empty for unmanaged windows).
  for (const window of windows) {
    if (matchedWindowIds.has(window.id)) continue;
    rows.push({
      name: window.name,
      repo: "",
      kind: "",
      epic: "",
      phase: "—",
      pr: "—",
      lastActivity:
        window.activity > 0 ? relativeTime(window.activity * 1000, nowMs) : "—",
      annotation: "(no state)",
      close: "—",
      needsResumeHint: false,
      waitForCopilot: false,
      cost: opts.cost ? EMPTY_COST : undefined,
    });
  }

  return rows;
}

/** One row per orchestrator whose window is open: its repo, its mode and whether its waiter is running. */
function orchestratorRow(
  home: string,
  record: ManagerRecord,
  windows: TmuxWindow[],
  nowMs: number,
  opts: LsOptions,
): { row: Row; windowId: string } | null {
  const window = findWindowBySlug(windows, record.window);
  if (!window) return null;
  const waiter = waiterLive(readWaiter(home), nowMs) ? "live" : "stopped";
  return {
    windowId: window.id,
    row: {
      name: record.window,
      repo: record.repo,
      kind: "manager",
      epic: "",
      phase: `managing (${record.mode}, waiter ${waiter})`,
      pr: "—",
      lastActivity:
        window.activity > 0 ? relativeTime(window.activity * 1000, nowMs) : "—",
      annotation: "",
      close: "—",
      needsResumeHint: false,
      waitForCopilot: false,
      cost: opts.cost ? EMPTY_COST : undefined,
    },
  };
}

/** One row per live or stalled sequencer (a stopped record is a crash leftover — no row). */
function managerRows(
  managers: ManagerState[],
  windows: TmuxWindow[],
  nowMs: number,
  opts: LsOptions,
): { rows: Row[]; claimed: string[] } {
  const rows: Row[] = [];
  const claimed: string[] = [];
  for (const m of managers) {
    const health = managerHealth(m, nowMs, opts.liveness);
    if (health.kind === "stopped") continue;
    const window = findWindowBySlug(windows, m.window);
    if (window) claimed.push(window.id);
    rows.push({
      name: m.window,
      repo: path.basename(m.repo),
      kind: "epic-manage",
      epic: m.epicSlug,
      phase: health.kind === "live" ? "managing" : "stalled",
      pr: "—",
      lastActivity: relativeTime(Date.parse(m.heartbeatAt), nowMs),
      annotation: "",
      close: "—",
      needsResumeHint: false,
      waitForCopilot: false,
      cost: opts.cost ? EMPTY_COST : undefined,
    });
  }
  return { rows, claimed };
}

function lastActivityFrom(
  updatedAt: string | undefined,
  nowMs: number,
): string {
  if (!updatedAt) return "—";
  const ms = Date.parse(updatedAt);
  if (!Number.isFinite(ms)) return "—";
  return relativeTime(ms, nowMs);
}

/**
 * The `CLOSE?` cell from the shared close verdict: `yes` when nothing is open,
 * `no: <why>` when something is, `—` when the row has no verdict (working,
 * epic, manager, unmanaged). A non-terminal row annotated `(crashed)` reads
 * `no: crashed`.
 */
export function formatCloseCell(v: CloseVerdict, crashed: boolean): string {
  if (v.kind === "n/a") return "—";
  if (crashed && v.kind !== "safe-to-close") return "no: crashed";
  if (v.kind === "safe-to-close") return "yes";
  if (v.kind === "working") return "—";
  switch (v.cause) {
    case "gated":
      return "no: PR gated";
    case "stalled":
      return "no: stalled";
    case "waiting":
      return "no: waiting on you";
    default:
      return `no: ${v.openItems.length} open`;
  }
}

/** Dim footer naming how many windows are safe to close; nothing when none. */
export function printCloseFooter(rows: Row[]): void {
  const n = rows.filter((r) => r.close === "yes").length;
  if (n === 0) return;
  console.log("");
  console.log(
    dim(`${n} window${n === 1 ? "" : "s"} safe to close — flow done --merged`),
  );
}

export function formatCostCell(cost: CostBreakdown | undefined): string {
  if (!cost || !cost.hasData) return "—";
  const prefix = cost.unknownModels.length > 0 ? "~" : "";
  return `${prefix}$${cost.total.toFixed(2)}`;
}

/** Renders the REPO column cell — an unmanaged `(no state)` row has no
 * repo, so the empty string falls back to the em-dash placeholder. */
export function formatRepoCell(repo: string): string {
  return repo || "—";
}

/** Renders the EPIC column cell — empty when this pipeline isn't
 * epic-launched (never derived from tmux; state.json is the source). */
export function formatEpicCell(epic: string): string {
  return epic || "—";
}

/** Renders the KIND column cell — mirrors `formatEpicCell`. */
export function formatKindCell(kind: Row["kind"]): string {
  return kind || "—";
}

/** Composes the NAME cell: base name, then any drift annotation, then a
 * `(wait-copilot)` marker — the two coexist rather than excluding each other. */
export function formatNameCell(row: Row): string {
  let cell = row.name;
  if (row.annotation) cell += ` ${row.annotation}`;
  if (row.waitForCopilot) cell += " (wait-copilot)";
  return cell;
}

function printTable(rows: Row[], opts: LsOptions): void {
  const mode = resolveLinkMode();
  type Col = { header: string; get: (r: Row) => string };
  const cols: Col[] = [
    { header: "NAME", get: (r) => formatNameCell(r) },
    { header: "KIND", get: (r) => formatKindCell(r.kind) },
    { header: "REPO", get: (r) => formatRepoCell(r.repo) },
    { header: "EPIC", get: (r) => formatEpicCell(r.epic) },
    { header: "PHASE", get: (r) => r.phase },
    { header: "CLOSE?", get: (r) => r.close },
    {
      header: "PR",
      // NAMED EXCEPTION to bin/lib/link.ts's label-equals-raw-target
      // invariant: the visible label is the bare `#123` cell, not the
      // full PR URL — a full URL would blow the very column width this
      // fix is narrowing. Uses linkLabel (not linkUrl) for exactly that
      // reason. Falls back to the bare cell when the row has no prUrl
      // (state written before prUrl existed, or no PR yet).
      get: (r) => (r.prUrl ? linkLabel(r.pr, r.prUrl, mode) : r.pr),
    },
    { header: "LAST ACTIVITY", get: (r) => r.lastActivity },
  ];
  if (opts.cost)
    cols.push({ header: "$ COST", get: (r) => formatCostCell(r.cost) });

  const widths = cols.map((c) =>
    Math.max(c.header.length, ...rows.map((r) => visibleLength(c.get(r)))),
  );

  const line = (cells: string[]) =>
    cells
      .map(
        (cell, i) =>
          cell + " ".repeat(Math.max(0, widths[i] - visibleLength(cell))),
      )
      .join("  ")
      .trimEnd();

  console.log(line(cols.map((c) => c.header)));
  for (const row of rows) console.log(line(cols.map((c) => c.get(row))));
}

export function printDetail(rows: Row[]): void {
  const detailRows = rows.filter(
    (r) =>
      r.cost?.hasData &&
      (Object.keys(r.cost.byModel).length > 0 || r.cost.delegatedUsd > 0),
  );
  if (detailRows.length === 0) return;
  console.log("");
  for (const row of detailRows) {
    const parts = Object.entries(row.cost!.byModel)
      .filter(([, v]) => v > 0)
      .sort(([, a], [, b]) => b - a)
      .map(
        ([model, dollars]) => `${friendlyName(model)} $${dollars.toFixed(2)}`,
      );
    if (row.cost!.delegatedUsd > 0) {
      parts.push(`delegated (headless) $${row.cost!.delegatedUsd.toFixed(2)}`);
    }
    console.log(`${row.name}: ${parts.join(" · ")}`);
  }
}

function warnUnknownModels(rows: Row[]): void {
  const unknown = new Set<string>();
  for (const row of rows) {
    for (const m of row.cost?.unknownModels ?? []) unknown.add(m);
  }
  if (unknown.size === 0) return;
  console.error(
    `flow ls: unknown model(s) — cost may be undercount: ${[...unknown].sort().join(", ")}`,
  );
}
