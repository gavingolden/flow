import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decide,
  gatherInputs,
  hasPrReviewCommit,
  parseArgs,
  probeCi,
  probeCombiningOnlyRerun,
  probeSkillAdditions,
  run,
  CONTINUE_PHASE_BY_STEP,
  NO_INFLIGHT_WORK_PHASES,
  TERMINAL_PHASE_SET,
  type DecisionResult,
  type GhRunner,
  type GitRunner,
  type HeadCommit,
  type Inputs,
  type WorktreeInfo,
} from "./flow-resume-decide";
import { checkpointBodyPath, run as checkpointRun } from "./flow-checkpoint";
import {
  EPIC_PHASES,
  readState,
  writeState,
  type PipelineState,
  PENDING_PHASES,
  TERMINAL_EXIT_TRANSITIONS,
  TERMINAL_PHASES,
} from "./lib/state";

// ---------------------------------------------------------------------------
// makeInputs(): default Inputs that lands at the auto-merge gate.
// Each test overrides the field(s) it cares about.
// ---------------------------------------------------------------------------

const PRESENT_WORKTREE: WorktreeInfo = { kind: "present", path: "/tmp/wt" };

function baseState(overrides: Partial<PipelineState> = {}): PipelineState {
  return {
    slug: "test",
    phase: "reviewing",
    repo: "/tmp/repo",
    worktree: "/tmp/wt",
    updatedAt: "2026-04-30T12:00:00Z",
    ...overrides,
  };
}

