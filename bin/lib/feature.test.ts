import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock node:fs's readSync so the multi-slug --resume preview's confirm() is
// drivable from tests. Everything else (real mkdtempSync / writeState reads /
// existsSync) passes through via `...actual`. The real fs.readSync property
// isn't reconfigurable, so vi.spyOn fails — vi.mock at module scope is the
// only seam (mirrors done.test.ts).
const readSyncMock = vi.hoisted(() =>
  vi.fn<(fd: number, buf: Buffer, ...rest: unknown[]) => number>(() => 0),
);
vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  return { ...actual, readSync: readSyncMock };
});

// Mock tmux primitives so the resume happy/refusal paths don't shell out.
// The mocks are toggled per-test via the exported handles below.
const tmuxMock = vi.hoisted(() => ({
  windowExists: vi.fn<(name: string) => boolean>(() => false),
  isPaneAlive: vi.fn<(name: string) => boolean>(() => false),
  // feature.ts now launches windows through the liveness-verified wrappers, so the
  // mock drives those (not the bare createWindow/respawnWindow). They default
  // to ok so the happy paths still pass without per-test setup. The 5th arg is
  // the deps object carrying the injected `consumed` state-file-poll predicate.
  createWindowVerified: vi.fn<
    (
      name: string,
      cwd: string,
      command: string[],
      seed: string,
      deps?: {
        consumed?: () => boolean;
        seedCorrupted?: () => boolean;
        onProgress?: (ms: number) => void;
      },
    ) => {
      status: "started" | "launched-not-confirmed" | "failed";
      stderr: string;
    }
  >(() => ({ status: "started", stderr: "" })),
  respawnWindowVerified: vi.fn<
    (
      name: string,
      cwd: string,
      command: string[],
      seed: string,
      deps?: {
        consumed?: () => boolean;
        seedCorrupted?: () => boolean;
        onProgress?: (ms: number) => void;
      },
    ) => {
      status: "started" | "launched-not-confirmed" | "failed";
      stderr: string;
    }
  >(() => ({ status: "started", stderr: "" })),
  // feature.ts now also captures a crash-safe liveness signal right after a
  // successful launch (panePid + liveness.pidStartEpoch). A deterministic
  // fake pid keeps every pre-existing launch-path test passing unmodified —
  // panePid is a genuinely new call site those tests never anticipated.
  panePid: vi.fn<(slug: string) => number | null>(() => 4242),
  // Best-effort @flow-kind publish — defaults to ok so the happy paths pass
  // without per-test setup. Mirrors bin/lib/epic.test.ts's tmuxMock.
  setPaneKind: vi.fn<
    (slug: string, kind: string) => { ok: boolean; stderr: string }
  >(() => ({ ok: true, stderr: "" })),
  // Best-effort epic tree-view publish (OQ-1) — defaults to ok so the
  // happy paths pass without per-test setup.
  setWindowEpic: vi.fn<
    (slug: string, epicSlug: string) => { ok: boolean; stderr: string }
  >(() => ({ ok: true, stderr: "" })),
  // Best-effort badge republish on a fresh-window resume.
  publishStateBadges: vi.fn<
    (state: { slug: string; phase: string }) => {
      ok: boolean;
      stderr: string;
    }
  >(() => ({ ok: true, stderr: "" })),
  capturePaneBySlug: vi.fn<(slug: string) => string>(() => ""),
  FLOW_SESSION: "flow",
  SEED_CORRUPTED_STDERR:
    "seed delivery corrupted — the launch prompt did not arrive intact",
}));
vi.mock("./tmux", () => tmuxMock);

// Mock ./models-config so the reader functions' `read` parameter defaults to
// a no-config stub instead of defaultReadConfigFile: the host's real
// ~/.flow/config.json (e.g. models.default: "opus") must never leak into
// tests that omit deps.readConfig. Tests that DO pass readConfig still
// exercise the real logic through the explicit argument.
vi.mock("./models-config", async () => {
  const actual =
    await vi.importActual<typeof import("./models-config")>("./models-config");
  type ReadConfigFile = typeof actual.defaultReadConfigFile;
  const noConfig: ReadConfigFile = () => undefined;
  return {
    ...actual,
    readPhaseModel: (phase: string, read: ReadConfigFile = noConfig) =>
      actual.readPhaseModel(phase, read),
    readDefaultModel: (read: ReadConfigFile = noConfig) =>
      actual.readDefaultModel(read),
    collectModelConfigWarnings: (read: ReadConfigFile = noConfig) =>
      actual.collectModelConfigWarnings(read),
  };
});

// Mock ./launch-config for the IDENTICAL reason as ./models-config above: the
// host's real ~/.flow/config.json can carry a populated `launch` block, which
// must never leak into the ~3900 lines of exact-argv/exact-state assertions
// below. Tests that DO pass readConfig still exercise the real logic through
// the explicit argument.
vi.mock("./launch-config", async () => {
  const actual =
    await vi.importActual<typeof import("./launch-config")>("./launch-config");
  type ReadConfigFile = typeof actual.readLaunchDefaults extends (
    read?: infer R,
  ) => unknown
    ? R
    : never;
  const noConfig: ReadConfigFile = () => undefined;
  return {
    ...actual,
    readLaunchDefaults: (read: ReadConfigFile = noConfig) =>
      actual.readLaunchDefaults(read),
    collectLaunchConfigWarnings: (read: ReadConfigFile = noConfig) =>
      actual.collectLaunchConfigWarnings(read),
  };
});

// feature.ts pairs panePid with liveness.pidStartEpoch to persist
// pid/procStartedAt on a successful launch, and calls livenessOf for the
// collision-message branch. Stub pidStartEpoch to a deterministic fake epoch
// so no test ever shells out to a real `ps`; livenessOf is left as the REAL
// implementation (a pure `process.kill(pid, 0)` probe, no subprocess) so
// collision-message tests can drive alive/dead/stale verdicts deterministically
// via `process.pid` (always alive) vs a guaranteed-dead sentinel pid.
const FAKE_PROC_STARTED_AT = 1_700_000_000;
vi.mock("./liveness", async () => {
  const actual =
    await vi.importActual<typeof import("./liveness")>("./liveness");
  return {
    ...actual,
    pidStartEpoch: vi.fn<(pid: number) => number | null>(
      () => FAKE_PROC_STARTED_AT,
    ),
  };
});

import { flowClaudeHome, installedHelperPath } from "./paths";
import {
  FLOW_MERGE_ALLOW_RULE,
  FLOW_OVERRIDE_ALLOW_RULES,
} from "./merge-allow-rule";
import {
  FLOW_EXEC_REVIEW_ALLOW_RULES,
  FLOW_REVIEW_BG_ALLOW_RULES,
  FLOW_NARROW_ALLOW_RULES,
  FLOW_NEVER_ALLOW_HELPERS,
  FLOW_ROUTINE_ALLOW_RULES,
} from "./pipeline-allow-rules";
import {
  GRANT_DENY_RULES,
  PLAYWRIGHT_INSTALL_DENY_RULES,
} from "./secret-deny-rules";
import {
  runNew as runNewReal,
  runFeatureCli as runFeatureCliReal,
  deriveWorktreePath,
  resumeWorktree,
  ensureLaunchSettings,
  launchSettingsPermissions,
  flowPipelineResumeSeed,
  resolveBgLoopGuardCommand,
  resolveOrphanSweepHookCommand,
  resolveRequestEchoHookCommand,
  resolveSeedHookCommand,
  type FeatureOptions,
} from "./feature";
import { reserveWorktreeSlot } from "./worktree-slot";
import { assertHermeticTestPath } from "./hermetic-test-path";

// The launcher backend now defaults to PLAIN (flag > state > config >
// default); this file's specs exercise the tmux path, so the wrappers pin
// `launcher: "tmux"` while letting individual specs override (the plain
// dispatch + flag-parsing specs pass their own `launcher`/flags).
//
// `pluginRootsScan: () => []` is pinned the same way: this file's ~26
// exact-argv assertions predate --plugin-dir and must stay byte-identical
// regardless of what plugin roots happen to be materialized on the machine
// running the suite (the real default, `scanPluginRoots()`, reads
// the claude-home skills dir — resolved at call time, which now
// sees vitest.setup.ts's sandbox HOME, but earlier tests in this file may
// materialize plugin roots into it). Individual specs override it to exercise the
// roots-present cases.
//
// `reserveWorktree` is stubbed the same way: the real reservation mkdirs a
// sibling of the repo in the shared os.tmpdir(), outside every per-test temp
// dir, so the default returns the deterministic slot without creating anything.
// Reservation specs opt in with `realReserve`.
// Per-test temp overlays dir the wrappers default to, so no launch in this
// file can prune or read the host-wide overlays dir against a temp stateDir.
let defaultOverlaysDir: string;
const stubReserve: NonNullable<FeatureOptions["reserveWorktree"]> = (
  slug,
  repo,
) => ({ branchName: slug, worktreeDir: deriveWorktreePath(repo, slug) });
const runNew = (input: string, options: FeatureOptions = {}) =>
  runNewReal(input, {
    launcher: "tmux",
    tmuxOnPath: () => true,
    pluginRootsScan: () => [],
    reserveWorktree: stubReserve,
    overlaysDir: defaultOverlaysDir,
    startWorktreeSweep: () => undefined,
    ...options,
  });
const runFeatureCli = (args: string[], options: FeatureOptions = {}) =>
  runFeatureCliReal(args, {
    launcher: "tmux",
    tmuxOnPath: () => true,
    pluginRootsScan: () => [],
    reserveWorktree: stubReserve,
    overlaysDir: defaultOverlaysDir,
    startWorktreeSweep: () => undefined,
    ...options,
  });
const runFeatureCliStubbedReserve = (
  args: string[],
  options: FeatureOptions = {},
) =>
  runFeatureCliReal(args, {
    reserveWorktree: stubReserve,
    overlaysDir: defaultOverlaysDir,
    startWorktreeSweep: () => undefined,
    ...options,
  });
import {
  writeState,
  readState,
  requestFilePath,
  PHASE_MODEL_FLAGS,
  type PipelineState,
} from "./state";
import { materializeSkillOverlay } from "./skill-overlay";
import { LEAN_FEATURES } from "./lean-session-settings";
import * as grantsModule from "./manager-grants";
import { readManagerLog } from "./manager-log";
import { tildePath } from "./trust-dialog";

let stateDir!: string;
let repoDir!: string;
let semDir!: string;
let errors!: string[];
let logs!: string[];
let reservedToClean: string[] = [];

const realReserve: NonNullable<FeatureOptions["reserveWorktree"]> = (
  slug,
  repo,
) => {
  const slot = reserveWorktreeSlot(slug, deriveWorktreePath(repo, slug), repo);
  reservedToClean.push(slot.worktreeDir);
  return slot;
};

beforeEach(() => {
  tmuxMock.capturePaneBySlug.mockReset().mockReturnValue("");
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-new-"));
  defaultOverlaysDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "flow-new-overlays-"),
  );
  repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-new-repo-"));
  // Redirect the host-wide launch semaphore off the real ~/.flow so the whole
  // suite's launches stay hermetic (feature.ts honors this env override).
  semDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-new-sem-"));
  process.env.FLOW_LAUNCH_SEM_DIR = semDir;
  // Redirect the flow-scoped --settings file off the real ~/.flow too, so any
  // test that omits `command` (and so builds the real argv) writes to a temp.
  process.env.FLOW_LAUNCH_SETTINGS_PATH = path.join(
    semDir,
    "launch-settings.json",
  );
  delete process.env.FLOW_LAUNCH_CONCURRENCY;
  errors = [];
  logs = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  });
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  });
  tmuxMock.windowExists.mockReset().mockReturnValue(false);
  tmuxMock.isPaneAlive.mockReset().mockReturnValue(false);
  tmuxMock.createWindowVerified
    .mockReset()
    .mockReturnValue({ status: "started", stderr: "" });
  tmuxMock.respawnWindowVerified
    .mockReset()
    .mockReturnValue({ status: "started", stderr: "" });
  tmuxMock.panePid.mockReset().mockReturnValue(4242);
  tmuxMock.publishStateBadges
    .mockReset()
    .mockReturnValue({ ok: true, stderr: "" });
  readSyncMock.mockReset().mockReturnValue(0);
});

/**
 * A guaranteed-not-alive pid, for TASK B collision-message tests exercising
 * the real (unmocked) `isProcessAlive`/`livenessOf` without spawning
 * anything. Mirrors `lock.test.ts`'s `pickDeadPid` helper.
 */
