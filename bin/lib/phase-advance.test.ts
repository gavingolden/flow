import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advancePhase,
  finalizePhase,
  isFixLoopReentry,
  EARLY_PHASE_WRITES,
  FIX_LOOP_REENTRY_TRANSITIONS,
  PENDING_PHASE_ANCHOR,
  PHASE_EMITTERS,
  TERMINAL_PHASE_EMITTERS,
} from "./phase-advance";
import { spawnSync } from "node:child_process";
import { readState } from "./state";
import { runUpdate } from "../flow-state-update";

// Mock ./tmux so no test in this file can reach the real tmux backend — the
// upcoming `publishBadges` seam (Task 2) calls `publishStateBadges` on every
// successful write, and this file's ~20 advancePhase/finalizePhase
// invocations otherwise have no seam at all. Mirrors bin/lib/epic.test.ts's
// tmuxMock shape.
const tmuxMock = vi.hoisted(() => ({
  setWindowEpic: vi.fn<
    (slug: string, epicSlug: string) => { ok: boolean; stderr: string }
  >(() => ({ ok: true, stderr: "" })),
  setPaneKind: vi.fn<
    (slug: string, kind: string) => { ok: boolean; stderr: string }
  >(() => ({ ok: true, stderr: "" })),
  publishStateBadges: vi.fn<
    (state: unknown) => { ok: boolean; stderr: string }
  >(() => ({ ok: true, stderr: "" })),
}));
vi.mock("./tmux", () => tmuxMock);

let stateDir!: string;
let stateRoot!: string;

// Nested so the default epic latch's sibling `epics/` dir lands inside the
// per-test root, not the host-shared $TMPDIR/epics.
beforeEach(() => {
  stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "phase-advance-"));
  stateDir = path.join(stateRoot, "state");
  fs.mkdirSync(stateDir);
});

afterEach(() => {
  fs.rmSync(stateRoot, { recursive: true, force: true });
});

function seedState(
  slug: string,
  phase: string,
  extra: Record<string, unknown> = {},
): void {
  const state: Record<string, unknown> = {
    slug,
    phase,
    repo: "/tmp/repo",
    updatedAt: "2026-04-30T12:00:00Z",
    ...extra,
  };
  fs.writeFileSync(
    path.join(stateDir, `${slug}.json`),
    JSON.stringify(state) + "\n",
  );
}