function makeInputs(overrides: Partial<Inputs> = {}): Inputs {
  return {
    slug: "test",
    state: baseState(),
    worktree: PRESENT_WORKTREE,
    planExists: true,
    checkpointExists: false,
    checkpointMarkerExists: false,
    checkpointPath: "/tmp/.flow/state/checkpoints/test/checkpoint.md",
    pr: {
      kind: "found",
      state: "OPEN",
      number: 100,
      url: "https://x/y/pull/100",
    },
    hasSkillAdditions: false,
    ciState: { kind: "all-terminal" },
    headCommit: { subject: "review: applied findings", body: "" },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Pre-tree edge cases
// ---------------------------------------------------------------------------

describe("decide() — pre-tree edge cases", () => {
  it("returns terminal when state.phase is 'merged'", () => {
    const r = decide(makeInputs({ state: baseState({ phase: "merged" }) }));
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toContain("merged");
  });

  it("returns terminal when state.phase is 'gated' and NO checkpoint marker is present (unchanged)", () => {
    // gated is normally terminal; without the one-shot checkpoint.pending
    // marker it resolves to terminal exactly as before the feedback mode.
    const r = decide(
      makeInputs({
        state: baseState({ phase: "gated" }),
        checkpointMarkerExists: false,
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toContain("gated");
  });

  it("resolves gated + checkpoint marker present → 'gated-feedback' with .context.pr populated (Story 1)", () => {
    // A gated pipeline whose worktree carries a checkpoint.pending marker is a
    // feedback-mode resume point: take a bug callout → /flow-coder → re-verify →
    // re-gate. The branch self-populates .context.pr (it precedes the general
    // PR-population line) so Resume mode has PR context.
    const r = decide(
      makeInputs({
        state: baseState({ phase: "gated" }),
        worktree: PRESENT_WORKTREE,
        checkpointMarkerExists: true,
        checkpointExists: true,
        pr: {
          kind: "found",
          state: "OPEN",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(r.resumeAt).toBe("gated-feedback");
    expect(r.reason).toBe("gated-with-checkpoint-marker");
    expect(r.context.pr).toBe(100);
    expect(r.context.prState).toBe("OPEN");
    expect(r.context.checkpointExists).toBe(true);
  });

  it("returns terminal for gated + marker present but worktree gone (no feedback without a live worktree)", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "gated" }),
        worktree: { kind: "absent-from-state" },
        checkpointMarkerExists: true,
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toContain("gated");
  });

  it("routes gated + marker + worktree present to step-9 MERGED-cleanup (NOT gated-feedback) when the PR was merged externally", () => {
    // The PR-OPEN guard: a gated pipeline whose PR is merged on GitHub still
    // carries marker + worktree (gatherInputs de-short-circuits gated I/O), so
    // it must fall through to the merged-worktree-cleanup resolution rather than
    // entering feedback mode on an already-merged PR (which would leave the
    // worktree/branch uncleaned).
    const r = decide(
      makeInputs({
        state: baseState({ phase: "gated" }),
        worktree: PRESENT_WORKTREE,
        checkpointMarkerExists: true,
        checkpointExists: true,
        pr: {
          kind: "found",
          state: "MERGED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(r.resumeAt).toBe("step-9");
    expect(r.reason).toBe("pr-merged-worktree-still-exists");
    expect(r.context.prState).toBe("MERGED");
  });

  it("returns terminal (pr-merged-worktree-cleaned-up) for gated + marker when the PR merged externally and the worktree is already gone", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "gated" }),
        worktree: { kind: "absent-from-state" },
        checkpointMarkerExists: true,
        pr: {
          kind: "found",
          state: "MERGED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toBe("pr-merged-worktree-cleaned-up");
  });

  it("escalates gated + marker + worktree present (NOT gated-feedback) when the PR was closed without merge externally", () => {
    // A gated PR closed-unmerged on GitHub must route to the closed-escalation
    // resolution, not feedback mode.
    const r = decide(
      makeInputs({
        state: baseState({ phase: "gated" }),
        worktree: PRESENT_WORKTREE,
        checkpointMarkerExists: true,
        checkpointExists: true,
        pr: {
          kind: "found",
          state: "CLOSED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(r.resumeAt).toBe("escalate");
    expect(r.reason).toBe("pr-closed-without-merge");
    expect(r.context.prState).toBe("CLOSED");
  });

  it("returns terminal when state.phase is 'cancelled'", () => {
    const r = decide(makeInputs({ state: baseState({ phase: "cancelled" }) }));
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toContain("cancelled");
  });

  it("returns terminal (NOT step-2) when phase is 'triaged-no-change' with no worktree — the reported bug", () => {
    // A no-change investigation already produced its answer and ended at
    // triaged-no-change with no worktree/plan/PR. Resuming it must re-surface
    // completion, not fall through to Row 2 and build a worktree.
    const r = decide(
      makeInputs({
        state: baseState({ phase: "triaged-no-change", worktree: undefined }),
        worktree: { kind: "absent-from-state" },
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.resumeAt).not.toBe("step-2");
    expect(r.reason).toBe("no-change-investigation-complete");
  });

  it("surfaces .context.answer on the triaged-no-change terminal verdict when the state carries one", () => {
    // A no-change pipeline persists its chat answer under state.answer; the
    // terminal verdict must carry it so resume can re-print it.
    const r = decide(
      makeInputs({
        state: baseState({
          phase: "triaged-no-change",
          worktree: undefined,
          answer: "X works by Y.",
        }),
        worktree: { kind: "absent-from-state" },
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toBe("no-change-investigation-complete");
    expect(r.context.answer).toBe("X works by Y.");
  });

  it("omits .context.answer on triaged-no-change when the state has no answer", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "triaged-no-change", worktree: undefined }),
        worktree: { kind: "absent-from-state" },
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toBe("no-change-investigation-complete");
    expect(r.context.answer).toBeUndefined();
  });

  it("resumes at step-1 (NOT step-2, NOT terminal) when phase is 'triage-pending-clarification' with no worktree", () => {
    // The question the owner was asked is saved by the turn-end hook, so a
    // resume shows it again at step 1 and waits; it must not build.
    const r = decide(
      makeInputs({
        state: baseState({
          phase: "triage-pending-clarification",
          worktree: undefined,
        }),
        worktree: { kind: "absent-from-state" },
        checkpointExists: true,
        checkpointMarkerExists: true,
        checkpointPath: "/tmp/.flow/state/checkpoints/test/checkpoint.md",
      }),
    );
    expect(r.resumeAt).toBe("step-1");
    expect(r.reason).toBe("awaiting-triage-clarification");
    expect(r.context.checkpointExists).toBe(true);
    expect(r.context.checkpointMarkerExists).toBe(true);
    expect(r.context.checkpointPath).toBe(
      "/tmp/.flow/state/checkpoints/test/checkpoint.md",
    );
  });

  it("returns terminal when state.phase is 'needs-human' and the worktree is gone (canonical-set parity)", () => {
    // The prior local TERMINAL_PHASES literal omitted needs-human, so a crashed
    // escalation fell through the row tree. Sourcing from canonical lib/state
    // makes it resolve terminal like the other terminal phases — here, with
    // no live worktree, so there is nothing to continue (the awaiting-human
    // verdict below requires a live worktree).
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human", worktree: undefined }),
        worktree: { kind: "absent-from-state" },
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toContain("needs-human");
  });

  it("escalates with worktree-missing-on-resume when path is set but dir is gone", () => {
    const r = decide(
      makeInputs({
        worktree: { kind: "missing-on-disk", path: "/tmp/gone" },
      }),
    );
    expect(r.resumeAt).toBe("escalate");
    expect(r.reason).toBe("worktree-missing-on-resume");
  });

  it("escalates with pr-closed-without-merge when PR state is CLOSED", () => {
    const r = decide(
      makeInputs({
        pr: {
          kind: "found",
          state: "CLOSED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(r.resumeAt).toBe("escalate");
    expect(r.reason).toBe("pr-closed-without-merge");
    expect(r.context.prState).toBe("CLOSED");
  });
});

describe("decide() — needs-human awaiting-human mode (Story 2)", () => {
  it("resolves needs-human + live worktree + no PR → awaiting-human", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human" }),
        worktree: PRESENT_WORKTREE,
        pr: { kind: "none" },
      }),
    );
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.reason).toBe("needs-human-awaiting-human-step");
    expect(r.context.pr).toBeUndefined();
    expect(r.context.prState).toBeUndefined();
  });

  it("resolves needs-human + live worktree + an OPEN PR → awaiting-human with PR context populated", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human" }),
        worktree: PRESENT_WORKTREE,
      }),
    );
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.reason).toBe("needs-human-awaiting-human-step");
    expect(r.context.pr).toBe(100);
    expect(r.context.prState).toBe("OPEN");
  });

  it("resolves needs-human + live worktree with no checkpoint (marker and body both absent) → awaiting-human", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human" }),
        worktree: PRESENT_WORKTREE,
        checkpointExists: false,
        checkpointMarkerExists: false,
      }),
    );
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.context.checkpointExists).toBe(false);
    expect(r.context.checkpointMarkerExists).toBe(false);
  });

  it("returns terminal (phase: needs-human) when the worktree is missing-on-disk", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human" }),
        worktree: { kind: "missing-on-disk", path: "/tmp/gone" },
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toBe("phase: needs-human");
  });

  it("returns terminal (phase: needs-human) when the worktree is absent-from-state", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human", worktree: undefined }),
        worktree: { kind: "absent-from-state" },
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toBe("phase: needs-human");
  });

  it("resolves needs-human + PR MERGED + worktree present → step-9 (same as gated)", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human" }),
        worktree: PRESENT_WORKTREE,
        pr: {
          kind: "found",
          state: "MERGED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(r.resumeAt).toBe("step-9");
    expect(r.reason).toBe("pr-merged-worktree-still-exists");
  });

  it("resolves needs-human + PR CLOSED → escalate (same as gated)", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human" }),
        worktree: PRESENT_WORKTREE,
        pr: {
          kind: "found",
          state: "CLOSED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(r.resumeAt).toBe("escalate");
    expect(r.reason).toBe("pr-closed-without-merge");
  });

  it("computes continueAt/continuePhase for a paused ci-wait phaseLog entry, matching decide()'s own answer at ci-wait (step-8 → reviewing)", () => {
    const inputs = makeInputs({
      state: baseState({
        phase: "needs-human",
        phaseLog: [
          { phase: "ci-wait", at: "2026-01-01T00:00:00Z" },
          { phase: "needs-human", at: "2026-01-01T01:00:00Z" },
        ],
      }),
      worktree: PRESENT_WORKTREE,
      ciState: { kind: "all-terminal" },
      headCommit: { subject: "fix: something", body: "" },
    });
    const r = decide(inputs);
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.context.continueAt).toBe("step-8");
    expect(r.context.continuePhase).toBe("reviewing");

    // Parity: equals decide()'s own answer when run directly at phase ci-wait
    // against the same probed inputs.
    const direct = decide({
      ...inputs,
      state: { ...inputs.state, phase: "ci-wait" },
    });
    expect(r.context.continueAt).toBe(direct.resumeAt);
  });

  it("resolves continueAt step-8 for a paused reviewing phase whose HEAD is a pr-review commit when a consolidator-safeguards-stop escalation is pending", () => {
    const pausedAtReviewing = (
      pendingReviewEscalation: string | null,
    ): DecisionResult =>
      decide(
        makeInputs({
          state: baseState({
            phase: "needs-human",
            phaseLog: [
              { phase: "reviewing", at: "2026-01-01T00:00:00Z" },
              { phase: "needs-human", at: "2026-01-01T01:00:00Z" },
            ],
          }),
          worktree: PRESENT_WORKTREE,
          ciState: { kind: "all-terminal" },
          headCommit: { subject: "review: applied findings", body: "" },
          pendingReviewEscalation,
        }),
      );
    const pending = pausedAtReviewing("consolidator-safeguards-stop");
    expect(pending.resumeAt).toBe("awaiting-human");
    expect(pending.context.continueAt).toBe("step-8");
    expect(pending.context.continuePhase).toBe("reviewing");

    const none = pausedAtReviewing(null);
    expect(none.resumeAt).toBe("awaiting-human");
    expect(none.context.continueAt).toBe("step-9");

    expect(pausedAtReviewing("some-other-tag").context.continueAt).toBe(
      "step-8",
    );
    expect(pausedAtReviewing("partial").context.continueAt).toBe("step-8");
  });

  it("resumes at step-8 over a pr-review HEAD commit for a partial (resumed-run) or any-tag escalated result", () => {
    for (const pending of ["partial", "some-other-tag"]) {
      const r = decide(
        makeInputs({
          state: baseState({ phase: "reviewing" }),
          headCommit: { subject: "review: applied findings", body: "" },
          pendingReviewEscalation: pending,
        }),
      );
      expect(r.resumeAt).toBe("step-8");
      expect(r.reason).toContain(pending);
    }
  });

  it("flags combiningOnly on step-8 only when the combining-only rerun precondition holds", () => {
    const base = {
      state: baseState({ phase: "reviewing" }),
      headCommit: { subject: "review: applied findings", body: "" },
      pendingReviewEscalation: "partial",
    };
    expect(
      decide(makeInputs({ ...base, combiningOnlyRerun: true })).context
        .combiningOnly,
    ).toBe(true);
    expect(
      decide(makeInputs({ ...base, combiningOnlyRerun: false })).context
        .combiningOnly,
    ).toBeUndefined();
  });

  it("resumes a non-needs-human reviewing phase at step-8 despite a pr-review HEAD commit when a consolidator-safeguards-stop escalation is pending", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "reviewing" }),
        headCommit: { subject: "review: applied findings", body: "" },
        pendingReviewEscalation: "consolidator-safeguards-stop",
      }),
    );
    expect(r.resumeAt).toBe("step-8");
    expect(r.reason).toContain("consolidator-safeguards-stop");
  });

  it("computes continueAt from the phase before a skipped gated entry in phaseLog", () => {
    const r = decide(
      makeInputs({
        state: baseState({
          phase: "needs-human",
          phaseLog: [
            { phase: "implementing", at: "t1" },
            { phase: "gated", at: "t2" },
            { phase: "needs-human", at: "t3" },
          ],
        }),
        worktree: PRESENT_WORKTREE,
      }),
    );
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.context.continueAt).toBe("step-6");
    expect(r.context.continuePhase).toBe("verifying");
  });

  it("leaves continueAt/continuePhase absent when phaseLog is empty", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human", phaseLog: [] }),
        worktree: PRESENT_WORKTREE,
      }),
    );
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.context.continueAt).toBeUndefined();
    expect(r.context.continuePhase).toBeUndefined();
  });

  it("leaves continueAt/continuePhase absent when phaseLog is entirely terminal", () => {
    const r = decide(
      makeInputs({
        state: baseState({
          phase: "needs-human",
          phaseLog: [
            { phase: "gated", at: "t1" },
            { phase: "needs-human", at: "t2" },
          ],
        }),
        worktree: PRESENT_WORKTREE,
      }),
    );
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.context.continueAt).toBeUndefined();
    expect(r.context.continuePhase).toBeUndefined();
  });

  it("leaves continueAt/continuePhase absent when the paused phase's own tree answer is outside step-3..step-9 (a paused triaged-no-change)", () => {
    // NOTE: a paused `triaging` cannot produce this case (triaging is a
    // STEP_PHASE, not one of the no-in-flight-work pending phases, so its
    // own decide() answer lands inside step-3..step-9's neighborhood, not
    // outside it) — triaged-no-change is the phase whose own tree answer
    // (terminal) actually falls outside CONTINUE_PHASE_BY_STEP's keys.
    const r = decide(
      makeInputs({
        state: baseState({
          phase: "needs-human",
          phaseLog: [
            { phase: "triaged-no-change", at: "t1" },
            { phase: "needs-human", at: "t2" },
          ],
        }),
        worktree: PRESENT_WORKTREE,
      }),
    );
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.context.continueAt).toBeUndefined();
    expect(r.context.continuePhase).toBeUndefined();
  });

  it("every CONTINUE_PHASE_BY_STEP value is in TERMINAL_EXIT_TRANSITIONS['needs-human'], and the allowlist's remainder is exactly the epic continue phases (subset parity; the union check lives in flow-epic-resume-decide.test.ts)", () => {
    const continuePhases = Object.values(CONTINUE_PHASE_BY_STEP);
    const allowlisted = TERMINAL_EXIT_TRANSITIONS[
      "needs-human"
    ] as readonly string[];
    for (const phase of continuePhases) expect(allowlisted).toContain(phase);
    expect(
      allowlisted.filter((phase) => !continuePhases.includes(phase)).sort(),
    ).toEqual(EPIC_PHASES.filter((p) => allowlisted.includes(p)).sort());
  });
});

