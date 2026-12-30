#!/usr/bin/env bun
/**
 * Claude Code Stop hook for the /flow-pipeline supervisor.
 *
 * Reads `~/.flow/state/<slug>.json` (slug resolved from `FLOW_SLUG`) at
 * every turn-end and blocks the stop
 * (exit 2 + stderr reminder) when the phase is non-terminal-non-pending
 * — the supervisor is mid-pipeline and the contract says "do not end
 * the turn between sub-skills." This is the structural defence the
 * three text-layer reminders (leading blockquote, inline continue-
 * immediately sentences, flow-checkpoint) could not provide: those all
 * fire only after the model has already chosen to keep going; this hook
 * fires *at* the model's turn-end signal.
 *
 * Self-detection: the hook exits 0 when NO flow slug resolves (no
 * `FLOW_SLUG` env var), or when state.json is missing — making it safe
 * to install in a global Stop-hook list. A normal coding session sees
 * no behaviour change.
 *
 * Per-turn tracking: the hook owns its own block counter at
 * `~/.flow/state/turns/<slug>.json` (a sibling subdirectory so
 * `state.ts`'s `listStates()` does not pick the file up as a phantom
 * pipeline). After one block this turn (TURN_BLOCK_LIMIT), subsequent
 * stops exit 0 only when phase has advanced since the block (phase-
 * advance loop-break, emits a stderr breadcrumb); otherwise stagnation
 * re-engages with a "phase has not advanced" reminder. `stop_hook_active`
 * is treated as advisory (used to detect turn boundaries) rather than
 * authoritative budget.
 *
 * At an owner pause the hook also saves a checkpoint when the turn did not,
 * and ends its one `systemMessage` with the "safe to /clear" line.
 */

import { resolveKindAmbient, resolveSlugFromEnv } from "./lib/session-identity";
import {
  installedGuardCapability,
  isCommittableOnBaseBranch,
  type GuardCapability,
} from "./lib/base-branch-guard";
import { isValidSlug } from "./lib/slug";
import {
  isLegitimateEndPhase,
  nowIso as defaultNowIso,
  PENDING_PHASES,
  readState,
  resolveStateKind,
  writeState,
  type PipelineKind,
  type PipelineState,
} from "./lib/state";
import {
  BACKGROUND_EXEMPT_LIMIT,
  readTurnTracking,
  STAGNATION_PAUSE_LIMIT,
  TURN_BLOCK_LIMIT,
  writeTurnTracking,
  type TurnTracking,
} from "./lib/stop-turn-tracking";
import { finalizePhase } from "./lib/phase-advance";
import {
  markPauseConsumed,
  parsePauseSlots,
  readLastPause,
  recordLastPause,
  slotItems,
  type PauseSlots,
} from "./lib/pause-capture";
import {
  attnTier,
  closeVerdict,
  isOwnerPausePhase,
  VERDICT_PHASES,
  verdictWord,
  type CloseVerdict,
} from "./lib/close-verdict";
import {
  ensurePauseCheckpoint,
  pauseCheckpointLine,
  pauseSaveFailure,
  type PauseSave,
  type PauseSaveInput,
} from "./lib/pause-checkpoint";
import { defaultPublishBadges } from "./lib/untracked-verbs";
import { recordTurnEndItems } from "./lib/untracked-merge-seed";
import { shortTitle } from "./lib/leftover-filter";
import {
  defaultObserveGh,
  observeAndSave,
  workflowAction,
  type ObserveResult,
} from "./lib/manual-row-observe";
import {
  ORPHAN_GUIDANCE,
  orphanNotice,
  recordOrphanStops,
  stoppedCount,
  sweepBusyLeftovers,
  type WorktreeOrphanSweepResult,
} from "./lib/worktree-orphans-run";
import {
  dirtyEpicMetadata as defaultDirtyEpicPaths,
  repoCommitState as defaultRepoCommitState,
  onBaseBranch,
  type RepoState,
} from "./lib/epic-metadata-commit";
import { defaultGit } from "./lib/resume-probes";
import { recordPipelineReply } from "./lib/manager-thread-reply";

type HookInput = {
  stop_hook_active?: boolean;
  /** The turn's final assistant text; the source of the saved pause block. */
  last_assistant_message?: string;
  /** In-flight background work; documented as empty when nothing is in flight. */
  background_tasks?: Array<{
    id?: string;
    type?: string;
    status?: string;
    description?: string;
  }>;
};

/** True when the Stop payload lists any in-flight background work (agent, monitor, workflow, shell). */
export function hasWakingBackgroundWork(
  tasks: HookInput["background_tasks"],
): boolean {
  return Array.isArray(tasks) && tasks.length > 0;
}