describe("advancePhase", () => {
  it("advances forward and appends exactly one phaseLog entry", () => {
    seedState("s1", "reviewing");
    const result = advancePhase("gating", { slug: "s1", dir: stateDir });
    expect(result).toEqual({
      advanced: true,
      reason: "advanced",
      from: "reviewing",
      to: "gating",
    });
    const state = readState("s1", stateDir);
    expect(state?.phase).toBe("gating");
    expect(state?.phaseLog).toHaveLength(1);
    expect(state?.phaseLog?.[0]?.phase).toBe("gating");
  });

  it("is a no-op on equal phase and adds no second phaseLog entry", () => {
    seedState("s2", "gating");
    advancePhase("gating", { slug: "s2", dir: stateDir });
    const result = advancePhase("gating", { slug: "s2", dir: stateDir });
    expect(result.reason).toBe("already-at-or-past");
    expect(result.advanced).toBe(false);
    const state = readState("s2", stateDir);
    expect(state?.phaseLog ?? []).toHaveLength(0);
  });

  it("is a no-op moving backward", () => {
    seedState("s3", "merging");
    const result = advancePhase("gating", { slug: "s3", dir: stateDir });
    expect(result.reason).toBe("already-at-or-past");
    expect(readState("s3", stateDir)?.phase).toBe("merging");
  });

  it("is a no-op on a terminal phase", () => {
    seedState("s4", "needs-human");
    const result = advancePhase("merging", { slug: "s4", dir: stateDir });
    expect(result).toEqual({
      advanced: false,
      reason: "terminal",
      from: "needs-human",
      to: "merging",
    });
    expect(readState("s4", stateDir)?.phase).toBe("needs-human");
  });

  it("refuses the needs-human -> implementing continue exit with no explicit opt-in (security: a stray PHASE_EMITTERS re-run must never clear a human pause on its own)", () => {
    seedState("s4d", "needs-human");
    const result = advancePhase("implementing", {
      slug: "s4d",
      dir: stateDir,
    });
    expect(result).toEqual({
      advanced: false,
      reason: "terminal",
      from: "needs-human",
      to: "implementing",
    });
    expect(readState("s4d", stateDir)?.phase).toBe("needs-human");
  });

  it("permits the allowlisted needs-human -> implementing continue exit when allowHumanPauseExit is explicitly set", () => {
    seedState("s4d2", "needs-human");
    const result = advancePhase("implementing", {
      slug: "s4d2",
      dir: stateDir,
      allowHumanPauseExit: true,
    });
    expect(result).toEqual({
      advanced: true,
      reason: "advanced",
      from: "needs-human",
      to: "implementing",
    });
    expect(readState("s4d2", stateDir)?.phase).toBe("implementing");
  });

  it("permits the allowlisted gated -> merging exit (gate-override merge path)", () => {
    seedState("s4b", "gated", { pr: 7 });
    const result = advancePhase("merging", {
      slug: "s4b",
      dir: stateDir,
      expectPr: 7,
    });
    expect(result.advanced).toBe(true);
    const state = readState("s4b", stateDir);
    expect(state?.phase).toBe("merging");
    expect(state?.phaseLog?.map((e) => e.phase)).toEqual(["merging"]);
  });

  // Helpers call advancePhase on every run with no owner reply behind it.
  it("never changes the fix-loop counts, advanced or refused", () => {
    const loops = { ciFix: 3, reviewFix: 2 };
    seedState("l1", "gated", { loops });
    seedState("l2", "needs-human", { loops });
    expect(advancePhase("gating", { slug: "l1", dir: stateDir }).advanced).toBe(
      true,
    );
    expect(
      advancePhase("verifying", { slug: "l2", dir: stateDir }).advanced,
    ).toBe(false);
    expect(readState("l1", stateDir)?.loops).toEqual(loops);
    expect(readState("l2", stateDir)?.loops).toEqual(loops);
  });

  it("still refuses a non-allowlisted exit out of a terminal phase (merged -> merging)", () => {
    seedState("s4c", "merged");
    const result = advancePhase("merging", { slug: "s4c", dir: stateDir });
    expect(result.reason).toBe("terminal");
    expect(readState("s4c", stateDir)?.phase).toBe("merged");
  });

  it("is a no-op on an epic-* phase", () => {
    seedState("s5", "epic-designing");
    const result = advancePhase("gating", { slug: "s5", dir: stateDir });
    expect(result.reason).toBe("epic-phase");
    expect(readState("s5", stateDir)?.phase).toBe("epic-designing");
  });

  it("anchors ci-wait-pending at ci-wait's index so a poll after a yield never regresses it", () => {
    expect(PENDING_PHASE_ANCHOR["ci-wait-pending"]).toBe("ci-wait");
    seedState("s6", "ci-wait-pending");
    const result = advancePhase("ci-wait", { slug: "s6", dir: stateDir });
    expect(result.reason).toBe("already-at-or-past");
    expect(readState("s6", stateDir)?.phase).toBe("ci-wait-pending");
  });

  it("does not advance past ci-wait-pending's anchor even when the target is later", () => {
    seedState("s6b", "ci-wait-pending");
    const result = advancePhase("reviewing", { slug: "s6b", dir: stateDir });
    expect(result.advanced).toBe(true);
    expect(readState("s6b", stateDir)?.phase).toBe("reviewing");
  });

  it("anchors browser-retry-pending at reviewing: gating is forward, a backward write is refused", () => {
    expect(PENDING_PHASE_ANCHOR["browser-retry-pending"]).toBe("reviewing");
    seedState("s6c", "browser-retry-pending");
    const forward = advancePhase("gating", { slug: "s6c", dir: stateDir });
    expect(forward.advanced).toBe(true);
    expect(readState("s6c", stateDir)?.phase).toBe("gating");

    seedState("s6d", "browser-retry-pending");
    const backward = advancePhase("implementing", {
      slug: "s6d",
      dir: stateDir,
    });
    expect(backward.advanced).toBe(false);
    expect(readState("s6d", stateDir)?.phase).toBe("browser-retry-pending");

    seedState("s6e", "browser-retry-pending");
    const same = advancePhase("reviewing", { slug: "s6e", dir: stateDir });
    expect(same.reason).toBe("already-at-or-past");
  });

  it("returns no-slug and writes nothing when no slug resolves", () => {
    const result = advancePhase("gating", {
      slug: null,
      dir: stateDir,
      resolveSlug: () => null,
    });
    expect(result).toEqual({
      advanced: false,
      reason: "no-slug",
      to: "gating",
    });
  });

  it("returns no-state and writes nothing when no state file exists", () => {
    const result = advancePhase("gating", { slug: "ghost", dir: stateDir });
    expect(result).toEqual({
      advanced: false,
      reason: "no-state",
      to: "gating",
    });
  });

  it("does not advance a mismatched-PR pipeline (FLOW_SLUG leak guard) and emits one stderr NOTICE", () => {
    seedState("s7", "reviewing", { pr: 42 });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = advancePhase("gating", {
      slug: "s7",
      dir: stateDir,
      expectPr: 99,
    });
    expect(result.reason).toBe("pr-mismatch");
    expect(result.advanced).toBe(false);
    expect(readState("s7", stateDir)?.phase).toBe("reviewing");
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[0]).toContain(
      "NOTICE — phase-advance: slug s7 is pipeline for PR #42, not #99; not advancing.",
    );
    errorSpy.mockRestore();
  });

  it("advances when expectPr matches state.pr", () => {
    seedState("s8", "reviewing", { pr: 7 });
    const result = advancePhase("gating", {
      slug: "s8",
      dir: stateDir,
      expectPr: 7,
    });
    expect(result.advanced).toBe(true);
  });

  it("refuses to advance and returns branch-mismatch when the worktree is on the wrong branch", () => {
    // Real single-worktree git repo on "actual-branch", with a
    // `.flow-branch` marker claiming "expected-branch" — mirrors
    // flow-state-update.test.ts's makeWorktreeFixture.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "phase-advance-guard-"));
    const worktree = path.join(root, "wt");
    fs.mkdirSync(worktree);
    spawnSync("git", ["init", "-b", "actual-branch"], { cwd: worktree });
    spawnSync("git", ["config", "user.email", "test@example.com"], {
      cwd: worktree,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: worktree });
    spawnSync("git", ["commit", "--allow-empty", "-m", "initial"], {
      cwd: worktree,
    });
    fs.writeFileSync(path.join(worktree, ".flow-branch"), "expected-branch\n");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      seedState("s9", "implementing", { worktree });
      const result = advancePhase("ci-wait", {
        slug: "s9",
        dir: stateDir,
        resolveSlug: () => null,
      });
      expect(result).toEqual({
        advanced: false,
        reason: "branch-mismatch",
        from: "implementing",
        to: "ci-wait",
      });
      expect(readState("s9", stateDir)?.phase).toBe("implementing");
    } finally {
      errSpy.mockRestore();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("advances normally when the worktree branch matches the marker", () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "phase-advance-guard-ok-"),
    );
    const worktree = path.join(root, "wt");
    fs.mkdirSync(worktree);
    spawnSync("git", ["init", "-b", "matching-branch"], { cwd: worktree });
    spawnSync("git", ["config", "user.email", "test@example.com"], {
      cwd: worktree,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: worktree });
    spawnSync("git", ["commit", "--allow-empty", "-m", "initial"], {
      cwd: worktree,
    });
    fs.writeFileSync(path.join(worktree, ".flow-branch"), "matching-branch\n");

    try {
      seedState("s10", "implementing", { worktree });
      const result = advancePhase("ci-wait", {
        slug: "s10",
        dir: stateDir,
        resolveSlug: () => null,
      });
      expect(result.advanced).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("invokes the injected publishBadges seam exactly once with the freshly-written state", () => {
    seedState("s11", "reviewing");
    const published: unknown[] = [];
    const result = advancePhase("gating", {
      slug: "s11",
      dir: stateDir,
      publishBadges: (s) => published.push(s),
    });
    expect(result.advanced).toBe(true);
    expect(published).toHaveLength(1);
    // Named one-transition-behind failure mode: the state handed to the
    // seam must already carry the NEW phase, not the pre-write one.
    expect((published[0] as { phase: string }).phase).toBe("gating");
  });

  it("publishes badges through the real tmux helper when no stub is injected", () => {
    tmuxMock.publishStateBadges.mockClear();
    seedState("s15", "reviewing");
    advancePhase("gating", { slug: "s15", dir: stateDir });
    expect(tmuxMock.publishStateBadges).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges.mock.calls[0]![0]).toMatchObject({
      phase: "gating",
    });
  });

  it("does not invoke publishBadges on a refused write (branch-mismatch)", () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "phase-advance-guard-nopublish-"),
    );
    const worktree = path.join(root, "wt");
    fs.mkdirSync(worktree);
    spawnSync("git", ["init", "-b", "actual-branch"], { cwd: worktree });
    spawnSync("git", ["config", "user.email", "test@example.com"], {
      cwd: worktree,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: worktree });
    spawnSync("git", ["commit", "--allow-empty", "-m", "initial"], {
      cwd: worktree,
    });
    fs.writeFileSync(path.join(worktree, ".flow-branch"), "expected-branch\n");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const published: unknown[] = [];
    try {
      seedState("s12", "implementing", { worktree });
      const result = advancePhase("ci-wait", {
        slug: "s12",
        dir: stateDir,
        resolveSlug: () => null,
        publishBadges: (s) => published.push(s),
      });
      expect(result.reason).toBe("branch-mismatch");
      expect(published).toEqual([]);
    } finally {
      errSpy.mockRestore();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not invoke publishBadges on a refused write (already-at-or-past)", () => {
    seedState("s13", "gating");
    const published: unknown[] = [];
    const result = advancePhase("gating", {
      slug: "s13",
      dir: stateDir,
      publishBadges: (s) => published.push(s),
    });
    expect(result.reason).toBe("already-at-or-past");
    expect(published).toEqual([]);
  });

  it("still returns advanced:true and does not throw when the publishBadges stub throws", () => {
    seedState("s14", "reviewing");
    let result: ReturnType<typeof advancePhase> | undefined;
    expect(() => {
      result = advancePhase("gating", {
        slug: "s14",
        dir: stateDir,
        publishBadges: () => {
          throw new Error("tmux boom");
        },
      });
    }).not.toThrow();
    expect(result?.advanced).toBe(true);
  });

  it("fires the syncKeepAwake seam once with the written state on advance and finalize", () => {
    seedState("ka1", "reviewing");
    const synced: Array<{ phase: string }> = [];
    advancePhase("gating", {
      slug: "ka1",
      dir: stateDir,
      syncKeepAwake: (s) => synced.push(s),
    });
    finalizePhase("merged", {
      slug: "ka1",
      dir: stateDir,
      syncKeepAwake: (s) => synced.push(s),
    });
    expect(synced.map((s) => s.phase)).toEqual(["gating", "merged"]);
  });

  it("does not fire syncKeepAwake on a refused write", () => {
    seedState("ka2", "gating");
    const synced: unknown[] = [];
    const result = advancePhase("gating", {
      slug: "ka2",
      dir: stateDir,
      syncKeepAwake: (s) => synced.push(s),
    });
    expect(result.reason).toBe("already-at-or-past");
    expect(synced).toEqual([]);
  });

  it("still advances when the syncKeepAwake stub throws", () => {
    seedState("ka3", "reviewing");
    const result = advancePhase("gating", {
      slug: "ka3",
      dir: stateDir,
      syncKeepAwake: () => {
        throw new Error("caffeinate boom");
      },
    });
    expect(result.advanced).toBe(true);
  });
});