// ---------------------------------------------------------------------------
// 2. Decision tree row-by-row
// ---------------------------------------------------------------------------

describe("decide() — row 2 (worktree)", () => {
  it("advances past row 2 when worktree is present (auto-merge gate reached)", () => {
    const r = decide(makeInputs());
    expect(r.resumeAt).not.toBe("step-2");
    expect(r.resumeAt).toBe("step-9"); // at the gate
  });

  it("resumes at step-2 when state.worktree is unset", () => {
    const r = decide(
      makeInputs({
        state: baseState({ worktree: undefined, phase: "worktree-create" }),
        worktree: { kind: "absent-from-state" },
      }),
    );
    expect(r.resumeAt).toBe("step-2");
  });
});

describe("decide() — row 3 (plan)", () => {
  it("advances past row 3 when plan.md exists", () => {
    const r = decide(makeInputs({ planExists: true }));
    expect(r.resumeAt).not.toBe("step-3");
  });

  it("resumes at step-3 when plan.md is missing", () => {
    const r = decide(
      makeInputs({
        planExists: false,
        state: baseState({ phase: "planning" }),
      }),
    );
    expect(r.resumeAt).toBe("step-3");
    expect(r.context.planExists).toBe(false);
  });

  it("resumes at step-3 when plan.md is empty (treated as missing)", () => {
    // probePlan() collapses empty + missing into the same `false` signal;
    // decide() sees only `planExists: false` either way.
    const r = decide(
      makeInputs({
        planExists: false,
        state: baseState({ phase: "planning" }),
      }),
    );
    expect(r.resumeAt).toBe("step-3");
  });
});

describe("decide() — row 4 (approval)", () => {
  it("advances past row 4 when phase is 'implementing' (post-approval)", () => {
    const r = decide(
      makeInputs({ state: baseState({ phase: "implementing" }) }),
    );
    expect(r.resumeAt).not.toBe("step-4");
  });

  it("resumes at step-4 when phase is 'plan-pending-review'", () => {
    const r = decide(
      makeInputs({ state: baseState({ phase: "plan-pending-review" }) }),
    );
    expect(r.resumeAt).toBe("step-4");
  });

  it("resumes at step-4 when phase is 'approval-pending-clarification' (no-regression — has in-flight work)", () => {
    // approval-pending-clarification occurs AFTER the worktree + plan exist, so
    // it has in-flight work and must keep falling through to its Row 4 routing
    // — it is deliberately NOT in NO_INFLIGHT_WORK_PHASES.
    const r = decide(
      makeInputs({
        state: baseState({ phase: "approval-pending-clarification" }),
      }),
    );
    expect(r.resumeAt).toBe("step-4");
  });
});

describe("decide() — row 5 (implement / PR exists)", () => {
  it("advances past row 5 when a PR exists for the branch", () => {
    const r = decide(makeInputs());
    expect(r.resumeAt).not.toBe("step-5");
  });

  it("resumes at step-5 when no PR exists for the branch", () => {
    const r = decide(
      makeInputs({
        pr: { kind: "none" },
        state: baseState({ phase: "implementing" }),
      }),
    );
    expect(r.resumeAt).toBe("step-5");
  });
});

describe("decide() — row 5.5 (re-symlink)", () => {
  it("advances past row 5.5 when phase is 'verifying' (post-symlink)", () => {
    const r = decide(makeInputs({ state: baseState({ phase: "verifying" }) }));
    expect(r.resumeAt).not.toBe("step-5.5");
  });

  it("advances past row 5.5 when phase is pre-symlink AND no skill additions", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "implementing" }),
        hasSkillAdditions: false,
      }),
    );
    expect(r.resumeAt).not.toBe("step-5.5");
  });

  it("resumes at step-5.5 when phase is 'implementing' AND skills/agents files were added", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "implementing" }),
        hasSkillAdditions: true,
      }),
    );
    expect(r.resumeAt).toBe("step-5.5");
    expect(r.context.hasSkillAdditions).toBe(true);
  });
});

describe("decide() — row 5.5 (private skill copy on an edit-only branch)", () => {
  it.each(["implementing", "installing-skills"])(
    "resumes at step-5.5 when phase is '%s', no skills were added, but a private copy exists",
    (phase) => {
      const r = decide(
        makeInputs({
          state: baseState({ phase }),
          hasSkillAdditions: false,
          hasOverlay: true,
        }),
      );
      expect(r.resumeAt).toBe("step-5.5");
      expect(r.reason).toMatch(/private skill copy/);
      expect(r.context.hasOverlay).toBe(true);
    },
  );

  it("does not re-enter step 5.5 once the phase is past the symlink step, copy or not", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "verifying" }),
        hasSkillAdditions: false,
        hasOverlay: true,
      }),
    );
    expect(r.resumeAt).not.toBe("step-5.5");
  });

  it("no additions and no copy leaves the behavior unchanged (skips step 5.5)", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "implementing" }),
        hasSkillAdditions: false,
        hasOverlay: false,
      }),
    );
    expect(r.resumeAt).toBe("step-6");
    expect(r.context.hasOverlay).toBeUndefined();
  });
});

describe("probeSkillAdditions", () => {
  it("passes --diff-filter=A so it agrees with step 5.5's own detection", () => {
    const calls: string[][] = [];
    const git: GitRunner = (argv) => {
      calls.push(argv);
      if (argv[0] === "symbolic-ref") {
        return {
          stdout: "refs/remotes/origin/main\n",
          stderr: "",
          exitCode: 0,
        };
      }
      if (argv[0] === "diff") {
        return { stdout: "", stderr: "", exitCode: 0 };
      }
      return { stdout: "", stderr: "", exitCode: 1 };
    };
    probeSkillAdditions("/tmp/wt", git);
    const diffCall = calls.find((argv) => argv[0] === "diff");
    expect(diffCall).toContain("--diff-filter=A");
  });
});

describe("decide() — row 6 (verify)", () => {
  it("advances past row 6 when phase is 'ci-wait'", () => {
    const r = decide(makeInputs({ state: baseState({ phase: "ci-wait" }) }));
    expect(r.resumeAt).not.toBe("step-6");
  });

  it("resumes at step-6 when phase is 'installing-skills'", () => {
    const r = decide(
      makeInputs({ state: baseState({ phase: "installing-skills" }) }),
    );
    expect(r.resumeAt).toBe("step-6");
  });
});