function pickDeadPid(): number {
  for (const candidate of [999999, 998123, 987654]) {
    try {
      process.kill(candidate, 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ESRCH") return candidate;
    }
  }
  throw new Error("could not find a dead PID for the test");
}

function declinePrompt(): void {
  readSyncMock.mockImplementation((_fd, buf) => {
    const bytes = Buffer.from("n\n");
    bytes.copy(buf as Buffer);
    return bytes.length;
  });
}

function acceptPrompt(): void {
  readSyncMock.mockImplementation((_fd, buf) => {
    const bytes = Buffer.from("y\n");
    bytes.copy(buf as Buffer);
    return bytes.length;
  });
}

// runFresh probes windowExists twice now: the up-front "already exists" guard
// (false = proceed) and the pre-persist Mode-2 re-check (true = window still
// present). Default both for a happy fresh launch. Resume tests are unaffected
// (runResume calls windowExists once) and keep the beforeEach default.
function freshWindowOk(): void {
  tmuxMock.windowExists
    .mockReset()
    .mockReturnValueOnce(false)
    .mockReturnValue(true);
}

afterEach(() => {
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(repoDir, { recursive: true, force: true });
  fs.rmSync(semDir, { recursive: true, force: true });
  fs.rmSync(defaultOverlaysDir, { recursive: true, force: true });
  for (const d of reservedToClean)
    fs.rmSync(d, { recursive: true, force: true });
  reservedToClean = [];
  delete process.env.FLOW_LAUNCH_SEM_DIR;
  delete process.env.FLOW_LAUNCH_SETTINGS_PATH;
  delete process.env.FLOW_LAUNCH_CONCURRENCY;
  vi.restoreAllMocks();
});

function seedState(slug: string, repo = repoDir): void {
  writeState(
    {
      slug,
      phase: "verifying",
      repo,
      updatedAt: new Date().toISOString(),
    },
    stateDir,
  );
}

describe("runNew --resume", () => {
  it("rejects an empty name", () => {
    const code = runNew("", { resume: true, stateDir });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/<name> is required/);
  });

  it("rejects whitespace-only names", () => {
    const code = runNew("   ", { resume: true, stateDir });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/<name> is required/);
  });

  it("rejects names that are not already valid slugs", () => {
    // Resume takes a slug, not a description: 'CSV Export' wouldn't round-trip.
    const code = runNew("CSV Export", { resume: true, stateDir });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/not a valid pipeline name/);
  });

  it("refuses when no state file exists for the slug", () => {
    const code = runNew("ghost", { resume: true, stateDir });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/no pipeline state for 'ghost'/);
    expect(errors[1]).toMatch(/run `flow feature create <description>`/);
  });

  it.each([
    ["epic-design", "flow epic create --resume"],
    ["epic-run", "flow epic run"],
  ] as const)(
    "refuses a %s slug, names the epic command, and launches nothing",
    (kind, command) => {
      writeState(
        {
          slug: "epic-slug",
          phase: "epic-designing",
          kind,
          repo: repoDir,
          updatedAt: new Date().toISOString(),
        },
        stateDir,
      );
      const code = runNew("epic-slug", { resume: true, stateDir });
      expect(code).toBe(1);
      expect(errors.join("\n")).toContain(
        `'epic-slug' is an ${kind} window, not a feature pipeline`,
      );
      expect(errors.join("\n")).toContain(`run \`${command} epic-slug\``);
      expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
      expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
    },
  );

  it("refuses a kind-less epic (phase-derived fallback) too, but not a kind-less feature", () => {
    writeState(
      {
        slug: "old-epic",
        phase: "epic-pr-open",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    expect(runNew("old-epic", { resume: true, stateDir })).toBe(1);
    expect(errors.join("\n")).toContain("flow epic create --resume old-epic");
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("does not refuse a feature pipeline that belongs to an epic (kind feature)", () => {
    writeState(
      {
        slug: "epic-child",
        phase: "verifying",
        kind: "feature",
        epic: { slug: "some-epic", featureId: "epic-child" },
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    runNew("epic-child", { resume: true, stateDir });
    expect(errors.join("\n")).not.toMatch(/window, not a feature pipeline/);
  });

  it("does not write state on a refusal path", () => {
    runNew("ghost", { resume: true, stateDir });
    expect(fs.existsSync(path.join(stateDir, "ghost.json"))).toBe(false);
  });

  it("refuses when the recorded repo path no longer exists", () => {
    const goneRepo = fs.mkdtempSync(path.join(os.tmpdir(), "flow-gone-"));
    fs.rmSync(goneRepo, { recursive: true, force: true });
    seedState("zombie", goneRepo);
    const code = runNew("zombie", { resume: true, stateDir });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/no longer exists/);
    expect(errors.join("\n")).toContain(goneRepo);
  });

  it("refuses when the pane is still alive (live supervisor)", () => {
    seedState("alive-one");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(true);
    const code = runNew("alive-one", { resume: true, stateDir });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/is still running/);
    expect(errors.join("\n")).toMatch(/flow attach alive-one/);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("--resume --force reclaims a live-idle pane in place (respawns instead of refusing)", () => {
    // The epic orchestrator's autonomous-retry path: a needs-human/gated/CI-fail
    // feature window is alive-but-idle, and --force respawns it via the SAME
    // respawnWindowVerified branch the dead-pane path uses.
    seedState("alive-forced");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(true);
    const code = runFeatureCli(["resume", "alive-forced", "--force"], {
      stateDir,
      launchSettingsPath: path.join(stateDir, "launch-settings.json"),
    });
    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(
      /reclaiming live-idle pane for alive-forced/,
    );
    // The refusal message must NOT fire under --force.
    expect(errors.join("\n")).not.toMatch(/is still running/);
  });

  it("--resume WITHOUT --force still refuses a live pane (existing behavior preserved)", () => {
    seedState("alive-noforce");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(true);
    const code = runFeatureCli(["resume", "alive-noforce"], { stateDir });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/is still running/);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("--resume --force on a dead pane behaves like a normal resume (respawn, no reclaim notice)", () => {
    seedState("dead-forced");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runFeatureCli(["resume", "dead-forced", "--force"], {
      stateDir,
      launchSettingsPath: path.join(stateDir, "launch-settings.json"),
    });
    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    // Dead pane never triggers the live-idle reclaim notice.
    expect(errors.join("\n")).not.toMatch(/reclaiming live-idle pane/);
  });

  it("respawns the existing window when state exists and pane is dead", () => {
    seedState("crashed");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runNew("crashed", {
      resume: true,
      stateDir,
      launchSettingsPath: settingsPath,
    });
    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    const [, cwd, command, seed] =
      tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(cwd).toBe(repoDir);
    // The argv carries no seed in the built argv — just the claude flags + --settings.
    // The seed is appended on the launch line by the launcher (the 4th arg below).
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=crashed",
      "claude",
      "--add-dir",
      deriveWorktreePath(repoDir, "crashed"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "crashed",
      "--settings",
      settingsPath,
    ]);
    // Contract: the resume seed prefix is what the supervisor parses to detect
    // resume mode. SKILL.md hard-codes the literal string; if this assertion
    // ever fails, update both ends in lockstep. Appended on the launch line (4th arg).
    expect(seed).toBe(
      "[pipeline-slug: crashed] Use the /flow-pipeline skill in --resume mode for: crashed",
    );
    expect(logs[0]).toBe("flow:crashed");
    // Cross-verb voice: the second line uses the stable `flow feature resume:` prose
    // voice. Non-TTY (vitest) → no ANSI on either line.
    expect(logs[1]).toBe(
      "flow feature resume: resumed — attach with `flow attach crashed`",
    );
  });

  it("republishes @flow-epic on resume of an epic-launched pipeline (setWindowEpic called with preResume.epic.slug)", () => {
    writeState(
      {
        slug: "epic-resume",
        phase: "verifying",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        epic: { slug: "my-epic", featureId: "feature-a" },
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runNew("epic-resume", {
      resume: true,
      stateDir,
      launchSettingsPath: path.join(stateDir, "launch-settings.json"),
    });
    expect(code).toBe(0);
    expect(tmuxMock.setWindowEpic).toHaveBeenCalledWith(
      "epic-resume",
      "my-epic",
    );
  });

  it("does NOT publish @flow-epic on resume of a non-epic pipeline", () => {
    seedState("crashed-no-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runNew("crashed-no-epic", {
      resume: true,
      stateDir,
      launchSettingsPath: path.join(stateDir, "launch-settings.json"),
    });
    expect(code).toBe(0);
    expect(tmuxMock.setWindowEpic).not.toHaveBeenCalled();
  });

  it("republishes badges from the recorded state on resume, for both a fresh window and a respawn", () => {
    writeState(
      {
        slug: "badge-resume",
        phase: "gated",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(false);
    expect(runNew("badge-resume", { resume: true, stateDir })).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges.mock.calls[0]?.[0]).toMatchObject({
      slug: "badge-resume",
      phase: "gated",
    });

    tmuxMock.publishStateBadges.mockClear();
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    expect(runNew("badge-resume", { resume: true, stateDir })).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalled();
    expect(tmuxMock.publishStateBadges).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges.mock.calls[0]?.[0]).toMatchObject({
      slug: "badge-resume",
      phase: "gated",
    });
  });

  it("recreates the window when tmux has lost it (no window, dead pane)", () => {
    seedState("tmux-bounced");
    tmuxMock.windowExists.mockReturnValue(false);
    const code = runNew("tmux-bounced", { resume: true, stateDir });
    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
  });

  it("does not touch phase/repo/updatedAt on entry — only adds the pid/procStartedAt liveness signal and this resume's own seed", () => {
    // Was a byte-identical before/after pin; a successful resume now ALSO
    // folds in the crash-safe pid/procStartedAt capture (TASK A) and records
    // its OWN seed before the baseline read (Task 2), so the file is no
    // longer untouched — but every field the supervisor owns (phase, repo,
    // updatedAt, …) must still survive exactly as seeded.
    seedState("preserve");
    tmuxMock.windowExists.mockReturnValue(true);
    const before = JSON.parse(
      fs.readFileSync(path.join(stateDir, "preserve.json"), "utf8"),
    );
    runNew("preserve", { resume: true, stateDir });
    const after = JSON.parse(
      fs.readFileSync(path.join(stateDir, "preserve.json"), "utf8"),
    );
    expect(after).toEqual({
      ...before,
      pid: 4242,
      procStartedAt: FAKE_PROC_STARTED_AT,
      // Additive: a tmux resume now also stamps the backend it ran under.
      launcher: "tmux",
      // Additive: launch breadcrumb (attempts + outcome) folded post-launch.
      launchAttempts: 1,
      launchOutcome: "started",
      // Additive: this resume attempt's own seed, recorded before delivery.
      seed: flowPipelineResumeSeed("preserve"),
      // Additive: a pipeline saved before the switch list existed takes the
      // current setting (all four by default) and saves it.
      disabledFeatures: [...LEAN_FEATURES],
    });
  });

  it("degrades gracefully when panePid returns null on a successful resume (no pid/procStartedAt written)", () => {
    seedState("preserve-null-pid");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.panePid.mockReset().mockReturnValue(null);
    const code = runNew("preserve-null-pid", { resume: true, stateDir });
    expect(code).toBe(0);
    const written = JSON.parse(
      fs.readFileSync(path.join(stateDir, "preserve-null-pid.json"), "utf8"),
    );
    expect(written.pid).toBeUndefined();
    expect(written.procStartedAt).toBeUndefined();
  });

  it.each([
    ["the launch fails", "failed", false],
    ["the launch is confirmed", "started", true],
  ] as const)(
    "tmux resume saves the back-filled list and clears an invalid window only when %s",
    (_label, status, saved) => {
      writeState(
        {
          slug: "tmux-save",
          phase: "verifying",
          repo: repoDir,
          autoCompactWindow: "50k",
          updatedAt: new Date().toISOString(),
        },
        stateDir,
      );
      tmuxMock.windowExists.mockReturnValue(true);
      tmuxMock.respawnWindowVerified.mockReturnValue({ status, stderr: "" });
      runNew("tmux-save", {
        resume: true,
        stateDir,
        retrySleepMs: 0,
        readConfig: () => ({}),
      });
      const after = readState("tmux-save", stateDir)!;
      expect(after.disabledFeatures).toEqual(
        saved
          ? ["artifact", "workflows", "connectors", "syncedSkills"]
          : undefined,
      );
      expect(after.autoCompactWindow).toBe(saved ? undefined : "50k");
    },
  );

  it("tmux resume saves the back-filled list even when the pane pid cannot be resolved", () => {
    seedState("tmux-save-nopid");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.panePid.mockReset().mockReturnValue(null);
    runNew("tmux-save-nopid", {
      resume: true,
      stateDir,
      readConfig: () => ({}),
    });
    const after = readState("tmux-save-nopid", stateDir)!;
    expect(after.disabledFeatures).toEqual([
      "artifact",
      "workflows",
      "connectors",
      "syncedSkills",
    ]);
    expect(after.pid).toBeUndefined();
  });

  it.each([
    [
      "links a Google file",
      "see https://docs.google.com/document/d/1",
      false,
      true,
    ],
    ["has no Google link", "plain request", undefined, false],
    ["has no request file", undefined, undefined, false],
  ] as const)(
    "resume of a legacy pipeline whose request %s back-fills connectors accordingly",
    (_label, request, _unused, kept) => {
      seedState("legacy-google");
      if (request !== undefined)
        fs.writeFileSync(requestFilePath("legacy-google", stateDir), request);
      tmuxMock.windowExists.mockReturnValue(true);
      runNew("legacy-google", {
        resume: true,
        stateDir,
        readConfig: () => ({}),
      });
      const list = readState("legacy-google", stateDir)!.disabledFeatures!;
      expect(list.includes("connectors")).toBe(!kept);
      expect(errors.join("\n").includes("kept connectors on")).toBe(kept);
    },
  );

  it("resume leaves a saved switch list alone even when the request links a Google file", () => {
    writeState(
      {
        slug: "saved-list",
        phase: "verifying",
        repo: repoDir,
        disabledFeatures: ["connectors"],
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    fs.writeFileSync(
      requestFilePath("saved-list", stateDir),
      "https://drive.google.com/file/d/1",
    );
    tmuxMock.windowExists.mockReturnValue(true);
    runNew("saved-list", { resume: true, stateDir, readConfig: () => ({}) });
    expect(readState("saved-list", stateDir)!.disabledFeatures).toEqual([
      "connectors",
    ]);
    expect(errors.join("\n")).not.toContain("kept connectors on");
  });

  it("surfaces the tmux failure when the verified respawn returns non-ok", () => {
    seedState("respawn-fail");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.respawnWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "can't find session: flow",
    });
    const code = runNew("respawn-fail", {
      resume: true,
      stateDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/claude exited immediately after launch/);
    expect(errors.join("\n")).toContain("can't find session: flow");
  });

  it("wires a resume consumed predicate that gates on updatedAt advancing past the baseline", () => {
    // On resume the phase is already past `starting`, so consumption is keyed on
    // `updatedAt` moving off the pre-respawn value, not on a phase change.
    const baseline = new Date(Date.now() - 10_000).toISOString();
    writeState(
      {
        slug: "resumed",
        phase: "verifying",
        repo: repoDir,
        updatedAt: baseline,
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    let consumedFn: (() => boolean) | undefined;
    tmuxMock.respawnWindowVerified.mockImplementation(
      (_name, _cwd, _command, _seed, deps) => {
        consumedFn = deps?.consumed;
        return { status: "started", stderr: "" };
      },
    );
    const code = runNew("resumed", { resume: true, stateDir });
    expect(code).toBe(0);
    expect(consumedFn).toBeDefined();
    // updatedAt still equals the baseline → not yet consumed.
    expect(consumedFn!()).toBe(false);
    // The resumed supervisor bumps updatedAt → the predicate flips true.
    writeState(
      {
        slug: "resumed",
        phase: "verifying",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(true);
  });

  it("resume clears a pre-existing seedIngest record before the baseline read, so consumed() requires a fresh verified record", () => {
    // Regression (pre-Task-2): the seed-ingested hook records the ingestion on
    // the ORIGINAL fresh launch, and a resume that never cleared it would let a
    // bare presence check short-circuit consumed() true on the
    // first probe off the stale record — skipping the resume-seed send-keys (the
    // double-submit guard) and latching a false-success resume that never
    // delivered the seed. runResume now clears `seedIngest` (starting a new
    // epoch) BEFORE the baseline is captured, so the pre-existing value must not
    // survive into the resume attempt at all — asserted directly below, not
    // just inferred from consumed()'s later behaviour (which would otherwise
    // pass for the coincidental reason that markerBaseline is now always
    // undefined post-clear, silently stopping covering this regression).
    const baseline = new Date(Date.now() - 10_000).toISOString();
    const staleMarker = new Date(Date.now() - 9_000).toISOString();
    writeState(
      {
        slug: "stale-marker",
        phase: "verifying",
        repo: repoDir,
        updatedAt: baseline,
        seedIngest: { at: staleMarker, outcome: "verified" },
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    let consumedFn: (() => boolean) | undefined;
    tmuxMock.respawnWindowVerified.mockImplementation(
      (_name, _cwd, _command, _seed, deps) => {
        consumedFn = deps?.consumed;
        return { status: "started", stderr: "" };
      },
    );
    const code = runNew("stale-marker", { resume: true, stateDir });
    expect(code).toBe(0);
    expect(consumedFn).toBeDefined();
    // The pre-existing record must not survive into the resume's baseline.
    expect(readState("stale-marker", stateDir)?.seedIngest).toBeUndefined();
    // Cleared record + unchanged updatedAt → NOT consumed.
    expect(consumedFn!()).toBe(false);
    // An `unverified` record with a FRESH `at` must NOT satisfy the baseline —
    // "the hook ran but could not compare" is not "the seed arrived".
    writeState(
      {
        ...readState("stale-marker", stateDir)!,
        seedIngest: {
          at: new Date().toISOString(),
          outcome: "unverified",
          reason: "stdin-timeout",
        },
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(false);
    // The resumed session's hook writes a FRESH `verified` record → flips.
    writeState(
      {
        ...readState("stale-marker", stateDir)!,
        seedIngest: { at: new Date().toISOString(), outcome: "verified" },
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(true);
  });

  it("resume launcher timeout leaves phase/repo/updatedAt unchanged, never deletes state, but does record this attempt's own seed (symmetry)", () => {
    // A respawn that never consumes returns ok:false → exit 1, but runResume must
    // NOT kill the window (mocked launcher) and must NOT rewrite phase/repo/
    // updatedAt or delete state: the window pre-existed the resume. Task 2's
    // pre-baseline seed write DOES land unconditionally before the retry loop
    // (it must — flow-seed-ingested-hook needs `state.seed` recorded before
    // the live session can ever submit a prompt for it to compare against),
    // so the file is no longer byte-identical, only unchanged in every field
    // the supervisor owns.
    seedState("resume-timeout");
    const before = JSON.parse(
      fs.readFileSync(path.join(stateDir, "resume-timeout.json"), "utf8"),
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.respawnWindowVerified.mockReturnValue({
      status: "failed",
      stderr:
        "tmux window respawned but claude died before the seed was confirmed consumed (pane not alive)",
    });
    const code = runNew("resume-timeout", {
      resume: true,
      stateDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(1);
    expect(fs.existsSync(path.join(stateDir, "resume-timeout.json"))).toBe(
      true,
    );
    const after = JSON.parse(
      fs.readFileSync(path.join(stateDir, "resume-timeout.json"), "utf8"),
    );
    expect(after).toEqual({
      ...before,
      seed: flowPipelineResumeSeed("resume-timeout"),
    });
  });

  it("BLOCKING regression: resume captures the updatedAt baseline ONCE before the retry loop (Task 4), and the non-destructive timeout makes that safe", () => {
    // Story 5 / Task 4: the resume `consumed()` predicate now compares against the
    // ORIGINAL pre-resume baseline captured ONCE before `launchWithRetry`, not a
    // per-attempt re-read. Paired with Task 3's non-destructive timeout (a
    // live-but-slow resume is `launched-not-confirmed`, never respawn-killed),
    // this fixes the working-session-killed bug. ACCEPTED rare trade-off: a
    // dead-then-retried resume whose first attempt bumped `updatedAt` reads
    // "consumed" on the next attempt — that only means the supervisor DID start
    // at some point, and resume-over-it is the user's intent. So attempt 1 reads
    // false (updatedAt == baseline) and attempt 2 reads TRUE (the once-captured
    // baseline; attempt 1's bump is now past it).
    const baseline = new Date(Date.now() - 10_000).toISOString();
    writeState(
      {
        slug: "resumed",
        phase: "verifying",
        repo: repoDir,
        updatedAt: baseline,
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const consumedAtLaunch: boolean[] = [];
    tmuxMock.respawnWindowVerified
      .mockReset()
      .mockImplementationOnce((_name, _cwd, _command, _seed, deps) => {
        consumedAtLaunch.push(deps!.consumed!());
        // The resumed supervisor bumps updatedAt (advances) then the pane dies.
        writeState(
          {
            slug: "resumed",
            phase: "verifying",
            repo: repoDir,
            updatedAt: new Date().toISOString(),
          },
          stateDir,
        );
        return {
          status: "failed",
          stderr:
            "tmux window respawned but claude died before the seed was confirmed consumed (pane not alive)",
        };
      })
      .mockImplementationOnce((_name, _cwd, _command, _seed, deps) => {
        consumedAtLaunch.push(deps!.consumed!());
        return { status: "started", stderr: "" };
      });
    const code = runNew("resumed", { resume: true, stateDir, retrySleepMs: 0 });
    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(2);
    // Once-captured baseline: attempt 1 false, attempt 2 true (the accepted
    // rare false-success the non-destructive timeout makes harmless).
    expect(consumedAtLaunch).toEqual([false, true]);
  });
});

describe("runFresh resume — still starting", () => {
  it("still starting (resume): launched-not-confirmed exits 0 with the trust-question hint and no 'resumed' claim", () => {
    seedState("slow-resume");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.respawnWindowVerified.mockReturnValue({
      status: "launched-not-confirmed",
      stderr: "",
    });
    const code = runNew("slow-resume", {
      resume: true,
      stateDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:slow-resume");
    expect(logs.join("\n")).not.toContain("resumed");
    const err = errors.join("\n");
    expect(err).toContain("supervisor still starting");
    expect(err).toContain("Yes, I trust this folder");
    expect(err).toContain("Yes, add it");
    expect(err).toContain("press Enter");
  });
});

describe("runFeatureCli --resume (multi-slug)", () => {
  it("resumes each slug sequentially with the per-slug resume seed and exits 0", () => {
    seedState("x");
    seedState("y");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);

    const code = runFeatureCli(["resume", "x", "y", "--yes"], { stateDir });

    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(2);
    // The seed is the 4th arg (launch-line delivery), no longer the argv tail.
    const launched = tmuxMock.respawnWindowVerified.mock.calls.map(
      ([name, , , seed]) => ({ name, prompt: seed }),
    );
    expect(launched).toContainEqual({
      name: "x",
      prompt:
        "[pipeline-slug: x] Use the /flow-pipeline skill in --resume mode for: x",
    });
    expect(launched).toContainEqual({
      name: "y",
      prompt:
        "[pipeline-slug: y] Use the /flow-pipeline skill in --resume mode for: y",
    });
  });

  it("is sequential and fail-soft — a live-pane slug is skipped, the rest resume, exit 1", () => {
    seedState("x");
    seedState("alive");
    seedState("y");
    // `alive` has a live pane; x and y are crashed (dead pane). windowExists is
    // true for all three; only `alive` reports a live pane.
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockImplementation((name: string) => name === "alive");

    const code = runFeatureCli(["resume", "x", "alive", "y", "--yes"], {
      stateDir,
    });

    expect(code).toBe(1);
    const resumed = tmuxMock.respawnWindowVerified.mock.calls.map(
      ([name]) => name,
    );
    expect(resumed).toContain("x");
    expect(resumed).toContain("y");
    expect(resumed).not.toContain("alive");
    expect(errors.join("\n")).toMatch(/'alive' is still running/);
  });

  it("previews + confirms once for >=2 slugs — a declined prompt launches nothing", () => {
    seedState("x");
    seedState("y");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const stdoutWrite = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    declinePrompt();

    const code = runFeatureCli(["resume", "x", "y"], { stateDir });

    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(logs.join("\n")).toMatch(/will resume 2 pipeline\(s\)/);
    expect(logs.join("\n")).toMatch(/aborted — nothing resumed/);
    stdoutWrite.mockRestore();
  });

  it("previews + confirms once for >=2 slugs — accepting launches all", () => {
    seedState("x");
    seedState("y");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const stdoutWrite = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    acceptPrompt();

    const code = runFeatureCli(["resume", "x", "y"], { stateDir });

    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(2);
    stdoutWrite.mockRestore();
  });

  it("dedupes a repeated slug — `--resume x x` resumes `x` once via the single-slug path", () => {
    seedState("x");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const stdoutWrite = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    const code = runFeatureCli(["resume", "x", "x"], { stateDir });

    expect(code).toBe(0);
    // dedup at feature.ts:91-92 collapses the repeat to length 1, so it routes
    // through the single-slug short-circuit: one respawn, no >=2 preview,
    // and the confirm prompt (readSync) is never consulted.
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.respawnWindowVerified.mock.calls[0]![0]).toBe("x");
    expect(readSyncMock).not.toHaveBeenCalled();
    expect(logs.join("\n")).not.toMatch(/will resume/);
    stdoutWrite.mockRestore();
  });

  it("--yes bypasses the preview entirely (readSync is never consulted)", () => {
    seedState("x");
    seedState("y");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);

    const code = runFeatureCli(["resume", "x", "y", "--yes"], { stateDir });

    expect(code).toBe(0);
    expect(readSyncMock).not.toHaveBeenCalled();
    expect(logs.join("\n")).not.toMatch(/will resume/);
  });
});

describe("runNew (fresh)", () => {
  it("rejects an empty description", () => {
    const code = runNew("", { stateDir });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/description is required/);
  });

  it("does not prune the host-wide overlays dir when only stateDir is injected", () => {
    // Regression: a temp stateDir with the default overlays dir made every
    // overlay older than the grace look like a dead pipeline and deleted it.
    const stale = path.join(os.homedir(), ".flow", "overlays", "stale-slug");
    assertHermeticTestPath(stale);
    fs.mkdirSync(stale, { recursive: true });
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(stale, old, old);
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNewReal("CSV export", {
      launcher: "tmux",
      tmuxOnPath: () => true,
      pluginRootsScan: () => [],
      reserveWorktree: stubReserve,
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(fs.existsSync(stale)).toBe(true);
  });

  it("falls back to a deterministic task-<hash8> slug for purely-punctuation input", () => {
    // Item 15: aggressive slugify never returns "" — when stop-word filtering
    // (or in this case, dashing of pure punctuation) leaves nothing, slugify
    // returns task-<sha256[0..8]>(input). `flow feature create` should accept that slug
    // rather than refuse with the old "produces an empty slug" error, so
    // any input the user types is always actionable.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("---", { stateDir, cwd: repoDir, command: ["true"] });
    expect(code).toBe(0);
    const files = fs.readdirSync(stateDir);
    const matched = files.find((f) => /^task-[0-9a-f]{8}\.json$/.test(f));
    expect(
      matched,
      `expected a task-<hash8>.json in ${files.join(",")}`,
    ).toBeDefined();
  });

  it("emits the stable 'flow feature create:' voice and a raw contract first line on a fresh start", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    // First line is the machine-read contract token — no ANSI, exact shape.
    expect(logs[0]).toBe("flow:csv-export");
    expect(logs[1]).toBe(
      "flow feature create: created — attach with `flow attach csv-export`",
    );
  });

  it("starts the background worktree sweep exactly once and leaves the stdout first line unchanged", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const startWorktreeSweep = vi.fn();
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      startWorktreeSweep,
    });
    expect(code).toBe(0);
    expect(startWorktreeSweep).toHaveBeenCalledTimes(1);
    expect(logs[0]).toBe("flow:csv-export");
  });

  it("does not start the sweep for a rejected empty description", () => {
    const startWorktreeSweep = vi.fn();
    expect(runNew("", { stateDir, startWorktreeSweep })).toBe(1);
    expect(startWorktreeSweep).not.toHaveBeenCalled();
  });

  it("records the seed it intends to deliver on a fresh tmux launch", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "csv-export.json"), "utf8"),
    );
    expect(typeof raw.seed).toBe("string");
    expect(raw.seed.length).toBeGreaterThan(0);
    // Matches exactly the seed handed to the verified launcher.
    const deliveredSeed = tmuxMock.createWindowVerified.mock.calls[0]?.[3];
    expect(raw.seed).toBe(deliveredSeed);
  });

  it("does not persist autoMerge by default (absent ≡ true)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "csv-export.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("autoMerge");
  });

  it("persists autoMerge: false when autoMerge: false is passed", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      autoMerge: false,
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "csv-export.json"), "utf8"),
    );
    expect(raw.autoMerge).toBe(false);
  });

  it("does not persist waitForCopilot by default (absent ≡ false / auto-detect ON)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "csv-export.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("waitForCopilot");
  });

  it("persists waitForCopilot: true when waitForCopilot option is true", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      waitForCopilot: true,
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "csv-export.json"), "utf8"),
    );
    expect(raw.waitForCopilot).toBe(true);
  });

  it.each([
    ["1", ["FLOW_NOTIFY=1"]],
    ["0", ["FLOW_NOTIFY=0"]],
    [undefined, []],
  ])(
    "forwards FLOW_NOTIFY=%s into the env prefix only when set",
    (value, extra) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      const code = runNew("CSV export", {
        stateDir,
        cwd: repoDir,
        launchSettingsPath: path.join(stateDir, "launch-settings.json"),
        readConfig: () => ({}),
        env: value === undefined ? {} : { FLOW_NOTIFY: value },
      });
      expect(code).toBe(0);
      const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
      expect(command.slice(0, 3 + extra.length)).toEqual([
        "env",
        "FLOW_PIPELINE=1",
        "FLOW_SLUG=csv-export",
        ...extra,
      ]);
      expect(
        command.filter((a: string) => a.startsWith("FLOW_NOTIFY=")),
      ).toEqual(extra);
    },
  );

  it("launches claude with --add-dir <derived-worktree> and --settings, no seed in the built argv", () => {
    // LOAD-BEARING: omit `command` so buildLaunchCommand runs — passing
    // `command: ["true"]` would short-circuit the argv under test (issue #317).
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      // Pin: this asserts an exact argv with no --model. Without an
      // explicit empty override, this leaks the developer machine's real
      // ~/.flow/config.json models.default into the launch command.
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command, seed] = tmuxMock.createWindowVerified.mock.calls[0]!;
    // runFresh resolves the repo via `git rev-parse --show-toplevel`, which
    // returns the canonical realpath (macOS /var → /private/var), so derive
    // the expected worktree from the resolved path, not the raw temp dir. The
    // argv carries no seed in the built argv — just the flags + --settings.
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=csv-export",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "csv-export"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "csv-export",
      "--settings",
      settingsPath,
    ]);
    // No element of the argv is the seed text (it is launch-line-only now).
    expect(
      command.some((a) => a.includes("Use the /flow-pipeline skill")),
    ).toBe(false);
    // The 4th arg is the seed appended on the launch line by the launcher — a single
    // control-char-free line carrying only a REQUEST_FILE pointer; the
    // description no longer rides the seed itself.
    expect(seed).toBe(
      `[pipeline-slug: csv-export] Use the /flow-pipeline skill. REQUEST_FILE: ${requestFilePath("csv-export", stateDir)}`,
    );
    // The supervisor marker lets leaf skills detect they run inside the pipeline.
    expect(command).toContain("FLOW_PIPELINE=1");
    // The flow-scoped settings file was written (registers the hook) and never
    // touches the global ~/.claude/settings.json.
    expect(fs.existsSync(settingsPath)).toBe(true);
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    expect(settings.hooks).toHaveProperty("UserPromptSubmit");
    expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toContain(
      "flow-seed-ingested-hook",
    );
  });

  it("with no materialized plugin roots, the tmux argv is byte-identical to today (no --plugin-dir, no PATH= prefix)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      readConfig: () => ({}),
      pluginRootsScan: () => [],
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=csv-export",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "csv-export"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "csv-export",
      "--settings",
      settingsPath,
    ]);
  });

  it("with materialized plugin roots, the tmux argv carries one --plugin-dir pair per root (deterministic position) and the env prefix carries a PATH= entry", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      readConfig: () => ({}),
      pluginRootsScan: () => [
        "/roots/flow-module-core",
        "/roots/flow-module-research",
      ],
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    const worktree = deriveWorktreePath(fs.realpathSync(repoDir), "csv-export");
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=csv-export",
      // PATH= entry is omitted here — neither fake root's bin/ exists on
      // disk, so pluginBinPath filters both out (see the sibling test
      // below for the non-empty-plugin-path case).
      "claude",
      "--add-dir",
      worktree,
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "csv-export",
      "--plugin-dir",
      "/roots/flow-module-core",
      "--plugin-dir",
      "/roots/flow-module-research",
      "--settings",
      settingsPath,
    ]);
  });

  it("the tmux env prefix carries PATH= only when the plugin bin path is non-empty (a root whose bin/ exists on disk)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "flow-plugin-root-"));
    fs.mkdirSync(path.join(root, "bin"), { recursive: true });
    try {
      const code = runNew("CSV export", {
        stateDir,
        cwd: repoDir,
        launchSettingsPath: settingsPath,
        readConfig: () => ({}),
        pluginRootsScan: () => [root],
      });
      expect(code).toBe(0);
      const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
      expect(command).toContain(
        `PATH=${process.env.PATH ?? ""}:${path.join(root, "bin")}`,
      );
      expect(command).toContain("--plugin-dir");
      expect(command).toContain(root);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("fresh launched-not-confirmed: exit 0, keeps the up-front state, prints the still-starting message", () => {
    // The pane is alive but the supervisor hasn't confirmed the seed in the short
    // budget. Non-destructive: state is KEPT (the reaper backstops it), exit 0,
    // and the distinct message goes to stderr while stdout line 1 stays flow:slug.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "launched-not-confirmed",
      stderr: "",
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:csv-export");
    expect(fs.existsSync(path.join(stateDir, "csv-export.json"))).toBe(true);
    expect(errors.join("\n")).toContain(
      "launched; supervisor still starting — attach to verify",
    );
  });

  it("still starting (create): the notice names the trust question and the Enter fallback, exit 0, contract token intact", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "launched-not-confirmed",
      stderr: "",
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:csv-export");
    const err = errors.join("\n");
    expect(err).toContain("Yes, I trust this folder");
    expect(err).toContain("Yes, add it");
    expect(err).toContain("press Enter");
    expect(err).toContain("flow attach csv-export");
  });

  it("backoff schedule: failed attempts sleep 1s then 2s via the injected sleep spy", () => {
    // Task 2: the flat 150ms retry is replaced by an increasing 1s→2s→4s backoff.
    // With 3 failing attempts there are 2 inter-attempt gaps → [1000, 2000]. The
    // retrySleep seam (not retrySleepMs:0) is injected so the schedule is
    // assertable without real sleeping.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "transient",
    });
    const sleeps: number[] = [];
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleep: (ms) => sleeps.push(ms),
    });
    expect(code).not.toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it("record-aware fresh consumed(): true on a verified record, falls back to phase past starting for every other outcome", () => {
    // A `verified` seedIngest record latches consumed() even before the
    // supervisor advances the phase; every other outcome (unverified,
    // not-applicable, absent) falls back to the phase moving off `starting`.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let consumedFn: (() => boolean) | undefined;
    tmuxMock.createWindowVerified.mockImplementation(
      (_name, _cwd, _command, _seed, deps) => {
        consumedFn = deps?.consumed;
        return { status: "started", stderr: "" };
      },
    );
    runNew("CSV export", { stateDir, cwd: repoDir, command: ["true"] });
    expect(consumedFn).toBeDefined();
    // Up-front state is `starting`, no record → not consumed.
    expect(consumedFn!()).toBe(false);
    // An `unverified` record (phase still starting) must NOT latch consumed.
    const base = {
      slug: "csv-export",
      phase: "starting",
      repo: fs.realpathSync(repoDir),
      updatedAt: new Date().toISOString(),
    } as const;
    writeState(
      {
        ...base,
        seedIngest: {
          at: new Date().toISOString(),
          outcome: "unverified",
          reason: "payload-unparsable",
        },
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(false);
    // Nor does `not-applicable`.
    writeState(
      {
        ...base,
        seedIngest: {
          at: new Date().toISOString(),
          outcome: "not-applicable",
          reason: "no-seed-recorded",
        },
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(false);
    // A `verified` record (phase still starting) → consumed via the record.
    writeState(
      {
        ...base,
        seedIngest: { at: new Date().toISOString(), outcome: "verified" },
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(true);
  });
});

describe("kind: 'feature' stamped + @flow-kind published (Task 2 / Task 4)", () => {
  it("stamps kind: 'feature' and publishes @flow-kind on a fresh tmux launch", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(readState("csv-export", stateDir)?.kind).toBe("feature");
    expect(tmuxMock.setPaneKind).toHaveBeenCalledWith("csv-export", "feature");
  });

  it("stamps a parseable createdAt on a fresh launch", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const createdAt = readState("csv-export", stateDir)?.createdAt;
    expect(Number.isNaN(Date.parse(createdAt ?? ""))).toBe(false);
  });

  it("keeps one createdAt across a tmux launch retry", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
      tmuxMock.createWindowVerified
        .mockImplementationOnce(() => {
          vi.setSystemTime(new Date("2030-01-01T00:05:00.000Z"));
          return { status: "failed", stderr: "transient" };
        })
        .mockReturnValueOnce({ status: "started", stderr: "" });
      const code = runNew("csv export", {
        stateDir,
        cwd: repoDir,
        command: ["true"],
        retrySleepMs: 0,
      });
      expect(code).toBe(0);
      expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(2);
      expect(readState("csv-export", stateDir)?.createdAt).toBe(
        "2030-01-01T00:00:00.000Z",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the prior createdAt when a launch overwrites an existing same-slug state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    // The state file appears between the collision probe and the base-state
    // read (the external reset path), so runFresh sees a prior pipeline.
    tmuxMock.windowExists
      .mockReset()
      .mockImplementationOnce(() => {
        writeState(
          {
            slug: "csv-export",
            phase: "gated",
            repo: repoDir,
            createdAt: "2020-01-01T00:00:00.000Z",
            updatedAt: "2020-01-01T00:00:00.000Z",
          },
          stateDir,
        );
        return false;
      })
      .mockReturnValue(true);
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      slug: "csv-export",
    });
    expect(code).toBe(0);
    expect(readState("csv-export", stateDir)?.createdAt).toBe(
      "2020-01-01T00:00:00.000Z",
    );
  });

  it("republishes @flow-kind on a tmux resume, preserving the persisted kind", () => {
    // Seeded WITH kind already set (as a prior `flow feature create` would
    // have stamped it) — runResume's writeState sites spread the existing
    // state rather than re-deriving kind, so this pins preservation, not
    // (re-)stamping; the fresh-launch stamp is covered above.
    writeState(
      {
        slug: "resumed-feature",
        phase: "verifying",
        repo: repoDir,
        kind: "feature",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runNew("resumed-feature", {
      resume: true,
      stateDir,
      launchSettingsPath: path.join(stateDir, "launch-settings.json"),
    });
    expect(code).toBe(0);
    expect(readState("resumed-feature", stateDir)?.kind).toBe("feature");
    expect(tmuxMock.setPaneKind).toHaveBeenCalledWith(
      "resumed-feature",
      "feature",
    );
  });

  it("never republishes @flow-kind for an epic-design window: the resume refuses before any launch or publish", () => {
    // Formerly guarded the resume path against clobbering an epic window's
    // @flow-kind badge with "feature"; the refusal now stops it earlier.
    writeState(
      {
        slug: "resumed-epic-design",
        phase: "verifying",
        repo: repoDir,
        kind: "epic-design",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runNew("resumed-epic-design", {
      resume: true,
      stateDir,
      launchSettingsPath: path.join(stateDir, "launch-settings.json"),
    });
    expect(code).toBe(1);
    expect(tmuxMock.setPaneKind).not.toHaveBeenCalled();
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
  });

  it("stamps kind: 'feature' but issues NO @flow-kind publish on the plain launcher path", async () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const calls: Array<{ argv: string[] }> = [];
    const spawn = (
      argv: string[],
      o: { cwd: string; env: NodeJS.ProcessEnv },
    ) => {
      calls.push({ argv });
      const slug = o.env.FLOW_SLUG!;
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
      );
      writeState(
        {
          ...raw,
          seedIngest: {
            at: new Date().toISOString(),
            outcome: "not-applicable",
            reason: "no-seed-recorded",
          },
        },
        stateDir,
      );
      return { pid: 777, exited: Promise.resolve(0) };
    };
    const code = await runFeatureCliStubbedReserve(
      ["create", "plain", "kind", "thing"],
      {
        stateDir,
        cwd: repoDir,
        readConfig: () => ({}),
        plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
      },
    );
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    const slug = fs
      .readdirSync(stateDir)
      .find((f) => f.endsWith(".json"))!
      .replace(/\.json$/, "");
    expect(readState(slug, stateDir)?.kind).toBe("feature");
    expect(tmuxMock.setPaneKind).not.toHaveBeenCalled();
  });
});

describe("runFresh — launch concurrency semaphore (Task 8)", () => {
  it("acquires a slot before the launch and releases it after (success path)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let slotsDuringLaunch = -1;
    tmuxMock.createWindowVerified.mockImplementation(() => {
      slotsDuringLaunch = fs
        .readdirSync(semDir)
        .filter((f) => f.startsWith("slot-")).length;
      return { status: "started", stderr: "" };
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(slotsDuringLaunch).toBe(1); // one slot held during the launch
    // Released after: the finally in withTestSemaphore removes the won slot.
    expect(fs.readdirSync(semDir).filter((f) => f.startsWith("slot-"))).toEqual(
      [],
    );
  });

  it("releases the slot on the failure path too", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "dead",
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).not.toBe(0);
    expect(fs.readdirSync(semDir).filter((f) => f.startsWith("slot-"))).toEqual(
      [],
    );
  });

  it("honors FLOW_LAUNCH_CONCURRENCY and fails open when the cap is saturated", () => {
    // cap=1 + slot-0 pre-held by THIS (live) pid → no free slot. The acquire
    // times out fast and the launch proceeds holding NO slot (fail-open). That
    // the launch ran with only the pre-held slot present (count 1, not 2) proves
    // BOTH the override (cap=1, not the default 4) AND the fail-open path.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    process.env.FLOW_LAUNCH_CONCURRENCY = "1";
    fs.writeFileSync(path.join(semDir, "slot-0"), String(process.pid));
    let slotsDuringLaunch = -1;
    tmuxMock.createWindowVerified.mockImplementation(() => {
      slotsDuringLaunch = fs
        .readdirSync(semDir)
        .filter((f) => f.startsWith("slot-")).length;
      return { status: "started", stderr: "" };
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      launchSemTimeoutMs: 30,
    });
    expect(code).toBe(0); // fail-open: launch ran despite the saturated cap
    expect(slotsDuringLaunch).toBe(1); // only the pre-held slot — held none
    fs.rmSync(path.join(semDir, "slot-0"), { force: true });
  });
});

describe("deriveWorktreePath", () => {
  it("places the worktree in <repo-parent>/flow-worktrees.noindex/<repoName>-<slug> for a slash-free slug", () => {
    expect(deriveWorktreePath("/Users/me/code/flow", "csv-export")).toBe(
      "/Users/me/code/flow-worktrees.noindex/flow-csv-export",
    );
  });

  it("collapses slashes via toDirSuffix parity (defensive — slugs are slash-free)", () => {
    // slugify never emits slashes, but the derivation reuses toDirSuffix so it
    // cannot drift from flow-new-worktree.ts if that invariant ever changes.
    expect(deriveWorktreePath("/a/b/repo", "feature/foo")).toBe(
      "/a/b/flow-worktrees.noindex/repo-feature-foo",
    );
  });
});

describe("resumeWorktree", () => {
  it("re-creates a reserved folder whose flow-worktrees.noindex container is gone", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "resume-wt-"));
    try {
      const reserved = path.join(root, "flow-worktrees.noindex", "repo-x");
      const state = {
        slug: "x",
        phase: "starting",
        repo: path.join(root, "repo"),
        reservedWorktree: reserved,
        updatedAt: new Date().toISOString(),
      } as PipelineState;
      expect(fs.existsSync(path.dirname(reserved))).toBe(false);
      expect(resumeWorktree(state, "x")).toBe(reserved);
      expect(fs.statSync(reserved).isDirectory()).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("runFeatureCli (mini-dispatcher)", () => {
  it("with no subcommand prints a usage error and exits 2", () => {
    const code = runFeatureCli([], { stateDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(
      /a subcommand is required \(create\|resume\)/,
    );
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("with an unknown subcommand prints an error and exits 2", () => {
    const code = runFeatureCli(["bogus"], { stateDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/unknown feature subcommand: bogus/);
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });
});

describe("runFeatureCli (--help / -h short-circuit)", () => {
  // Regression for the catastrophic bug: `flow feature create --help` previously
  // slugified `--help` to `help`, spawned a tmux window, and wrote
  // ~/.flow/state/help.json. The CLI shim must intercept the flag before
  // any side-effect.

  for (const flag of ["--help", "-h"]) {
    it(`exits 0 and writes no state file when args is ['${flag}']`, () => {
      const code = runFeatureCli([flag], { stateDir });
      expect(code).toBe(0);
      expect(fs.readdirSync(stateDir)).toEqual([]);
    });

    it(`prints help to stdout (not stderr) for '${flag}'`, () => {
      runFeatureCli([flag], { stateDir });
      expect(logs.length).toBeGreaterThan(0);
      expect(logs.join("\n")).toMatch(
        /^flow feature — start or resume a pipeline/,
      );
    });

    it(`does not invoke tmux for '${flag}'`, () => {
      runFeatureCli([flag], { stateDir });
      expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
      expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
      expect(tmuxMock.windowExists).not.toHaveBeenCalled();
    });
  }

  it("short-circuits even when --help follows --no-auto-merge", () => {
    const code = runFeatureCli(["create", "--no-auto-merge", "--help"], {
      stateDir,
    });
    expect(code).toBe(0);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("short-circuits even when --help follows --resume", () => {
    // --resume normally requires a single <name>; with --help present the
    // shim must print help instead of erroring on missing <name>.
    const code = runFeatureCli(["resume", "--help"], { stateDir });
    expect(code).toBe(0);
    expect(errors).toEqual([]);
  });

  it("runFeatureCli --wait-for-copilot writes waitForCopilot: true and excludes the flag from the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(
      ["create", "--wait-for-copilot", "do", "thing"],
      {
        stateDir,
        cwd: repoDir,
        command: ["true"],
      },
    );
    expect(code).toBe(0);
    // Slug must not include "wait-for-copilot" tokens; description was "do thing".
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(true);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.waitForCopilot).toBe(true);
  });

  it("runFeatureCli --research writes forceResearch: true and excludes the flag from the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--research", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    // Slug must not include the "research" token; description was "do thing".
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(true);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.forceResearch).toBe(true);
  });

  it("runFeatureCli without --research leaves forceResearch absent (absent ≡ not forced)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("forceResearch");
  });

  it("runFeatureCli --interview writes interviewMode: 'force' and excludes the flag from the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--interview", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    // Slug must not include the "interview" token; description was "do thing".
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(true);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.interviewMode).toBe("force");
  });

  it("runFeatureCli --no-interview writes interviewMode: 'skip' and excludes the flag from the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--no-interview", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(true);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.interviewMode).toBe("skip");
  });

  it("runFeatureCli without --interview/--no-interview leaves interviewMode absent", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("interviewMode");
  });

  it("runFeatureCli rejects combining --interview and --no-interview", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runFeatureCli(
      ["create", "--interview", "--no-interview", "do", "thing"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "--interview and --no-interview are mutually exclusive",
      ),
    );
    errSpy.mockRestore();
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(false);
  });

  it.each(["auto", "always", "never"] as const)(
    "runFeatureCli --copilot-review %s persists copilotReview and excludes the flag+value from the slug",
    (value) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      const code = runFeatureCli(
        ["create", "--copilot-review", value, "do", "thing"],
        {
          stateDir,
          cwd: repoDir,
          command: ["true"],
        },
      );
      expect(code).toBe(0);
      // Slug must not include the flag or its value token; description was "do thing".
      expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(true);
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
      );
      expect(raw.copilotReview).toBe(value);
    },
  );

  it("runFeatureCli --copilot-review with an invalid value returns non-zero and writes no state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(
      ["create", "--copilot-review", "sometimes", "do", "thing"],
      {
        stateDir,
        cwd: repoDir,
        command: ["true"],
      },
    );
    expect(code).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(errors.join("\n")).toMatch(/auto, always, never/);
  });

  it("runFeatureCli --copilot-review with a missing value returns non-zero and writes no state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(["create", "--copilot-review"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("runFeatureCli without --copilot-review leaves the field undefined (absent ≡ auto)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("copilotReview");
  });

  it("runFeatureCli --effort high launches claude with --effort then --settings, no seed in the built argv, persists effort", () => {
    // LOAD-BEARING: omit `command` so buildLaunchCommand runs — passing
    // `command: ["true"]` would short-circuit the argv under test.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runFeatureCli(["create", "--effort", "high", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      // Pin: this asserts an exact argv with no --model. See the readConfig
      // comment in the "launches claude with --add-dir" test above.
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=do-thing",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "do-thing"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "do-thing",
      "--effort",
      "high",
      "--settings",
      settingsPath,
    ]);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.effort).toBe("high");
  });

  it("runFeatureCli without --effort omits --effort from the launch argv and the effort key from state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      // Pin: this asserts an exact argv with no --model. See the readConfig
      // comment in the "launches claude with --add-dir" test above.
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=do-thing",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "do-thing"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "do-thing",
      "--settings",
      settingsPath,
    ]);
    expect(command).not.toContain("--effort");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("effort");
  });

  it("runFeatureCli --effort with an invalid value returns non-zero and triggers no side-effect", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(["create", "--effort", "bogus", "do", "thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/low, medium, high, xhigh, max/);
  });

  it("runFeatureCli --effort with a missing value returns non-zero and triggers no side-effect", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(["create", "--effort"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("runFeatureCli --effort followed by another flag returns non-zero and triggers no side-effect", () => {
    // Pins the `value.startsWith("--")` half of the missing-value guard: a
    // following flag must not be consumed as the effort value.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(
      ["create", "--effort", "--no-auto-merge", "do", "thing"],
      {
        stateDir,
        cwd: repoDir,
      },
    );
    expect(code).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("runFeatureCli --effort high strips the flag and its value token from the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--effort", "high", "do", "thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    // Slug must not include the flag or its value token; description was "do thing".
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(true);
  });

  it("runNew --resume re-applies the saved effort into the respawn argv", () => {
    // LOAD-BEARING: omit `command` so buildLaunchCommand runs.
    writeState(
      {
        slug: "saved-effort",
        phase: "verifying",
        repo: repoDir,
        effort: "max",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runNew("saved-effort", {
      resume: true,
      stateDir,
      launchSettingsPath: settingsPath,
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=saved-effort",
      "claude",
      "--add-dir",
      deriveWorktreePath(repoDir, "saved-effort"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "saved-effort",
      "--effort",
      "max",
      "--settings",
      settingsPath,
    ]);
  });

  it.each(["opus", "fable"] as const)(
    "runFeatureCli --model %s launches claude with --model before the prompt and persists model",
    (alias) => {
      // LOAD-BEARING: omit `command` so buildLaunchCommand runs.
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      const code = runFeatureCli(["create", "--model", alias, "do", "thing"], {
        stateDir,
        cwd: repoDir,
      });
      expect(code).toBe(0);
      const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
      // no seed in the built argv (appended on the launch line by the launcher); --model sits between
      // --add-dir and the trailing --settings.
      expect(command).toEqual([
        "env",
        "FLOW_PIPELINE=1",
        "FLOW_SLUG=do-thing",
        "claude",
        "--add-dir",
        deriveWorktreePath(fs.realpathSync(repoDir), "do-thing"),
        "--add-dir",
        flowClaudeHome(),
        "--name",
        "do-thing",
        "--model",
        alias,
        "--settings",
        path.join(semDir, "launch-settings.json"),
      ]);
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
      );
      expect(raw.model).toBe(alias);
    },
  );

  it("runFeatureCli --model opus --effort high orders --model before --effort before the prompt", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(
      ["create", "--model", "opus", "--effort", "high", "do", "thing"],
      {
        stateDir,
        cwd: repoDir,
      },
    );
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    // Deterministic order: --model before --effort, both before --settings.
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=do-thing",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "do-thing"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "do-thing",
      "--model",
      "opus",
      "--effort",
      "high",
      "--settings",
      path.join(semDir, "launch-settings.json"),
    ]);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.model).toBe("opus");
    expect(raw.effort).toBe("high");
  });

  it("runFeatureCli without --model omits --model from the launch argv and the model key from state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      // Pin: this asserts no --model in the argv. See the readConfig
      // comment in the "launches claude with --add-dir" test above.
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).not.toContain("--model");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("model");
  });

  it("runFeatureCli --model with an invalid value returns non-zero and triggers no side-effect", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(["create", "--model", "gpt4", "do", "thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/opus, haiku, sonnet, fable/);
  });

  it("runFeatureCli --model with a missing value returns non-zero and triggers no side-effect", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(["create", "--model"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("runFeatureCli --model followed by another flag returns non-zero and triggers no side-effect", () => {
    // Pins the `value.startsWith("--")` half of the missing-value guard: a
    // following flag must not be consumed as the model value.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(
      ["create", "--model", "--no-auto-merge", "do", "thing"],
      {
        stateDir,
        cwd: repoDir,
      },
    );
    expect(code).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("runFeatureCli --model opus strips the flag and its value token from the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--model", "opus", "do", "thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(true);
  });

  // --- Per-phase --model-<phase> flags (Task 1) ---------------------------

  it.each(PHASE_MODEL_FLAGS)(
    "runFeatureCli %s fable parses, persists to state, and does NOT thread into the launch argv",
    ({ flag, field }) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      const code = runFeatureCli(["create", flag, "fable", "do", "thing"], {
        stateDir,
        cwd: repoDir,
        // Pin: this asserts no --model in the argv. See the readConfig
        // comment in the "launches claude with --add-dir" test above.
        readConfig: () => ({}),
      });
      expect(code).toBe(0);
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
      );
      expect(raw[field]).toBe("fable");
      // Per-phase models are consumed by the supervisor, NOT passed to claude
      // at launch — only the session --model reaches the argv.
      const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
      expect(command).not.toContain(flag);
      expect(command).not.toContain("--model");
    },
  );

  it.each(PHASE_MODEL_FLAGS)(
    "runFeatureCli %s strips the flag and its value token from the slug",
    ({ flag }) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      const code = runFeatureCli(["create", flag, "haiku", "do", "thing"], {
        stateDir,
        cwd: repoDir,
      });
      expect(code).toBe(0);
      expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(true);
    },
  );

  it.each(PHASE_MODEL_FLAGS)(
    "runFeatureCli %s with an invalid value returns non-zero and writes no state",
    ({ flag }) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      const code = runFeatureCli(["create", flag, "gpt4", "do", "thing"], {
        stateDir,
        cwd: repoDir,
      });
      expect(code).toBe(1);
      expect(fs.readdirSync(stateDir)).toEqual([]);
      expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
      expect(errors.join("\n")).toMatch(/opus, haiku, sonnet, fable/);
    },
  );

  it.each(PHASE_MODEL_FLAGS)(
    "runFeatureCli %s followed by another flag returns non-zero (missing-value guard)",
    ({ flag }) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      const code = runFeatureCli(
        ["create", flag, "--no-auto-merge", "do", "thing"],
        { stateDir, cwd: repoDir },
      );
      expect(code).toBe(1);
      expect(fs.readdirSync(stateDir)).toEqual([]);
      expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    },
  );

  it("runFeatureCli persists multiple --model-<phase> flags independently and strips them all from the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(
      [
        "create",
        "--model-planning",
        "fable",
        "--model-fix-applier",
        "haiku",
        "--model",
        "sonnet",
        "add",
        "feature",
      ],
      { stateDir, cwd: repoDir },
    );
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "add-feature.json"), "utf8"),
    );
    expect(raw.modelPlanning).toBe("fable");
    expect(raw.modelFixApplier).toBe("haiku");
    // The session --model DOES reach the launch argv; the per-phase ones do not.
    expect(raw.model).toBe("sonnet");
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toContain("--model");
    expect(command).not.toContain("--model-planning");
    expect(command).not.toContain("--model-fix-applier");
  });

  it("runFeatureCli without any --model-<phase> flag leaves every per-phase field undefined", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    for (const { field } of PHASE_MODEL_FLAGS) {
      expect(raw).not.toHaveProperty(field);
    }
  });

  // --- Whole-session default via config models.default (Task 3) -----------

  it("runFeatureCli threads config models.default into the launch argv when no --model flag is passed, and persists it", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ models: { default: "sonnet" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toContain("--model");
    expect(command[command.indexOf("--model") + 1]).toBe("sonnet");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.model).toBe("sonnet");
  });

  it("runFeatureCli --model wins over config models.default", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--model", "opus", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ models: { default: "sonnet" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--model") + 1]).toBe("opus");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.model).toBe("opus");
  });

  it("runFeatureCli omits --model when neither flag nor config default is set", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).not.toContain("--model");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("model");
  });

  it("runFeatureCli warns and falls back when config models.default is present-but-invalid", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ models: { default: "gpt4" } }),
    });
    expect(code).toBe(0);
    expect(errors.join("\n")).toMatch(
      /models\.default.*not a valid model alias/,
    );
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).not.toContain("--model");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("model");
  });

  it("runFeatureCli warns when config efforts.fixApplier is present-but-invalid", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ efforts: { fixApplier: "hgh" } }),
    });
    expect(code).toBe(0);
    expect(errors.join("\n")).toMatch(
      /efforts\.fixApplier.*not a valid effort level/,
    );
  });

  it("runNew --resume re-applies the saved model into the respawn argv", () => {
    // LOAD-BEARING: omit `command` so buildLaunchCommand runs.
    writeState(
      {
        slug: "saved-model",
        phase: "verifying",
        repo: repoDir,
        model: "opus",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runNew("saved-model", { resume: true, stateDir });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    // no seed in the built argv (appended on the launch line by the launcher); the saved --model is
    // re-applied between --add-dir and the trailing --settings.
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=saved-model",
      "claude",
      "--add-dir",
      deriveWorktreePath(repoDir, "saved-model"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "saved-model",
      "--model",
      "opus",
      "--settings",
      path.join(semDir, "launch-settings.json"),
    ]);
  });

  it("runNew --resume prefers the recorded worktree path over the derived one for --add-dir", () => {
    // When state.worktree is set (the common post-step-2 case), the resume
    // argv must pre-authorize the ACTUAL worktree — covering the auto-suffix
    // divergence case where the derived bare-slug path is wrong.
    const recordedWorktree = path.join(
      path.dirname(repoDir),
      `${path.basename(repoDir)}-suffixed-slug-2`,
    );
    writeState(
      {
        slug: "suffixed-slug",
        phase: "verifying",
        repo: repoDir,
        worktree: recordedWorktree,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runNew("suffixed-slug", {
      resume: true,
      stateDir,
      launchSettingsPath: settingsPath,
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=suffixed-slug",
      "claude",
      "--add-dir",
      recordedWorktree,
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "suffixed-slug",
      "--settings",
      settingsPath,
    ]);
    // Falls back to the derived bare-slug path only when no worktree recorded.
    expect(command).not.toContain(deriveWorktreePath(repoDir, "suffixed-slug"));
  });

  it("runNew --resume falls back to the reserved folder (re-creating it) when no worktree is recorded", () => {
    const reserved = path.join(
      path.dirname(repoDir),
      `${path.basename(repoDir)}-reserved-resume`,
    );
    reservedToClean.push(reserved);
    writeState(
      {
        slug: "reserved-resume",
        phase: "starting",
        repo: repoDir,
        reservedWorktree: reserved,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runNew("reserved-resume", { resume: true, stateDir });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--add-dir") + 1]).toBe(reserved);
    expect(fs.statSync(reserved).isDirectory()).toBe(true);
  });

  it("runNew --resume prefers state.worktree over state.reservedWorktree", () => {
    const recorded = path.join(
      path.dirname(repoDir),
      `${path.basename(repoDir)}-both-2`,
    );
    const reserved = path.join(
      path.dirname(repoDir),
      `${path.basename(repoDir)}-both`,
    );
    writeState(
      {
        slug: "both",
        phase: "verifying",
        repo: repoDir,
        worktree: recorded,
        reservedWorktree: reserved,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    expect(runNew("both", { resume: true, stateDir })).toBe(0);
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--add-dir") + 1]).toBe(recorded);
    expect(fs.existsSync(reserved)).toBe(false);
  });

  it("treats -h after `--` as part of the description, not a help flag", () => {
    // Regression for the over-eager argsContainHelp scan: a description body
    // that happens to contain `-h` (e.g. `flow feature create -- fix the -h crash`)
    // must not be intercepted as `flow feature create --help`. Pipeline runs, slug
    // derives from the words after `--`.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--", "fix", "the", "-h", "crash"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    // Slug derives from the description after `--`; exact form depends on
    // slugify's stop-word rules, but a state file must exist (the regression
    // bug suppressed pipeline creation entirely). A sibling `.request.md`
    // file is also expected now (writeRequestFile).
    const files = fs.readdirSync(stateDir);
    const jsonFiles = files.filter((f) => f.endsWith(".json"));
    const requestFiles = files.filter((f) => f.endsWith(".request.md"));
    expect(jsonFiles).toHaveLength(1);
    expect(requestFiles).toHaveLength(1);
    // Sanity-check no help text leaked to logs (would indicate intercept).
    expect(logs.join("\n")).not.toMatch(
      /^flow feature — start or resume a pipeline/m,
    );
  });
});

describe("runFeatureCli — launch.<key> config defaults (flag > config > built-in)", () => {
  it("flag > config > built-in: --effort wins over launch.effort", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--effort", "low", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.effort).toBe("low");
  });

  it("flag > config > built-in: --auto-merge wins over launch.autoMerge: false", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--auto-merge", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { autoMerge: false } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("autoMerge");
  });

  it("flag > config > built-in: --no-wait-for-copilot wins over launch.waitForCopilot: true", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(
      ["create", "--no-wait-for-copilot", "do", "thing"],
      {
        stateDir,
        cwd: repoDir,
        command: ["true"],
        readConfig: () => ({ launch: { waitForCopilot: true } }),
      },
    );
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("waitForCopilot");
  });

  it("flag > config > built-in: --no-research wins over launch.forceResearch: true", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--no-research", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { forceResearch: true } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("forceResearch");
  });

  it("flag > config > built-in: --no-interview wins over launch.interviewMode: 'force'", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--no-interview", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { interviewMode: "force" } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.interviewMode).toBe("skip");
  });

  it("a config-supplied launch.effort reaches the claude argv AND state.effort", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toContain("--effort");
    expect(command[command.indexOf("--effort") + 1]).toBe("high");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.effort).toBe("high");
  });

  it("--effort low with launch.effort: 'high' yields state.effort === 'low'", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "--effort", "low", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.effort).toBe("low");
  });

  it("launch.autoMerge: false with no flag persists autoMerge: false (?? not ||: an explicit false must survive)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { autoMerge: false } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.autoMerge).toBe(false);
  });

  it("launch.waitForCopilot: true with no flag persists waitForCopilot: true", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { waitForCopilot: true } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.waitForCopilot).toBe(true);
  });

  it("launch.forceResearch: true with no flag persists forceResearch: true", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { forceResearch: true } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.forceResearch).toBe(true);
  });

  it("launch.interviewMode: 'force' with no flag persists interviewMode: 'force'", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { interviewMode: "force" } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw.interviewMode).toBe("force");
  });

  it("warns and falls back to the built-in when launch.effort is present-but-invalid", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { effort: "extreme" } }),
    });
    expect(code).toBe(0);
    expect(errors.join("\n")).toMatch(/launch\.effort.*not valid/);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "do-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("effort");
  });

  it("--auto-merge and --no-auto-merge are mutually exclusive: exit 1, no state written", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runFeatureCli(
      ["create", "--auto-merge", "--no-auto-merge", "do", "thing"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "--auto-merge and --no-auto-merge are mutually exclusive",
      ),
    );
    errSpy.mockRestore();
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(false);
  });

  it("--wait-for-copilot and --no-wait-for-copilot are mutually exclusive: exit 1, no state written", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runFeatureCli(
      ["create", "--wait-for-copilot", "--no-wait-for-copilot", "do", "thing"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "--wait-for-copilot and --no-wait-for-copilot are mutually exclusive",
      ),
    );
    errSpy.mockRestore();
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(false);
  });

  it("--research and --no-research are mutually exclusive: exit 1, no state written", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runFeatureCli(
      ["create", "--research", "--no-research", "do", "thing"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "--research and --no-research are mutually exclusive",
      ),
    );
    errSpy.mockRestore();
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(false);
  });

  it("--interview and --no-interview still exit 1 with no state written, regardless of launch.interviewMode", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runFeatureCli(
      ["create", "--interview", "--no-interview", "do", "thing"],
      {
        stateDir,
        cwd: repoDir,
        command: ["true"],
        readConfig: () => ({ launch: { interviewMode: "skip" } }),
      },
    );
    expect(code).toBe(1);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "--interview and --no-interview are mutually exclusive",
      ),
    );
    errSpy.mockRestore();
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(false);
  });

  it("an invalid --effort still exits 1 with no state written even when launch.effort is valid", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runFeatureCli(["create", "--effort", "bogus", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { effort: "high" } }),
    });
    expect(code).toBe(1);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining("invalid --effort value 'bogus'"),
    );
    errSpy.mockRestore();
    expect(fs.existsSync(path.join(stateDir, "do-thing.json"))).toBe(false);
  });

  it("prints the provenance line only when config supplied a value that took effect", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "do", "thing"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      readConfig: () => ({ launch: { effort: "high", autoMerge: false } }),
    });
    expect(code).toBe(0);
    expect(errors.join("\n")).toMatch(
      /flow: launch defaults from ~\/\.flow\/config\.json — .*effort=high.*autoMerge=false/,
    );
  });

  it("omits the provenance line when every flag was typed explicitly", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(
      [
        "create",
        "--effort",
        "low",
        "--auto-merge",
        "--wait-for-copilot",
        "--research",
        "--interview",
        "do",
        "thing",
      ],
      {
        stateDir,
        cwd: repoDir,
        command: ["true"],
        readConfig: () => ({
          launch: {
            effort: "high",
            autoMerge: false,
            waitForCopilot: false,
            forceResearch: false,
            interviewMode: "skip",
          },
        }),
      },
    );
    expect(code).toBe(0);
    expect(errors.join("\n")).not.toMatch(/flow: launch defaults from/);
  });
});