export type Deps = {
  readStdin: () => Promise<string>;
  /** FLOW_SLUG env value (sole slug carrier; both launcher backends set it). */
  flowSlugEnv?: string | undefined;
  loadState: (slug: string) => PipelineState | null;
  writeErr: (s: string) => void;
  readTurn: (slug: string) => TurnTracking | null;
  writeTurn: (tracking: TurnTracking) => void;
  nowIso: () => string;
  /** `.flow/epics/**` dirty-path probe (test seam; production: epic-metadata-commit.ts). */
  dirtyEpicPaths: (repoRoot: string) => string[];
  /** Repo commit-state probe (test seam; production: epic-metadata-commit.ts). */
  repoCommitState: (repoRoot: string) => RepoState;
  /** Installed pre-commit hook capability probe (test seam; production: base-branch-guard.ts). */
  guardCapability: (repoRoot: string) => GuardCapability;
  /**
   * Whether the root is on its base branch (or detached) rather than a
   * feature branch (test seam; production: `epic-metadata-commit.ts`'s
   * branch predicates). A feature-branch root takes the `flow-epic-self-mark`
   * route; `flow-epic-sync --commit` refuses off the base branch.
   */
  rootOnBase: (repoRoot: string) => boolean;
  /**
   * Records the bounded `needs-human` pause (test seam; production:
   * `finalizePhase`, so its epic/finished/pr/branch guards apply). Runs
   * inside the hook, so no permission check can refuse it. Returns whether
   * the pause actually landed (an `epic-*` phase or a failed write does not).
   */
  writePause: (state: PipelineState, outcome: string) => boolean;
  /**
   * Stdout channel for the Stop hook's JSON output (`systemMessage`); the
   * owner sees it even though the exit-0 stderr is not shown. Optional so
   * tests that do not assert on it need not supply it.
   */
  writeOut?: (s: string) => void;
  /**
   * Busy-only leftover sweep of the pipeline's worktree (production:
   * `sweepWorktreeOrphans`). Optional so tests that do not exercise it never
   * touch the process table. A throw is swallowed: the stop decision is
   * independent of it.
   */
  sweepOrphans?: (worktree: string) => WorktreeOrphanSweepResult | null;
  /** Adds to the slug's own `state.orphanStops` (production: `recordOrphanStops`). */
  recordStops?: (slug: string, stopped: number) => void;
  /**
   * Saves the turn's pause block for the manager (production:
   * `recordLastPause`). Optional so tests never touch the real state dir. A
   * throw is swallowed: the stop decision is independent of it.
   */
  recordPause?: (
    slug: string,
    phase: string,
    message: string | undefined,
  ) => void;
  /**
   * Appends the turn's message to the manager thread when an exchange is
   * open (production: `recordPipelineReply`). Optional so tests never touch the
   * real manager home. A throw is swallowed: the stop decision is independent
   * of it.
   */
  recordReply?: (
    slug: string,
    state: PipelineState,
    message: string | undefined,
  ) => void;
  /** Parses the turn's message into pause slots (production: `parsePauseSlots`). */
  parsePause?: (message: string | undefined) => PauseSlots | null;
  /**
   * The unconsumed gate-sourced pause record for this phase, if any
   * (production: `readLastPause` filtered to `source: "gate"`). The gate block
   * is Bash tool output, so the turn's own message usually carries no block.
   */
  readGatePause?: (slug: string, phase: string) => PauseSlots | null;
  /** Marks that gate record consumed (production: `markPauseConsumed`). */
  consumeGatePause?: (slug: string) => void;
  /**
   * Adds slot items to the slug's ledger with dedup and returns
   * the updated state (production: `appendRecorded` + `writeState`).
   */
  recordItems?: (
    slug: string,
    items: Array<{ title: string; kind: "work" | "manual"; under?: string }>,
  ) => PipelineState;
  /**
   * Closes manual rows whose workflow GitHub shows ran, and saves them
   * (production: `observeAndSave`). Called only at a finished or gated turn
   * end with an eligible open row. A throw is swallowed.
   */
  observeRows?: (slug: string, state: PipelineState) => ObserveResult;
  /** Re-publishes the tab badges (production: `publishStateBadges`). */
  publishBadges?: (state: PipelineState) => void;
  /**
   * Saves a checkpoint at an owner pause this turn did not save (production:
   * `ensurePauseCheckpoint`). Absent: no line is printed and nothing is saved.
   */
  savePauseCheckpoint?: (input: PauseSaveInput) => PauseSave;
  /** The window's kind as read from its pane (production: `resolveKindAmbient`). */
  resolveKind?: () => PipelineKind | null;
  /** The saved pause record before this stop rewrites it (production: `readLastPause`). */
  readPriorPause?: (slug: string) => PauseSlots | null;
};

type RunCtx = {
  /** Owner-facing lines from this stop, in print order. */
  notices: string[];
  /** The stall pause's own text; set only when the guard recorded the pause. */
  stallText?: string;
};

function defaultParsePause(message: string | undefined): PauseSlots | null {
  const slots = message ? parsePauseSlots(message) : null;
  return slots ? { phase: "", at: "", ...slots } : null;
}

/**
 * The hook line for a finished window. Null when the message already carries
 * the helper's `WINDOW:` row naming the same verdict word, or when no verdict
 * applies. The model never authors this line.
 */