describe("decide() — row 7 (ci-wait)", () => {
  it("advances past row 7 when every check is in a terminal state", () => {
    const r = decide(makeInputs({ ciState: { kind: "all-terminal" } }));
    expect(r.resumeAt).not.toBe("step-7");
  });

  it("resumes at step-7 when at least one check is still pending", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "ci-wait" }),
        ciState: { kind: "pending" },
      }),
    );
    expect(r.resumeAt).toBe("step-7");
  });

  it("resumes at step-7 when the checks list is empty (CI configured, not yet reported)", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "ci-wait" }),
        ciState: { kind: "no-checks-reported" },
      }),
    );
    expect(r.resumeAt).toBe("step-7");
    expect(r.reason).toMatch(/yet/i);
  });

  it("resumes at step-7 when phase is 'ci-wait-pending' (yielded while flow-ci-wait was backgrounded)", () => {
    // ci-wait-pending implies verify is complete just as ci-wait does, so a
    // crash while yielded must resume at step-7 (re-enter the poll loop),
    // not fall through to step-6.
    const r = decide(
      makeInputs({
        state: baseState({ phase: "ci-wait-pending" }),
        ciState: { kind: "pending" },
      }),
    );
    expect(r.resumeAt).toBe("step-7");
  });

  it("resumes at browser-retry when phase is 'browser-retry-pending' and the PR is OPEN", () => {
    const r = decide(
      makeInputs({ state: baseState({ phase: "browser-retry-pending" }) }),
    );
    expect(r.resumeAt).toBe("browser-retry");
    expect(r.reason).toBe("browser-retry-pending-open-browser-items");
    expect(r.context.pr).toBe(100);
  });

  it("passes the saved note along when resuming at browser-retry", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "browser-retry-pending" }),
        checkpointExists: true,
        checkpointMarkerExists: true,
      }),
    );
    expect(r.resumeAt).toBe("browser-retry");
    expect(r.context.checkpointExists).toBe(true);
    expect(r.context.checkpointMarkerExists).toBe(true);
    expect(r.context.checkpointPath).toBe(
      "/tmp/.flow/state/checkpoints/test/checkpoint.md",
    );
  });

  it("keeps the shared merged / closed handling for 'browser-retry-pending'", () => {
    const merged = decide(
      makeInputs({
        state: baseState({ phase: "browser-retry-pending" }),
        pr: {
          kind: "found",
          state: "MERGED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(merged.resumeAt).toBe("step-9");
    expect(merged.reason).toBe("pr-merged-worktree-still-exists");
    const closed = decide(
      makeInputs({
        state: baseState({ phase: "browser-retry-pending" }),
        pr: {
          kind: "found",
          state: "CLOSED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(closed.resumeAt).toBe("escalate");
  });

  it("does not treat 'browser-retry-pending' as a no-in-flight-work phase", () => {
    expect(NO_INFLIGHT_WORK_PHASES.has("browser-retry-pending")).toBe(false);
  });

  it("resumes at step-3 when phase is 'plan-review-pending' (yielded while the async cross-model review was in flight)", () => {
    // plan-review-pending implies plan.md is already drafted (planExists
    // stays true), so a crash while yielded must resume at step-3 to
    // re-check the review's status, not fall through to step-4's approval
    // presentation — see the mechanical pre-check deviation in the
    // implementer's return summary.
    const r = decide(
      makeInputs({ state: baseState({ phase: "plan-review-pending" }) }),
    );
    expect(r.resumeAt).toBe("step-3");
  });
});

describe("decide() — row 8 (pr-review on HEAD)", () => {
  it("advances past row 8 when subject starts with 'review:'", () => {
    const r = decide(
      makeInputs({
        headCommit: { subject: "review: applied findings", body: "" },
      }),
    );
    expect(r.resumeAt).not.toBe("step-8");
  });

  it("advances past row 8 when body has a Co-Authored-By pr-review trailer", () => {
    const r = decide(
      makeInputs({
        headCommit: {
          subject: "fix: address review (pr-review #42)",
          body: "Why: ...\n\nCo-Authored-By: pr-review <bot@flow>",
        },
      }),
    );
    expect(r.resumeAt).not.toBe("step-8");
  });

  it("resumes at step-8 when HEAD commit shows no pr-review marker", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "reviewing" }),
        headCommit: { subject: "feat: add foo", body: "Why: ..." },
      }),
    );
    expect(r.resumeAt).toBe("step-8");
    expect(r.context.headCommitSubject).toBe("feat: add foo");
  });
});

describe("decide() — row 9 (gate) — load-bearing precedence", () => {
  it("resumes at step-9 with reason 'at-auto-merge-gate' when PR is OPEN", () => {
    const r = decide(makeInputs());
    expect(r.resumeAt).toBe("step-9");
    expect(r.reason).toBe("at-auto-merge-gate");
    expect(r.context.prState).toBe("OPEN");
  });

  it("resumes at step-9 (NOT step-10) when PR is MERGED but worktree still exists", () => {
    // The load-bearing precedence: supervisor must enter step-9's MERGED-cleanup
    // branch and NOT re-run gh pr merge on an already-merged PR.
    const r = decide(
      makeInputs({
        pr: {
          kind: "found",
          state: "MERGED",
          number: 100,
          url: "https://x/y/pull/100",
        },
      }),
    );
    expect(r.resumeAt).toBe("step-9");
    expect(r.reason).toBe("pr-merged-worktree-still-exists");
    expect(r.context.prState).toBe("MERGED");
  });
});

describe("decide() — row 10 (merge)", () => {
  it("returns terminal when PR is MERGED and worktree is absent", () => {
    const r = decide(
      makeInputs({
        pr: {
          kind: "found",
          state: "MERGED",
          number: 100,
          url: "https://x/y/pull/100",
        },
        worktree: { kind: "absent-from-state" },
        state: baseState({ worktree: undefined }),
      }),
    );
    expect(r.resumeAt).toBe("terminal");
    expect(r.reason).toBe("pr-merged-worktree-cleaned-up");
  });
});

// ---------------------------------------------------------------------------
// Canonical phase-set parity (anti-drift guard) — the divergence this fix closed
// ---------------------------------------------------------------------------

