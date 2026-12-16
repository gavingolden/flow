/**
 * `flow feature <create|resume>` — the feature-pipeline verb, a mini-dispatcher
 * mirroring `flow epic`.
 *
 * `flow feature create <description>` — slugify, create a tmux window, write
 * initial state. The supervisor skill takes over from there. Does not
 * auto-attach by default; the user runs `flow attach <slug>` separately.
 *
 * `flow feature resume <name> [<name> ...]` — re-launch one or more crashed
 * supervisor sessions in their existing tmux windows (or recreate the window
 * if tmux died too) using the resume seed prompt. Refuses if there is no state
 * for `<name>` or if the existing pane has a live process. With >=2 names it
 * previews the list and confirms once (unless `-y/--yes`).
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { argsContainHelp, isHelpFlag, printVerbHelp } from "./help";
import { resolveRepoRoot } from "./repo-root";
import { slugify, isValidSlug } from "./slug";
import { startBackgroundWorktreeSweep } from "./worktree-sweep-launch";
import { confirmStdin } from "./confirm";
import {
  worktreeDirFor,
  MAX_SUFFIX_ATTEMPTS,
  releaseReservedWorktree,
  reserveWorktreeSlot,
} from "./worktree-slot";
import {
  createWindowVerified,
  respawnWindowVerified,
  windowExists,
  isPaneAlive,
  panePid,
  FLOW_SESSION,
  SEED_CORRUPTED_STDERR,
  setWindowEpic,
  setPaneKind,
  publishStateBadges,
  capturePaneBySlug,
  type VerifiedLaunchResult,
} from "./tmux";
import { detectTrustDialog, trustDialogSteps } from "./trust-dialog";
import { livenessOf, pidStartEpoch } from "./liveness";
import {
  readState,
  writeState,
  deleteState,
  requestFilePath,
  writeRequestFile,
  nowIso,
  EFFORT_LEVELS,
  type EffortLevel,
  MODEL_ALIASES,
  type ModelAlias,
  PHASE_MODEL_FLAGS,
  resolveStateKind,
  type PipelineState,
} from "./state";
import { recoveryCommandFor } from "./recovery-command";
import { collectEffortConfigWarnings } from "./efforts-config";
import {
  readDefaultModel,
  collectModelConfigWarnings,
  defaultReadConfigFile,
  cachedConfigRead,
  type ReadConfigFile,
} from "./models-config";
import {
  readLaunchDefaults,
  collectLaunchConfigWarnings,
  LAUNCH_CONFIG_KEYS,
} from "./launch-config";
import { sleepSync } from "./sleep";
import { withdrawPipelineGrant } from "./manager-grants";
import { repoNameForPath } from "./manager-scope";
import { sanitizeSeedLine } from "./seed-delivery";
import { appendLaunchRecord } from "./launch-log";
import { dim } from "./color";
import {
  GRANT_DENY_RULES,
  PLAYWRIGHT_INSTALL_DENY_RULES,
  FLOW_CREATE_ISSUE_ALLOW_RULES,
  FLOW_UI_LOGIN_ALLOW_RULES,
  SECRET_FILE_DENY_RULES,
} from "./secret-deny-rules";
import {
  FLOW_MERGE_ALLOW_RULE,
  FLOW_OVERRIDE_ALLOW_RULES,
  warnOnPersonalAskEntry,
} from "./merge-allow-rule";
import {
  FLOW_EXEC_REVIEW_ALLOW_RULES,
  FLOW_REVIEW_BG_ALLOW_RULES,
  FLOW_NARROW_ALLOW_RULES,
  FLOW_ROUTINE_ALLOW_RULES,
} from "./pipeline-allow-rules";
import {
  seedIngestConfirmsDelivery,
  seedIngestIsCorrupt,
  unverifiedSeedWarning,
} from "./seed-ingest";
import { withTestSemaphore, resolveLaunchConcurrency } from "./lock";
import {
  flowClaudeHome,
  flowLaunchSemDir,
  flowLaunchSettingsPath,
  installedHelperPath,
} from "./paths";
import { installBaseBranchGuard } from "./base-branch-guard";
import {
  AUTO_COMPACT_EXPECTED,
  parseAutoCompactWindow,
} from "./autocompact-window";
import {
  LEAN_FEATURES,
  leanSessionSettings,
  requestLinksGoogleFile,
  type LeanFeature,
} from "./lean-session-settings";
import {
  createOverlay,
  parseSkillsFrom,
  resumeOverlay,
  type OverlayLaunch,
} from "./feature-overlay";
import { pruneStaleOverlays } from "./skill-overlay";
import { resolveLauncherBackend, type LauncherId } from "./launcher-config";
import {
  isInteractiveTerminal,
  plainLaunch,
  plainResume,
  type PlainLaunchDeps,
} from "./launcher";
import type { LivenessDeps } from "./liveness";
import {
  pluginDirArgs,
  pluginBinPath,
  withPluginPath,
  scanPluginRoots,
} from "./plugin-root";

/**
 * Bounded retry budget for the verified window launch. A single transient
 * launch failure (e.g. a momentary tmux/claude hiccup) should self-heal, but
 * the loop must terminate — an unbounded retry would hang `flow feature create` forever
 * against a genuinely broken `claude` install.
 */
const WINDOW_CREATE_MAX_ATTEMPTS = 3;

/**
 * Increasing backoff (ms) between verified-launch retries: 1s → 2s → 4s. The
 * old flat 150ms landed all three retries inside the SAME degraded cold-start
 * window under concurrent load, so all three failed together; an increasing
 * schedule rides out a transient spike. Index `n-1` is the delay BEFORE
 * attempt `n` (attempts are 0-based); clamped so a future MAX_ATTEMPTS bump
 * never reads past the end.
 */
const WINDOW_CREATE_BACKOFF_MS = [1000, 2000, 4000];

export function backoffMsForAttempt(attempt: number): number {
  const idx = Math.min(
    Math.max(0, attempt - 1),
    WINDOW_CREATE_BACKOFF_MS.length - 1,
  );
  return WINDOW_CREATE_BACKOFF_MS[idx];
}

/**
 * Runs `launch` (a verified create or respawn) up to WINDOW_CREATE_MAX_ATTEMPTS
 * times with an increasing backoff between tries, returning the first
 * non-`failed` result (`started` / `launched-not-confirmed` are both success and
 * short-circuit the loop) or the last failure. Only a `failed` status retries.
 * `retrySleepMs` is the test seam: when 0 it disables real sleep entirely; when
 * undefined the per-attempt backoff schedule applies. `sleep` is the injectable
 * sleep fn (a spy in tests) so the schedule is assertable. The verified launcher
 * cleans up its own half-created window on `failed`, so an exhausted retry leaves
 * nothing behind.
 */
function launchWithRetry(
  launch: () => VerifiedLaunchResult,
  retrySleepMs?: number,
  sleep: (ms: number) => void = sleepSync,
): VerifiedLaunchResult & { attempts: number } {
  let last: VerifiedLaunchResult = { status: "failed", stderr: "" };
  let attempts = 0;
  for (let attempt = 0; attempt < WINDOW_CREATE_MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      const ms = retrySleepMs ?? backoffMsForAttempt(attempt);
      if (ms > 0) sleep(ms);
    }
    attempts = attempt + 1;
    last = launch();
    if (last.status !== "failed") return { ...last, attempts };
    // Deterministic corruption, not a transient tmux/claude hiccup — the seed
    // delivery mechanism itself mangled the prompt, so retrying resends the
    // exact same bytes through the same broken path. Fail fast rather than
    // burning the retry budget on a guaranteed-repeat failure.
    if (last.stderr === SEED_CORRUPTED_STDERR) return { ...last, attempts };
  }
  return { ...last, attempts };
}

/**
 * A `pipeline:<slug>` grant is keyed by slug alone, so one left by an earlier
 * pipeline must not cover this fresh launch. Runs once, before any state
 * write; a failure warns and never blocks the launch.
 */
