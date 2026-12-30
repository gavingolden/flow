import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildEpicMetadataReminder,
  buildReminder,
  buildStagnationReminder,
  epicMetadataBlockIsSatisfiable,
  hasWakingBackgroundWork,
  NEXT_STEP_BY_PHASE,
  nextStepLabel,
  run,
  verdictNotice,
  type Deps,
} from "./flow-stop-guard";
import {
  nowIso,
  PENDING_PHASES,
  readState,
  STEP_PHASES,
  TERMINAL_PHASES,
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
import { isOwnerPausePhase } from "./lib/close-verdict";
import {
  ensurePauseCheckpoint,
  pauseCheckpointLine,
  type PauseSave,
} from "./lib/pause-checkpoint";
import { readLastPause, recordLastPause } from "./lib/pause-capture";
import { observeAndSave } from "./lib/manual-row-observe";
import { appendRecorded } from "./lib/untracked-merge-seed";
import {
  checkpointBodyPath,
  checkpointDir,
  checkpointMarkerPath,
} from "./flow-checkpoint";
import type { RepoState } from "./lib/epic-metadata-commit";
import type { GuardCapability } from "./lib/base-branch-guard";
import {
  orphanNotice,
  type WorktreeOrphanSweepResult,
} from "./lib/worktree-orphans-run";

const FROZEN_NOW = "2026-05-17T00:00:00.000Z";

/** Default test capability: always allows the status.json route, matching
 * pre-Task-3 behaviour, so existing tests that name the sync route don't
 * each need to opt in individually. */
const ALWAYS_ALLOWS_CAPABILITY: GuardCapability = {
  allowsStatusBoard: true,
  selfHealable: false,
  classification: "own-current",
  version: 4,
  hookPath: "/fake/.git/hooks/pre-commit",
};

type Stub = {
  deps: Deps;
  errLines: string[];
  loadCalls: string[];
  writeTurn: ReturnType<typeof vi.fn>;
  readTurn: ReturnType<typeof vi.fn>;
  repoCommitStateSpy: ReturnType<typeof vi.fn>;
  writePause: ReturnType<typeof vi.fn>;
};

function makeDeps(opts: {
  stdin?: string;
  /** Convenience alias for flowSlugEnv, kept for call-site brevity across the suite. */
  slug?: string;
  flowSlugEnv?: string;
  state?: PipelineState | null;
  turnTracking?: TurnTracking | null;
  nowIso?: string;
  dirtyEpicPaths?: (repoRoot: string) => string[];
  repoCommitState?: (repoRoot: string) => RepoState;
  guardCapability?: (repoRoot: string) => GuardCapability;
  rootOnBase?: (repoRoot: string) => boolean;
}): Stub {
  const errLines: string[] = [];
  const loadCalls: string[] = [];
  const writeTurn = vi.fn();
  const readTurn = vi.fn(() => opts.turnTracking ?? null);
  const writePause = vi.fn(() => true);
  const repoCommitStateSpy = vi.fn(
    opts.repoCommitState ?? (() => "clean" as RepoState),
  );
  const deps: Deps = {
    readStdin: async () => opts.stdin ?? "",
    flowSlugEnv: opts.flowSlugEnv ?? opts.slug,
    loadState: (slug) => {
      loadCalls.push(slug);
      return opts.state ?? null;
    },
    writeErr: (s) => {
      errLines.push(s);
    },
    readTurn,
    writeTurn,
    nowIso: () => opts.nowIso ?? FROZEN_NOW,
    dirtyEpicPaths: opts.dirtyEpicPaths ?? (() => []),
    repoCommitState: repoCommitStateSpy,
    guardCapability: opts.guardCapability ?? (() => ALWAYS_ALLOWS_CAPABILITY),
    rootOnBase: opts.rootOnBase ?? (() => true),
    writePause,
  };
  return {
    deps,
    errLines,
    loadCalls,
    writeTurn,
    readTurn,
    repoCommitStateSpy,
    writePause,
  };
}

function fakeState(
  phase: string,
  overrides: Partial<PipelineState> = {},
): PipelineState {
  return {
    slug: "demo",
    phase,
    repo: "/tmp/repo",
    updatedAt: "2026-05-03T00:00:00Z",
    ...overrides,
  };
}

function fakeTracking(overrides: Partial<TurnTracking> = {}): TurnTracking {
  return {
    slug: "demo",
    turnId: "2026-05-17T00:00:00.000Z",
    blockCount: 0,
    lastPhase: "starting",
    lastStopAt: "2026-05-17T00:00:00.000Z",
    ...overrides,
  };
}

describe("flow-stop-guard short-circuits", () => {
  it("exits 0 when stop_hook_active is true and phase has advanced (loop-break consumed)", async () => {
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: fakeTracking({
        blockCount: TURN_BLOCK_LIMIT,
        lastPhase: "implementing",
      }),
    });
    expect(await run(deps)).toBe(0);
    expect(errLines.join("")).toContain("loop-break consumed");
    expect(writeTurn).toHaveBeenCalledWith(
      expect.objectContaining({ lastPhase: "verifying" }),
    );
  });

  it("exits 0 when NO slug resolves (no FLOW_SLUG — not a flow session)", async () => {
    const { deps, loadCalls, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({}),
      flowSlugEnv: undefined,
      state: fakeState("implementing"),
    });
    expect(await run(deps)).toBe(0);
    expect(loadCalls).toEqual([]);
    expect(writeTurn).not.toHaveBeenCalled();
    expect(errLines).toEqual([]);
  });

  it("blocks (exit 2) when FLOW_SLUG resolves — the plain-launcher guard", async () => {
    const { deps, loadCalls } = makeDeps({
      stdin: JSON.stringify({}),
      flowSlugEnv: "demo",
      state: fakeState("implementing"),
    });
    expect(await run(deps)).toBe(2);
    expect(loadCalls).toEqual(["demo"]);
  });

  it("permits (exit 0) at a terminal phase when the slug resolved via FLOW_SLUG", async () => {
    const { deps } = makeDeps({
      stdin: JSON.stringify({}),
      flowSlugEnv: "demo",
      state: fakeState("merged"),
    });
    expect(await run(deps)).toBe(0);
  });

  it("exits 0 when FLOW_SLUG is shape-invalid — env-only, no fallback", async () => {
    const { deps, loadCalls, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({}),
      flowSlugEnv: "NOT A SLUG",
      state: fakeState("implementing"),
    });
    expect(await run(deps)).toBe(0);
    expect(loadCalls).toEqual([]);
    expect(writeTurn).not.toHaveBeenCalled();
    expect(errLines).toEqual([]);
  });

  it("exits 0 when state.json is missing for the slug", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({}),
      slug: "ghost",
      state: null,
    });
    expect(await run(deps)).toBe(0);
    expect(errLines).toEqual([]);
  });

  it("exits 0 when stdin is empty (no hook payload)", async () => {
    const { deps } = makeDeps({
      stdin: "",
      slug: "demo",
      state: fakeState("merged"),
    });
    expect(await run(deps)).toBe(0);
  });

  it("exits 0 when stdin is malformed JSON (treats as no input)", async () => {
    const { deps } = makeDeps({
      stdin: "{not json",
      slug: "demo",
      state: fakeState("merged"),
    });
    expect(await run(deps)).toBe(0);
  });

  it("malformed JSON does not bypass the phase check (still blocks mid-pipeline)", async () => {
    // Regression guard: the malformed-JSON branch falls through to the rest
    // of the checks rather than short-circuiting like `stop_hook_active`.
    // If a future refactor accidentally collapses the two, mid-pipeline
    // turn-ends would silently exit 0 whenever the harness sent garbage.
    const { deps, errLines } = makeDeps({
      stdin: "{not json",
      slug: "demo",
      state: fakeState("implementing"),
    });
    expect(await run(deps)).toBe(2);
    expect(errLines.join("")).toContain("DO NOT END THE TURN");
  });
});

describe("flow-stop-guard allows legitimate end phases", () => {
  it.each([...TERMINAL_PHASES])(
    "exits 0 at terminal phase %s",
    async (phase) => {
      const { deps, errLines } = makeDeps({
        stdin: "{}",
        slug: "demo",
        state: fakeState(phase),
      });
      expect(await run(deps)).toBe(0);
      expect(errLines).toEqual([]);
    },
  );

  it.each([...PENDING_PHASES])("exits 0 at pending phase %s", async (phase) => {
    const { deps, errLines } = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState(phase),
    });
    expect(await run(deps)).toBe(0);
    expect(errLines).toEqual([]);
  });
});