export function verdictNotice(
  v: CloseVerdict,
  parsed: PauseSlots | null,
  slug: string,
  recorded: number[],
  finished = true,
): string | null {
  if (v.kind !== "safe-to-close" && v.kind !== "needs-you") return null;
  const word = v.kind === "safe-to-close" ? "safe" : "not-ready";
  if (parsed?.window !== undefined && verdictWord(parsed.window) === word) {
    return null;
  }
  const done = `flow done ${slug}`;
  if (v.kind === "safe-to-close") {
    if (parsed === null && finished) {
      return `flow: 0 recorded items open — this reply had no status block; if it suggested follow-up work, ask me to record it, otherwise ${done}`;
    }
    return `flow: ✓ safe to close — ${v.reason}. Next: ${done}`;
  }
  const open = v.openItems
    .slice(0, 5)
    .map(
      (i) =>
        `#${i.id} ${i.title}${recorded.includes(i.id) ? " (recorded just now)" : ""}`,
    )
    .join("; ");
  const detail = open ? ` (${open})` : "";
  const next = v.steps.length > 0 ? `. Next: ${v.steps.join("; then ")}` : "";
  return `flow: ✗ not ready to close — ${v.reason}${detail}${next}`;
}

/** One line naming the rows dropped on arrival; only a work row can be filed. */
function droppedLine(
  items: Array<{
    id: number;
    kind?: string;
    title: string;
    dropReason?: string;
  }>,
): string {
  const named = items
    .map((i) => `#${i.id} "${shortTitle(i.title)}" (${i.dropReason})`)
    .join(", ");
  const files = items
    .filter((i) => i.kind !== "manual")
    .map((i) => `file #${i.id}`)
    .join(" or ");
  const hint = files ? `; ${files} keeps one` : "";
  return `flow: dropped ${items.length} row${items.length === 1 ? "" : "s"} whose own text says no action is needed: ${named}${hint}`;
}

/** Closes observed manual rows and queues one line each; never throws. */
function observeHook(
  deps: Deps,
  ctx: RunCtx,
  slug: string,
  state: PipelineState,
): PipelineState {
  const eligible =
    state.phase !== "needs-human" &&
    (state.untracked ?? []).some((i) => workflowAction(i) !== null);
  if (!eligible || !deps.observeRows) return state;
  try {
    const seen = deps.observeRows(slug, state);
    for (const c of seen.closed) {
      ctx.notices.push(`flow: #${c.id} is done: ${c.evidence}`);
    }
    return seen.state;
  } catch {
    return state;
  }
}

/**
 * At merged / cancelled / gated / needs-human turn ends: record the message's
 * Untracked / Manual action (and, at finished phases, Unsolved)
 * bullets into the ledger, refresh the badges on every such turn end
 * (recorded items or not), and queue the close verdict line unless the
 * message already carries the helper's matching `WINDOW:` row. Best-effort;
 * never changes the exit code. Other tiered windows (pending feature phases,
 * epic design) only get their badges refreshed.
 */
function closeVerdictHook(
  deps: Deps,
  ctx: RunCtx,
  slug: string,
  state: PipelineState,
  message: string | undefined,
): void {
  try {
    if (
      !VERDICT_PHASES.has(state.phase) ||
      resolveStateKind(state) !== "feature"
    ) {
      // Pending feature phases and epic-design windows carry a tier too: a
      // reply republishes @flow-attn so a pre-upgrade window picks it up.
      // Untiered kinds (epic-run, manager) are never published here.
      if (attnTier(state) !== null) deps.publishBadges?.(state);
      return;
    }
    const fromMessage = (deps.parsePause ?? defaultParsePause)(message);
    let parsed: PauseSlots | null = fromMessage;
    if (parsed === null) {
      // The merged/gated block is Bash output: use the gate's own record for
      // this phase once, then later block-less replies fall to the hedged line.
      const gate = deps.readGatePause?.(slug, state.phase) ?? null;
      if (gate && gate.source === "gate" && gate.consumed !== true) {
        parsed = gate;
        deps.consumeGatePause?.(slug);
      }
    }
    let cur = state;
    const recorded: number[] = [];
    if (fromMessage !== null && deps.recordItems) {
      const finishedPhase =
        state.phase === "merged" || state.phase === "cancelled";
      const items = [
        ...slotItems(fromMessage.untracked).map((item) => ({
          ...item,
          kind: "work" as const,
        })),
        ...(finishedPhase
          ? slotItems(fromMessage.unsolved).map((item) => ({
              ...item,
              kind: "work" as const,
            }))
          : []),
        // At needs-human a Manual action is the stall's own obstacle, cleared
        // by a bare `done` that never reaches the ledger — recording it would
        // block `flow done` for an already-cleared stall.
        ...(state.phase !== "needs-human"
          ? slotItems(fromMessage.manualAction).map((item) => ({
              ...item,
              kind: "manual" as const,
            }))
          : []),
      ];
      if (items.length > 0) {
        const before = new Set((cur.untracked ?? []).map((i) => i.id));
        const next = deps.recordItems(slug, items);
        const fresh = (next.untracked ?? []).filter((i) => !before.has(i.id));
        const dropped = fresh.filter((i) => i.dropReason !== undefined);
        for (const i of fresh) {
          if (i.dropReason === undefined) recorded.push(i.id);
        }
        if (dropped.length > 0) ctx.notices.push(droppedLine(dropped));
        cur = next;
      }
    }
    cur = observeHook(deps, ctx, slug, cur);
    // Every verdict-phase turn end republishes, so a window open before an
    // upgrade gets its badges (incl. @flow-attn) on its next reply.
    try {
      deps.publishBadges?.(cur);
    } catch {
      // publish-only
    }
    const v = closeVerdict(cur);
    const notice = verdictNotice(
      v,
      parsed,
      slug,
      recorded,
      state.phase === "merged" || state.phase === "cancelled",
    );
    if (notice) ctx.notices.push(notice);
  } catch {
    // the stop decision never depends on the verdict line
  }
}