describe("canonical phase-set parity", () => {
  it("TERMINAL_PHASE_SET equals the canonical lib/state TERMINAL_PHASES (no drift)", () => {
    // The bug was a second, hand-maintained copy that drifted (omitted
    // needs-human). Sourcing from canonical and asserting equality here means
    // a future canonical change can't silently desync the resume reader.
    expect([...TERMINAL_PHASE_SET].sort()).toEqual([...TERMINAL_PHASES].sort());
  });

  it("every NO_INFLIGHT_WORK_PHASES member is a canonical PENDING_PHASES member", () => {
    for (const phase of NO_INFLIGHT_WORK_PHASES) {
      expect(PENDING_PHASES as readonly string[]).toContain(phase);
    }
  });

  it("NO_INFLIGHT_WORK_PHASES excludes the pending phases that DO have in-flight work", () => {
    for (const phase of [
      "plan-pending-review",
      "approval-pending-clarification",
      "ci-wait-pending",
      "triage-pending-interview",
      "triage-pending-clarification",
      "plan-pending-interview",
      "plan-review-pending",
    ]) {
      expect(NO_INFLIGHT_WORK_PHASES.has(phase)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Intent interview (adaptive) — the two interview pending phases
// ---------------------------------------------------------------------------

describe("decide() — intent interview pending phases", () => {
  it("resumes at step-1 for 'triage-pending-interview' even with no worktree yet (does NOT fall through to Row 2)", () => {
    const r = decide(
      makeInputs({
        worktree: { kind: "absent-from-state" },
        pr: { kind: "none" },
        state: baseState({
          phase: "triage-pending-interview",
          worktree: undefined,
          interview: "Q1: scope\nA: whole repo",
        }),
      }),
    );
    expect(r.resumeAt).toBe("step-1");
    expect(r.reason).toBe("awaiting-triage-interview-answers");
    expect(r.context.interview).toBe("Q1: scope\nA: whole repo");
  });

  it("resumes at step-1 for 'triage-pending-interview' with interview absent from context when state.interview is unset", () => {
    const r = decide(
      makeInputs({
        worktree: { kind: "absent-from-state" },
        pr: { kind: "none" },
        state: baseState({
          phase: "triage-pending-interview",
          worktree: undefined,
        }),
      }),
    );
    expect(r.resumeAt).toBe("step-1");
    expect(r.context).not.toHaveProperty("interview");
  });

  it("passes the saved note along when resuming at step-1 for 'triage-pending-interview'", () => {
    const r = decide(
      makeInputs({
        worktree: { kind: "absent-from-state" },
        pr: { kind: "none" },
        checkpointExists: true,
        checkpointMarkerExists: true,
        state: baseState({
          phase: "triage-pending-interview",
          worktree: undefined,
        }),
      }),
    );
    expect(r.resumeAt).toBe("step-1");
    expect(r.context.checkpointExists).toBe(true);
    expect(r.context.checkpointMarkerExists).toBe(true);
  });

  it("resumes at step-3 for 'plan-pending-interview' and carries the interview digest", () => {
    const r = decide(
      makeInputs({
        planExists: false,
        state: baseState({
          phase: "plan-pending-interview",
          interview: "Q1: scope\nA: whole repo",
        }),
      }),
    );
    expect(r.resumeAt).toBe("step-3");
    expect(r.reason).toBe("awaiting-plan-interview-answers");
    expect(r.context.interview).toBe("Q1: scope\nA: whole repo");
  });

  it("resumes at step-3 for 'plan-pending-interview' with interview absent when state.interview is unset", () => {
    const r = decide(
      makeInputs({
        planExists: false,
        state: baseState({ phase: "plan-pending-interview" }),
      }),
    );
    expect(r.resumeAt).toBe("step-3");
    expect(r.reason).toBe("awaiting-plan-interview-answers");
    expect(r.context).not.toHaveProperty("interview");
  });

  it("falls through to step-4 when 'plan-pending-interview' is stale and plan.md already landed", () => {
    const r = decide(
      makeInputs({
        planExists: true,
        state: baseState({
          phase: "plan-pending-interview",
          interview: "Q1: scope\nA: whole repo",
        }),
      }),
    );
    expect(r.resumeAt).toBe("step-4");
  });
});

// ---------------------------------------------------------------------------
// hasPrReviewCommit — small helper, exhaustive cases
// ---------------------------------------------------------------------------

describe(hasPrReviewCommit, () => {
  it("returns false for null", () => {
    expect(hasPrReviewCommit(null)).toBe(false);
  });

  it("returns true for 'review:' subject prefix", () => {
    expect(hasPrReviewCommit({ subject: "review: foo", body: "" })).toBe(true);
  });

  it("returns true for a Co-Authored-By pr-review trailer", () => {
    const c: HeadCommit = {
      subject: "fix: x",
      body: "Why: y\n\nCo-Authored-By: pr-review <bot@flow>",
    };
    expect(hasPrReviewCommit(c)).toBe(true);
  });

  it("returns false for unrelated commits", () => {
    expect(
      hasPrReviewCommit({ subject: "feat: thing", body: "Why: thing" }),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. parseArgs
// ---------------------------------------------------------------------------

describe(parseArgs, () => {
  it("rejects a repeated --slug instead of silently last-wins", () => {
    expect(parseArgs(["--slug", "alpha", "--slug", "beta"])).toEqual({
      error: "--slug given more than once",
    });
  });

  it("names a stray second positional as an argument, not a flag", () => {
    expect(parseArgs(["a", "b"])).toEqual({
      error: "unexpected extra argument: b",
    });
  });

  it("treats empty argv as 'slug omitted' (auto-resolve path)", () => {
    expect(parseArgs([])).toEqual({});
  });

  it("rejects an unknown flag in the slug position", () => {
    expect(parseArgs(["--bogus"])).toEqual({ error: "unknown flag: --bogus" });
  });

  it("rejects an unknown flag after the slug", () => {
    expect(parseArgs(["foo", "--bogus"])).toEqual({
      error: "unknown flag: --bogus",
    });
  });

  it("accepts a single slug positional", () => {
    expect(parseArgs(["my-slug"])).toEqual({ slug: "my-slug" });
  });

  it("accepts --slug as an alias for the positional slug", () => {
    expect(parseArgs(["--slug", "s"])).toEqual({ slug: "s" });
  });

  it("rejects combining a positional slug with --slug", () => {
    expect(parseArgs(["s", "--slug", "t"])).toEqual({
      error: "cannot combine positional <slug> with --slug",
    });
  });

  it("rejects --slug with a missing value", () => {
    expect(parseArgs(["--slug"])).toEqual({
      error: "--slug requires a value",
    });
  });

  it("rejects --slug whose value looks like a flag", () => {
    expect(parseArgs(["--slug", "--x"])).toEqual({
      error: "--slug requires a value",
    });
  });

  it("still returns the help sentinel for --help", () => {
    expect(parseArgs(["--help"])).toEqual({ error: "help" });
  });
});

// ---------------------------------------------------------------------------
// 4. run() integration — tmpdir state + worktree fixture
// ---------------------------------------------------------------------------

let stateDir!: string;
let worktreeRoot!: string;

beforeEach(() => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-resume-state-"));
  worktreeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "flow-resume-wt-"));
});

afterEach(() => {
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(worktreeRoot, { recursive: true, force: true });
});

function seedState(slug: string, overrides: Partial<PipelineState> = {}): void {
  writeState(
    {
      slug,
      phase: "implementing",
      repo: "/tmp/repo",
      worktree: worktreeRoot,
      updatedAt: "2026-04-30T12:00:00Z",
      ...overrides,
    },
    stateDir,
  );
}

/** Initialises a real git repo at worktreeRoot with one initial commit so probeWorktree returns "present". */
function initWorktree(): void {
  spawnSync("git", ["init", "-b", "main"], { cwd: worktreeRoot });
  spawnSync("git", ["config", "user.email", "test@example.com"], {
    cwd: worktreeRoot,
  });
  spawnSync("git", ["config", "user.name", "Test"], { cwd: worktreeRoot });
  spawnSync("git", ["commit", "--allow-empty", "-m", "feat: initial"], {
    cwd: worktreeRoot,
  });
}

function captureStdout(): { writes: string[]; restore: () => void } {
  const writes: string[] = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((s) => {
    writes.push(s.toString());
    return true;
  });
  return { writes, restore: () => spy.mockRestore() };
}

describe("gatherInputs — checkpointExists reflects freshness, not bare presence", () => {
  const git: GitRunner = (argv) => {
    if (argv[0] === "rev-parse")
      return { stdout: "true\n", stderr: "", exitCode: 0 };
    if (argv[0] === "branch")
      return { stdout: "main\n", stderr: "", exitCode: 0 };
    if (argv[0] === "symbolic-ref")
      return { stdout: "", stderr: "no upstream", exitCode: 1 };
    if (argv[0] === "diff") return { stdout: "", stderr: "", exitCode: 0 };
    if (argv[0] === "log")
      return { stdout: "feat: initial\n", stderr: "", exitCode: 0 };
    return { stdout: "", stderr: "", exitCode: 1 };
  };
  const gh: GhRunner = () => ({
    stdout: "",
    stderr: "no pull requests found",
    exitCode: 1,
  });

  it("a consumed checkpoint body is not reported as an existing checkpoint", () => {
    initWorktree();
    seedState("consumed-slug", { phase: "implementing" });

    // Drive the real flow-checkpoint CLI (arm, then consume) so state.checkpoint
    // and checkpoint.md end up in the exact post-consume shape production code
    // produces, rather than hand-constructing an approximation. The body now
    // lives in the state dir (slug-keyed), not the worktree.
    const consumedBody = checkpointBodyPath("consumed-slug", stateDir);
    fs.mkdirSync(path.dirname(consumedBody), { recursive: true });
    fs.writeFileSync(consumedBody, "note\n");
    checkpointRun(["consumed-slug", "--site", "manual"], {
      stateDir,
      resolveSlug: () => null,
    });
    checkpointRun(["consumed-slug", "--consume"], {
      stateDir,
      resolveSlug: () => null,
    });

    const state = readState("consumed-slug", stateDir)!;
    const inputs = gatherInputs("consumed-slug", state, gh, git, stateDir);
    expect(inputs.checkpointExists).toBe(false);
  });

  it("reports a pending value for an escalated or partial pr-review-result.json, not a complete one", () => {
    initWorktree();
    seedState("esc-slug", { phase: "reviewing" });
    const result = path.join(
      worktreeRoot,
      ".flow-tmp",
      "pr-review-result.json",
    );
    const probe = (): string | null | undefined =>
      gatherInputs(
        "esc-slug",
        readState("esc-slug", stateDir)!,
        gh,
        git,
        stateDir,
      ).pendingReviewEscalation;
    expect(probe()).toBeNull();

    fs.mkdirSync(path.dirname(result), { recursive: true });
    fs.writeFileSync(
      result,
      JSON.stringify({
        status: "escalated",
        escalation_tag: "consolidator-safeguards-stop",
      }),
    );
    expect(probe()).toBe("consolidator-safeguards-stop");

    fs.writeFileSync(
      result,
      JSON.stringify({ status: "escalated", escalation_tag: "other-tag" }),
    );
    expect(probe()).toBe("other-tag");

    fs.writeFileSync(
      result,
      JSON.stringify({ status: "partial", escalation_tag: null }),
    );
    expect(probe()).toBe("partial");

    fs.writeFileSync(
      result,
      JSON.stringify({ status: "complete", escalation_tag: null }),
    );
    expect(probe()).toBeNull();
  });

  it("probeCombiningOnlyRerun requires pending tag, lens outputs, no consolidator result, and a matching head sha", () => {
    initWorktree();
    const tmp = path.join(worktreeRoot, ".flow-tmp");
    fs.mkdirSync(tmp, { recursive: true });
    const ghHead =
      (oid: string): GhRunner =>
      () => ({
        stdout: JSON.stringify({ headRefOid: oid }),
        stderr: "",
        exitCode: 0,
      });
    const probe = (pending: string | null, oid = "abc"): boolean =>
      probeCombiningOnlyRerun(worktreeRoot, pending, 7, ghHead(oid));
    fs.writeFileSync(
      path.join(tmp, "review-scope.json"),
      JSON.stringify({ head_sha: "abc" }),
    );
    expect(probe("partial")).toBe(false); // no lens outputs yet
    fs.writeFileSync(path.join(tmp, "agent-output-bug-detection.json"), "{}");
    expect(probe("partial")).toBe(true);
    expect(probe("consolidator-safeguards-stop")).toBe(true);
    expect(probe("other-tag")).toBe(false);
    expect(probe(null)).toBe(false);
    expect(probe("partial", "zzz")).toBe(false);
    fs.writeFileSync(path.join(tmp, "consolidator-result.json"), "{}");
    expect(probe("partial")).toBe(false);
  });

  it("probeCombiningOnlyRerun takes consolidator-missing-artifact only when every required reviewer is accounted for", () => {
    initWorktree();
    const tmp = path.join(worktreeRoot, ".flow-tmp");
    fs.mkdirSync(tmp, { recursive: true });
    const gh: GhRunner = () => ({
      stdout: JSON.stringify({ headRefOid: "abc" }),
      stderr: "",
      exitCode: 0,
    });
    const probe = () =>
      probeCombiningOnlyRerun(
        worktreeRoot,
        "consolidator-missing-artifact",
        7,
        gh,
      );
    fs.writeFileSync(
      path.join(tmp, "review-scope.json"),
      JSON.stringify({ head_sha: "abc" }),
    );
    for (const lens of [
      "bug-detection",
      "security",
      "pattern-consistency",
      "performance",
      "supply-chain",
    ])
      fs.writeFileSync(path.join(tmp, `agent-output-${lens}.json`), "{}");
    expect(probe()).toBe(false);
    fs.writeFileSync(path.join(tmp, "agent-output-test-coverage.json"), "");
    expect(probe()).toBe(false);
    fs.writeFileSync(path.join(tmp, "lens-skip-test-coverage.json"), "{}");
    expect(probe()).toBe(true);
  });

  it("a freshly-armed manual checkpoint IS reported as existing", () => {
    initWorktree();
    seedState("fresh-slug", { phase: "implementing" });
    const bodyPath = checkpointBodyPath("fresh-slug", stateDir);
    fs.mkdirSync(path.dirname(bodyPath), { recursive: true });
    fs.writeFileSync(bodyPath, "note\n");
    checkpointRun(["fresh-slug", "--site", "manual"], {
      stateDir,
      resolveSlug: () => null,
    });

    const state = readState("fresh-slug", stateDir)!;
    const inputs = gatherInputs("fresh-slug", state, gh, git, stateDir);
    expect(inputs.checkpointExists).toBe(true);
  });

  it("a freshly-armed AUTO checkpoint (e.g. plan-approval) IS reported as existing — the regression case", () => {
    // This is exactly the sequence flow-pipeline step 4's auto-checkpoint
    // sub-step drives: arm at a non-manual site, no --consume yet, no later
    // phase transition. Resume mode must still see it as usable so the
    // approval addenda it exists to persist are re-injected rather than
    // silently archived by --consume.
    initWorktree();
    seedState("auto-fresh-slug", { phase: "plan-approval" });
    const bodyPath = checkpointBodyPath("auto-fresh-slug", stateDir);
    fs.mkdirSync(path.dirname(bodyPath), { recursive: true });
    fs.writeFileSync(bodyPath, "approved with A1\n");
    checkpointRun(["auto-fresh-slug", "--site", "plan-approval"], {
      stateDir,
      resolveSlug: () => null,
    });

    const state = readState("auto-fresh-slug", stateDir)!;
    const inputs = gatherInputs("auto-fresh-slug", state, gh, git, stateDir);
    expect(inputs.checkpointExists).toBe(true);
  });

  it("an AUTO checkpoint superseded by a later phase transition is NOT reported as existing", () => {
    initWorktree();
    seedState("auto-superseded-slug", { phase: "plan-approval" });
    const bodyPath = checkpointBodyPath("auto-superseded-slug", stateDir);
    fs.mkdirSync(path.dirname(bodyPath), { recursive: true });
    fs.writeFileSync(bodyPath, "approved with A1\n");
    checkpointRun(["auto-superseded-slug", "--site", "plan-approval"], {
      stateDir,
      resolveSlug: () => null,
    });

    const armed = readState("auto-superseded-slug", stateDir)!;
    writeState(
      {
        ...armed,
        phase: "implementing",
        phaseLog: [
          ...(armed.phaseLog ?? []),
          // Strictly after `armed.checkpoint!.armedAt` — a fixed far-future
          // timestamp avoids a same-millisecond tie with `nowIso()` at arm
          // time, which would otherwise make this test flaky.
          { phase: "implementing", at: "2099-01-01T00:00:00.000Z" },
        ],
      },
      stateDir,
    );

    const state = readState("auto-superseded-slug", stateDir)!;
    const inputs = gatherInputs(
      "auto-superseded-slug",
      state,
      gh,
      git,
      stateDir,
    );
    expect(inputs.checkpointExists).toBe(false);
  });
});

describe("run() integration", () => {
  it("exits 0 with abort JSON when state.json is missing", () => {
    // Same exit-0-for-every-decision contract as flow-ci-wait /
    // flow-gate-decide — supervisor doc captures stdout via
    // RESULT=$(flow-resume-decide "$SLUG") and branches on .resumeAt;
    // a non-zero exit would trip strict-shell callers before they
    // could read the abort JSON.
    const { writes, restore } = captureStdout();
    const exit = run(["nonexistent-slug"], {
      stateDir,
      gh: vi.fn(),
      git: vi.fn(),
    });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.resumeAt).toBe("abort");
    expect(result.reason).toBe("state-missing-on-resume");
  });

  it("exits 0 with step-3 JSON when worktree exists but plan.md is absent", () => {
    initWorktree();
    seedState("alpha", { phase: "planning" });
    // gh + git stubs: gh returns no PR; git only used by probeWorktree path
    // (which falls back to the real defaultGit since we don't override). For
    // this test we DO override git so probeWorktree returns present without
    // hitting the real binary, AND probeBranch/probeSkillAdditions/probeHeadCommit
    // don't trip on the lack of upstream config.
    const git: GitRunner = (argv) => {
      if (argv[0] === "rev-parse")
        return { stdout: "true\n", stderr: "", exitCode: 0 };
      if (argv[0] === "branch")
        return { stdout: "main\n", stderr: "", exitCode: 0 };
      if (argv[0] === "symbolic-ref")
        return { stdout: "", stderr: "no upstream", exitCode: 1 };
      if (argv[0] === "diff") return { stdout: "", stderr: "", exitCode: 0 };
      if (argv[0] === "log")
        return { stdout: "feat: initial\n", stderr: "", exitCode: 0 };
      return { stdout: "", stderr: "", exitCode: 1 };
    };
    const gh: GhRunner = () => ({
      stdout: "",
      stderr: "no pull requests found",
      exitCode: 1,
    });
    const { writes, restore } = captureStdout();
    const exit = run(["alpha"], { stateDir, gh, git });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.resumeAt).toBe("step-3");
  });

  it("exits 0 with step-5 JSON when plan.md exists but no PR is found for the branch", () => {
    initWorktree();
    fs.mkdirSync(path.join(worktreeRoot, ".flow-tmp"));
    fs.writeFileSync(
      path.join(worktreeRoot, ".flow-tmp", "plan.md"),
      "# PRD\n\nbecause.\n",
    );
    seedState("beta", { phase: "implementing" });
    const git: GitRunner = (argv) => {
      if (argv[0] === "rev-parse")
        return { stdout: "true\n", stderr: "", exitCode: 0 };
      if (argv[0] === "branch")
        return { stdout: "feature\n", stderr: "", exitCode: 0 };
      if (argv[0] === "symbolic-ref")
        return { stdout: "", stderr: "", exitCode: 1 };
      if (argv[0] === "diff") return { stdout: "", stderr: "", exitCode: 0 };
      if (argv[0] === "log")
        return { stdout: "feat: initial\n", stderr: "", exitCode: 0 };
      return { stdout: "", stderr: "", exitCode: 1 };
    };
    const gh: GhRunner = () => ({
      stdout: "",
      stderr: "no pull requests found",
      exitCode: 1,
    });
    const { writes, restore } = captureStdout();
    const exit = run(["beta"], { stateDir, gh, git });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.resumeAt).toBe("step-5");
    expect(result.context.planExists).toBe(true);
  });

  it("exits 0 with awaiting-human JSON end-to-end via gatherInputs (Test-Coverage: pins the needs-human short-circuit exclusion, not just decide()'s own answer)", () => {
    // Unlike every `decide()`-only awaiting-human test above (which hand-builds
    // Inputs and never touches `gatherInputs`), this drives the real CLI
    // `run()` -> `gatherInputs()` path. `gatherInputs`'s short-circuit guard
    // explicitly excludes `needs-human` from the terminal fast path — delete
    // that exclusion and every `decide()`-only test still passes, but the
    // shipped CLI would hard-code `worktree: absent-from-state` for every
    // needs-human pipeline and regress the exact #872 dead end this PR fixes,
    // silently, with a green decide()-only suite.
    initWorktree();
    fs.mkdirSync(path.join(worktreeRoot, ".flow-tmp"));
    fs.writeFileSync(
      path.join(worktreeRoot, ".flow-tmp", "plan.md"),
      "# PRD\n\nbecause.\n",
    );
    seedState("needs-human-e2e", {
      phase: "needs-human",
      phaseLog: [{ phase: "implementing", at: "2026-01-01T00:00:00.000Z" }],
    });
    const git: GitRunner = (argv) => {
      if (argv[0] === "rev-parse")
        return { stdout: "true\n", stderr: "", exitCode: 0 };
      if (argv[0] === "branch")
        return { stdout: "feature\n", stderr: "", exitCode: 0 };
      if (argv[0] === "symbolic-ref")
        return { stdout: "", stderr: "", exitCode: 1 };
      if (argv[0] === "diff") return { stdout: "", stderr: "", exitCode: 0 };
      if (argv[0] === "log")
        return { stdout: "feat: initial\n", stderr: "", exitCode: 0 };
      return { stdout: "", stderr: "", exitCode: 1 };
    };
    const gh: GhRunner = vi.fn(() => ({
      stdout: "",
      stderr: "no pull requests found",
      exitCode: 1,
    }));
    const { writes, restore } = captureStdout();
    const exit = run(["needs-human-e2e"], { stateDir, gh, git });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.resumeAt).toBe("awaiting-human");
    // Pins that gh/git I/O actually ran (the short-circuit was NOT taken) —
    // the assertion that catches the regression, not just the verdict.
    expect(gh).toHaveBeenCalled();
    expect(result.context.continueAt).toBe("step-5");
  });

  it("exits 0 with terminal JSON when state.phase is 'merged'", () => {
    seedState("gamma", { phase: "merged" });
    const { writes, restore } = captureStdout();
    const exit = run(["gamma"], { stateDir, gh: vi.fn(), git: vi.fn() });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.resumeAt).toBe("terminal");
  });

  it("exits 0 with terminal JSON when state.phase is 'triaged-no-change' and no worktree (the reported bug, end-to-end)", () => {
    // The live repro: state {phase: triaged-no-change, no worktree/plan/pr}.
    // Must return terminal, NOT step-2, and must not probe gh/git at all
    // (the vi.fn() stubs would throw on an unexpected shape if called).
    seedState("delta", { phase: "triaged-no-change", worktree: undefined });
    const gh = vi.fn();
    const git = vi.fn();
    const { writes, restore } = captureStdout();
    const exit = run(["delta"], { stateDir, gh, git });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.resumeAt).toBe("terminal");
    expect(result.resumeAt).not.toBe("step-2");
    expect(result.reason).toBe("no-change-investigation-complete");
    expect(gh).not.toHaveBeenCalled();
    expect(git).not.toHaveBeenCalled();
  });

  it("exits 0 with terminal JSON and populated checkpoint context at a terminal phase with a real usable checkpoint (Story 3), with zero gh/git I/O", () => {
    seedState("checkpoint-terminal", { phase: "merged" });
    const bodyPath = checkpointBodyPath("checkpoint-terminal", stateDir);
    fs.mkdirSync(path.dirname(bodyPath), { recursive: true });
    fs.writeFileSync(bodyPath, "notes from the session\n");
    // Drive the real flow-checkpoint CLI to arm it (writes the marker + the
    // freshness record), matching production sequencing.
    checkpointRun(["checkpoint-terminal", "--site", "manual"], {
      stateDir,
      resolveSlug: () => null,
    });

    const gh = vi.fn();
    const git = vi.fn();
    const { writes, restore } = captureStdout();
    const exit = run(["checkpoint-terminal"], { stateDir, gh, git });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.resumeAt).toBe("terminal");
    expect(result.context.checkpointExists).toBe(true);
    expect(result.context.checkpointMarkerExists).toBe(true);
    expect(result.context.checkpointPath).toBe(bodyPath);
    expect(gh).not.toHaveBeenCalled();
    expect(git).not.toHaveBeenCalled();
  });

  it.each([
    [true, "step-5.5"],
    [false, "step-6"],
  ])(
    "an edit-only branch with hasOverlay=%s resumes at %s through run() (the gatherInputs probe is wired)",
    (hasOverlay, expected) => {
      initWorktree();
      fs.mkdirSync(path.join(worktreeRoot, ".flow-tmp"));
      fs.writeFileSync(
        path.join(worktreeRoot, ".flow-tmp", "plan.md"),
        "# PRD\n\nbecause.\n",
      );
      seedState("overlay-e2e", { phase: "implementing" });
      const git: GitRunner = (argv) => {
        if (argv[0] === "rev-parse")
          return { stdout: "true\n", stderr: "", exitCode: 0 };
        if (argv[0] === "branch")
          return { stdout: "feature\n", stderr: "", exitCode: 0 };
        if (argv[0] === "symbolic-ref")
          return { stdout: "", stderr: "", exitCode: 1 };
        if (argv[0] === "diff") return { stdout: "", stderr: "", exitCode: 0 };
        if (argv[0] === "log")
          return { stdout: "feat: initial\n", stderr: "", exitCode: 0 };
        return { stdout: "", stderr: "", exitCode: 1 };
      };
      const gh: GhRunner = (argv) =>
        argv[0] === "pr" && argv[1] === "view"
          ? {
              stdout: JSON.stringify({
                number: 9,
                state: "OPEN",
                url: "https://example.test/pull/9",
              }),
              stderr: "",
              exitCode: 0,
            }
          : { stdout: "[]", stderr: "", exitCode: 0 };
      const { writes, restore } = captureStdout();
      const exit = run(["overlay-e2e"], {
        stateDir,
        gh,
        git,
        hasOverlay: () => hasOverlay,
      });
      restore();
      expect(exit).toBe(0);
      const result = JSON.parse(writes.join("")) as DecisionResult;
      expect(result.resumeAt).toBe(expected);
    },
  );

  it("exits 2 with usage error on bad CLI args", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = run(["--bogus"], { stateDir, gh: vi.fn(), git: vi.fn() });
    errSpy.mockRestore();
    expect(exit).toBe(2);
  });

  it("auto-resolves the slug from $FLOW_SLUG when omitted", () => {
    seedState("kappa", { phase: "merged" });
    const { writes, restore } = captureStdout();
    const exit = run([], {
      stateDir,
      gh: vi.fn(),
      git: vi.fn(),
      resolveSlug: () => "kappa",
    });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.resumeAt).toBe("terminal");
    expect(result.context.slug).toBe("kappa");
  });

  it("prefers an explicit slug over the pane resolver (back-compat)", () => {
    seedState("lambda", { phase: "merged" });
    seedState("other-pipeline", { phase: "merged" });
    const { writes, restore } = captureStdout();
    const exit = run(["lambda"], {
      stateDir,
      gh: vi.fn(),
      git: vi.fn(),
      resolveSlug: () => "other-pipeline",
    });
    restore();
    expect(exit).toBe(0);
    const result = JSON.parse(writes.join("")) as DecisionResult;
    expect(result.context.slug).toBe("lambda");
  });

  it("exits 2 with a clear error when no slug given and none resolves from FLOW_SLUG either", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = run([], {
      stateDir,
      gh: vi.fn(),
      git: vi.fn(),
      resolveSlug: () => null,
    });
    expect(exit).toBe(2);
    expect(errSpy.mock.calls.flat().join("\n")).toContain("FLOW_SLUG");
    errSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// checkpoint / clear / resume wiring (Stories 2 & 6)
// ---------------------------------------------------------------------------

describe("decide() — checkpoint re-injection + auto-checkpoint resume", () => {
  it("surfaces checkpointExists in the decision context when checkpoint.md is present (Story 2)", () => {
    const r = decide(makeInputs({ checkpointExists: true }));
    // Resume mode reads context.checkpointExists to decide whether to re-inject
    // checkpoint.md and consume the one-shot marker.
    expect(r.context.checkpointExists).toBe(true);
  });

  it("leaves checkpointExists false when no checkpoint.md exists", () => {
    const r = decide(makeInputs({ checkpointExists: false }));
    expect(r.context.checkpointExists).toBe(false);
  });

  it("resolves checkpoint-pending-clear to step-5 — the approval→implement hand-off has no PR yet (Story 6)", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "checkpoint-pending-clear" }),
        pr: { kind: "none" },
      }),
    );
    // checkpoint-pending-clear is a POST_APPROVAL phase (passes Row 4), and no
    // PR exists at the auto-checkpoint boundary, so Row 5 resumes at implement —
    // NOT step-4 re-approval.
    expect(r.resumeAt).toBe("step-5");
  });

  it("populates checkpointExists/checkpointMarkerExists/checkpointPath at every TERMINAL_PHASE_SET phase (Story 3), with resumeAt staying terminal", () => {
    for (const phase of TERMINAL_PHASE_SET) {
      // gated and needs-human have their own dedicated branches, tested
      // above / below — with a live worktree + OPEN-or-absent PR (makeInputs'
      // defaults) they resolve to gated-feedback / awaiting-human, not
      // terminal.
      if (phase === "gated" || phase === "needs-human") continue;
      const r = decide(
        makeInputs({
          state: baseState({ phase }),
          checkpointExists: true,
          checkpointMarkerExists: true,
          checkpointPath: "/tmp/.flow/state/checkpoints/test/checkpoint.md",
        }),
      );
      expect(r.resumeAt, phase).toBe("terminal");
      expect(r.context.checkpointExists, phase).toBe(true);
      expect(r.context.checkpointMarkerExists, phase).toBe(true);
      expect(r.context.checkpointPath, phase).toBe(
        "/tmp/.flow/state/checkpoints/test/checkpoint.md",
      );
    }
  });

  it("populates checkpointExists/checkpointMarkerExists/checkpointPath on the awaiting-human branch too (Story 3)", () => {
    const r = decide(
      makeInputs({
        state: baseState({ phase: "needs-human" }),
        checkpointExists: true,
        checkpointMarkerExists: true,
        checkpointPath: "/tmp/.flow/state/checkpoints/test/checkpoint.md",
      }),
    );
    expect(r.resumeAt).toBe("awaiting-human");
    expect(r.context.checkpointExists).toBe(true);
    expect(r.context.checkpointMarkerExists).toBe(true);
    expect(r.context.checkpointPath).toBe(
      "/tmp/.flow/state/checkpoints/test/checkpoint.md",
    );
  });

  it("populates checkpoint context at the no-in-flight-work phases too", () => {
    for (const phase of NO_INFLIGHT_WORK_PHASES) {
      const r = decide(
        makeInputs({
          state: baseState({ phase }),
          checkpointExists: true,
          checkpointMarkerExists: true,
          checkpointPath: "/tmp/.flow/state/checkpoints/test/checkpoint.md",
        }),
      );
      expect(r.resumeAt, phase).toBe("terminal");
      expect(r.context.checkpointExists, phase).toBe(true);
      expect(r.context.checkpointMarkerExists, phase).toBe(true);
      expect(r.context.checkpointPath, phase).toBe(
        "/tmp/.flow/state/checkpoints/test/checkpoint.md",
      );
    }
  });
});