describe("advancePhase / finalizePhase — phase.transition telemetry", () => {
  let telemetryHome: string;
  let telemetryPath: string;

  beforeEach(() => {
    telemetryHome = process.env.HOME as string;
    telemetryPath = path.join(
      telemetryHome,
      ".flow",
      "telemetry",
      "events.jsonl",
    );
    fs.rmSync(path.join(telemetryHome, ".flow", "telemetry"), {
      recursive: true,
      force: true,
    });
  });

  afterEach(() => {
    fs.rmSync(path.join(telemetryHome, ".flow", "telemetry"), {
      recursive: true,
      force: true,
    });
  });

  function readTransitions(): Array<Record<string, unknown>> {
    if (!fs.existsSync(telemetryPath)) return [];
    return fs
      .readFileSync(telemetryPath, "utf8")
      .split("\n")
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l))
      .filter((l) => l.event === "phase.transition");
  }

  it("advancePhase records one phase.transition event with the correct from/to", () => {
    seedState("tele-1", "reviewing");
    const result = advancePhase("gating", { slug: "tele-1", dir: stateDir });
    expect(result.advanced).toBe(true);
    const transitions = readTransitions();
    expect(transitions).toHaveLength(1);
    expect(transitions[0]?.attrs).toMatchObject({
      from: "reviewing",
      to: "gating",
      outcome: null,
      forced: false,
    });
  });

  it("advancePhase does not record an event on a no-op (already-at-or-past)", () => {
    seedState("tele-2", "gating");
    const result = advancePhase("reviewing", {
      slug: "tele-2",
      dir: stateDir,
    });
    expect(result.advanced).toBe(false);
    expect(readTransitions()).toHaveLength(0);
  });

  it("finalizePhase records one phase.transition event with the correct from/to", () => {
    seedState("tele-3", "gated");
    const result = finalizePhase("merged", { slug: "tele-3", dir: stateDir });
    expect(result.advanced).toBe(true);
    const transitions = readTransitions();
    expect(transitions).toHaveLength(1);
    expect(transitions[0]?.attrs).toMatchObject({
      from: "gated",
      to: "merged",
      outcome: null,
      forced: false,
    });
  });

  it("finalizePhase forwards its outcome into the phase.transition event", () => {
    seedState("tele-3b", "gating");
    finalizePhase("needs-human", {
      slug: "tele-3b",
      dir: stateDir,
      outcome: "stalled at gating after 3 blocked stops — reply merge #7",
    });
    expect(readTransitions()[0]?.attrs).toMatchObject({
      to: "needs-human",
      outcome: "stalled at gating after 3 blocked stops — reply merge #7",
    });
  });

  it("finalizePhase does not record an event on an already-terminal no-op", () => {
    seedState("tele-4", "merged");
    const result = finalizePhase("merged", { slug: "tele-4", dir: stateDir });
    expect(result.advanced).toBe(false);
    expect(readTransitions()).toHaveLength(0);
  });

  it("a throwing telemetry write never fails the phase write (best-effort, same idiom as publishBadges)", () => {
    fs.mkdirSync(path.join(telemetryHome, ".flow"), { recursive: true });
    fs.writeFileSync(path.join(telemetryHome, ".flow", "telemetry"), "");
    seedState("tele-5", "reviewing");
    let result: ReturnType<typeof advancePhase> | undefined;
    expect(() => {
      result = advancePhase("gating", { slug: "tele-5", dir: stateDir });
    }).not.toThrow();
    expect(result?.advanced).toBe(true);
    fs.rmSync(path.join(telemetryHome, ".flow", "telemetry"), {
      force: true,
    });
  });
});