describe("flow-stop-guard saves the last pause block", () => {
  const MESSAGE =
    "### Gated\n\n**TLDR:** PR is ready.\n\n**Next action:** merge";

  it("hands last_assistant_message to recordPause at a legitimate end phase", async () => {
    const { deps } = makeDeps({
      stdin: JSON.stringify({ last_assistant_message: MESSAGE }),
      slug: "demo",
      state: fakeState("gated"),
    });
    const calls: unknown[][] = [];
    deps.recordPause = (...a) => void calls.push(a);
    expect(await run(deps)).toBe(0);
    expect(calls).toEqual([["demo", "gated", MESSAGE]]);
  });

  it("does not record when the stop is blocked mid-pipeline", async () => {
    const { deps } = makeDeps({
      stdin: JSON.stringify({ last_assistant_message: MESSAGE }),
      slug: "demo",
      state: fakeState("implementing"),
    });
    const calls: unknown[][] = [];
    deps.recordPause = (...a) => void calls.push(a);
    expect(await run(deps)).toBe(2);
    expect(calls).toEqual([]);
  });

  it("keeps exit code and stderr unchanged when recordPause throws", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({ last_assistant_message: MESSAGE }),
      slug: "demo",
      state: fakeState("gated"),
    });
    deps.recordPause = () => {
      throw new Error("disk full");
    };
    expect(await run(deps)).toBe(0);
    expect(errLines).toEqual([]);
  });

  it("hands the turn's message to recordReply at a legitimate end phase", async () => {
    const { deps } = makeDeps({
      stdin: JSON.stringify({ last_assistant_message: MESSAGE }),
      slug: "demo",
      state: fakeState("plan-pending-review"),
    });
    const calls: unknown[][] = [];
    deps.recordReply = (slug, state, message) =>
      void calls.push([slug, state.phase, message]);
    expect(await run(deps)).toBe(0);
    expect(calls).toEqual([["demo", "plan-pending-review", MESSAGE]]);
  });

  it("keeps exit code and stderr unchanged when recordReply throws", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({ last_assistant_message: MESSAGE }),
      slug: "demo",
      state: fakeState("gated"),
    });
    deps.recordReply = () => {
      throw new Error("thread unwritable");
    };
    expect(await run(deps)).toBe(0);
    expect(errLines).toEqual([]);
  });

  it("writes a synthetic needs-human block from the outcome when the stagnation pause lands", async () => {
    const saved: Array<[string, string, string | undefined]> = [];
    const { pauses } = await replayStops({
      stops: 4,
      state: fakeState("gating", { pr: 950 }),
      stdin: (i) => JSON.stringify({ stop_hook_active: i > 1 }),
      recordPause: (slug, phase, message) =>
        void saved.push([slug, phase, message]),
    });
    expect(pauses).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(saved[0]![1]).toBe("needs-human");
    expect(saved[0]![2]).toContain(
      "**TLDR:** stalled at gating after 3 blocked stops — reply merge #950",
    );
    expect(saved[0]![2]).toContain("**Next action:** reply merge #950");
  });

  it("writes no synthetic block when the pause did not land", async () => {
    const saved: unknown[] = [];
    await replayStops({
      stops: 4,
      state: fakeState("gating", { pr: 950 }),
      stdin: (i) => JSON.stringify({ stop_hook_active: i > 1 }),
      pause: "failed",
      recordPause: () => void saved.push(1),
    });
    expect(saved).toEqual([]);
  });
});

describe("flow-stop-guard blocks mid-pipeline", () => {
  const blockable = STEP_PHASES.filter((p) => p !== "starting"); // tested separately

  it.each([...blockable])("exits 2 at step phase %s", async (phase) => {
    const { deps, errLines } = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState(phase),
    });
    expect(await run(deps)).toBe(2);
    const joined = errLines.join("");
    expect(joined).toContain(`phase=${phase}`);
    expect(joined).toContain("DO NOT END THE TURN");
  });

  it("blocks at phase=starting and points back to step 1", async () => {
    const { deps, errLines } = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState("starting"),
    });
    expect(await run(deps)).toBe(2);
    expect(errLines.join("")).toContain("step 1 (triage)");
  });

  it("reminder names the documented next step for each phase", async () => {
    const expected: Array<[string, string]> = [
      ["triaging", "step 2 (worktree-create)"],
      ["worktree-create", "step 3 (plan)"],
      ["planning", "step 4 (approval)"],
      // The three EARLY_PHASE_WRITES phases are written at their step's
      // HEAD, so each names the step still IN PROGRESS, not the next one.
      ["implementing", "step 5 (implement)"],
      ["installing-skills", "step 6 (verify)"],
      ["verifying", "step 7 (ci-wait)"],
      ["ci-wait", "step 7 (ci-wait)"],
      ["reviewing", "step 8 (review)"],
      ["gating", "step 10 (merge)"],
      [
        "merging",
        "step 10 → step 11 (finalize merge, run local follow-ups, then MERGED)",
      ],
    ];
    for (const [phase, label] of expected) {
      const { deps, errLines } = makeDeps({
        stdin: "{}",
        slug: "demo",
        state: fakeState(phase),
      });
      expect(await run(deps)).toBe(2);
      expect(errLines.join(""), `phase=${phase}`).toContain(label);
    }
  });

  it("NEXT_STEP_BY_PHASE names the browser re-drive for browser-retry-pending", () => {
    expect(nextStepLabel("browser-retry-pending")).toBe(
      "step 9 (gate) — open the flow-pipeline skill's references/phases/step-09-gate.md, re-drive the open browser items via /flow-pr-review --resume-from 8c --browser-items, then flow-gate-decide",
    );
  });

  it("compound labels name both step docs, qualified with the skill name", () => {
    expect(nextStepLabel("planning")).toBe(
      "step 4 (approval) for feature intent, else step 5 (implement) — open the flow-pipeline skill's references/phases/step-04-approval.md or step-05-implement.md",
    );
    expect(nextStepLabel("merging")).toBe(
      "step 10 → step 11 (finalize merge, run local follow-ups, then MERGED) — open the flow-pipeline skill's references/phases/step-10-merge.md, then step-11-follow-ups.md",
    );
  });

  it("every /flow-pipeline label names existing step docs; the epic label names none", () => {
    const phasesDir = path.resolve(
      __dirname,
      "..",
      "skills/pipeline/flow-pipeline/references/phases",
    );
    for (const [phase, label] of Object.entries(NEXT_STEP_BY_PHASE)) {
      if (phase.startsWith("epic-")) {
        expect(label, phase).not.toContain("references/phases/");
        continue;
      }
      expect(label, phase).toContain(
        "the flow-pipeline skill's references/phases/",
      );
      const docs = [...label.matchAll(/step-\d\d(?:\.\d)?-[\w-]+\.md/g)].map(
        (m) => m[0],
      );
      expect(docs.length, phase).toBeGreaterThan(0);
      for (const d of docs)
        expect(fs.existsSync(path.join(phasesDir, d)), `${phase}: ${d}`).toBe(
          true,
        );
    }
  });

  it("NEXT_STEP_BY_PHASE points ci-wait-pending back at step 7 (the yielded CI-wait phase)", () => {
    // ci-wait-pending is a pending phase, so run() exits 0 before building a
    // reminder — assert the breadcrumb directly via nextStepLabel rather than
    // via the exit-2 reminder loop above.
    expect(nextStepLabel("ci-wait-pending")).toBe(
      "step 7 (ci-wait) — open the flow-pipeline skill's references/phases/step-07-ci-wait.md, run flow-ci-check and branch on .status/.decision",
    );
  });

  it("NEXT_STEP_BY_PHASE names the IN-PROGRESS step for each EARLY_PHASE_WRITES phase", () => {
    // These three phases are written at their step's HEAD, so the phase
    // means "inside step N", not "step N is done" — the label must point
    // at that same step. A label naming a later step would misdirect a
    // review-fix re-entry (re-entering step 5 from `reviewing` with a PR
    // already open must not be told to open the PR).
    expect(nextStepLabel("implementing")).toBe(
      "step 5 (implement) — open the flow-pipeline skill's references/phases/step-05-implement.md",
    );
    expect(nextStepLabel("ci-wait")).toBe(
      "step 7 (ci-wait) — open the flow-pipeline skill's references/phases/step-07-ci-wait.md",
    );
    expect(nextStepLabel("reviewing")).toBe(
      "step 8 (review) — open the flow-pipeline skill's references/phases/step-08-review.md",
    );
  });

  it("exits 0 at the yielded ci-wait-pending phase but still exits 2 at the active ci-wait phase", async () => {
    // Regression guard: the active poll phase (`ci-wait`) and the yielded
    // phase (`ci-wait-pending`) must not be conflated — ci-wait blocks the
    // stop, ci-wait-pending is a legitimate end-state.
    const pending = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState("ci-wait-pending"),
    });
    expect(await run(pending.deps)).toBe(0);
    expect(pending.errLines).toEqual([]);

    const active = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState("ci-wait"),
    });
    expect(await run(active.deps)).toBe(2);
    expect(active.errLines.join("")).toContain("DO NOT END THE TURN");
  });

  it("NEXT_STEP_BY_PHASE points plan-review-pending back at step 3 (the async plan review wake ladder)", () => {
    expect(nextStepLabel("plan-review-pending")).toBe(
      "step 3 (plan) — open the flow-pipeline skill's references/phases/step-03-plan.md, run flow-plan-review --check and branch on .status",
    );
  });

  it("NEXT_STEP_BY_PHASE points epic-plan-review-pending back at /flow-epic-create step 4.5", () => {
    expect(nextStepLabel("epic-plan-review-pending")).toBe(
      "/flow-epic-create step 4.5 — run flow-plan-review --check and branch on .status",
    );
  });

  it("exits 0 at the yielded plan-review-pending phase but still exits 2 at the active planning phase", async () => {
    const pending = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState("plan-review-pending"),
    });
    expect(await run(pending.deps)).toBe(0);
    expect(pending.errLines).toEqual([]);

    const active = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState("planning"),
    });
    expect(await run(active.deps)).toBe(2);
    expect(active.errLines.join("")).toContain("DO NOT END THE TURN");
  });

  it("exits 0 at the yielded epic-plan-review-pending phase but still exits 2 at the active epic-validating phase", async () => {
    const pending = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState("epic-plan-review-pending"),
    });
    expect(await run(pending.deps)).toBe(0);
    expect(pending.errLines).toEqual([]);

    const active = makeDeps({
      stdin: "{}",
      slug: "demo",
      state: fakeState("epic-validating"),
    });
    expect(await run(active.deps)).toBe(2);
    expect(active.errLines.join("")).toContain("DO NOT END THE TURN");
  });
});