describe("runFresh — persist-then-delete-on-failure (orphaned-window regression)", () => {
  // Models the intermittent `flow feature create` bug under the INVERTED persist gate:
  // runFresh now writes state(phase=starting) UP FRONT (the supervisor needs a
  // file to advance), then deletes it on every launch-failure exit. tmux's
  // `new-window` returns ok (the shell forked) but the launched `claude` dies
  // immediately / never advances the state phase, so createWindowVerified returns
  // { ok: false } after killing the half-created window; runFresh must then
  // DELETE the up-front state so NO orphaned `phase=starting` file survives. The
  // no-orphan guarantee that used to come from write-after-verify now comes from
  // delete-on-failure. (Driven via the createWindowVerified mock — no real tmux
  // server, no real claude.)

  it("writes state(phase=starting) BEFORE the verified launch so the supervisor has a file to advance", () => {
    // Pins the inverted ordering: at the instant createWindowVerified is invoked
    // the state file already exists at phase `starting` (pre-fix it was written
    // only AFTER a successful verify, so the supervisor would have nothing to
    // advance and `flow-state-update` would exit non-zero).
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let phaseAtLaunch: string | null = null;
    tmuxMock.createWindowVerified.mockImplementation((name) => {
      try {
        phaseAtLaunch = JSON.parse(
          fs.readFileSync(path.join(stateDir, `${name}.json`), "utf8"),
        ).phase;
      } catch {
        phaseAtLaunch = null;
      }
      return { status: "started", stderr: "" };
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(phaseAtLaunch).toBe("starting");
  });

  it("captures the pane's pid + start time into state.json on a successful launch", () => {
    // TASK A: the launch closure folds ONE additional writeState call after
    // createWindowVerified confirms the window is up, persisting the EXACT
    // mocked panePid/pidStartEpoch values — not placeholders.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const written = JSON.parse(
      fs.readFileSync(path.join(stateDir, "csv-export.json"), "utf8"),
    );
    expect(written.pid).toBe(4242);
    expect(written.procStartedAt).toBe(FAKE_PROC_STARTED_AT);
  });

  it("does not clobber a hook/supervisor write that landed during launch (re-reads current state before folding in pid)", () => {
    // Regression test for the runFresh pid-capture clobber: the pid-capture
    // write must re-read the CURRENT on-disk state (as advanced by the
    // seed-ingested hook / supervisor during createWindowVerified's consume
    // window) rather than folding pid/procStartedAt into the stale
    // up-front `baseState` — which would silently drop the `seedIngest`
    // record and could regress `phase` back to `starting`.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified.mockImplementation((name) => {
      const statePath = path.join(stateDir, `${name}.json`);
      const current = JSON.parse(fs.readFileSync(statePath, "utf8"));
      fs.writeFileSync(
        statePath,
        JSON.stringify({
          ...current,
          phase: "triaging",
          seedIngest: { at: "2026-07-12T00:00:00.000Z", outcome: "verified" },
        }),
      );
      return { status: "started", stderr: "" };
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const written = JSON.parse(
      fs.readFileSync(path.join(stateDir, "csv-export.json"), "utf8"),
    );
    expect(written.phase).toBe("triaging");
    expect(written.seedIngest).toEqual({
      at: "2026-07-12T00:00:00.000Z",
      outcome: "verified",
    });
    expect(written.pid).toBe(4242);
    expect(written.procStartedAt).toBe(FAKE_PROC_STARTED_AT);
  });

  it("degrades gracefully when panePid returns null on a successful launch (no pid/procStartedAt written, launch still succeeds)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.panePid.mockReset().mockReturnValue(null);
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const written = JSON.parse(
      fs.readFileSync(path.join(stateDir, "csv-export.json"), "utf8"),
    );
    expect(written.pid).toBeUndefined();
    expect(written.procStartedAt).toBeUndefined();
  });

  it("a permanently failed launch never probes the pane's pid (no pid/procStartedAt is ever written)", () => {
    // Reuses the STORY 1 (immediate-death) fixture: the pid-capture branch is
    // gated on a non-`failed` result, so a launch that never comes up must
    // never even call panePid, let alone strand a partial pid/procStartedAt
    // in the (already-deleted) state file.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "pane not alive after launch",
    });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).not.toBe(0);
    expect(fs.existsSync(path.join(stateDir, "csv-export.json"))).toBe(false);
    expect(tmuxMock.panePid).not.toHaveBeenCalled();
  });

  it("wires a fresh consumed predicate that flips true once the phase advances past starting", () => {
    // The injected predicate is the version-independent consumption signal: false
    // while phase === "starting", true once the supervisor advances it.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let consumedFn: (() => boolean) | undefined;
    tmuxMock.createWindowVerified.mockImplementation(
      (_name, _cwd, _command, _seed, deps) => {
        consumedFn = deps?.consumed;
        return { status: "started", stderr: "" };
      },
    );
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(consumedFn).toBeDefined();
    // At launch the up-front state is at `starting` → not yet consumed.
    expect(consumedFn!()).toBe(false);
    // The supervisor advances the phase → the predicate flips true.
    writeState(
      {
        slug: "csv-export",
        phase: "triaging",
        repo: fs.realpathSync(repoDir),
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(true);
  });

  it("reserves an existing EMPTY folder before launch, passes it to --add-dir, and records reservedWorktree", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let seenAtLaunch: { exists: boolean; entries: number } | undefined;
    tmuxMock.createWindowVerified.mockImplementation((_n, _c, command) => {
      const dir = command[command.indexOf("--add-dir") + 1]!;
      seenAtLaunch = {
        exists: fs.existsSync(dir),
        entries: fs.existsSync(dir) ? fs.readdirSync(dir).length : -1,
      };
      return { status: "started", stderr: "" };
    });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      reserveWorktree: realReserve,
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const expected = deriveWorktreePath(fs.realpathSync(repoDir), "csv-export");
    expect(seenAtLaunch).toEqual({ exists: true, entries: 0 });
    expect(readState("csv-export", stateDir)?.reservedWorktree).toBe(expected);
  });

  it("a stale folder at the deterministic path makes the -2 folder the one passed to --add-dir", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const base = deriveWorktreePath(fs.realpathSync(repoDir), "csv-export");
    fs.mkdirSync(base);
    reservedToClean.push(base);
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      reserveWorktree: realReserve,
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--add-dir") + 1]).toBe(`${base}-2`);
    expect(fs.existsSync(`${base}-2`)).toBe(true);
    expect(readState("csv-export", stateDir)?.reservedWorktree).toBe(
      `${base}-2`,
    );
  });

  it("a launch failure releases the still-empty reserved folder", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "pane not alive after launch",
    });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
      reserveWorktree: realReserve,
    });
    expect(code).not.toBe(0);
    const base = deriveWorktreePath(fs.realpathSync(repoDir), "csv-export");
    expect(fs.existsSync(base)).toBe(false);
  });

  it("a no-slot reservation failure aborts before any state is written", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      reserveWorktree: () => {
        throw new Error("no available slot");
      },
    });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/could not reserve a worktree folder/);
    expect(fs.existsSync(path.join(stateDir, "csv-export.json"))).toBe(false);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("fresh launch 'failed' (dead pane) deletes the up-front state (no orphan under the inverted gate)", () => {
    // The launcher wrote nothing itself; runFresh wrote state(starting) up front.
    // A 'failed' launch (dead pane) must DELETE that file so no orphaned
    // `phase=starting` pipeline survives. (An ALIVE-but-slow timeout is
    // 'launched-not-confirmed' and is NON-destructive — covered separately.)
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr:
        "tmux window created but claude died before the seed was confirmed consumed (pane not alive)",
    });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).not.toBe(0);
    expect(fs.existsSync(path.join(stateDir, "csv-export.json"))).toBe(false);
  });

  it("STORY 1 (immediate-death): runFresh writes no state and exits non-zero when the pane is dead", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "pane not alive after launch",
    });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).not.toBe(0);
    expect(fs.existsSync(path.join(stateDir, "csv-export.json"))).toBe(false);
    expect(errors.join("\n")).toMatch(/claude exited immediately after launch/);
    // Upper bound: a permanent failure stops at exactly WINDOW_CREATE_MAX_ATTEMPTS
    // (3), not 1 (retry silently removed) and not unbounded. STORY 2 only pins
    // the >=2 lower bound; this closes the bounded-not-infinite claim (Test Step
    // #2) so removing or unbounding the retry budget turns this test red.
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(3);
  });

  it("STORY 2 (bounded retry self-heal): a single transient failure retries and succeeds with exactly one state write", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    // Fail attempt 1, succeed attempt 2. The retry must be BOUNDED — exactly
    // two calls, not an unbounded spin — and persist state exactly once. The
    // successful attempt reaches the pre-persist Mode-2 re-check.
    freshWindowOk();
    tmuxMock.createWindowVerified
      .mockReturnValueOnce({ status: "failed", stderr: "transient" })
      .mockReturnValueOnce({ status: "started", stderr: "" });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(2);
    const stateFiles = fs
      .readdirSync(stateDir)
      .filter((f) => f.endsWith(".json"));
    expect(stateFiles).toEqual(["csv-export.json"]);
  });

  it("STORY 3 (repro harness): N>=20 runs against the pane-dead model persist zero orphaned state files", () => {
    // RED against pre-fix code (which trusted createWindow's ok and orphaned a
    // state file every iteration → orphanCount === N); GREEN after the
    // verify-before-persist gate. An orphan := state persisted while the
    // launch never produced a live window (createWindowVerified ok:false,
    // which also kills any half-created window, so no surviving window either).
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "pane not alive after launch",
    });
    const N = 20;
    let orphanCount = 0;
    for (let i = 0; i < N; i++) {
      const iterDir = fs.mkdtempSync(
        path.join(os.tmpdir(), `flow-orphan-${i}-`),
      );
      const code = runNew(`pipeline number ${i}`, {
        stateDir: iterDir,
        cwd: repoDir,
        command: ["true"], // fast-exiting injected command
        retrySleepMs: 0, // keep the N-iteration loop fast + deterministic
      });
      expect(code).not.toBe(0);
      const persisted = fs
        .readdirSync(iterDir)
        .filter((f) => f.endsWith(".json"));
      if (persisted.length > 0) orphanCount += 1;
      fs.rmSync(iterDir, { recursive: true, force: true });
    }
    expect(orphanCount).toBe(0);
    // 20 real launches (each spawns git) measured 4.6 s under full-suite load; vitest >= 5 enforces the 5 s default on synchronous tests.
  }, 15_000);

  it("MODE 1 (seed never consumed): a consumption-verification failure writes no state and exits non-zero", () => {
    // The new failure mode this PR introduces: createWindowVerified confirmed
    // the pane was live but the seed prompt was never consumed (claude idle at an
    // empty input box). runFresh must treat that exactly like the old
    // immediate-death failure — no state, non-zero, the existing error copy.
    // freshWindowOk() is NOT needed: runFresh returns before the Mode-2 re-check.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "the seed prompt was never consumed (supervisor did not start)",
    });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).not.toBe(0);
    expect(fs.existsSync(path.join(stateDir, "csv-export.json"))).toBe(false);
    expect(errors.join("\n")).toMatch(/claude exited immediately after launch/);
  });

  it("MODE 2 (window vanished after verify): a missing window at the pre-persist re-check writes no state and exits non-zero", () => {
    // The launcher reports ok (a live, seeded window), but the window vanishes
    // before the state write (racing kill / tmux bounce). The pre-persist
    // windowExists re-check catches it: guard #1 false → proceed; re-check #2
    // false → vanished. No state, non-zero, the dedicated vanished error.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "started",
      stderr: "",
    });
    tmuxMock.windowExists
      .mockReset()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false);
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).not.toBe(0);
    expect(fs.existsSync(path.join(stateDir, "csv-export.json"))).toBe(false);
    expect(errors.join("\n")).toMatch(/vanished after launch/);
  });

  it("MODE 3 (window-create-then-immediate-exit, bounded self-heal): one transient failure then success writes exactly one state file", () => {
    // The feature.ts-layer framing of the consume-then-die race: the launcher fails
    // once (the window created then claude exited before consuming the seed) then
    // succeeds on retry. Bounded to exactly two launcher calls, exit 0, one state
    // file. The successful attempt reaches the Mode-2 re-check → freshWindowOk().
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified
      .mockReturnValueOnce({
        status: "failed",
        stderr: "the seed prompt was never consumed (supervisor did not start)",
      })
      .mockReturnValueOnce({ status: "started", stderr: "" });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(2);
    const stateFiles = fs
      .readdirSync(stateDir)
      .filter((f) => f.endsWith(".json"));
    expect(stateFiles).toEqual(["csv-export.json"]);
  });

  it("launch breadcrumb: the MODE-3 self-heal persists launchAttempts: 2 and appends one log line with attempts: 2", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified
      .mockReturnValueOnce({
        status: "failed",
        stderr: "the seed prompt was never consumed (supervisor did not start)",
      })
      .mockReturnValueOnce({ status: "started", stderr: "" });
    const logPath = path.join(stateDir, "launch.jsonl");
    const stderrWrites: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrWrites.push(String(chunk));
      return true;
    });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
      launchLogPath: logPath,
    });
    expect(code).toBe(0);
    const state = readState("csv-export", stateDir);
    expect(state?.launchAttempts).toBe(2);
    expect(state?.launchOutcome).toBe("started");
    const lines = fs
      .readFileSync(logPath, "utf8")
      .split("\n")
      .filter((l) => l !== "");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({
      slug: "csv-export",
      attempts: 2,
      outcome: "started",
      launcher: "tmux",
    });
    expect(stderrWrites.join("")).toMatch(/succeeded on attempt 2/);
  });

  it("launch breadcrumb: a clean launch records attempts: 1 and emits no retry notice", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const logPath = path.join(stateDir, "launch.jsonl");
    const stderrWrites: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrWrites.push(String(chunk));
      return true;
    });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
      launchLogPath: logPath,
    });
    expect(code).toBe(0);
    const state = readState("csv-export", stateDir);
    expect(state?.launchAttempts).toBe(1);
    expect(state?.launchOutcome).toBe("started");
    const lines = fs
      .readFileSync(logPath, "utf8")
      .split("\n")
      .filter((l) => l !== "");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).attempts).toBe(1);
    expect(stderrWrites.join("")).not.toMatch(/succeeded on attempt/);
  });

  it("BLOCKING regression: an attempt that advances the phase then dies must not poison the next retry's consumed()", () => {
    // Within-retry Mode-3 false-success repro (issue #82, feature.ts runFresh): the
    // `consumed` predicate compares phase to the literal `starting`, but the
    // up-front state write fires ONCE and the closure is reused across attempts.
    // So if attempt 1's supervisor advances the phase past `starting` and THEN
    // the pane dies, a single up-front baseline would make attempt 2's
    // consumed() short-circuit true over a brand-new idle window — the seed is
    // skipped and pollUntilConsumed latches immediately, a false-success orphan.
    // The fix re-establishes the `starting` baseline at the START of EACH
    // attempt, so consumed() reads false at every launch until THAT attempt's
    // supervisor advances. Driven entirely through the createWindowVerified seam
    // (no real tmux/claude/fs server) — only the injected predicate + state file.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const consumedAtLaunch: boolean[] = [];
    tmuxMock.createWindowVerified
      .mockReset()
      .mockImplementationOnce((name, _cwd, _command, _seed, deps) => {
        // Sample the predicate at launch (still `starting` → false), then model
        // the supervisor advancing the phase, then the pane dying (ok:false).
        consumedAtLaunch.push(deps!.consumed!());
        writeState(
          {
            slug: name,
            phase: "triaging",
            repo: repoDir,
            updatedAt: new Date().toISOString(),
          },
          stateDir,
        );
        return {
          status: "failed",
          stderr:
            "the seed prompt was never consumed (supervisor did not start)",
        };
      })
      .mockImplementationOnce((_name, _cwd, _command, _seed, deps) => {
        // Attempt 2: with the per-attempt baseline reset, consumed() must read
        // false here despite attempt 1 leaving phase=triaging. Pre-fix it read
        // true (stale phase) → the launcher would falsely "succeed" without a
        // genuine attempt-2 consumption.
        consumedAtLaunch.push(deps!.consumed!());
        return { status: "started", stderr: "" };
      });
    const code = runNew("csv export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(2);
    // Both attempts saw `starting` at launch — the retry was NOT poisoned by the
    // prior attempt's phase advance.
    expect(consumedAtLaunch).toEqual([false, false]);
  });

  it("consumed() returns false while state carries a corrupt seedIngest record, even if the phase has advanced past 'starting'", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let consumedResult: boolean | undefined;
    tmuxMock.createWindowVerified.mockImplementation(
      (name, _cwd, _command, _seed, deps) => {
        const statePath = path.join(stateDir, `${name}.json`);
        const current = JSON.parse(fs.readFileSync(statePath, "utf8"));
        fs.writeFileSync(
          statePath,
          JSON.stringify({
            ...current,
            phase: "triaging",
            seedIngest: {
              at: new Date().toISOString(),
              outcome: "corrupt",
              expectedBytes: 100,
              submittedBytes: 40,
            },
          }),
        );
        consumedResult = deps!.consumed!();
        return { status: "failed", stderr: "seed delivery corrupted" };
      },
    );
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).toBe(1);
    // A recorded corruption must win over the phase-advance fallback.
    expect(consumedResult).toBe(false);
  });

  it("a seed-mismatch launch fails fast (ONE attempt), exits non-zero, prints no 'created' line, and names the surviving request file", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.windowExists.mockReset().mockReturnValue(false);
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr:
        "seed delivery corrupted — the launch prompt did not arrive intact",
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
      retrySleepMs: 0,
    });
    expect(code).toBe(1);
    expect(logs.join("\n")).not.toMatch(/created/);
    expect(errors.join("\n")).toMatch(/seed delivery corrupted/);
    // Deterministic corruption fails fast — no point burning the retry budget
    // resending the exact same bytes through the same broken delivery path.
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    // The recovery hint now names the surviving request file (written before
    // the launcher dispatch) rather than dumping the seed's pointer line —
    // reapableStartingOrphans (reap-orphans.ts) skips a recorded
    // corrupt seedIngest record, so this file is NOT reaped within ~60s the way the
    // pre-migration state file was.
    expect(errors.join("\n")).toMatch(
      new RegExp(
        requestFilePath("csv-export", stateDir).replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&",
        ),
      ),
    );
    // Unlike the generic dead-window failure, the seed-corruption failure
    // deliberately keeps the state file (and its sibling request file)
    // around so the operator can recover the original prompt.
    expect(fs.existsSync(path.join(stateDir, "csv-export.json"))).toBe(true);
    expect(fs.existsSync(requestFilePath("csv-export", stateDir))).toBe(true);
  });

  it("surfaces result.stderr on a launched-not-confirmed outcome instead of dropping it", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "launched-not-confirmed",
      stderr: "leading line never echoed intact after 3 attempts",
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(errors.join("\n")).toMatch(
      /leading line never echoed intact after 3 attempts/,
    );
  });
});