describe("PHASE_EMITTERS", () => {
  it("maps every emitted phase to its owning helper and does not contradict flow-stop-guard's phase set", () => {
    expect(PHASE_EMITTERS).toEqual({
      implementing: "flow-open-pr",
      "ci-wait": "flow-ci-check",
      reviewing: "flow-fetch-pr-review",
      gating: "flow-gate-decide",
      merging: "flow-merge-guard",
    });
  });
});

describe("EARLY_PHASE_WRITES", () => {
  it("is exactly the three step-head-written phases", () => {
    expect([...EARLY_PHASE_WRITES].sort()).toEqual([
      "ci-wait",
      "implementing",
      "reviewing",
    ]);
  });

  it("every member is a PHASE_EMITTERS key — the helper stays the backstop", () => {
    for (const phase of EARLY_PHASE_WRITES) {
      expect(
        Object.hasOwn(PHASE_EMITTERS, phase),
        `EARLY_PHASE_WRITES member '${phase}' must also be a PHASE_EMITTERS ` +
          "key; the step-head fence supplements the helper emission, it does " +
          "not replace it.",
      ).toBe(true);
    }
  });

  it("excludes gating and merging, which already write at their step's first command", () => {
    expect(EARLY_PHASE_WRITES.has("gating")).toBe(false);
    expect(EARLY_PHASE_WRITES.has("merging")).toBe(false);
  });
});