describe("nextStepLabel + buildReminder", () => {
  it("nextStepLabel falls back to a generic message for unknown phase", () => {
    expect(nextStepLabel("not-a-real-phase")).toContain("next step");
  });

  it("buildReminder includes the literal DO NOT END THE TURN", () => {
    const lines = buildReminder("implementing", "step 5.5 (installing-skills)");
    expect(lines.join("\n")).toContain("DO NOT END THE TURN");
  });

  it("buildReminder lists every pending phase so the model sees the full opt-out set", () => {
    const lines = buildReminder("triaging", "step 2 (worktree-create)");
    const joined = lines.join("\n");
    for (const p of PENDING_PHASES) expect(joined).toContain(p);
  });

  it("buildStagnationReminder includes 'DO NOT END THE TURN' and the 'phase has not advanced' substring", () => {
    const lines = buildStagnationReminder("verifying", 2);
    const joined = lines.join("\n");
    expect(joined).toContain("DO NOT END THE TURN");
    expect(joined).toContain("phase has not advanced");
    expect(joined).toContain("phase=verifying");
    expect(joined).toContain("2 consecutive stops");
  });
});

describe("per-turn tracking", () => {
  it("(1) legitimate pending exit does not consume budget", async () => {
    const { deps, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: false }),
      slug: "demo",
      state: fakeState("plan-pending-review"),
      turnTracking: null,
    });
    expect(await run(deps)).toBe(0);
    expect(writeTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        blockCount: 0,
        lastPhase: "plan-pending-review",
      }),
    );
  });

  it("(1b) legitimate pending exit takes precedence when budget already exhausted", async () => {
    // Pins the dispatch precedence (legitimate-end > loop-break > stagnation).
    // If a future refactor reordered the checks, a real session that hit
    // stagnation then transitioned to plan-pending-review would now
    // incorrectly exit 2 with a stagnation reminder — this case forces the
    // legitimate-end branch to win even when blockCount === TURN_BLOCK_LIMIT.
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("plan-pending-review"),
      turnTracking: fakeTracking({
        blockCount: TURN_BLOCK_LIMIT,
        lastPhase: "verifying",
      }),
    });
    expect(await run(deps)).toBe(0);
    expect(errLines).toEqual([]);
    expect(writeTurn).toHaveBeenCalledWith(
      expect.objectContaining({ blockCount: TURN_BLOCK_LIMIT }),
    );
  });

  it("(2) non-legitimate phase + no prior tracking → exit 2 + increment", async () => {
    const { deps, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: false }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: null,
    });
    expect(await run(deps)).toBe(2);
    expect(writeTurn).toHaveBeenCalledWith(
      expect.objectContaining({ blockCount: 1, lastPhase: "verifying" }),
    );
  });

  it("(3) second stop same turn, phase unchanged → stagnation reminder", async () => {
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: fakeTracking({
        blockCount: TURN_BLOCK_LIMIT,
        lastPhase: "verifying",
      }),
    });
    expect(await run(deps)).toBe(2);
    expect(errLines.join("")).toContain("phase has not advanced");
    expect(writeTurn).toHaveBeenCalledWith(
      expect.objectContaining({ blockCount: TURN_BLOCK_LIMIT + 1 }),
    );
  });

  it("(4) second stop same turn, phase advanced → exit 0 + breadcrumb", async () => {
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: fakeTracking({
        blockCount: TURN_BLOCK_LIMIT,
        lastPhase: "implementing",
      }),
    });
    expect(await run(deps)).toBe(0);
    const joined = errLines.join("");
    expect(joined).toContain("loop-break consumed");
    expect(joined).toContain("phase=verifying");
    expect(writeTurn).toHaveBeenCalledWith(
      expect.objectContaining({ lastPhase: "verifying" }),
    );
  });

  it("(5) new turn resets stale tracking (fresh turnId + lastPhase)", async () => {
    const FRESH = "2026-05-17T12:34:56.789Z";
    const { deps, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: false }),
      slug: "demo",
      state: fakeState("triaging"),
      turnTracking: fakeTracking({
        turnId: "2026-05-16T00:00:00.000Z",
        blockCount: TURN_BLOCK_LIMIT,
        lastPhase: "implementing",
      }),
      nowIso: FRESH,
    });
    await run(deps);
    expect(writeTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        blockCount: 0,
        turnId: FRESH,
        lastPhase: "triaging",
      }),
    );
  });

  it("(6) no FLOW_SLUG in the environment skips tracking I/O entirely", async () => {
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({}),
      state: fakeState("implementing"),
    });
    expect(await run(deps)).toBe(0);
    expect(writeTurn).not.toHaveBeenCalled();
    expect(errLines).toEqual([]);
  });

  it("ZERO COST: no dirty epic paths means repoCommitState is NEVER called, exit matches today's behaviour", async () => {
    const { deps, errLines, repoCommitStateSpy } = makeDeps({
      stdin: JSON.stringify({}),
      slug: "demo",
      state: fakeState("merged"),
      dirtyEpicPaths: () => [],
    });
    expect(await run(deps)).toBe(0);
    expect(repoCommitStateSpy).not.toHaveBeenCalled();
    expect(errLines).toEqual([]);
  });

  it("BLOCK: one dirty status.json on a non-terminal phase means exit 2 with the executable route", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({}),
      slug: "demo",
      state: fakeState("verifying"),
      dirtyEpicPaths: () => [".flow/epics/e1/status.json"],
    });
    expect(await run(deps)).toBe(2);
    const joined = errLines.join("");
    expect(joined).toContain(".flow/epics/e1/status.json");
    expect(joined).toContain("flow-epic-sync --epic-slug e1 --commit --push");
  });

  it("BLOCK AT A TERMINAL PHASE: the same dirty path still exits 2 (fires before isLegitimateEndPhase)", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({}),
      slug: "demo",
      state: fakeState("merged"),
      dirtyEpicPaths: () => [".flow/epics/e1/status.json"],
    });
    expect(await run(deps)).toBe(2);
    expect(errLines.join("")).toContain(
      "flow-epic-sync --epic-slug e1 --commit --push",
    );
  });

  it("MANIFEST ROUTE: a dirty manifest.json exits 2 with a switch-commit-switch-back sequence, not just 'open a PR'", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({}),
      slug: "demo",
      state: fakeState("verifying"),
      dirtyEpicPaths: () => [".flow/epics/e1/manifest.json"],
    });
    expect(await run(deps)).toBe(2);
    const joined = errLines.join("");
    expect(joined).toContain("git -C");
    expect(joined).toContain("switch -c flow-epic-amend/e1");
    expect(joined).toContain("switch -");
  });

  it("DUAL PROBE: distinct dirty paths in state.repo and state.worktree both appear, deduped when roots are equal", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({}),
      slug: "demo",
      state: fakeState("verifying", { worktree: "/tmp/worktree" }),
      dirtyEpicPaths: (root) =>
        root === "/tmp/repo"
          ? [".flow/epics/e1/status.json"]
          : [".flow/epics/e2/status.json"],
    });
    expect(await run(deps)).toBe(2);
    const joined = errLines.join("");
    expect(joined).toContain(".flow/epics/e1/status.json");
    expect(joined).toContain(".flow/epics/e2/status.json");
    // Root-anchored: the e1 command must target state.repo, the e2 command
    // must target state.worktree — never an ambient cwd.
    expect(joined).toContain(
      "(cd /tmp/repo && flow-epic-sync --epic-slug e1 --commit --push)",
    );
    expect(joined).toContain(
      "(cd /tmp/worktree && flow-epic-sync --epic-slug e2 --commit --push)",
    );
  });

  it("DUAL PROBE dedupes when state.repo === state.worktree (one dirtyEpicPaths call, not two)", async () => {
    const calls: string[] = [];
    const { deps } = makeDeps({
      stdin: JSON.stringify({}),
      slug: "demo",
      state: fakeState("verifying", { worktree: "/tmp/repo" }),
      dirtyEpicPaths: (root) => {
        calls.push(root);
        return [".flow/epics/e1/status.json"];
      },
    });
    await run(deps);
    expect(calls).toEqual(["/tmp/repo"]);
  });

  it("LOOP BREAK: blockCount already at the limit with the path still dirty means exit 0, no further increment", async () => {
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: fakeTracking({ blockCount: TURN_BLOCK_LIMIT }),
      dirtyEpicPaths: () => [".flow/epics/e1/status.json"],
    });
    expect(await run(deps)).toBe(0);
    expect(errLines.join("")).toContain("loop-break consumed");
    expect(writeTurn).toHaveBeenCalledWith(
      expect.objectContaining({ blockCount: TURN_BLOCK_LIMIT }),
    );
  });

  it("NON-COMMITTABLE STATE (rebase): exit 0, diagnostic on stderr, blockCount NOT incremented", async () => {
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: fakeTracking({ blockCount: 0 }),
      dirtyEpicPaths: () => [".flow/epics/e1/status.json"],
      repoCommitState: () => "rebase",
    });
    expect(await run(deps)).toBe(0);
    expect(errLines.join("")).toContain("rebase");
    expect(writeTurn).not.toHaveBeenCalledWith(
      expect.objectContaining({ blockCount: 1 }),
    );
  });

  it("NON-COMMITTABLE STATE (detached): exit 0, diagnostic on stderr, blockCount NOT incremented", async () => {
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: fakeTracking({ blockCount: 0 }),
      dirtyEpicPaths: () => [".flow/epics/e1/status.json"],
      repoCommitState: () => "detached",
    });
    expect(await run(deps)).toBe(0);
    expect(errLines.join("")).toContain("detached");
    expect(writeTurn).not.toHaveBeenCalledWith(
      expect.objectContaining({ blockCount: 1 }),
    );
  });

  it("UNSATISFIABLE BLOCK (foreign hook): exit 0, diagnostic on stderr, no block slot consumed", async () => {
    const { deps, errLines, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: fakeTracking({ blockCount: 0 }),
      dirtyEpicPaths: () => [".flow/epics/e1/status.json"],
      guardCapability: () => ({
        allowsStatusBoard: false,
        selfHealable: false,
        classification: "foreign",
        version: null,
        hookPath: "/tmp/repo/.git/hooks/pre-commit",
      }),
    });
    expect(await run(deps)).toBe(0);
    expect(errLines.join("")).toContain("cannot be self-healed");
    expect(errLines.join("")).toContain("foreign");
    expect(errLines.join("")).toContain("flow install --upgrade");
    expect(writeTurn).not.toHaveBeenCalledWith(
      expect.objectContaining({ blockCount: 1 }),
    );
  });

  it("SELF-HEALABLE (own-outdated) still names the flow-epic-sync route and blocks (exit 2)", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("verifying"),
      turnTracking: fakeTracking({ blockCount: 0 }),
      dirtyEpicPaths: () => [".flow/epics/e1/status.json"],
      guardCapability: () => ({
        allowsStatusBoard: false,
        selfHealable: true,
        classification: "own-outdated",
        version: 3,
        hookPath: "/tmp/repo/.git/hooks/pre-commit",
      }),
    });
    expect(await run(deps)).toBe(2);
    expect(errLines.join("")).toContain(
      "flow-epic-sync --epic-slug e1 --commit --push",
    );
  });
});