function savePause(
  deps: Deps,
  slug: string,
  phase: string,
  message: string | undefined,
): void {
  try {
    deps.recordPause?.(slug, phase, message);
  } catch {
    // best-effort only
  }
}

function saveReply(
  deps: Deps,
  slug: string,
  state: PipelineState,
  message: string | undefined,
): void {
  try {
    deps.recordReply?.(slug, state, message);
  } catch {
    // best-effort only
  }
}

function sweepAndRecord(
  deps: Deps,
  slug: string,
  state: PipelineState,
): string | null {
  if (!state.worktree || !deps.sweepOrphans) return null;
  try {
    const result = deps.sweepOrphans(state.worktree);
    const stopped = result ? stoppedCount(result) : 0;
    if (stopped > 0) {
      try {
        deps.recordStops?.(slug, stopped);
      } catch {
        // recording is best-effort; the stop decision must not depend on it
      }
    }
    return orphanNotice(result, { guidance: ORPHAN_GUIDANCE });
  } catch {
    return null;
  }
}

function dedupe(items: string[]): string[] {
  return Array.from(new Set(items));
}

/**
 * SATISFIABLE-ROUTE INVARIANT: may only name routes the session can execute
 * IN THIS TURN. A status.json board is committable on the base branch via
 * the v4 allowlist (`flow-epic-sync --commit --push`) and on a feature
 * branch as the pipeline's own row (`flow-epic-self-mark --commit --push`);
 * any other
 * `.flow/epics/**` path (manifest.json, design.md, ...) needs the full
 * switch-commit-switch-back sequence — the base-branch guard refuses only
 * when HEAD IS the default branch, so switching off it first makes the
 * commit legal, and switching back is MANDATORY or the primary checkout is
 * left parked on a feature branch, silently breaking every downstream
 * base-branch assumption.
 */