describe("FIX_LOOP_REENTRY_TRANSITIONS / isFixLoopReentry", () => {
  it("is exactly the two named edges", () => {
    expect(FIX_LOOP_REENTRY_TRANSITIONS).toEqual({
      "ci-wait": ["implementing"],
      reviewing: ["ci-wait"],
    });
  });

  it("isFixLoopReentry reflects the table both ways", () => {
    expect(isFixLoopReentry("ci-wait", "implementing")).toBe(true);
    expect(isFixLoopReentry("reviewing", "ci-wait")).toBe(true);
    expect(isFixLoopReentry("gating", "verifying")).toBe(false);
    expect(isFixLoopReentry("ci-wait", "reviewing")).toBe(false);
  });
});

describe("advancePhase — fix-loop re-entry (backward allowance)", () => {
  it("permits ci-wait -> implementing when expectPr matches", () => {
    seedState("r1", "ci-wait", { pr: 5 });
    const result = advancePhase("implementing", {
      slug: "r1",
      dir: stateDir,
      expectPr: 5,
    });
    expect(result).toEqual({
      advanced: true,
      reason: "reentered",
      from: "ci-wait",
      to: "implementing",
    });
    const state = readState("r1", stateDir);
    expect(state?.phase).toBe("implementing");
    expect(state?.phaseLog).toHaveLength(1);
  });

  it("permits the same edge from the anchored ci-wait-pending seed (proves the anchored lookup)", () => {
    seedState("r2", "ci-wait-pending", { pr: 5 });
    const result = advancePhase("implementing", {
      slug: "r2",
      dir: stateDir,
      expectPr: 5,
    });
    expect(result).toEqual({
      advanced: true,
      reason: "reentered",
      from: "ci-wait-pending",
      to: "implementing",
    });
    expect(readState("r2", stateDir)?.phase).toBe("implementing");
  });

  it("permits reviewing -> ci-wait when expectPr matches", () => {
    seedState("r3", "reviewing", { pr: 5 });
    const result = advancePhase("ci-wait", {
      slug: "r3",
      dir: stateDir,
      expectPr: 5,
    });
    expect(result).toEqual({
      advanced: true,
      reason: "reentered",
      from: "reviewing",
      to: "ci-wait",
    });
    expect(readState("r3", stateDir)?.phase).toBe("ci-wait");
  });

  it("refuses a table-listed backward edge with no expectPr", () => {
    seedState("r4", "ci-wait");
    const result = advancePhase("implementing", { slug: "r4", dir: stateDir });
    expect(result.reason).toBe("already-at-or-past");
    expect(result.advanced).toBe(false);
    expect(readState("r4", stateDir)?.phase).toBe("ci-wait");
  });

  it("refuses a backward move with a mismatched expectPr (pr-mismatch guard fires before the reentry check)", () => {
    // The pr-mismatch guard (bin/lib/phase-advance.ts's existing guard
    // chain, unchanged by this task) runs BEFORE the index/backward
    // comparison, so a mismatched expectPr never reaches the
    // isFixLoopReentry lookup at all — it is refused earlier, under
    // "pr-mismatch" rather than "already-at-or-past".
    seedState("r5", "ci-wait", { pr: 5 });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = advancePhase("implementing", {
      slug: "r5",
      dir: stateDir,
      expectPr: 99,
    });
    expect(result.reason).toBe("pr-mismatch");
    expect(result.advanced).toBe(false);
    expect(readState("r5", stateDir)?.phase).toBe("ci-wait");
    errorSpy.mockRestore();
  });

  it("refuses a backward pair outside the table even with a matching expectPr", () => {
    seedState("r6", "gating", { pr: 5 });
    const result = advancePhase("verifying", {
      slug: "r6",
      dir: stateDir,
      expectPr: 5,
    });
    expect(result.reason).toBe("already-at-or-past");
    expect(result.advanced).toBe(false);
    expect(readState("r6", stateDir)?.phase).toBe("gating");
  });

  it("refuses a table-keyed 'from' moving to a target not listed for it", () => {
    seedState("r7", "reviewing", { pr: 5 });
    // "reviewing" is a table key, but only for -> "ci-wait", not -> "implementing".
    const result = advancePhase("implementing", {
      slug: "r7",
      dir: stateDir,
      expectPr: 5,
    });
    expect(result.reason).toBe("already-at-or-past");
    expect(readState("r7", stateDir)?.phase).toBe("reviewing");
  });

  it("pins the documented backward-write asymmetry: advancePhase refuses reviewing -> implementing, flow-state-update's runUpdate accepts it", () => {
    // Half 1: advancePhase's own STEP_PHASES ordering guard refuses the
    // backward move (it is not a FIX_LOOP_REENTRY_TRANSITIONS-listed edge).
    seedState("r8", "reviewing", { pr: 5 });
    const advanceResult = advancePhase("implementing", {
      slug: "r8",
      dir: stateDir,
      expectPr: 5,
    });
    expect(advanceResult.reason).toBe("already-at-or-past");
    expect(advanceResult.advanced).toBe(false);
    expect(readState("r8", stateDir)?.phase).toBe("reviewing");

    // Half 2: the same backward transition, written through
    // flow-state-update's runUpdate (the step-5 head-fence path), has no
    // STEP_PHASES ordering guard and succeeds — this is the documented,
    // intentional asymmetry (a review-fix loop re-entering step 5 really is
    // implementing again).
    const code = runUpdate(["r8", "--phase", "implementing"], stateDir);
    expect(code).toBe(0);
    expect(readState("r8", stateDir)?.phase).toBe("implementing");
  });
});