describe("buildEpicMetadataReminder", () => {
  it("names the executable flow-epic-sync route for a status.json path, root-anchored", () => {
    const lines = buildEpicMetadataReminder(
      [{ root: "/repo", path: ".flow/epics/e1/status.json" }],
      {
        onBaseBranch: true,
        statusRouteWorks: () => true,
        rootOnBase: () => true,
      },
    );
    expect(lines.join("\n")).toContain(
      "(cd /repo && flow-epic-sync --epic-slug e1 --commit --push)",
    );
  });

  it("names the full switch-commit-switch-back sequence for any other path, root-anchored, never just 'open a PR'", () => {
    const lines = buildEpicMetadataReminder(
      [{ root: "/repo", path: ".flow/epics/e1/design.md" }],
      {
        onBaseBranch: true,
        statusRouteWorks: () => true,
        rootOnBase: () => true,
      },
    );
    const joined = lines.join("\n");
    expect(joined).toContain("git -C /repo switch -c flow-epic-amend/e1");
    expect(joined).toContain("git -C /repo switch -");
    expect(joined).not.toMatch(/^open a PR$/m);
  });

  it("falls back to the generic route when the slug segment fails isValidSlug", () => {
    const lines = buildEpicMetadataReminder(
      [{ root: "/repo", path: ".flow/epics/../status.json" }],
      {
        onBaseBranch: true,
        statusRouteWorks: () => true,
        rootOnBase: () => true,
      },
    );
    const joined = lines.join("\n");
    expect(joined).not.toContain("--epic-slug ..");
  });

  it("names the upgrade path instead of the sync route when the installed hook cannot honor it", () => {
    const lines = buildEpicMetadataReminder(
      [{ root: "/repo", path: ".flow/epics/e1/status.json" }],
      {
        onBaseBranch: true,
        statusRouteWorks: () => false,
        rootOnBase: () => true,
      },
    );
    const joined = lines.join("\n");
    expect(joined).not.toContain("flow-epic-sync --epic-slug e1");
    expect(joined).toContain("flow install --upgrade");
    expect(joined).toContain("git -C /repo switch -c flow-epic-amend/e1");
  });

  it("omits the base-branch note when no entry actually took the sync route", () => {
    const lines = buildEpicMetadataReminder(
      [{ root: "/repo", path: ".flow/epics/e1/status.json" }],
      {
        onBaseBranch: true,
        statusRouteWorks: () => false,
        rootOnBase: () => true,
      },
    );
    expect(lines.join("\n")).not.toContain(
      "the status.json route above applies directly there",
    );
  });

  it("includes the base-branch note when at least one entry took the sync route", () => {
    const lines = buildEpicMetadataReminder(
      [{ root: "/repo", path: ".flow/epics/e1/status.json" }],
      {
        onBaseBranch: true,
        statusRouteWorks: () => true,
        rootOnBase: () => true,
      },
    );
    expect(lines.join("\n")).toContain(
      "the status.json route above applies directly there",
    );
  });
});

describe("buildEpicMetadataReminder — feature-branch roots", () => {
  it("routes a dirty board in a feature-branch root to flow-epic-self-mark, root-anchored", () => {
    const joined = buildEpicMetadataReminder(
      [{ root: "/wt", path: ".flow/epics/e1/status.json" }],
      {
        onBaseBranch: false,
        statusRouteWorks: () => false,
        rootOnBase: () => false,
      },
    ).join("\n");
    expect(joined).toContain("(cd /wt && flow-epic-self-mark --commit --push)");
    expect(joined).toContain(
      "git -C /wt add -- .flow/epics/e1/status.json && git -C /wt commit -m",
    );
    expect(joined).not.toContain("flow-epic-sync");
  });

  it("keeps the flow-epic-sync route for the base-branch root while a feature root gets the self-mark route", () => {
    const joined = buildEpicMetadataReminder(
      [
        { root: "/repo", path: ".flow/epics/e1/status.json" },
        { root: "/wt", path: ".flow/epics/e1/status.json" },
      ],
      {
        onBaseBranch: true,
        statusRouteWorks: () => true,
        rootOnBase: (root) => root === "/repo",
      },
    ).join("\n");
    expect(joined).toContain(
      "(cd /repo && flow-epic-sync --epic-slug e1 --commit --push)",
    );
    expect(joined).toContain("(cd /wt && flow-epic-self-mark --commit --push)");
  });
});

describe("epicMetadataBlockIsSatisfiable", () => {
  it("is false only when every entry is an allowlisted status.json whose root's route does not work", () => {
    expect(
      epicMetadataBlockIsSatisfiable(
        [{ root: "/repo", path: ".flow/epics/e1/status.json" }],
        () => false,
        () => true,
      ),
    ).toBe(false);
  });

  it("is true when the status.json route works", () => {
    expect(
      epicMetadataBlockIsSatisfiable(
        [{ root: "/repo", path: ".flow/epics/e1/status.json" }],
        () => true,
        () => true,
      ),
    ).toBe(true);
  });

  it("is true when any entry is a non-status.json path, regardless of route capability (the switch-branch route never depends on the hook)", () => {
    expect(
      epicMetadataBlockIsSatisfiable(
        [
          { root: "/repo", path: ".flow/epics/e1/status.json" },
          { root: "/repo", path: ".flow/epics/e1/design.md" },
        ],
        () => false,
        () => true,
      ),
    ).toBe(true);
  });

  it("is true for a feature-branch root even when its hook cannot honor the base-branch route (flow-epic-self-mark never needs it)", () => {
    expect(
      epicMetadataBlockIsSatisfiable(
        [{ root: "/wt", path: ".flow/epics/e1/status.json" }],
        () => false,
        () => false,
      ),
    ).toBe(true);
  });
});

/**
 * Drives `run` repeatedly the way the harness does: each call reads back the
 * turn record the previous call wrote, so counts accumulate exactly as in a
 * real stuck session.
 */