export function buildEpicMetadataReminder(
  entries: { root: string; path: string }[],
  ctx: {
    onBaseBranch: boolean;
    /** Whether root's INSTALLED pre-commit hook actually honors the
     * status.json base-branch allowlist (allows it outright, or can be
     * self-healed into allowing it). REQUIRED, never optional-defaulting-
     * true — an optional default would silently reintroduce the optimistic
     * assumption this predicate exists to kill. */
    statusRouteWorks: (root: string) => boolean;
    /** Whether a root is on its base branch; a feature-branch root's dirty board goes through `flow-epic-self-mark`. */
    rootOnBase: (root: string) => boolean;
  },
): string[] {
  const lines = [
    `flow-stop-guard: uncommitted .flow/epics/** metadata: ${entries.map((e) => e.path).join(", ")}.`,
    "This must never leave the epic — commit it THIS TURN via the sanctioned route below, then continue.",
  ];
  let namedSyncRoute = false;
  for (const { root, path: p } of entries) {
    // Route on the shared allowlist predicate, not a re-encoded regex, so
    // this can never drift from what the base-branch-guard hook actually
    // allows (`bin/lib/base-branch-guard.ts`'s EPIC_STATUS_ALLOWLIST) — AND
    // on whether root's INSTALLED hook actually honors it. Naming the
    // flow-epic-sync route when the installed hook would just refuse it
    // (a foreign hook, or an un-self-healable legacy one) would name a
    // route the session cannot execute in this turn.
    if (isCommittableOnBaseBranch([p]) && !ctx.rootOnBase(root)) {
      lines.push(
        `  ${p}: run \`(cd ${root} && flow-epic-self-mark --commit --push)\` — this checkout is on a feature branch, which writes only its own row.`,
        `    if that exits 0 with no output (not epic-bound) or refuses no-pr (no PR opened yet), commit the file directly instead: \`git -C ${root} add -- ${p} && git -C ${root} commit -m "chore(epic): commit ${p}" -- ${p}\`.`,
      );
    } else if (isCommittableOnBaseBranch([p]) && ctx.statusRouteWorks(root)) {
      const epicMatch = p.match(/^\.flow\/epics\/([^/]+)\/status\.json$/);
      const slug = epicMatch?.[1];
      // Root-anchored: these commands must always operate on `root`, never
      // an ambient `cwd` — from a feature-pipeline worktree, resolving from
      // `cwd` would write into the WRONG checkout.
      if (slug && isValidSlug(slug)) {
        lines.push(
          `  ${p}: run \`(cd ${root} && flow-epic-sync --epic-slug ${slug} --commit --push)\`.`,
        );
      } else {
        lines.push(
          `  ${p}: run \`(cd ${root} && flow-epic-sync --commit --push)\` (slug omitted — path did not resolve to a valid epic slug).`,
        );
      }
      namedSyncRoute = true;
    } else {
      const epicMatch = p.match(/^\.flow\/epics\/([^/]+)\//);
      const epic =
        epicMatch && isValidSlug(epicMatch[1]) ? epicMatch[1] : "the-epic";
      lines.push(
        `  ${p}: run \`git -C ${root} switch -c flow-epic-amend/${epic}\`, commit it there, ` +
          `then \`git -C ${root} switch -\` to return that checkout to the base branch — ` +
          "the base-branch guard refuses this path on the base branch directly.",
      );
      if (isCommittableOnBaseBranch([p])) {
        // The status.json route WOULD apply on content grounds, but root's
        // installed hook cannot honor it (foreign/husky, or a legacy hook
        // flow cannot self-heal) — name the upgrade path rather than a
        // route that would just be refused.
        lines.push(
          `  ${p}: the installed pre-commit hook at ${root} does not allow this route yet — run \`flow install --upgrade\` in that repo to install/upgrade the flow base-branch guard.`,
        );
      }
    }
  }
  if (ctx.onBaseBranch && namedSyncRoute) {
    lines.push(
      "(the repo is currently on the base branch — the status.json route above applies directly there)",
    );
  }
  return lines;
}

/**
 * False only when EVERY entry is an allowlisted status.json path whose
 * root's installed hook cannot honor it — i.e. no route in
 * `buildEpicMetadataReminder`'s output is actually executable this turn.
 * Any non-status.json entry keeps the block satisfiable regardless of hook
 * capability: the `switch -c` route never depends on the installed hook.
 */
export function epicMetadataBlockIsSatisfiable(
  entries: { root: string; path: string }[],
  statusRouteWorks: (root: string) => boolean,
  rootOnBase: (root: string) => boolean,
): boolean {
  return entries.some(
    (e) =>
      !isCommittableOnBaseBranch([e.path]) ||
      !rootOnBase(e.root) ||
      statusRouteWorks(e.root),
  );
}

const EPOCH = "1970-01-01T00:00:00.000Z";

/**
 * The "safe to /clear" line for an owner pause, after saving the checkpoint
 * when this turn did not. Null for machine waits, an epic run with background
 * work still waking it, or when the seam is absent.
 */
function ownerPauseLine(
  deps: Deps,
  seen: { slug: string; input: HookInput; priorPause: PauseSlots | null },
  stallText: string | undefined,
): string | null {
  if (!deps.savePauseCheckpoint) return null;
  const { slug, input } = seen;
  const state = deps.loadState(slug);
  if (!state || !isOwnerPausePhase(state.phase)) return null;
  let kind: PipelineKind | null = null;
  try {
    kind = deps.resolveKind?.() ?? null;
  } catch {
    // an unread kind is handled like an unreadable pane option
  }
  if (kind === "epic-run" && hasWakingBackgroundWork(input.background_tasks)) {
    return null;
  }
  const turnStartedAt =
    deps.readTurn(slug)?.turnStartedAt ?? state.createdAt ?? EPOCH;
  let result: PauseSave;
  try {
    result = deps.savePauseCheckpoint({
      slug,
      kind,
      message: stallText ?? input.last_assistant_message,
      turnStartedAt,
      priorPause: stallText === undefined ? seen.priorPause : null,
    });
  } catch (err) {
    result = pauseSaveFailure(err);
  }
  if (!result.safe && result.detail) {
    deps.writeErr(`flow-stop-guard: pause save failed: ${result.detail}\n`);
  }
  // The next turn starts at this stop; without moving it, the marker this
  // save just wrote would look armed during that turn and a follow-up answer
  // would never be saved.
  try {
    const turn = deps.readTurn(slug);
    if (turn) deps.writeTurn({ ...turn, lastStopAt: deps.nowIso() });
  } catch {
    // best-effort
  }
  return pauseCheckpointLine(result);
}

/**
 * Sweeps leftover busy processes first, then decides the stop. The notice
 * reaches the model on an exit-2 block (stderr) and the owner on an exit-0
 * stop (one `systemMessage`: verdict or stall notice, orphan notice, then the
 * safe-to-clear line).
 */
export async function run(deps: Deps): Promise<number> {
  let orphanNotice: string | null = null;
  let seen: {
    slug: string;
    input: HookInput;
    priorPause: PauseSlots | null;
  } | null = null;
  const ctx: RunCtx = { notices: [] };
  const code = await runCore(deps, ctx, (slug, state, input) => {
    orphanNotice = sweepAndRecord(deps, slug, state);
    // Read before the verdict hook marks the gate record consumed and the
    // pause save overwrites it.
    let priorPause: PauseSlots | null = null;
    try {
      priorPause = deps.readPriorPause?.(slug) ?? null;
    } catch {
      // best-effort
    }
    seen = { slug, input, priorPause };
  });
  if (code === 2) {
    if (orphanNotice) deps.writeErr(`flow-stop-guard: ${orphanNotice}\n`);
    return code;
  }
  const lines = [...ctx.notices];
  if (orphanNotice) lines.push(orphanNotice);
  if (seen) {
    const line = ownerPauseLine(deps, seen, ctx.stallText);
    if (line) lines.push(line);
  }
  if (lines.length > 0) {
    deps.writeOut?.(JSON.stringify({ systemMessage: lines.join("\n") }) + "\n");
  }
  return code;
}

async function runCore(
  deps: Deps,
  ctx: RunCtx,
  onLoaded: (slug: string, state: PipelineState, input: HookInput) => void,
): Promise<number> {
  let input: HookInput = {};
  try {
    const raw = (await deps.readStdin()).trim();
    if (raw.length > 0) input = JSON.parse(raw) as HookInput;
  } catch {
    // Malformed JSON from the harness shouldn't break turn-end. Treat
    // as "no hook input" and fall through to the rest of the checks.
  }

  // Env-only slug resolution: only when FLOW_SLUG (shape-validated) does not
  // resolve is this a non-flow session (exit 0).
  const slug =
    resolveSlugFromEnv({ FLOW_SLUG: deps.flowSlugEnv } as NodeJS.ProcessEnv) ??
    "";
  if (slug.length === 0) return 0;

  const state = deps.loadState(slug);
  if (!state) return 0;
  onLoaded(slug, state, input);

  const now = deps.nowIso();
  const prior = deps.readTurn(slug);
  const turnBoundary = input.stop_hook_active === false || prior === null;
  // A background-task wake-up arrives as a fresh turn; carry exemptCount at
  // the same phase so BACKGROUND_EXEMPT_LIMIT is reachable across turns.
  const carriedExempt =
    prior !== null && prior.lastPhase === state.phase
      ? prior.exemptCount
      : undefined;
  let tracking: TurnTracking = turnBoundary
    ? {
        slug,
        turnId: now,
        blockCount: 0,
        lastPhase: state.phase,
        lastStopAt: now,
        turnStartedAt: prior?.lastStopAt ?? state.createdAt ?? EPOCH,
        ...(carriedExempt !== undefined ? { exemptCount: carriedExempt } : {}),
      }
    : prior!;

  if (turnBoundary) deps.writeTurn(tracking);

  // Fires BEFORE the terminal-phase early return below — the epic-run
  // window shares a state file whose phase is already terminal, so a check
  // placed after that return would never fire for the exact session that
  // produced this bug.
  const repoRoots = dedupe(
    [state.repo, state.worktree].filter(
      (r): r is string => typeof r === "string" && r.length > 0,
    ),
  );
  const dirtyByRoot = repoRoots.map((r) => ({
    root: r,
    paths: deps.dirtyEpicPaths(r),
  }));
  const dirty = dedupe(dirtyByRoot.flatMap((r) => r.paths));
  const dirtyEntries = dirtyByRoot.flatMap((r) =>
    r.paths.map((path) => ({ root: r.root, path })),
  );
  if (dirty.length > 0) {
    // ZERO-COST GUARANTEE: repoCommitState (and guardCapability, below) are
    // called ONLY here, inside the dirty-detected branch, so a clean/
    // non-epic repo spawns nothing extra. guardCapability alone can spawn
    // up to 3 `git rev-parse` calls via resolveHooksTarget, so hoisting
    // this closure out of the branch would put that cost on every turn-end
    // of every non-epic session.
    const repoState = deps.repoCommitState(state.repo);
    if (repoState !== "clean") {
      deps.writeErr(
        `flow-stop-guard: .flow/epics/** is dirty (${dirty.join(", ")}) but the repo is mid-${repoState}; not safe to commit this turn. Resolve the ${repoState} first.\n`,
      );
      return 0; // diagnostic only — no block slot consumed
    }
    const statusRouteWorks = (root: string): boolean => {
      const capability = deps.guardCapability(root);
      return capability.allowsStatusBoard || capability.selfHealable;
    };
    if (
      !epicMetadataBlockIsSatisfiable(
        dirtyEntries,
        statusRouteWorks,
        deps.rootOnBase,
      )
    ) {
      const affectedRoots = dedupe(dirtyEntries.map((e) => e.root));
      const hookSummary = affectedRoots
        .map((root) => {
          const capability = deps.guardCapability(root);
          return `${root}: ${capability.classification}${capability.hookPath ? ` (${capability.hookPath})` : ""}`;
        })
        .join("; ");
      deps.writeErr(
        `flow-stop-guard: .flow/epics/** is dirty (${dirty.join(", ")}) but the installed pre-commit hook cannot honor the status.json base-branch allowlist and cannot be self-healed — ${hookSummary}. Not blocking: run \`flow install --upgrade\` in the affected repo to install/upgrade the flow base-branch guard, or commit via a feature branch.\n`,
      );
      return 0; // diagnostic only — no block slot consumed
    }
    if (tracking.blockCount >= TURN_BLOCK_LIMIT) {
      deps.writeErr(
        `flow-stop-guard: loop-break consumed with .flow/epics/** still dirty (${dirty.join(", ")}); subsequent stops will exit 0. Continue per AGENTS.md "Auto-commit exemption: flow-epic-sync --commit".\n`,
      );
      tracking = { ...tracking, lastStopAt: now };
      deps.writeTurn(tracking);
      return 0;
    }
    tracking = {
      ...tracking,
      blockCount: tracking.blockCount + 1,
      lastStopAt: now,
    };
    deps.writeTurn(tracking);
    // state.repo is the canonical base-branch checkout in flow's
    // architecture (state.worktree is the per-pipeline feature branch), so
    // a dirty path reported against state.repo means the repo IS on (or
    // very near) the base branch.
    const onBaseBranch = dirtyByRoot.some(
      (r) => r.root === state.repo && r.paths.length > 0,
    );
    deps.writeErr(
      buildEpicMetadataReminder(dirtyEntries, {
        onBaseBranch,
        statusRouteWorks,
        rootOnBase: deps.rootOnBase,
      }).join("\n") + "\n",
    );
    return 2;
  }

  if (isLegitimateEndPhase(state.phase)) {
    tracking = { ...tracking, lastStopAt: now };
    deps.writeTurn(tracking);
    savePause(deps, slug, state.phase, input.last_assistant_message);
    saveReply(deps, slug, state, input.last_assistant_message);
    closeVerdictHook(deps, ctx, slug, state, input.last_assistant_message);
    return 0;
  }

  if (
    tracking.blockCount >= TURN_BLOCK_LIMIT &&
    state.phase !== tracking.lastPhase
  ) {
    deps.writeErr(
      `flow-stop-guard: loop-break consumed at phase=${state.phase}; subsequent stops will exit 0 only if phase keeps advancing — stalling at this phase re-engages the stagnation reminder. Continue per /flow-pipeline SKILL.md.\n`,
    );
    tracking = {
      ...tracking,
      exemptCount: undefined,
      lastPhase: state.phase,
      lastStopAt: now,
    };
    deps.writeTurn(tracking);
    return 0;
  }

  if (
    tracking.blockCount >= TURN_BLOCK_LIMIT &&
    state.phase === tracking.lastPhase
  ) {
    const exempt = tracking.exemptCount ?? 0;
    if (
      hasWakingBackgroundWork(input.background_tasks) &&
      exempt < BACKGROUND_EXEMPT_LIMIT
    ) {
      deps.writeErr(
        `flow-stop-guard: background work is in flight at phase=${state.phase}; allowing this stop uncounted (${exempt + 1}/${BACKGROUND_EXEMPT_LIMIT}).\n`,
      );
      tracking = { ...tracking, exemptCount: exempt + 1, lastStopAt: now };
      deps.writeTurn(tracking);
      return 0;
    }
    if (tracking.blockCount + 1 >= TURN_BLOCK_LIMIT + STAGNATION_PAUSE_LIMIT) {
      const outcome = `stalled at ${state.phase} after ${tracking.blockCount} blocked stops — reply ${pauseReply(state)}`;
      const recorded = deps.writePause(state, outcome);
      deps.writeErr(
        `flow-stop-guard: phase=${state.phase} has not advanced after ${tracking.blockCount} blocked stops; ${recorded ? "recorded" : "could not record"} a needs-human pause (${outcome}). Ending the turn.\n`,
      );
      if (recorded) {
        const stallText = `**TLDR:** ${outcome}\n\n**Next action:** reply ${pauseReply(state)}`;
        savePause(deps, slug, "needs-human", stallText);
        ctx.stallText = stallText;
        ctx.notices.push(
          `flow paused this pipeline (needs-human): ${outcome}.`,
        );
      }
      tracking = { ...tracking, lastStopAt: now };
      deps.writeTurn(tracking);
      return 0;
    }
    const reminder = buildStagnationReminder(
      state.phase,
      tracking.blockCount + 1,
    );
    for (const line of reminder) deps.writeErr(`${line}\n`);
    tracking = {
      ...tracking,
      blockCount: tracking.blockCount + 1,
      lastStopAt: now,
    };
    deps.writeTurn(tracking);
    return 2;
  }

  const next = nextStepLabel(state.phase);
  const reminder = buildReminder(state.phase, next);
  for (const line of reminder) deps.writeErr(`${line}\n`);
  tracking = {
    ...tracking,
    blockCount: tracking.blockCount + 1,
    exemptCount:
      tracking.lastPhase === state.phase ? tracking.exemptCount : undefined,
    lastPhase: state.phase,
    lastStopAt: now,
  };
  deps.writeTurn(tracking);
  return 2;
}

/** The single reply that continues a paused run: the merge reply where a merge was in play, the usual needs-human `done` elsewhere. */
function pauseReply(state: PipelineState): string {
  const mergePhase = state.phase === "gating" || state.phase === "merging";
  return mergePhase && typeof state.pr === "number"
    ? `merge #${state.pr}`
    : "done";
}

// Qualified with the skill name: a bare `references/phases/...` is ambiguous
// inside the flow repo, which has its own repo-root `references/` directory.
const OPEN = "open the flow-pipeline skill's references/phases/";

/**
 * Phase → the step the supervisor must continue to.
 *
 * The three `EARLY_PHASE_WRITES` phases (`implementing`, `ci-wait`,
 * `reviewing`) are now written at their step's HEAD, so each names a step
 * that is IN PROGRESS, not one that is finished — their labels point at
 * that same step rather than the next one. Single-step labels here are an
 * accuracy requirement: a compound label naming a later step would
 * misdescribe the review-fix re-entry (a run re-entering step 5 from
 * `reviewing` already has a PR open, so telling it to open one is wrong).
 */
export const NEXT_STEP_BY_PHASE: Record<string, string> = {
  starting: `step 1 (triage) — ${OPEN}step-01-triage.md; first action should be flow-state-update --phase triaging`,
  triaging: `step 2 (worktree-create) — ${OPEN}step-02-worktree.md`,
  "worktree-create": `step 3 (plan) — ${OPEN}step-03-plan.md`,
  planning: `step 4 (approval) for feature intent, else step 5 (implement) — ${OPEN}step-04-approval.md or step-05-implement.md`,
  implementing: `step 5 (implement) — ${OPEN}step-05-implement.md`,
  "installing-skills": `step 6 (verify) — ${OPEN}step-06-verify.md`,
  verifying: `step 7 (ci-wait) — ${OPEN}step-07-ci-wait.md`,
  "ci-wait": `step 7 (ci-wait) — ${OPEN}step-07-ci-wait.md`,
  "ci-wait-pending": `step 7 (ci-wait) — ${OPEN}step-07-ci-wait.md, run flow-ci-check and branch on .status/.decision`,
  "browser-retry-pending": `step 9 (gate) — ${OPEN}step-09-gate.md, re-drive the open browser items via /flow-pr-review --resume-from 8c --browser-items, then flow-gate-decide`,
  "plan-review-pending": `step 3 (plan) — ${OPEN}step-03-plan.md, run flow-plan-review --check and branch on .status`,
  "epic-plan-review-pending":
    "/flow-epic-create step 4.5 — run flow-plan-review --check and branch on .status",
  reviewing: `step 8 (review) — ${OPEN}step-08-review.md`,
  gating: `step 10 (merge) — ${OPEN}step-10-merge.md`,
  merging: `step 10 → step 11 (finalize merge, run local follow-ups, then MERGED) — ${OPEN}step-10-merge.md, then step-11-follow-ups.md`,
};

export function nextStepLabel(phase: string): string {
  return (
    NEXT_STEP_BY_PHASE[phase] ?? "the next step in /flow-pipeline SKILL.md"
  );
}

export function buildReminder(phase: string, next: string): string[] {
  const pendingList = PENDING_PHASES.join(", ");
  return [
    `flow-stop-guard: phase=${phase}; the supervisor must continue to ${next} per /flow-pipeline SKILL.md.`,
    `Legitimate end-state phases are merged, gated, needs-human, cancelled, and the pending phases (${pendingList}); these are phase values, not commands.`,
    "To pause for the owner, run flow-gate-summary --status needs-human --reason <tag>.",
    "DO NOT END THE TURN — proceed to the next step now.",
  ];
}

export function buildStagnationReminder(
  phase: string,
  count: number,
): string[] {
  return [
    `flow-stop-guard: phase has not advanced for ${count} consecutive stops; phase=${phase}.`,
    "The supervisor must continue to the next step per /flow-pipeline SKILL.md, or, if blocked, pause for the owner with flow-gate-summary --status needs-human --reason <tag>.",
    "DO NOT END THE TURN — proceed to the next step now.",
  ];
}

async function defaultReadStdin(): Promise<string> {
  // Bun.stdin.text() reads stdin to EOF; on a TTY (no piped input) this
  // can hang, so the helper bails after a short wait. Claude Code always
  // pipes JSON when invoking a Stop hook, so the hang case is only hit
  // when a developer runs the helper by hand.
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let resolved = false;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    process.stdin.on("data", (c) => chunks.push(c as Uint8Array));
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
    setTimeout(finish, 250);
  });
}