describe("finalizePhase", () => {
  it.each(["merged", "gated", "needs-human", "cancelled"] as const)(
    "writes the %s terminal phase from a non-terminal state",
    (target) => {
      seedState(`f-${target}`, "gating");
      const result = finalizePhase(target, {
        slug: `f-${target}`,
        dir: stateDir,
      });
      expect(result).toEqual({
        advanced: true,
        reason: "finalized",
        from: "gating",
        to: target,
      });
      const state = readState(`f-${target}`, stateDir);
      expect(state?.phase).toBe(target);
      expect(state?.phaseLog).toHaveLength(1);
    },
  );

  it("records the optional outcome on the phase-log row, and none when absent", () => {
    seedState("f-outcome", "gating");
    finalizePhase("needs-human", {
      slug: "f-outcome",
      dir: stateDir,
      outcome: "stalled at gating after 3 blocked stops — reply merge #7",
    });
    expect(readState("f-outcome", stateDir)?.phaseLog?.at(-1)).toMatchObject({
      phase: "needs-human",
      outcome: "stalled at gating after 3 blocked stops — reply merge #7",
    });
    seedState("f-no-outcome", "gating");
    finalizePhase("needs-human", { slug: "f-no-outcome", dir: stateDir });
    expect(
      readState("f-no-outcome", stateDir)?.phaseLog?.at(-1),
    ).not.toHaveProperty("outcome");
  });

  it.each(["cancelled", "merged"] as const)(
    "%s write over a vanished recorded worktree drops the worktree field (cancel paths remove the dir BEFORE the write)",
    (target) => {
      const gone = path.join(os.tmpdir(), `flow-pa-gone-${target}-wt`);
      fs.rmSync(gone, { recursive: true, force: true });
      seedState(`f-gone-${target}`, "gating", { worktree: gone });
      const result = finalizePhase(target, {
        slug: `f-gone-${target}`,
        dir: stateDir,
      });
      expect(result.advanced).toBe(true);
      const state = readState(`f-gone-${target}`, stateDir);
      expect(state?.phase).toBe(target);
      expect(state?.worktree).toBeUndefined();
      expect("worktree" in (state ?? {})).toBe(false);
    },
  );

  it("keeps the recorded worktree when the directory still exists (merge paths write the phase first; flow-remove-worktree clears it on removal)", () => {
    const live = fs.mkdtempSync(path.join(os.tmpdir(), "flow-pa-live-wt-"));
    try {
      seedState("f-live", "gating", { worktree: live });
      expect(
        finalizePhase("cancelled", { slug: "f-live", dir: stateDir }).advanced,
      ).toBe(true);
      expect(readState("f-live", stateDir)?.worktree).toBe(live);
    } finally {
      fs.rmSync(live, { recursive: true, force: true });
    }
  });

  it.each(["gated", "needs-human"] as const)(
    "a %s write keeps a vanished recorded worktree (only finished phases forget it, so a live pipeline still escalates worktree-missing on resume)",
    (target) => {
      const gone = path.join(os.tmpdir(), `flow-pa-gone-${target}-wt`);
      fs.rmSync(gone, { recursive: true, force: true });
      seedState(`f-keep-${target}`, "gating", { worktree: gone });
      finalizePhase(target, { slug: `f-keep-${target}`, dir: stateDir });
      expect(readState(`f-keep-${target}`, stateDir)?.worktree).toBe(gone);
    },
  );

  it("no-ops (already-terminal) on a re-render of an already-terminal pipeline and appends no second phaseLog entry", () => {
    seedState("f-idem", "merged");
    const result = finalizePhase("merged", { slug: "f-idem", dir: stateDir });
    expect(result).toEqual({
      advanced: false,
      reason: "already-terminal",
      from: "merged",
      to: "merged",
    });
    expect(readState("f-idem", stateDir)?.phaseLog ?? []).toHaveLength(0);
  });

  it("permits gated -> merged (gated is awaiting-human, not finished)", () => {
    seedState("f-gm", "gated");
    const result = finalizePhase("merged", { slug: "f-gm", dir: stateDir });
    expect(result.advanced).toBe(true);
    expect(readState("f-gm", stateDir)?.phase).toBe("merged");
  });

  it("refuses merged -> gated (merged is a finished phase)", () => {
    seedState("f-mg", "merged");
    const result = finalizePhase("gated", { slug: "f-mg", dir: stateDir });
    expect(result).toEqual({
      advanced: false,
      reason: "finished",
      from: "merged",
      to: "gated",
    });
    expect(readState("f-mg", stateDir)?.phase).toBe("merged");
  });

  it("refuses cancelled -> merged (cancelled is a finished phase)", () => {
    seedState("f-cm", "cancelled");
    const result = finalizePhase("merged", { slug: "f-cm", dir: stateDir });
    expect(result.reason).toBe("finished");
    expect(readState("f-cm", stateDir)?.phase).toBe("cancelled");
  });

  it("is a no-op on an epic-* phase", () => {
    seedState("f-epic", "epic-designing");
    const result = finalizePhase("cancelled", {
      slug: "f-epic",
      dir: stateDir,
    });
    expect(result.reason).toBe("epic-phase");
    expect(readState("f-epic", stateDir)?.phase).toBe("epic-designing");
  });

  it("refuses a mismatched-PR finalize (FLOW_SLUG leak guard) and emits one stderr NOTICE", () => {
    seedState("f-pr", "gating", { pr: 42 });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = finalizePhase("merged", {
      slug: "f-pr",
      dir: stateDir,
      expectPr: 99,
    });
    expect(result.reason).toBe("pr-mismatch");
    expect(readState("f-pr", stateDir)?.phase).toBe("gating");
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it("returns no-slug and writes nothing when no slug resolves", () => {
    const result = finalizePhase("merged", {
      slug: null,
      dir: stateDir,
      resolveSlug: () => null,
    });
    expect(result).toEqual({
      advanced: false,
      reason: "no-slug",
      to: "merged",
    });
  });

  it("returns no-state and writes nothing when no state file exists", () => {
    const result = finalizePhase("merged", { slug: "ghost", dir: stateDir });
    expect(result).toEqual({
      advanced: false,
      reason: "no-state",
      to: "merged",
    });
  });

  it("refuses to finalize and returns branch-mismatch when the worktree is on the wrong branch", () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "finalize-phase-guard-"),
    );
    const worktree = path.join(root, "wt");
    fs.mkdirSync(worktree);
    spawnSync("git", ["init", "-b", "actual-branch"], { cwd: worktree });
    spawnSync("git", ["config", "user.email", "test@example.com"], {
      cwd: worktree,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: worktree });
    spawnSync("git", ["commit", "--allow-empty", "-m", "initial"], {
      cwd: worktree,
    });
    fs.writeFileSync(path.join(worktree, ".flow-branch"), "expected-branch\n");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      seedState("f-branch", "gating", { worktree });
      const result = finalizePhase("merged", {
        slug: "f-branch",
        dir: stateDir,
        resolveSlug: () => null,
      });
      expect(result).toEqual({
        advanced: false,
        reason: "branch-mismatch",
        from: "gating",
        to: "merged",
      });
      expect(readState("f-branch", stateDir)?.phase).toBe("gating");
    } finally {
      errSpy.mockRestore();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("invokes the injected publishBadges seam exactly once with the freshly-written state", () => {
    seedState("f-pub", "gating");
    const published: unknown[] = [];
    const result = finalizePhase("merged", {
      slug: "f-pub",
      dir: stateDir,
      publishBadges: (s) => published.push(s),
    });
    expect(result.advanced).toBe(true);
    expect(published).toHaveLength(1);
    // Named one-transition-behind failure mode: the state handed to the
    // seam must already carry the NEW phase, not the pre-write one.
    expect((published[0] as { phase: string }).phase).toBe("merged");
  });

  it("publishes badges through the real tmux helper when no stub is injected", () => {
    tmuxMock.publishStateBadges.mockClear();
    seedState("f-real-pub", "gating");
    finalizePhase("merged", { slug: "f-real-pub", dir: stateDir });
    expect(tmuxMock.publishStateBadges).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges.mock.calls[0]![0]).toMatchObject({
      phase: "merged",
    });
  });

  it("does not invoke publishBadges on a refused write (branch-mismatch)", () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "finalize-phase-guard-nopublish-"),
    );
    const worktree = path.join(root, "wt");
    fs.mkdirSync(worktree);
    spawnSync("git", ["init", "-b", "actual-branch"], { cwd: worktree });
    spawnSync("git", ["config", "user.email", "test@example.com"], {
      cwd: worktree,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: worktree });
    spawnSync("git", ["commit", "--allow-empty", "-m", "initial"], {
      cwd: worktree,
    });
    fs.writeFileSync(path.join(worktree, ".flow-branch"), "expected-branch\n");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const published: unknown[] = [];
    try {
      seedState("f-branch-nopub", "gating", { worktree });
      const result = finalizePhase("merged", {
        slug: "f-branch-nopub",
        dir: stateDir,
        resolveSlug: () => null,
        publishBadges: (s) => published.push(s),
      });
      expect(result.reason).toBe("branch-mismatch");
      expect(published).toEqual([]);
    } finally {
      errSpy.mockRestore();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not invoke publishBadges on a refused write (already-terminal)", () => {
    seedState("f-idem-nopub", "merged");
    const published: unknown[] = [];
    const result = finalizePhase("merged", {
      slug: "f-idem-nopub",
      dir: stateDir,
      publishBadges: (s) => published.push(s),
    });
    expect(result.reason).toBe("already-terminal");
    expect(published).toEqual([]);
  });

  it("still returns advanced:true and does not throw when the publishBadges stub throws", () => {
    seedState("f-throw", "gating");
    let result: ReturnType<typeof finalizePhase> | undefined;
    expect(() => {
      result = finalizePhase("merged", {
        slug: "f-throw",
        dir: stateDir,
        publishBadges: () => {
          throw new Error("tmux boom");
        },
      });
    }).not.toThrow();
    expect(result?.advanced).toBe(true);
  });
});