async function replayStops(opts: {
  stops: number;
  state: PipelineState;
  stdin: string | ((stop: number) => string);
  /** `landed`: the pause write moves state to needs-human (production); `failed`: it never lands. */
  pause?: "landed" | "failed";
  recordPause?: Deps["recordPause"];
}) {
  let turn: TurnTracking | null = null;
  let current = opts.state;
  const exits: number[] = [];
  const pauses: Array<{ state: PipelineState; outcome: string }> = [];
  const errs: string[] = [];
  const outs: string[] = [];
  for (let i = 1; i <= opts.stops; i++) {
    const { deps } = makeDeps({
      stdin: typeof opts.stdin === "function" ? opts.stdin(i) : opts.stdin,
      slug: "demo",
      state: current,
    });
    deps.readTurn = () => turn;
    deps.writeTurn = (t) => {
      turn = t;
    };
    deps.writeErr = (s) => {
      errs.push(s);
    };
    deps.writeOut = (s) => {
      outs.push(s);
    };
    if (opts.recordPause) deps.recordPause = opts.recordPause;
    deps.writePause = (state, outcome) => {
      pauses.push({ state, outcome });
      if (opts.pause === "failed") return false;
      current = { ...state, phase: "needs-human" };
      return true;
    };
    exits.push(await run(deps));
  }
  return { exits, pauses, errs, outs, turn: turn as TurnTracking | null };
}

describe("bounded stagnation pause", () => {
  it("432-stop incident replay: blocks stops 1-3, pauses needs-human on stop 4 naming the stalled phase and merge #<pr>, then every later stop exits 0", async () => {
    for (const pause of ["landed", "failed"] as const) {
      const { exits, pauses } = await replayStops({
        stops: 432,
        state: fakeState("gating", { pr: 950 }),
        stdin: (i) => JSON.stringify({ stop_hook_active: i > 1 }),
        pause,
      });
      expect(exits.slice(0, 3)).toEqual([2, 2, 2]);
      // Stops 4-432 never block again, whether or not the pause write landed.
      expect(exits.slice(3)).toEqual(Array(429).fill(0));
      expect(pauses.length).toBeGreaterThanOrEqual(1);
      expect(pauses[0]!.outcome).toBe(
        "stalled at gating after 3 blocked stops — reply merge #950",
      );
      // A landed pause is written once (later stops see needs-human); a failed one is retried but never blocks.
      if (pause === "landed") expect(pauses).toHaveLength(1);
    }
    expect(TURN_BLOCK_LIMIT + STAGNATION_PAUSE_LIMIT).toBe(4);
  });

  it("surfaces the one reply to the owner as a Stop-hook systemMessage only when the pause landed", async () => {
    const landed = await replayStops({
      stops: 4,
      state: fakeState("gating", { pr: 950 }),
      stdin: (i) => JSON.stringify({ stop_hook_active: i > 1 }),
    });
    expect(landed.outs).toHaveLength(1);
    expect(JSON.parse(landed.outs[0]!)).toEqual({
      systemMessage:
        "flow paused this pipeline (needs-human): stalled at gating after 3 blocked stops — reply merge #950.",
    });
    const failed = await replayStops({
      stops: 4,
      state: fakeState("gating", { pr: 950 }),
      stdin: (i) => JSON.stringify({ stop_hook_active: i > 1 }),
      pause: "failed",
    });
    expect(failed.outs).toEqual([]);
    expect(failed.errs.join("")).toContain(
      "could not record a needs-human pause",
    );
  });

  it("names `done` (the needs-human confirming reply) as the one reply at a non-merge phase", async () => {
    const { exits, pauses } = await replayStops({
      stops: 4,
      state: fakeState("verifying", { pr: 12 }),
      stdin: (i) => JSON.stringify({ stop_hook_active: i > 1 }),
    });
    expect(exits).toEqual([2, 2, 2, 0]);
    expect(pauses).toHaveLength(1);
    expect(pauses[0]!.outcome).toBe(
      "stalled at verifying after 3 blocked stops — reply done",
    );
  });

  it("falls back to `done` at merging when state has no PR number", async () => {
    const { pauses } = await replayStops({
      stops: 4,
      state: fakeState("merging"),
      stdin: (i) => JSON.stringify({ stop_hook_active: i > 1 }),
    });
    expect(pauses[0]!.outcome).toContain("reply done");
  });

  it("after the first nudge, stops with a running subagent or shell exit 0 uncounted and never pause", async () => {
    for (const type of ["subagent", "shell", "monitor", "workflow"]) {
      const { exits, pauses, turn } = await replayStops({
        stops: 12,
        state: fakeState("gating", { pr: 5 }),
        stdin: (i) =>
          JSON.stringify({
            stop_hook_active: i > 1,
            background_tasks:
              i > 1 ? [{ id: "t1", type, status: "running" }] : [],
          }),
      });
      expect(exits[0]).toBe(2);
      expect(exits.slice(1)).toEqual(Array(11).fill(0));
      expect(pauses).toEqual([]);
      expect(turn!.blockCount).toBe(TURN_BLOCK_LIMIT);
      expect(turn!.exemptCount).toBe(11);
    }
  });

  it("after BACKGROUND_EXEMPT_LIMIT exempt stops at one phase, stops count again and the run pauses", async () => {
    const stops = 1 + BACKGROUND_EXEMPT_LIMIT + 3;
    const { exits, pauses } = await replayStops({
      stops,
      state: fakeState("gating", { pr: 5 }),
      stdin: (i) =>
        JSON.stringify({
          stop_hook_active: i > 1,
          background_tasks: i > 1 ? [{ type: "shell" }] : [],
        }),
    });
    expect(exits.slice(1, 1 + BACKGROUND_EXEMPT_LIMIT)).toEqual(
      Array(BACKGROUND_EXEMPT_LIMIT).fill(0),
    );
    // Stops past the cap count: stagnation blocks, then the bounded pause.
    expect(exits.slice(1 + BACKGROUND_EXEMPT_LIMIT)).toEqual([2, 2, 0]);
    expect(pauses).toHaveLength(1);
  });

  it("exemptCount survives a stop_hook_active:false turn boundary at the same phase", async () => {
    const state = fakeState("gating", { pr: 5 });
    let turn: TurnTracking | null = fakeTracking({
      blockCount: TURN_BLOCK_LIMIT,
      lastPhase: "gating",
      exemptCount: 7,
    });
    const { deps } = makeDeps({
      stdin: JSON.stringify({
        stop_hook_active: false,
        background_tasks: [{ type: "shell" }],
      }),
      slug: "demo",
      state,
    });
    deps.readTurn = () => turn;
    deps.writeTurn = (t) => {
      turn = t;
    };
    // New turn: blockCount rebuilds at 0, so the first stop gets the nudge...
    expect(await run(deps)).toBe(2);
    expect(turn!.exemptCount).toBe(7);
    // ...and the following same-turn stop is exempt, continuing the count.
    const second = makeDeps({
      stdin: JSON.stringify({
        stop_hook_active: true,
        background_tasks: [{ type: "shell" }],
      }),
      slug: "demo",
      state,
    });
    second.deps.readTurn = () => turn;
    second.deps.writeTurn = (t) => {
      turn = t;
    };
    expect(await run(second.deps)).toBe(0);
    expect(turn!.exemptCount).toBe(8);
  });

  it("a phase change resets the exempt count and re-baselines lastPhase (blockCount is kept)", async () => {
    const { deps, writeTurn } = makeDeps({
      stdin: JSON.stringify({ stop_hook_active: true }),
      slug: "demo",
      state: fakeState("merging"),
      turnTracking: fakeTracking({
        blockCount: TURN_BLOCK_LIMIT + 1,
        lastPhase: "gating",
        exemptCount: 20,
      }),
    });
    expect(await run(deps)).toBe(0);
    const written = writeTurn.mock.calls.at(-1)![0] as TurnTracking;
    expect(written.lastPhase).toBe("merging");
    expect(written.exemptCount).toBeUndefined();
  });

  it("an empty background_tasks array exempts nothing", () => {
    expect(hasWakingBackgroundWork([])).toBe(false);
    expect(hasWakingBackgroundWork(undefined)).toBe(false);
    expect(hasWakingBackgroundWork([{ status: "pending" }])).toBe(true);
  });
});

describe("reminders name commands, not display labels", () => {
  it("buildReminder and buildStagnationReminder name needs-human and the pause command, with no uppercase end-state labels", () => {
    const joined = [
      ...buildReminder("gating", "step 10 (merge)"),
      ...buildStagnationReminder("gating", 2),
    ].join("\n");
    expect(joined).toContain("needs-human");
    expect(joined).toContain("flow-gate-summary --status needs-human");
    expect(joined).not.toMatch(/NEEDS HUMAN|MERGED|GATED/);
    expect(joined).toContain("DO NOT END THE TURN");
    expect(joined).toContain("phase has not advanced");
  });
});