describe("runFresh — slug auto-disambiguation + explicit --slug (Story 1-4)", () => {
  it("auto-suffixes a colliding derived slug to -2 (exit 0, minted token, state file, stderr notice)", () => {
    // Story 1: the bare slug's window is occupied by a prior pipeline; the -2
    // slug is free. A name-predicate mock (NOT the ordinal freshWindowOk, which
    // mis-sequences against the per-candidate probe) models this: the minted
    // slug is free on the availability probe but present on the post-launch
    // Mode-2 recheck.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const bare = "csv-export";
    const minted = `${bare}-2`;
    let mintedProbes = 0;
    tmuxMock.windowExists.mockImplementation((name: string) => {
      if (name === minted) return mintedProbes++ > 0;
      return name === bare;
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    // stdout first line is the minted slug — the machine-read contract token.
    expect(logs[0]).toBe(`flow:${minted}`);
    expect(fs.existsSync(path.join(stateDir, `${minted}.json`))).toBe(true);
    // Exactly one state file for the minted slug — no orphan under the bare slug.
    expect(fs.existsSync(path.join(stateDir, `${bare}.json`))).toBe(false);
    // The collision notice goes to STDERR, never stdout.
    expect(errors.join("\n")).toMatch(
      /slug 'csv-export' in use; using 'csv-export-2'/,
    );
    expect(logs.join("\n")).not.toMatch(/in use/);
    // The seed's pipeline-slug marker uses the MINTED slug (csv-export-2), not
    // slugify(description)=csv-export — proving flowPipelineSeed threaded the
    // resolved slug on the derived+suffixed path where derived≠resolved.
    const seed = tmuxMock.createWindowVerified.mock.calls[0]![3];
    expect(seed).toBe(
      `[pipeline-slug: csv-export-2] Use the /flow-pipeline skill. REQUEST_FILE: ${requestFilePath("csv-export-2", stateDir)}`,
    );
  });

  it("treats a surviving state file (no live window) as a collision and suffixes without clobbering it (D1-B dual check)", () => {
    // Story 1 variant: a prior pipeline crashed — its window is closed but its
    // <slug>.json survives. The dual window+state check must still skip the bare
    // slug so the minted -2 slug never overwrites the dead pipeline's record.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const bare = "csv-export";
    const minted = `${bare}-2`;
    writeState(
      {
        slug: bare,
        phase: "verifying",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    let mintedProbes = 0;
    tmuxMock.windowExists.mockImplementation((name: string) => {
      if (name === minted) return mintedProbes++ > 0;
      return false; // no live windows at all
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe(`flow:${minted}`);
    // The crashed pipeline's recorded state is preserved, not clobbered.
    const bareState = JSON.parse(
      fs.readFileSync(path.join(stateDir, `${bare}.json`), "utf8"),
    );
    expect(bareState.phase).toBe("verifying");
  });

  it("derived-slug collision against an ALIVE recorded pid produces an attach hint on stderr", () => {
    // Mirrors the explicit-slug alive-verdict test, but on the auto-suffix
    // (derived-slug) path via firstAvailableSlug's collisionHint.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const bare = "csv-export";
    const minted = `${bare}-2`;
    writeState(
      {
        slug: bare,
        phase: "reviewing",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        pid: process.pid,
        procStartedAt: FAKE_PROC_STARTED_AT,
      },
      stateDir,
    );
    let mintedProbes = 0;
    tmuxMock.windowExists.mockImplementation((name: string) => {
      if (name === minted) return mintedProbes++ > 0;
      return false;
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe(`flow:${minted}`);
    expect(errors.join("\n")).toMatch(/attach/);
    expect(errors.join("\n")).toMatch(new RegExp(`flow attach ${bare}`));
  });

  it("derived-slug collision against a dead/stale recorded pid produces a resume hint on stderr", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const bare = "csv-export";
    const minted = `${bare}-2`;
    writeState(
      {
        slug: bare,
        phase: "reviewing",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        pid: pickDeadPid(),
        procStartedAt: FAKE_PROC_STARTED_AT,
      },
      stateDir,
    );
    let mintedProbes = 0;
    tmuxMock.windowExists.mockImplementation((name: string) => {
      if (name === minted) return mintedProbes++ > 0;
      return false;
    });
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe(`flow:${minted}`);
    expect(errors.join("\n")).toMatch(/resume/);
    expect(errors.join("\n")).toMatch(
      new RegExp(`flow feature resume ${bare}`),
    );
  });

  it("--slug overrides derivation: writes <slug>.json, prints flow:<slug>, strips the flag+value from the description", () => {
    // Story 2.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(
      ["create", "--slug", "my-explicit-slug", "some", "desc"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:my-explicit-slug");
    expect(fs.existsSync(path.join(stateDir, "my-explicit-slug.json"))).toBe(
      true,
    );
    // Derivation is NOT used — no state file under the description-derived slug.
    expect(fs.existsSync(path.join(stateDir, "some-desc.json"))).toBe(false);
    // The flag + its value are stripped from the description, and the seed's
    // pipeline-slug marker uses the explicit slug (not slugify(description)).
    const seed = tmuxMock.createWindowVerified.mock.calls[0]![3];
    expect(seed).toBe(
      `[pipeline-slug: my-explicit-slug] Use the /flow-pipeline skill. REQUEST_FILE: ${requestFilePath("my-explicit-slug", stateDir)}`,
    );
  });

  it("explicit --slug collision hard-fails (exit 1, /already exists/, no window created)", () => {
    // Story 3: an explicit slug asserts a unique id, so a collision is a real
    // error — no silent auto-suffix on the explicit path.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.windowExists.mockReturnValue(true);
    const code = runFeatureCli(
      ["create", "--slug", "my-explicit-slug", "some", "desc"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/already exists/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("explicit --slug state-only collision hard-fails without clobbering the recorded pipeline", () => {
    // Story 3 variant: the explicit slug's tmux window died but its <slug>.json
    // survives. The dual window+state guard must hard-fail (never suffix, never
    // supersede) so a crashed-but-recorded pipeline's phase/pr is preserved.
    //
    // TASK B regression pin: this fixture has NO pid/procStartedAt fields, so
    // its liveness verdict is `unknown` — the /already exists/ assertion below
    // is the baseline "today's exact message, unchanged" case for an
    // unknown-liveness collision.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    writeState(
      {
        slug: "my-explicit-slug",
        phase: "verifying",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(false); // window died
    const code = runFeatureCli(
      ["create", "--slug", "my-explicit-slug", "some", "desc"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/already exists/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    // The recorded pipeline's phase is untouched — not reset to `starting`.
    const preserved = JSON.parse(
      fs.readFileSync(path.join(stateDir, "my-explicit-slug.json"), "utf8"),
    );
    expect(preserved.phase).toBe("verifying");
  });

  it("explicit --slug collision against an ALIVE recorded pid produces an attach hint", () => {
    // TASK B: `pid: process.pid` is real and definitely alive (it's this test
    // process); `procStartedAt` matches the mocked pidStartEpoch's fixed
    // return value exactly, so livenessOf resolves the REAL (unmocked)
    // isProcessAlive + the module's imported (mocked) pidStartEpoch to
    // 'alive' without any real `ps` spawn.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    writeState(
      {
        slug: "my-explicit-slug",
        phase: "reviewing",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        pid: process.pid,
        procStartedAt: FAKE_PROC_STARTED_AT,
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(false);
    const code = runFeatureCli(
      ["create", "--slug", "my-explicit-slug", "some", "desc"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/attach/);
    expect(errors.join("\n")).toMatch(/flow attach my-explicit-slug/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("explicit --slug collision against a STALE (not-alive) recorded pid produces a resume hint", () => {
    // TASK B: a guaranteed-dead pid (no live process could ever hold it) —
    // livenessOf's real isProcessAlive resolves ESRCH → 'stale' without a
    // real `ps` spawn (isAlive short-circuits before pidStartEpoch is probed).
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    writeState(
      {
        slug: "my-explicit-slug",
        phase: "reviewing",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        pid: pickDeadPid(),
        procStartedAt: FAKE_PROC_STARTED_AT,
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(false);
    const code = runFeatureCli(
      ["create", "--slug", "my-explicit-slug", "some", "desc"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/resume/);
    expect(errors.join("\n")).toMatch(/flow feature resume my-explicit-slug/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("explicit --slug collision against an alive-but-recycled pid (dead verdict) produces a resume hint", () => {
    // TASK B: `pid: process.pid` is alive, but `procStartedAt` deliberately
    // mismatches the mocked pidStartEpoch's fixed return value — the OS
    // "recycled" this pid onto an unrelated process from the recorded
    // pipeline's point of view. livenessOf resolves 'dead', which maps to
    // the SAME resume-hint message as 'stale'.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    writeState(
      {
        slug: "my-explicit-slug",
        phase: "reviewing",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        pid: process.pid,
        procStartedAt: FAKE_PROC_STARTED_AT + 1, // deliberately mismatched
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(false);
    const code = runFeatureCli(
      ["create", "--slug", "my-explicit-slug", "some", "desc"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/resume/);
    expect(errors.join("\n")).toMatch(/flow feature resume my-explicit-slug/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("derived slug exhaustion (every candidate collides) exits 1 with /no available slug/ and no side-effects", () => {
    // Story 1 variant: base..base-100 all collide, so firstAvailableSlug returns
    // null and runFresh bails before any window/state write.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.windowExists.mockReturnValue(true); // every candidate window taken
    const code = runNew("CSV export", {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/no available slug/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it.each([
    ["uppercase", "Bad-Slug"],
    ["spaces", "bad slug"],
    ["leading hyphen", "-x"],
    ["trailing hyphen", "x-"],
    ["double hyphen", "x--y"],
    ["empty", ""],
  ])(
    "malformed --slug (%s) exits 1 with /invalid --slug/ and no side-effects",
    (_label, bad) => {
      // Story 4.
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      const code = runFeatureCli(["create", "--slug", bad, "do", "thing"], {
        stateDir,
        cwd: repoDir,
      });
      expect(code).toBe(1);
      expect(errors.join("\n")).toMatch(/invalid --slug/);
      expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
      expect(fs.readdirSync(stateDir)).toEqual([]);
    },
  );

  it("missing --slug value (end of args) exits 1 with /invalid --slug/ and no side-effects", () => {
    // Story 4: missing value token.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(["create", "--slug"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/invalid --slug/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("--slug followed by another flag exits 1 (following flag not consumed as the value)", () => {
    // Story 4: pins the `value.startsWith("--")` half of the missing-value guard.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(
      ["create", "--slug", "--no-auto-merge", "do", "thing"],
      { stateDir, cwd: repoDir },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/invalid --slug/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });
});

describe("runFresh — --epic <epic-slug>/<feature-id> (Task 7 / Story 8)", () => {
  it("valid --epic persists { slug, featureId } on state.json and strips the flag+value from the description", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(
      ["create", "--epic", "my-epic/feature-a", "some", "desc"],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(0);
    const state = JSON.parse(
      fs.readFileSync(path.join(stateDir, "some-desc.json"), "utf8"),
    );
    expect(state.epic).toEqual({ slug: "my-epic", featureId: "feature-a" });
    // The flag + its value are stripped from the description.
    const seed = tmuxMock.createWindowVerified.mock.calls[0]![3];
    expect(seed).toBe(
      `[pipeline-slug: some-desc] Use the /flow-pipeline skill. REQUEST_FILE: ${requestFilePath("some-desc", stateDir)}`,
    );
    // Best-effort epic tree-view publish (OQ-1): runFresh self-publishes
    // @flow-epic on the epic-launched window once the launch is confirmed live.
    expect(tmuxMock.setWindowEpic).toHaveBeenCalledWith("some-desc", "my-epic");
  });

  it("combines with an explicit --slug (order-independent) without collision", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(
      [
        "create",
        "--slug",
        "my-explicit-slug",
        "--epic",
        "my-epic/feature-a",
        "some",
        "desc",
      ],
      { stateDir, cwd: repoDir, command: ["true"] },
    );
    expect(code).toBe(0);
    const state = JSON.parse(
      fs.readFileSync(path.join(stateDir, "my-explicit-slug.json"), "utf8"),
    );
    expect(state.epic).toEqual({ slug: "my-epic", featureId: "feature-a" });
  });

  it("no --epic ⇒ state.json carries no epic field", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCli(["create", "some", "desc"], {
      stateDir,
      cwd: repoDir,
      command: ["true"],
    });
    expect(code).toBe(0);
    const state = JSON.parse(
      fs.readFileSync(path.join(stateDir, "some-desc.json"), "utf8"),
    );
    expect(state.epic).toBeUndefined();
    // No --epic ⇒ no @flow-epic publish call at all.
    expect(tmuxMock.setWindowEpic).not.toHaveBeenCalled();
  });

  it.each([
    ["no slash", "my-epic-feature-a"],
    ["two slashes", "my-epic/foo/bar"],
    ["empty id half", "my-epic/"],
    ["empty slug half", "/feature-a"],
    ["invalid slug half (uppercase)", "My-Epic/feature-a"],
    ["invalid slug half (spaces)", "my epic/feature-a"],
  ])(
    "malformed --epic (%s) exits 1 with /invalid --epic/ and no side-effects",
    (_label, bad) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      const code = runFeatureCli(["create", "--epic", bad, "do", "thing"], {
        stateDir,
        cwd: repoDir,
      });
      expect(code).toBe(1);
      expect(errors.join("\n")).toMatch(/invalid --epic/);
      expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
      expect(fs.readdirSync(stateDir)).toEqual([]);
    },
  );

  it("missing --epic value (end of args) exits 1 with /invalid --epic/ and no side-effects", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(["create", "--epic"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/invalid --epic/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("--epic followed by another flag exits 1 (following flag not consumed as the value)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runFeatureCli(
      ["create", "--epic", "--no-auto-merge", "do", "thing"],
      { stateDir, cwd: repoDir },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/invalid --epic/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });
});

describe("launcher backend dispatch (--tmux / --no-tmux / plain)", () => {
  // The fake child writes a `seedIngest` record the moment it "starts"
  // (mirroring the UserPromptSubmit hook), so plainLaunch's delete-on-fast-fail
  // doesn't classify the instant fixture exit as a dead-on-arrival launch. The
  // plain backend records no seed, so `not-applicable` is the truthful record —
  // and the DOA rule is "any record present", never "verified".
  function fakePlainSpawn(exitCode = 0, pid = 777) {
    const calls: Array<{
      argv: string[];
      cwd: string;
      env: NodeJS.ProcessEnv;
    }> = [];
    const spawn = (
      argv: string[],
      o: { cwd: string; env: NodeJS.ProcessEnv },
    ) => {
      calls.push({ argv, cwd: o.cwd, env: o.env });
      const slug = o.env.FLOW_SLUG!;
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
      );
      writeState(
        {
          ...raw,
          seedIngest: {
            at: new Date().toISOString(),
            outcome: "not-applicable",
            reason: "no-seed-recorded",
          },
        },
        stateDir,
      );
      return { pid, exited: Promise.resolve(exitCode) };
    };
    return { spawn, calls };
  }

  it("--tmux and --no-tmux are mutually exclusive on create (validate-before-state)", () => {
    const code = runFeatureCliStubbedReserve(
      ["create", "--tmux", "--no-tmux", "do", "thing"],
      { stateDir },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/mutually exclusive/);
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("--tmux and --no-tmux are mutually exclusive on resume too", () => {
    seedState("x");
    const code = runFeatureCliStubbedReserve(
      ["resume", "x", "--tmux", "--no-tmux"],
      {
        stateDir,
      },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/mutually exclusive/);
  });

  it("default (no flag, no config) dispatches create to the plain backend, never tmux", async () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const { spawn, calls } = fakePlainSpawn();
    const code = await runFeatureCliStubbedReserve(
      ["create", "plain", "thing"],
      {
        stateDir,
        cwd: repoDir,
        readConfig: () => ({}),
        plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
      },
    );
    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    // seed rides as the final positional; FLOW_SLUG set via env object
    expect(calls[0]!.argv.at(-1)).toMatch(/pipeline-slug: plain-thing/);
    expect(calls[0]!.env.FLOW_SLUG).toBe("plain-thing");
    // contract line printed raw before handing over the terminal
    expect(logs[0]).toBe("flow:plain-thing");
    // The request file is written BEFORE the launcher dispatch, so the plain
    // (default) backend gets it too — not just the tmux closure.
    expect(fs.existsSync(requestFilePath("plain-thing", stateDir))).toBe(true);
    expect(
      fs.readFileSync(requestFilePath("plain-thing", stateDir), "utf8"),
    ).toBe("plain thing");
  });

  it("automates the request-file round-trip half of the tab/600-char manual Test Step (plain backend)", async () => {
    // The remaining manual half of that Test Step is "watch it land in a
    // real pane" — needs a real Claude Code TUI, which is the surface the
    // 2026-08-28 incident lives in. This half is deterministic: verbatim
    // round-trip through the request file, and a control-char-free seed.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const { spawn, calls } = fakePlainSpawn();
    const desc = `line one\twith a tab\n${"x".repeat(600)}`;
    const code = await runFeatureCliStubbedReserve(["create", desc], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({}),
      plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    const slug = fs.readdirSync(stateDir).find((f) => f.endsWith(".json"));
    expect(slug).toBeDefined();
    const resolvedSlug = slug!.replace(/\.json$/, "");
    expect(
      fs.readFileSync(requestFilePath(resolvedSlug, stateDir), "utf8"),
    ).toBe(desc);
    expect(calls[0]!.argv.at(-1)).not.toMatch(/[\x00-\x1f\x7f]/);
  });

  it("plain create refuses without a TTY (named notice), before spawning", async () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const { spawn, calls } = fakePlainSpawn();
    const code = await runFeatureCliStubbedReserve(["create", "no", "tty"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({}),
      plainDeps: { spawn, isTTY: false },
    });
    expect(code).toBe(1);
    expect(calls).toHaveLength(0);
    expect(errors.join("\n")).toMatch(
      /needs an interactive terminal — pass --tmux/,
    );
  });

  it("collision refusal fires off the state-file signal even with tmux absent", () => {
    seedState("busy-slug");
    const code = runFeatureCliStubbedReserve(
      ["create", "--slug", "busy-slug", "desc"],
      {
        stateDir,
        cwd: repoDir,
        readConfig: () => ({}),
        tmuxOnPath: () => false,
      },
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/already exists/);
  });

  it("--tmux on create dispatches to the verified tmux path and persists launcher: tmux", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runFeatureCliStubbedReserve(
      ["create", "--tmux", "tmux", "thing"],
      {
        stateDir,
        cwd: repoDir,
        readConfig: () => ({}),
        tmuxOnPath: () => true,
      },
    );
    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    const state = JSON.parse(
      fs.readFileSync(path.join(stateDir, "tmux-thing.json"), "utf8"),
    );
    expect(state.launcher).toBe("tmux");
  });

  it("a tmux-configured backend degrades to plain with the named notice when tmux is off PATH", async () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const { spawn, calls } = fakePlainSpawn();
    const code = await runFeatureCliStubbedReserve(
      ["create", "degrade", "thing"],
      {
        stateDir,
        cwd: repoDir,
        readConfig: () => ({ launcher: "tmux" }),
        tmuxOnPath: () => false,
        plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
      },
    );
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(errors.join("\n")).toMatch(/falling back to the plain launcher/);
  });

  it("resume precedence: state.launcher wins over config", async () => {
    // state recorded plain; config says tmux — resume must go plain.
    writeState(
      {
        slug: "plain-recorded",
        phase: "implementing",
        repo: repoDir,
        launcher: "plain",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    const { spawn, calls } = fakePlainSpawn();
    const code = await runFeatureCliStubbedReserve(
      ["resume", "plain-recorded"],
      {
        stateDir,
        readConfig: () => ({ launcher: "tmux" }),
        tmuxOnPath: () => true,
        plainDeps: {
          spawn,
          isTTY: true,
          pidStartEpoch: () => 1,
          liveness: { isAlive: () => false, pidStartEpoch: () => null },
        },
      },
    );
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
    expect(calls[0]!.argv.at(-1)).toMatch(/--resume mode/);
  });

  it("resume precedence: an explicit --tmux flag wins over a plain state.launcher", () => {
    writeState(
      {
        slug: "flag-wins",
        phase: "implementing",
        repo: repoDir,
        launcher: "plain",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    const code = runFeatureCliStubbedReserve(
      ["resume", "flag-wins", "--tmux"],
      {
        stateDir,
        readConfig: () => ({}),
        tmuxOnPath: () => true,
      },
    );
    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(1);
  });

  it("plain create threads materialized plugin roots into both argv --plugin-dir pairs and the spawned child's PATH", async () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    // pluginPathPrefix only counts a root whose bin/ actually exists on
    // disk (mirrors bin/lib/launcher.test.ts:106-109); created under
    // stateDir so the existing afterEach teardown removes it.
    const root = path.join(stateDir, "flow-module-core");
    fs.mkdirSync(path.join(root, "bin"), { recursive: true });
    const { spawn, calls } = fakePlainSpawn();
    // plainDeps.scanPluginRoots is DELIBERATELY OMITTED — feature.ts:844's
    // `?? (() => roots)` fallback (fed by feature.ts:827's single scan) is
    // the code under test, not launcher.ts's own default.
    const code = await runFeatureCliStubbedReserve(
      ["create", "plugged", "in"],
      {
        stateDir,
        cwd: repoDir,
        readConfig: () => ({}),
        pluginRootsScan: () => [root],
        plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
      },
    );
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    const { argv, env } = calls[0]!;
    expect(argv.filter((token) => token === "--plugin-dir")).toHaveLength(1);
    expect(argv[argv.indexOf("--plugin-dir") + 1]).toBe(root);
    // The plain backend names the session after the slug too (peer address).
    expect(argv[argv.indexOf("--name") + 1]).toBe("plugged");
    const pathEntries = (env.PATH ?? "").split(path.delimiter);
    expect(pathEntries).toContain(path.join(root, "bin"));
    for (const segment of (process.env.PATH ?? "").split(path.delimiter)) {
      expect(pathEntries).toContain(segment);
    }
  });

  it("plain create with no materialized plugin roots emits no --plugin-dir token and leaves PATH untouched", async () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const { spawn, calls } = fakePlainSpawn();
    const code = await runFeatureCliStubbedReserve(
      ["create", "unplugged", "thing"],
      {
        stateDir,
        cwd: repoDir,
        readConfig: () => ({}),
        pluginRootsScan: () => [],
        plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
      },
    );
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    const { argv, env } = calls[0]!;
    expect(argv).not.toContain("--plugin-dir");
    expect(env.PATH).toBe(process.env.PATH);
  });
});

describe("ensureLaunchSettings hook-command resolution", () => {
  // These fixtures write through installedHelperPath(), which follows
  // os.homedir(). The global sandbox alone is not enough (a real
  // ~/.local/bin symlink was once written through), so each test stubs HOME to
  // its own temp dir and assertHermeticTestPath() refuses any write that
  // resolves outside tmpdir. `fs` here is the module import, which
  // vi.mock at the top of this file only overrides `readSync` on — every
  // other member (mkdirSync/writeFileSync/existsSync/symlinkSync/statSync)
  // passes through to the real implementation.
  let installedHookPath!: string;
  let settingsPath!: string;
  let moduleRelativeHookPath!: string;
  let installedGuardPath!: string;
  let installedEchoPath!: string;
  let suiteHome!: string;

  beforeEach(() => {
    suiteHome = fs.mkdtempSync(path.join(os.tmpdir(), "flow-hook-home-"));
    vi.stubEnv("HOME", suiteHome);
    installedHookPath = installedHelperPath("flow-seed-ingested-hook");
    installedEchoPath = installedHelperPath("flow-request-echo-hook");
    settingsPath = path.join(stateDir, "hook-launch-settings.json");
    // Derive the module-relative fallback the same way hookScriptPath() does
    // (bin/lib/feature.ts -> ../flow-seed-ingested-hook.ts), without
    // re-exporting the private resolver.
    moduleRelativeHookPath = path.join(
      __dirname,
      "..",
      "flow-seed-ingested-hook.ts",
    );
    delete process.env.FLOW_SEED_HOOK_COMMAND;
    delete process.env.FLOW_DOC_READ_GUARD_COMMAND;
    delete process.env.FLOW_BG_LOOP_GUARD_COMMAND;
    delete process.env.FLOW_ORPHAN_SWEEP_HOOK_COMMAND;
    delete process.env.FLOW_REQUEST_ECHO_HOOK_COMMAND;
    installedGuardPath = installedHelperPath("flow-doc-read-guard");
    // Default-silence the divergence warning's stderr write across this
    // block's fixtures that happen to diverge (installHook()'s default
    // content differs from the real checked-out script); the two divergence
    // cases below install their own spy and assert on it directly.
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(suiteHome, { recursive: true, force: true });
    delete process.env.FLOW_SEED_HOOK_COMMAND;
    delete process.env.FLOW_DOC_READ_GUARD_COMMAND;
    delete process.env.FLOW_BG_LOOP_GUARD_COMMAND;
    delete process.env.FLOW_ORPHAN_SWEEP_HOOK_COMMAND;
    delete process.env.FLOW_REQUEST_ECHO_HOOK_COMMAND;
  });

  type PreToolUseEntry = {
    matcher: string;
    hooks: Array<{ type: string; command: string; if: string }>;
  };

  function readPreToolUse(): PreToolUseEntry[] {
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
      hooks: { PreToolUse: PreToolUseEntry[] };
    };
    return settings.hooks.PreToolUse;
  }

  type SessionStartEntry = {
    matcher: string;
    hooks: Array<{ type: string; command: string }>;
  };

  function readSessionStart(): SessionStartEntry[] {
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
      hooks: { SessionStart: SessionStartEntry[] };
    };
    return settings.hooks.SessionStart;
  }

  function readRecordedCommand(): string {
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
      hooks: { UserPromptSubmit: Array<{ hooks: Array<{ command: string }> }> };
    };
    return settings.hooks.UserPromptSubmit[0]!.hooks[0]!.command;
  }

  function installHook(content = "installed-hook-content\n"): void {
    assertHermeticTestPath(installedHookPath);
    fs.mkdirSync(path.dirname(installedHookPath), { recursive: true });
    fs.writeFileSync(installedHookPath, content);
    fs.chmodSync(installedHookPath, 0o755);
  }

  it("records the installed helper path when it exists on disk", () => {
    installHook();
    ensureLaunchSettings(settingsPath);
    const recorded = readRecordedCommand();
    expect(recorded).toBe(installedHookPath);
    expect(recorded.endsWith(".ts")).toBe(false);
  });

  it("self-heals a pre-seeded settings file recording a removed-worktree path", () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({
        hooks: {
          UserPromptSubmit: [
            {
              hooks: [
                {
                  type: "command",
                  command:
                    "/nonexistent/removed-worktree/bin/flow-seed-ingested-hook.ts",
                },
              ],
            },
          ],
        },
      }),
    );
    ensureLaunchSettings(settingsPath);
    expect(fs.existsSync(readRecordedCommand())).toBe(true);
  });

  it("rewrites when the recorded command matches the resolver's output but its target was deleted", () => {
    installHook();
    ensureLaunchSettings(settingsPath);
    expect(readRecordedCommand()).toBe(installedHookPath);
    // Delete the installed target out from under an already-correct settings
    // file — the byte-identical `desired` string would otherwise short-circuit.
    assertHermeticTestPath(installedHookPath);
    fs.rmSync(installedHookPath, { force: true });
    ensureLaunchSettings(settingsPath);
    expect(fs.existsSync(readRecordedCommand())).toBe(true);
    expect(readRecordedCommand()).toBe(moduleRelativeHookPath);
  });

  it("falls back to the module-relative script when no installed helper exists", () => {
    ensureLaunchSettings(settingsPath);
    const recorded = readRecordedCommand();
    expect(recorded).toBe(moduleRelativeHookPath);
    expect(fs.existsSync(recorded)).toBe(true);
  });

  it("falls back to the module-relative script when the installed path is a dangling symlink", () => {
    assertHermeticTestPath(installedHookPath);
    fs.mkdirSync(path.dirname(installedHookPath), { recursive: true });
    fs.symlinkSync("/nonexistent/gone", installedHookPath);
    ensureLaunchSettings(settingsPath);
    expect(readRecordedCommand()).toBe(moduleRelativeHookPath);
  });

  it("is idempotent: two consecutive calls in a healthy state don't touch mtime", () => {
    ensureLaunchSettings(settingsPath);
    const firstMtime = fs.statSync(settingsPath).mtimeMs;
    ensureLaunchSettings(settingsPath);
    expect(fs.statSync(settingsPath).mtimeMs).toBe(firstMtime);
  });

  function readPermissions(): {
    deny: string[];
    allow: string[];
  } {
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
      permissions: { deny: string[]; allow: string[] };
    };
    return settings.permissions;
  }

  it("writes the secret-file deny rules, with no rule mentioning .env.example", () => {
    ensureLaunchSettings(settingsPath);
    const { deny } = readPermissions();
    expect(deny).toContain("Read(//**/.env)");
    expect(deny.some((rule) => rule.includes(".env.example"))).toBe(false);
  });

  it("covers common secret-bearing dotenv variants beyond the Next/Vite canonical names", () => {
    ensureLaunchSettings(settingsPath);
    const { deny } = readPermissions();
    for (const variant of [
      ".env.prod",
      ".env.dev",
      ".env.stage",
      ".env.preview",
      ".env.ci",
      ".env.qa",
      ".env.vault",
      ".env.keys",
    ]) {
      expect(deny).toContain(`Read(//**/${variant})`);
    }
    for (const stillReadable of [
      ".env.example",
      ".env.sample",
      ".env.template",
    ]) {
      expect(deny.some((rule) => rule.includes(stillReadable))).toBe(false);
    }
  });

  it("pre-approves only flow-ui-login check/test-account in permissions.allow, never a blanket flow-ui-login *", () => {
    ensureLaunchSettings(settingsPath);
    const { allow } = readPermissions();
    expect(allow).toContain("Bash(flow-ui-login check *)");
    expect(allow).toContain("Bash(flow-ui-login test-account *)");
    expect(allow).not.toContain("Bash(flow-ui-login *)");
  });

  it("also pre-approves the standalone flow-create-issue call alongside the flow-ui-login rules", () => {
    ensureLaunchSettings(settingsPath);
    const { allow } = readPermissions();
    expect(allow).toContain("Bash(flow-create-issue *)");
    expect(allow).toContain("Bash(flow-ui-login check *)");
    expect(allow).toContain("Bash(flow-ui-login test-account *)");
  });

  it("allows exactly the merge and two override rules in the flow-merge-guard family, and writes no ask list", () => {
    ensureLaunchSettings(settingsPath);
    const permissions = readPermissions();
    expect(
      permissions.allow.filter((r) => r.startsWith("Bash(flow-merge-guard")),
    ).toEqual([FLOW_MERGE_ALLOW_RULE, ...FLOW_OVERRIDE_ALLOW_RULES]);
    expect(permissions).not.toHaveProperty("ask");
  });

  it("pre-approves every routine helper by name, never a flow-* wildcard or a never-allow helper", () => {
    ensureLaunchSettings(settingsPath);
    const { allow } = readPermissions();
    for (const rule of FLOW_ROUTINE_ALLOW_RULES) expect(allow).toContain(rule);
    expect(allow).not.toContain("Bash(flow-*)");
    expect(allow.filter((r) => /^Bash\(flow-\*/.test(r))).toEqual([]);
    for (const h of FLOW_NEVER_ALLOW_HELPERS) {
      if (h === "flow-merge-guard") continue;
      expect(allow.filter((r) => r.startsWith(`Bash(${h}`))).toEqual([
        ...(FLOW_NARROW_ALLOW_RULES[h] ?? []),
      ]);
    }
  });

  it("pre-approves only flow-review-bg wait", () => {
    ensureLaunchSettings(settingsPath);
    const { allow } = readPermissions();
    expect(allow.filter((r) => r.startsWith("Bash(flow-review-bg"))).toEqual([
      ...FLOW_REVIEW_BG_ALLOW_RULES,
    ]);
  });

  it("writes the grant deny rules and pre-approves only the narrow exec-review subcommands", () => {
    ensureLaunchSettings(settingsPath);
    const { deny, allow } = readPermissions();
    expect(GRANT_DENY_RULES.length).toBeGreaterThan(0);
    for (const rule of GRANT_DENY_RULES) expect(deny).toContain(rule);
    expect(PLAYWRIGHT_INSTALL_DENY_RULES.length).toBeGreaterThan(0);
    for (const rule of PLAYWRIGHT_INSTALL_DENY_RULES)
      expect(deny).toContain(rule);
    for (const rule of FLOW_EXEC_REVIEW_ALLOW_RULES)
      expect(allow).toContain(rule);
    expect(allow.filter((r) => r.startsWith("Bash(flow-exec-review"))).toEqual([
      ...FLOW_EXEC_REVIEW_ALLOW_RULES,
    ]);
    expect(allow.some((r) => r.includes("flow-exec-review charter"))).toBe(
      false,
    );
  });

  it("launchSettingsPermissions() matches the written file", () => {
    ensureLaunchSettings(settingsPath);
    expect(readPermissions()).toEqual(launchSettingsPermissions());
  });

  it("injects no Write/NotebookEdit/MultiEdit/Glob/Grep path rule — Claude Code never matches those", () => {
    // Claude Code matches file tools only against Edit/Read path rules
    // (https://code.claude.com/docs/en/permissions).
    const NEVER_MATCHING_PATH_RULE =
      /^(Write|NotebookEdit|MultiEdit|Glob|Grep)\((?!\*\))/;
    for (const r of ["Write(~/x)", "Grep(docs/**)"])
      expect(NEVER_MATCHING_PATH_RULE.test(r)).toBe(true);
    for (const r of ["Write(*)", "Write", "Edit(~/x)", "Read(//**/.env)"])
      expect(NEVER_MATCHING_PATH_RULE.test(r)).toBe(false);
    const { deny, allow } = launchSettingsPermissions();
    expect(
      [...deny, ...allow].filter((r) => NEVER_MATCHING_PATH_RULE.test(r)),
    ).toEqual([]);
  });

  it("a second call with permissions already present leaves the file unchanged", () => {
    ensureLaunchSettings(settingsPath);
    const firstContent = fs.readFileSync(settingsPath, "utf8");
    const firstMtime = fs.statSync(settingsPath).mtimeMs;
    ensureLaunchSettings(settingsPath);
    expect(fs.readFileSync(settingsPath, "utf8")).toBe(firstContent);
    expect(fs.statSync(settingsPath).mtimeMs).toBe(firstMtime);
  });

  it("warns to stderr when the installed helper diverges from the module-relative script", () => {
    installHook("this differs from the checked-out script\n");
    const writeSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    resolveSeedHookCommand();
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy.mock.calls[0]![0]).toContain(
      "your local edits to bin/flow-seed-ingested-hook.ts will not be exercised",
    );
    writeSpy.mockRestore();
  });

  it("stays silent when the installed helper's content matches the module-relative script", () => {
    const scriptContent = fs.readFileSync(moduleRelativeHookPath, "utf8");
    installHook(scriptContent);
    const writeSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    resolveSeedHookCommand();
    expect(writeSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();
  });

  it("honors FLOW_SEED_HOOK_COMMAND even when the installed helper exists, with no warning", () => {
    installHook("this differs from the checked-out script\n");
    process.env.FLOW_SEED_HOOK_COMMAND = "/custom/override/hook.sh";
    const writeSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    ensureLaunchSettings(settingsPath);
    expect(readRecordedCommand()).toBe("/custom/override/hook.sh");
    expect(writeSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();
  });

  it("registers the flow-doc read guard as a Bash PreToolUse hook gated on sed and awk", () => {
    ensureLaunchSettings(settingsPath);
    const preToolUse = readPreToolUse();
    expect(preToolUse).toHaveLength(1);
    expect(preToolUse[0]!.matcher).toBe("Bash");
    const hooks = preToolUse[0]!.hooks;
    expect(hooks.map((h) => h.if)).toEqual([
      "Bash(sed *)",
      "Bash(awk *)",
      undefined,
    ]);
    for (const h of hooks.slice(0, 2)) {
      expect(h.type).toBe("command");
      expect(h.command).toContain("flow-doc-read-guard");
    }
    expect(readRecordedCommand()).toContain("flow-seed-ingested-hook");
  });

  it("honors FLOW_DOC_READ_GUARD_COMMAND verbatim", () => {
    process.env.FLOW_DOC_READ_GUARD_COMMAND = "/custom/override/guard.sh";
    ensureLaunchSettings(settingsPath);
    expect(readPreToolUse()[0]!.hooks.map((h) => h.command)).toEqual([
      "/custom/override/guard.sh",
      "/custom/override/guard.sh",
      expect.stringContaining("flow-bg-loop-guard"),
    ]);
  });

  it("appends the bg-loop guard after the doc-read guard entries, never at index 0", () => {
    ensureLaunchSettings(settingsPath);
    const hooks = readPreToolUse()[0]!.hooks;
    expect(hooks).toHaveLength(3);
    expect(hooks[0]!.command).toContain("flow-doc-read-guard");
    expect(hooks[2]).toEqual({
      type: "command",
      command: resolveBgLoopGuardCommand(),
    });
    expect(fs.existsSync(hooks[2]!.command)).toBe(true);
  });

  it("honors FLOW_BG_LOOP_GUARD_COMMAND verbatim", () => {
    process.env.FLOW_BG_LOOP_GUARD_COMMAND = "/custom/bg-guard.sh";
    ensureLaunchSettings(settingsPath);
    expect(readPreToolUse()[0]!.hooks[2]!.command).toBe("/custom/bg-guard.sh");
  });

  it("registers the orphan sweep hook as a Bash PostToolUse entry", () => {
    ensureLaunchSettings(settingsPath);
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
      hooks: {
        PostToolUse: Array<{
          matcher: string;
          hooks: Array<{ type: string; command: string }>;
        }>;
      };
    };
    expect(settings.hooks.PostToolUse).toEqual([
      {
        matcher: "Bash",
        hooks: [{ type: "command", command: resolveOrphanSweepHookCommand() }],
      },
    ]);
    expect(resolveOrphanSweepHookCommand()).toContain("flow-orphan-sweep-hook");
    process.env.FLOW_ORPHAN_SWEEP_HOOK_COMMAND = "/custom/sweep.sh";
    expect(resolveOrphanSweepHookCommand()).toBe("/custom/sweep.sh");
  });

  it("re-resolves the guard to the checkout path once the installed guard disappears", () => {
    assertHermeticTestPath(installedGuardPath);
    fs.mkdirSync(path.dirname(installedGuardPath), { recursive: true });
    fs.writeFileSync(installedGuardPath, "installed-guard\n");
    fs.chmodSync(installedGuardPath, 0o755);
    ensureLaunchSettings(settingsPath);
    expect(readPreToolUse()[0]!.hooks[0]!.command).toBe(installedGuardPath);
    assertHermeticTestPath(installedGuardPath);
    fs.rmSync(installedGuardPath, { force: true });
    ensureLaunchSettings(settingsPath);
    const recorded = readPreToolUse()[0]!.hooks[0]!.command;
    expect(recorded).not.toBe(installedGuardPath);
    expect(fs.existsSync(recorded)).toBe(true);
  });

  it("ignores an empty-string FLOW_SEED_HOOK_COMMAND override", () => {
    installHook();
    process.env.FLOW_SEED_HOOK_COMMAND = "";
    ensureLaunchSettings(settingsPath);
    expect(readRecordedCommand()).toBe(installedHookPath);
  });

  it("registers the request-echo hook as two matcher-scoped SessionStart entries", () => {
    ensureLaunchSettings(settingsPath);
    const sessionStart = readSessionStart();
    const moduleRelativeEchoPath = path.join(
      __dirname,
      "..",
      "flow-request-echo-hook.ts",
    );
    expect(sessionStart).toEqual([
      {
        matcher: "startup|compact",
        hooks: [{ type: "command", command: moduleRelativeEchoPath }],
      },
      {
        matcher: "clear",
        hooks: [
          { type: "command", command: `${moduleRelativeEchoPath} --on-clear` },
        ],
      },
    ]);
    expect(fs.existsSync(moduleRelativeEchoPath)).toBe(true);
  });

  it("writes the hooks keys in UserPromptSubmit, PreToolUse, PostToolUse, SessionStart order", () => {
    ensureLaunchSettings(settingsPath);
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
      hooks: Record<string, unknown>;
    };
    expect(Object.keys(settings.hooks)).toEqual([
      "UserPromptSubmit",
      "PreToolUse",
      "PostToolUse",
      "SessionStart",
    ]);
  });

  it("prefers the installed request-echo helper when it exists on disk", () => {
    assertHermeticTestPath(installedEchoPath);
    fs.mkdirSync(path.dirname(installedEchoPath), { recursive: true });
    fs.writeFileSync(installedEchoPath, "installed-echo\n");
    fs.chmodSync(installedEchoPath, 0o755);
    ensureLaunchSettings(settingsPath);
    const sessionStart = readSessionStart();
    expect(sessionStart[0]!.hooks[0]!.command).toBe(installedEchoPath);
    expect(sessionStart[1]!.hooks[0]!.command).toBe(
      `${installedEchoPath} --on-clear`,
    );
  });

  it("warns to stderr when the installed request-echo helper diverges from the module-relative script", () => {
    assertHermeticTestPath(installedEchoPath);
    fs.mkdirSync(path.dirname(installedEchoPath), { recursive: true });
    fs.writeFileSync(installedEchoPath, "this differs from the script\n");
    const writeSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    resolveRequestEchoHookCommand();
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy.mock.calls[0]![0]).toContain(
      "your local edits to bin/flow-request-echo-hook.ts will not be exercised",
    );
    writeSpy.mockRestore();
  });

  it("honors FLOW_REQUEST_ECHO_HOOK_COMMAND verbatim, with the --on-clear suffix on the clear entry", () => {
    process.env.FLOW_REQUEST_ECHO_HOOK_COMMAND = "bun /custom/echo.ts";
    ensureLaunchSettings(settingsPath);
    const sessionStart = readSessionStart();
    expect(sessionStart[0]!.hooks[0]!.command).toBe("bun /custom/echo.ts");
    expect(sessionStart[1]!.hooks[0]!.command).toBe(
      "bun /custom/echo.ts --on-clear",
    );
  });
});

describe("seedIngest — corrupt guard, seedCorrupted wiring, unverified warning", () => {
  const CORRUPT = {
    at: "2026-08-01T00:00:00.000Z",
    outcome: "corrupt" as const,
    expectedBytes: 100,
    submittedBytes: 40,
  };
  const UNVERIFIED = {
    at: "2026-08-01T00:00:00.000Z",
    outcome: "unverified" as const,
    reason: "stdin-timeout" as const,
  };

  /** Fold a seedIngest record onto the on-disk state, preserving everything else. */
  function stampRecord(
    slug: string,
    seedIngest: NonNullable<PipelineState["seedIngest"]> | undefined,
    extra: Partial<PipelineState> = {},
  ): void {
    const statePath = path.join(stateDir, `${slug}.json`);
    const current = JSON.parse(fs.readFileSync(statePath, "utf8"));
    fs.writeFileSync(
      statePath,
      JSON.stringify({ ...current, ...extra, seedIngest }),
    );
  }

  it("runResume consumed() stays false while a corrupt record stands, even after updatedAt advances past the baseline", () => {
    // Mirrors the runFresh corrupt-guard spec: deleting the corrupt-first
    // check in runResume's consumed() would let the updatedAt fallback latch a
    // corrupted delivery as consumed.
    const baseline = new Date(Date.now() - 10_000).toISOString();
    writeState(
      {
        slug: "resume-corrupt",
        phase: "verifying",
        repo: repoDir,
        updatedAt: baseline,
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    let consumedFn: (() => boolean) | undefined;
    tmuxMock.respawnWindowVerified.mockImplementation(
      (_name, _cwd, _command, _seed, deps) => {
        consumedFn = deps?.consumed;
        return { status: "started", stderr: "" };
      },
    );
    expect(runNew("resume-corrupt", { resume: true, stateDir })).toBe(0);
    expect(consumedFn).toBeDefined();
    // updatedAt advances past the baseline AND a corrupt record stands.
    stampRecord("resume-corrupt", CORRUPT, {
      updatedAt: new Date().toISOString(),
    });
    expect(consumedFn!()).toBe(false);
    // Clear the corruption and the pre-existing updatedAt fallback applies.
    stampRecord("resume-corrupt", undefined);
    expect(consumedFn!()).toBe(true);
  });

  it("runFresh wires a seedCorrupted closure that actually reads the corrupt record", () => {
    // Asserting presence alone would survive a stubbed-out `() => false`
    // closure, so the spec drives the captured closure against real state.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let captured: { seedCorrupted?: () => boolean } | undefined;
    tmuxMock.createWindowVerified.mockImplementation(
      (_name, _cwd, _command, _seed, deps) => {
        captured = deps;
        return { status: "started", stderr: "" };
      },
    );
    expect(
      runNew("CSV export", { stateDir, cwd: repoDir, command: ["true"] }),
    ).toBe(0);
    expect(typeof captured?.seedCorrupted).toBe("function");
    expect(captured!.seedCorrupted!()).toBe(false);
    stampRecord("csv-export", CORRUPT);
    expect(captured!.seedCorrupted!()).toBe(true);
  });

  it("runResume wires a seedCorrupted closure that actually reads the corrupt record", () => {
    writeState(
      {
        slug: "resume-wiring",
        phase: "verifying",
        repo: repoDir,
        updatedAt: new Date(Date.now() - 10_000).toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    let captured: { seedCorrupted?: () => boolean } | undefined;
    tmuxMock.respawnWindowVerified.mockImplementation(
      (_name, _cwd, _command, _seed, deps) => {
        captured = deps;
        return { status: "started", stderr: "" };
      },
    );
    expect(runNew("resume-wiring", { resume: true, stateDir })).toBe(0);
    expect(typeof captured?.seedCorrupted).toBe("function");
    expect(captured!.seedCorrupted!()).toBe(false);
    stampRecord("resume-wiring", CORRUPT);
    expect(captured!.seedCorrupted!()).toBe(true);
  });

  it("runFresh prints the unverified warning after a non-failed launch", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified.mockImplementation((name) => {
      stampRecord(name, UNVERIFIED);
      return { status: "started", stderr: "" };
    });
    expect(
      runNew("CSV export", { stateDir, cwd: repoDir, command: ["true"] }),
    ).toBe(0);
    expect(errors.join("\n")).toContain(
      "flow feature create: seed integrity NOT verified (stdin-timeout)",
    );
  });

  it("runFresh prints NO warning on verified / not-applicable / corrupt / absent", () => {
    const records: Array<NonNullable<PipelineState["seedIngest"]> | undefined> =
      [
        { at: UNVERIFIED.at, outcome: "verified" },
        {
          at: UNVERIFIED.at,
          outcome: "not-applicable",
          reason: "no-seed-recorded",
        },
        CORRUPT,
        undefined,
      ];
    for (const rec of records) {
      errors.length = 0;
      fs.rmSync(path.join(stateDir, "csv-export.json"), { force: true });
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      tmuxMock.createWindowVerified.mockImplementation((name) => {
        stampRecord(name, rec);
        return { status: "started", stderr: "" };
      });
      runNew("CSV export", { stateDir, cwd: repoDir, command: ["true"] });
      expect(errors.join("\n")).not.toContain("seed integrity NOT verified");
    }
  });

  it("runResume prints the unverified warning after a non-failed launch", () => {
    writeState(
      {
        slug: "resume-warn",
        phase: "verifying",
        repo: repoDir,
        updatedAt: new Date(Date.now() - 10_000).toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.respawnWindowVerified.mockImplementation((name) => {
      stampRecord(name, UNVERIFIED);
      return { status: "started", stderr: "" };
    });
    expect(runNew("resume-warn", { resume: true, stateDir })).toBe(0);
    expect(errors.join("\n")).toContain(
      "flow feature resume: seed integrity NOT verified (stdin-timeout)",
    );
  });

  it("runResume prints NO warning when the record is verified", () => {
    writeState(
      {
        slug: "resume-quiet",
        phase: "verifying",
        repo: repoDir,
        updatedAt: new Date(Date.now() - 10_000).toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.respawnWindowVerified.mockImplementation((name) => {
      stampRecord(name, { at: UNVERIFIED.at, outcome: "verified" });
      return { status: "started", stderr: "" };
    });
    expect(runNew("resume-quiet", { resume: true, stateDir })).toBe(0);
    expect(errors.join("\n")).not.toContain("seed integrity NOT verified");
  });
});

describe("private skill copy (flow-self and --skills-from launches)", () => {
  let overlaysDir!: string;
  let scratch!: string;
  let settingsPath!: string;
  let sharedRoot!: string;

  function put(root: string, rel: string, body: string): void {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }

  /** A flow-like checkout: bin/flow + skills/ (what inspectFlowRoot accepts). */
  function flowLike(root: string, skillBody = "skill v1\n"): void {
    put(root, "bin/flow", "#!/usr/bin/env bun\n");
    put(root, "bin/lib/modules.ts", "export {};\n");
    put(root, "skills/pipeline/probe/SKILL.md", skillBody);
  }

  function baseOptions(extra: Partial<FeatureOptions> = {}): FeatureOptions {
    return {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      readConfig: () => ({}),
      overlaysDir,
      pluginRootsScan: () => [sharedRoot],
      ...extra,
    };
  }

  beforeEach(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), "flow-new-overlay-"));
    overlaysDir = path.join(scratch, "overlays");
    settingsPath = path.join(scratch, "launch-settings.json");
    sharedRoot = path.join(scratch, "shared", "flow-module-core");
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
  });

  afterEach(() => {
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  const copyRoot = (slug: string) =>
    path.join(overlaysDir, slug, ".claude", "skills", "flow-module-core");

  it("a flow-self repo launches on the private copy: overlay --plugin-dir root plus a per-slug --add-dir", () => {
    flowLike(repoDir);
    freshWindowOk();
    const code = runNew(
      "CSV export",
      baseOptions({ flowCanonicalRoot: fs.realpathSync(repoDir) }),
    );
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    const slugDir = path.join(overlaysDir, "csv-export");
    expect(command).toContain("--plugin-dir");
    expect(command[command.indexOf("--plugin-dir") + 1]).toBe(
      copyRoot("csv-export"),
    );
    expect(command).not.toContain(sharedRoot);
    const addDirs = command.flatMap((t: string, i: number) =>
      t === "--add-dir" ? [command[i + 1]] : [],
    );
    expect(addDirs).toContain(slugDir);
    // Per-slug only: never ~/.flow nor the whole overlays dir.
    expect(addDirs).not.toContain(overlaysDir);
    expect(
      fs.readFileSync(
        path.join(copyRoot("csv-export"), "skills", "probe", "SKILL.md"),
        "utf8",
      ),
    ).toBe("skill v1\n");
  });

  const parentLabel = () => tildePath(overlaysDir);
  const addDirPane = (slug: string) =>
    `Adding a new directory:\n${path.join(overlaysDir, slug)}\n\n❯ No, exit\n  Yes, add it`;

  it("still starting (create): the add-directory question for the skill copy names the overlay parent to trust once", () => {
    flowLike(repoDir);
    freshWindowOk();
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "launched-not-confirmed",
      stderr: "",
    });
    tmuxMock.capturePaneBySlug.mockReturnValue(addDirPane("csv-export"));
    const code = runNew(
      "CSV export",
      baseOptions({ flowCanonicalRoot: fs.realpathSync(repoDir) }),
    );
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:csv-export");
    const err = errors.join("\n");
    expect(err).toContain("Yes, add it");
    expect(err).toContain("No, exit");
    expect(err).toContain(`cd ${parentLabel()} && claude`);
  });

  it("still starting (resume): the add-directory question for the skill copy names the overlay parent to trust once", () => {
    seedState("csv-export");
    const src = path.join(scratch, "src");
    flowLike(src);
    materializeSkillOverlay({
      slug: "csv-export",
      contentSource: src,
      installRoot: src,
      moduleIds: ["core"],
      overlaysDir,
    });
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.respawnWindowVerified.mockReturnValue({
      status: "launched-not-confirmed",
      stderr: "",
    });
    tmuxMock.capturePaneBySlug.mockReturnValue(addDirPane("csv-export"));
    const code = runNew("csv-export", baseOptions({ resume: true }));
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:csv-export");
    const err = errors.join("\n");
    expect(err).toContain("Yes, add it");
    expect(err).toContain(`cd ${parentLabel()} && claude`);
  });

  it("still starting (create): with no question on screen the generic line names the one-time overlay trust step", () => {
    flowLike(repoDir);
    freshWindowOk();
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "launched-not-confirmed",
      stderr: "",
    });
    const code = runNew(
      "CSV export",
      baseOptions({ flowCanonicalRoot: fs.realpathSync(repoDir) }),
    );
    expect(code).toBe(0);
    expect(errors.join("\n")).toContain(`cd ${parentLabel()} && claude`);
  });

  it("a consumer repo without the flag keeps the shared roots and builds no copy", () => {
    freshWindowOk();
    const code = runNew(
      "CSV export",
      baseOptions({ flowCanonicalRoot: path.join(scratch, "some-flow") }),
    );
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=csv-export",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "csv-export"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "csv-export",
      "--plugin-dir",
      sharedRoot,
      "--settings",
      settingsPath,
    ]);
    expect(fs.existsSync(overlaysDir)).toBe(false);
  });

  it("a consumer repo with --skills-from launches on a copy of that checkout", () => {
    const branch = path.join(scratch, "branch-checkout");
    flowLike(branch, "branch skill\n");
    freshWindowOk();
    const code = runFeatureCli(
      ["create", "--skills-from", branch, "CSV", "export"],
      baseOptions({ flowCanonicalRoot: path.join(scratch, "some-flow") }),
    );
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--plugin-dir") + 1]).toBe(
      copyRoot("csv-export"),
    );
    expect(command).toContain(path.join(overlaysDir, "csv-export"));
    expect(
      fs.readFileSync(
        path.join(copyRoot("csv-export"), "skills", "probe", "SKILL.md"),
        "utf8",
      ),
    ).toBe("branch skill\n");
    // The flag and its value are stripped from the description.
    expect(readState("csv-export", stateDir)).not.toBeNull();
    expect(
      fs.readFileSync(requestFilePath("csv-export", stateDir), "utf8"),
    ).toBe("CSV export");
  });

  it("an invalid --skills-from exits 1 before any state or copy is written", () => {
    const bogus = path.join(scratch, "not-flow");
    fs.mkdirSync(bogus);
    const code = runFeatureCli(
      ["create", "--skills-from", bogus, "CSV export"],
      baseOptions(),
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/invalid --skills-from/);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(fs.existsSync(overlaysDir)).toBe(false);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("an explicit --skills-from whose copy cannot be built exits 1 with no state and no window", () => {
    const branch = path.join(scratch, "branch-checkout");
    flowLike(branch);
    fs.writeFileSync(overlaysDir, ""); // a file where the dir must go -> mkdirSync throws
    const code = runFeatureCli(
      ["create", "--skills-from", branch, "CSV export"],
      baseOptions({ flowCanonicalRoot: path.join(scratch, "some-flow") }),
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(
      /could not build the private skill copy.*nothing was started/,
    );
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("a --skills-from copy failure releases the reserved folder so a retry lands unsuffixed", () => {
    const branch = path.join(scratch, "branch-checkout");
    flowLike(branch);
    fs.writeFileSync(overlaysDir, "");
    const code = runFeatureCli(
      ["create", "--skills-from", branch, "CSV export"],
      baseOptions({
        flowCanonicalRoot: path.join(scratch, "some-flow"),
        reserveWorktree: realReserve,
      }),
    );
    expect(code).toBe(1);
    const base = deriveWorktreePath(fs.realpathSync(repoDir), "csv-export");
    expect(fs.existsSync(base)).toBe(false);
    expect(fs.existsSync(`${base}-2`)).toBe(false);
  });

  it("an automatic flow-self copy that cannot be built warns and launches on the shared skills", () => {
    flowLike(repoDir);
    fs.writeFileSync(overlaysDir, "");
    freshWindowOk();
    const code = runNew(
      "CSV export",
      baseOptions({ flowCanonicalRoot: fs.realpathSync(repoDir) }),
    );
    expect(code).toBe(0);
    expect(errors.join("\n")).toMatch(
      /WARNING: private skill copy unavailable.*shared skills/,
    );
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--plugin-dir") + 1]).toBe(sharedRoot);
  });

  it("a --skills-from with no value exits 1", () => {
    const code = runFeatureCli(["create", "--skills-from"], baseOptions());
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/--skills-from requires/);
  });

  it("the plain backend also launches on the copy", async () => {
    flowLike(repoDir);
    const calls: Array<{ argv: string[]; env: NodeJS.ProcessEnv }> = [];
    const spawn = (
      argv: string[],
      o: { cwd: string; env: NodeJS.ProcessEnv },
    ) => {
      calls.push({ argv, env: o.env });
      const slug = o.env.FLOW_SLUG!;
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
      );
      writeState(
        {
          ...raw,
          seedIngest: {
            at: new Date().toISOString(),
            outcome: "not-applicable",
            reason: "no-seed-recorded",
          },
        },
        stateDir,
      );
      return { pid: 777, exited: Promise.resolve(0) };
    };
    const code = await runFeatureCliStubbedReserve(
      ["create", "plain", "copy"],
      baseOptions({
        flowCanonicalRoot: fs.realpathSync(repoDir),
        plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
      }),
    );
    expect(code).toBe(0);
    const { argv } = calls[0]!;
    expect(argv[argv.indexOf("--plugin-dir") + 1]).toBe(copyRoot("plain-copy"));
    expect(argv).toContain(path.join(overlaysDir, "plain-copy"));
  });

  it("resume reuses an existing copy, and launches as today when there is none", () => {
    seedState("has-copy");
    seedState("no-copy");
    const src = path.join(scratch, "src");
    flowLike(src);
    materializeSkillOverlay({
      slug: "has-copy",
      contentSource: src,
      installRoot: src,
      moduleIds: ["core"],
      overlaysDir,
    });
    tmuxMock.windowExists.mockReturnValue(true);
    const opts = baseOptions({ resume: true });
    expect(runNew("has-copy", opts)).toBe(0);
    expect(runNew("no-copy", opts)).toBe(0);
    const [withCopy, without] = tmuxMock.respawnWindowVerified.mock.calls.map(
      (c) => c[2] as string[],
    );
    expect(withCopy![withCopy!.indexOf("--plugin-dir") + 1]).toBe(
      copyRoot("has-copy"),
    );
    expect(withCopy).toContain(path.join(overlaysDir, "has-copy"));
    expect(without![without!.indexOf("--plugin-dir") + 1]).toBe(sharedRoot);
    expect(without).not.toContain(path.join(overlaysDir, "no-copy"));
  });

  it("every create launch prunes dead pipelines' copies from the injected overlays dir only", () => {
    const src = path.join(scratch, "src");
    flowLike(src);
    for (const slug of ["dead-one", "fresh-one"]) {
      materializeSkillOverlay({
        slug,
        contentSource: src,
        installRoot: src,
        moduleIds: ["core"],
        overlaysDir,
      });
    }
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(path.join(overlaysDir, "dead-one"), old, old);
    freshWindowOk();
    const code = runNew(
      "CSV export",
      baseOptions({ flowCanonicalRoot: path.join(scratch, "some-flow") }),
    );
    expect(code).toBe(0);
    expect(fs.readdirSync(overlaysDir)).toEqual(["fresh-one"]);
  });
});

describe("runFresh — withdraws a reused slug's pipeline grant (#1047)", () => {
  let managerHome!: string;
  const SLUG = "reused-slug";
  const ownerGrant = (scope: string) => ({
    scope,
    classes: ["plan" as const],
    grantedAt: "2026-10-01T00:00:00.000Z",
    grantedBy: "owner-cli" as const,
  });
  const scopes = () => grantsModule.readGrants(managerHome).map((g) => g.scope);
  const withdrawn = () =>
    readManagerLog({ slug: SLUG }, managerHome).filter(
      (e) => e.kind === "grant-withdrawn",
    );

  beforeEach(() => {
    managerHome = fs.mkdtempSync(path.join(os.tmpdir(), "flow-new-mgr-"));
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(managerHome, { recursive: true, force: true });
  });

  it("a tmux create withdraws the leftover grant, logs slug-reused, and keeps unrelated grants", () => {
    grantsModule.upsertGrant(ownerGrant(`pipeline:${SLUG}`), managerHome);
    grantsModule.upsertGrant(ownerGrant("repo:flow"), managerHome);
    grantsModule.upsertGrant(ownerGrant("pipeline:another"), managerHome);

    const code = runNew("reused slug", {
      stateDir,
      cwd: repoDir,
      managerHome,
      command: ["true"],
    });

    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    expect(scopes().sort()).toEqual(["pipeline:another", "repo:flow"]);
    expect(withdrawn()).toMatchObject([
      { scope: `pipeline:${SLUG}`, reason: "slug-reused", slug: SLUG },
    ]);
    expect(
      errors.filter((e) => e.includes("withdrew a leftover autonomy grant")),
    ).toHaveLength(1);
  });

  it("prints a note when the withdrawal was not logged", () => {
    vi.spyOn(grantsModule, "withdrawPipelineGrant").mockReturnValue({
      removed: true,
      logError: "boom",
    });
    const code = runNew("reused slug", {
      stateDir,
      cwd: repoDir,
      managerHome,
      command: ["true"],
    });
    expect(code).toBe(0);
    expect(
      errors.filter((e) =>
        e.includes("withdrawal for 'reused-slug' was not logged (boom)"),
      ),
    ).toHaveLength(1);
  });

  it("a plain create withdraws the leftover grant before the launcher runs", async () => {
    grantsModule.upsertGrant(ownerGrant(`pipeline:${SLUG}`), managerHome);
    const calls: string[] = [];
    const spawn = (
      _argv: string[],
      o: { cwd: string; env: NodeJS.ProcessEnv },
    ) => {
      calls.push(o.env.FLOW_SLUG!);
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, `${o.env.FLOW_SLUG}.json`), "utf8"),
      );
      writeState(
        {
          ...raw,
          seedIngest: {
            at: new Date().toISOString(),
            outcome: "not-applicable",
            reason: "no-seed-recorded",
          },
        },
        stateDir,
      );
      return { pid: 777, exited: Promise.resolve(0) };
    };

    const code = await runFeatureCliStubbedReserve(
      ["create", "reused", "slug"],
      {
        stateDir,
        cwd: repoDir,
        managerHome,
        readConfig: () => ({}),
        plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
      },
    );

    expect(code).toBe(0);
    expect(calls).toEqual([SLUG]);
    expect(scopes()).toEqual([]);
    expect(withdrawn()).toMatchObject([{ reason: "slug-reused" }]);
    expect(logs[0]).toBe(`flow:${SLUG}`);
  });

  it("writes no log line and prints no notice when there is no grant to withdraw", () => {
    grantsModule.upsertGrant(ownerGrant("repo:flow"), managerHome);
    expect(
      runNew("reused slug", {
        stateDir,
        cwd: repoDir,
        managerHome,
        command: ["true"],
      }),
    ).toBe(0);
    expect(withdrawn()).toEqual([]);
    expect(fs.existsSync(path.join(managerHome, "log.jsonl"))).toBe(false);
    expect(errors.join("\n")).not.toMatch(/leftover autonomy grant/);
  });

  it("warns naming `--autonomy off` and still launches when the withdraw throws", () => {
    grantsModule.upsertGrant(ownerGrant(`pipeline:${SLUG}`), managerHome);
    vi.spyOn(grantsModule, "withdrawPipelineGrant").mockImplementation(() => {
      throw new Error("lock busy");
    });

    const code = runNew("reused slug", {
      stateDir,
      cwd: repoDir,
      managerHome,
      command: ["true"],
    });

    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    const warning = errors.find((e) => e.includes("could not withdraw"));
    expect(warning).toContain("lock busy");
    expect(warning).toContain(`flow grant pipeline:${SLUG} --autonomy off`);
  });

  it("resume of a live pipeline keeps its grant", () => {
    seedState(SLUG);
    grantsModule.upsertGrant(ownerGrant(`pipeline:${SLUG}`), managerHome);

    runNew(SLUG, { resume: true, stateDir, managerHome });

    expect(scopes()).toEqual([`pipeline:${SLUG}`]);
    expect(withdrawn()).toEqual([]);
  });
});

describe("runFeatureCli — lean session switches and the auto-compact window", () => {
  let home!: string;

  beforeEach(() => {
    // Neither seam set: the file name is derived from the switch list under a
    // temp HOME, so nothing touches the real ~/.flow.
    home = fs.mkdtempSync(path.join(os.tmpdir(), "flow-lean-home-"));
    vi.stubEnv("HOME", home);
    delete process.env.FLOW_LAUNCH_SETTINGS_PATH;
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const flowFile = (name: string) => path.join(home, ".flow", name);
  const readJson = (file: string) =>
    JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  const stateOf = (slug: string) =>
    JSON.parse(
      fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
    ) as Record<string, unknown>;
  const create = (
    args: string[],
    launch?: Record<string, unknown>,
    extra: FeatureOptions = {},
  ) => {
    freshWindowOk();
    return runFeatureCli(["create", ...args], {
      stateDir,
      cwd: repoDir,
      readConfig: () => (launch ? { launch } : {}),
      ...extra,
    });
  };
  const launchedCommand = (): string[] =>
    tmuxMock.createWindowVerified.mock.calls[0]![2] as string[];
  const SWITCH_KEYS = [
    "enableArtifact",
    "enableWorkflows",
    "disableClaudeAiConnectors",
    "syncClaudeAiSkills",
  ];
  const ALL_FOUR =
    "launch-settings-artifact-workflows-connectors-syncedSkills.json";

  it("switches all four features off by default, in the file named for the set", () => {
    expect(create(["do", "thing"])).toBe(0);
    expect(stateOf("do-thing").disabledFeatures).toEqual([...LEAN_FEATURES]);
    const file = flowFile(ALL_FOUR);
    expect(launchedCommand().slice(-2)).toEqual(["--settings", file]);
    const settings = readJson(file);
    expect(settings).toMatchObject({
      enableArtifact: false,
      enableWorkflows: false,
      disableClaudeAiConnectors: true,
      syncClaudeAiSkills: false,
    });
    expect(settings.hooks).toBeDefined();
    expect(settings.permissions).toBeDefined();
  });

  it("writes only the named switch for a one-name list, in the file named for it", () => {
    expect(create(["do", "thing"], { disabledFeatures: ["connectors"] })).toBe(
      0,
    );
    const file = flowFile("launch-settings-connectors.json");
    expect(launchedCommand().slice(-2)).toEqual(["--settings", file]);
    const settings = readJson(file);
    expect(settings.disableClaudeAiConnectors).toBe(true);
    for (const key of SWITCH_KEYS.filter(
      (k) => k !== "disableClaudeAiConnectors",
    )) {
      expect(settings).not.toHaveProperty(key);
    }
    expect(stateOf("do-thing").disabledFeatures).toEqual(["connectors"]);
  });

  it("uses the existing launch-settings.json, with no switch key, for an empty list", () => {
    expect(create(["do", "thing"], { disabledFeatures: [] })).toBe(0);
    const file = flowFile("launch-settings.json");
    expect(launchedCommand().slice(-2)).toEqual(["--settings", file]);
    const settings = readJson(file);
    for (const key of SWITCH_KEYS) expect(settings).not.toHaveProperty(key);
    expect(stateOf("do-thing").disabledFeatures).toEqual([]);
    expect(
      fs
        .readdirSync(path.join(home, ".flow"))
        .filter((f) => f.startsWith("launch-settings")),
    ).toEqual(["launch-settings.json"]);
  });

  it("leaves the first pipeline's file unchanged when a second launch uses a different list", () => {
    expect(create(["first", "one"], { disabledFeatures: ["artifact"] })).toBe(
      0,
    );
    const firstFile = flowFile("launch-settings-artifact.json");
    const before = fs.readFileSync(firstFile, "utf8");
    tmuxMock.createWindowVerified.mockClear();
    expect(create(["second", "two"], { disabledFeatures: ["workflows"] })).toBe(
      0,
    );
    expect(fs.readFileSync(firstFile, "utf8")).toBe(before);
    expect(fs.existsSync(flowFile("launch-settings-workflows.json"))).toBe(
      true,
    );
  });

  it("keeps connectors on and says so when the request links a Google Docs file", () => {
    expect(
      create(["read", "https://docs.google.com/document/d/abc", "now"]),
    ).toBe(0);
    const [stateFile] = fs
      .readdirSync(stateDir)
      .filter((f) => f.endsWith(".json"));
    expect(readJson(path.join(stateDir, stateFile!)).disabledFeatures).toEqual([
      "artifact",
      "workflows",
      "syncedSkills",
    ]);
    expect(errors.join("\n")).toContain(
      "flow feature create: kept connectors on for this pipeline — the request links a Google Docs or Drive file",
    );
    const settings = readJson(
      flowFile("launch-settings-artifact-workflows-syncedSkills.json"),
    );
    expect(settings).not.toHaveProperty("disableClaudeAiConnectors");
  });

  it("leaves a request with no Google link unaffected", () => {
    expect(create(["do", "thing"])).toBe(0);
    expect(errors.join("\n")).not.toContain("kept connectors on");
  });

  it("resume uses the saved list after the setting changed", () => {
    writeState(
      {
        slug: "saved-list",
        phase: "verifying",
        repo: repoDir,
        disabledFeatures: ["artifact"],
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    const code = runNew("saved-list", {
      resume: true,
      stateDir,
      readConfig: () => ({ launch: { disabledFeatures: ["workflows"] } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect((command as string[]).slice(-2)).toEqual([
      "--settings",
      flowFile("launch-settings-artifact.json"),
    ]);
    expect(stateOf("saved-list").disabledFeatures).toEqual(["artifact"]);
  });

  it("resume of a pipeline with no saved list takes the current setting and saves it", () => {
    seedState("old-pipeline");
    tmuxMock.windowExists.mockReturnValue(true);
    const code = runNew("old-pipeline", {
      resume: true,
      stateDir,
      readConfig: () => ({ launch: { disabledFeatures: ["workflows"] } }),
    });
    expect(code).toBe(0);
    expect(stateOf("old-pipeline").disabledFeatures).toEqual(["workflows"]);
    expect(fs.existsSync(flowFile("launch-settings-workflows.json"))).toBe(
      true,
    );
  });

  it("resume sanitizes a malformed saved list", () => {
    writeState(
      {
        slug: "bad-list",
        phase: "verifying",
        repo: repoDir,
        disabledFeatures: ["bogus", "connectors"],
        updatedAt: new Date().toISOString(),
      } as unknown as PipelineState,
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    expect(
      runNew("bad-list", { resume: true, stateDir, readConfig: () => ({}) }),
    ).toBe(0);
    expect(stateOf("bad-list").disabledFeatures).toEqual(["connectors"]);
    expect(fs.existsSync(flowFile("launch-settings-connectors.json"))).toBe(
      true,
    );
  });

  it("passes no --autocompact and saves no window when neither flag nor setting is given", () => {
    expect(create(["do", "thing"])).toBe(0);
    expect(launchedCommand()).not.toContain("--autocompact");
    expect(stateOf("do-thing")).not.toHaveProperty("autoCompactWindow");
  });

  it("--autocompact 600k goes after --effort and before --settings, and is saved", () => {
    expect(
      create(["--effort", "high", "--autocompact", "600k", "do", "thing"]),
    ).toBe(0);
    const command = launchedCommand();
    const i = command.indexOf("--autocompact");
    expect(command.slice(i - 2, i + 4)).toEqual([
      "--effort",
      "high",
      "--autocompact",
      "600k",
      "--settings",
      flowFile(ALL_FOUR),
    ]);
    expect(stateOf("do-thing").autoCompactWindow).toBe("600k");
    expect(fs.existsSync(path.join(stateDir, "600k.json"))).toBe(false);
  });

  it("takes the window from launch.autoCompactWindow, and the flag wins over it", () => {
    expect(create(["do", "thing"], { autoCompactWindow: "1M" })).toBe(0);
    expect(launchedCommand()).toContain("1M");
    expect(stateOf("do-thing").autoCompactWindow).toBe("1M");
    tmuxMock.createWindowVerified.mockClear();
    expect(
      create(["--autocompact", "600k", "other", "task"], {
        autoCompactWindow: "1M",
      }),
    ).toBe(0);
    const command = launchedCommand();
    expect(command[command.indexOf("--autocompact") + 1]).toBe("600k");
    expect(stateOf("other-task").autoCompactWindow).toBe("600k");
  });

  it("resume re-applies the saved window after the setting changed", () => {
    writeState(
      {
        slug: "saved-window",
        phase: "verifying",
        repo: repoDir,
        autoCompactWindow: "600k",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    expect(
      runNew("saved-window", {
        resume: true,
        stateDir,
        readConfig: () => ({ launch: { autoCompactWindow: "1M" } }),
      }),
    ).toBe(0);
    const command = tmuxMock.respawnWindowVerified.mock
      .calls[0]![2] as string[];
    expect(command[command.indexOf("--autocompact") + 1]).toBe("600k");
  });

  it("resume warns and relaunches with no window when the saved one is refused", () => {
    writeState(
      {
        slug: "refused-window",
        phase: "verifying",
        repo: repoDir,
        autoCompactWindow: "50k",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    expect(runNew("refused-window", { resume: true, stateDir })).toBe(0);
    const command = tmuxMock.respawnWindowVerified.mock
      .calls[0]![2] as string[];
    expect(command).not.toContain("--autocompact");
    expect(errors.join("\n")).toContain("'50k'");
  });

  it.each([["50k"], ["5000"], ["big"]])(
    "--autocompact %s exits 1 with the expected sizes and writes no state",
    (value) => {
      expect(create(["--autocompact", value, "do", "thing"])).toBe(1);
      expect(fs.readdirSync(stateDir)).toEqual([]);
      expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
      expect(errors.join("\n")).toContain(
        `flow feature create: invalid --autocompact value '${value}'.`,
      );
      expect(errors.join("\n")).toContain(
        "  expected: auto, or a size of at least 100k",
      );
    },
  );

  it("--autocompact with no value exits 1 and writes no state", () => {
    expect(create(["--autocompact"])).toBe(1);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(errors.join("\n")).toContain(
      "flow feature create: --autocompact requires a value.",
    );
  });

  describe("plain launcher (the default)", () => {
    const plainSpawn = () => {
      const calls: string[][] = [];
      const spawn = (argv: string[], o: { env: NodeJS.ProcessEnv }) => {
        calls.push(argv);
        const slug = o.env.FLOW_SLUG!;
        const raw = JSON.parse(
          fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
        );
        writeState(
          {
            ...raw,
            seedIngest: {
              at: new Date().toISOString(),
              outcome: "not-applicable",
              reason: "no-seed-recorded",
            },
          },
          stateDir,
        );
        return { pid: 777, exited: Promise.resolve(0) };
      };
      return { spawn, calls };
    };

    it("create carries the switch file and --autocompact", async () => {
      const { spawn, calls } = plainSpawn();
      const code = await runFeatureCliStubbedReserve(
        ["create", "--autocompact", "600k", "do", "thing"],
        {
          stateDir,
          cwd: repoDir,
          readConfig: () => ({ launch: { disabledFeatures: ["connectors"] } }),
          plainDeps: { spawn, isTTY: true, pidStartEpoch: () => 1 },
        },
      );
      expect(code).toBe(0);
      const argv = calls[0]!;
      expect(argv[argv.indexOf("--autocompact") + 1]).toBe("600k");
      expect(argv[argv.indexOf("--settings") + 1]).toBe(
        flowFile("launch-settings-connectors.json"),
      );
    });

    it.each([
      [true, false],
      [false, true],
    ])(
      "resume of a pipeline with an invalid saved window warns only when it relaunches (alive=%s)",
      async (alive, warns) => {
        writeState(
          {
            slug: "plain-warn",
            phase: "implementing",
            repo: repoDir,
            launcher: "plain",
            pid: 4242,
            procStartedAt: 1,
            autoCompactWindow: "50k",
            updatedAt: new Date().toISOString(),
          },
          stateDir,
        );
        const { spawn } = plainSpawn();
        await runFeatureCliStubbedReserve(["resume", "plain-warn"], {
          stateDir,
          readConfig: () => ({}),
          plainDeps: {
            spawn,
            isTTY: true,
            pidStartEpoch: () => 1,
            liveness: { isAlive: () => alive, pidStartEpoch: () => 1 },
          },
        });
        expect(errors.join("\n").includes("'50k'")).toBe(warns);
        if (warns)
          expect(stateOf("plain-warn").autoCompactWindow).toBeUndefined();
      },
    );

    it.each([
      [false, ["artifact", "workflows", "connectors", "syncedSkills"]],
      [true, undefined],
    ])(
      "resume back-fills the saved list only when the pipeline is not alive (alive=%s)",
      async (alive, expected) => {
        writeState(
          {
            slug: "plain-fill",
            phase: "implementing",
            repo: repoDir,
            launcher: "plain",
            pid: 4242,
            procStartedAt: 1,
            updatedAt: new Date().toISOString(),
          },
          stateDir,
        );
        const { spawn } = plainSpawn();
        await runFeatureCliStubbedReserve(["resume", "plain-fill"], {
          stateDir,
          readConfig: () => ({}),
          plainDeps: {
            spawn,
            isTTY: true,
            pidStartEpoch: () => 1,
            liveness: { isAlive: () => alive, pidStartEpoch: () => 1 },
          },
        });
        expect(stateOf("plain-fill").disabledFeatures).toEqual(expected);
      },
    );

    it.each([
      ["not a TTY", { isTTY: false }, false],
      [
        "spawn throws",
        {
          isTTY: true,
          spawn: () => {
            throw new Error("boom");
          },
        },
        false,
      ],
      ["spawns", { isTTY: true }, true],
    ])(
      "resume saves the back-filled list and clears an invalid window only once it spawns (%s)",
      async (_label, deps, saved) => {
        writeState(
          {
            slug: "plain-save",
            phase: "implementing",
            repo: repoDir,
            launcher: "plain",
            pid: 4242,
            procStartedAt: 1,
            autoCompactWindow: "50k",
            updatedAt: new Date().toISOString(),
          },
          stateDir,
        );
        const { spawn } = plainSpawn();
        await runFeatureCliStubbedReserve(["resume", "plain-save"], {
          stateDir,
          readConfig: () => ({}),
          plainDeps: {
            spawn,
            pidStartEpoch: () => 1,
            liveness: { isAlive: () => false, pidStartEpoch: () => 1 },
            ...deps,
          },
        });
        const after = stateOf("plain-save");
        expect(after.disabledFeatures).toEqual(
          saved
            ? ["artifact", "workflows", "connectors", "syncedSkills"]
            : undefined,
        );
        expect(after.autoCompactWindow).toBe(saved ? undefined : "50k");
        expect(errors.join("\n").includes("relaunching with no window")).toBe(
          deps.isTTY === true,
        );
      },
    );
  });
});