if (import.meta.main) {
  run({
    readStdin: defaultReadStdin,
    flowSlugEnv: process.env.FLOW_SLUG,
    loadState: (slug) => readState(slug),
    writeErr: (s) => process.stderr.write(s),
    readTurn: (slug) => readTurnTracking(slug),
    writeTurn: (t) => writeTurnTracking(t),
    nowIso: defaultNowIso,
    dirtyEpicPaths: (repoRoot) => defaultDirtyEpicPaths({ repoRoot }),
    repoCommitState: (repoRoot) => defaultRepoCommitState({ repoRoot }),
    guardCapability: (repoRoot) => installedGuardCapability(repoRoot),
    rootOnBase: (repoRoot) => onBaseBranch(repoRoot, defaultGit),
    writePause: (state, outcome) => {
      try {
        return finalizePhase("needs-human", { slug: state.slug, outcome })
          .advanced;
      } catch {
        // The bound must hold even when the pause cannot be recorded.
        return false;
      }
    },
    writeOut: (s) => process.stdout.write(s),
    sweepOrphans: (worktree) => sweepBusyLeftovers(worktree),
    recordStops: (slug, n) => recordOrphanStops(slug, n),
    recordPause: (slug, phase, message) =>
      recordLastPause(slug, phase, message),
    recordReply: (slug, state, message) =>
      void recordPipelineReply({ slug, state, message, now: new Date() }),
    readGatePause: (slug, phase) => {
      const r = readLastPause(slug);
      return r && r.source === "gate" && r.phase === phase ? r : null;
    },
    consumeGatePause: (slug) => markPauseConsumed(slug),
    recordItems: (slug, items) => recordTurnEndItems(slug, items),
    observeRows: (slug, state) =>
      observeAndSave(slug, state, {
        gh: defaultObserveGh,
        read: (s) => readState(s),
        write: (s) => writeState(s),
      }),
    publishBadges: (s) => defaultPublishBadges(s),
    savePauseCheckpoint: (input) => ensurePauseCheckpoint(input),
    resolveKind: () => resolveKindAmbient(),
    readPriorPause: (slug) => readLastPause(slug),
  }).then((code) => process.exit(code));
}
