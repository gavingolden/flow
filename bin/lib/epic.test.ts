/**
 * Tests for `flow epic`. F5 rewires `create` from a resolve-and-print stub to
 * a window-spawn (mirroring `flow feature create`): it opens a tmux window running the
 * `/flow-epic-create` supervisor and writes initial epic state. So the `create`
 * specs now mock `./tmux` (like new.test.ts) and assert state + seed prompt;
 * the help / deferred-subcommand / usage specs stay side-effect-free.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { RULINGS_END } from "./epic-launch";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock tmux primitives so the create/resume paths don't shell out. Mirrors
// new.test.ts's seam: the verified wrappers default to ok so happy paths pass.
const tmuxMock = vi.hoisted(() => ({
  windowExists: vi.fn<(name: string) => boolean>(() => false),
  isPaneAlive: vi.fn<(name: string) => boolean>(() => false),
  // The 4th arg is the seed (launch-line delivery); the 5th is the deps object
  // carrying the injected `consumed` state-file-poll predicate.
  createWindowVerified: vi.fn<
    (
      name: string,
      cwd: string,
      command: string[],
      seed?: string,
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
      seed?: string,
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
  // The pane-kind publisher: best-effort, called after every launch/reclaim
  // site returns non-failed. Tests assert both call presence/kind AND that an
  // `{ok: false}` setter never changes a command's exit code. A *throwing*
  // setter is deliberately not exercised here: `setPaneKind` catches
  // internally (see `tmux()` in ./tmux), so throwing is not a shape the real
  // implementation can produce and a test for it would pin mock behaviour
  // rather than production behaviour.
  setPaneKind: vi.fn<
    (slug: string, kind: string) => { ok: boolean; stderr: string }
  >(() => ({ ok: true, stderr: "" })),
  // Best-effort epic tree-view self-publish (OQ-1) — defaults to ok so the
  // happy paths pass without per-test setup.
  setWindowEpic: vi.fn<
    (slug: string, epicSlug: string) => { ok: boolean; stderr: string }
  >(() => ({ ok: true, stderr: "" })),
  // Best-effort badge republish on a fresh-window epic-design resume.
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
// tests that omit options.readConfig. Tests that DO pass readConfig still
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

// Mock ./launch-config for the IDENTICAL host-config-isolation reason as
// ./models-config above.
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

import {
  runEpicCli as runEpicCliReal,
  parseRunArgs,
  type EpicOptions,
} from "./epic";
import type { GitRunner } from "./epic-metadata-commit";
import { writeManager, type ManagerState } from "./epic-manage-state";

// Epic orchestration is tmux-only and the launcher backend now defaults to
// plain, so this file's create specs opt in via the per-run `--tmux` override
// (the dedicated launcher-guard specs below call runEpicCliReal directly).
//
// `pluginRootsScan: () => []` is pinned the same way `feature.test.ts` pins
// it: this file's exact-argv assertions predate --plugin-dir and must stay
// byte-identical regardless of what plugin roots happen to be materialized
// on the machine running the suite (the real default, `scanPluginRoots()`,
// reads the claude-home skills dir — resolved at call time, which
// sees vitest.setup.ts's sandbox HOME).
// Individual specs override it to exercise the roots-present cases.
//
// `reserveWorktree` is stubbed too: the real reservation mkdirs a sibling of
// the repo in the shared os.tmpdir(), outside every per-test temp dir, so the
// default returns the deterministic slot without creating anything.
// Reservation specs opt in with `realReserve`.
const stubReserve: NonNullable<EpicOptions["reserveWorktree"]> = (
  slug,
  repo,
) => ({ branchName: slug, worktreeDir: deriveWorktreePath(repo, slug) });
const runEpicCli = (args: string[], options: EpicOptions = {}) =>
  runEpicCliReal(
    args[0] === "create" ? [args[0], "--tmux", ...args.slice(1)] : args,
    {
      tmuxOnPath: () => true,
      pluginRootsScan: () => [],
      reserveWorktree: stubReserve,
      ...options,
    },
  );
import { deriveWorktreePath } from "./feature";
import { reserveWorktreeSlot } from "./worktree-slot";
import { flowClaudeHome } from "./paths";
import { tildePath } from "./trust-dialog";
import {
  readState,
  requestFilePath,
  writeState,
  type PipelineState,
} from "./state";
import {
  writeEpicRunState,
  readEpicRunState,
  type EpicRunState,
} from "./epic-run-state";
import type { GhRunner } from "./resume-probes";

let logs!: string[];
let errors!: string[];
let stateDir!: string;
let repoDir!: string;
let epicsDir!: string;
let semDir!: string;
let reservedToClean: string[] = [];

const realReserve: NonNullable<EpicOptions["reserveWorktree"]> = (
  slug,
  repo,
) => {
  const slot = reserveWorktreeSlot(slug, deriveWorktreePath(repo, slug), repo);
  reservedToClean.push(slot.worktreeDir);
  return slot;
};

beforeEach(() => {
  logs = [];
  errors = [];
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-epic-"));
  repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-epic-repo-"));
  epicsDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-epic-run-"));
  // Redirect the host-wide launch semaphore + the flow-scoped --settings file
  // off the real ~/.flow so the whole suite's launches stay hermetic (epic.ts
  // honors these env overrides).
  semDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-epic-sem-"));
  process.env.FLOW_LAUNCH_SEM_DIR = semDir;
  process.env.FLOW_LAUNCH_SETTINGS_PATH = path.join(
    semDir,
    "launch-settings.json",
  );
  delete process.env.FLOW_LAUNCH_CONCURRENCY;
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  });
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  });
  tmuxMock.windowExists.mockReset().mockReturnValue(false);
  tmuxMock.isPaneAlive.mockReset().mockReturnValue(false);
  tmuxMock.createWindowVerified
    .mockReset()
    .mockReturnValue({ status: "started", stderr: "" });
  tmuxMock.respawnWindowVerified
    .mockReset()
    .mockReturnValue({ status: "started", stderr: "" });
  tmuxMock.setPaneKind.mockReset().mockReturnValue({ ok: true, stderr: "" });
  tmuxMock.publishStateBadges
    .mockReset()
    .mockReturnValue({ ok: true, stderr: "" });
  tmuxMock.capturePaneBySlug.mockReset().mockReturnValue("");
});

// runCreate probes windowExists twice now: the up-front "already exists" guard
// (false = proceed) and the pre-persist Mode-2 re-check (true = window still
// present). Default both for a happy fresh launch. Resume tests are unaffected
// (runEpicResume calls windowExists once) and keep the beforeEach default.
function freshWindowOk(): void {
  tmuxMock.windowExists
    .mockReset()
    .mockReturnValueOnce(false)
    .mockReturnValue(true);
}

afterEach(() => {
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(repoDir, { recursive: true, force: true });
  fs.rmSync(epicsDir, { recursive: true, force: true });
  fs.rmSync(semDir, { recursive: true, force: true });
  for (const d of reservedToClean)
    fs.rmSync(d, { recursive: true, force: true });
  reservedToClean = [];
  delete process.env.FLOW_LAUNCH_SEM_DIR;
  delete process.env.FLOW_LAUNCH_SETTINGS_PATH;
  delete process.env.FLOW_LAUNCH_CONCURRENCY;
  vi.restoreAllMocks();
});

describe("runEpicCli — verb-level help", () => {
  for (const flag of ["--help", "-h"]) {
    it(`['${flag}'] returns 0, emits help, no minted-slug notice`, () => {
      const code = runEpicCli([flag], { stateDir });
      expect(code).toBe(0);
      expect(logs.length).toBeGreaterThan(0);
      // The verb help must not have spawned a window as a side effect.
      expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
      expect(fs.readdirSync(stateDir)).toEqual([]);
    });
  }
});

describe("runEpicCli create — help short-circuit (no side effect)", () => {
  it("['create','--help'] returns 0, emits the create-specific help, no side effect", () => {
    const code = runEpicCli(["create", "--help"], { stateDir });
    expect(code).toBe(0);
    expect(logs.length).toBeGreaterThan(0);
    const joined = logs.join("\n");
    // Must reach runCreate's create-specific help, NOT the verb-level help.
    // The create help names `flow epic create`; the verb help (printVerbHelp)
    // additionally lists the run/status/ls subcommands, so the absence of
    // `run <id>` discriminates create-help from verb-help.
    expect(joined).toContain("flow epic create");
    expect(joined).not.toContain("run <id>");
    // create --help must NOT spawn a window or write state.
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });
});

describe("runEpicCli create — window spawn (fresh)", () => {
  it("spawns a window + writes epic 'starting' state with the literal EPIC_DIR seed", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "add a watchlist feature"], {
      stateDir,
      cwd: repoDir,
      // Pin: this asserts an exact-length argv with no --model. Without an
      // explicit empty override, this leaks the developer machine's real
      // ~/.flow/config.json models.default into the launch command.
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    // First line is the machine-read contract token.
    expect(logs[0]).toBe("flow:add-watchlist-feature");

    // State written at phase 'starting' (the supervisor advances it).
    const raw = JSON.parse(
      fs.readFileSync(
        path.join(stateDir, "add-watchlist-feature.json"),
        "utf8",
      ),
    );
    expect(raw.phase).toBe("starting");
    expect(raw.slug).toBe("add-watchlist-feature");

    // The seed (appended on the launch line by the launcher, the 4th arg — NOT a positional argv)
    // embeds the resolved literal EPIC_DIR (R1) so the spawned window never
    // re-derives the path nor imports bin/lib.
    const [, cwd, command, seed] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(cwd).toBe(fs.realpathSync(repoDir));
    // The seed is a single control-char-free line: the prompt no longer
    // rides it at all — it is written to a request file BEFORE the launcher
    // dispatch, and only REQUEST_FILE's resolved path travels here.
    expect(seed).toContain("Use the /flow-epic-create skill.");
    expect(seed).not.toContain("\n");
    expect(seed).toContain(
      `REQUEST_FILE: ${requestFilePath("add-watchlist-feature", stateDir)}`,
    );
    expect(seed).toContain(".flow/epics/add-watchlist-feature");
    // The seed also embeds the resolved product-planning SKILL_DIR (R1) so the
    // supervisor can pass a concrete path to its Task-spawned designer. Assert
    // the path-suffix, not an absolute host path — resolveFlowSource() resolves
    // to the live checkout under vitest.
    expect(seed).toContain("SKILL_DIR:");
    expect(seed).toContain("skills/pipeline/flow-product-planning");
    // The request file itself was written before the launcher dispatch and
    // carries the verbatim prompt.
    expect(
      fs.readFileSync(
        requestFilePath("add-watchlist-feature", stateDir),
        "utf8",
      ),
    ).toBe("add a watchlist feature");
    // The argv carries a leading `env FLOW_PIPELINE=1 FLOW_SLUG=<slug>`
    // prefix, then --add-dir <worktree> + --add-dir <claude-home> + trailing
    // --name <slug> + --settings, no seed in the built argv (length 12).
    expect(command).toHaveLength(12);
    expect(command[0]).toBe("env");
    expect(command[1]).toBe("FLOW_PIPELINE=1");
    expect(command[2]).toBe("FLOW_SLUG=add-watchlist-feature");
    expect(command[3]).toBe("claude");
    expect(command[4]).toBe("--add-dir");
    expect(command[6]).toBe("--add-dir");
    expect(command[7]).toBe(flowClaudeHome());
    expect(command[8]).toBe("--name");
    expect(command[10]).toBe("--settings");
    expect(
      command.some((a) => a.includes("Use the /flow-epic-create skill")),
    ).toBe(false);
    // Best-effort self-publish (OQ-1): an epic-design window's own slug IS
    // the epic slug, so it groups with its feature windows in tree-view
    // formats binding #{@flow-epic}.
    expect(tmuxMock.setWindowEpic).toHaveBeenCalledWith(
      "add-watchlist-feature",
      "add-watchlist-feature",
    );
  });

  it("records the seed it intends to deliver in state on a fresh launch attempt", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "add a watchlist feature"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(
        path.join(stateDir, "add-watchlist-feature.json"),
        "utf8",
      ),
    );
    const [, , , deliveredSeed] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(typeof raw.seed).toBe("string");
    expect(raw.seed).toBe(deliveredSeed);
  });

  it("does NOT merge or launch any feature window (no respawn on a fresh create)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
  });

  it("refuses (exit 2, no state) when a window already exists for the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.windowExists.mockReturnValue(true);
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(errors.join("\n")).toMatch(/already exists/);
  });

  it("surfaces the tmux failure and writes no state when the verified create returns non-ok", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "pane not alive after launch",
    });
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(errors.join("\n")).toMatch(/claude exited immediately after launch/);
  });

  it("a seed-mismatch launch fails fast (ONE attempt), exits 2 (not 1), prints no 'created' line, and names the surviving request file", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr:
        "seed delivery corrupted — the launch prompt did not arrive intact",
    });
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(2);
    expect(logs.join("\n")).not.toMatch(/created/);
    expect(errors.join("\n")).toMatch(/seed delivery corrupted/);
    // Deterministic corruption fails fast — no point burning the retry budget
    // resending the exact same bytes through the same broken delivery path.
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    // The recovery hint now names the surviving request file (written before
    // the launcher dispatch) — reapableStartingOrphans (reap-orphans.ts)
    // skips a `corrupt` seedIngest record, so it is NOT reaped within ~60s.
    expect(errors.join("\n")).toMatch(
      new RegExp(
        requestFilePath("design-thing", stateDir).replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&",
        ),
      ),
    );
    // Unlike the generic dead-window failure above (which writes no state),
    // the seed-corruption failure deliberately keeps the state file (and its
    // sibling request file) around for recovery.
    expect(fs.existsSync(path.join(stateDir, "design-thing.json"))).toBe(true);
    expect(fs.existsSync(requestFilePath("design-thing", stateDir))).toBe(true);
  });

  it("writes epic state(phase=starting) BEFORE the verified launch (supervisor needs a file to advance)", () => {
    // Mirrors new.test.ts: the inverted persist gate writes state up front so the
    // /flow-epic-create supervisor has a file to advance past `starting`.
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
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(phaseAtLaunch).toBe("starting");
  });

  it("fresh consume-timeout deletes the up-front epic state (no orphan under the inverted gate)", () => {
    // createWindowVerified ok:false (consume timed out) must delete the state
    // file runCreate wrote up front, so no orphaned `phase: starting` survives.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "the seed prompt was never consumed (supervisor did not start)",
    });
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("wires a fresh consumed predicate that flips true once the phase advances past starting", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let consumedFn: (() => boolean) | undefined;
    let launchedSlug: string | undefined;
    tmuxMock.createWindowVerified.mockImplementation(
      (name, _cwd, _command, _seed, deps) => {
        launchedSlug = name;
        consumedFn = deps?.consumed;
        return { status: "started", stderr: "" };
      },
    );
    const code = runEpicCli(["create", "add a watchlist feature"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(consumedFn).toBeDefined();
    expect(launchedSlug).toBeDefined();
    expect(consumedFn!()).toBe(false);
    writeState(
      {
        slug: launchedSlug!,
        phase: "epic-designing",
        repo: fs.realpathSync(repoDir),
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(true);
  });

  it("MODE 2 (window vanished after verify): a missing window at the pre-persist re-check writes no state and exits non-zero", () => {
    // Mirrors new.test.ts's Mode-2 case: the launcher reports ok (a live, seeded
    // window), but the window vanishes before the state write (racing kill / tmux
    // bounce). The pre-persist windowExists re-check catches it: guard #1 false →
    // proceed; re-check #2 false → vanished. No state, exit 2, the vanished error.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "started",
      stderr: "",
    });
    tmuxMock.windowExists
      .mockReset()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false);
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(errors.join("\n")).toMatch(/vanished after launch/);
  });

  it("backoff schedule: failed attempts sleep 1s then 2s via the injected sleep spy", () => {
    // The flat short retry is replaced by an increasing 1s → 2s → 4s backoff.
    // With 3 failing attempts there are 2 inter-attempt gaps → [1000, 2000]. The
    // retrySleep seam is injected so the schedule is assertable without sleeping.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "transient",
    });
    const sleeps: number[] = [];
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      retrySleep: (ms) => sleeps.push(ms),
    });
    expect(code).not.toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it("launches claude with --add-dir <derived-worktree> and trailing --settings (env FLOW_PIPELINE/FLOW_SLUG prefix, hook written)", () => {
    // LOAD-BEARING: omit `command` so buildLaunchCommand runs the real argv.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      // Pin: this asserts an exact argv with no --model. See the readConfig
      // comment in the "spawns a window" test above.
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=design-thing",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "design-thing",
      "--settings",
      settingsPath,
    ]);
    // The epic launch env now carries the supervisor markers (Task 9):
    // FLOW_PIPELINE=1 lets /flow-research's Tier-2 claude -p leaf guard fire
    // inside an epic supervisor exactly as it does in a feature supervisor
    // (skills/universal/flow-research/SKILL.md:306); FLOW_SLUG makes every
    // hook/helper resolve the ambient slug as the sole ambient carrier.
    expect(command).toContain("FLOW_PIPELINE=1");
    expect(command).toContain("env");
    // The flow-scoped settings file was written, registering the seed-ingested hook.
    expect(fs.existsSync(settingsPath)).toBe(true);
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toContain(
      "flow-seed-ingested-hook",
    );
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain(
      "flow-doc-read-guard",
    );
    expect(settings.hooks.SessionStart[0].hooks[0].command).toContain(
      "flow-request-echo-hook",
    );
    expect(settings.hooks.SessionStart[1].hooks[0].command).toContain(
      "flow-request-echo-hook",
    );
  });

  it("with materialized plugin roots, carries one --plugin-dir pair per root and the env prefix carries PATH= when a root's bin/ exists", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-epic-plugin-root-"),
    );
    fs.mkdirSync(path.join(root, "bin"), { recursive: true });
    try {
      const code = runEpicCli(["create", "design the thing"], {
        stateDir,
        cwd: repoDir,
        launchSettingsPath: settingsPath,
        readConfig: () => ({}),
        pluginRootsScan: () => [root],
      });
      expect(code).toBe(0);
      const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
      const worktree = deriveWorktreePath(
        fs.realpathSync(repoDir),
        "design-thing",
      );
      expect(command).toEqual([
        "env",
        "FLOW_PIPELINE=1",
        "FLOW_SLUG=design-thing",
        `PATH=${process.env.PATH ?? ""}:${path.join(root, "bin")}`,
        "claude",
        "--add-dir",
        worktree,
        "--add-dir",
        flowClaudeHome(),
        "--name",
        "design-thing",
        "--plugin-dir",
        root,
        "--settings",
        settingsPath,
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("agrees with feature.ts's claudeArgv on the --plugin-dir position: after both --add-dir entries, before --model", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const settingsPath = path.join(stateDir, "launch-settings.json");
    // --model is a CLI flag for the create verb (parsed from `rest`, not
    // `options.model`) — thread it through the args array, not options.
    const code = runEpicCli(["create", "--model", "opus", "design the thing"], {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      readConfig: () => ({}),
      pluginRootsScan: () => ["/roots/flow-module-core"],
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    // --name <slug> sits between the --add-dir entries and --plugin-dir.
    expect(command[command.lastIndexOf(flowClaudeHome()) + 1]).toBe("--name");
    const addDirEndIdx = command.lastIndexOf(flowClaudeHome()) + 3;
    const modelIdx = command.indexOf("--model");
    expect(command.slice(addDirEndIdx, modelIdx)).toEqual([
      "--plugin-dir",
      "/roots/flow-module-core",
    ]);
  });

  it("degrades to a dim warning and still launches when the settings write throws", () => {
    // Force ensureLaunchSettings to throw: point launchSettingsPath under a
    // regular file so mkdirSync(dirname) hits ENOTDIR. buildLaunchCommand's
    // best-effort try/catch must swallow it, warn on stderr, and still return
    // the argv carrying --settings (the lazy reaper backstops orphan cleanup).
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const blocker = path.join(stateDir, "not-a-dir");
    fs.writeFileSync(blocker, "");
    const settingsPath = path.join(blocker, "launch-settings.json");
    const stderrSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      launchSettingsPath: settingsPath,
      // Pin: this asserts an exact argv with no --model. See the readConfig
      // comment in the "spawns a window" test above.
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=design-thing",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "design-thing",
      "--settings",
      settingsPath,
    ]);
    // The degradation warning was emitted, and no settings file was written.
    const warned = stderrSpy.mock.calls.map((c) => String(c[0])).join("");
    expect(warned).toContain("could not write launch settings");
    expect(fs.existsSync(settingsPath)).toBe(false);
  });

  it("record-aware fresh consumed(): true on a verified record, falls back to phase past starting for every other outcome", () => {
    // A `verified` seedIngest record latches consumed() even before the
    // supervisor advances the phase; every other outcome falls back to the
    // phase moving off `starting`.
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let consumedFn: (() => boolean) | undefined;
    tmuxMock.createWindowVerified.mockImplementation(
      (_name, _cwd, _command, _seed, deps) => {
        consumedFn = deps?.consumed;
        return { status: "started", stderr: "" };
      },
    );
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(consumedFn).toBeDefined();
    // Up-front state is `starting`, no record → not consumed.
    expect(consumedFn!()).toBe(false);
    const base = {
      slug: "design-thing",
      phase: "starting",
      repo: fs.realpathSync(repoDir),
      updatedAt: new Date().toISOString(),
    } as const;
    // An `unverified` record must NOT latch consumed.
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

  it("publishes @flow-kind=epic-design on the launched window after the launch confirms", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(readState("design-thing", stateDir)?.kind).toBe("epic-design");
    expect(tmuxMock.setPaneKind).toHaveBeenCalledWith(
      "design-thing",
      "epic-design",
    );
    // Published strictly AFTER the launch: the launch mock must already have
    // recorded its call by the time setPaneKind fires.
    expect(tmuxMock.createWindowVerified).toHaveBeenCalled();
  });

  it("a failing setPaneKind never changes the create command's exit code (best-effort; return value ignored)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.setPaneKind.mockReturnValue({
      ok: false,
      stderr: "no such window",
    });
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(tmuxMock.setPaneKind).toHaveBeenCalledWith(
      "design-thing",
      "epic-design",
    );
  });
});

describe("runEpicCli — still starting (launched-not-confirmed)", () => {
  const notConfirmed = {
    status: "launched-not-confirmed" as const,
    stderr: "",
  };
  const expectStillStarting = (success: string) => {
    expect(logs.join("\n")).not.toContain(success);
    const err = errors.join("\n");
    expect(err).toContain("still starting");
    expect(err).toContain("Yes, I trust this folder");
    expect(err).toContain("Yes, add it");
    expect(err).toContain("press Enter");
  };

  it("create: still starting on the add-directory question for claude-home prints the press-down steps, exit 0", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified.mockReturnValue(notConfirmed);
    tmuxMock.capturePaneBySlug.mockReturnValue(
      `Adding a new directory:\n${flowClaudeHome()}\n\n❯ No, exit\n  Yes, add it`,
    );
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:design-thing");
    const err = errors.join("\n");
    expect(err).toContain("Yes, add it");
    expect(err).toContain("No, exit");
    expect(err).toContain(`cd ${tildePath(flowClaudeHome())} && claude`);
  });

  it("create: exit 0, token printed, no 'created', hint on stderr", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified.mockReturnValue(notConfirmed);
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:design-thing");
    expectStillStarting("created");
  });
});

describe("runEpicCli create — launch concurrency semaphore", () => {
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
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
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
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(2);
    expect(fs.readdirSync(semDir).filter((f) => f.startsWith("slot-"))).toEqual(
      [],
    );
  });

  it("honors FLOW_LAUNCH_CONCURRENCY and fails open when the cap is saturated", () => {
    // cap=1 + slot-0 pre-held by THIS (live) pid → no free slot. The acquire
    // times out fast and the launch proceeds holding NO slot (fail-open). That
    // the launch ran with only the pre-held slot present (count 1, not 2) proves
    // BOTH the override (cap=1) AND the fail-open path.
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
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      launchSemTimeoutMs: 30,
    });
    expect(code).toBe(0); // fail-open: launch ran despite the saturated cap
    expect(slotsDuringLaunch).toBe(1); // only the pre-held slot — held none
    fs.rmSync(path.join(semDir, "slot-0"), { force: true });
  });
});

describe("runEpicCli create — --effort / --model flags", () => {
  it("starts the epic-design window on a launch-settings file with no feature switch", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      // Even a config that lists feature switches must not reach an epic window.
      readConfig: () => ({ launch: { disabledFeatures: ["artifact"] } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    const settingsFile = path.join(semDir, "launch-settings.json");
    expect((command as string[]).slice(-2)).toEqual([
      "--settings",
      settingsFile,
    ]);
    const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    for (const key of [
      "enableArtifact",
      "enableWorkflows",
      "disableClaudeAiConnectors",
      "syncClaudeAiSkills",
    ]) {
      expect(settings).not.toHaveProperty(key);
    }
  });

  it("--effort high threads --effort before the prompt and persists effort", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(
      ["create", "--effort", "high", "design the thing"],
      {
        stateDir,
        cwd: repoDir,
        // Pin: this asserts an exact argv with no --model. See the
        // readConfig comment in the "spawns a window" test above.
        readConfig: () => ({}),
      },
    );
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    // no seed in the built argv (appended on the launch line by the launcher); --effort sits after --add-dir,
    // then the trailing --settings (real argv uses process.env.FLOW_LAUNCH_SETTINGS_PATH).
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=design-thing",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "design-thing",
      "--effort",
      "high",
      "--settings",
      path.join(semDir, "launch-settings.json"),
    ]);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "design-thing.json"), "utf8"),
    );
    expect(raw.effort).toBe("high");
  });

  it.each(["opus", "fable"] as const)(
    "--model %s threads --model before the prompt and persists model",
    (alias) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      const code = runEpicCli(
        ["create", "--model", alias, "design the thing"],
        {
          stateDir,
          cwd: repoDir,
        },
      );
      expect(code).toBe(0);
      const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
      // no seed in the built argv (appended on the launch line by the launcher); --model sits after --add-dir,
      // then the trailing --settings.
      expect(command).toEqual([
        "env",
        "FLOW_PIPELINE=1",
        "FLOW_SLUG=design-thing",
        "claude",
        "--add-dir",
        deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
        "--add-dir",
        flowClaudeHome(),
        "--name",
        "design-thing",
        "--model",
        alias,
        "--settings",
        path.join(semDir, "launch-settings.json"),
      ]);
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, "design-thing.json"), "utf8"),
      );
      expect(raw.model).toBe(alias);
    },
  );

  it("--model opus --effort high orders --model before --effort before the prompt", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(
      ["create", "--model", "opus", "--effort", "high", "design the thing"],
      { stateDir, cwd: repoDir },
    );
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    // Deterministic order: --model before --effort, both after --add-dir, then
    // the trailing --settings; no seed in the built argv (appended on the launch line by the launcher).
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=design-thing",
      "claude",
      "--add-dir",
      deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "design-thing",
      "--model",
      "opus",
      "--effort",
      "high",
      "--settings",
      path.join(semDir, "launch-settings.json"),
    ]);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "design-thing.json"), "utf8"),
    );
    expect(raw.model).toBe("opus");
    expect(raw.effort).toBe("high");
  });

  it("without --effort/--model omits both from the argv and the state keys", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      // Pin: this asserts no --model in the argv. See the readConfig
      // comment in the "spawns a window" test above.
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command).not.toContain("--effort");
    expect(command).not.toContain("--model");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "design-thing.json"), "utf8"),
    );
    expect(raw).not.toHaveProperty("effort");
    expect(raw).not.toHaveProperty("model");
  });

  it("--effort with an invalid value returns exit 2 and writes no state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runEpicCli(
      ["create", "--effort", "bogus", "design the thing"],
      {
        stateDir,
        cwd: repoDir,
      },
    );
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/low, medium, high, xhigh, max/);
  });

  it("--model with an invalid value returns exit 2 and writes no state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runEpicCli(["create", "--model", "gpt4", "design the thing"], {
      stateDir,
      cwd: repoDir,
    });
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/opus, haiku, sonnet, fable/);
  });

  it("--model with a missing value returns exit 2 and writes no state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runEpicCli(["create", "--model"], { stateDir, cwd: repoDir });
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("--effort followed by another flag returns exit 2 and writes no state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runEpicCli(
      ["create", "--effort", "--model", "design the thing"],
      {
        stateDir,
        cwd: repoDir,
      },
    );
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("--model followed by another flag returns exit 2 and writes no state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runEpicCli(
      ["create", "--model", "--effort", "design the thing"],
      {
        stateDir,
        cwd: repoDir,
      },
    );
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("strips the flag + value tokens from the prompt/slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(
      ["create", "--model", "opus", "--effort", "high", "design the thing"],
      { stateDir, cwd: repoDir },
    );
    expect(code).toBe(0);
    // Slug excludes the flag/value tokens: prompt was "design the thing".
    expect(fs.existsSync(path.join(stateDir, "design-thing.json"))).toBe(true);
    // The seed is appended on the launch line by the launcher (the 4th arg), NOT a positional argv.
    // The prompt no longer rides the seed — only the REQUEST_FILE pointer.
    const [, , , seed] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(seed).toContain(
      `REQUEST_FILE: ${requestFilePath("design-thing", stateDir)}`,
    );
    expect(seed).not.toContain("design the thing");
    expect(seed).not.toContain("--model");
    expect(seed).not.toContain("--effort");
    // The stripped prompt DOES land verbatim in the request file.
    expect(
      fs.readFileSync(requestFilePath("design-thing", stateDir), "utf8"),
    ).toBe("design the thing");
  });

  // --- --model-planning (shared modelPlanning field, Task 4) --------------

  it.each(["opus", "fable"] as const)(
    "--model-planning %s persists modelPlanning and does NOT reach the launch argv",
    (alias) => {
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      const code = runEpicCli(
        ["create", "--model-planning", alias, "design the thing"],
        {
          stateDir,
          cwd: repoDir,
          // Pin: this asserts no --model in the argv. See the readConfig
          // comment in the "spawns a window" test above.
          readConfig: () => ({}),
        },
      );
      expect(code).toBe(0);
      const raw = JSON.parse(
        fs.readFileSync(path.join(stateDir, "design-thing.json"), "utf8"),
      );
      expect(raw.modelPlanning).toBe(alias);
      const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
      // Per-phase override is NOT threaded into the session launch argv.
      expect(command).not.toContain("--model-planning");
      expect(command).not.toContain("--model");
    },
  );

  it("--model-planning with an invalid value returns exit 2 and writes no state", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runEpicCli(
      ["create", "--model-planning", "gpt4", "design the thing"],
      { stateDir, cwd: repoDir },
    );
    expect(code).toBe(2);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/opus, haiku, sonnet, fable/);
  });

  it("--model-planning strips the flag + value from the slug", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(
      ["create", "--model-planning", "fable", "design the thing"],
      { stateDir, cwd: repoDir },
    );
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(stateDir, "design-thing.json"))).toBe(true);
  });

  // --- config models.default at epic-create launch (Task 3) ---------------

  it("threads config models.default into the epic launch argv when no --model, and persists it", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ models: { default: "sonnet" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--model") + 1]).toBe("sonnet");
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "design-thing.json"), "utf8"),
    );
    expect(raw.model).toBe("sonnet");
  });

  it("--model wins over config models.default at epic create", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "--model", "opus", "design the thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ models: { default: "sonnet" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--model") + 1]).toBe("opus");
  });

  it("warns and falls back when config models.default is present-but-invalid at epic create", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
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
  });

  it("warns when config efforts.fixApplier is present-but-invalid at epic create", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ efforts: { fixApplier: "hgh" } }),
    });
    expect(code).toBe(0);
    expect(errors.join("\n")).toMatch(
      /efforts\.fixApplier.*not a valid effort level/,
    );
  });

  // --- config launch.effort at epic-create launch --------------------------

  it("threads config launch.effort into the created session argv when no --effort", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--effort") + 1]).toBe("high");
  });

  it("an explicit --effort low beats launch.effort: 'high'", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "--effort", "low", "design the thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--effort") + 1]).toBe("low");
  });

  it("persists the config-resolved effort onto epic state (resume parity with models.default)", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "design-thing.json"), "utf8"),
    );
    expect(raw.effort).toBe("high");
  });

  it("--resume re-applies the saved effort + model into the respawn argv", () => {
    writeState(
      {
        slug: "saved-flags-epic",
        phase: "epic-designing",
        repo: repoDir,
        effort: "max",
        model: "opus",
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runEpicCli(["create", "--resume", "saved-flags-epic"], {
      stateDir,
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    // no seed in the built argv (appended on the launch line by the launcher); saved --model/--effort
    // re-applied after --add-dir in deterministic order, then trailing --settings.
    expect(command).toEqual([
      "env",
      "FLOW_PIPELINE=1",
      "FLOW_SLUG=saved-flags-epic",
      "claude",
      "--add-dir",
      deriveWorktreePath(repoDir, "saved-flags-epic"),
      "--add-dir",
      flowClaudeHome(),
      "--name",
      "saved-flags-epic",
      "--model",
      "opus",
      "--effort",
      "max",
      "--settings",
      path.join(semDir, "launch-settings.json"),
    ]);
  });
});

describe("runEpicCli create --resume", () => {
  function seedEpicState(slug: string, repo = repoDir): void {
    writeState(
      {
        slug,
        phase: "epic-designing",
        repo,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
  }

  it("respawns the existing window with the resume seed + literal EPIC_DIR when present + dead pane", () => {
    seedEpicState("crashed-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const code = runEpicCli(["create", "--resume", "crashed-epic"], {
      stateDir,
    });
    expect(code).toBe(0);
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    // The resume seed is the 4th arg (launch-line delivery), not the argv tail.
    const [, cwd, command, seed] =
      tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(cwd).toBe(repoDir);
    expect(seed).toContain(
      "Use the /flow-epic-create skill in --resume mode for: crashed-epic",
    );
    expect(seed).toContain(".flow/epics/crashed-epic");
    // The resume seed carries the same resolved SKILL_DIR as the create seed.
    expect(seed).toContain("SKILL_DIR:");
    expect(seed).toContain("skills/pipeline/flow-product-planning");
    // The argv carries a leading env FLOW_PIPELINE=1 FLOW_SLUG=<slug> prefix,
    // then no seed in the built argv (claude + --add-dir <worktree> + --add-dir
    // <claude-home> + --name <slug> + trailing --settings, length 12).
    expect(command).toHaveLength(12);
    expect(command[0]).toBe("env");
    expect(command[1]).toBe("FLOW_PIPELINE=1");
    expect(command[2]).toBe("FLOW_SLUG=crashed-epic");
    expect(command[6]).toBe("--add-dir");
    expect(command[7]).toBe(flowClaudeHome());
    expect(command[8]).toBe("--name");
    expect(command[10]).toBe("--settings");
    expect(
      command.some((a) => a.includes("Use the /flow-epic-create skill")),
    ).toBe(false);
    expect(logs[0]).toBe("flow:crashed-epic");
    // Best-effort self-publish (OQ-1), mirrors runCreate: respawnWindowVerified
    // reuses the pane and never re-seeds window options, so the resumed
    // epic-design window needs this republish too.
    expect(tmuxMock.setWindowEpic).toHaveBeenCalledWith(
      "crashed-epic",
      "crashed-epic",
    );
  });

  it("publishes @flow-kind=epic-design AFTER the respawn — this is the site that overwrites a stale epic-run left by respawn-window -k", () => {
    seedEpicState("crashed-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    const order: string[] = [];
    tmuxMock.respawnWindowVerified.mockImplementation(() => {
      order.push("respawn");
      return { status: "started", stderr: "" };
    });
    tmuxMock.setPaneKind.mockImplementation(() => {
      order.push("setPaneKind");
      return { ok: true, stderr: "" };
    });
    const code = runEpicCli(["create", "--resume", "crashed-epic"], {
      stateDir,
    });
    expect(code).toBe(0);
    expect(readState("crashed-epic", stateDir)?.kind).toBe("epic-design");
    expect(tmuxMock.setPaneKind).toHaveBeenCalledWith(
      "crashed-epic",
      "epic-design",
    );
    expect(order).toEqual(["respawn", "setPaneKind"]);
  });

  it("a failing setPaneKind never changes the --resume command's exit code (best-effort; return value ignored)", () => {
    seedEpicState("crashed-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.setPaneKind.mockReturnValue({
      ok: false,
      stderr: "no such window",
    });
    const code = runEpicCli(["create", "--resume", "crashed-epic"], {
      stateDir,
    });
    expect(code).toBe(0);
  });

  it("republishes badges from the recorded state on resume, for both a fresh window and a respawn", () => {
    seedEpicState("badge-epic");
    tmuxMock.windowExists.mockReturnValue(false);
    expect(runEpicCli(["create", "--resume", "badge-epic"], { stateDir })).toBe(
      0,
    );
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges.mock.calls[0]?.[0]).toMatchObject({
      slug: "badge-epic",
    });

    tmuxMock.publishStateBadges.mockClear();
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    expect(runEpicCli(["create", "--resume", "badge-epic"], { stateDir })).toBe(
      0,
    );
    expect(tmuxMock.respawnWindowVerified).toHaveBeenCalled();
    expect(tmuxMock.publishStateBadges).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges.mock.calls[0]?.[0]).toMatchObject({
      slug: "badge-epic",
    });
  });

  it("recreates the window when tmux has lost it (no window, dead pane)", () => {
    seedEpicState("tmux-bounced-epic");
    tmuxMock.windowExists.mockReturnValue(false);
    const code = runEpicCli(["create", "--resume", "tmux-bounced-epic"], {
      stateDir,
    });
    expect(code).toBe(0);
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
  });

  it("refuses (exit 2) when no state file exists for the slug", () => {
    const code = runEpicCli(["create", "--resume", "ghost-epic"], { stateDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/no epic state for 'ghost-epic'/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("refuses (exit 2) when the pane is still alive (live supervisor)", () => {
    seedEpicState("alive-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(true);
    const code = runEpicCli(["create", "--resume", "alive-epic"], { stateDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/is still running/);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("does not touch phase/repo/updatedAt on entry, but DOES record this resume attempt's own seed (Task 4b)", () => {
    // Was a byte-identical before/after pin; Task 4b's cross-path hazard fix
    // now records this resume's own seed BEFORE the baseline read (so
    // flow-seed-ingested-hook compares like against like instead of a stale
    // create-time seed), so the file is no longer byte-identical — only
    // unchanged in every field the supervisor owns.
    seedEpicState("preserve-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    const before = JSON.parse(
      fs.readFileSync(path.join(stateDir, "preserve-epic.json"), "utf8"),
    );
    runEpicCli(["create", "--resume", "preserve-epic"], { stateDir });
    const after = JSON.parse(
      fs.readFileSync(path.join(stateDir, "preserve-epic.json"), "utf8"),
    );
    const deliveredSeed =
      tmuxMock.respawnWindowVerified.mock.calls[0]?.[3] ??
      tmuxMock.createWindowVerified.mock.calls[0]?.[3];
    expect(typeof deliveredSeed).toBe("string");
    // kind: "epic-design" is a genuinely NEW field this resume stamps
    // (Task 2) — the pre-clear write now also carries it unconditionally.
    expect(after).toEqual({
      ...before,
      reservedWorktree: deriveWorktreePath(repoDir, "preserve-epic"),
      seed: deliveredSeed,
      kind: "epic-design",
    });
  });

  it("rejects a slug that is not already a valid slug", () => {
    const code = runEpicCli(["create", "--resume", "Not A Slug"], { stateDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/not a valid epic slug/);
  });

  it("wires a resume consumed predicate that gates on updatedAt advancing from epic-designing", () => {
    // On resume the phase is already `epic-designing`, so consumption keys on
    // `updatedAt` moving off the pre-respawn baseline, mirroring feature.ts runResume.
    const baseline = new Date(Date.now() - 10_000).toISOString();
    writeState(
      {
        slug: "resumed-epic",
        phase: "epic-designing",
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
    const code = runEpicCli(["create", "--resume", "resumed-epic"], {
      stateDir,
    });
    expect(code).toBe(0);
    expect(consumedFn).toBeDefined();
    expect(consumedFn!()).toBe(false);
    writeState(
      {
        slug: "resumed-epic",
        phase: "epic-designing",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(true);
  });

  it("resume clears a pre-existing seedIngest record before the baseline read, so consumed() requires a fresh verified record", () => {
    // Mirrors feature.test.ts's twin. Regression (pre-Task-2): the
    // seed-ingested hook records the ingestion on the ORIGINAL fresh
    // launch, and a resume that never cleared it would let a bare
    // presence check short-circuit consumed() true on the
    // first probe off the stale record — skipping the resume-seed send-keys
    // and latching a false-success resume that never delivered the seed.
    // The preClear block above now clears `seedIngest` (a new epoch)
    // BEFORE the baseline is captured, so the pre-existing value must not
    // survive into the resume attempt at all — asserted directly below, not
    // just inferred from consumed()'s later behaviour (which would otherwise
    // pass for the coincidental reason that markerBaseline is now always
    // undefined post-clear, silently no longer covering this regression).
    const baseline = new Date(Date.now() - 10_000).toISOString();
    const staleMarker = new Date(Date.now() - 9_000).toISOString();
    writeState(
      {
        slug: "stale-marker-epic",
        phase: "epic-designing",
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
    const code = runEpicCli(["create", "--resume", "stale-marker-epic"], {
      stateDir,
    });
    expect(code).toBe(0);
    expect(consumedFn).toBeDefined();
    // The pre-existing record must not survive into the resume's baseline.
    expect(
      readState("stale-marker-epic", stateDir)?.seedIngest,
    ).toBeUndefined();
    // Cleared record + unchanged updatedAt → NOT consumed.
    expect(consumedFn!()).toBe(false);
    // A FRESH `unverified` record must NOT satisfy the baseline.
    writeState(
      {
        ...readState("stale-marker-epic", stateDir)!,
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
        ...readState("stale-marker-epic", stateDir)!,
        seedIngest: { at: new Date().toISOString(), outcome: "verified" },
      },
      stateDir,
    );
    expect(consumedFn!()).toBe(true);
  });

  it("resume launcher timeout leaves phase/repo/updatedAt unchanged and never deletes state, but records this attempt's own seed (Task 4b symmetry)", () => {
    seedEpicState("resume-timeout-epic");
    const before = JSON.parse(
      fs.readFileSync(path.join(stateDir, "resume-timeout-epic.json"), "utf8"),
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.respawnWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "the seed prompt was never consumed (supervisor did not start)",
    });
    const code = runEpicCli(["create", "--resume", "resume-timeout-epic"], {
      stateDir,
      retrySleepMs: 0,
    });
    expect(code).toBe(2);
    expect(fs.existsSync(path.join(stateDir, "resume-timeout-epic.json"))).toBe(
      true,
    );
    const after = JSON.parse(
      fs.readFileSync(path.join(stateDir, "resume-timeout-epic.json"), "utf8"),
    );
    const deliveredSeed = tmuxMock.respawnWindowVerified.mock.calls[0]?.[3];
    expect(typeof deliveredSeed).toBe("string");
    // kind: "epic-design" is a genuinely NEW field this resume stamps
    // (Task 2) — the pre-clear write now also carries it unconditionally.
    expect(after).toEqual({
      ...before,
      reservedWorktree: deriveWorktreePath(repoDir, "resume-timeout-epic"),
      seed: deliveredSeed,
      kind: "epic-design",
    });
  });

  const notConfirmed = {
    status: "launched-not-confirmed" as const,
    stderr: "",
  };
  const expectStillStarting = (success: string) => {
    expect(logs.join("\n")).not.toContain(success);
    const err = errors.join("\n");
    expect(err).toContain("still starting");
    expect(err).toContain("Yes, I trust this folder");
    expect(err).toContain("Yes, add it");
    expect(err).toContain("press Enter");
  };

  it("--resume: exit 0, token printed, no 'resumed', hint on stderr", () => {
    seedEpicState("slow-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.respawnWindowVerified.mockReturnValue(notConfirmed);
    const code = runEpicCli(["create", "--resume", "slow-epic"], { stateDir });
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:slow-epic");
    expectStillStarting("resumed");
  });
});

describe("runEpicCli run/status/ls/bind/launch", () => {
  type FeatureSpec = { id: string; dependsOn?: string[]; waitFor?: string };

  function gitInit(): void {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
  }

  function writeManifest(slug: string, features: FeatureSpec[]): string {
    const dir = path.join(repoDir, ".flow", "epics", slug);
    fs.mkdirSync(dir, { recursive: true });
    const manifestPath = path.join(dir, "manifest.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        epicId: slug,
        prompt: "p",
        createdAt: "2026-06-28",
        features: features.map((f) => ({
          id: f.id,
          title: f.id.toUpperCase(),
          description: `build ${f.id}`,
          dependsOn: f.dependsOn ?? [],
          ...(f.waitFor ? { waitFor: f.waitFor } : {}),
        })),
      }),
    );
    return manifestPath;
  }

  /** Spawn stub for launchFeature: `flow feature create` prints the minted slug. */
  const okSpawn = (mintedSlug = "launched-slug") =>
    vi.fn((_command: string, _args: string[]) => ({
      status: 0,
      stdout: `flow:${mintedSlug}\n`,
      stderr: "",
    }));

  const seedRunState = (
    slug: string,
    manifestPath: string,
    overrides: Partial<EpicRunState> = {},
  ): EpicRunState => ({
    epicSlug: slug,
    repo: fs.realpathSync(repoDir),
    manifestPath,
    manifestSha: "sha",
    maxParallel: 3,
    createdAt: "2026-06-28T00:00:00Z",
    updatedAt: "2026-06-28T00:00:00Z",
    features: {},
    ...overrides,
  });

  // ── run: the playbook launcher ────────────────────────────────────────────

  it("run: manifest missing → non-zero + 'manifest not found'", () => {
    gitInit();
    const code = runEpicCli(["run", "ghost"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/manifest not found/);
  });

  it("run: invalid DAG (cycle) → refuses non-zero and spawns no window", () => {
    gitInit();
    writeManifest("cyclic", [
      { id: "a", dependsOn: ["b"] },
      { id: "b", dependsOn: ["a"] },
    ]);
    const code = runEpicCli(["run", "cyclic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(2);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/DAG|cycle/i);
  });

  it("run: opens exactly one verified /flow-epic-run playbook window (two-line seed, no run.json pre-seed)", () => {
    gitInit();
    writeManifest("spawn-epic", [{ id: "a" }]);
    freshWindowOk();
    const code = runEpicCli(["run", "spawn-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:spawn-epic");
    expect(tmuxMock.createWindowVerified).toHaveBeenCalledTimes(1);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
    // The only consumption signal is the seed-ingested record (the phase sits at
    // the terminal epic-approved), so a predicate is passed and starts false.
    const [, , , seed, deps] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(seed).toContain("Use the /flow-epic-run skill for: spawn-epic");
    expect(seed).toContain(".flow/epics/spawn-epic");
    // The loop-era seed lines are gone.
    expect(seed).not.toContain("AUTO_REDIRECT");
    expect(seed).not.toContain("MODEL_JUDGE");
    expect(deps?.consumed?.()).toBe(false);
    // No run.json is pre-seeded by the launcher (the playbook writes it via bind/launch).
    expect(readEpicRunState("spawn-epic", epicsDir)).toBeNull();
  });

  it("records this run's own seed and clears earlier hook markers on state.json, mirroring the resume paths (cross-path seed-recording coverage)", () => {
    gitInit();
    writeManifest("spawn-epic", [{ id: "a" }]);
    freshWindowOk();
    // Pre-seed the epic's state.json as if `flow epic create` already ran,
    // carrying a stale seed + hook markers from that earlier launch — this
    // is the only cross-path seed-recording site (session-start resume,
    // terminal-continue, epic-resume each have a spec) that had no coverage.
    writeState(
      {
        slug: "spawn-epic",
        phase: "epic-approved",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        seed: "stale create-time seed",
        seedIngest: {
          at: "2026-01-01T00:00:00.000Z",
          outcome: "corrupt",
          expectedBytes: 10,
          submittedBytes: 5,
        },
      },
      stateDir,
    );
    const code = runEpicCli(["run", "spawn-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
    const raw = JSON.parse(
      fs.readFileSync(path.join(stateDir, "spawn-epic.json"), "utf8"),
    );
    const deliveredSeed = tmuxMock.createWindowVerified.mock.calls[0]?.[3];
    expect(raw.seed).toBe(deliveredSeed);
    expect(raw.seed).not.toBe("stale create-time seed");
    expect(raw.seedIngest).toBeUndefined();
  });

  it("publishes @flow-kind=epic-run on the launched window after the launch confirms — the signal that lets the SessionStart:clear hook bypass the terminal guard", () => {
    gitInit();
    writeManifest("spawn-epic", [{ id: "a" }]);
    freshWindowOk();
    const code = runEpicCli(["run", "spawn-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
    expect(tmuxMock.setPaneKind).toHaveBeenCalledWith("spawn-epic", "epic-run");
    expect(tmuxMock.createWindowVerified).toHaveBeenCalled();
    // Best-effort self-publish (OQ-1): an epic-run window's own slug IS the
    // epic slug, so it groups with its feature windows in tree-view formats
    // binding #{@flow-epic}.
    expect(tmuxMock.setWindowEpic).toHaveBeenCalledWith(
      "spawn-epic",
      "spawn-epic",
    );
  });

  it("stamps kind: 'epic-run' on an existing state.json — the mutual-exclusion cross-path overwrite", () => {
    gitInit();
    writeManifest("spawn-epic", [{ id: "a" }]);
    freshWindowOk();
    // Pre-seed as if `flow epic create` already ran (kind: epic-design), the
    // same shared-state.json scenario the seed-clearing test above pins.
    // windowExists(slug) refuses a concurrent design window (~1093-1102), so
    // a state file existing here means no LIVE design supervisor's kind gets
    // clobbered underneath it — this write is the sole owner at this moment.
    writeState(
      {
        slug: "spawn-epic",
        phase: "epic-approved",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        kind: "epic-design",
      },
      stateDir,
    );
    const code = runEpicCli(["run", "spawn-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
    expect(readState("spawn-epic", stateDir)?.kind).toBe("epic-run");
    // Flip it back: an epic-resume over that same shared state.json (dead
    // pane after `flow epic run` left windowExists true / isPaneAlive false)
    // must overwrite epic-run with epic-design again — the stale-kind
    // discipline both writeState sites in bin/lib/epic.ts enforce
    // unconditionally, never a `?? existing.kind` fallback.
    const resumeCode = runEpicCli(["create", "--resume", "spawn-epic"], {
      stateDir,
    });
    expect(resumeCode).toBe(0);
    expect(readState("spawn-epic", stateDir)?.kind).toBe("epic-design");
  });

  it("a failing setPaneKind never changes the run command's exit code (best-effort; return value ignored)", () => {
    gitInit();
    writeManifest("spawn-epic", [{ id: "a" }]);
    freshWindowOk();
    tmuxMock.setPaneKind.mockReturnValue({
      ok: false,
      stderr: "no such window",
    });
    const code = runEpicCli(["run", "spawn-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
  });

  it("run: refuses (exit 2) when a window already exists for the slug", () => {
    gitInit();
    writeManifest("dup-epic", [{ id: "a" }]);
    tmuxMock.windowExists.mockReturnValue(true);
    const code = runEpicCli(["run", "dup-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/already exists/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("run: an unknown -prefixed option exits 2 with a usage message", () => {
    gitInit();
    const code = runEpicCli(["run", "x", "--bogus"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/unknown option/);
  });

  it.each([
    ["--once"],
    ["--json"],
    ["--no-judgment"],
    ["--no-auto-redirect"],
    ["--max-parallel"],
    ["--model-judge"],
  ])("run: removed loop-era flag %s exits 2 (unknown option)", (flag) => {
    gitInit();
    writeManifest("removed-flags", [{ id: "a" }]);
    const code = runEpicCli(["run", "removed-flags", flag], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/unknown option/);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("run --model (parity): threads --model into the supervisor launch argv", () => {
    gitInit();
    writeManifest("run-model-epic", [{ id: "a" }]);
    freshWindowOk();
    const code = runEpicCli(["run", "run-model-epic", "--model", "fable"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--model") + 1]).toBe("fable");
  });

  it("run (default, no --model): threads config models.default into the launch argv", () => {
    gitInit();
    writeManifest("run-default-epic", [{ id: "a" }]);
    freshWindowOk();
    const code = runEpicCli(["run", "run-default-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
      readConfig: () => ({ models: { default: "sonnet" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--model") + 1]).toBe("sonnet");
  });

  it("run --model wins over config models.default", () => {
    gitInit();
    writeManifest("run-model-wins-epic", [{ id: "a" }]);
    freshWindowOk();
    const code = runEpicCli(
      ["run", "run-model-wins-epic", "--model", "fable"],
      {
        cwd: repoDir,
        epicsDir,
        stateDir,
        readConfig: () => ({ models: { default: "sonnet" } }),
      },
    );
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--model") + 1]).toBe("fable");
  });

  it("run --effort xhigh threads --effort into the supervisor launch argv", () => {
    gitInit();
    writeManifest("run-effort-epic", [{ id: "a" }]);
    freshWindowOk();
    const code = runEpicCli(["run", "run-effort-epic", "--effort", "xhigh"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--effort") + 1]).toBe("xhigh");
  });

  it("run (default, no --effort): threads launch.effort into its supervisor argv", () => {
    gitInit();
    writeManifest("run-launch-effort-epic", [{ id: "a" }]);
    freshWindowOk();
    const code = runEpicCli(["run", "run-launch-effort-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
      readConfig: () => ({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(command[command.indexOf("--effort") + 1]).toBe("high");
  });

  describe("parseRunArgs", () => {
    it("parses a bare slug", () => {
      const parsed = parseRunArgs(["my-epic"]);
      expect(parsed.error).toBeUndefined();
      expect(parsed.slug).toBe("my-epic");
      expect(parsed.model).toBeUndefined();
    });

    it("parses --model", () => {
      const parsed = parseRunArgs(["my-epic", "--model", "opus"]);
      expect(parsed.error).toBeUndefined();
      expect(parsed.model).toBe("opus");
    });

    it("rejects a missing --model value", () => {
      const parsed = parseRunArgs(["my-epic", "--model"]);
      expect(parsed.error).toMatch(/--model requires a value/);
    });

    it("rejects an invalid --model value", () => {
      const parsed = parseRunArgs(["my-epic", "--model", "gpt4"]);
      expect(parsed.error).toMatch(/invalid --model value/);
    });

    it("parses --effort", () => {
      const parsed = parseRunArgs(["my-epic", "--effort", "xhigh"]);
      expect(parsed.error).toBeUndefined();
      expect(parsed.effort).toBe("xhigh");
    });

    it("rejects a missing --effort value", () => {
      const parsed = parseRunArgs(["my-epic", "--effort"]);
      expect(parsed.error).toMatch(/--effort requires a value/);
    });

    it("rejects an invalid --effort value", () => {
      const parsed = parseRunArgs(["my-epic", "--effort", "bogus"]);
      expect(parsed.error).toMatch(/invalid --effort value/);
    });

    it("rejects a removed loop-era flag as an unknown option", () => {
      expect(parseRunArgs(["my-epic", "--once"]).error).toMatch(
        /unknown option/,
      );
      expect(parseRunArgs(["my-epic", "--model-judge", "haiku"]).error).toMatch(
        /unknown option/,
      );
    });

    it("parses --model and --effort together, order-independent", () => {
      const a = parseRunArgs([
        "my-epic",
        "--model",
        "opus",
        "--effort",
        "xhigh",
      ]);
      expect(a.error).toBeUndefined();
      expect(a.model).toBe("opus");
      expect(a.effort).toBe("xhigh");

      const b = parseRunArgs([
        "my-epic",
        "--effort",
        "xhigh",
        "--model",
        "opus",
      ]);
      expect(b.error).toBeUndefined();
      expect(b.model).toBe("opus");
      expect(b.effort).toBe("xhigh");
    });
  });

  // ── status ────────────────────────────────────────────────────────────────

  it("status: renders a board with feature rows + summary and exits 0", () => {
    const manifestPath = writeManifest("watch", [
      { id: "schema" },
      { id: "backend", dependsOn: ["schema"] },
    ]);
    writeEpicRunState(
      seedRunState("watch", manifestPath, {
        features: {
          schema: {
            slug: "watch-schema",
            launchedAt: "2026-06-28T00:00:00Z",
            pr: 12,
          },
        },
      }),
      epicsDir,
    );
    const code = runEpicCli(["status", "watch"], {
      epicsDir,
      readFeatureState: (slug) =>
        slug === "watch-schema"
          ? {
              slug,
              phase: "merged",
              repo: repoDir,
              updatedAt: "2026-06-28T00:00:00Z",
              pr: 12,
            }
          : null,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("FEATURE");
    expect(out).toContain("schema");
    expect(out).toContain("backend");
    expect(out).toMatch(/ready:.*running:.*blocked:.*merged:/);
  });

  it("status --json: emits exactly one JSON object with the hypothesis source note", () => {
    const manifestPath = writeManifest("json-status", [
      { id: "schema" },
      { id: "backend", dependsOn: ["schema"] },
    ]);
    writeEpicRunState(
      seedRunState("json-status", manifestPath, {
        features: {
          schema: {
            slug: "json-schema",
            launchedAt: "2026-06-28T00:00:00Z",
            pr: 7,
          },
        },
      }),
      epicsDir,
    );
    const code = runEpicCli(["status", "json-status", "--json"], {
      epicsDir,
      readFeatureState: (slug) =>
        slug === "json-schema"
          ? { slug, phase: "merged", repo: repoDir, updatedAt: "x", pr: 7 }
          : null,
    });
    expect(code).toBe(0);
    // Exactly one jq-parseable JSON object on stdout (no human render mixed in).
    expect(logs.length).toBe(1);
    const payload = JSON.parse(logs[0]!);
    expect(payload.epicSlug).toBe("json-status");
    expect(payload.event.kind).toBeDefined();
    expect(payload.epicStatus).toBeDefined();
    expect(payload.summary.total).toBe(2);
    expect(Array.isArray(payload.board)).toBe(true);
    // The source field frames run.json as a possibly-stale, non-disposable hint.
    expect(typeof payload.source).toBe("string");
    expect(payload.source).toMatch(/stale|hint/i);
    expect(payload.source).toMatch(/GitHub|git/);
    expect(payload.source).not.toMatch(/recomputable/i);
    expect(payload.source).toMatch(/flow done/);
    expect(payload.source).toMatch(/flow epic bind --external/);
    expect(payload.source).not.toMatch(/flow epic launch/);
  });

  // ── sequencer visibility (flow epic manage) ──────────────────────────────

  const NOW_ISO = "2026-10-26T12:00:00.000Z";
  const sequencerRecord = (
    slug: string,
    over: Partial<ManagerState> = {},
  ): ManagerState => ({
    version: 1,
    epicSlug: slug,
    repo: repoDir,
    window: `manage-${slug}`,
    pid: 4242,
    procStartedAt: 1000,
    startedAt: "2026-10-26T11:00:00.000Z",
    heartbeatAt: "2026-10-26T11:59:56.000Z",
    pollMs: 3000,
    autonomy: "observe",
    model: "opus",
    effort: "high",
    featureFallback: {},
    status: "running",
    launching: null,
    ...over,
  });
  const aliveSeq = { isAlive: () => true, pidStartEpoch: () => 1000 };
  const statusOpts = (over: Partial<EpicOptions> = {}): EpicOptions => ({
    epicsDir,
    stateDir,
    now: () => NOW_ISO,
    liveness: aliveSeq,
    ...over,
  });

  it("status: sequencer line reads live with heartbeat age, model/effort and autonomy", () => {
    const manifestPath = writeManifest("seq-live", [{ id: "schema" }]);
    writeEpicRunState(seedRunState("seq-live", manifestPath), epicsDir);
    writeManager(sequencerRecord("seq-live"), stateDir);
    expect(runEpicCli(["status", "seq-live"], statusOpts())).toBe(0);
    expect(logs.at(-1)).toBe(
      "sequencer: live in window manage-seq-live · heartbeat 4s ago · opus/high · observe",
    );
  });

  it("status: sequencer line reads stalled beyond three poll intervals", () => {
    const manifestPath = writeManifest("seq-stale", [{ id: "schema" }]);
    writeEpicRunState(seedRunState("seq-stale", manifestPath), epicsDir);
    writeManager(
      sequencerRecord("seq-stale", { heartbeatAt: "2026-10-26T11:57:00.000Z" }),
      stateDir,
    );
    expect(runEpicCli(["status", "seq-stale"], statusOpts())).toBe(0);
    expect(logs.at(-1)).toBe(
      "sequencer: stalled — last heartbeat 3m ago (window manage-seq-stale)",
    );
  });

  it("status: sequencer line points at flow epic manage when none runs (absent or crash-leftover record)", () => {
    const manifestPath = writeManifest("seq-none", [{ id: "schema" }]);
    writeEpicRunState(seedRunState("seq-none", manifestPath), epicsDir);
    expect(runEpicCli(["status", "seq-none"], statusOpts())).toBe(0);
    expect(logs.at(-1)).toBe(
      "sequencer: none — start one with flow epic manage seq-none",
    );
    writeManager(sequencerRecord("seq-none"), stateDir);
    logs.length = 0;
    runEpicCli(
      ["status", "seq-none"],
      statusOpts({ liveness: { isAlive: () => false } }),
    );
    expect(logs.at(-1)).toBe(
      "sequencer: none — start one with flow epic manage seq-none",
    );
  });

  it("status --json: carries a sequencer object (live) or null, still exactly one JSON object", () => {
    const manifestPath = writeManifest("seq-json", [{ id: "schema" }]);
    writeEpicRunState(seedRunState("seq-json", manifestPath), epicsDir);
    runEpicCli(["status", "seq-json", "--json"], statusOpts());
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!).sequencer).toBeNull();

    writeManager(sequencerRecord("seq-json"), stateDir);
    logs.length = 0;
    runEpicCli(["status", "seq-json", "--json"], statusOpts());
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!).sequencer).toEqual({
      window: "manage-seq-json",
      health: "live",
      heartbeatAgeMs: 4000,
      model: "opus",
      effort: "high",
      autonomy: "observe",
    });
  });

  it("manage: dispatches through runEpicCli (a usage error proves the route), and the verb lists manage", () => {
    expect(runEpicCli(["manage"], statusOpts())).toBe(2);
    expect(errors.join("\n")).toContain("exactly one <slug> is required");
    errors.length = 0;
    expect(runEpicCli(["bogus"], statusOpts())).toBe(2);
    expect(errors.join("\n")).toContain(
      "create|run|status|bind|launch|ls|done|manage",
    );
  });

  it("status: threads the committed board through so a merged committed row with no run.json record shows merged", () => {
    gitInit();
    const manifestPath = writeManifest("committed-floor", [
      { id: "schema" },
      { id: "backend", dependsOn: ["schema"] },
    ]);
    fs.writeFileSync(
      path.join(path.dirname(manifestPath), "status.json"),
      JSON.stringify({
        version: 1,
        epicId: "committed-floor",
        features: { schema: { status: "merged", pr: 55 } },
      }),
    );
    // No run.json seeded — this is the "fresh machine" case.
    const code = runEpicCli(["status", "committed-floor"], {
      cwd: repoDir,
      epicsDir,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toMatch(/1\/2 merged/);
  });

  it("status --json: renders all-unlaunched when a manifest exists but no run.json", () => {
    gitInit();
    writeManifest("ephem-json", [{ id: "a" }, { id: "b", dependsOn: ["a"] }]);
    const code = runEpicCli(["status", "ephem-json", "--json"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const payload = JSON.parse(logs[0]!);
    const byId = Object.fromEntries(
      payload.board.map((r: { id: string; status: string }) => [
        r.id,
        r.status,
      ]),
    );
    expect(byId.a).toBe("ready");
    expect(byId.b).toBe("blocked");
  });

  it("status: no run-state and no committed manifest → 'no epic found', non-zero", () => {
    gitInit();
    const code = runEpicCli(["status", "nope"], { cwd: repoDir, epicsDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/no epic found/);
  });

  it("status: ephemeral — committed manifest but no run-state yet renders the board, exit 0", () => {
    gitInit();
    writeManifest("fresh", [{ id: "a" }, { id: "b", dependsOn: ["a"] }]);
    const code = runEpicCli(["status", "fresh"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toMatch(/a\s+ready/);
    expect(out).toMatch(/b\s+blocked/);
  });

  it("status: runtime state present but its manifest is unreadable → exit 2", () => {
    writeEpicRunState(
      seedRunState(
        "broken",
        path.join(repoDir, ".flow", "epics", "broken", "manifest.json"),
      ),
      epicsDir,
    );
    const code = runEpicCli(["status", "broken"], { epicsDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/unreadable/);
  });

  // ── ls ──────────────────────────────────────────────────────────────────

  it("ls: lists every epic with per-state counts + status and exits 0", () => {
    gitInit();
    const alphaManifest = writeManifest("alpha", [{ id: "a" }]);
    const betaManifest = writeManifest("beta", [
      { id: "b" },
      { id: "c", dependsOn: ["b"] },
    ]);
    writeEpicRunState(
      seedRunState("alpha", alphaManifest, {
        features: { a: { slug: "alpha-a", launchedAt: "x" } },
      }),
      epicsDir,
    );
    writeEpicRunState(
      seedRunState("beta", betaManifest, {
        features: { b: { slug: "beta-b", launchedAt: "x" } },
      }),
      epicsDir,
    );
    // alpha's sole feature merges, so alpha alone is `done` — route through
    // --all so this case still asserts both epics are listed regardless of
    // the default done-filter (covered separately below).
    const code = runEpicCli(["ls", "--all"], {
      cwd: repoDir,
      epicsDir,
      readMaxParallel: () => 3,
      readFeatureState: (slug) =>
        slug === "alpha-a"
          ? { slug, phase: "merged", repo: repoDir, updatedAt: "x" }
          : slug === "beta-b"
            ? { slug, phase: "implementing", repo: repoDir, updatedAt: "x" }
            : null,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("EPIC");
    expect(out).toContain("alpha");
    expect(out).toContain("beta");
  });

  it("ls: a designed-but-never-run epic appears from its committed manifest", () => {
    gitInit();
    writeManifest("designed-only", [
      { id: "a" },
      { id: "b" },
      { id: "c", dependsOn: ["a"] },
    ]);
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("designed-only");
    // DAG roots a + b are READY; c is blocked; total is the manifest's 3.
    const row = out.split("\n").find((l) => l.startsWith("designed-only"))!;
    expect(row).toMatch(/^designed-only\s+\S+\s+2\s+0\s+1\s+0 \/ 3\b/);
  });

  it("ls: a run-state epic still appears with live counts from the readFeatureState seam", () => {
    gitInit();
    const manifestPath = writeManifest("live-epic", [
      { id: "a" },
      { id: "b" },
      { id: "c", dependsOn: ["a"] },
    ]);
    writeEpicRunState(
      seedRunState("live-epic", manifestPath, {
        features: {
          a: { slug: "live-a", launchedAt: "x" },
          b: { slug: "live-b", launchedAt: "x" },
        },
      }),
      epicsDir,
    );
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readMaxParallel: () => 3,
      readFeatureState: (slug) =>
        slug === "live-a"
          ? { slug, phase: "merged", repo: repoDir, updatedAt: "x" }
          : slug === "live-b"
            ? { slug, phase: "implementing", repo: repoDir, updatedAt: "x" }
            : null,
    });
    expect(code).toBe(0);
    const row = logs
      .join("\n")
      .split("\n")
      .find((l) => l.startsWith("live-epic"))!;
    // a merged → c ready; b running; nothing blocked; 1/3 merged.
    expect(row).toMatch(/^live-epic\s+\S+\s+1\s+1\s+0\s+1 \/ 3\b/);
  });

  it("ls: dedups a slug present in both sources, with the run-state row winning", () => {
    gitInit();
    const manifestPath = writeManifest("both-sources", [
      { id: "a" },
      { id: "b" },
    ]);
    writeEpicRunState(
      seedRunState("both-sources", manifestPath, {
        features: { a: { slug: "both-a", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readMaxParallel: () => 3,
      readFeatureState: (slug) =>
        slug === "both-a"
          ? { slug, phase: "merged", repo: repoDir, updatedAt: "x" }
          : null,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    const rowsForSlug = out
      .split("\n")
      .filter((l) => l.startsWith("both-sources"));
    expect(rowsForSlug).toHaveLength(1);
    // MERGED 1 / 2 is only reachable via the run-state branch; the ephemeral
    // committed-only branch would render 0 / 2.
    expect(rowsForSlug[0]).toMatch(
      /^both-sources\s+\S+\s+1\s+0\s+0\s+1 \/ 2\b/,
    );
  });

  it("ls: an archived epic re-lists as done from its committed status board, not as fresh work", () => {
    gitInit();
    const manifestPath = writeManifest("archived-epic", [
      { id: "a" },
      { id: "b", dependsOn: ["a"] },
    ]);
    fs.writeFileSync(
      path.join(path.dirname(manifestPath), "status.json"),
      JSON.stringify({
        version: 1,
        epicId: "archived-epic",
        features: {
          a: { status: "merged", pr: 11 },
          b: { status: "merged", pr: 12 },
        },
      }),
    );
    // No run.json — `flow epic done` deleted it. A done epic is hidden by
    // default (see the "hides a done epic" case below), so this regression
    // lock routes through --all.
    const code = runEpicCli(["ls", "--all"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const row = logs
      .join("\n")
      .split("\n")
      .find((l) => l.startsWith("archived-epic"))!;
    expect(row).toMatch(/^archived-epic\s+\S+\s+0\s+0\s+0\s+2 \/ 2\s+done\b/);
  });

  it("ls: an archived epic (committed-only, no run.json) is hidden by default and named in the footer", () => {
    // Sibling of the case above: that one routes through --all as the
    // regression lock for the committed-only status derivation itself. This
    // case asserts the OTHER half — that the same committed-only epic is
    // actually hidden under the default (bare `ls`) filter. The committed-only
    // path reaches the filter via `ephemeralRunState` + `readCommittedStatus`,
    // not the `readFeatureState` seam the other hide-by-default cases use, so
    // it needs its own lock.
    gitInit();
    const manifestPath = writeManifest("archived-epic-2", [
      { id: "a" },
      { id: "b", dependsOn: ["a"] },
    ]);
    fs.writeFileSync(
      path.join(path.dirname(manifestPath), "status.json"),
      JSON.stringify({
        version: 1,
        epicId: "archived-epic-2",
        features: {
          a: { status: "merged", pr: 21 },
          b: { status: "merged", pr: 22 },
        },
      }),
    );
    // No run.json — `flow epic done` deleted it.
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).not.toContain("archived-epic-2");
    expect(out).toContain("1 done — show them with 'flow epic ls --done'");
  });

  it("ls: a malformed committed manifest is skipped from the table and warned on stderr", () => {
    gitInit();
    const dir = path.join(repoDir, ".flow", "epics", "broken-epic");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "manifest.json"), "{ not json");
    writeManifest("good-epic", [{ id: "a" }]);
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("good-epic");
    expect(out).not.toContain("broken-epic");
    expect(errors.join("\n")).toMatch(/flow epic ls: skipping broken-epic — /);
  });

  it("ls: outside a git repo, the default listing is empty with a printed reason (exit 0)", () => {
    // deliberately NO gitInit() — resolveRepoRoot returns null
    const manifestPath = writeManifest("committed-only", [{ id: "a" }]);
    writeEpicRunState(seedRunState("live-only", manifestPath), epicsDir);
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain(
      "not in a git repo — no epic scope; show every epic with 'flow epic ls --all-repos'",
    );
    expect(out).not.toContain("live-only");
    expect(out).not.toContain("committed-only");
  });

  it("ls: outside a git repo, --all-repos still lists every epic", () => {
    // deliberately NO gitInit() — resolveRepoRoot returns null
    const manifestPath = writeManifest("committed-only", [{ id: "a" }]);
    writeEpicRunState(seedRunState("live-only", manifestPath), epicsDir);
    const code = runEpicCli(["ls", "--all-repos"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("live-only");
    // discoverCommittedEpics itself returns [] outside a repo (resolveRepoRoot
    // gate at bin/lib/epic.ts's discoverCommittedEpics), independent of the
    // --all-repos flag — this is a pre-existing constraint, not something
    // --all-repos widens.
    expect(out).not.toContain("committed-only");
  });

  it("ls: no run-states and no committed epics → 'no epics', exit 0", () => {
    gitInit();
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    expect(logs.join("\n")).toContain("no epics");
  });

  it("ls: a done epic is hidden by default and the footer names the hidden count", () => {
    gitInit();
    const finishedManifest = writeManifest("finished", [{ id: "a" }]);
    const inFlightManifest = writeManifest("in-flight", [
      { id: "a" },
      { id: "b" },
    ]);
    writeEpicRunState(
      seedRunState("finished", finishedManifest, {
        features: { a: { slug: "finished-a", launchedAt: "x" } },
      }),
      epicsDir,
    );
    writeEpicRunState(
      seedRunState("in-flight", inFlightManifest, {
        features: { a: { slug: "in-flight-a", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readMaxParallel: () => 3,
      readFeatureState: (slug) =>
        slug === "finished-a"
          ? { slug, phase: "merged", repo: repoDir, updatedAt: "x" }
          : slug === "in-flight-a"
            ? { slug, phase: "implementing", repo: repoDir, updatedAt: "x" }
            : null,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).not.toContain("finished");
    expect(out).toContain("in-flight");
    expect(out).toContain(
      "1 done epic hidden — show them with 'flow epic ls --done'",
    );
  });

  it("ls: --all restores the finished epic and emits no hidden-count footer", () => {
    gitInit();
    const finishedManifest = writeManifest("finished", [{ id: "a" }]);
    writeEpicRunState(
      seedRunState("finished", finishedManifest, {
        features: { a: { slug: "finished-a", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const code = runEpicCli(["ls", "--all"], {
      cwd: repoDir,
      epicsDir,
      readMaxParallel: () => 3,
      readFeatureState: (slug) =>
        slug === "finished-a"
          ? { slug, phase: "merged", repo: repoDir, updatedAt: "x" }
          : null,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("finished");
    expect(out).not.toContain("hidden — show them");
  });

  it("ls: -a behaves identically to --all", () => {
    gitInit();
    const finishedManifest = writeManifest("finished", [{ id: "a" }]);
    writeEpicRunState(
      seedRunState("finished", finishedManifest, {
        features: { a: { slug: "finished-a", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const code = runEpicCli(["ls", "-a"], {
      cwd: repoDir,
      epicsDir,
      readMaxParallel: () => 3,
      readFeatureState: (slug) =>
        slug === "finished-a"
          ? { slug, phase: "merged", repo: repoDir, updatedAt: "x" }
          : null,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("finished");
    expect(out).not.toContain("hidden — show them");
  });

  it("ls: every epic done → 'no active epics (N done', still exit 0", () => {
    gitInit();
    const finishedManifest = writeManifest("finished", [{ id: "a" }]);
    writeEpicRunState(
      seedRunState("finished", finishedManifest, {
        features: { a: { slug: "finished-a", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readMaxParallel: () => 3,
      readFeatureState: (slug) =>
        slug === "finished-a"
          ? { slug, phase: "merged", repo: repoDir, updatedAt: "x" }
          : null,
    });
    expect(code).toBe(0);
    expect(logs.join("\n")).toContain(
      "no active epics (1 done — show them with 'flow epic ls --done')",
    );
  });

  it("ls: a manifest-unreadable degraded row is never hidden by the done-filter", () => {
    gitInit();
    // No writeManifest call for this slug — the run-state points at a
    // manifest path that was never written, so loadCommittedManifest returns
    // ok:false ("not-found") and runEpicLs takes the degraded-row branch,
    // which hardcodes status: "running" (never "done"). Deliberately seed NO
    // features so the row is merged: 0, total: 0 — merged === total is TRUE
    // here, which is what actually discriminates a filter that (incorrectly)
    // keys hidden-ness on `merged === total` rather than the row's real
    // status. (A row seeded with merged: 0, total: 1 can't discriminate:
    // merged !== total there regardless of whether the filter has the bug.)
    const ghostManifestPath = path.join(
      repoDir,
      ".flow",
      "epics",
      "moved-epic",
      "manifest.json",
    );
    writeEpicRunState(seedRunState("moved-epic", ghostManifestPath), epicsDir);
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("moved-epic");
    expect(out).not.toContain("hidden — show them");
  });

  it("ls: an unrecognised flag exits 2 with the usage line", () => {
    gitInit();
    const code = runEpicCli(["ls", "--bogus"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(2);
    expect(errors.join("\n")).toContain(
      "flow epic ls: unknown option '--bogus'",
    );
    expect(errors.join("\n")).toContain(
      "usage: flow epic ls [--all|-a] [--done] [--all-repos]",
    );
  });

  it("ls: --help prints the subcommand help documenting --all/-a, --done, and --all-repos and exits 0", () => {
    const code = runEpicCli(["ls", "--help"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("--all");
    expect(out).toContain("--done");
    expect(out).toContain("--all-repos");
  });

  it("bind: --help tells the reader that only --external restores a merge lost after flow done", () => {
    const code = runEpicCli(["bind", "--help"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    expect(logs.join("\n")).toMatch(/flow done[\s\S]*--external/);
  });

  // ── ls: repo scoping ───────────────────────────────────────────────────────

  it("ls: a foreign-repo run-state is hidden by default and revealed by --all-repos", () => {
    gitInit();
    const foreignRepoDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-epic-foreign-repo-"),
    );
    spawnSync("git", ["init", "-b", "main"], { cwd: foreignRepoDir });
    try {
      const manifestPath = writeManifest("local-epic", [{ id: "a" }]);
      writeEpicRunState(seedRunState("local-epic", manifestPath), epicsDir);
      const foreignManifestPath = path.join(
        foreignRepoDir,
        ".flow",
        "epics",
        "foreign-epic",
        "manifest.json",
      );
      writeEpicRunState(
        seedRunState("foreign-epic", foreignManifestPath, {
          repo: fs.realpathSync(foreignRepoDir),
        }),
        epicsDir,
      );
      const defaultCode = runEpicCli(["ls"], {
        cwd: repoDir,
        epicsDir,
        readFeatureState: () => null,
        readMaxParallel: () => 3,
      });
      expect(defaultCode).toBe(0);
      const defaultOut = logs.join("\n");
      expect(defaultOut).toContain("local-epic");
      expect(defaultOut).not.toContain("foreign-epic");
      expect(defaultOut).toContain(
        "1 epic in other repos hidden — show them with 'flow epic ls --all-repos'",
      );

      logs.length = 0;
      const allReposCode = runEpicCli(["ls", "--all-repos"], {
        cwd: repoDir,
        epicsDir,
        readFeatureState: () => null,
        readMaxParallel: () => 3,
      });
      expect(allReposCode).toBe(0);
      const allReposOut = logs.join("\n");
      expect(allReposOut).toContain("local-epic");
      expect(allReposOut).toContain("foreign-epic");
    } finally {
      fs.rmSync(foreignRepoDir, { recursive: true, force: true });
    }
  });

  it("ls: a linked-worktree cwd keeps a run-state row seeded against the main checkout's realpath", () => {
    gitInit();
    spawnSync("git", ["config", "user.email", "test@example.com"], {
      cwd: repoDir,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, "README.md"), "hello\n");
    spawnSync("git", ["add", "README.md"], { cwd: repoDir });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: repoDir });
    const worktreeDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-epic-worktree-"),
    );
    fs.rmSync(worktreeDir, { recursive: true, force: true });
    spawnSync("git", ["worktree", "add", "-b", "feature-branch", worktreeDir], {
      cwd: repoDir,
    });
    try {
      // seedRunState's default `repo` is `fs.realpathSync(repoDir)` — the
      // exact asymmetry vs. a non-realpath'd worktree cwd the predicate must
      // survive.
      const manifestPath = writeManifest("wt-epic", [{ id: "a" }]);
      writeEpicRunState(seedRunState("wt-epic", manifestPath), epicsDir);
      const code = runEpicCli(["ls"], {
        cwd: worktreeDir,
        epicsDir,
        readFeatureState: () => null,
        readMaxParallel: () => 3,
      });
      expect(code).toBe(0);
      expect(logs.join("\n")).toContain("wt-epic");
    } finally {
      spawnSync("git", ["worktree", "remove", "--force", worktreeDir], {
        cwd: repoDir,
      });
      fs.rmSync(worktreeDir, { recursive: true, force: true });
    }
  });

  it("ls: a COMMITTED epic run from a linked worktree labels REPO from the main checkout, not the worktree name", () => {
    gitInit();
    spawnSync("git", ["config", "user.email", "test@example.com"], {
      cwd: repoDir,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, "README.md"), "hello\n");
    spawnSync("git", ["add", "README.md"], { cwd: repoDir });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: repoDir });
    const worktreeDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-epic-worktree-committed-"),
    );
    fs.rmSync(worktreeDir, { recursive: true, force: true });
    spawnSync(
      "git",
      ["worktree", "add", "-b", "committed-epic-branch", worktreeDir],
      { cwd: repoDir },
    );
    try {
      // No run-state — a purely committed epic, discovered via
      // `discoverCommittedEpics(cwd)` off the WORKTREE cwd. Before the fix,
      // the row's REPO label was `path.basename(cwd)` (the worktree's own
      // directory name); the fix labels from the main checkout instead, so
      // the same repo doesn't show under two different REPO values across
      // a run-state row (main-checkout-labelled) and a committed row
      // (worktree-labelled).
      // discoverCommittedEpics resolves `repo` off `cwd` (the worktree
      // root), so the manifest must live under the WORKTREE's own
      // `.flow/epics/`, not the main checkout's — a linked worktree has its
      // own working tree of files, separate from the main checkout.
      const committedDir = path.join(
        worktreeDir,
        ".flow",
        "epics",
        "committed-only-epic",
      );
      fs.mkdirSync(committedDir, { recursive: true });
      fs.writeFileSync(
        path.join(committedDir, "manifest.json"),
        JSON.stringify({
          epicId: "committed-only-epic",
          prompt: "p",
          createdAt: "2026-06-28",
          features: [
            { id: "a", title: "A", description: "build a", dependsOn: [] },
          ],
        }),
      );
      const code = runEpicCli(["ls"], {
        cwd: worktreeDir,
        epicsDir,
        readFeatureState: () => null,
        readMaxParallel: () => 3,
      });
      expect(code).toBe(0);
      const out = logs.join("\n");
      const row = out
        .split("\n")
        .find((l) => l.startsWith("committed-only-epic"))!;
      expect(row).toBeDefined();
      expect(row).toContain(path.basename(fs.realpathSync(repoDir)));
      expect(row).not.toContain(path.basename(worktreeDir));
    } finally {
      spawnSync("git", ["worktree", "remove", "--force", worktreeDir], {
        cwd: repoDir,
      });
      fs.rmSync(worktreeDir, { recursive: true, force: true });
    }
  });

  it("ls: --done, --all-repos, and -a each widen only their own axis", () => {
    gitInit();
    const foreignRepoDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-epic-foreign-repo-2-"),
    );
    spawnSync("git", ["init", "-b", "main"], { cwd: foreignRepoDir });
    try {
      const finishedManifest = writeManifest("finished-local", [{ id: "a" }]);
      writeEpicRunState(
        seedRunState("finished-local", finishedManifest, {
          features: { a: { slug: "finished-local-a", launchedAt: "x" } },
        }),
        epicsDir,
      );
      const foreignManifestPath = path.join(
        foreignRepoDir,
        ".flow",
        "epics",
        "in-flight-foreign",
        "manifest.json",
      );
      writeEpicRunState(
        seedRunState("in-flight-foreign", foreignManifestPath, {
          repo: fs.realpathSync(foreignRepoDir),
        }),
        epicsDir,
      );
      const readFeatureState = (slug: string) =>
        slug === "finished-local-a"
          ? { slug, phase: "merged" as const, repo: repoDir, updatedAt: "x" }
          : null;

      // --done widens the done axis only: the finished local epic appears,
      // the foreign one still doesn't.
      const doneCode = runEpicCli(["ls", "--done"], {
        cwd: repoDir,
        epicsDir,
        readMaxParallel: () => 3,
        readFeatureState,
      });
      expect(doneCode).toBe(0);
      let out = logs.join("\n");
      expect(out).toContain("finished-local");
      expect(out).not.toContain("in-flight-foreign");

      // --all-repos widens the repo axis only: the foreign epic appears (it
      // is running, not done), the finished local one still doesn't.
      logs.length = 0;
      const allReposCode = runEpicCli(["ls", "--all-repos"], {
        cwd: repoDir,
        epicsDir,
        readMaxParallel: () => 3,
        readFeatureState,
      });
      expect(allReposCode).toBe(0);
      out = logs.join("\n");
      expect(out).not.toContain("finished-local");
      expect(out).toContain("in-flight-foreign");

      // -a drops both filters: both appear.
      logs.length = 0;
      const aCode = runEpicCli(["ls", "-a"], {
        cwd: repoDir,
        epicsDir,
        readMaxParallel: () => 3,
        readFeatureState,
      });
      expect(aCode).toBe(0);
      out = logs.join("\n");
      expect(out).toContain("finished-local");
      expect(out).toContain("in-flight-foreign");
    } finally {
      fs.rmSync(foreignRepoDir, { recursive: true, force: true });
    }
  });

  it("ls: an empty-repo run-state row renders with an em-dash rather than being hidden", () => {
    gitInit();
    const manifestPath = writeManifest("no-repo-epic", [{ id: "a" }]);
    writeEpicRunState(
      seedRunState("no-repo-epic", manifestPath, { repo: "" }),
      epicsDir,
    );
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readFeatureState: () => null,
      readMaxParallel: () => 3,
    });
    expect(code).toBe(0);
    const out = logs.join("\n");
    expect(out).toContain("no-repo-epic");
    const row = out.split("\n").find((l) => l.startsWith("no-repo-epic"))!;
    expect(row).toContain("—");
  });

  it("ls: a done epic in another repo is counted by NEITHER footer under a bare ls, and shown under -a", () => {
    gitInit();
    const foreignRepoDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-epic-foreign-repo-3-"),
    );
    spawnSync("git", ["init", "-b", "main"], { cwd: foreignRepoDir });
    try {
      const foreignManifestPath = path.join(
        foreignRepoDir,
        ".flow",
        "epics",
        "foreign-done",
        "manifest.json",
      );
      // Write the manifest for real (mirroring `writeManifest`'s shape, just
      // rooted under `foreignRepoDir` instead of `repoDir`) — an unwritten
      // manifest path makes `loadCommittedManifest` fail and forces the
      // degraded "manifest unreadable" row (`status: "running"` always),
      // which would make this epic ALWAYS fail `passesDone` regardless of
      // the merged feature state below, masking the done/foreign scenario
      // this test is meant to exercise.
      fs.mkdirSync(path.dirname(foreignManifestPath), { recursive: true });
      fs.writeFileSync(
        foreignManifestPath,
        JSON.stringify({
          epicId: "foreign-done",
          prompt: "p",
          createdAt: "2026-06-28",
          features: [
            { id: "a", title: "A", description: "build a", dependsOn: [] },
          ],
        }),
      );
      writeEpicRunState(
        seedRunState("foreign-done", foreignManifestPath, {
          repo: fs.realpathSync(foreignRepoDir),
          features: { a: { slug: "foreign-done-a", launchedAt: "x" } },
        }),
        epicsDir,
      );
      // A local in-flight anchor epic: without it `visible` is empty and
      // `renderEpicList` takes the EMPTY-STATE branch (`"no epics"`), which
      // never emits the table-footer wording ("done epic" / "epic in other
      // repos") the assertions below quote — so this test could not fail
      // even with the footer-symmetry bug reintroduced. The anchor forces
      // the table branch to render, with the both-filters row genuinely
      // absent from it.
      const localManifestPath = writeManifest("local-anchor", [{ id: "a" }]);
      writeEpicRunState(
        seedRunState("local-anchor", localManifestPath, { repo: repoDir }),
        epicsDir,
      );
      const readFeatureState = (slug: string) =>
        slug === "foreign-done-a"
          ? {
              slug,
              phase: "merged" as const,
              repo: foreignRepoDir,
              updatedAt: "x",
            }
          : null;
      const code = runEpicCli(["ls"], {
        cwd: repoDir,
        epicsDir,
        readMaxParallel: () => 3,
        readFeatureState,
      });
      expect(code).toBe(0);
      const out = logs.join("\n");
      expect(out).toContain("local-anchor");
      expect(out).not.toContain("foreign-done");
      expect(out).not.toContain("done epic");
      expect(out).not.toContain("epics in other repos");
      expect(out).not.toContain("epic in other repos");

      logs.length = 0;
      const aCode = runEpicCli(["ls", "-a"], {
        cwd: repoDir,
        epicsDir,
        readMaxParallel: () => 3,
        readFeatureState,
      });
      expect(aCode).toBe(0);
      expect(logs.join("\n")).toContain("foreign-done");
    } finally {
      fs.rmSync(foreignRepoDir, { recursive: true, force: true });
    }
  });

  it("ls: the genuinely-empty (no visible epics, none hidden) case renders exactly 'no epics'", () => {
    gitInit();
    const code = runEpicCli(["ls"], {
      cwd: repoDir,
      epicsDir,
      readMaxParallel: () => 3,
      readFeatureState: () => null,
    });
    expect(code).toBe(0);
    expect(logs.join("\n")).toBe("no epics");
  });

  // ── bind ──────────────────────────────────────────────────────────────────

  it("bind: adopts an unbound feature, init-ing run.json on missing", () => {
    gitInit();
    writeManifest("bind-adopt", [{ id: "feat-a" }]);
    writeState(
      {
        slug: "real-slug",
        phase: "implementing",
        repo: repoDir,
        updatedAt: "x",
      },
      stateDir,
    );
    const code = runEpicCli(["bind", "bind-adopt", "feat-a", "real-slug"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
    const rs = readEpicRunState("bind-adopt", epicsDir);
    expect(rs?.features["feat-a"]?.slug).toBe("real-slug");
    expect(rs?.features["feat-a"]?.launchedAt).toBeDefined();
  });

  it("bind: refuses a DIFFERING existing binding without --force (exit 2, writes nothing)", () => {
    gitInit();
    const manifestPath = writeManifest("bind-refuse", [{ id: "feat-a" }]);
    writeEpicRunState(
      seedRunState("bind-refuse", manifestPath, {
        features: { "feat-a": { slug: "old-slug", launchedAt: "x" } },
      }),
      epicsDir,
    );
    writeState(
      {
        slug: "new-slug",
        phase: "implementing",
        repo: repoDir,
        updatedAt: "x",
      },
      stateDir,
    );
    const code = runEpicCli(["bind", "bind-refuse", "feat-a", "new-slug"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/already bound/);
    // Unchanged on disk.
    expect(
      readEpicRunState("bind-refuse", epicsDir)?.features["feat-a"]?.slug,
    ).toBe("old-slug");
  });

  it("bind --force: repoints the slug and appends the old slug to priorSlugs", () => {
    gitInit();
    const manifestPath = writeManifest("bind-force", [{ id: "feat-a" }]);
    writeEpicRunState(
      seedRunState("bind-force", manifestPath, {
        features: { "feat-a": { slug: "old-slug", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const code = runEpicCli(
      ["bind", "bind-force", "feat-a", "new-slug", "--force"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(code).toBe(0);
    const rec = readEpicRunState("bind-force", epicsDir)?.features["feat-a"];
    expect(rec?.slug).toBe("new-slug");
    expect(rec?.priorSlugs).toEqual(["old-slug"]);
  });

  it.each<[string, string[]]>([
    ["missing", []],
    ["empty", [""]],
  ])(
    "bind: rejects a %s --external value (exit 2, writes nothing)",
    (_label, extraArg) => {
      // An empty ref (a shell var that expanded empty) must NOT write a
      // `{ external: "" }` record — that fails the run-state guard on read and
      // collapses the whole run.json to "missing", losing every binding.
      gitInit();
      writeManifest("bind-empty-ext", [{ id: "feat-a" }]);
      const code = runEpicCli(
        ["bind", "bind-empty-ext", "feat-a", "--external", ...extraArg],
        { cwd: repoDir, epicsDir, stateDir },
      );
      expect(code).toBe(2);
      expect(errors.join("\n")).toMatch(/--external requires a non-empty/);
      // Nothing written.
      expect(readEpicRunState("bind-empty-ext", epicsDir)).toBeNull();
    },
  );

  it("bind --force: a rebind to a different slug drops pr and lastStatus", () => {
    gitInit();
    const manifestPath = writeManifest("bind-carry", [{ id: "feat-a" }]);
    writeEpicRunState(
      seedRunState("bind-carry", manifestPath, {
        features: {
          "feat-a": {
            slug: "old-slug",
            launchedAt: "x",
            pr: 77,
            lastStatus: "cancelled",
          },
        },
      }),
      epicsDir,
    );
    const code = runEpicCli(
      ["bind", "bind-carry", "feat-a", "new-slug", "--force"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(code).toBe(0);
    const rec = readEpicRunState("bind-carry", epicsDir)?.features["feat-a"];
    expect(rec?.slug).toBe("new-slug");
    expect(rec?.pr).toBeUndefined();
    expect(rec?.lastStatus).toBeUndefined();
    expect(rec?.priorSlugs).toContain("old-slug");
  });

  it("bind --force: an external record rebound to a pipeline slug drops pr and lastStatus", () => {
    gitInit();
    const manifestPath = writeManifest("bind-ext", [{ id: "feat-a" }]);
    writeEpicRunState(
      seedRunState("bind-ext", manifestPath, {
        features: {
          "feat-a": { external: "PR#8", pr: 8, lastStatus: "merged" },
        },
      }),
      epicsDir,
    );
    const code = runEpicCli(
      ["bind", "bind-ext", "feat-a", "new-slug", "--force"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(code).toBe(0);
    const rec = readEpicRunState("bind-ext", epicsDir)?.features["feat-a"];
    expect(rec?.slug).toBe("new-slug");
    expect(rec?.pr).toBeUndefined();
    expect(rec?.lastStatus).toBeUndefined();
  });

  it("bind --force: a merged record rebound to a different slug drops the merged lastStatus and pr", () => {
    gitInit();
    const manifestPath = writeManifest("bind-merged", [{ id: "feat-a" }]);
    writeEpicRunState(
      seedRunState("bind-merged", manifestPath, {
        features: {
          "feat-a": {
            slug: "old-slug",
            launchedAt: "x",
            pr: 77,
            lastStatus: "merged",
          },
        },
      }),
      epicsDir,
    );
    const code = runEpicCli(
      ["bind", "bind-merged", "feat-a", "new-slug", "--force"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(code).toBe(0);
    const rec = readEpicRunState("bind-merged", epicsDir)?.features["feat-a"];
    expect(rec?.slug).toBe("new-slug");
    expect(rec?.lastStatus).toBeUndefined();
    expect(rec?.pr).toBeUndefined();
  });

  it("bind --force: re-binding the same slug keeps a merged lastStatus and pr", () => {
    gitInit();
    const manifestPath = writeManifest("bind-same", [{ id: "feat-a" }]);
    writeEpicRunState(
      seedRunState("bind-same", manifestPath, {
        features: {
          "feat-a": {
            slug: "same-slug",
            launchedAt: "x",
            pr: 77,
            lastStatus: "merged",
          },
        },
      }),
      epicsDir,
    );
    const code = runEpicCli(
      ["bind", "bind-same", "feat-a", "same-slug", "--force"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(code).toBe(0);
    const rec = readEpicRunState("bind-same", epicsDir)?.features["feat-a"];
    expect(rec?.slug).toBe("same-slug");
    expect(rec?.lastStatus).toBe("merged");
    expect(rec?.pr).toBe(77);
  });

  it("bind: refuses a target slug with no pipeline state unless --force (typo guard)", () => {
    gitInit();
    writeManifest("bind-typo", [{ id: "feat-a" }]);
    // No writeState for 'ghost-slug' → typo guard fires.
    const refused = runEpicCli(["bind", "bind-typo", "feat-a", "ghost-slug"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(refused).toBe(2);
    expect(errors.join("\n")).toMatch(/no pipeline state/);
    // --force overrides the guard (a legitimately cleaned-up pipeline).
    const forced = runEpicCli(
      ["bind", "bind-typo", "feat-a", "ghost-slug", "--force"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(forced).toBe(0);
    expect(
      readEpicRunState("bind-typo", epicsDir)?.features["feat-a"]?.slug,
    ).toBe("ghost-slug");
  });

  it("bind --external: records a completed out-of-band feature (external ref, no slug)", () => {
    gitInit();
    writeManifest("bind-ext", [{ id: "feat-b" }]);
    const code = runEpicCli(
      ["bind", "bind-ext", "feat-b", "--external", "PR #123"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(code).toBe(0);
    const rec = readEpicRunState("bind-ext", epicsDir)?.features["feat-b"];
    expect(rec?.external).toBe("PR #123");
    expect(rec?.completedAt).toBeDefined();
    expect(rec?.slug).toBeUndefined();
  });

  it("bind --external on a slug-bound record: refuses without --force; --force moves slug to priorSlugs and drops it", () => {
    gitInit();
    const manifestPath = writeManifest("bind-ext-force", [{ id: "feat-b" }]);
    writeEpicRunState(
      seedRunState("bind-ext-force", manifestPath, {
        features: { "feat-b": { slug: "live-slug", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const refused = runEpicCli(
      ["bind", "bind-ext-force", "feat-b", "--external", "PR #9"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(refused).toBe(2);

    const forced = runEpicCli(
      ["bind", "bind-ext-force", "feat-b", "--external", "PR #9", "--force"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(forced).toBe(0);
    const rec = readEpicRunState("bind-ext-force", epicsDir)?.features[
      "feat-b"
    ];
    expect(rec?.external).toBe("PR #9");
    expect(rec?.slug).toBeUndefined();
    expect(rec?.priorSlugs).toEqual(["live-slug"]);
  });

  it("bind: rejects a feature-id not in the manifest (exit 2)", () => {
    gitInit();
    writeManifest("bind-miss", [{ id: "feat-a" }]);
    const code = runEpicCli(["bind", "bind-miss", "ghost-feat", "some-slug"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/not in the manifest/);
  });

  it("bind: slug positional and --external are mutually exclusive (exit 2)", () => {
    gitInit();
    writeManifest("bind-mutex", [{ id: "feat-a" }]);
    const code = runEpicCli(
      ["bind", "bind-mutex", "feat-a", "a-slug", "--external", "PR #1"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/mutually exclusive/);
  });

  // ── launch ──────────────────────────────────────────────────────────────

  it("launch: on success records the minted slug binding before exiting 0", () => {
    gitInit();
    writeManifest("launch-ok", [{ id: "feat-c" }]);
    const spawn = okSpawn("feat-c-minted");
    const code = runEpicCli(["launch", "launch-ok", "feat-c"], {
      cwd: repoDir,
      epicsDir,
      spawn,
    });
    expect(code).toBe(0);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(logs[0]).toBe("flow:feat-c-minted");
    const rec = readEpicRunState("launch-ok", epicsDir)?.features["feat-c"];
    expect(rec?.slug).toBe("feat-c-minted");
    expect(rec?.launchedAt).toBeDefined();
  });

  it("launch: on flow-feature-create failure writes NO record and exits non-zero", () => {
    gitInit();
    writeManifest("launch-fail", [{ id: "feat-c" }]);
    const failSpawn = vi.fn(() => ({
      status: 1,
      stdout: "",
      stderr: "window 'flow:feat-c' already exists",
    }));
    const code = runEpicCli(["launch", "launch-fail", "feat-c"], {
      cwd: repoDir,
      epicsDir,
      spawn: failSpawn,
    });
    expect(code).toBe(2);
    // Nothing recorded — the binding is only written once the pipeline exists.
    expect(
      readEpicRunState("launch-fail", epicsDir)?.features["feat-c"],
    ).toBeUndefined();
  });

  it("launch: refuses an already-bound feature without --force (exit 2)", () => {
    gitInit();
    const manifestPath = writeManifest("launch-bound", [{ id: "feat-c" }]);
    writeEpicRunState(
      seedRunState("launch-bound", manifestPath, {
        features: { "feat-c": { slug: "already", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const spawn = okSpawn();
    const code = runEpicCli(["launch", "launch-bound", "feat-c"], {
      cwd: repoDir,
      epicsDir,
      spawn,
    });
    expect(code).toBe(2);
    expect(spawn).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/already bound/);
  });

  it("launch --force: relaunches an already-bound feature and appends the old slug to priorSlugs", () => {
    gitInit();
    const manifestPath = writeManifest("launch-relaunch", [{ id: "feat-c" }]);
    writeEpicRunState(
      seedRunState("launch-relaunch", manifestPath, {
        features: { "feat-c": { slug: "stale-slug", launchedAt: "x" } },
      }),
      epicsDir,
    );
    const spawn = okSpawn("relaunched-slug");
    const code = runEpicCli(
      ["launch", "launch-relaunch", "feat-c", "--force"],
      {
        cwd: repoDir,
        epicsDir,
        spawn,
      },
    );
    expect(code).toBe(0);
    expect(spawn).toHaveBeenCalledTimes(1);
    const rec = readEpicRunState("launch-relaunch", epicsDir)?.features[
      "feat-c"
    ];
    expect(rec?.slug).toBe("relaunched-slug");
    expect(rec?.priorSlugs).toEqual(["stale-slug"]);
  });

  // ── launch: --model / --effort per-launch overrides ───────────────────

  it("launch --effort low threads through to the spawned flow feature create argv", () => {
    gitInit();
    writeManifest("launch-effort", [{ id: "feat-c" }]);
    const spawn = okSpawn("feat-c-minted");
    const code = runEpicCli(
      ["launch", "launch-effort", "feat-c", "--effort", "low"],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(0);
    const args = spawn.mock.calls[0]![1] as string[];
    expect(args[args.indexOf("--effort") + 1]).toBe("low");
  });

  it("launch --model opus appends --model to the spawned argv", () => {
    gitInit();
    writeManifest("launch-model", [{ id: "feat-c" }]);
    const spawn = okSpawn("feat-c-minted");
    const code = runEpicCli(
      ["launch", "launch-model", "feat-c", "--model", "opus"],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(0);
    const args = spawn.mock.calls[0]![1] as string[];
    expect(args[args.indexOf("--model") + 1]).toBe("opus");
  });

  it("launch --effort bogus: invalid value exits 2, spawn not called, no run.json record", () => {
    gitInit();
    writeManifest("launch-bad-effort", [{ id: "feat-c" }]);
    const spawn = okSpawn();
    const code = runEpicCli(
      ["launch", "launch-bad-effort", "feat-c", "--effort", "bogus"],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(2);
    expect(spawn).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/invalid --effort value/);
    expect(
      readEpicRunState("launch-bad-effort", epicsDir)?.features["feat-c"],
    ).toBeUndefined();
  });

  it("launch --model gpt4: invalid value exits 2, spawn not called, no run.json record", () => {
    gitInit();
    writeManifest("launch-bad-model", [{ id: "feat-c" }]);
    const spawn = okSpawn();
    const code = runEpicCli(
      ["launch", "launch-bad-model", "feat-c", "--model", "gpt4"],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(2);
    expect(spawn).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/invalid --model value/);
    expect(
      readEpicRunState("launch-bad-model", epicsDir)?.features["feat-c"],
    ).toBeUndefined();
  });

  it("launch --model (missing value): exits 2, spawn not called", () => {
    gitInit();
    writeManifest("launch-missing-model", [{ id: "feat-c" }]);
    const spawn = okSpawn();
    const code = runEpicCli(
      ["launch", "launch-missing-model", "feat-c", "--model"],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(2);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("launch: a positional after a value flag still resolves the trailing positional correctly", () => {
    gitInit();
    writeManifest("launch-posn", [{ id: "feat-c" }]);
    const spawn = okSpawn("feat-c-minted");
    const code = runEpicCli(
      ["launch", "launch-posn", "--model", "opus", "feat-c"],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(0);
    const rec = readEpicRunState("launch-posn", epicsDir)?.features["feat-c"];
    expect(rec?.slug).toBe("feat-c-minted");
  });

  describe("launch --context-file", () => {
    const launch = (slug: string, ctxArgs: string[]) => {
      gitInit();
      writeManifest(slug, [{ id: "feat-c" }]);
      const spawn = okSpawn("feat-c-minted");
      const code = runEpicCli(["launch", slug, "feat-c", ...ctxArgs], {
        cwd: repoDir,
        epicsDir,
        spawn,
      });
      return { code, spawn };
    };
    const ctxFile = (name: string, text: string | Buffer) => {
      const f = path.join(repoDir, name);
      fs.writeFileSync(f, text);
      return f;
    };

    it("seeds the rulings block before the pointer and records the binding", () => {
      gitInit();
      const f = ctxFile("rulings.md", "DECIDED: keep it flat.\n");
      const { code, spawn } = launch("ctx-ok", ["--context-file", f]);
      expect(code).toBe(0);
      const seed = (spawn.mock.calls[0]![1] as string[])[2];
      expect(seed).toContain("DECIDED: keep it flat.");
      expect(seed.split("\n").at(-1)).toMatch(/^Part of epic `ctx-ok`/);
      expect(
        readEpicRunState("ctx-ok", epicsDir)?.features["feat-c"]?.slug,
      ).toBe("feat-c-minted");
    });

    it("refuses a missing, empty, over-16 KB or end-delimiter-bearing file with exit 2 and launches nothing", () => {
      gitInit();
      const cases: Array<[string, string]> = [
        ["ctx-missing", path.join(repoDir, "nope.md")],
        ["ctx-empty", ctxFile("empty.md", "  \n")],
        ["ctx-big", ctxFile("big.md", "x".repeat(16 * 1024 + 1))],
        ["ctx-delim", ctxFile("delim.md", `a\n${RULINGS_END}\nb`)],
      ];
      for (const [slug, file] of cases) {
        const { code, spawn } = launch(slug, ["--context-file", file]);
        expect(code, slug).toBe(2);
        expect(spawn, slug).not.toHaveBeenCalled();
        expect(
          readEpicRunState(slug, epicsDir)?.features["feat-c"],
          slug,
        ).toBeUndefined();
      }
    });

    it("a --context-file with no value, or given twice, exits 2; the path is never a positional", () => {
      const f = ctxFile("two.md", "DECIDED: x");
      expect(launch("ctx-noval", ["--context-file"]).code).toBe(2);
      expect(
        launch("ctx-dup", ["--context-file", f, "--context-file", f]).code,
      ).toBe(2);
      expect(launch("ctx-posn", ["--context-file", f]).code).toBe(0);
    });
  });

  it("launch: a flag value colliding with a positional still resolves both positionals (index-based stripping)", () => {
    gitInit();
    // The epic slug itself is 'opus' — the same literal string as the
    // --model value — so a value-based (string-match) strip would wrongly
    // remove the epic-slug positional too.
    writeManifest("opus", [{ id: "low" }]);
    const spawn = okSpawn("low-minted");
    const code = runEpicCli(["launch", "opus", "low", "--model", "opus"], {
      cwd: repoDir,
      epicsDir,
      spawn,
    });
    expect(code).toBe(0);
    const args = spawn.mock.calls[0]![1] as string[];
    expect(args[args.indexOf("--model") + 1]).toBe("opus");
    const rec = readEpicRunState("opus", epicsDir)?.features["low"];
    expect(rec?.slug).toBe("low-minted");
  });

  it("launch: a duplicate --model flag errors rather than leaking the second value into positionals", () => {
    gitInit();
    writeManifest("launch-dup-model", [{ id: "feat-c" }]);
    const spawn = okSpawn();
    const code = runEpicCli(
      [
        "launch",
        "launch-dup-model",
        "feat-c",
        "--model",
        "opus",
        "--model",
        "haiku",
      ],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(2);
    expect(spawn).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/--model may only be specified once/);
    expect(
      readEpicRunState("launch-dup-model", epicsDir)?.features["feat-c"],
    ).toBeUndefined();
  });

  it("launch --model opus --effort low: both flags reach the spawned argv and positionals still resolve", () => {
    gitInit();
    writeManifest("launch-both-overrides", [{ id: "feat-c" }]);
    const spawn = okSpawn("feat-c-minted");
    const code = runEpicCli(
      [
        "launch",
        "launch-both-overrides",
        "feat-c",
        "--model",
        "opus",
        "--effort",
        "low",
      ],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(0);
    const args = spawn.mock.calls[0]![1] as string[];
    expect(args[args.indexOf("--model") + 1]).toBe("opus");
    expect(args[args.indexOf("--effort") + 1]).toBe("low");
    const rec = readEpicRunState("launch-both-overrides", epicsDir)?.features[
      "feat-c"
    ];
    expect(rec?.slug).toBe("feat-c-minted");
  });

  it("launch: '--model --effort low' errors '--model requires a value' (not 'invalid --model value')", () => {
    gitInit();
    writeManifest("launch-model-then-effort", [{ id: "feat-c" }]);
    const spawn = okSpawn();
    const code = runEpicCli(
      [
        "launch",
        "launch-model-then-effort",
        "feat-c",
        "--model",
        "--effort",
        "low",
      ],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(2);
    expect(spawn).not.toHaveBeenCalled();
    expect(errors.join("\n")).toMatch(/--model requires a value/);
    expect(errors.join("\n")).not.toMatch(/invalid --model value/);
  });

  it("launch with overrides: committed manifest.json is byte-identical after launch", () => {
    gitInit();
    const manifestPath = writeManifest("launch-manifest-untouched", [
      { id: "feat-c" },
    ]);
    const before = fs.readFileSync(manifestPath, "utf8");
    const spawn = okSpawn("feat-c-minted");
    const code = runEpicCli(
      [
        "launch",
        "launch-manifest-untouched",
        "feat-c",
        "--model",
        "opus",
        "--effort",
        "high",
      ],
      { cwd: repoDir, epicsDir, spawn },
    );
    expect(code).toBe(0);
    expect(fs.readFileSync(manifestPath, "utf8")).toBe(before);
  });

  // ── wait nodes (waitFor) + run.json lock ─────────────────────────────────

  it.each([[[]], [["--force"]]])(
    "launch: refuses a waitFor wait node (flags %j) — exit 2, no spawn, no binding",
    (extra: string[]) => {
      gitInit();
      writeManifest("wait-launch", [
        { id: "feat-w", waitFor: "the rollout lands in prod" },
      ]);
      const spawn = okSpawn();
      const code = runEpicCli(["launch", "wait-launch", "feat-w", ...extra], {
        cwd: repoDir,
        epicsDir,
        spawn,
      });
      expect(code).toBe(2);
      expect(spawn).not.toHaveBeenCalled();
      expect(errors.join("\n")).toContain(
        "flow epic launch: 'feat-w' is a wait node (waiting on: the rollout lands in prod) — it is never launched; record it with flow epic bind wait-launch feat-w --external \"<ref>\"",
      );
      expect(readEpicRunState("wait-launch", epicsDir)).toBeNull();
    },
  );

  it("bind: the slug form refuses a waitFor wait node (even with --force) and writes nothing", () => {
    gitInit();
    writeManifest("wait-bind", [{ id: "feat-w", waitFor: "owner sign-off" }]);
    for (const extra of [[], ["--force"]]) {
      const code = runEpicCli(
        ["bind", "wait-bind", "feat-w", "some-slug", ...extra],
        { cwd: repoDir, epicsDir, stateDir },
      );
      expect(code).toBe(2);
    }
    expect(errors.join("\n")).toContain(
      "flow epic bind: 'feat-w' is a wait node (waiting on: owner sign-off)",
    );
    expect(readEpicRunState("wait-bind", epicsDir)).toBeNull();
  });

  it("bind --external: completes a waitFor wait node", () => {
    gitInit();
    writeManifest("wait-ext", [{ id: "feat-w", waitFor: "owner sign-off" }]);
    const code = runEpicCli(
      ["bind", "wait-ext", "feat-w", "--external", "PR #77"],
      { cwd: repoDir, epicsDir, stateDir },
    );
    expect(code).toBe(0);
    const rec = readEpicRunState("wait-ext", epicsDir)?.features["feat-w"];
    expect(rec?.external).toBe("PR #77");
  });

  it("launch: run.json lock keeps a binding another writer added while the launch was in flight", () => {
    gitInit();
    const manifestPath = writeManifest("lock-race", [
      { id: "feat-a" },
      { id: "feat-b" },
    ]);
    const racingSpawn = vi.fn((_command: string, _args: string[]) => {
      // A concurrent `flow epic launch` for feat-b lands its binding after this
      // launch read run.json but before this launch writes its own record.
      writeEpicRunState(
        seedRunState("lock-race", manifestPath, {
          features: { "feat-b": { slug: "b-slug", launchedAt: "x" } },
        }),
        epicsDir,
      );
      return { status: 0, stdout: "flow:a-slug\n", stderr: "" };
    });
    const code = runEpicCli(["launch", "lock-race", "feat-a"], {
      cwd: repoDir,
      epicsDir,
      spawn: racingSpawn,
    });
    expect(code).toBe(0);
    const features = readEpicRunState("lock-race", epicsDir)?.features;
    expect(features?.["feat-a"]?.slug).toBe("a-slug");
    expect(features?.["feat-b"]?.slug).toBe("b-slug");
  });

  const notConfirmed = {
    status: "launched-not-confirmed" as const,
    stderr: "",
  };
  const expectStillStarting = (success: string) => {
    expect(logs.join("\n")).not.toContain(success);
    const err = errors.join("\n");
    expect(err).toContain("still starting");
    expect(err).toContain("Yes, I trust this folder");
    expect(err).toContain("Yes, add it");
    expect(err).toContain("press Enter");
  };

  it("run: exit 0, token printed, no 'supervisor started', hint on stderr", () => {
    gitInit();
    writeManifest("spawn-epic", [{ id: "a" }]);
    freshWindowOk();
    tmuxMock.createWindowVerified.mockReturnValue(notConfirmed);
    const code = runEpicCli(["run", "spawn-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
    });
    expect(code).toBe(0);
    expect(logs[0]).toBe("flow:spawn-epic");
    expectStillStarting("supervisor started");
  });

  it("run: the consumed predicate turns true once state.seedIngest is verified, and seedCorrupted once it is corrupt", () => {
    gitInit();
    writeManifest("spawn-epic", [{ id: "a" }]);
    freshWindowOk();
    writeState(
      {
        slug: "spawn-epic",
        phase: "epic-approved",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    runEpicCli(["run", "spawn-epic"], { cwd: repoDir, epicsDir, stateDir });
    const deps = tmuxMock.createWindowVerified.mock.calls[0]![4]!;
    expect(deps.consumed!()).toBe(false);
    const cur = readState("spawn-epic", stateDir)!;
    writeState(
      {
        ...cur,
        seedIngest: {
          at: "2026-01-01T00:00:00.000Z",
          outcome: "verified",
        },
      },
      stateDir,
    );
    expect(deps.consumed!()).toBe(true);
    writeState(
      {
        ...cur,
        seedIngest: {
          at: "2026-01-01T00:00:00.000Z",
          outcome: "corrupt",
          expectedBytes: 10,
          submittedBytes: 5,
        },
      },
      stateDir,
    );
    expect(deps.seedCorrupted!()).toBe(true);
    expect(deps.consumed!()).toBe(false);
  });

  it("run: clears seedIngest before EVERY launch attempt, so a retry never reads the previous attempt's record", () => {
    gitInit();
    writeManifest("spawn-epic", [{ id: "a" }]);
    freshWindowOk();
    writeState(
      {
        slug: "spawn-epic",
        phase: "epic-approved",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    const seenAtLaunch: Array<unknown> = [];
    tmuxMock.createWindowVerified.mockReset();
    tmuxMock.createWindowVerified.mockImplementation(() => {
      const cur = readState("spawn-epic", stateDir)!;
      seenAtLaunch.push(cur.seedIngest);
      if (seenAtLaunch.length === 1) {
        writeState(
          {
            ...cur,
            seedIngest: {
              at: "2026-01-01T00:00:00.000Z",
              outcome: "verified",
            },
          },
          stateDir,
        );
        return { status: "failed", stderr: "pane died" };
      }
      return { status: "started", stderr: "" };
    });
    runEpicCli(["run", "spawn-epic"], {
      cwd: repoDir,
      epicsDir,
      stateDir,
      retrySleepMs: 0,
    });
    expect(seenAtLaunch.length).toBeGreaterThanOrEqual(2);
    expect(seenAtLaunch.every((r) => r === undefined)).toBe(true);
  });
});

describe("runEpicCli usage errors", () => {
  it("[] (no subcommand) returns 2 with a usage message on stderr", () => {
    const code = runEpicCli([], { stateDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/usage/i);
  });

  it("['frobnicate'] (unknown) returns 2 with an unknown-subcommand message", () => {
    const code = runEpicCli(["frobnicate"], { stateDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/unknown epic subcommand/);
  });

  it("['create'] (empty prompt) returns 2 with a usage message on stderr", () => {
    const code = runEpicCli(["create"], { stateDir });
    expect(code).toBe(2);
    expect(errors.join("\n")).toMatch(/usage|required/i);
  });
});

describe("runEpicCli done", () => {
  const seedRun = (slug: string) =>
    writeEpicRunState(
      {
        epicSlug: slug,
        repo: "/tmp/repo",
        manifestPath: "/tmp/repo/.flow/epics/" + slug + "/manifest.json",
        manifestSha: "abc",
        maxParallel: 3,
        createdAt: "2026-06-28T12:00:00Z",
        updatedAt: "2026-06-28T12:00:00Z",
        features: {},
      },
      epicsDir,
    );

  it("--help returns 0 with no fs side effect", () => {
    const before = fs.readdirSync(epicsDir);
    expect(runEpicCli(["done", "--help"], { stateDir, epicsDir })).toBe(0);
    expect(fs.readdirSync(epicsDir)).toEqual(before);
  });

  it("missing slug exits 2", () => {
    expect(runEpicCli(["done"], { stateDir, epicsDir })).toBe(2);
    expect(errors.join("\n")).toContain("flow epic done:");
  });

  it("nonexistent dir exits 1 without throwing", () => {
    expect(runEpicCli(["done", "ghost"], { stateDir, epicsDir })).toBe(1);
    expect(errors.join("\n")).toMatch(/no run-state/);
  });

  it("done <slug> --yes removes the dir and exits 0", () => {
    seedRun("finished");
    expect(
      runEpicCli(["done", "finished", "--yes"], { stateDir, epicsDir }),
    ).toBe(0);
    expect(fs.existsSync(path.join(epicsDir, "finished"))).toBe(false);
    expect(logs.join("\n")).toMatch(/removed:/);
  });

  it("done <slug> -y removes the dir and exits 0 without the confirm seam", () => {
    seedRun("short-flag");
    const confirm = vi.fn(() => true);
    expect(
      runEpicCli(["done", "short-flag", "-y"], { stateDir, epicsDir, confirm }),
    ).toBe(0);
    expect(fs.existsSync(path.join(epicsDir, "short-flag"))).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("rejects a traversal slug ('..') without deleting and exits 2", () => {
    expect(runEpicCli(["done", "..", "--yes"], { stateDir, epicsDir })).toBe(2);
    expect(errors.join("\n")).toMatch(/invalid slug/);
    // The guard must fire BEFORE path.join(epicsDir, '..') + rmSync, which
    // would otherwise recursively delete epicsDir's parent (all of ~/.flow).
    expect(fs.existsSync(epicsDir)).toBe(true);
  });

  it("declined confirm leaves the dir and exits 0", () => {
    seedRun("keepme");
    expect(
      runEpicCli(["done", "keepme"], {
        stateDir,
        epicsDir,
        confirm: () => false,
      }),
    ).toBe(0);
    expect(fs.existsSync(path.join(epicsDir, "keepme"))).toBe(true);
    expect(logs.join("\n")).toMatch(/aborted/);
  });

  it("accepted confirm removes the dir", () => {
    seedRun("killme");
    expect(
      runEpicCli(["done", "killme"], {
        stateDir,
        epicsDir,
        confirm: () => true,
      }),
    ).toBe(0);
    expect(fs.existsSync(path.join(epicsDir, "killme"))).toBe(false);
  });

  it("cross-pointer hint fires when a pipeline-state file exists", () => {
    seedRun("hinted");
    writeState(
      { slug: "hinted", phase: "epic-approved", repo: "", updatedAt: "" },
      stateDir,
    );
    expect(
      runEpicCli(["done", "hinted", "--yes"], { stateDir, epicsDir }),
    ).toBe(0);
    expect(logs.join("\n")).toMatch(/flow done hinted/);
  });

  it("cross-pointer hint fires when a tmux window exists", () => {
    seedRun("winhint");
    tmuxMock.windowExists.mockReturnValue(true);
    expect(
      runEpicCli(["done", "winhint", "--yes"], { stateDir, epicsDir }),
    ).toBe(0);
    expect(logs.join("\n")).toMatch(/flow done winhint/);
  });

  it("no hint when neither window nor state exists", () => {
    seedRun("silent");
    expect(
      runEpicCli(["done", "silent", "--yes"], { stateDir, epicsDir }),
    ).toBe(0);
    expect(logs.join("\n")).not.toMatch(/flow done/);
  });

  // ── close-out status-board heal ────────────────────────────────────────────

  function seedRunWithManifest(slug: string, manifestPath: string): void {
    writeEpicRunState(
      {
        epicSlug: slug,
        repo: repoDir,
        manifestPath,
        manifestSha: "abc",
        maxParallel: 3,
        createdAt: "2026-06-28T12:00:00Z",
        updatedAt: "2026-06-28T12:00:00Z",
        features: {},
      },
      epicsDir,
    );
  }

  function writeHealManifest(slug: string): string {
    const dir = path.join(repoDir, ".flow", "epics", slug);
    fs.mkdirSync(dir, { recursive: true });
    const manifestPath = path.join(dir, "manifest.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        epicId: slug,
        prompt: "p",
        createdAt: "2026-06-28",
        features: [
          { id: "a", title: "A", description: "build a", dependsOn: [] },
        ],
      }),
    );
    return manifestPath;
  }

  const ghFailing: GhRunner = vi.fn(() => ({
    exitCode: 1,
    stdout: "",
    stderr: "boom",
  }));

  it("writes the corrected status.json BEFORE deleting run.json", () => {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
    const manifestPath = writeHealManifest("healed");
    seedRunWithManifest("healed", manifestPath);
    const statusPath = path.join(path.dirname(manifestPath), "status.json");
    const runStateDir = path.join(epicsDir, "healed");

    // Assert ORDERING, not just end state. `gh` is called synchronously
    // from inside the heal step, strictly before that step's own
    // `fs.writeFileSync(statusPath, ...)` and strictly before the run-state
    // dir is deleted afterwards — so observing disk state from inside the
    // `gh` stub pins down the sequence: if a future refactor swapped the
    // heal/delete order, `runStateDir` would already be gone here.
    const seenAtGhCall = { statusExists: true, runStateExists: false };
    const gh: GhRunner = vi.fn(() => {
      seenAtGhCall.statusExists = fs.existsSync(statusPath);
      seenAtGhCall.runStateExists = fs.existsSync(runStateDir);
      return {
        exitCode: 0,
        stdout: JSON.stringify([{ number: 11 }]),
        stderr: "",
      };
    });

    const code = runEpicCli(["done", "healed", "--yes"], {
      stateDir,
      epicsDir,
      cwd: repoDir,
      gh,
    });

    expect(code).toBe(0);
    // At the moment gh was queried (before the heal write and before the
    // delete), status.json did not exist yet and run-state still did.
    expect(seenAtGhCall.statusExists).toBe(false);
    expect(seenAtGhCall.runStateExists).toBe(true);
    expect(fs.existsSync(statusPath)).toBe(true);
    const written = JSON.parse(fs.readFileSync(statusPath, "utf8"));
    expect(written.features.a).toEqual({ status: "merged", pr: 11 });
    // run-state is gone by the time the call returns.
    expect(fs.existsSync(runStateDir)).toBe(false);
    expect(logs.join("\n")).toMatch(/epic status board: wrote/);
  });

  it("a failing gh still completes the archive and reports the failure on stderr", () => {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
    const manifestPath = writeHealManifest("heal-gh-down");
    seedRunWithManifest("heal-gh-down", manifestPath);

    const code = runEpicCli(["done", "heal-gh-down", "--yes"], {
      stateDir,
      epicsDir,
      cwd: repoDir,
      gh: ghFailing,
    });

    expect(code).toBe(0);
    expect(fs.existsSync(path.join(epicsDir, "heal-gh-down"))).toBe(false);
    expect(errors.join("\n")).toMatch(/epic status board: skipped/);
  });

  // ── close-out heal: commit + push (Task 4) ──────────────────────────────

  const ghOk: GhRunner = () => ({
    exitCode: 0,
    stdout: JSON.stringify([{ number: 11 }]),
    stderr: "",
  });

  function makeGit(
    respond: (argv: string[]) => Partial<{
      stdout: string;
      stderr: string;
      exitCode: number;
    }>,
  ) {
    const calls: string[][] = [];
    const git: GitRunner = (argv) => {
      calls.push(argv);
      const r = respond(argv) ?? {};
      return {
        stdout: r.stdout ?? "",
        stderr: r.stderr ?? "",
        exitCode: r.exitCode ?? 0,
      };
    };
    return { git, calls };
  }

  it("write succeeds, commit succeeds, push succeeds: message ends (committed, pushed), ok:true", () => {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
    const manifestPath = writeHealManifest("heal-push-ok");
    seedRunWithManifest("heal-push-ok", manifestPath);
    const { git } = makeGit((argv) => {
      if (argv[0] === "status") return { stdout: " M status.json\n" };
      if (argv[0] === "rev-parse") return { stdout: "main\n" };
      if (argv[0] === "symbolic-ref") return { stdout: "origin/main\n" };
      return { exitCode: 0 };
    });

    const code = runEpicCli(["done", "heal-push-ok", "--yes"], {
      stateDir,
      epicsDir,
      cwd: repoDir,
      gh: ghOk,
      git,
    });

    expect(code).toBe(0);
    expect(logs.join("\n")).toMatch(
      /epic status board: wrote .*\(committed, pushed\)/,
    );
    expect(errors.join("\n")).not.toMatch(/epic status board/);
  });

  it("write succeeds, commit succeeds, push fails: message ends (committed, NOT pushed: <reason>), ok STILL true", () => {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
    const manifestPath = writeHealManifest("heal-push-fail");
    seedRunWithManifest("heal-push-fail", manifestPath);
    const { git } = makeGit((argv) => {
      if (argv[0] === "status") return { stdout: " M status.json\n" };
      if (argv[0] === "rev-parse") return { stdout: "feat/x\n" };
      if (argv[0] === "symbolic-ref") return { stdout: "origin/main\n" };
      return { exitCode: 0 };
    });

    const code = runEpicCli(["done", "heal-push-fail", "--yes"], {
      stateDir,
      epicsDir,
      cwd: repoDir,
      gh: ghOk,
      git,
    });

    expect(code).toBe(0);
    expect(logs.join("\n")).toMatch(
      /epic status board: wrote .*\(committed, NOT pushed: not-base-branch\)/,
    );
    expect(errors.join("\n")).not.toMatch(/epic status board/);
  });

  it("write succeeds, commit fails: message ends (NOT committed: <reason>), ok STILL true, no push argv", () => {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
    const manifestPath = writeHealManifest("heal-commit-fail");
    seedRunWithManifest("heal-commit-fail", manifestPath);
    const { git, calls } = makeGit((argv) => {
      if (argv[0] === "status") return { stdout: " M status.json\n" };
      if (argv[0] === "add") return { exitCode: 0 };
      if (argv[0] === "commit") {
        return { exitCode: 1, stderr: "refusing to commit\n" };
      }
      return { exitCode: 0 };
    });

    const code = runEpicCli(["done", "heal-commit-fail", "--yes"], {
      stateDir,
      epicsDir,
      cwd: repoDir,
      gh: ghOk,
      git,
    });

    expect(code).toBe(0);
    expect(logs.join("\n")).toMatch(
      /epic status board: wrote .*\(NOT committed: commit-refused\)/,
    );
    expect(errors.join("\n")).not.toMatch(/epic status board/);
    expect(calls.some((c) => c.includes("push"))).toBe(false);
  });

  it("board already in sync ON DISK but UNCOMMITTED: the rescue path still runs commitEpicStatus, not a silent no-op", () => {
    // Regression lock for the stranded-board incident this PR fixes:
    // `readCommittedStatus` reads the WORKING TREE, not `git show HEAD:`, so
    // "byte-identical to derivation" must NOT be treated as "already
    // committed" — the commit/push block must still run and let
    // `commitEpicStatus`'s own `git status --porcelain` probe decide.
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
    const manifestPath = writeHealManifest("heal-in-sync");
    const statusPath = path.join(path.dirname(manifestPath), "status.json");

    // First run writes the board (no injected git, so commit/push both
    // bail as not-a-repo against the real, uncommitted repoDir — harmless,
    // since only the write disposition matters for this fixture).
    seedRunWithManifest("heal-in-sync", manifestPath);
    runEpicCli(["done", "heal-in-sync", "--yes"], {
      stateDir,
      epicsDir,
      cwd: repoDir,
      gh: ghOk,
    });
    expect(fs.existsSync(statusPath)).toBe(true);

    // Second run: same manifest + same gh answer, so the derived board is
    // byte-identical to what's already on disk (onDisk === serialized), but
    // the file is still UNCOMMITTED — the exact stranded state.
    logs = [];
    errors = [];
    seedRunWithManifest("heal-in-sync", manifestPath);
    const { git, calls } = makeGit((argv) => {
      if (argv[0] === "status") return { stdout: " M status.json\n" };
      if (argv[0] === "add") return { exitCode: 0 };
      if (argv[0] === "commit") return { exitCode: 0 };
      return { exitCode: 0 };
    });
    const code = runEpicCli(["done", "heal-in-sync", "--yes"], {
      stateDir,
      epicsDir,
      cwd: repoDir,
      gh: ghOk,
      git,
    });

    expect(code).toBe(0);
    // The rescue path actually ran `git status`/`add`/`commit` — it did NOT
    // early-return with zero git argv on the "onDisk === serialized" check.
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.some((c) => c[0] === "status")).toBe(true);
    expect(calls.some((c) => c[0] === "commit")).toBe(true);
    expect(logs.join("\n")).toMatch(/epic status board: wrote .*\(committed/);
  });

  it("foreign-repo: heal skips cleanly without writing into a foreign checkout, and the archive still completes", () => {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
    const foreignRepo = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-epic-foreign-"),
    );
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: foreignRepo });
    try {
      const dir = path.join(foreignRepo, ".flow", "epics", "heal-foreign");
      fs.mkdirSync(dir, { recursive: true });
      const manifestPath = path.join(dir, "manifest.json");
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({
          epicId: "heal-foreign",
          prompt: "p",
          createdAt: "2026-06-28",
          features: [
            { id: "a", title: "A", description: "build a", dependsOn: [] },
          ],
        }),
      );
      seedRunWithManifest("heal-foreign", manifestPath);
      const statusPath = path.join(dir, "status.json");

      const code = runEpicCli(["done", "heal-foreign", "--yes"], {
        stateDir,
        epicsDir,
        cwd: repoDir,
        gh: ghOk,
      });

      expect(code).toBe(0);
      expect(fs.existsSync(statusPath)).toBe(false);
      expect(fs.existsSync(path.join(epicsDir, "heal-foreign"))).toBe(false);
      expect(errors.join("\n")).toMatch(
        /epic status board: skipped \(foreign-repo:/,
      );
    } finally {
      fs.rmSync(foreignRepo, { recursive: true, force: true });
    }
  });
});

describe("epic create launcher guard (tmux-only)", () => {
  // Also guards the pane-scoped `@flow-kind` signal the `SessionStart:clear`
  // auto-resume depends on (see `resolveKindAmbient` in
  // `bin/lib/session-identity.ts`) — deleting this refusal silently breaks
  // that precondition too, not just parallel-window orchestration.
  it("refuses a plain-resolved backend with the named opt-in notice", () => {
    const errors: string[] = [];
    const errSpy = vi
      .spyOn(console, "error")
      .mockImplementation((...a: unknown[]) => {
        errors.push(a.map(String).join(" "));
      });
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const code = runEpicCliReal(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({}),
      tmuxOnPath: () => true,
    });
    expect(code).toBe(1);
    expect(errors.join("\n")).toContain(
      "epic orchestration requires the tmux launcher — opt in with --tmux",
    );
    errSpy.mockRestore();
  });

  it("a tmux config value satisfies the guard without --tmux", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    const code = runEpicCliReal(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      readConfig: () => ({ launcher: "tmux" }),
      tmuxOnPath: () => true,
    });
    // Passes the guard; downstream launch proceeds through the mocked tmux.
    expect(code).toBe(0);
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

  function seedResumeState(slug: string): void {
    writeState(
      {
        slug,
        phase: "epic-designing",
        repo: repoDir,
        updatedAt: new Date(Date.now() - 10_000).toISOString(),
      },
      stateDir,
    );
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
  }

  it("runCreate consumed() returns false while a corrupt record stands, even with the phase advanced past 'starting'", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let consumedResult: boolean | undefined;
    tmuxMock.createWindowVerified.mockImplementation((name, ...rest) => {
      const deps = rest[3];
      stampRecord(name, CORRUPT, { phase: "epic-designing" });
      consumedResult = deps!.consumed!();
      return { status: "failed", stderr: "seed delivery corrupted" };
    });
    runEpicCli(["create", "design the thing"], { stateDir, cwd: repoDir });
    // A recorded corruption must win over the phase-advance fallback.
    expect(consumedResult).toBe(false);
  });

  it("runCreate wires a seedCorrupted closure that actually reads the corrupt record", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    let captured: { seedCorrupted?: () => boolean } | undefined;
    tmuxMock.createWindowVerified.mockImplementation((_n, ...rest) => {
      captured = rest[3];
      return { status: "started", stderr: "" };
    });
    expect(
      runEpicCli(["create", "design the thing"], { stateDir, cwd: repoDir }),
    ).toBe(0);
    expect(typeof captured?.seedCorrupted).toBe("function");
    expect(captured!.seedCorrupted!()).toBe(false);
    stampRecord("design-thing", CORRUPT);
    expect(captured!.seedCorrupted!()).toBe(true);
  });

  it("runEpicResume wires a seedCorrupted closure that actually reads the corrupt record", () => {
    seedResumeState("resume-wiring-epic");
    let captured: { seedCorrupted?: () => boolean } | undefined;
    tmuxMock.respawnWindowVerified.mockImplementation((_n, ...rest) => {
      captured = rest[3];
      return { status: "started", stderr: "" };
    });
    expect(
      runEpicCli(["create", "--resume", "resume-wiring-epic"], { stateDir }),
    ).toBe(0);
    expect(typeof captured?.seedCorrupted).toBe("function");
    expect(captured!.seedCorrupted!()).toBe(false);
    stampRecord("resume-wiring-epic", CORRUPT);
    expect(captured!.seedCorrupted!()).toBe(true);
  });

  it("runCreate prints the unverified warning after a non-failed launch", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    freshWindowOk();
    tmuxMock.createWindowVerified.mockImplementation((name) => {
      stampRecord(name, UNVERIFIED);
      return { status: "started", stderr: "" };
    });
    expect(
      runEpicCli(["create", "design the thing"], { stateDir, cwd: repoDir }),
    ).toBe(0);
    expect(errors.join("\n")).toContain(
      "flow epic create: seed integrity NOT verified (stdin-timeout)",
    );
  });

  it("runCreate prints NO warning on verified / not-applicable / corrupt / absent", () => {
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
      fs.rmSync(path.join(stateDir, "design-thing.json"), { force: true });
      spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
      freshWindowOk();
      tmuxMock.createWindowVerified.mockImplementation((name) => {
        stampRecord(name, rec);
        return { status: "started", stderr: "" };
      });
      runEpicCli(["create", "design the thing"], { stateDir, cwd: repoDir });
      expect(errors.join("\n")).not.toContain("seed integrity NOT verified");
    }
  });

  it("runEpicResume prints the unverified warning after a non-failed launch", () => {
    seedResumeState("resume-warn-epic");
    tmuxMock.respawnWindowVerified.mockImplementation((name) => {
      stampRecord(name, UNVERIFIED);
      return { status: "started", stderr: "" };
    });
    expect(
      runEpicCli(["create", "--resume", "resume-warn-epic"], { stateDir }),
    ).toBe(0);
    expect(errors.join("\n")).toContain(
      "flow epic create --resume: seed integrity NOT verified (stdin-timeout)",
    );
  });

  it("spawnEpicRunSupervisor leaks NO seed warning — the epic-run window stays deliberately unwired", () => {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
    const dir = path.join(repoDir, ".flow", "epics", "unwired-epic");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        epicId: "unwired-epic",
        prompt: "p",
        createdAt: "2026-06-28",
        features: [
          {
            id: "a",
            title: "A",
            description: "build a",
            dependsOn: [],
            acceptance: ["x"],
          },
        ],
      }),
    );
    freshWindowOk();
    writeState(
      {
        slug: "unwired-epic",
        phase: "epic-approved",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
      },
      stateDir,
    );
    tmuxMock.createWindowVerified.mockImplementation((name) => {
      // Even a hostile record on this path must produce no warning: the
      // epic-run window passes neither `consumed` nor `seedCorrupted`, and
      // must keep launch behaviour byte-identical.
      stampRecord(name, UNVERIFIED);
      return { status: "started", stderr: "" };
    });
    expect(
      runEpicCli(["run", "unwired-epic"], { cwd: repoDir, epicsDir, stateDir }),
    ).toBe(0);
    expect(errors.join("\n")).not.toContain("seed integrity NOT verified");
  });
});

describe("epic launches reserve the worktree folder (real reservation)", () => {
  const firstAddDir = (command: string[]): string =>
    command[command.indexOf("--add-dir") + 1]!;

  function gitInit(): void {
    spawnSync("git", ["init", "-b", "main"], { cwd: repoDir });
  }

  function writeRunManifest(slug: string): void {
    const dir = path.join(repoDir, ".flow", "epics", slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        epicId: slug,
        prompt: "p",
        createdAt: "2026-06-28",
        features: [
          { id: "a", title: "A", description: "build a", dependsOn: [] },
        ],
      }),
    );
  }

  function seedState(slug: string, extra: Partial<PipelineState> = {}): void {
    writeState(
      {
        slug,
        phase: "epic-designing",
        repo: repoDir,
        updatedAt: new Date().toISOString(),
        ...extra,
      },
      stateDir,
    );
  }

  const reservedPathFor = (slug: string): string =>
    deriveWorktreePath(repoDir, slug);

  it("create: the first --add-dir is an existing empty folder recorded as reservedWorktree", () => {
    gitInit();
    freshWindowOk();
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      reserveWorktree: realReserve,
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const expected = deriveWorktreePath(
      fs.realpathSync(repoDir),
      "design-thing",
    );
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(expected);
    expect(fs.statSync(expected).isDirectory()).toBe(true);
    expect(fs.readdirSync(expected)).toEqual([]);
    expect(readState("design-thing", stateDir)?.reservedWorktree).toBe(
      expected,
    );
  });

  it("create: a stale folder at the derived path makes the -2 folder the one reserved", () => {
    gitInit();
    freshWindowOk();
    const base = deriveWorktreePath(fs.realpathSync(repoDir), "design-thing");
    fs.mkdirSync(base);
    reservedToClean.push(base);
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      reserveWorktree: realReserve,
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(`${base}-2`);
    expect(fs.existsSync(`${base}-2`)).toBe(true);
    expect(readState("design-thing", stateDir)?.reservedWorktree).toBe(
      `${base}-2`,
    );
  });

  it("create: the -2 suffix is also taken when branch <slug> already exists", () => {
    gitInit();
    spawnSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "--allow-empty",
        "-m",
        "init",
      ],
      { cwd: repoDir },
    );
    spawnSync("git", ["branch", "design-thing"], { cwd: repoDir });
    freshWindowOk();
    const base = deriveWorktreePath(fs.realpathSync(repoDir), "design-thing");
    reservedToClean.push(`${base}-2`);
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      reserveWorktree: realReserve,
      readConfig: () => ({}),
    });
    expect(code).toBe(0);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(`${base}-2`);
  });

  it("create: a launch failure releases the still-empty reserved folder", () => {
    gitInit();
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "pane not alive after launch",
    });
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      reserveWorktree: realReserve,
      retrySleepMs: 0,
      readConfig: () => ({}),
    });
    expect(code).toBe(2);
    expect(
      fs.existsSync(
        deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
      ),
    ).toBe(false);
    expect(readState("design-thing", stateDir)).toBeNull();
  });

  it("create: a seed-corrupted failure releases the folder but keeps state", () => {
    gitInit();
    tmuxMock.createWindowVerified.mockImplementation((name: string) => {
      const statePath = path.join(stateDir, `${name}.json`);
      const current = JSON.parse(fs.readFileSync(statePath, "utf8"));
      fs.writeFileSync(
        statePath,
        JSON.stringify({
          ...current,
          seedIngest: {
            at: "2026-08-01T00:00:00.000Z",
            outcome: "corrupt",
            expectedBytes: 100,
            submittedBytes: 40,
          },
        }),
      );
      return { status: "failed", stderr: tmuxMock.SEED_CORRUPTED_STDERR };
    });
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      reserveWorktree: realReserve,
      retrySleepMs: 0,
      readConfig: () => ({}),
    });
    expect(code).toBe(2);
    expect(
      fs.existsSync(
        deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
      ),
    ).toBe(false);
    expect(readState("design-thing", stateDir)).not.toBeNull();
  });

  it("create: a window that vanished after launch releases the folder", () => {
    gitInit();
    tmuxMock.windowExists.mockReset().mockReturnValue(false);
    const code = runEpicCli(["create", "design the thing"], {
      stateDir,
      cwd: repoDir,
      reserveWorktree: realReserve,
      readConfig: () => ({}),
    });
    expect(code).toBe(2);
    expect(
      fs.existsSync(
        deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
      ),
    ).toBe(false);
  });

  it("resume: prefers state.worktree over state.reservedWorktree", () => {
    const recorded = path.join(os.tmpdir(), "flow-epic-recorded-wt");
    const reserved = reservedPathFor("pref-epic");
    reservedToClean.push(reserved);
    seedState("pref-epic", { worktree: recorded, reservedWorktree: reserved });
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    expect(runEpicCli(["create", "--resume", "pref-epic"], { stateDir })).toBe(
      0,
    );
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(recorded);
  });

  it("resume: re-creates a vanished reserved folder", () => {
    const reserved = reservedPathFor("vanished-epic");
    reservedToClean.push(reserved);
    seedState("vanished-epic", { reservedWorktree: reserved });
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    expect(
      runEpicCli(["create", "--resume", "vanished-epic"], { stateDir }),
    ).toBe(0);
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(reserved);
    expect(fs.statSync(reserved).isDirectory()).toBe(true);
  });

  it("resume: reserves and records a folder when neither is recorded", () => {
    seedState("fresh-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    expect(
      runEpicCli(["create", "--resume", "fresh-epic"], {
        stateDir,
        reserveWorktree: realReserve,
      }),
    ).toBe(0);
    const expected = deriveWorktreePath(repoDir, "fresh-epic");
    const [, , command] = tmuxMock.respawnWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(expected);
    expect(fs.readdirSync(expected)).toEqual([]);
    expect(readState("fresh-epic", stateDir)?.reservedWorktree).toBe(expected);
  });

  it("resume: a failed launch releases a newly reserved folder", () => {
    seedState("failed-resume-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    tmuxMock.respawnWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "pane died",
    });
    expect(
      runEpicCli(["create", "--resume", "failed-resume-epic"], {
        stateDir,
        reserveWorktree: realReserve,
        retrySleepMs: 0,
      }),
    ).toBe(2);
    expect(
      fs.existsSync(deriveWorktreePath(repoDir, "failed-resume-epic")),
    ).toBe(false);
  });

  it("run: with a state file and no recorded folder, reserves + records one passed as the first --add-dir", () => {
    gitInit();
    writeRunManifest("run-epic");
    seedState("run-epic", { phase: "epic-approved" });
    freshWindowOk();
    expect(
      runEpicCli(["run", "run-epic"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: realReserve,
      }),
    ).toBe(0);
    const expected = deriveWorktreePath(fs.realpathSync(repoDir), "run-epic");
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(expected);
    expect(fs.readdirSync(expected)).toEqual([]);
    expect(readState("run-epic", stateDir)?.reservedWorktree).toBe(expected);
  });

  it("run: a failed launch releases a newly reserved folder", () => {
    gitInit();
    writeRunManifest("run-fail-epic");
    seedState("run-fail-epic", { phase: "epic-approved" });
    tmuxMock.createWindowVerified.mockReturnValue({
      status: "failed",
      stderr: "pane died",
    });
    expect(
      runEpicCli(["run", "run-fail-epic"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: realReserve,
        retrySleepMs: 0,
      }),
    ).toBe(2);
    expect(
      fs.existsSync(
        deriveWorktreePath(fs.realpathSync(repoDir), "run-fail-epic"),
      ),
    ).toBe(false);
  });

  it("run: a window that vanished after launch releases a newly reserved folder", () => {
    gitInit();
    writeRunManifest("run-vanish-epic");
    seedState("run-vanish-epic", { phase: "epic-approved" });
    tmuxMock.windowExists.mockReset().mockReturnValue(false);
    expect(
      runEpicCli(["run", "run-vanish-epic"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: realReserve,
      }),
    ).toBe(2);
    expect(
      fs.existsSync(
        deriveWorktreePath(fs.realpathSync(repoDir), "run-vanish-epic"),
      ),
    ).toBe(false);
  });

  it("run: reuses an existing recorded worktree and reserves nothing", () => {
    gitInit();
    writeRunManifest("run-recorded-epic");
    const recorded = fs.mkdtempSync(path.join(os.tmpdir(), "flow-epic-rec-"));
    reservedToClean.push(recorded);
    seedState("run-recorded-epic", {
      phase: "epic-approved",
      worktree: recorded,
    });
    freshWindowOk();
    const reserve = vi.fn(realReserve);
    expect(
      runEpicCli(["run", "run-recorded-epic"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: reserve,
      }),
    ).toBe(0);
    expect(reserve).not.toHaveBeenCalled();
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(recorded);
  });

  const throwingReserve: NonNullable<EpicOptions["reserveWorktree"]> = () => {
    throw new Error("no available slot");
  };

  it("create: a reservation failure returns 2 before any state or launch", () => {
    gitInit();
    expect(
      runEpicCli(["create", "design the thing"], {
        stateDir,
        cwd: repoDir,
        reserveWorktree: throwingReserve,
        readConfig: () => ({}),
      }),
    ).toBe(2);
    expect(errors.join("\n")).toMatch(
      /flow epic create: could not reserve a worktree folder: no available slot/,
    );
    expect(readState("design-thing", stateDir)).toBeNull();
    expect(fs.existsSync(requestFilePath("design-thing", stateDir))).toBe(
      false,
    );
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("create: a throw before the first state write releases the reserved folder and propagates", () => {
    gitInit();
    const blocker = path.join(stateDir, "not-a-dir");
    fs.writeFileSync(blocker, "x");
    expect(() =>
      runEpicCli(["create", "design the thing"], {
        stateDir: path.join(blocker, "sub"),
        cwd: repoDir,
        reserveWorktree: realReserve,
        readConfig: () => ({}),
      }),
    ).toThrow();
    expect(
      fs.existsSync(
        deriveWorktreePath(fs.realpathSync(repoDir), "design-thing"),
      ),
    ).toBe(false);
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("resume: a reservation failure returns 2 without launching", () => {
    seedState("resv-fail-resume");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    expect(
      runEpicCli(["create", "--resume", "resv-fail-resume"], {
        stateDir,
        reserveWorktree: throwingReserve,
      }),
    ).toBe(2);
    expect(errors.join("\n")).toMatch(
      /flow epic create --resume: could not reserve a worktree folder: no available slot/,
    );
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("resume: a throw while building the launch argv releases a newly reserved folder", () => {
    seedState("resume-throw-epic");
    tmuxMock.windowExists.mockReturnValue(true);
    tmuxMock.isPaneAlive.mockReturnValue(false);
    expect(() =>
      runEpicCli(["create", "--resume", "resume-throw-epic"], {
        stateDir,
        reserveWorktree: realReserve,
        pluginRootsScan: () => {
          throw new Error("scan boom");
        },
      }),
    ).toThrow(/scan boom/);
    expect(
      fs.existsSync(deriveWorktreePath(repoDir, "resume-throw-epic")),
    ).toBe(false);
    expect(tmuxMock.respawnWindowVerified).not.toHaveBeenCalled();
  });

  it("run: a reservation failure returns 2 without launching", () => {
    gitInit();
    writeRunManifest("run-resv-fail");
    seedState("run-resv-fail", { phase: "epic-approved" });
    expect(
      runEpicCli(["run", "run-resv-fail"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: throwingReserve,
      }),
    ).toBe(2);
    expect(errors.join("\n")).toMatch(
      /flow epic run: could not reserve a worktree folder: no available slot/,
    );
    expect(
      readState("run-resv-fail", stateDir)?.reservedWorktree,
    ).toBeUndefined();
    expect(tmuxMock.createWindowVerified).not.toHaveBeenCalled();
  });

  it("run: a recorded reservedWorktree whose folder vanished is re-created, nothing newly reserved", () => {
    gitInit();
    writeRunManifest("run-vanished-epic");
    const reserved = reservedPathFor("run-vanished-epic");
    reservedToClean.push(reserved);
    seedState("run-vanished-epic", {
      phase: "epic-approved",
      reservedWorktree: reserved,
    });
    freshWindowOk();
    const reserve = vi.fn(realReserve);
    expect(
      runEpicCli(["run", "run-vanished-epic"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: reserve,
      }),
    ).toBe(0);
    expect(reserve).not.toHaveBeenCalled();
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(reserved);
    expect(fs.statSync(reserved).isDirectory()).toBe(true);
  });

  it("run: a state.worktree missing on disk falls through to the recorded reservedWorktree", () => {
    gitInit();
    writeRunManifest("run-stale-wt-epic");
    const reserved = reservedPathFor("run-stale-wt-epic");
    reservedToClean.push(reserved);
    const gone = path.join(os.tmpdir(), "flow-epic-gone-wt-does-not-exist");
    seedState("run-stale-wt-epic", {
      phase: "epic-approved",
      worktree: gone,
      reservedWorktree: reserved,
    });
    freshWindowOk();
    const reserve = vi.fn(realReserve);
    expect(
      runEpicCli(["run", "run-stale-wt-epic"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: reserve,
      }),
    ).toBe(0);
    expect(reserve).not.toHaveBeenCalled();
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(reserved);
    expect(fs.existsSync(gone)).toBe(false);
  });

  it("run: a state.worktree missing on disk with no reservedWorktree reserves a fresh folder", () => {
    gitInit();
    writeRunManifest("run-stale-fresh-epic");
    const gone = path.join(os.tmpdir(), "flow-epic-gone-wt-does-not-exist-2");
    seedState("run-stale-fresh-epic", {
      phase: "epic-approved",
      worktree: gone,
    });
    freshWindowOk();
    const reserve = vi.fn(realReserve);
    expect(
      runEpicCli(["run", "run-stale-fresh-epic"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: reserve,
      }),
    ).toBe(0);
    const expected = deriveWorktreePath(
      fs.realpathSync(repoDir),
      "run-stale-fresh-epic",
    );
    expect(reserve).toHaveBeenCalledTimes(1);
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(expected);
    expect(readState("run-stale-fresh-epic", stateDir)?.reservedWorktree).toBe(
      expected,
    );
  });

  it("run: with NO state file keeps the derived path and creates no folder", () => {
    gitInit();
    writeRunManifest("run-nostate-epic");
    freshWindowOk();
    const reserve = vi.fn(realReserve);
    expect(
      runEpicCli(["run", "run-nostate-epic"], {
        cwd: repoDir,
        epicsDir,
        stateDir,
        reserveWorktree: reserve,
      }),
    ).toBe(0);
    const derived = deriveWorktreePath(
      fs.realpathSync(repoDir),
      "run-nostate-epic",
    );
    expect(reserve).not.toHaveBeenCalled();
    const [, , command] = tmuxMock.createWindowVerified.mock.calls[0]!;
    expect(firstAddDir(command)).toBe(derived);
    expect(fs.existsSync(derived)).toBe(false);
  });
});