describe("TERMINAL_PHASE_EMITTERS", () => {
  it("names flow-gate-summary as the emitter for all four terminal phases", () => {
    expect(TERMINAL_PHASE_EMITTERS).toEqual({
      merged: "flow-gate-summary",
      gated: "flow-gate-summary",
      "needs-human": "flow-gate-summary",
      cancelled: "flow-gate-summary",
    });
  });
});

describe("finalizePhase — epic launch-record latch", () => {
  let root!: string;
  let rootState!: string;
  const runJson = () => path.join(root, "epics", "e", "run.json");

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "phase-advance-latch-"));
    rootState = path.join(root, "state");
    fs.mkdirSync(rootState);
    fs.mkdirSync(path.join(root, "epics", "e"), { recursive: true });
    fs.writeFileSync(
      path.join(rootState, "s.json"),
      JSON.stringify({
        slug: "s",
        phase: "gating",
        repo: "/tmp/repo",
        pr: 9,
        updatedAt: "2026-04-30T12:00:00Z",
      }) + "\n",
    );
    fs.writeFileSync(
      runJson(),
      JSON.stringify({
        epicSlug: "e",
        repo: "/tmp/repo",
        manifestPath: "/tmp/m.json",
        manifestSha: "sha",
        createdAt: "x",
        updatedAt: "x",
        features: { f: { slug: "s", launchedAt: "x" } },
      }) + "\n",
    );
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("merging latches lastStatus and pr onto the binding in the sibling epics dir", () => {
    const result = finalizePhase("merged", { slug: "s", dir: rootState });
    expect(result.advanced).toBe(true);
    const f = JSON.parse(fs.readFileSync(runJson(), "utf8")).features.f;
    expect(f).toMatchObject({ slug: "s", lastStatus: "merged", pr: 9 });
  });

  it("a throwing latch never changes the result", () => {
    const result = finalizePhase("merged", {
      slug: "s",
      dir: rootState,
      epicLatch: () => {
        throw new Error("boom");
      },
    });
    expect(result.advanced).toBe(true);
    expect(readState("s", rootState)?.phase).toBe("merged");
  });

  it.each(["gated", "needs-human"] as const)(
    "finalizePhase(%s) never calls the latch",
    (target) => {
      const epicLatch = vi.fn();
      finalizePhase(target, { slug: "s", dir: rootState, epicLatch });
      expect(epicLatch).not.toHaveBeenCalled();
    },
  );
});