describe("flow-stop-guard leftover sweep", () => {
  function sweepResult(
    over: Partial<WorktreeOrphanSweepResult> = {},
  ): WorktreeOrphanSweepResult {
    return {
      ran: true,
      act: true,
      busyOnly: true,
      found: [
        {
          pid: 1,
          pgid: 9,
          ageSec: 720,
          groupCpuRatio: 0.9,
          busy: true,
          command0: "sleep",
          descendants: [],
        },
      ],
      signalled: [1, 2, 3],
      killed: [],
      stillAlive: [],
      skippedRecycled: [],
      ...over,
    };
  }

  async function runWith(
    state: PipelineState,
    sweep: Deps["sweepOrphans"],
    stdin = "",
  ) {
    const s = makeDeps({ slug: state.slug, state, stdin });
    const outs: string[] = [];
    const recorded: Array<[string, number]> = [];
    const code = await run({
      ...s.deps,
      writeOut: (o) => outs.push(o),
      sweepOrphans: sweep,
      recordStops: (slug, n) => recorded.push([slug, n]),
    });
    return { code, outs, errs: s.errLines, recorded };
  }

  it("formats the notice and omits it when nothing was stopped", () => {
    expect(orphanNotice(sweepResult())).toContain(
      "flow stopped 3 leftover processes from this pipeline's worktree (sleep; busy, oldest 12 min)",
    );
    expect(orphanNotice(sweepResult({ stillAlive: [2] }))).toContain(
      "1 did not exit.",
    );
    expect(
      orphanNotice(sweepResult(), { guidance: "use run_in_background" }),
    ).toContain("use run_in_background");
    expect(orphanNotice(sweepResult({ signalled: [] }))).toBeNull();
    expect(orphanNotice(null)).toBeNull();
  });

  it("emits one systemMessage on an exit-0 terminal stop and records the own slug's count", async () => {
    const r = await runWith(fakeState("gated", { worktree: "/w/demo" }), () =>
      sweepResult(),
    );
    expect(r.code).toBe(0);
    expect(r.outs).toHaveLength(1);
    expect(JSON.parse(r.outs[0]!).systemMessage).toContain(
      "flow stopped 3 leftover processes",
    );
    expect(r.recorded).toEqual([["demo", 3]]);
  });

  it("writes a stderr line on an exit-2 block", async () => {
    const r = await runWith(
      fakeState("implementing", { worktree: "/w/demo" }),
      () => sweepResult(),
    );
    expect(r.code).toBe(2);
    expect(r.outs).toEqual([]);
    expect(r.errs.join("")).toContain("flow stopped 3 leftover processes");
  });

  it("merges the notice into the single needs-human systemMessage", async () => {
    const s = makeDeps({
      slug: "demo",
      state: fakeState("gating", { pr: 950, worktree: "/w/demo" }),
      stdin: JSON.stringify({ stop_hook_active: true }),
      turnTracking: fakeTracking({
        blockCount: TURN_BLOCK_LIMIT + STAGNATION_PAUSE_LIMIT - 1,
        lastPhase: "gating",
      }),
    });
    const outs: string[] = [];
    const code = await run({
      ...s.deps,
      writeOut: (o) => outs.push(o),
      sweepOrphans: () => sweepResult(),
      recordStops: () => {},
    });
    expect(code).toBe(0);
    expect(outs).toHaveLength(1);
    const msg = JSON.parse(outs[0]!).systemMessage as string;
    expect(msg).toContain("flow paused this pipeline (needs-human)");
    expect(msg).toContain("flow stopped 3 leftover processes");
  });

  it("stays silent and records nothing for an idle-only result", async () => {
    const r = await runWith(fakeState("gated", { worktree: "/w/demo" }), () =>
      sweepResult({ signalled: [], found: [] }),
    );
    // The only message is the close-verdict line (gated, no block); the idle
    // sweep adds nothing to it.
    expect(r.outs).toHaveLength(1);
    expect(JSON.parse(r.outs[0]!).systemMessage).not.toContain("leftover");
    expect(r.recorded).toEqual([]);
  });

  it("keeps the same exit code when the sweep throws", async () => {
    const throwing = () => {
      throw new Error("ps blew up");
    };
    const blocked = await runWith(
      fakeState("implementing", { worktree: "/w/demo" }),
      throwing,
    );
    const ended = await runWith(
      fakeState("gated", { worktree: "/w/demo" }),
      throwing,
    );
    expect([blocked.code, ended.code]).toEqual([2, 0]);
    expect(ended.outs).toHaveLength(1);
    expect(JSON.parse(ended.outs[0]!).systemMessage).not.toContain("leftover");
  });

  it("does not sweep when the state has no worktree", async () => {
    const sweep = vi.fn(() => sweepResult());
    await runWith(fakeState("gated"), sweep);
    expect(sweep).not.toHaveBeenCalled();
  });
});