describe("probeCi — workflow run cross-check", () => {
  const ok = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });
  const fail = { stdout: "", stderr: "boom", exitCode: 1 };
  const GREEN = JSON.stringify([{ name: "verify", state: "SUCCESS" }]);
  const wfRow = (over: Record<string, unknown>) => ({
    databaseId: 1,
    workflowDatabaseId: 10,
    workflowName: "Build",
    event: "pull_request",
    status: "completed",
    conclusion: "success",
    url: "https://github.com/o/r/actions/runs/1",
    ...over,
  });

  function scriptedGh(opts: {
    checks: string;
    head?: { stdout: string; stderr: string; exitCode: number };
    runs?: { stdout: string; stderr: string; exitCode: number };
  }): GhRunner {
    return (argv) => {
      if (argv[0] === "pr" && argv[1] === "checks") return ok(opts.checks);
      if (argv[0] === "pr" && argv[1] === "view")
        return opts.head ?? ok(JSON.stringify({ headRefOid: "abc123" }));
      if (argv[0] === "run" && argv[1] === "list") return opts.runs ?? ok("[]");
      throw new Error(`unexpected gh call: ${argv.join(" ")}`);
    };
  }

  it("routes all-passed checks plus a failed pull_request run to pending", () => {
    const gh = scriptedGh({
      checks: GREEN,
      runs: ok(JSON.stringify([wfRow({ conclusion: "failure" })])),
    });
    expect(probeCi(5, gh)).toEqual({ kind: "pending" });
  });

  it("returns all-terminal for all-passed checks and clean runs", () => {
    expect(probeCi(5, scriptedGh({ checks: GREEN }))).toEqual({
      kind: "all-terminal",
    });
  });

  it("routes an unreadable runs list to pending", () => {
    expect(probeCi(5, scriptedGh({ checks: GREEN, runs: fail }))).toEqual({
      kind: "pending",
    });
  });

  it("routes an unreadable head SHA to pending", () => {
    expect(probeCi(5, scriptedGh({ checks: GREEN, head: fail }))).toEqual({
      kind: "pending",
    });
  });

  it("routes a failed check to pending without reading runs", () => {
    const gh = scriptedGh({
      checks: JSON.stringify([{ name: "lint", state: "FAILURE" }]),
      runs: fail,
    });
    expect(probeCi(5, gh)).toEqual({ kind: "pending" });
  });

  it("keeps an empty check list as no-checks-reported", () => {
    expect(probeCi(5, scriptedGh({ checks: "[]" }))).toEqual({
      kind: "no-checks-reported",
    });
  });
});