function withdrawLeftoverGrant(
  slug: string,
  repo: string,
  home?: string,
): void {
  try {
    const r = withdrawPipelineGrant(slug, {
      repo: (prior) => prior ?? repoNameForPath(repo),
      reason: "slug-reused",
      now: new Date(),
      home,
    });
    if (r.removed) {
      console.error(
        `flow feature create: withdrew a leftover autonomy grant for '${slug}' from an earlier pipeline — re-grant with \`flow grant pipeline:${slug} --autonomy high\` if wanted.`,
      );
    }
    if (r.logError !== undefined) {
      console.error(
        `flow feature create: the grant withdrawal for '${slug}' was not logged (${r.logError}).`,
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      `flow feature create: could not withdraw a leftover autonomy grant for '${slug}' (${msg}); it will not apply to this pipeline — remove it with \`flow grant pipeline:${slug} --autonomy off\`.`,
    );
  }
}

export type FeatureOptions = {
  /** Manager-home override (test seam; defaults to ~/.flow/manager). */
  managerHome?: string;
  /** Override the cwd for the new window (default: process.cwd()). */
  cwd?: string;
  /**
   * Reserves the worktree folder at launch (test seam). Production uses
   * `reserveWorktreeSlot(slug, deriveWorktreePath(repo, slug), repo)`, which
   * creates the container and the empty folder so it exists when Claude starts.
   */
  reserveWorktree?: (
    slug: string,
    repo: string,
  ) => { branchName: string; worktreeDir: string };
  /** Starts the automatic worktree cleanup (test seam; default is the real detached starter). */
  startWorktreeSweep?: () => void;
  /** Override the command launched in the window. */
  command?: string[];
  /** Resume a crashed pipeline rather than start a new one. */
  resume?: boolean;
  /**
   * `--resume --force`: reclaim a live-but-idle pane in place instead of
   * refusing it. The epic orchestrator's autonomous-retry path sets this to
   * relaunch a halted feature whose `claude` pane is alive-but-idle
   * (needs-human / gated / CI-fail). This is a CLEAN lifecycle respawn owned by
   * the resume helper (the same `respawnWindowVerified` path the dead-pane
   * resume already uses) — NOT `send-keys` input injection. Absent ⇒ the
   * existing live-pane refusal stands.
   */
  force?: boolean;
  /** Override the state directory (test seam). */
  stateDir?: string;
  /**
   * Explicit pipeline slug from `--slug <value>`. When set, `runFresh` uses it
   * verbatim instead of deriving one via `slugify(description)`, and keeps the
   * `windowExists` hard-fail on collision (an explicit slug is a caller's
   * assertion of a unique id — see runFresh). Set ONLY by `runCreateCli`;
   * `runResume` is unaffected. Absent ⇒ derive + auto-disambiguate.
   */
  slug?: string;
  /**
   * Explicit epic membership from `--epic <epic-slug>/<feature-id>`. Set by
   * `flow epic launch` (via `bin/lib/epic-launch.ts`'s auto-appended argv) or
   * directly by a human launching an epic feature manually. Persisted
   * verbatim onto `PipelineState.epic`; `/flow-pipeline` step 3 reads it to
   * thread an `EPIC:` marker into the discovery spawn prompt.
   */
  epic?: { slug: string; featureId: string };
  /**
   * Injectable `~/.flow/config.json` reader (test seam only). Threaded into
   * `readDefaultModel` / `collectModelConfigWarnings` so the launch-time
   * `models.default` resolution can be exercised without touching the real
   * config. Production uses the module default (reads via flowConfigPath()).
   */
  readConfig?: ReadConfigFile;
  /**
   * Tri-state: `false` persists `autoMerge: false` so the supervisor stops
   * at gated (set via `--no-auto-merge`); `true` forces `autoMerge` on (set
   * via `--auto-merge`, overriding a `launch.autoMerge: false` config
   * default); absent lets `launch.autoMerge` config or the built-in default
   * (auto-detect ON) supply it.
   */
  autoMerge?: boolean;
  /**
   * Tri-state: `true` persists `waitForCopilot: true` so flow-ci-wait waits
   * the full 10-min Copilot timeout (set via `--wait-for-copilot`); `false`
   * forces it off (set via `--no-wait-for-copilot`, overriding a
   * `launch.waitForCopilot: true` config default); absent lets
   * `launch.waitForCopilot` config or the built-in default (auto-detect
   * skips) supply it.
   */
  waitForCopilot?: boolean;
  /**
   * Tri-state: `true` persists `forceResearch: true` so discovery Step 1.5
   * forces the web-grounded research pre-check on, bypassing the relevance
   * gate and the research.discovery config opt-in (set via `--research`);
   * `false` forces it off (set via `--no-research`, overriding a
   * `launch.forceResearch: true` config default); absent lets
   * `launch.forceResearch` config or the built-in default (not forced)
   * supply it.
   */
  forceResearch?: boolean;
  /**
   * Persist the per-run intent-interview override (`force` | `skip`), set
   * via `flow feature create --interview` / `--no-interview`. Mutually
   * exclusive; absent when neither flag was passed, in which case the
   * trigger falls back to the `interview-playbook.md` judgment gate and
   * `config.json`'s `launch.interviewMode`.
   */
  interviewMode?: "force" | "skip";
  /**
   * Persist the tri-state Copilot-review opt-in (`auto` | `always` |
   * `never`). Omitted when absent (absent ≡ `auto`).
   */
  copilotReview?: "auto" | "always" | "never";
  /**
   * Persist the Claude Code reasoning-effort level. Threaded into the
   * launch argv as `--effort <level>` before the prompt. Omitted when
   * absent (no `--effort` flag passed to claude).
   */
  effort?: EffortLevel;
  /**
   * `claude --autocompact` size for the pipeline's session, from
   * `--autocompact <size>`. Wins over `launch.autoCompactWindow`; with neither,
   * no `--autocompact` is passed.
   */
  autoCompactWindow?: string;
  /**
   * Persist the Claude Code model alias. Threaded into the launch argv as
   * `--model <alias>` before the prompt (and before `--effort`). Omitted when
   * absent (no `--model` flag passed to claude — Claude's default applies).
   */
  model?: ModelAlias;
  /**
   * Per-phase model overrides, set via `flow feature create --model-<phase>
   * <alias>`. Each is persisted onto the matching `PipelineState.model*` field
   * and consumed by the supervisor at its named Task-spawn site — NOT threaded
   * into the launch argv (only the session `--model` reaches claude at launch).
   * Omitted when absent (absent ≡ the phase inherits the session model, with the
   * scout/coder exceptions documented at their spawn sites).
   */
  modelPlanning?: ModelAlias;
  modelImplement?: ModelAlias;
  modelReview?: ModelAlias;
  modelFixApplier?: ModelAlias;
  modelConsolidator?: ModelAlias;
  modelMergeResolver?: ModelAlias;
  /**
   * Backoff (ms) between bounded window-launch retries. Test seam only — when 0
   * it disables real sleep entirely (the orphan-repro harness passes 0 so its
   * N>=20 loop accrues no sleep); when undefined the increasing backoff schedule
   * (WINDOW_CREATE_BACKOFF_MS) applies.
   */
  retrySleepMs?: number;
  /**
   * Injectable sleep fn for the retry backoff. Test seam only (a spy that
   * asserts the 1s→2s→4s schedule without real sleeping); production uses the
   * spawn-free `sleepSync` default.
   */
  retrySleep?: (ms: number) => void;
  /**
   * Acquire timeout (ms) for the host-wide launch-concurrency semaphore. Test
   * seam only — production uses `withTestSemaphore`'s long default; the
   * fail-open test passes a short value so an over-subscribed cap proceeds fast.
   */
  launchSemTimeoutMs?: number;
  /**
   * Launch-breadcrumb log path override (test seam only). Production
   * defaults to ~/.flow/logs/launch.jsonl inside `appendLaunchRecord`.
   */
  launchLogPath?: string;
  /**
   * Path to the flow-scoped `claude --settings` file the launch argv references
   * and `ensureLaunchSettings` writes. Test seam only — production uses
   * flowLaunchSettingsPath(); tests point it at a temp file to avoid touching
   * the real ~/.flow and to assert the argv path.
   */
  launchSettingsPath?: string;
  /**
   * Explicit launcher backend from `--tmux` / `--no-tmux`. Wins over the
   * pipeline's recorded `state.launcher` (resume) and the config `launcher`
   * key. Absent ⇒ state > config > default-plain precedence.
   */
  launcher?: LauncherId;
  /** tmux-on-PATH probe seam for launcher resolution (test only). */
  tmuxOnPath?: () => boolean;
  /** Plain-backend deps seam (spawn/isTTY/liveness — test only). */
  plainDeps?: PlainLaunchDeps & { liveness?: LivenessDeps };
  /**
   * Plugin-root scanner seam threaded into `claudeArgv`/`launchArgv` (both
   * backends' `--plugin-dir` argv AND the tmux backend's `env` PATH prefix).
   * Defaults to the real `scanPluginRoots` (`flowClaudeHomeSkillsDir()`) —
   * tests override so a fixture never scans the developer's real
   * `~/.flow/claude-home`.
   */
  pluginRootsScan?: () => string[];
  /**
   * `--skills-from <checkout>`: run this pipeline's supervisor on a private
   * real-file copy of that checkout's skills and agents (already validated by
   * `runCreateCli`). Absent ⇒ a flow-self launch copies the canonical checkout
   * automatically; any other repo launches on the shared install.
   */
  skillsFrom?: string;
  /** Private-copy root (test seam). Defaults to `flowOverlaysDir()`. */
  overlaysDir?: string;
  /** Canonical flow checkout for the flow-self predicate (test seam). */
  flowCanonicalRoot?: string;
  /** Environment whose `FLOW_NOTIFY` is forwarded into the tmux window (test seam). Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
};

export function runNew(
  input: string,
  options: FeatureOptions = {},
): number | Promise<number> {
  if (options.resume) return runResume(input, options);
  return runFresh(input, options);
}

/**
 * CLI shim for `bin/flow`'s `feature` verb — a mini-dispatcher mirroring
 * `runEpicCli`. Guards the verb-position help flag first (`flow feature
 * --help`), then dispatches on the subcommand: `create` (fresh launch) and
 * `resume` (re-launch crashed pipelines). A verb-position help flag must fire
 * ONLY at the verb position — using `argsContainHelp(args)` here would also
 * match a subcommand-level `flow feature create --help` and wrongly print the
 * verb help; instead that falls through to the subcommand's own help guard.
 */
export function runFeatureCli(
  args: string[],
  options: FeatureOptions = {},
): number | Promise<number> {
  if (isHelpFlag(args[0])) {
    printVerbHelp("feature");
    return 0;
  }
  const sub = args[0];
  switch (sub) {
    case "create":
      return runCreateCli(args.slice(1), options);
    case "resume":
      return runResumeCli(args.slice(1), options);
    case undefined:
      console.error("flow feature: a subcommand is required (create|resume).");
      console.error("usage: flow feature <create|resume>");
      return 2;
    default:
      console.error(`flow feature: unknown feature subcommand: ${sub}`);
      console.error("usage: flow feature <create|resume>");
      return 2;
  }
}

/**
 * `flow feature resume <name> [<name> ...]` — re-launch one or more crashed
 * pipelines. Intercepts --help before any side-effect; a single slug routes
 * straight through the byte-identical single-slug path (no preview), two or
 * more slugs preview the list and confirm once (unless -y/--yes).
 */
function runResumeCli(
  rest: string[],
  options: FeatureOptions = {},
): number | Promise<number> {
  if (argsContainHelp(rest)) {
    printVerbHelp("feature");
    return 0;
  }
  // Detect the bypass flag for the multi-slug preview. Strip --yes/-y (and any
  // stray flags) from the positional list; the remainder is the de-duplicated
  // slug list.
  const yes = rest.includes("--yes") || rest.includes("-y");
  // `--force` reclaims a live-but-idle pane in place (the epic orchestrator's
  // autonomous-retry path). It's stripped from the slug list by the
  // `!a.startsWith("-")` filter below; detect it here to thread into options.
  const force = rest.includes("--force");
  // --tmux / --no-tmux: per-run launcher override, mutually exclusive.
  // Validated before any side-effect, mirroring runCreateCli.
  const wantTmux = rest.includes("--tmux");
  const wantNoTmux = rest.includes("--no-tmux");
  if (wantTmux && wantNoTmux) {
    console.error(
      "flow feature resume: --tmux and --no-tmux are mutually exclusive.",
    );
    return 1;
  }
  const launcher: LauncherId | undefined = wantTmux
    ? "tmux"
    : wantNoTmux
      ? "plain"
      : options.launcher;
  const slugs = rest.filter(
    (a) => a !== "--yes" && a !== "-y" && !a.startsWith("-"),
  );
  const seen = new Set<string>();
  const deduped = slugs.filter((s) => !seen.has(s) && seen.add(s));
  if (deduped.length === 0) {
    console.error("flow feature resume: <name> is required.");
    console.error("usage: flow feature resume <name> [<name> ...]");
    return 1;
  }
  // Single-slug resume routes straight through the UNCHANGED single-slug
  // path — no preview, no confirm — so its output stays byte-identical.
  if (deduped.length === 1) {
    return runNew(deduped[0], { ...options, resume: true, force, launcher });
  }
  // Two or more slugs each spawn a Claude Code session: preview the count +
  // names and confirm once (unless --yes) before launching anything.
  if (!yes) {
    console.log(`will resume ${deduped.length} pipeline(s):`);
    for (const slug of deduped) console.log(`  ${slug}`);
    if (!confirmStdin("proceed?")) {
      console.log(dim("flow feature resume: aborted — nothing resumed"));
      return 0;
    }
  }
  // Sequential launch (never concurrent) so tmux window creation stays
  // deterministic; per-slug validation/refusal is inherited from runResume.
  // A plain-backend resume returns a Promise (the foreground child's exit is
  // awaited); the step recursion sequences those without forcing the all-sync
  // tmux path onto a Promise return.
  let failed = 0;
  const iter = deduped[Symbol.iterator]();
  const step = (): number | Promise<number> => {
    const next = iter.next();
    if (next.done) return failed > 0 ? 1 : 0;
    const r = runNew(next.value, { ...options, resume: true, force, launcher });
    if (typeof r === "number") {
      if (r !== 0) failed += 1;
      return step();
    }
    return r.then((code) => {
      if (code !== 0) failed += 1;
      return step();
    });
  };
  return step();
}

/**
 * `flow feature create <description>` — fresh launch. Intercepts --help before
 * any side-effect (slug computation, tmux window create, state file write),
 * parses + enum-validates the value flags, then dispatches to `runNew`.
 */
function runCreateCli(
  args: string[],
  options: FeatureOptions = {},
): number | Promise<number> {
  if (argsContainHelp(args)) {
    printVerbHelp("feature");
    return 0;
  }
  // --auto-merge / --no-auto-merge: tri-state per-run override, mutually
  // exclusive, mirroring --interview / --no-interview below. `flag > config
  // > built-in` — the config fallback is resolved later, in runFresh.
  const wantAutoMerge = args.includes("--auto-merge");
  const wantNoAutoMerge = args.includes("--no-auto-merge");
  if (wantAutoMerge && wantNoAutoMerge) {
    console.error(
      "flow feature create: --auto-merge and --no-auto-merge are mutually exclusive.",
    );
    return 1;
  }
  const autoMerge: boolean | undefined = wantAutoMerge
    ? true
    : wantNoAutoMerge
      ? false
      : options.autoMerge;

  // --wait-for-copilot / --no-wait-for-copilot: tri-state per-run override,
  // mutually exclusive.
  const wantWaitForCopilot = args.includes("--wait-for-copilot");
  const wantNoWaitForCopilot = args.includes("--no-wait-for-copilot");
  if (wantWaitForCopilot && wantNoWaitForCopilot) {
    console.error(
      "flow feature create: --wait-for-copilot and --no-wait-for-copilot are mutually exclusive.",
    );
    return 1;
  }
  const waitForCopilot: boolean | undefined = wantWaitForCopilot
    ? true
    : wantNoWaitForCopilot
      ? false
      : options.waitForCopilot;

  // --research / --no-research: tri-state per-run override, mutually
  // exclusive.
  const wantResearch = args.includes("--research");
  const wantNoResearch = args.includes("--no-research");
  if (wantResearch && wantNoResearch) {
    console.error(
      "flow feature create: --research and --no-research are mutually exclusive.",
    );
    return 1;
  }
  const forceResearch: boolean | undefined = wantResearch
    ? true
    : wantNoResearch
      ? false
      : options.forceResearch;

  // --interview / --no-interview: per-run intent-interview override,
  // mutually exclusive, mirroring --tmux / --no-tmux below.
  const wantInterview = args.includes("--interview");
  const wantNoInterview = args.includes("--no-interview");
  if (wantInterview && wantNoInterview) {
    console.error(
      "flow feature create: --interview and --no-interview are mutually exclusive.",
    );
    return 1;
  }
  const interviewMode: "force" | "skip" | undefined = wantInterview
    ? "force"
    : wantNoInterview
      ? "skip"
      : options.interviewMode;

  // --tmux / --no-tmux: per-run launcher override, mutually exclusive.
  // Validated here, before any side-effect (slug, state write), mirroring
  // --slug's validate-before-state discipline.
  const wantTmux = args.includes("--tmux");
  const wantNoTmux = args.includes("--no-tmux");
  if (wantTmux && wantNoTmux) {
    console.error(
      "flow feature create: --tmux and --no-tmux are mutually exclusive.",
    );
    return 1;
  }
  const launcher: LauncherId | undefined = wantTmux
    ? "tmux"
    : wantNoTmux
      ? "plain"
      : options.launcher;

  // --copilot-review <auto|always|never> is a VALUE flag. Validate the enum
  // here, before any side-effect (slug, tmux, writeState), so an invalid
  // value exits non-zero and writes no state. The flag + its value token are
  // both stripped from the description args.
  const COPILOT_REVIEW_VALUES = ["auto", "always", "never"] as const;
  let copilotReview: "auto" | "always" | "never" | undefined;
  const crIdx = args.indexOf("--copilot-review");
  if (crIdx >= 0) {
    const value = args[crIdx + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error("flow feature create: --copilot-review requires a value.");
      console.error("  expected one of: auto, always, never");
      return 1;
    }
    if (!(COPILOT_REVIEW_VALUES as readonly string[]).includes(value)) {
      console.error(
        `flow feature create: invalid --copilot-review value '${value}'.`,
      );
      console.error("  expected one of: auto, always, never");
      return 1;
    }
    copilotReview = value as "auto" | "always" | "never";
  }
  const crValueToken = crIdx >= 0 ? args[crIdx + 1] : undefined;

  // --effort <low|medium|high|xhigh|max> is a VALUE flag mirroring
  // --copilot-review. Validate the enum here, before any side-effect, so an
  // invalid value exits non-zero and writes no state. The flag + its value
  // token are both stripped from the description args.
  let effort: EffortLevel | undefined;
  const effortIdx = args.indexOf("--effort");
  if (effortIdx >= 0) {
    const value = args[effortIdx + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error("flow feature create: --effort requires a value.");
      console.error("  expected one of: low, medium, high, xhigh, max");
      return 1;
    }
    if (!(EFFORT_LEVELS as readonly string[]).includes(value)) {
      console.error(`flow feature create: invalid --effort value '${value}'.`);
      console.error("  expected one of: low, medium, high, xhigh, max");
      return 1;
    }
    effort = value as EffortLevel;
  }
  const effortValueToken = effortIdx >= 0 ? args[effortIdx + 1] : undefined;

  // --autocompact <size> mirrors --effort: a missing value and a refused one
  // each exit 1 before any side-effect, so no state is written.
  let autoCompactWindow: string | undefined;
  const autoCompactIdx = args.indexOf("--autocompact");
  if (autoCompactIdx >= 0) {
    const value = args[autoCompactIdx + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error("flow feature create: --autocompact requires a value.");
      console.error(`  expected: ${AUTO_COMPACT_EXPECTED}`);
      return 1;
    }
    autoCompactWindow = parseAutoCompactWindow(value);
    if (autoCompactWindow === undefined) {
      console.error(
        `flow feature create: invalid --autocompact value '${value}'.`,
      );
      console.error(`  expected: ${AUTO_COMPACT_EXPECTED}`);
      return 1;
    }
  }
  const autoCompactValueToken =
    autoCompactIdx >= 0 ? args[autoCompactIdx + 1] : undefined;

  // --model <opus|haiku|sonnet|fable> is a VALUE flag mirroring --effort.
  // Validate the enum here, before any side-effect, so an invalid value exits
  // non-zero and writes no state. The flag + its value token are both stripped
  // from the description args.
  let model: ModelAlias | undefined;
  const modelIdx = args.indexOf("--model");
  if (modelIdx >= 0) {
    const value = args[modelIdx + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error("flow feature create: --model requires a value.");
      console.error("  expected one of: opus, haiku, sonnet, fable");
      return 1;
    }
    if (!(MODEL_ALIASES as readonly string[]).includes(value)) {
      console.error(`flow feature create: invalid --model value '${value}'.`);
      console.error("  expected one of: opus, haiku, sonnet, fable");
      return 1;
    }
    model = value as ModelAlias;
  }
  const modelValueToken = modelIdx >= 0 ? args[modelIdx + 1] : undefined;

  // --slug <value> is a VALUE flag mirroring --effort/--model. Validate the
  // slug SHAPE here (via isValidSlug — not slugify round-trip, which caps at 5
  // tokens/40 chars and would reject a legitimately longer explicit slug),
  // before any side-effect, so a malformed value exits non-zero and writes no
  // state. The flag + its value token are both stripped from the description.
  let slug: string | undefined;
  const slugIdx = args.indexOf("--slug");
  if (slugIdx >= 0) {
    const value = args[slugIdx + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error(
        "flow feature create: invalid --slug — a value is required.",
      );
      console.error("  expected a lowercase kebab slug, e.g. my-explicit-slug");
      return 1;
    }
    if (!isValidSlug(value)) {
      console.error(`flow feature create: invalid --slug value '${value}'.`);
      console.error(
        "  expected lowercase kebab-case (a-z, 0-9, single hyphens), max 60 chars",
      );
      return 1;
    }
    slug = value;
  }
  const slugValueToken = slugIdx >= 0 ? args[slugIdx + 1] : undefined;

  // --epic <epic-slug>/<feature-id> is a VALUE flag mirroring --slug: a single
  // slash-separated token keeps the strip-from-description logic identical.
  // Validate BEFORE any side-effect (slug half via isValidSlug, id half
  // non-empty, exactly one `/` separator) — mirroring --slug's
  // validate-before-state discipline exactly; invalid ⇒ exit 1, no state
  // write. `flow epic launch` passes this automatically (bin/lib/epic-launch.ts);
  // a human can also pass it directly for a manually launched epic feature.
  let epic: { slug: string; featureId: string } | undefined;
  const epicIdx = args.indexOf("--epic");
  if (epicIdx >= 0) {
    const value = args[epicIdx + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error(
        "flow feature create: invalid --epic — a value is required.",
      );
      console.error(
        "  expected <epic-slug>/<feature-id>, e.g. my-epic/feature-a",
      );
      return 1;
    }
    const parts = value.split("/");
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      console.error(`flow feature create: invalid --epic value '${value}'.`);
      console.error(
        "  expected exactly one '/' separator: <epic-slug>/<feature-id>",
      );
      return 1;
    }
    const [epicSlugPart, featureIdPart] = parts;
    if (!isValidSlug(epicSlugPart)) {
      console.error(
        `flow feature create: invalid --epic slug '${epicSlugPart}'.`,
      );
      console.error(
        "  expected lowercase kebab-case (a-z, 0-9, single hyphens), max 60 chars",
      );
      return 1;
    }
    epic = { slug: epicSlugPart, featureId: featureIdPart };
  }
  const epicValueToken = epicIdx >= 0 ? args[epicIdx + 1] : undefined;

  // --skills-from <checkout> is a VALUE flag: validate before any side-effect
  // (invalid ⇒ exit 1, no state write) and strip flag+value from the description.
  const skills = parseSkillsFrom(args, options.cwd ?? process.cwd());
  if (skills.error) {
    console.error(`flow feature create: ${skills.error}`);
    return 1;
  }
  const skillsIdx = args.indexOf("--skills-from");
  const skillsValueToken = skillsIdx >= 0 ? args[skillsIdx + 1] : undefined;

  // --model-<phase> value flags (planning / implement / review / verify /
  // fix-applier / consolidator / merge-resolver), each mirroring --model:
  // enum-validate here before any side-effect (invalid ⇒ exit 1, no state
  // write), and strip flag+value from the description. Unlike --model, these
  // are NOT threaded into the launch argv — they persist onto PipelineState
  // for the supervisor to resolve at each named Task-spawn site. Any subset
  // may be passed. PHASE_MODEL_FLAGS is state.ts's single source of truth,
  // so a new phase flag is added in exactly one place.
  const phaseModels: Partial<Record<string, ModelAlias>> = {};
  const phaseModelValueTokens = new Map<string, string | undefined>();
  for (const { flag, field } of PHASE_MODEL_FLAGS) {
    const idx = args.indexOf(flag);
    if (idx < 0) continue;
    const value = args[idx + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error(`flow feature create: ${flag} requires a value.`);
      console.error("  expected one of: opus, haiku, sonnet, fable");
      return 1;
    }
    if (!(MODEL_ALIASES as readonly string[]).includes(value)) {
      console.error(`flow feature create: invalid ${flag} value '${value}'.`);
      console.error("  expected one of: opus, haiku, sonnet, fable");
      return 1;
    }
    phaseModels[field] = value as ModelAlias;
    phaseModelValueTokens.set(flag, value);
  }

  // Drop a leading `--` end-of-options sentinel so descriptions written
  // with `flow feature create -- fix the -h crash` round-trip without the literal
  // `--` token. Pairs with `argsContainHelp`'s POSIX `--` stop semantics.
  const ddIdx = args.indexOf("--");
  const descriptionArgs =
    ddIdx >= 0 ? [...args.slice(0, ddIdx), ...args.slice(ddIdx + 1)] : args;
  let skipNext = false;
  const description = descriptionArgs
    .filter((a) => {
      if (skipNext) {
        skipNext = false;
        return false;
      }
      if (a === "--copilot-review") {
        // Strip the flag and mark its value token for removal too.
        skipNext = crValueToken !== undefined && !crValueToken.startsWith("--");
        return false;
      }
      if (a === "--effort") {
        // Strip the flag and mark its value token for removal too.
        skipNext =
          effortValueToken !== undefined && !effortValueToken.startsWith("--");
        return false;
      }
      if (a === "--autocompact") {
        skipNext =
          autoCompactValueToken !== undefined &&
          !autoCompactValueToken.startsWith("--");
        return false;
      }
      if (a === "--model") {
        // Strip the flag and mark its value token for removal too.
        skipNext =
          modelValueToken !== undefined && !modelValueToken.startsWith("--");
        return false;
      }
      if (a === "--slug") {
        // Strip the flag and mark its value token for removal too.
        skipNext =
          slugValueToken !== undefined && !slugValueToken.startsWith("--");
        return false;
      }
      if (a === "--epic") {
        // Strip the flag and mark its value token for removal too.
        skipNext =
          epicValueToken !== undefined && !epicValueToken.startsWith("--");
        return false;
      }
      if (a === "--skills-from") {
        skipNext =
          skillsValueToken !== undefined && !skillsValueToken.startsWith("--");
        return false;
      }
      if (phaseModelValueTokens.has(a)) {
        // A --model-<phase> flag: strip it and its value token.
        const vt = phaseModelValueTokens.get(a);
        skipNext = vt !== undefined && !vt.startsWith("--");
        return false;
      }
      return (
        a !== "--auto-merge" &&
        a !== "--no-auto-merge" &&
        a !== "--wait-for-copilot" &&
        a !== "--no-wait-for-copilot" &&
        a !== "--research" &&
        a !== "--no-research" &&
        a !== "--tmux" &&
        a !== "--no-tmux" &&
        a !== "--interview" &&
        a !== "--no-interview"
      );
    })
    .join(" ");
  return runNew(description, {
    ...options,
    launcher,
    autoMerge,
    waitForCopilot,
    forceResearch,
    interviewMode,
    copilotReview,
    effort,
    autoCompactWindow,
    model,
    slug,
    epic,
    skillsFrom: skills.skillsFrom ?? options.skillsFrom,
    ...phaseModels,
  });
}

function runFresh(
  description: string,
  options: FeatureOptions,
): number | Promise<number> {
  if (!description || description.trim() === "") {
    console.error("flow feature create: description is required.");
    console.error(
      "usage: flow feature create [--auto-merge | --no-auto-merge] [--wait-for-copilot | --no-wait-for-copilot] [--research | --no-research] [--interview | --no-interview] [--copilot-review <auto|always|never>] [--effort <low|medium|high|xhigh|max>] [--autocompact <size>] [--model <opus|haiku|sonnet|fable>] [--model-planning|--model-implement|--model-review|--model-fix-applier|--model-consolidator|--model-merge-resolver <alias>] [--slug <slug>] [--epic <epic-slug>/<feature-id>] [--skills-from <checkout>] <description>",
    );
    return 1;
  }

  (options.startWorktreeSweep ?? startBackgroundWorktreeSweep)();

  // Resolve the final slug BEFORE any state write so the persist-then-verify-
  // then-delete-on-failure no-orphan ordering below writes exactly one file for
  // it. An explicit --slug is used verbatim and still hard-fails on collision (a
  // caller asserting a unique id wants that error surfaced, not papered over). A
  // derived slug auto-disambiguates: a collided slugify(...) mints the first
  // free -2/-3/… suffix instead of crashing.
  let slug: string;
  if (options.slug) {
    slug = options.slug;
    // Dual window+state collision check, mirroring the derived path's
    // `firstAvailableSlug`: an explicit `--slug` still hard-fails (never
    // auto-suffixes), but must also reject a slug whose tmux window died while
    // its `<slug>.json` state survives — otherwise the launch closure's
    // `writeState(phase:"starting")` below would silently clobber a
    // crashed-but-recorded pipeline's `phase`/`pr`.
    const existingState = readState(slug, options.stateDir);
    if (windowExists(slug) || existingState != null) {
      const hint = collisionHint(existingState);
      if (hint === "attach") {
        console.error(
          `flow feature create: pipeline '${slug}' already exists and is still running.`,
        );
        console.error(
          `  attach with \`flow attach ${slug}\`, or pick a different --slug.`,
        );
      } else if (hint === "resume") {
        console.error(
          `flow feature create: pipeline '${slug}' already exists but isn't running.`,
        );
        console.error(
          `  resume it with \`flow feature resume ${slug}\`, or pick a different --slug.`,
        );
      } else {
        // Unknown liveness (no state, or an old-format state file predating
        // `pid`/`procStartedAt`) — today's exact message, unchanged.
        console.error(
          `flow feature create: pipeline '${slug}' already exists (window or recorded state).`,
        );
        console.error(
          `  attach with \`flow attach ${slug}\`, resume with \`flow feature resume ${slug}\`,`,
        );
        console.error("  or pick a different --slug.");
      }
      return 1;
    }
  } else {
    const derived = slugify(description);
    if (!derived) {
      console.error(
        `flow feature create: '${description}' produces an empty slug.`,
      );
      return 1;
    }
    const available = firstAvailableSlug(derived, options.stateDir);
    if (available == null) {
      console.error(
        `flow feature create: no available slug after ${MAX_SUFFIX_ATTEMPTS} attempts starting from '${derived}'.`,
      );
      console.error(
        "  clean up stale pipelines with `flow ls` / `flow done`, or pass an explicit --slug.",
      );
      return 1;
    }
    slug = available;
    if (slug !== derived) {
      // Stderr ONLY — the stdout first line must stay the raw `flow:<slug>`
      // contract token parsed by epic-launch.ts:parseMintedSlug.
      console.error(
        `flow feature create: slug '${derived}' in use; using '${slug}'`,
      );
    }
  }

  const cwd = options.cwd ?? process.cwd();
  const repo = resolveRepoRoot(cwd);
  if (!repo) {
    console.error(
      `flow feature create: ${cwd} is not inside a git repository.`,
    );
    return 1;
  }

  // Reserve the worktree folder BEFORE anything is written, so a no-slot
  // failure aborts cleanly and the folder exists when Claude starts (a
  // non-existent --add-dir path is dropped at launch). Step 2's
  // flow-new-worktree fills this folder via state.reservedWorktree.
  let worktree: string;
  try {
    worktree = (
      options.reserveWorktree ??
      ((s, r) => reserveWorktreeSlot(s, deriveWorktreePath(r, s), r))
    )(slug, repo).worktreeDir;
  } catch (err) {
    console.error(
      `flow feature create: could not reserve a worktree folder: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 1;
  }

  // Mechanical base-branch guard: install the env-gated pre-commit hook on the
  // main repo (best-effort, idempotent) so a future supervisor bug cannot land
  // pipeline work directly on the base branch. The hook is inert outside a flow
  // session, and a guard-install hiccup must never abort the launch.
  try {
    installBaseBranchGuard(repo);
  } catch (err) {
    console.error(
      dim(
        `flow feature create: could not install base-branch guard: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }

  // Lazy prune of dead pipelines' private skill copies (cheap no-op when the
  // overlays dir is absent), with the SAME stateDir this launch reads.
  // A caller-injected stateDir with the default (host-wide) overlays dir would
  // read every real overlay as a dead pipeline, so skip rather than prune.
  try {
    if (!options.stateDir || options.overlaysDir) {
      pruneStaleOverlays({
        overlaysDir: options.overlaysDir,
        stateDir: options.stateDir,
      });
    }
  } catch (err) {
    console.error(
      dim(
        `flow feature create: could not prune stale skill copies: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }
  // A flow-self repo or an explicit --skills-from runs its supervisor on a
  // private copy; every other launch keeps the shared roots byte-for-byte.
  let overlay: OverlayLaunch | null;
  try {
    overlay = createOverlay({
      slug,
      repo,
      skillsFrom: options.skillsFrom,
      overlaysDir: options.overlaysDir,
      flowCanonicalRoot: options.flowCanonicalRoot,
      sharedRoots: (options.pluginRootsScan ?? scanPluginRoots)(),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (options.skillsFrom) {
      releaseReservedWorktree(worktree);
      console.error(
        `flow feature create: could not build the private skill copy: ${reason} — nothing was started; fix that and re-run.`,
      );
      return 1;
    }
    // The automatic flow-self copy holds main's skills anyway, so launching on
    // the shared install hides nothing; only resume/reload isolation is lost.
    console.error(
      `flow feature create: WARNING: private skill copy unavailable (${reason}) — launching on the shared skills; resuming will not pick up this branch's skill edits.`,
    );
    overlay = null;
  }

  // No state file records the reservation until the launch writes `starting`,
  // so a throw from here to that write would leak the empty folder (nothing
  // for `flow done` or the orphan reaper to find) and push a retry to `-2`.
  let seed: string;
  try {
    seed = flowPipelineSeed(slug, description, options.stateDir);
    // Write the request file BEFORE the launcher dispatch below, so BOTH
    // backends (plain, the default, dispatches a few lines down; tmux inside
    // the `launch` closure further below) find it in place — the seed only
    // carries a REQUEST_FILE pointer, never the verbatim text.
    writeRequestFile(slug, description, options.stateDir);
  } catch (err) {
    releaseReservedWorktree(worktree);
    throw err;
  }

  // Read + parse `~/.flow/config.json` at most once for this launch and
  // share it across every reader below (models.default, launch.<key>
  // warnings/defaults, and the launcher-backend config fallback) —
  // otherwise each of `defaultReadConfigFile`'s callers re-reads/re-parses
  // the same file independently.
  const readConfig: ReadConfigFile = cachedConfigRead(
    options.readConfig ?? defaultReadConfigFile,
  );

  // Whole-session model, resolved at launch: the --model flag wins over the
  // config `models.default`; absent both, no --model reaches claude (its
  // default applies). Best-effort-warn on any present-but-invalid models.*
  // config value, then fall back — mirrors ensureLaunchSettings' non-fatal
  // warn pattern.
  for (const w of collectModelConfigWarnings(readConfig)) {
    console.error(dim(`flow feature create: ${w}`));
  }
  for (const w of collectEffortConfigWarnings(readConfig)) {
    console.error(dim(`flow feature create: ${w}`));
  }
  const sessionModel = options.model ?? readDefaultModel(readConfig);

  // Launch-time behaviour defaults, resolved ONCE here (never at a
  // consumer's point-of-use): explicit CLI flag > `launch.<key>` config >
  // built-in default. Resolving once and persisting onto state means a
  // config edit made after this pipeline launches can never change its
  // already-running behaviour (excluded-alternatives: use-time reads).
  for (const w of collectLaunchConfigWarnings(readConfig)) {
    console.error(dim(`flow feature create: ${w}`));
  }
  const launchDefaults = readLaunchDefaults(readConfig);
  const resolvedEffort = options.effort ?? launchDefaults.effort;
  const resolvedAutoMerge = options.autoMerge ?? launchDefaults.autoMerge;
  const resolvedWaitForCopilot =
    options.waitForCopilot ?? launchDefaults.waitForCopilot;
  const resolvedForceResearch =
    options.forceResearch ?? launchDefaults.forceResearch;
  const resolvedInterviewMode =
    options.interviewMode ?? launchDefaults.interviewMode;
  const resolvedAutoCompactWindow =
    options.autoCompactWindow ?? launchDefaults.autoCompactWindow;
  // The switch list is resolved once here and saved on the pipeline; a request
  // that links a Google Docs or Drive file keeps `connectors` on, since only
  // that feature can open the file.
  let disabled: LeanFeature[] = [
    ...(launchDefaults.disabledFeatures ?? LEAN_FEATURES),
  ];
  if (disabled.includes("connectors") && requestLinksGoogleFile(description)) {
    disabled = disabled.filter((f) => f !== "connectors");
    console.error(
      "flow feature create: kept connectors on for this pipeline — the request links a Google Docs or Drive file",
    );
  }
  const settingsPath = launchSettingsPathFor(options, disabled);
  const launchKnobs = {
    disabled,
    autoCompactWindow: resolvedAutoCompactWindow,
  };

  // Provenance: print ONLY the keys where config actually supplied the
  // resolved value (i.e. the flag was absent) — a launch where every flag
  // was typed explicitly grows no output. Folded over LAUNCH_CONFIG_KEYS
  // (rather than hand-restating the five keys) so a sixth key added there
  // is read/validated/warned/rendered AND reaches provenance, with no
  // silent-drop step left to forget.
  const provenance = LAUNCH_CONFIG_KEYS.filter(
    (e) =>
      (options as Record<string, unknown>)[e.key] === undefined &&
      launchDefaults[e.key] !== undefined,
  ).map((e) =>
    e.key === "disabledFeatures"
      ? `disabledFeatures=${disabled.length > 0 ? `[${disabled.join(", ")}]` : "(none)"}`
      : `${e.key}=${launchDefaults[e.key]}`,
  );
  if (provenance.length > 0) {
    console.error(
      dim(
        `flow: launch defaults from ~/.flow/config.json — ${provenance.join(", ")}`,
      ),
    );
  }

  const existing = readState(slug, options.stateDir);
  const createdAt = existing?.createdAt ?? nowIso();

  const makeBaseState = (launcher: LauncherId): PipelineState => ({
    slug,
    phase: "starting",
    repo,
    worktree: existing?.worktree,
    reservedWorktree: worktree,
    autoMerge: resolvedAutoMerge === false ? false : undefined,
    waitForCopilot: resolvedWaitForCopilot === true ? true : undefined,
    forceResearch: resolvedForceResearch === true ? true : undefined,
    interviewMode: resolvedInterviewMode,
    copilotReview: options.copilotReview,
    effort: resolvedEffort,
    disabledFeatures: disabled,
    autoCompactWindow: resolvedAutoCompactWindow,
    model: sessionModel,
    modelPlanning: options.modelPlanning,
    modelImplement: options.modelImplement,
    modelReview: options.modelReview,
    modelFixApplier: options.modelFixApplier,
    modelConsolidator: options.modelConsolidator,
    modelMergeResolver: options.modelMergeResolver,
    epic: options.epic,
    launcher,
    kind: "feature",
    createdAt,
    updatedAt: nowIso(),
  });
  withdrawLeftoverGrant(slug, repo, options.managerHome);

  // Launcher dispatch: flag > config > default-plain (no state on a fresh
  // launch). The collision detection above ran off the file signal, before
  // either backend touched anything.
  const backend = resolveLauncherBackend({
    flag: options.launcher,
    read: readConfig,
    tmuxOnPath: options.tmuxOnPath,
  });
  if (backend.notice) console.error(dim(backend.notice));
  if (backend.id === "plain") {
    // Scanned exactly once and reused for both the argv's --plugin-dir
    // entries (via buildPlainCommand) and this backend's PATH mutation (via
    // plainLaunch -> launcher.ts) — the tmux path and the epic path both
    // extract `roots` once for the same reason (argv and PATH must never
    // disagree about which roots are live); the plain path previously
    // scanned twice, independently, whenever no seam was injected.
    const roots =
      overlay?.roots ?? (options.pluginRootsScan ?? scanPluginRoots)();
    const plainCommand =
      options.command ??
      buildPlainCommand(
        slug,
        worktree,
        resolvedEffort,
        settingsPath,
        sessionModel,
        () => roots,
        overlay?.addDir,
        launchKnobs,
      );
    writeState(makeBaseState("plain"), options.stateDir);
    // plainLaunch owns the TTY guard, the flow:<slug> contract line, the
    // pid/procStartedAt capture, and delete-on-fast-fail.
    return plainLaunch(
      { slug, repo, command: plainCommand, seed, stateDir: options.stateDir },
      {
        ...options.plainDeps,
        scanPluginRoots: options.plainDeps?.scanPluginRoots ?? (() => roots),
      },
    ).then((r) => (r.status === "failed" ? 1 : 0));
  }

  const command =
    options.command ??
    buildLaunchCommand(
      slug,
      worktree,
      resolvedEffort,
      settingsPath,
      sessionModel,
      overlay ? () => overlay.roots : options.pluginRootsScan,
      overlay?.addDir,
      options.env,
      launchKnobs,
    );

  // Persist-then-verify-then-delete-on-failure: write state(phase=starting)
  // BEFORE the verified launch so the supervisor has a file to advance (its
  // first `flow-state-update` exits non-zero with no state file) and the
  // `consumed` predicate below has a baseline to compare against. The no-orphan
  // guarantee is preserved by deleting this file on EVERY launch-failure exit
  // (launch !ok, Mode-2 vanish) rather than by the old write-after-verify order.
  // Pre-existing state for the same slug shouldn't happen because windowExists()
  // blocked above; if it does (e.g. external tmux reset), this write supersedes.
  // (`existing` was read above, before the launcher dispatch.)

  // Re-establish the `starting` baseline at the START of EVERY launch attempt
  // (inside the retry closure), not once before the loop. `launchWithRetry`
  // reuses one closure across attempts, and `createWindowVerified` kills its
  // window on failure, so an attempt that advanced the phase (e.g. to
  // `triaging`) then died would otherwise leave state non-`starting` — making
  // the next attempt's `consumed()` short-circuit true over a brand-new idle
  // window (`pollUntilConsumed` latches on its first probe), a false-success
  // orphan. Rewriting `starting`
  // per attempt scopes consumption to THAT attempt. A retry only fires after a
  // killed/dead window, so no live supervisor races this rewrite.
  const launch = () => {
    writeState({ ...makeBaseState("tmux"), seed }, options.stateDir);
    // Verify the window's process actually stayed up AND consumed the seed (the
    // supervisor advanced state.json past `starting`) before keeping that
    // state. A bare `createWindow` only proves tmux forked the shell, and a
    // `claude` idle at an empty input box passes a liveness probe, so a
    // dead-on-arrival pipeline would otherwise leave an orphaned state file (the
    // intermittent `flow feature create` bug). createWindowVerified owns seed delivery and
    // kills its own half-created window on failure, so an exhausted retry leaves
    // no window behind; the delete-on-failure below removes the up-front state.
    const result = createWindowVerified(slug, repo, command, seed, {
      // Record-aware consumed(): a `verified` seedIngest record confirms
      // ingestion at launch time; every OTHER outcome (unverified,
      // not-applicable, absent) falls through to the phase advancing past
      // `starting`, so an unrun check can never stand in for verification.
      // (consumed() is only probed while the pane is alive, so "verified"
      // already implies a live pane.) `corrupt` is checked FIRST so it always
      // beats the phase-advance fallback — a corrupted delivery must never
      // latch as consumed just because some other write advanced the phase.
      consumed: () => {
        const s = readState(slug, options.stateDir);
        if (s == null) return false;
        if (seedIngestIsCorrupt(s)) return false;
        if (seedIngestConfirmsDelivery(s)) return true;
        return s.phase !== "starting";
      },
      seedCorrupted: () =>
        seedIngestIsCorrupt(readState(slug, options.stateDir)),
      onProgress: makeLaunchProgressWriter(),
    });
    // Crash-safe liveness signal: only once the window is confirmed up (never
    // on `failed` — createWindowVerified already killed its own half-created
    // window on that path) capture the pane's OS-level pid and its start time.
    // Re-read the CURRENT on-disk state and fold pid/procStartedAt into it —
    // never `baseState` — so a supervisor/seed-ingested-hook write that landed
    // during this launch attempt (the very thing `consumed()` above latched
    // on) is never clobbered. Mirrors runResume's launch closure below. A null
    // `panePid` (pane lookup race) leaves pid/procStartedAt absent — callers
    // degrade to legacy window-existence-based liveness for this launch.
    if (result.status !== "failed") {
      const pid = panePid(slug);
      if (pid != null) {
        const current = readState(slug, options.stateDir);
        if (current != null) {
          const procStartedAt = pidStartEpoch(pid) ?? undefined;
          writeState({ ...current, pid, procStartedAt }, options.stateDir);
        }
      }
    }
    return result;
  };
  const result = withLaunchSlot(
    () => launchWithRetry(launch, options.retrySleepMs, options.retrySleep),
    options,
  );
  if (result.status === "failed") {
    const seedCorrupted = result.stderr === SEED_CORRUPTED_STDERR;
    // The seed-corruption failure deliberately SKIPS the no-orphan delete: the
    // pipeline never got far enough to write a plan/worktree, and the request
    // file written above (before the launcher dispatch) is the recovery
    // artifact. reapableStartingOrphans (reap-orphans.ts) now skips any slug
    // with a `corrupt` seedIngest record, so — unlike before — `flow ls`'s lazy
    // reap (STARTING_ORPHAN_GRACE_MS, ~60s) does NOT delete this state (or its sibling
    // request file) shortly after; both survive until the operator recovers
    // or explicitly `flow done`s the slug.
    if (!seedCorrupted) {
      deleteState(slug, options.stateDir);
    }
    releaseReservedWorktree(worktree);
    if (seedCorrupted) {
      console.error(
        "flow feature create: the launch prompt did not arrive intact in the session — seed delivery is corrupted.",
      );
      console.error(
        `  the original request text survives at ${requestFilePath(slug, options.stateDir)} — recover it from there.`,
      );
      console.error(
        `  then clean up with \`flow done ${slug}\` (this pipeline is no longer auto-reaped).`,
      );
    } else {
      console.error(
        "flow feature create: claude exited immediately after launch — the tmux window did not stay up.",
      );
      console.error(
        "  Check your Claude Code install (try running `claude` manually in this repo), then retry.",
      );
    }
    if (result.stderr) console.error(`  ${result.stderr}`);
    return 1;
  }

  // Mode-2 backstop: the verified launch confirmed a live, seeded window, but a
  // window can still vanish between that check and now (a racing kill, a tmux
  // bounce). Never keep state for a window that is already gone — delete the
  // up-front file so no orphaned `phase=starting` pipeline survives.
  if (!windowExists(slug)) {
    deleteState(slug, options.stateDir);
    releaseReservedWorktree(worktree);
    console.error(
      "flow feature create: the tmux window vanished after launch — not writing state.",
    );
    console.error(
      "  retry `flow feature create`; if it persists, check tmux/claude health.",
    );
    return 1;
  }

  // Deliberately AFTER the Mode-2 backstop above: an `unverified` record on a
  // launch that then reports the window vanished would print two contradictory
  // messages for one launch. Warning only — the exit code is unchanged, since
  // "could not verify" is not "known bad".
  {
    const w = unverifiedSeedWarning(
      "flow feature create",
      readState(slug, options.stateDir),
    );
    if (w) console.error(dim(w));
  }

  // Best-effort @flow-kind badge: publish once the launch is confirmed live,
  // tmux-only (the plain branch already returned at the "plain" backend
  // dispatch above, well before this site). Failures are ignored and never
  // change this command's exit code, but @flow-kind IS load-bearing state —
  // see AGENTS.md "Two sanctioned reads" and session-identity.ts's
  // resolveKindAmbient — so this republish must still land.
  setPaneKind(slug, "feature");

  // Best-effort epic tree-view badge (OQ-1): publish @flow-epic once the
  // launch is confirmed live. Failures are ignored — @flow-epic is a
  // publish-only tmux mirror, never load-bearing state.
  if (options.epic) {
    setWindowEpic(slug, options.epic.slug);
  }

  // A fresh window is seeded `start` with @flow-attn unset; republish from the
  // recorded state so a new window reads `run` from the start. Best-effort.
  try {
    const published = readState(slug, options.stateDir);
    if (published != null) publishStateBadges(published);
  } catch {
    // best-effort
  }

  // Launch breadcrumb: fold attempts/outcome into the CURRENT on-disk state
  // (re-read after withLaunchSlot returned — never baseState; the final
  // attempt count doesn't exist inside the per-attempt closure, and a
  // supervisor write that already landed must not be clobbered), then append
  // the durable log line. appendLaunchRecord is fail-open — it never fails
  // the launch.
  {
    const current = readState(slug, options.stateDir);
    if (current != null) {
      writeState(
        {
          ...current,
          launchAttempts: result.attempts,
          launchOutcome: result.status,
        },
        options.stateDir,
      );
    }
    appendLaunchRecord(
      {
        slug,
        at: nowIso(),
        attempts: result.attempts,
        outcome: result.status,
        launcher: "tmux",
      },
      options.launchLogPath,
    );
    if (result.attempts > 1) {
      process.stderr.write(
        dim(
          `flow feature create: launch succeeded on attempt ${result.attempts}\n`,
        ),
      );
    }
  }

  // State was written up front and survived verification; the supervisor (PR 2)
  // overwrites worktree + phase + pr at each transition from here.
  // First line is the machine-read contract token — raw, never colorized.
  console.log(`${FLOW_SESSION}:${slug}`);
  if (result.status === "launched-not-confirmed") {
    // Non-destructive timeout: the pane is alive, the supervisor just hasn't
    // confirmed the seed within the short budget (its first phase write lands
    // ~60s out). Leave it running; the lazy reaper backstops a true never-start.
    console.error(
      dim(
        "flow feature create: launched; supervisor still starting — attach to verify",
      ),
    );
    for (const line of stillStartingHint(
      slug,
      capturePaneBySlug(slug),
      pipelineAddDirs(worktree, overlay?.addDir),
      overlay?.addDir,
    )) {
      console.error(dim(line));
    }
    // Defensive: surface any stderr rather than silently dropping it.
    if (result.stderr) console.error(dim(`  ${result.stderr}`));
  } else {
    console.log(
      dim(`flow feature create: created — attach with \`flow attach ${slug}\``),
    );
  }
  return 0;
}

function runResume(
  name: string,
  options: FeatureOptions,
): number | Promise<number> {
  if (!name || name.trim() === "") {
    console.error("flow feature resume: <name> is required.");
    console.error("usage: flow feature resume <name>");
    return 1;
  }

  const slug = slugify(name);
  if (!slug || slug !== name) {
    console.error(
      `flow feature resume: '${name}' is not a valid pipeline name.`,
    );
    console.error("  pass the slug as printed by `flow ls`.");
    return 1;
  }

  const state = readState(slug, options.stateDir);
  if (!state) {
    console.error(`flow feature resume: no pipeline state for '${slug}'.`);
    console.error(
      "  run `flow feature create <description>` to start a fresh pipeline.",
    );
    return 1;
  }

  // An epic window shares this resume verb's slug namespace but not its
  // supervisor: relaunching it here would open the epic as a feature
  // pipeline. Refuse before anything launches. An epic's own feature
  // pipelines carry kind `feature` and are unaffected.
  const kind = resolveStateKind(state);
  if (kind !== "feature") {
    console.error(
      `flow feature resume: '${slug}' is an ${kind} window, not a feature pipeline.`,
    );
    console.error(`  run \`${recoveryCommandFor(slug, kind)}\` instead.`);
    return 1;
  }

  if (!state.repo || !fs.existsSync(state.repo)) {
    // The repo path recorded at `flow feature create` time has moved or been deleted.
    // tmux would surface this as an opaque "-c: no such directory" — give
    // the user the actual cause so they can decide to recreate the state.
    console.error(
      `flow feature resume: pipeline '${slug}' was launched against`,
    );
    console.error(`  ${state.repo || "(no repo recorded)"}`);
    console.error(`  but that path no longer exists. Move the repo back, or`);
    console.error(
      `  run \`flow done ${slug}\` and start fresh with \`flow feature create\`.`,
    );
    return 1;
  }

  // The switch list and compact window are fixed at launch: resume re-applies
  // the saved values and never the live setting. A pipeline saved before the
  // list existed (or with a malformed one) takes the current setting, saved
  // only on a path that actually relaunches.
  const savedDisabled = sanitizeDisabledFeatures(state.disabledFeatures);
  let resumeDisabled: readonly LeanFeature[] =
    savedDisabled ??
    readLaunchDefaults(options.readConfig).disabledFeatures ??
    LEAN_FEATURES;
  // A back-filled list gets the same Google-file rule as `flow feature create`;
  // a saved list is never changed.
  if (savedDisabled == null && resumeDisabled.includes("connectors")) {
    let request = "";
    try {
      request = fs.readFileSync(
        requestFilePath(slug, options.stateDir),
        "utf8",
      );
    } catch {
      // no readable request text: treat as no link
    }
    if (requestLinksGoogleFile(request)) {
      resumeDisabled = resumeDisabled.filter((f) => f !== "connectors");
      console.error(
        "flow feature resume: kept connectors on for this pipeline — the request links a Google Docs or Drive file",
      );
    }
  }
  const saveDisabled =
    JSON.stringify(state.disabledFeatures) !== JSON.stringify(resumeDisabled);
  // A saved window that no longer parses is cleared from state on relaunch so
  // `flow config launch --slug` does not keep reporting a value never passed.
  const dropInvalidWindow =
    state.autoCompactWindow !== undefined &&
    parseAutoCompactWindow(state.autoCompactWindow) === undefined;
  const savedKnobs = {
    ...(saveDisabled ? { disabledFeatures: [...resumeDisabled] } : {}),
    ...(dropInvalidWindow ? { autoCompactWindow: undefined } : {}),
  };
  const resumeKnobs = (quiet = false): LaunchKnobs => {
    const autoCompactWindow = parseAutoCompactWindow(state.autoCompactWindow);
    if (dropInvalidWindow && !quiet) {
      console.error(
        `flow feature resume: saved --autocompact value '${state.autoCompactWindow}' is no longer valid (expected ${AUTO_COMPACT_EXPECTED}); relaunching with no window.`,
      );
    }
    return { disabled: resumeDisabled, autoCompactWindow };
  };

  // Launcher dispatch: flag > the pipeline's recorded state.launcher >
  // config > default-plain. Resolved before any tmux window probe so a
  // plain pipeline resumes without tmux on PATH at all.
  const backend = resolveLauncherBackend({
    flag: options.launcher,
    state: state.launcher,
    read: options.readConfig,
    tmuxOnPath: options.tmuxOnPath,
  });
  if (backend.notice) console.error(dim(backend.notice));
  // Reuse the slug's private skill copy when one exists; otherwise launch as today.
  const overlay = resumeOverlay(slug, options.overlaysDir);
  if (backend.id === "plain") {
    const plainWorktree = resumeWorktree(state, slug);
    // A live pipeline or a non-interactive terminal is refused below; stay
    // quiet about a relaunch that will not happen.
    const plainTTY = isInteractiveTerminal(options.plainDeps?.isTTY);
    const plainKnobs = resumeKnobs(
      livenessOf(state, options.plainDeps?.liveness) === "alive" || !plainTTY,
    );
    const plainSettings = launchSettingsPathFor(options, resumeDisabled);
    // Scanned once, same rationale as the create-path fix above.
    const roots =
      overlay?.roots ?? (options.pluginRootsScan ?? scanPluginRoots)();
    const plainCommand =
      options.command ??
      buildPlainCommand(
        slug,
        plainWorktree,
        state.effort,
        plainSettings,
        state.model,
        () => roots,
        overlay?.addDir,
        plainKnobs,
      );
    // plainResume owns the alive-refusal (a plain terminal cannot be
    // reclaimed, --force included), the TTY guard, and the contract line.
    return plainResume(
      {
        slug,
        repo: state.repo,
        command: plainCommand,
        seed: flowPipelineResumeSeed(slug),
        stateDir: options.stateDir,
        // Saved by the launcher only once the relaunch has spawned.
        stateUpdate: savedKnobs,
      },
      {
        ...options.plainDeps,
        force: options.force,
        scanPluginRoots: options.plainDeps?.scanPluginRoots ?? (() => roots),
      },
    ).then((r) => (r.status === "failed" ? 1 : 0));
  }

  const exists = windowExists(slug);
  if (exists && isPaneAlive(slug)) {
    if (!options.force) {
      console.error(
        `flow feature resume: pipeline '${slug}' is still running.`,
      );
      console.error(
        `  attach with \`flow attach ${slug}\` instead of resuming.`,
      );
      return 1;
    }
    // --force: reclaim the live-idle pane IN PLACE by falling through to the
    // SAME `respawnWindowVerified` branch the dead-pane path uses (a clean
    // lifecycle respawn, never `send-keys`). The notice goes to stderr so the
    // machine-read `flow:<slug>` first stdout line stays the contract token.
    console.error(
      `flow feature resume --force: reclaiming live-idle pane for ${slug}`,
    );
  }

  // The repo non-null guard above already returned; bind it so the launch
  // closure below keeps the narrowing (TS drops it across the arrow body).
  const repo = state.repo;
  // Prefer the actual worktree path recorded at step 2, then the folder the
  // launch reserved; fall back to the deterministic derivation for state that
  // predates both. Either way the resumed session re-pre-authorizes the
  // worktree as an MCP workspace root.
  const worktree = resumeWorktree(state, slug);
  const settingsPath = launchSettingsPathFor(options, resumeDisabled);
  const seed = flowPipelineResumeSeed(slug);
  const command =
    options.command ??
    buildLaunchCommand(
      slug,
      worktree,
      state.effort,
      settingsPath,
      state.model,
      overlay ? () => overlay.roots : options.pluginRootsScan,
      overlay?.addDir,
      options.env,
      resumeKnobs(),
    );
  // Verify the relaunched process stays up AND consumes the resume seed, same as
  // the fresh path — a bare respawn/create exit code only proves tmux forked the
  // shell, and a claude idle at an empty input box passes a liveness probe. The
  // verified launcher owns seed delivery. Bounded retry so a transient hiccup
  // self-heals; the timeout is non-destructive (a live-but-slow resume is
  // `launched-not-confirmed`, never respawn-killed).
  //
  // Record THIS resume's own seed and clear any earlier hook markers before
  // capturing the consumption baseline below. Two independent reasons this
  // must happen HERE, before the baseline read:
  //  (1) markerBaseline (below) must reflect the state a stale earlier
  //      seedIngest record would otherwise poison — clearing it starts a NEW
  //      epoch, so any post-resume record is unambiguously fresh, never a
  //      leftover from a prior launch/resume.
  //  (2) flow-seed-ingested-hook short-circuits on the two TERMINAL outcomes
  //      (`verified`, `not-applicable`) — without this clear, the hook never
  //      performs the integrity comparison on a resume attempt at all,
  //      regardless of the
  //      markerBaseline logic below.
  {
    const preClear = readState(slug, options.stateDir);
    if (preClear != null) {
      writeState(
        {
          ...preClear,
          seed,
          seedIngest: undefined,
        },
        options.stateDir,
      );
    }
  }
  // Resume consumption baseline: on resume the phase is already past `starting`,
  // so consumption is "the resumed session RE-STAMPED the seed-ingested marker OR
  // the resumed supervisor bumped `updatedAt` past this pre-respawn value". BOTH
  // baselines are captured ONCE before the retry loop (not per-attempt): paired
  // with the non-destructive timeout, a late advance no longer respawn-kills a
  // live session. The marker baseline is now ALWAYS undefined immediately after
  // the clear above, so a bare `outcome === "verified"` check on its own would
  // suffice — the explicit `!== markerBaseline` comparison is kept anyway so this
  // predicate degrades safely if the clear above is ever skipped or reordered.
  // ACCEPTED rare trade-off: a dead-then-retried resume whose prior dead attempt
  // bumped `updatedAt` reads "consumed" over the fresh respawn — but that only
  // means the supervisor DID start at some point, and resume-over-it is the
  // user's intent. This baseline read now follows a MUTATING write immediately
  // above (the seed/marker clear) — it is no longer non-mutating, and the write
  // is required, not incidental. (`launch` below DOES also write once on
  // success — see the pid/procStartedAt capture — but that write is unrelated
  // to this baseline.)
  const preResume = readState(slug, options.stateDir);
  const baseline = preResume?.updatedAt;
  const markerBaseline = preResume?.seedIngest?.at;
  const consumed = () => {
    const s = readState(slug, options.stateDir);
    if (s == null) return false;
    // PREDICATE ORDER IS LOAD-BEARING. `corrupt` is checked FIRST so it always
    // beats the record/updatedAt fallbacks — a corrupted delivery must never
    // latch as consumed just because the record or updatedAt advanced too. The
    // `verified` check is second and is deliberately narrow: `markerBaseline`
    // is now also set by not-applicable and unverified records, so a FRESH
    // unverified record must NOT satisfy the baseline. Every other outcome
    // falls through to updatedAt.
    if (seedIngestIsCorrupt(s)) return false;
    if (seedIngestConfirmsDelivery(s) && s.seedIngest?.at !== markerBaseline)
      return true;
    return s.updatedAt !== baseline;
  };
  const seedCorrupted = () =>
    seedIngestIsCorrupt(readState(slug, options.stateDir));
  const launch = () => {
    const deps = {
      consumed,
      seedCorrupted,
      onProgress: makeLaunchProgressWriter(),
    };
    const result = exists
      ? respawnWindowVerified(slug, repo, command, seed, deps)
      : createWindowVerified(slug, repo, command, seed, deps);
    // Crash-safe liveness signal, same capture as the fresh-launch closure:
    // once the (re)launch is confirmed up, record the pane's pid + start time
    // by re-reading the CURRENT state and folding pid/procStartedAt into it —
    // never the pre-resume `preResume` snapshot above, so a supervisor write
    // that landed during this (re)launch attempt (e.g. a phase advance) is
    // never clobbered. Deliberately does NOT touch `updatedAt` (unlike the
    // fresh-launch closure's write): `updatedAt`/`seedIngest.at` are the
    // `consumed` baseline this SAME closure gates the resume's own success
    // on, above — stamping a fresh `updatedAt` here would falsely satisfy
    // that baseline comparison for any caller that re-probes `consumed()`
    // after this closure returns. No write at all when the current state has
    // vanished (never happens in practice: the window pre-existed the
    // resume) or the pane's pid can't be resolved.
    if (result.status !== "failed") {
      // The back-filled switch list and the cleared invalid window are saved
      // here, on a confirmed launch, whether or not the pane pid resolves.
      const pid = panePid(slug);
      const current = readState(slug, options.stateDir);
      if (current != null) {
        const procStartedAt =
          pid != null ? (pidStartEpoch(pid) ?? undefined) : undefined;
        const liveness =
          pid != null ? { pid, procStartedAt, launcher: "tmux" as const } : {};
        if (pid != null || Object.keys(savedKnobs).length > 0) {
          writeState(
            { ...current, ...liveness, ...savedKnobs },
            options.stateDir,
          );
        }
      }
    }
    return result;
  };
  const result = withLaunchSlot(
    () => launchWithRetry(launch, options.retrySleepMs, options.retrySleep),
    options,
  );
  if (result.status === "failed") {
    if (result.stderr === SEED_CORRUPTED_STDERR) {
      console.error(
        "flow feature resume: the resume prompt did not arrive intact in the session — seed delivery is corrupted.",
      );
      console.error(
        `  the resume seed is recorded in ~/.flow/state/${slug}.json — recover it with \`jq -r .seed ~/.flow/state/${slug}.json\`.`,
      );
    } else {
      console.error(
        "flow feature resume: claude exited immediately after launch — the tmux window did not stay up.",
      );
      console.error(
        "  Check your Claude Code install (try running `claude` manually in this repo), then retry.",
      );
    }
    if (result.stderr) console.error(`  ${result.stderr}`);
    return 1;
  }

  // Mirrors runFresh's warning. This path has no Mode-2 windowExists backstop,
  // so the failed-launch block above is the only thing it must follow.
  {
    const w = unverifiedSeedWarning(
      "flow feature resume",
      readState(slug, options.stateDir),
    );
    if (w) console.error(dim(w));
  }

  // Best-effort @flow-kind badge, mirroring runFresh: publish once the
  // (re)launch is confirmed live, tmux-only (this is `runResume`'s tmux
  // path). respawnWindowVerified reuses the pane and never re-seeds window
  // options, so this republish is the only place a resumed window's
  // @flow-kind gets (re)set. Failures are ignored and never change this
  // command's exit code, but @flow-kind IS load-bearing state — see
  // AGENTS.md "Two sanctioned reads" and session-identity.ts's
  // resolveKindAmbient. Always "feature": an epic-design / epic-run slug never
  // reaches here (refused above).
  setPaneKind(slug, "feature");

  // Best-effort epic tree-view badge (OQ-1), mirroring runFresh: publish
  // @flow-epic once the (re)launch is confirmed live. respawnWindowVerified
  // never re-seeds window options, so this republish is the only place a
  // resumed epic window's @flow-epic gets (re)set.
  if (preResume?.epic) {
    setWindowEpic(slug, preResume.epic.slug);
  }

  // A fresh window is seeded `start`, and a respawned one keeps whatever
  // options it had (a window opened before the @flow-attn upgrade has none),
  // so republish every badge (incl. @flow-attn) from the recorded state on
  // both paths. Best-effort, never changes the exit code.
  try {
    const published = readState(slug, options.stateDir);
    if (published != null) publishStateBadges(published);
  } catch {
    // best-effort
  }

  // Launch breadcrumb, mirroring runFresh: fold attempts/outcome into the
  // CURRENT on-disk state after withLaunchSlot returned (the final attempt
  // count doesn't exist inside the per-attempt closure), append the durable
  // log line (fail-open), and emit one dim retry notice on attempts > 1.
  // Safe re updatedAt: writeState never stamps it, so the resume closure's
  // consumed() baseline comparison is untouched.
  {
    const current = readState(slug, options.stateDir);
    if (current != null) {
      writeState(
        {
          ...current,
          launchAttempts: result.attempts,
          launchOutcome: result.status,
        },
        options.stateDir,
      );
    }
    appendLaunchRecord(
      {
        slug,
        at: nowIso(),
        attempts: result.attempts,
        outcome: result.status,
        launcher: "tmux",
      },
      options.launchLogPath,
    );
    if (result.attempts > 1) {
      process.stderr.write(
        dim(
          `flow feature resume: launch succeeded on attempt ${result.attempts}\n`,
        ),
      );
    }
  }

  // Phase + worktree + pr stay as the crash left them. The supervisor's
  // first real transition is what updates state.json.
  // First line is the machine-read contract token — raw, never colorized.
  console.log(`${FLOW_SESSION}:${slug}`);
  if (result.status === "launched-not-confirmed") {
    console.error(
      dim(
        "flow feature resume: launched; supervisor still starting — attach to verify",
      ),
    );
    for (const line of stillStartingHint(
      slug,
      capturePaneBySlug(slug),
      pipelineAddDirs(worktree, overlay?.addDir),
      overlay?.addDir,
    )) {
      console.error(dim(line));
    }
    // Defensive: surface any stderr rather than silently dropping it.
    if (result.stderr) console.error(dim(`  ${result.stderr}`));
  } else {
    console.log(
      dim(`flow feature resume: resumed — attach with \`flow attach ${slug}\``),
    );
  }
  return 0;
}

/**
 * Derive the deterministic worktree path for this slug:
 * `<repo-parent>/flow-worktrees.noindex/<repoName>-<slug>`, the rule shared with
 * `flow-new-worktree.ts` via `worktreeDirFor` so the two cannot drift. Paths
 * recorded in state (older sibling-layout worktrees) still win on resume. This is the COMMON-CASE
 * path only — when `<repo>-<slug>` already exists (parallel pipelines, stale
 * worktrees), `findAvailableSlot` auto-suffixes (`-2`/`-3`/…). `flow feature
 * create` reserves whichever slot wins (`reserveWorktreeSlot`) and
 * `flow-new-worktree` fills that same folder, so the reserved path may diverge
 * from this value. Epic launches (`epic.ts`) reserve through the same seam,
 * so their `--add-dir` folder exists too (the one exception: `epic run` with
 * no state file keeps this derived path and creates no folder).
 */
export function deriveWorktreePath(repo: string, slug: string): string {
  return worktreeDirFor(repo, slug);
}

/**
 * The worktree a resumed session pre-authorizes: the path step 2 recorded,
 * else the folder the launch reserved (best-effort re-created when it has
 * since vanished, so `--add-dir` keeps it), else the deterministic path.
 */
export function resumeWorktree(state: PipelineState, slug: string): string {
  if (state.worktree) return state.worktree;
  if (state.reservedWorktree) {
    try {
      if (!fs.existsSync(state.reservedWorktree)) {
        fs.mkdirSync(state.reservedWorktree, { recursive: true });
      }
    } catch {
      // best-effort: a missing folder only costs the --add-dir pre-authorization
    }
    return state.reservedWorktree;
  }
  return deriveWorktreePath(state.repo, slug);
}

/**
 * Prepend `--add-dir <worktree>` so the chrome-devtools MCP treats the
 * per-pipeline worktree as a workspace root, letting `take_screenshot
 * --filePath` write UI evidence into `<worktree>/.flow-tmp/ui-evidence/`
 * instead of falling back to the session cwd (issue #317). For feature
 * launches the folder exists at launch — `flow feature create` reserves it
 * (empty) before Claude starts, because a non-existent `--add-dir` path is
 * dropped — and step 2's `flow-new-worktree` fills that same folder. (Epic
 * launches have their own `launchArgv` in `epic.ts` and reserve through the same seam.) The a11y snapshot remains the
 * evidence gate regardless; this only makes the supplementary screenshot
 * artifact land in the documented preferred path. NOTE: `--add-dir` is
 * documented to grant Claude Code's own file-tool access; its propagation to
 * the MCP server's screenshot sandbox is the load-bearing (and externally
 * unverified) assumption behind this fix — confirm via a live dogfood.
 * Best-effort either way: a bad value degrades to today's session-cwd
 * fallback, never blocking the pipeline.
 */
function launchArgv(
  slug: string,
  worktree: string,
  effort: EffortLevel | undefined,
  settingsPath: string,
  model?: ModelAlias,
  pluginRootsScan: () => string[] = scanPluginRoots,
  overlayDir?: string,
  env: NodeJS.ProcessEnv = process.env,
  launch: LaunchKnobs = {},
): string[] {
  // Extracted once so the --plugin-dir entries below (via claudeArgv) and
  // the PATH= env-prefix entry cannot disagree about which roots are live.
  const roots = pluginRootsScan();
  const pluginPath = pluginBinPath(roots);
  // `env FLOW_PIPELINE=1 FLOW_SLUG=<slug> [PATH=...]` prefix: there is no env
  // object on this launch path (the spawned claude inherits the parent env
  // via tmux new-window), so the markers are injected as an argv prefix.
  // FLOW_PIPELINE lets leaf skills like `/flow-research` detect they are
  // running inside the supervisor and suppress their standalone-only
  // `claude -p` fallback tier — the raw-`claude -p` boundary the supervisor
  // crosses only via `flow-claude-headless`. FLOW_SLUG is the
  // backend-agnostic ambient slug for helpers/hooks
  // (`resolveSlugAmbient`), the sole ambient carrier
  // (`resolveSlugAmbient` is env-only). PATH is the tmux-backend half of Decision B0 (the plain
  // backend's half is a SEPARATE implementation via a real env object in
  // launcher.ts) — omitted entirely when there is nothing left to append.
  //
  // The seed is NOT part of this argv: the shared verified launcher appends it
  // as the LAST element, so it stays after the single-value `--settings` below.
  // Claude Code 2.1.325 auto-submits a launch-line prompt under tmux and holds
  // it behind the folder-trust question, which is why a typed seed was dropped.
  // `--settings <flow-scoped file>` registers the UserPromptSubmit seed-ingested
  // hook; it is ADDITIVE (the user's global settings still apply).
  //
  // `--model` precedes `--effort`, then `--autocompact` (all before `--settings`), in a deterministic
  // order so the argv assertions stay stable. Each is omitted when unset.
  // `FLOW_NOTIFY` is forwarded because a tmux window inherits the tmux
  // server's environment, not the launching shell's; without it the pipeline's
  // own phase writes could never see the owner's opt-in.
  const nextPath = withPluginPath(pluginPath, process.env.PATH ?? "");
  return [
    "env",
    "FLOW_PIPELINE=1",
    `FLOW_SLUG=${slug}`,
    ...(env.FLOW_NOTIFY !== undefined
      ? [`FLOW_NOTIFY=${env.FLOW_NOTIFY}`]
      : []),
    ...(nextPath !== undefined ? [`PATH=${nextPath}`] : []),
    ...claudeArgv(
      slug,
      worktree,
      effort,
      settingsPath,
      model,
      roots,
      overlayDir,
      launch,
    ),
  ];
}

/**
 * The bare claude argv (no `env` prefix) shared by both backends: the tmux
 * path wraps it in the `env FLOW_PIPELINE=1 FLOW_SLUG=<slug>` argv prefix
 * (launchArgv above); the plain path passes it to `plainLaunch`, which sets
 * the same markers via a real env object on the spawned child.
 *
 * Two `--add-dir` entries, deterministic order (worktree first, skills home
 * second): the worktree is the pipeline's working dir; the skills home
 * (`~/.flow/claude-home`) is where flow's skills now live (no longer in the
 * global `~/.claude/skills/`), so every launched session must add it to keep
 * `/flow-pipeline` and the sub-skills it loads. `--name <slug>` follows the
 * `--add-dir` entries: it gives the session the pipeline's slug as its peer
 * address, so the global manager's `SendMessage` can reach it by name.
 * `--plugin-dir` entries (one
 * per materialized plugin root) follow the `--name` pair and
 * precede `--model`, a deterministic position so the existing argv
 * assertions stay stable and reviewable — this site is in scope by the
 * stated goal (pipeline sessions are the actual Bash-tool surface the
 * feature targets), not scope creep beyond the plan's `launch.ts`-only
 * naming for Task 5's bare-`flow` launcher.
 */
/** Every folder a pipeline's claude session is launched with `--add-dir`; the trust-question hint reads the same list. */
export function pipelineAddDirs(
  worktree: string,
  overlayDir?: string,
): string[] {
  return [worktree, flowClaudeHome(), ...(overlayDir ? [overlayDir] : [])];
}

function claudeArgv(
  name: string,
  worktree: string,
  effort: EffortLevel | undefined,
  settingsPath: string,
  model?: ModelAlias,
  roots: readonly string[] = scanPluginRoots(),
  overlayDir?: string,
  launch: LaunchKnobs = {},
): string[] {
  // `overlayDir` is one pipeline's private skill copy (`~/.flow/overlays/<slug>`),
  // never `~/.flow` or the whole overlays dir: sub-skills Read siblings from it.
  const base = [
    "claude",
    ...pipelineAddDirs(worktree, overlayDir).flatMap((d) => ["--add-dir", d]),
    "--name",
    name,
    ...pluginDirArgs(roots),
  ];
  const withModel = model ? [...base, "--model", model] : base;
  const withEffort = effort ? [...withModel, "--effort", effort] : withModel;
  const withWindow = launch.autoCompactWindow
    ? [...withEffort, "--autocompact", launch.autoCompactWindow]
    : withEffort;
  return [...withWindow, "--settings", settingsPath];
}

/** Absolute path to a flow hook script (`bin/<helper>.ts`), resolved relative
 * to THIS module so it works from a worktree smoke test AND the global install
 * (Bun resolves import.meta through symlinks to the canonical source file). */
function hookScriptPath(helper: string): string {
  const here =
    (import.meta as { dir?: string }).dir ??
    path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", `${helper}.ts`);
}

/**
 * Resolves the seed-hook command to record in launch-settings.json. Order:
 *   0. `FLOW_SEED_HOOK_COMMAND` env override — used verbatim, no existence
 *      check (a deliberate override is never second-guessed), and it
 *      suppresses the divergence warning below.
 *   1. The installed `~/.local/bin/flow-seed-ingested-hook`, when it exists
 *      on disk. Uses `fs.existsSync` (NOT `lstatSync`) deliberately:
 *      `existsSync` follows symlinks, so a dangling install symlink falls
 *      through to (2) instead of being recorded as a broken command.
 *   2. The module-relative `hookScriptPath()` (worktree / dev checkout).
 *
 * Recording the installed path over the module-relative one is the fix for
 * the bug this resolver exists to close: a worktree-relative path recorded
 * at launch time dangles once that worktree is removed.
 */
export function resolveSeedHookCommand(): string {
  return resolveHookCommand(
    "flow-seed-ingested-hook",
    "FLOW_SEED_HOOK_COMMAND",
    true,
  );
}

/**
 * Same resolution order as `resolveSeedHookCommand`, for the PreToolUse
 * flow-doc read guard (`FLOW_DOC_READ_GUARD_COMMAND` override). Never warns
 * on divergence — only the seed and request-echo hooks carry that
 * diagnostic, though `warnOnHookDivergence` itself is helper-agnostic.
 */
export function resolveDocReadGuardCommand(): string {
  return resolveHookCommand(
    "flow-doc-read-guard",
    "FLOW_DOC_READ_GUARD_COMMAND",
    false,
  );
}

/**
 * Same resolution order as `resolveDocReadGuardCommand`, for the PreToolUse
 * endless-background-loop guard (`FLOW_BG_LOOP_GUARD_COMMAND` override).
 */
export function resolveBgLoopGuardCommand(): string {
  return resolveHookCommand(
    "flow-bg-loop-guard",
    "FLOW_BG_LOOP_GUARD_COMMAND",
    false,
  );
}

/**
 * Same resolution order, for the PostToolUse leftover-process sweep hook
 * (`FLOW_ORPHAN_SWEEP_HOOK_COMMAND` override).
 */
export function resolveOrphanSweepHookCommand(): string {
  return resolveHookCommand(
    "flow-orphan-sweep-hook",
    "FLOW_ORPHAN_SWEEP_HOOK_COMMAND",
    false,
  );
}

/**
 * Same resolution order as `resolveSeedHookCommand`, for the SessionStart
 * request-echo display hook (`FLOW_REQUEST_ECHO_HOOK_COMMAND` override).
 * Warns on divergence: a stale installed copy would silently hide local edits.
 */
export function resolveRequestEchoHookCommand(): string {
  return resolveHookCommand(
    "flow-request-echo-hook",
    "FLOW_REQUEST_ECHO_HOOK_COMMAND",
    true,
  );
}

function resolveHookCommand(
  helper: string,
  envVar: string,
  warnOnDivergence: boolean,
): string {
  const override = process.env[envVar];
  if (override && override.trim() !== "") return override;

  const installed = installedHelperPath(helper);
  const script = hookScriptPath(helper);
  if (fs.existsSync(installed)) {
    if (warnOnDivergence)
      warnOnHookDivergence(helper, envVar, installed, script);
    return installed;
  }
  return script;
}

/**
 * Warns once to stderr when the resolver picked the installed hook but the
 * module-relative dev script also exists with DIFFERENT contents — signal
 * that local edits to `bin/<helper>.ts` are not being exercised by launched
 * sessions. Diagnostic only — never a failure; silent
 * when either file is unreadable or the contents match.
 */
function warnOnHookDivergence(
  helper: string,
  envVar: string,
  installedPath: string,
  scriptPath: string,
): void {
  try {
    if (!fs.existsSync(scriptPath)) return;
    const installedContent = fs.readFileSync(installedPath, "utf8");
    const scriptContent = fs.readFileSync(scriptPath, "utf8");
    if (installedContent === scriptContent) return;
    process.stderr.write(
      `warning: running from ${scriptPath}, but the registered ${helper} hook is the installed ${installedPath} — your local edits to bin/${helper}.ts will not be exercised (set ${envVar} to override)\n`,
    );
  } catch {
    // unreadable — stay silent, diagnostic only
  }
}

/** The permission rules in flow's launch settings (flow-launched sessions only). */
export function launchSettingsPermissions(): {
  deny: string[];
  allow: string[];
} {
  return {
    deny: [
      ...SECRET_FILE_DENY_RULES,
      ...GRANT_DENY_RULES,
      ...PLAYWRIGHT_INSTALL_DENY_RULES,
    ],
    allow: [
      ...FLOW_UI_LOGIN_ALLOW_RULES,
      ...FLOW_CREATE_ISSUE_ALLOW_RULES,
      FLOW_MERGE_ALLOW_RULE,
      ...FLOW_OVERRIDE_ALLOW_RULES,
      ...FLOW_ROUTINE_ALLOW_RULES,
      ...FLOW_EXEC_REVIEW_ALLOW_RULES,
      ...FLOW_REVIEW_BG_ALLOW_RULES,
      ...Object.values(FLOW_NARROW_ALLOW_RULES).flat(),
    ],
  };
}

/**
 * Idempotently writes the flow-scoped `claude --settings` file registering the
 * UserPromptSubmit seed-ingested hook, the PreToolUse flow-doc read guard
 * (Bash `sed`/`awk` only) and endless-background-loop guard (every Bash
 * call), the PostToolUse leftover-process sweep (Bash, throttled) and the
 * SessionStart request-echo display hook
 * (`startup|compact` bare, `clear` with `--on-clear`) by absolute path.
 * Writes ONLY this
 * flow-owned file — NEVER the user's global ~/.claude/settings.json (the
 * `--settings` flag is additive, so global settings still apply). Skips the
 * write when the on-disk content already matches the desired settings AND
 * the recorded seed-hook command still exists on disk (self-heals a stale
 * recorded path even when the JSON text hasn't changed shape, e.g. after the
 * target file was deleted out from under an already-correct settings file).
 * A guard path that vanishes needs no separate check: the desired settings
 * then resolve to the checkout path, so the content differs and is rewritten.
 */
export function ensureLaunchSettings(
  settingsPathArg?: string,
  disabled: readonly LeanFeature[] = [],
): void {
  const settingsPath = settingsPathArg ?? flowLaunchSettingsPath(disabled);
  const guardCommand = resolveDocReadGuardCommand();
  const echoCommand = resolveRequestEchoHookCommand();
  const desired =
    JSON.stringify(
      {
        hooks: {
          UserPromptSubmit: [
            { hooks: [{ type: "command", command: resolveSeedHookCommand() }] },
          ],
          PreToolUse: [
            {
              matcher: "Bash",
              hooks: [
                { type: "command", command: guardCommand, if: "Bash(sed *)" },
                { type: "command", command: guardCommand, if: "Bash(awk *)" },
                { type: "command", command: resolveBgLoopGuardCommand() },
              ],
            },
          ],
          PostToolUse: [
            {
              matcher: "Bash",
              hooks: [
                {
                  type: "command",
                  command: resolveOrphanSweepHookCommand(),
                },
              ],
            },
          ],
          SessionStart: [
            {
              matcher: "startup|compact",
              hooks: [{ type: "command", command: echoCommand }],
            },
            {
              matcher: "clear",
              hooks: [
                { type: "command", command: `${echoCommand} --on-clear` },
              ],
            },
          ],
        },
        permissions: launchSettingsPermissions(),
        ...leanSessionSettings(disabled),
      },
      null,
      2,
    ) + "\n";
  try {
    const current = fs.readFileSync(settingsPath, "utf8");
    if (current === desired) {
      const parsed = JSON.parse(current) as {
        hooks?: {
          UserPromptSubmit?: Array<{ hooks?: Array<{ command?: string }> }>;
        };
      };
      const recorded = parsed.hooks?.UserPromptSubmit?.[0]?.hooks?.[0]?.command;
      if (recorded && fs.existsSync(recorded)) return;
    }
  } catch {
    // absent / unreadable / malformed — fall through to write
  }
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  // Atomic publish: write a per-PID temp file then rename onto the target, so a
  // concurrent `claude --settings` read during a parallel-launch burst never
  // observes a torn (half-written) file. rename(2) is atomic on POSIX.
  const tmp = `${settingsPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, desired);
  fs.renameSync(tmp, settingsPath);
}

// The seed text is defined ONCE in these helpers and rides the launch line
// (the verified launcher appends it as the last argv element), so there is no
// second definition to drift from. The seed is a SINGLE control-char-free
// line: the verbatim request text no longer rides the seed itself (a stray
// TAB or newline inside the description used to reach the pane raw and
// corrupt delivery — the 2026-08-28 incident) — it is written to a request
// file (state.ts:writeRequestFile) BEFORE the launcher dispatch, and the
// seed carries only a REQUEST_FILE pointer to it.
export function flowPipelineSeed(
  slug: string,
  // Unused in the body (kept in the signature so every call site's argument
  // order — slug, description, stateDir — stays stable): the verbatim
  // description no longer rides the seed itself, see the incident note below.
  _description: string,
  stateDir?: string,
): string {
  // The pipeline-slug marker must be the RESOLVED slug (an explicit --slug, or a
  // suffixed derived slug), not slugify(description) — otherwise the supervisor
  // reads a marker that mismatches its own window/state basename.
  // Sanitize the COMPOSED line (not just `description`) so the guarantee is
  // structural: any future call site that inlines `description` back into
  // this template gets the same protection for free, because the return
  // value itself is what's guaranteed control-char-free.
  return sanitizeSeedLine(
    `[pipeline-slug: ${slug}] Use the /flow-pipeline skill. REQUEST_FILE: ${requestFilePath(slug, stateDir)}`,
  );
}

export function flowPipelineResumeSeed(slug: string): string {
  // Sanitize the COMPOSED line, mirroring flowPipelineSeed above —
  // structural, not per-argument, so a future call site inlining free-form
  // text back into this template inherits the same guarantee.
  return sanitizeSeedLine(
    `[pipeline-slug: ${slug}] Use the /flow-pipeline skill in --resume mode for: ${slug}`,
  );
}

/** Launch knobs beyond the positional parameters: the switch list and the compact window. */
type LaunchKnobs = {
  disabled?: readonly LeanFeature[];
  autoCompactWindow?: string;
};

/** A saved switch list read back at resume: a non-list counts as absent, unknown names are dropped. */
function sanitizeDisabledFeatures(raw: unknown): LeanFeature[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return LEAN_FEATURES.filter((f) => raw.includes(f));
}

/**
 * Resolves the flow-scoped `claude --settings` path: the explicit option, then
 * a `FLOW_LAUNCH_SETTINGS_PATH` env override (tests redirect it off the real
 * ~/.flow), then the default set's file, or the file named for `disabled`.
 */
function launchSettingsPathFor(
  options: FeatureOptions,
  disabled?: readonly LeanFeature[],
): string {
  return (
    options.launchSettingsPath ??
    process.env.FLOW_LAUNCH_SETTINGS_PATH ??
    flowLaunchSettingsPath(disabled)
  );
}

/**
 * Builds the verified-launch argv, registering the seed-ingested hook in the
 * flow-scoped settings file first (best-effort — a write hiccup degrades to no
 * hook, and the lazy reaper still backstops orphan cleanup). The supervisor
 * skill is invoked by the chat session itself; this argv just launches claude.
 */
function buildLaunchCommand(
  slug: string,
  worktree: string,
  effort: EffortLevel | undefined,
  settingsPath: string,
  model?: ModelAlias,
  pluginRootsScan?: () => string[],
  overlayDir?: string,
  env?: NodeJS.ProcessEnv,
  launch?: LaunchKnobs,
): string[] {
  warnOnPersonalAskEntry(process.env, os.homedir());
  try {
    ensureLaunchSettings(settingsPath, launch?.disabled);
  } catch (err) {
    process.stderr.write(
      `warning: could not write flow launch settings (${err instanceof Error ? err.message : String(err)}) — this session launches without the .env read guard\n`,
    );
  }
  // launchArgv's pluginRootsScan parameter already defaults to
  // scanPluginRoots on undefined, so passing it through unconditionally is
  // equivalent to the two-branch ternary this replaced.
  return launchArgv(
    slug,
    worktree,
    effort,
    settingsPath,
    model,
    pluginRootsScan,
    overlayDir,
    env,
    launch,
  );
}

/**
 * The plain-backend launch argv: same hook registration side-effect as
 * buildLaunchCommand, but the bare claude argv — `plainLaunch` sets
 * FLOW_PIPELINE/FLOW_SLUG via a real env object on the spawned child, so no
 * `env` argv prefix is needed.
 */
function buildPlainCommand(
  slug: string,
  worktree: string,
  effort: EffortLevel | undefined,
  settingsPath: string,
  model?: ModelAlias,
  pluginRootsScan?: () => string[],
  overlayDir?: string,
  launch?: LaunchKnobs,
): string[] {
  warnOnPersonalAskEntry(process.env, os.homedir());
  try {
    ensureLaunchSettings(settingsPath, launch?.disabled);
  } catch (err) {
    process.stderr.write(
      `warning: could not write flow launch settings (${err instanceof Error ? err.message : String(err)}) — this session launches without the .env read guard\n`,
    );
  }
  return claudeArgv(
    slug,
    worktree,
    effort,
    settingsPath,
    model,
    (pluginRootsScan ?? scanPluginRoots)(),
    overlayDir,
    launch,
  );
}

/** Names the likeliest reason a launched window has not confirmed: a trust question holds the start command until answered. Numbered steps either way; with no question on screen yet they cover both questions. */
export function stillStartingHint(
  slug: string,
  pane?: string,
  addedFolders: readonly string[] = [],
  overlayDir?: string,
): string[] {
  const dialog = detectTrustDialog(pane ?? "", addedFolders);
  const claudeHome = flowClaudeHome();
  const steps = trustDialogSteps(slug, dialog, {
    addedFolders,
    perPipelineFolders: addedFolders.filter((f) => f !== claudeHome),
    flowOwnedParents: overlayDir ? [path.dirname(overlayDir)] : [],
  });
  return [
    "  if Claude Code is asking a trust question, do this:",
    ...steps.map((step, i) => `  ${i + 1}. ${step}`),
  ];
}

/**
 * A dim/stderr progress writer for the residual launch wait, throttled to ~once
 * per 3s so a wait is legible without spamming. NEVER writes stdout — the
 * `flow:<slug>` first line is a machine-read contract token.
 */
function makeLaunchProgressWriter(): (elapsedMs: number) => void {
  let lastBucket = 0;
  return (elapsedMs: number) => {
    const bucket = Math.floor(elapsedMs / 3000);
    if (bucket <= lastBucket) return;
    lastBucket = bucket;
    process.stderr.write(
      dim(
        `flow feature create: waiting for supervisor to start (${Math.round(elapsedMs / 1000)}s)…\n`,
      ),
    );
  };
}

/**
 * Wraps the verified launch in the host-wide launch-concurrency semaphore so a
 * burst of parallel `flow feature create` launches stops oversubscribing claude
 * cold-starts. Fail-open (never blocks a launch): on acquire timeout the launch
 * proceeds holding no slot. The sem dir honors a `FLOW_LAUNCH_SEM_DIR` env
 * override (tests redirect it off the real ~/.flow); the cap is
 * `resolveLaunchConcurrency`.
 */
function withLaunchSlot<T extends VerifiedLaunchResult>(
  launch: () => T,
  options: FeatureOptions,
): T {
  const semDir = process.env.FLOW_LAUNCH_SEM_DIR ?? flowLaunchSemDir();
  const slots = resolveLaunchConcurrency(process.env);
  const semOpts =
    options.launchSemTimeoutMs !== undefined
      ? { timeoutMs: options.launchSemTimeoutMs, pollMs: 5 }
      : {};
  return withTestSemaphore(semDir, slots, launch, semOpts).result;
}

/**
 * File-signal-derived hint for a collision message: `attach` for a live
 * pipeline, `resume` for a dead/stale one, `unknown` when there's no
 * liveness signal to derive a verdict from (no recorded state, or an
 * old-format state file predating `pid`/`procStartedAt`). Selects MESSAGE
 * TEXT only — every caller makes its own block/skip decision independently
 * of this verdict. `pidStartEpoch` is threaded through explicitly (rather
 * than relying on `livenessOf`'s own internal default) so callers — and
 * their tests — resolve it through this module's own imported binding.
 */
function collisionHint(
  existingState: PipelineState | null,
): "attach" | "resume" | "unknown" {
  if (existingState == null) return "unknown";
  const verdict = livenessOf(existingState, { pidStartEpoch });
  if (verdict === "alive") return "attach";
  if (verdict === "dead" || verdict === "stale") return "resume";
  return "unknown";
}

/**
 * First non-colliding slug starting from the bare `base`, then `base-2`,
 * `base-3`, …, bounded by MAX_SUFFIX_ATTEMPTS (returns null on exhaustion). A
 * candidate collides when its tmux window exists OR a state file for it
 * survives — the dual window+state check mirrors `worktree-slot.ts`'s
 * `findAvailableSlot`, so a suffixed slug never clobbers a crashed-but-recorded
 * pipeline whose window was closed but whose `<slug>.json` state remains. A
 * skipped STATE-carrying candidate (window-only collisions stay silent, same
 * as before) gets a liveness-derived stderr note — control flow (which
 * candidate is chosen, when null is returned) is unchanged either way.
 */
function firstAvailableSlug(base: string, stateDir?: string): string | null {
  for (let i = 1; i <= MAX_SUFFIX_ATTEMPTS; i++) {
    const candidate = i === 1 ? base : `${base}-${i}`;
    const existingState = readState(candidate, stateDir);
    if (!windowExists(candidate) && existingState == null) {
      return candidate;
    }
    const hint = collisionHint(existingState);
    if (hint === "attach") {
      console.error(
        dim(
          `flow feature create: slug '${candidate}' is already running; skipping — attach with \`flow attach ${candidate}\` if you meant to use it.`,
        ),
      );
    } else if (hint === "resume") {
      console.error(
        dim(
          `flow feature create: slug '${candidate}' exists but isn't running; skipping — resume it with \`flow feature resume ${candidate}\` if you meant to use it.`,
        ),
      );
    }
  }
  return null;
}