describe("close-verdict hook line", () => {
  const item = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    title: `idea ${id}`,
    source: "pr-review",
    at: "t",
    ...extra,
  });

  type Harness = {
    code: number;
    outs: string[];
    published: PipelineState[];
    recordCalls: Array<Array<{ title: string; kind: string }>>;
    consumed: number;
    msgs: string[];
  };

  async function runAt(
    state: PipelineState,
    opts: {
      message?: string;
      gate?: Record<string, unknown> | null;
      noRecord?: boolean;
    } = {},
  ): Promise<Harness> {
    const { deps } = makeDeps({
      stdin: JSON.stringify({ last_assistant_message: opts.message }),
      slug: "demo",
      state,
    });
    const h: Harness = {
      code: -1,
      outs: [],
      published: [],
      recordCalls: [],
      consumed: 0,
      msgs: [],
    };
    deps.writeOut = (s) => void h.outs.push(s);
    deps.publishBadges = (s) => void h.published.push(s);
    deps.readGatePause = () => (opts.gate ?? null) as never;
    deps.consumeGatePause = () => void h.consumed++;
    if (!opts.noRecord) {
      deps.recordItems = (_slug, items) => {
        h.recordCalls.push(items);
        // The real recorder's filtering: a restated row is its to skip.
        return appendRecorded(state, items, () => "t").state;
      };
    }
    h.code = await run(deps);
    h.msgs = h.outs.map((o) => JSON.parse(o).systemMessage as string);
    return h;
  }

  const block = (extra: string): string =>
    `### Merged\n\n**TLDR:** Done.\n\n${extra}\n\n**Next action:** flow done demo`;

  it("prints the verdict naming the open item and flow done, exit 0", async () => {
    const h = await runAt(fakeState("merged", { untracked: [item(1)] }), {
      message: block("**Untracked:** #1 idea 1"),
    });
    expect(h.code).toBe(0);
    expect(h.msgs).toHaveLength(1);
    expect(h.msgs[0]).toContain("✗ not ready to close — 1 item undecided");
    expect(h.msgs[0]).toContain("#1 idea 1");
    expect(h.msgs[0]).toContain("flow done demo");
  });

  it("is silent when the message carries a matching WINDOW row", async () => {
    const h = await runAt(fakeState("merged"), {
      message: block("**Window:** ✓ safe to close — nothing recorded as open"),
    });
    expect(h.outs).toEqual([]);
  });

  it("speaks when the WINDOW row's verdict word disagrees with the ledger", async () => {
    const h = await runAt(fakeState("merged", { untracked: [item(1)] }), {
      message: block("**Window:** ✓ safe to close — nothing recorded as open"),
    });
    expect(h.msgs[0]).toContain("✗ not ready");
  });

  it("records an un-numbered bullet, names its new id, and republishes the badge", async () => {
    const h = await runAt(fakeState("merged"), {
      message: block("**Untracked:**\n- serialize parallel suites"),
    });
    expect(h.recordCalls[0]).toEqual([
      { title: "serialize parallel suites", kind: "work" },
    ]);
    expect(h.msgs[0]).toContain(
      "#1 serialize parallel suites (recorded just now)",
    );
    expect(h.published).toHaveLength(1);
    expect(h.published[0]?.untracked?.map((i) => i.title)).toEqual([
      "serialize parallel suites",
    ]);
  });

  it("harvests bullets only, never count lines or sentinels", async () => {
    const h = await runAt(fakeState("merged"), {
      message: block(
        "**Untracked:**\n5 findings fixed, 0 deferred\ncheckpointed: saved\n- real idea",
      ),
    });
    expect(h.recordCalls[0]).toEqual([{ title: "real idea", kind: "work" }]);
  });

  it("records Manual action bullets as manual items", async () => {
    const h = await runAt(fakeState("merged"), {
      message: block("**Manual action:**\n- run flow ls once"),
    });
    expect(h.recordCalls[0]).toEqual([
      { title: "run flow ls once", kind: "manual" },
    ]);
  });

  it("harvests Unsolved at merged but not at gated", async () => {
    const merged = await runAt(fakeState("merged"), {
      message: block("**Unsolved:**\n- leftover bug"),
    });
    expect(merged.recordCalls[0]).toEqual([
      { title: "leftover bug", kind: "work" },
    ]);
    const gated = await runAt(fakeState("gated"), {
      message: block("**Unsolved:**\n- unticked test step"),
    });
    expect(gated.recordCalls).toEqual([]);
  });

  describe("dropped and observed rows", () => {
    const manual = item(1, {
      title: "gh workflow run deploy.yml",
      source: "turn-end",
      kind: "manual",
    });

    async function withSeams(
      state: PipelineState,
      seams: {
        record?: (s: PipelineState) => PipelineState;
        gh?: () => { stdout: string; exitCode: number };
        message?: string;
      },
    ) {
      const { deps } = makeDeps({
        stdin: JSON.stringify({ last_assistant_message: seams.message }),
        slug: "demo",
        state,
      });
      const outs: string[] = [];
      const calls = { observe: 0 };
      deps.writeOut = (s) => void outs.push(s);
      deps.publishBadges = () => {};
      if (seams.record) deps.recordItems = () => seams.record!(state);
      deps.observeRows = (slug, current) => {
        calls.observe++;
        return observeAndSave(slug, current, {
          gh: seams.gh ?? (() => ({ stdout: "[]", exitCode: 0 })),
          read: () => current,
          write: () => {},
          defaultBranch: () => "main",
        });
      };
      const code = await run(deps);
      const msgs = outs.map((o) => JSON.parse(o).systemMessage as string);
      return { code, text: msgs.join("\n"), calls };
    }

    it("names dropped rows, offering file only for work rows", async () => {
      const dropped = (id: number, kind?: "manual") =>
        item(id, { kind, droppedAt: "t", dropReason: "below bar" });
      const h = await withSeams(fakeState("merged"), {
        message: block("**Untracked:**\n- a\n- b"),
        record: (s) => ({
          ...s,
          untracked: [dropped(5), dropped(7, "manual")],
        }),
      });

      expect(h.text).toContain(
        'flow: dropped 2 rows whose own text says no action is needed: #5 "idea 5" (below bar), #7 "idea 7" (below bar); file #5 keeps one',
      );
      expect(h.text).not.toContain("recorded just now");
    });

    it("prints the evidence when a manual row's workflow ran", async () => {
      const h = await withSeams(
        fakeState("merged", { untracked: [{ ...manual, at: "2026-01-01" }] }),
        {
          gh: () => ({
            stdout: JSON.stringify([
              {
                url: "https://example.invalid/1",
                createdAt: "2026-01-02T00:00:00Z",
                headBranch: "main",
                event: "workflow_dispatch",
                conclusion: "success",
              },
            ]),
            exitCode: 0,
          }),
        },
      );

      expect(h.text).toContain(
        "flow: #1 is done: the workflow ran successfully on 2026-01-02 (https://example.invalid/1)",
      );
      expect(h.text).toContain("0 recorded items open");
    });

    it("leaves the row open and exits 0 when gh times out", async () => {
      const h = await withSeams(fakeState("merged", { untracked: [manual] }), {
        gh: () => {
          throw new Error("ETIMEDOUT");
        },
      });

      expect(h.code).toBe(0);
      expect(h.text).not.toContain("is done");
      expect(h.text).toContain("not ready to close");
    });

    it("asks GitHub nothing without an eligible row or at needs-human", async () => {
      const none = await withSeams(fakeState("merged"), {});
      const stalled = await withSeams(
        fakeState("needs-human", { untracked: [manual] }),
        {},
      );

      expect(none.calls.observe + stalled.calls.observe).toBe(0);
    });
  });

  it("republishes at a verdict-phase turn end even when nothing was recorded", async () => {
    const h = await runAt(fakeState("gated"), {
      message: block("**Untracked:** none"),
    });
    expect(h.recordCalls).toEqual([]);
    expect(h.published).toHaveLength(1);
  });

  it("republishes badges only, never records or speaks, at a pending feature phase or an epic-design window", async () => {
    const working = await runAt(fakeState("plan-pending-review"), {
      message: block("**Untracked:**\n- stray bullet"),
    });
    expect(working.published).toHaveLength(1);
    expect(working.recordCalls).toEqual([]);
    expect(working.msgs).toEqual([]);
    const epic = await runAt(
      fakeState("needs-human", { kind: "epic-design" }),
      {
        message: block("**Untracked:** none"),
      },
    );
    expect(epic.published).toHaveLength(1);
    expect(epic.recordCalls).toEqual([]);
  });

  it("never republishes an untiered epic-run window", async () => {
    const run = await runAt(fakeState("needs-human", { kind: "epic-run" }), {
      message: block("**Untracked:** none"),
    });
    expect(run.published).toEqual([]);
  });

  it("treats an unconsumed gate record as the block once, then hedges on a block-less reply", async () => {
    const gate = {
      phase: "merged",
      at: "t",
      source: "gate",
      window: "✓ safe to close — nothing recorded as open",
    };
    const first = await runAt(fakeState("merged"), { gate });
    expect(first.outs).toEqual([]);
    expect(first.consumed).toBe(1);
    const later = await runAt(fakeState("merged"), {
      gate: { ...gate, consumed: true },
    });
    expect(later.msgs[0]).toContain(
      "0 recorded items open — this reply had no status block",
    );
    expect(later.msgs[0]).not.toContain("safe to close");
  });

  it("never says safe to close for a block-less reply with an empty ledger", async () => {
    const h = await runAt(fakeState("merged"), {});
    expect(h.msgs[0]).toContain(
      "0 recorded items open — this reply had no status block",
    );
    expect(h.msgs[0]).toContain("flow done demo");
  });

  it("covers gated and needs-human windows", async () => {
    const gated = await runAt(fakeState("gated"), { message: block("") });
    expect(gated.msgs[0]).toContain("✗ not ready to close — PR not merged");
    const stalled = await runAt(fakeState("needs-human"), {
      message: block(""),
    });
    expect(stalled.msgs[0]).toContain("pipeline stalled");
  });

  it("leaves pending phases and epic windows untouched", async () => {
    const pending = await runAt(fakeState("plan-pending-review"), {
      message: block("**Untracked:**\n- idea"),
    });
    expect(pending.outs).toEqual([]);
    expect(pending.recordCalls).toEqual([]);
    const epic = await runAt(fakeState("merged", { kind: "epic-run" }), {
      message: block("**Untracked:**\n- idea"),
    });
    expect(epic.outs).toEqual([]);
    expect(epic.recordCalls).toEqual([]);
  });

  it("stays exit 0 and silent when a seam throws", async () => {
    const { deps, errLines } = makeDeps({
      stdin: JSON.stringify({
        last_assistant_message: block("**Untracked:**\n- idea"),
      }),
      slug: "demo",
      state: fakeState("merged"),
    });
    deps.recordItems = () => {
      throw new Error("disk full");
    };
    deps.writeOut = () => {};
    expect(await run(deps)).toBe(0);
    expect(errLines).toEqual([]);
  });

  it("verdictNotice returns null for working and n/a verdicts", () => {
    expect(
      verdictNotice(
        { kind: "working", reason: "r", openItems: [], steps: [] },
        null,
        "demo",
        [],
      ),
    ).toBeNull();
    expect(
      verdictNotice(
        { kind: "n/a", reason: "", openItems: [], steps: [] },
        null,
        "demo",
        [],
      ),
    ).toBeNull();
  });
});

describe("owner-pause checkpoint line", () => {
  const SAFE_LINE =
    "flow: ✓ safe to /clear — this question and flow's latest reply are saved.";
  const NOTES_LINE =
    "flow: ✓ safe to /clear — the notes carry over, and nothing restarts by itself.";
  type SaveInput = Parameters<NonNullable<Deps["savePauseCheckpoint"]>>[0];

  async function runPause(
    state: PipelineState,
    opts: {
      stdin?: Record<string, unknown>;
      result?: PauseSave | (() => never);
      kind?: PipelineKind | null;
      prior?: Record<string, unknown> | null;
      extra?: Partial<Deps>;
    } = {},
  ) {
    const { deps } = makeDeps({
      stdin: JSON.stringify(opts.stdin ?? { last_assistant_message: "Q?" }),
      slug: "demo",
      state,
    });
    const calls: SaveInput[] = [];
    const outs: string[] = [];
    const errs: string[] = [];
    deps.writeOut = (s) => void outs.push(s);
    deps.writeErr = (s) => void errs.push(s);
    deps.savePauseCheckpoint = (input) => {
      calls.push(input);
      const r = opts.result ?? { safe: true, resumes: true, kept: "both" };
      return typeof r === "function" ? r() : r;
    };
    deps.resolveKind = () => opts.kind ?? null;
    deps.readPriorPause = () => (opts.prior ?? null) as never;
    Object.assign(deps, opts.extra ?? {});
    const code = await run(deps);
    return {
      code,
      calls,
      outs,
      errs,
      lines: outs.flatMap((o) =>
        (JSON.parse(o).systemMessage as string).split("\n"),
      ),
    };
  }

  const ownerPauses = [...TERMINAL_PHASES, ...PENDING_PHASES].filter(
    isOwnerPausePhase,
  );

  it.each(ownerPauses)("prints the line last at %s", async (phase) => {
    const r = await runPause(fakeState(phase));
    expect(r.code).toBe(0);
    expect(r.calls).toHaveLength(1);
    expect(r.outs).toHaveLength(1);
    expect(r.lines[r.lines.length - 1]).toBe(SAFE_LINE);
  });

  it.each([
    "ci-wait-pending",
    "plan-review-pending",
    "epic-plan-review-pending",
  ])("prints no line and never saves at the machine wait %s", async (phase) => {
    const r = await runPause(fakeState(phase));
    expect(r.calls).toEqual([]);
    expect(r.outs).toEqual([]);
  });

  it("prints no line and never saves on a blocked stop", async () => {
    const r = await runPause(fakeState("implementing"));
    expect(r.code).toBe(2);
    expect(r.calls).toEqual([]);
    expect(r.outs).toEqual([]);
  });

  it("emits ONE JSON object, the close verdict first and the line last on its own line", async () => {
    const r = await runPause(
      fakeState("merged", {
        untracked: [
          { id: 1, title: "idea 1", source: "pr-review", at: "t" },
        ] as never,
      }),
      { stdin: { last_assistant_message: "### Merged\n\n**TLDR:** Done." } },
    );
    expect(r.outs).toHaveLength(1);
    const msg = JSON.parse(r.outs[0]!).systemMessage as string;
    const lines = msg.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("✗ not ready to close — 1 item undecided");
    expect(lines[1]).toBe(SAFE_LINE);
  });

  it("passes the stall text and a null prior pause, and prints the notes-only form with no worktree", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "flow-stop-stall-"));
    try {
      const gating = fakeState("gating", {
        pr: 950,
        createdAt: "2026-01-01T00:00:00.000Z",
        phaseLog: [{ phase: "gating", at: "2026-01-01T00:00:00.000Z" }],
      });
      writeState(gating, tmp);
      let turn: TurnTracking | null = null;
      const outs: string[] = [];
      const inputs: SaveInput[] = [];
      const exits: number[] = [];
      for (let i = 1; i <= 4; i++) {
        const { deps } = makeDeps({
          stdin: JSON.stringify({
            stop_hook_active: i > 1,
            last_assistant_message: "model reply",
          }),
          slug: "demo",
          state: gating,
        });
        deps.loadState = (slug) => readState(slug, tmp);
        deps.readTurn = () => turn;
        deps.writeTurn = (t) => {
          turn = t;
        };
        deps.writeOut = (s) => void outs.push(s);
        deps.writePause = (state, outcome) => {
          writeState(
            {
              ...state,
              phase: "needs-human",
              phaseLog: [
                ...(state.phaseLog ?? []),
                { phase: "needs-human", outcome, at: nowIso() },
              ],
            },
            tmp,
          );
          return true;
        };
        deps.readPriorPause = () =>
          ({ phase: "needs-human", at: "t", tldr: "old" }) as never;
        deps.resolveKind = () => "feature";
        deps.savePauseCheckpoint = (input) => {
          inputs.push(input);
          return ensurePauseCheckpoint(input, tmp);
        };
        exits.push(await run(deps));
      }
      expect(exits).toEqual([2, 2, 2, 0]);
      expect(outs).toHaveLength(1);
      expect(inputs).toHaveLength(1);
      expect(inputs[0]!.priorPause).toBeNull();
      expect(inputs[0]!.message).toContain(
        "stalled at gating after 3 blocked stops — reply merge #950",
      );
      const lines = (JSON.parse(outs[0]!).systemMessage as string).split("\n");
      expect(lines[0]).toContain("flow paused this pipeline (needs-human)");
      expect(lines[lines.length - 1]).toBe(NOTES_LINE);
      expect(
        fs.readFileSync(checkpointBodyPath("demo", tmp), "utf8"),
      ).toContain("stalled at gating");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("prints the question form for an epic run, and nothing while background work wakes it", async () => {
    const epic = fakeState("epic-approved", { kind: "epic-run" });
    const quiet = await runPause(epic, { kind: "epic-run" });
    expect(quiet.lines).toEqual([SAFE_LINE]);
    const busy = await runPause(epic, {
      kind: "epic-run",
      stdin: {
        last_assistant_message: "waiting",
        background_tasks: [{ id: "a", status: "running" }],
      },
    });
    expect(busy.calls).toEqual([]);
    expect(busy.outs).toEqual([]);
  });

  it("still saves and prints the line at a feature pause while background work runs", async () => {
    const r = await runPause(fakeState("plan-pending-review"), {
      kind: "feature",
      stdin: {
        last_assistant_message: "Approve?",
        background_tasks: [{ id: "a", status: "running" }],
      },
    });
    expect(r.calls).toHaveLength(1);
    expect(r.lines).toEqual([SAFE_LINE]);
  });

  it("prints the failure form, keeps exit 0, when the save fails or throws", async () => {
    const failed = await runPause(fakeState("gated"), {
      result: { safe: false, reason: "this run's record is missing" },
    });
    expect(failed.code).toBe(0);
    expect(failed.lines[failed.lines.length - 1]).toBe(
      pauseCheckpointLine({
        safe: false,
        reason: "this run's record is missing",
      }),
    );
    const thrown = await runPause(fakeState("gated"), {
      result: () => {
        throw new Error("disk\nfull");
      },
    });
    expect(thrown.code).toBe(0);
    expect(thrown.lines[thrown.lines.length - 1]).toBe(
      'flow: ✗ do not /clear yet — this stop could not be saved (flow could not write its notes); clearing now could lose this question. Say "checkpoint this" to retry.',
    );
    expect(thrown.errs.join("")).toContain("disk full");
    expect(thrown.lines.join("\n")).not.toContain("disk");
  });

  it("still saves when dirty epic metadata returns early", async () => {
    const r = await runPause(fakeState("gated", { repo: "/tmp/repo" }), {
      extra: {
        dirtyEpicPaths: () => [".flow/epics/e1/status.json"],
        repoCommitState: () => "rebase",
      },
    });
    expect(r.code).toBe(0);
    expect(r.calls).toHaveLength(1);
    expect(r.lines[r.lines.length - 1]).toBe(SAFE_LINE);
  });

  it("reads the gate record before the verdict hook consumes it", async () => {
    const order: string[] = [];
    const gate = { phase: "gated", at: "t", source: "gate", tldr: "gate" };
    const r = await runPause(fakeState("gated"), {
      stdin: { last_assistant_message: "ok" },
      extra: {
        readPriorPause: () => {
          order.push("read-prior");
          return gate as never;
        },
        readGatePause: () => gate as never,
        consumeGatePause: () => void order.push("consume"),
      },
    });
    expect(order).toEqual(["read-prior", "consume"]);
    expect(r.calls[0]!.priorPause).toEqual(gate);
  });

  it("saves only when the turn did not, with the hook's own marker never counting as fresh (real files)", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "flow-stop-real-"));
    const slug = "demo";
    const seedPhase = (phase: string, extra: Partial<PipelineState> = {}) =>
      writeState(
        {
          slug,
          phase,
          repo: "/tmp/repo",
          updatedAt: "2026-01-01T00:00:00.000Z",
          createdAt: "2026-01-01T00:00:00.000Z",
          phaseLog: [{ phase, at: "2026-01-01T00:00:00.000Z" }],
          ...extra,
        },
        tmp,
      );
    const stop = async (message: string, active: boolean) => {
      const { deps } = makeDeps({ slug });
      deps.readStdin = async () =>
        JSON.stringify({
          stop_hook_active: active,
          last_assistant_message: message,
        });
      deps.nowIso = nowIso;
      deps.loadState = (s) => readState(s, tmp);
      deps.readTurn = (s) => readTurnTracking(s, tmp);
      deps.writeTurn = (t) => writeTurnTracking(t, tmp);
      deps.recordPause = (s, ph, m) => recordLastPause(s, ph, m, tmp);
      deps.readPriorPause = (s) => readLastPause(s, tmp);
      deps.resolveKind = () => "feature";
      deps.savePauseCheckpoint = (i) => ensurePauseCheckpoint(i, tmp);
      deps.writeOut = () => {};
      return run(deps);
    };
    const arm = (text: string) => {
      fs.mkdirSync(checkpointDir(slug, tmp), { recursive: true });
      fs.writeFileSync(checkpointBodyPath(slug, tmp), text);
      fs.writeFileSync(checkpointMarkerPath(slug, tmp), `${slug}\n`);
    };
    const note = () => fs.readFileSync(checkpointBodyPath(slug, tmp), "utf8");
    try {
      seedPhase("plan-pending-review");
      arm("supervisor note\n");
      expect(await stop("Approve the plan?", false)).toBe(0);
      expect(note()).toBe("supervisor note\n");

      expect(await stop("follow-up two", false)).toBe(0);
      expect(note().startsWith("supervisor note\n")).toBe(true);
      expect(note()).toContain("follow-up two");

      expect(await stop("follow-up three", false)).toBe(0);
      expect(note()).toContain("follow-up three");
      expect(note().startsWith("supervisor note\n")).toBe(true);

      seedPhase("implementing", {
        phaseLog: [
          { phase: "plan-pending-review", at: "2026-01-01T00:00:00.000Z" },
          { phase: "implementing", at: "2026-01-01T00:00:01.000Z" },
        ],
        checkpoint: undefined,
      });
      arm("armed before the block\n");
      // Pin the marker after the recorded stop instead of racing it by a millisecond.
      const after = new Date(Date.now() + 60_000);
      fs.utimesSync(checkpointMarkerPath(slug, tmp), after, after);
      const armedAt = nowIso();
      seedPhase("implementing", {
        phaseLog: [
          { phase: "plan-pending-review", at: "2026-01-01T00:00:00.000Z" },
          { phase: "implementing", at: "2026-01-01T00:00:01.000Z" },
        ],
        checkpoint: { site: "plan-approval", phase: "implementing", armedAt },
      });
      expect(await stop("working", false)).toBe(2);
      seedPhase("checkpoint-pending-clear", {
        phaseLog: [
          { phase: "implementing", at: "2026-01-01T00:00:01.000Z" },
          { phase: "checkpoint-pending-clear", at: nowIso() },
        ],
        checkpoint: { site: "plan-approval", phase: "implementing", armedAt },
      });
      expect(await stop("saved", true)).toBe(0);
      expect(note()).toBe("armed before the block\n");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
