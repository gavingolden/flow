import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyUpdate,
  checkWorktreeBranch,
  closestPhase,
  parseArgs,
  phaseError,
  runUpdate,
} from "./flow-state-update";
import {
  PIPELINE_PHASES,
  readState,
  writeState,
  type PipelineState,
} from "./lib/state";

// Mock ./lib/tmux so no test in this file can reach the real tmux backend.
// `publishStateBadges` is the sole write-path seam this file's `runUpdate`
// calls into.
const tmuxMock = vi.hoisted(() => ({
  publishStateBadges: vi.fn<
    (state: unknown) => { ok: boolean; stderr: string }
  >(() => ({ ok: true, stderr: "" })),
}));
vi.mock("./lib/tmux", () => tmuxMock);

let dir!: string;

const OPEN_ROUND =
  "Q1. Scope? still-open\n  a) whole repo\n  b) one file\n  Recommended: a — simplest [confidence: low] [anchor: taste: short names]";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-state-update-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function seed(slug: string, overrides: Partial<PipelineState> = {}): void {
  writeState(
    {
      slug,
      phase: "starting",
      repo: "/tmp/repo",
      updatedAt: "2026-04-30T12:00:00Z",
      ...overrides,
    },
    dir,
  );
}

describe("parseArgs", () => {
  it("requires at least one update flag (empty argv)", () => {
    expect(parseArgs([])).toEqual({
      error:
        "at least one of --phase, --pr, --pr-url, --worktree, --auto-merge, --no-auto-merge, --session-id, --answer, --answer-stdin, --interview-stdin, --increment-loop, --reset-loops is required",
    });
  });

  it("treats a leading flag as 'slug omitted' (auto-resolve path)", () => {
    // Previously rejected with 'slug must be the first positional argument'.
    // The supervisor now relies on this form: `flow-state-update --phase X`
    // resolves the slug from $FLOW_SLUG.
    expect(parseArgs(["--phase", "implementing"])).toEqual({
      phase: "implementing",
    });
  });

  it("requires at least one update flag", () => {
    expect(parseArgs(["foo"])).toEqual({
      error:
        "at least one of --phase, --pr, --pr-url, --worktree, --auto-merge, --no-auto-merge, --session-id, --answer, --answer-stdin, --interview-stdin, --increment-loop, --reset-loops is required",
    });
  });

  it("rejects unknown flags", () => {
    expect(parseArgs(["foo", "--bogus", "x"])).toEqual({
      error: "unknown flag: --bogus",
    });
  });

  it("rejects a flag with no value", () => {
    expect(parseArgs(["foo", "--phase"])).toEqual({
      error: "--phase requires a value",
    });
  });

  it("rejects a flag whose value is the next flag", () => {
    expect(parseArgs(["foo", "--phase", "--pr"])).toEqual({
      error: "--phase requires a value",
    });
  });

  it("rejects a non-integer --pr", () => {
    expect(parseArgs(["foo", "--pr", "abc"])).toEqual({
      error: "--pr must be a positive integer, got 'abc'",
    });
  });

  it("rejects a non-positive --pr", () => {
    expect(parseArgs(["foo", "--pr", "0"])).toEqual({
      error: "--pr must be a positive integer, got '0'",
    });
  });

  it("parses all three flags together", () => {
    expect(
      parseArgs([
        "csv-export",
        "--phase",
        "implementing",
        "--pr",
        "142",
        "--worktree",
        "/tmp/w",
      ]),
    ).toEqual({
      slug: "csv-export",
      phase: "implementing",
      pr: 142,
      worktree: "/tmp/w",
    });
  });

  it("parses --session-id into Args", () => {
    expect(
      parseArgs(["foo", "--session-id", "b034430c-03bd-4fa0-8393"]),
    ).toEqual({
      slug: "foo",
      sessionId: "b034430c-03bd-4fa0-8393",
    });
  });

  it("rejects --session-id without a value", () => {
    expect(parseArgs(["foo", "--session-id"])).toEqual({
      error: "--session-id requires a value",
    });
  });

  it("parses --answer into Args", () => {
    expect(parseArgs(["foo", "--answer", "X works by Y."])).toEqual({
      slug: "foo",
      answer: "X works by Y.",
    });
  });

  it("rejects --answer without a value", () => {
    expect(parseArgs(["foo", "--answer"])).toEqual({
      error: "--answer requires a value",
    });
  });

  it("parses --answer-stdin as a boolean flag (no inline value)", () => {
    expect(parseArgs(["foo", "--answer-stdin"])).toEqual({
      slug: "foo",
      answerStdin: true,
    });
  });

  it("rejects combining --answer and --answer-stdin (mutually exclusive)", () => {
    expect(parseArgs(["foo", "--answer", "X", "--answer-stdin"])).toEqual({
      error: "cannot combine --answer and --answer-stdin",
    });
  });

  it("parses --interview-stdin as a boolean flag (no inline value)", () => {
    expect(parseArgs(["foo", "--interview-stdin"])).toEqual({
      slug: "foo",
      interviewStdin: true,
    });
  });

  it("rejects combining --answer-stdin and --interview-stdin (mutually exclusive)", () => {
    expect(parseArgs(["foo", "--answer-stdin", "--interview-stdin"])).toEqual({
      error: "cannot combine --answer-stdin and --interview-stdin",
    });
  });

  it("parses --phase-outcome into Args alongside --phase", () => {
    expect(
      parseArgs(["foo", "--phase", "reviewing", "--phase-outcome", "clean"]),
    ).toEqual({
      slug: "foo",
      phase: "reviewing",
      phaseOutcome: "clean",
    });
  });

  it("parses --auto-merge as autoMerge: true", () => {
    expect(parseArgs(["foo", "--auto-merge"])).toEqual({
      slug: "foo",
      autoMerge: true,
    });
  });

  it("parses --no-auto-merge as autoMerge: false", () => {
    expect(parseArgs(["foo", "--no-auto-merge"])).toEqual({
      slug: "foo",
      autoMerge: false,
    });
  });

  it("accepts --no-auto-merge alongside other flags", () => {
    expect(parseArgs(["foo", "--phase", "gating", "--no-auto-merge"])).toEqual({
      slug: "foo",
      phase: "gating",
      autoMerge: false,
    });
  });

  it.each([...PIPELINE_PHASES])("accepts canonical phase %s", (phase) => {
    expect(parseArgs(["foo", "--phase", phase])).toEqual({
      slug: "foo",
      phase,
    });
  });

  it("rejects an unknown --phase value with a near-match suggestion", () => {
    expect(parseArgs(["foo", "--phase", "implmenting"])).toEqual({
      error:
        "--phase 'implmenting' is not a valid pipeline phase; did you mean 'implementing'?",
    });
  });

  it("rejects an unknown --phase value with no near-match by listing the canonical set", () => {
    const result = parseArgs(["foo", "--phase", "totally-unknown-string-xyz"]);
    if (!("error" in result)) throw new Error("expected error");
    expect(result.error).toContain("not a valid pipeline phase");
    expect(result.error).toContain("valid phases:");
    expect(result.error).toContain("implementing");
  });

  it("parses --increment-loop ciFix into Args", () => {
    const result = parseArgs(["csv-export", "--increment-loop", "ciFix"]);
    expect(result).toEqual({ slug: "csv-export", incrementLoop: "ciFix" });
  });

  it("rejects an unknown --increment-loop key", () => {
    const result = parseArgs(["csv-export", "--increment-loop", "typoFix"]);
    expect(result).toEqual({
      error: "--increment-loop must be 'ciFix' or 'reviewFix', got 'typoFix'",
    });
  });

  it("--increment-loop alone satisfies the at-least-one-of guard", () => {
    const result = parseArgs(["--increment-loop", "reviewFix"]);
    expect("error" in result).toBe(false);
  });

  it("parses --force as force: true alongside --phase", () => {
    expect(parseArgs(["foo", "--phase", "triaging", "--force"])).toEqual({
      slug: "foo",
      phase: "triaging",
      force: true,
    });
  });
});

describe("phaseError + closestPhase", () => {
  it("phaseError suggests a single Levenshtein-1 match", () => {
    expect(phaseError("implmenting")).toContain("'implementing'");
  });

  it("phaseError lists the canonical set for far-off typos", () => {
    const msg = phaseError("xxx-not-a-phase-at-all");
    expect(msg).toContain("valid phases:");
    for (const p of PIPELINE_PHASES) expect(msg).toContain(p);
  });

  it("closestPhase returns null when nothing is within distance 2", () => {
    expect(closestPhase("xxxxxxxxxxxxxxxx")).toBeNull();
  });

  it("closestPhase finds the nearest neighbour for a 1-char swap", () => {
    expect(closestPhase("triating")).toBe("triaging");
  });
});

describe("applyUpdate", () => {
  it("merges only provided fields", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "starting",
      repo: "/tmp/repo",
      worktree: "/tmp/w",
      updatedAt: "2026-04-30T12:00:00Z",
    };
    const updated = applyUpdate(existing, {
      slug: "csv-export",
      phase: "implementing",
    });
    expect(updated.phase).toBe("implementing");
    expect(updated.worktree).toBe("/tmp/w"); // preserved
    expect(updated.repo).toBe("/tmp/repo"); // preserved
    expect(updated.updatedAt).not.toBe("2026-04-30T12:00:00Z"); // refreshed
  });

  it("sets pr when missing previously", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "implementing",
      repo: "/tmp/repo",
      updatedAt: "2026-04-30T12:00:00Z",
    };
    const updated = applyUpdate(existing, { slug: "csv-export", pr: 142 });
    expect(updated.pr).toBe(142);
  });

  it("clears a stale reap record when the phase write moves to a non-terminal phase", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "merged",
      repo: "/tmp/repo",
      updatedAt: "2026-04-30T12:00:00Z",
      reap: {
        at: "2026-04-30T12:01:00Z",
        status: "ok",
        summary: "no live processes",
        ran: true,
      },
    };
    const updated = applyUpdate(existing, {
      slug: "csv-export",
      phase: "implementing",
    });
    expect(updated.phase).toBe("implementing");
    expect(updated.reap).toBeUndefined();
  });

  it("preserves a reap record when the phase write stays terminal", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "gated",
      repo: "/tmp/repo",
      updatedAt: "2026-04-30T12:00:00Z",
      reap: {
        at: "2026-04-30T12:01:00Z",
        status: "unclean",
        summary: "1 still-alive process",
        ran: true,
        problems: ["registry: still-alive=1"],
      },
    };
    const updated = applyUpdate(existing, {
      slug: "csv-export",
      phase: "merged",
    });
    expect(updated.phase).toBe("merged");
    expect(updated.reap).toEqual(existing.reap);
  });

  it("preserves a reap record on a --pr-only write while already terminal", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "merged",
      repo: "/tmp/repo",
      updatedAt: "2026-04-30T12:00:00Z",
      reap: {
        at: "2026-04-30T12:01:00Z",
        status: "ok",
        summary: "no live processes",
        ran: true,
      },
    };
    const updated = applyUpdate(existing, { slug: "csv-export", pr: 142 });
    expect(updated.reap).toEqual(existing.reap);
  });
});

describe("applyUpdate + --increment-loop", () => {
  it("bumps an absent loops field to 1", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "implementing",
      repo: "/tmp/repo",
      updatedAt: "2026-04-30T12:00:00Z",
    };
    const updated = applyUpdate(existing, {
      slug: "csv-export",
      incrementLoop: "ciFix",
    });
    expect(updated.loops).toEqual({ ciFix: 1, reviewFix: 0 });
  });

  it("bumps an existing counter from 1 to 2, leaving the other counter untouched", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "implementing",
      repo: "/tmp/repo",
      loops: { ciFix: 1, reviewFix: 1 },
      updatedAt: "2026-04-30T12:00:00Z",
    };
    const updated = applyUpdate(existing, {
      slug: "csv-export",
      incrementLoop: "ciFix",
    });
    expect(updated.loops).toEqual({ ciFix: 2, reviewFix: 1 });
  });

  it("preserves every other field on an --increment-loop-only update", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "implementing",
      repo: "/tmp/repo",
      worktree: "/tmp/wt",
      pr: 142,
      loops: { ciFix: 0, reviewFix: 0 },
      updatedAt: "2026-04-30T12:00:00Z",
    };
    const updated = applyUpdate(existing, {
      slug: "csv-export",
      incrementLoop: "reviewFix",
    });
    expect(updated.worktree).toBe("/tmp/wt");
    expect(updated.pr).toBe(142);
    expect(updated.phase).toBe("implementing");
    expect(updated.loops).toEqual({ ciFix: 0, reviewFix: 1 });
  });
});

describe("runUpdate", () => {
  it("returns 1 with a clear error when no state file exists", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["missing", "--phase", "implementing"], dir);
    expect(code).toBe(1);
    expect(errSpy.mock.calls.flat().join("\n")).toContain(
      "no state file for slug 'missing'",
    );
    errSpy.mockRestore();
  });

  it("returns 2 with a clear error on bad args", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["foo"], dir); // missing update flag
    expect(code).toBe(2);
    expect(errSpy.mock.calls.flat().join("\n")).toContain(
      "at least one of --phase",
    );
    errSpy.mockRestore();
  });

  it("rejects an unknown --increment-loop key at the CLI boundary", () => {
    seed("csv-export");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--increment-loop", "notAKey"], dir);
    expect(code).toBe(2);
    expect(errSpy.mock.calls.flat().join("\n")).toContain(
      "--increment-loop must be 'ciFix' or 'reviewFix'",
    );
    errSpy.mockRestore();
  });

  it("--increment-loop standalone (no --phase) writes the bumped counter", () => {
    seed("csv-export");
    const code = runUpdate(["csv-export", "--increment-loop", "ciFix"], dir);
    expect(code).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.loops).toEqual({ ciFix: 1, reviewFix: 0 });
    expect(got?.phase).toBe("starting"); // untouched — no --phase passed
  });

  it("merges fields and refreshes updatedAt", () => {
    seed("csv-export", { worktree: "/tmp/wt" });
    const code = runUpdate(
      ["csv-export", "--phase", "implementing", "--pr", "142"],
      dir,
    );
    expect(code).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.phase).toBe("implementing");
    expect(got?.pr).toBe(142);
    expect(got?.worktree).toBe("/tmp/wt");
    expect(got?.updatedAt).not.toBe("2026-04-30T12:00:00Z");
  });

  it("idempotent: applying the same update twice is safe", () => {
    seed("csv-export");
    expect(runUpdate(["csv-export", "--phase", "implementing"], dir)).toBe(0);
    expect(runUpdate(["csv-export", "--phase", "implementing"], dir)).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.phase).toBe("implementing");
  });

  describe("phase.transition telemetry", () => {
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

    it("records one phase.transition event with the correct from/to on a --phase write", () => {
      seed("csv-export", { phase: "triaged" });
      expect(runUpdate(["csv-export", "--phase", "implementing"], dir)).toBe(0);
      const lines = fs
        .readFileSync(telemetryPath, "utf8")
        .split("\n")
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l));
      const transitions = lines.filter((l) => l.event === "phase.transition");
      expect(transitions).toHaveLength(1);
      expect(transitions[0].attrs.from).toBe("triaged");
      expect(transitions[0].attrs.to).toBe("implementing");
      expect(transitions[0].attrs.since_prev_ms).toBeNull();
      expect(transitions[0].attrs.forced).toBe(false);
    });

    it("does not record a phase.transition event on a --pr-only write", () => {
      seed("csv-export");
      expect(runUpdate(["csv-export", "--pr", "142"], dir)).toBe(0);
      expect(fs.existsSync(telemetryPath)).toBe(false);
    });

    it("a telemetry failure never changes the exit code", () => {
      // recordEvent is best-effort and never throws by contract; this
      // asserts the write path stays fully functional even though the
      // telemetry log directory is unwritable (occupied by a plain file).
      fs.mkdirSync(path.join(telemetryHome, ".flow"), { recursive: true });
      fs.writeFileSync(path.join(telemetryHome, ".flow", "telemetry"), "");
      seed("csv-export");
      expect(runUpdate(["csv-export", "--phase", "implementing"], dir)).toBe(0);
      const got = readState("csv-export", dir);
      expect(got?.phase).toBe("implementing");
      fs.rmSync(path.join(telemetryHome, ".flow", "telemetry"), {
        force: true,
      });
    });
  });

  it("clears a stale reap record when resumed past a terminal phase", () => {
    seed("csv-export", {
      phase: "merged",
      reap: {
        at: "2026-04-30T12:01:00Z",
        status: "ok",
        summary: "no live processes",
        ran: true,
      },
    });
    // A terminal->non-terminal write needs --force — the terminal-regression
    // guard above refuses it otherwise (exit 4). --force is exactly the
    // resume path this reap-clear exists for.
    expect(
      runUpdate(["csv-export", "--phase", "implementing", "--force"], dir),
    ).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.phase).toBe("implementing");
    expect(got?.reap).toBeUndefined();
  });

  it("persists autoMerge: false when --no-auto-merge is set, then flips back with --auto-merge", () => {
    seed("csv-export");
    expect(runUpdate(["csv-export", "--no-auto-merge"], dir)).toBe(0);
    expect(readState("csv-export", dir)?.autoMerge).toBe(false);
    expect(runUpdate(["csv-export", "--auto-merge"], dir)).toBe(0);
    expect(readState("csv-export", dir)?.autoMerge).toBe(true);
  });

  it("persists sessionId via --session-id without clobbering pr/worktree/autoMerge", () => {
    seed("csv-export", { pr: 142, worktree: "/tmp/wt", autoMerge: false });
    expect(
      runUpdate(["csv-export", "--session-id", "b034430c-03bd-4fa0"], dir),
    ).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.sessionId).toBe("b034430c-03bd-4fa0");
    expect(got?.pr).toBe(142);
    expect(got?.worktree).toBe("/tmp/wt");
    expect(got?.autoMerge).toBe(false);
  });

  it("records prUrl when --pr-url is supplied", () => {
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "implementing",
      repo: "/tmp/repo",
      updatedAt: "2026-04-30T12:00:00Z",
    };
    const updated = applyUpdate(existing, {
      slug: "csv-export",
      prUrl: "https://github.com/org/repo/pull/7",
    });
    expect(updated.prUrl).toBe("https://github.com/org/repo/pull/7");
  });

  it("preserves prUrl across phase-only updates", () => {
    // A dropped `?? existing.prUrl` here silently un-links every `flow ls`
    // row: the PR cell falls back to the bare number with no error path, so
    // nothing else in the suite would catch the regression.
    const existing: PipelineState = {
      slug: "csv-export",
      phase: "implementing",
      repo: "/tmp/repo",
      updatedAt: "2026-04-30T12:00:00Z",
      prUrl: "https://github.com/org/repo/pull/7",
    };
    const updated = applyUpdate(existing, {
      slug: "csv-export",
      phase: "verifying",
    });
    expect(updated.phase).toBe("verifying");
    expect(updated.prUrl).toBe("https://github.com/org/repo/pull/7");
  });

  it("preserves sessionId across phase-only updates", () => {
    seed("csv-export", { sessionId: "session-xyz" });
    expect(runUpdate(["csv-export", "--phase", "gating"], dir)).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.sessionId).toBe("session-xyz");
    expect(got?.phase).toBe("gating");
  });

  it("persists answer via --answer alongside --phase without clobbering pr/worktree/sessionId/phaseLog", () => {
    seed("csv-export", {
      pr: 142,
      worktree: "/tmp/wt",
      sessionId: "session-xyz",
      phaseLog: [{ phase: "planning", at: "2026-01-01" }],
    });
    expect(
      runUpdate(
        ["csv-export", "--phase", "triaged-no-change", "--answer", "X works."],
        dir,
      ),
    ).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.answer).toBe("X works.");
    expect(got?.phase).toBe("triaged-no-change");
    expect(got?.pr).toBe(142);
    expect(got?.worktree).toBe("/tmp/wt");
    expect(got?.sessionId).toBe("session-xyz");
    // phaseLog gains the new entry; the seeded one is preserved.
    expect(got?.phaseLog?.map((e) => e.phase)).toEqual([
      "planning",
      "triaged-no-change",
    ]);
  });

  it("preserves answer across a later update that omits --answer", () => {
    seed("csv-export", { answer: "X works." });
    expect(runUpdate(["csv-export", "--phase", "gating"], dir)).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.answer).toBe("X works.");
    expect(got?.phase).toBe("gating");
  });

  it("preserves interview across a later update that omits --interview-stdin", () => {
    seed("csv-export", { interview: "Q1: scope\nA: whole repo" });
    expect(runUpdate(["csv-export", "--phase", "planning"], dir)).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.interview).toBe("Q1: scope\nA: whole repo");
    expect(got?.phase).toBe("planning");
  });

  it("preserves autoMerge across phase-only updates", () => {
    seed("csv-export", { autoMerge: false });
    expect(runUpdate(["csv-export", "--phase", "gating"], dir)).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.autoMerge).toBe(false);
    expect(got?.phase).toBe("gating");
  });

  it("appends exactly one phaseLog entry on a --phase write and refreshes phase + updatedAt", () => {
    seed("csv-export");
    const code = runUpdate(["csv-export", "--phase", "reviewing"], dir);
    expect(code).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.phase).toBe("reviewing");
    expect(got?.updatedAt).not.toBe("2026-04-30T12:00:00Z");
    expect(got?.phaseLog).toHaveLength(1);
    expect(got?.phaseLog?.[0].phase).toBe("reviewing");
    expect(typeof got?.phaseLog?.[0].at).toBe("string");
    // No --phase-outcome ⇒ the outcome key is omitted entirely.
    expect(got?.phaseLog?.[0]).not.toHaveProperty("outcome");
  });

  it("records --phase-outcome on the appended phaseLog entry", () => {
    seed("csv-export");
    const code = runUpdate(
      ["csv-export", "--phase", "reviewing", "--phase-outcome", "clean"],
      dir,
    );
    expect(code).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.phaseLog).toHaveLength(1);
    expect(got?.phaseLog?.[0].outcome).toBe("clean");
  });

  it("does NOT append to phaseLog on a --pr-only update (no --phase)", () => {
    seed("csv-export", { phaseLog: [{ phase: "planning", at: "2026-01-01" }] });
    const code = runUpdate(["csv-export", "--pr", "42"], dir);
    expect(code).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.pr).toBe(42);
    expect(got?.phaseLog).toHaveLength(1); // unchanged
    expect(got?.phaseLog?.[0].phase).toBe("planning");
  });

  it("appends a second phaseLog entry preserving the first (order preserved)", () => {
    seed("csv-export");
    expect(runUpdate(["csv-export", "--phase", "planning"], dir)).toBe(0);
    expect(runUpdate(["csv-export", "--phase", "reviewing"], dir)).toBe(0);
    const got = readState("csv-export", dir);
    expect(got?.phaseLog).toHaveLength(2);
    expect(got?.phaseLog?.map((e) => e.phase)).toEqual([
      "planning",
      "reviewing",
    ]);
  });

  it("returns 3 and does not update state when the worktree's branch does not match the marker", () => {
    const fx = makeWorktreeFixture("expected-branch", "actual-branch");
    seed("csv-export", { worktree: fx.worktreeDir });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir);
    errSpy.mockRestore();
    expect(code).toBe(3);
    // State must not have advanced past 'starting'.
    const got = readState("csv-export", dir);
    expect(got?.phase).toBe("starting");
    fx.cleanup();
  });

  it("returns 0 when the marker matches the worktree's current branch", () => {
    const fx = makeWorktreeFixture("matching-branch", "matching-branch");
    seed("csv-export", { worktree: fx.worktreeDir });
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir);
    expect(code).toBe(0);
    fx.cleanup();
  });

  it("returns 2 and does not write state.json when --phase is a typo", () => {
    seed("csv-export");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--phase", "implmenting"], dir);
    errSpy.mockRestore();
    expect(code).toBe(2);
    const got = readState("csv-export", dir);
    expect(got?.phase).toBe("starting"); // unchanged from seed
  });

  it("auto-resolves the slug from $FLOW_SLUG when omitted", () => {
    seed("csv-export");
    const code = runUpdate(["--phase", "implementing"], dir, {
      resolveSlug: () => "csv-export",
    });
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("implementing");
  });

  it("an empty --slug '' still falls back to the ambient resolveSlug and writes state (end-to-end proof of the shell-expansion fix)", () => {
    // The motivating bug: `--slug "$SLUG"` in a fresh per-Bash-call shell
    // expands to `--slug ""` when $SLUG is unset. parseArgs-level tests only
    // prove `slug` parses to `undefined`; this drives the full runUpdate path
    // with an ambient FLOW_SLUG present (injected via the same resolveSlug
    // dep seam the file already uses) and asserts the fallback actually
    // resolves and the state file is written to that slug, not left
    // unwritten or misrouted.
    seed("csv-export");
    const code = runUpdate(["--slug", "", "--phase", "implementing"], dir, {
      resolveSlug: () => "csv-export",
    });
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("implementing");
  });

  it("locates and writes the correct state file from an explicit --slug", () => {
    seed("csv-export");
    seed("other-pipeline");
    // --slug must drive the lookup without consulting the pane resolver,
    // and must not touch the sibling pipeline's state.
    const code = runUpdate(
      ["--slug", "csv-export", "--phase", "implementing"],
      dir,
      {
        resolveSlug: () => {
          throw new Error(
            "resolveSlug must not be called when --slug is given",
          );
        },
      },
    );
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("implementing");
    expect(readState("other-pipeline", dir)?.phase).toBe("starting");
  });

  it("prefers an explicit slug over the pane-resolved one (back-compat)", () => {
    seed("csv-export");
    seed("other-pipeline");
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir, {
      // Pane resolver claims a different pipeline — explicit slug must win.
      resolveSlug: () => "other-pipeline",
    });
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("implementing");
    expect(readState("other-pipeline", dir)?.phase).toBe("starting");
  });

  it("returns 2 with a clear error when no slug given and none resolves from FLOW_SLUG either", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["--phase", "implementing"], dir, {
      resolveSlug: () => null,
    });
    expect(code).toBe(2);
    expect(errSpy.mock.calls.flat().join("\n")).toContain("FLOW_SLUG");
    errSpy.mockRestore();
  });

  it("publishes badges on a successful --phase update", () => {
    seed("csv-export");
    const published: PipelineState[] = [];
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir, {
      publishBadges: (s) => published.push(s),
    });
    expect(code).toBe(0);
    expect(published).toHaveLength(1);
    expect(published[0]?.phase).toBe("implementing");
  });

  it("publishes badges on a --pr-only update (no --phase given)", () => {
    seed("csv-export");
    const published: PipelineState[] = [];
    const code = runUpdate(["csv-export", "--pr", "142"], dir, {
      publishBadges: (s) => published.push(s),
    });
    expect(code).toBe(0);
    expect(published).toHaveLength(1);
    expect(published[0]?.pr).toBe(142);
  });

  it("does NOT publish badges on a branch-mismatch (exit 3, no state write)", () => {
    const fx = makeWorktreeFixture("expected-branch", "actual-branch");
    seed("csv-export", { worktree: fx.worktreeDir });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const published: PipelineState[] = [];
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir, {
      publishBadges: (s) => published.push(s),
    });
    errSpy.mockRestore();
    expect(code).toBe(3);
    expect(published).toEqual([]);
    fx.cleanup();
  });

  it("publishes badges through the real tmux helper when no stub is injected", () => {
    seed("csv-export");
    tmuxMock.publishStateBadges.mockClear();
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir);
    expect(code).toBe(0);
    expect(tmuxMock.publishStateBadges).toHaveBeenCalledTimes(1);
    expect(tmuxMock.publishStateBadges.mock.calls[0]![0]).toMatchObject({
      phase: "implementing",
    });
  });

  it("still exits 0 when the badge publisher throws", () => {
    seed("csv-export");
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir, {
      publishBadges: () => {
        throw new Error("tmux boom");
      },
    });
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("implementing");
  });

  it("syncs keep-awake on --phase only, with the written state", () => {
    seed("csv-export");
    const synced: PipelineState[] = [];
    runUpdate(["csv-export", "--phase", "implementing"], dir, {
      syncKeepAwake: (s) => synced.push(s),
    });
    runUpdate(["csv-export", "--pr", "142"], dir, {
      syncKeepAwake: (s) => synced.push(s),
    });
    expect(synced.map((s) => s.phase)).toEqual(["implementing"]);
  });

  it("announces the entered phase on --phase only, with the prior and written state", () => {
    seed("csv-export");
    const seen: Array<[string, string]> = [];
    const announce = (prev: PipelineState, next: PipelineState) =>
      void seen.push([prev.phase, next.phase]);
    runUpdate(["csv-export", "--phase", "implementing"], dir, { announce });
    runUpdate(["csv-export", "--pr", "142"], dir, { announce });
    expect(seen).toHaveLength(1);
    expect(seen[0]![1]).toBe("implementing");
    expect(seen[0]![0]).not.toBe("implementing");
  });

  it("still exits 0 when the announcer throws", () => {
    seed("csv-export");
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir, {
      announce: () => {
        throw new Error("notify boom");
      },
    });
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("implementing");
  });

  it("still exits 0 when the keep-awake sync throws", () => {
    seed("csv-export");
    const code = runUpdate(["csv-export", "--phase", "implementing"], dir, {
      syncKeepAwake: () => {
        throw new Error("caffeinate boom");
      },
    });
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("implementing");
  });
});

// --- --answer-stdin end-to-end (real binary, stdin transport) --------------

// The stdin path can only be exercised through the real process: applyUpdate
// reads the resolved Args, but the fd-0 read happens in runUpdate's main path.
// Spawn `bun bin/flow-state-update.ts` with a tmp HOME so the binary's
// flowStateDir() (derived from $HOME) points at a throwaway state dir, seed a
// state file there, pipe the answer on stdin, and read the field back.
describe("--answer-stdin (spawned binary)", () => {
  let home!: string;
  let stateDir!: string;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, "..");

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "flow-stdin-home-"));
    stateDir = path.join(home, ".flow", "state");
    fs.mkdirSync(stateDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  function seedState(slug: string): void {
    fs.writeFileSync(
      path.join(stateDir, `${slug}.json`),
      JSON.stringify({
        slug,
        phase: "triaging",
        repo: "/tmp/repo",
        updatedAt: "2026-04-30T12:00:00Z",
      }),
    );
  }

  function run(slug: string, args: string[], stdin: string) {
    return spawnSync("bun", ["bin/flow-state-update.ts", slug, ...args], {
      cwd: repoRoot,
      encoding: "utf8",
      input: stdin,
      env: { ...process.env, HOME: home },
    });
  }

  function readAnswer(slug: string): unknown {
    return JSON.parse(
      fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
    ).answer;
  }

  it("persists a plain answer piped on stdin verbatim", () => {
    seedState("plain");
    const r = run(
      "plain",
      ["--phase", "triaged-no-change", "--answer-stdin"],
      "X works by Y.\n",
    );
    expect(r.status).toBe(0);
    // The single trailing newline a heredoc appends is stripped.
    expect(readAnswer("plain")).toBe("X works by Y.");
  });

  it("round-trips shell metacharacters and a leading --- byte-for-byte", () => {
    seedState("meta");
    // Exactly the content the double-quoted-arg form mangled: backticks,
    // $VAR, $(...), and a leading `---` (markdown hr / parseArgs leading-`--`).
    const answer =
      "---\n" +
      "Run `echo $HOME` to print it.\n" +
      "Cost is $(date) at the `$PATH` boundary.\n" +
      "Trailing prose line.";
    const r = run(
      "meta",
      ["--phase", "triaged-no-change", "--answer-stdin"],
      answer + "\n",
    );
    expect(r.status).toBe(0);
    // Verbatim: no expansion, no substitution, leading `---` preserved.
    expect(readAnswer("meta")).toBe(answer);
  });

  it("rejects combining --answer and --answer-stdin with exit 2", () => {
    seedState("excl");
    const r = run(
      "excl",
      ["--answer", "inline", "--answer-stdin"],
      "from stdin\n",
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("cannot combine --answer and --answer-stdin");
  });
});

// --- --interview-stdin end-to-end (real binary, stdin transport) -----------

describe("--interview-stdin (spawned binary)", () => {
  let home!: string;
  let stateDir!: string;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, "..");

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "flow-stdin-home-"));
    stateDir = path.join(home, ".flow", "state");
    fs.mkdirSync(stateDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  function seedState(slug: string): void {
    fs.writeFileSync(
      path.join(stateDir, `${slug}.json`),
      JSON.stringify({
        slug,
        phase: "triaging",
        repo: "/tmp/repo",
        updatedAt: "2026-04-30T12:00:00Z",
      }),
    );
  }

  function run(slug: string, args: string[], stdin: string) {
    return spawnSync("bun", ["bin/flow-state-update.ts", slug, ...args], {
      cwd: repoRoot,
      encoding: "utf8",
      input: stdin,
      env: { ...process.env, HOME: home },
    });
  }

  function readInterview(slug: string): unknown {
    return JSON.parse(
      fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
    ).interview;
  }

  it("persists a plain interview digest piped on stdin verbatim", () => {
    seedState("plain");
    const r = run(
      "plain",
      ["--phase", "triage-pending-interview", "--interview-stdin"],
      `${OPEN_ROUND}\n`,
    );
    expect(r.status).toBe(0);
    // The single trailing newline a heredoc appends is stripped.
    expect(readInterview("plain")).toBe(OPEN_ROUND);
  });

  it("round-trips shell metacharacters and a leading --- byte-for-byte", () => {
    seedState("meta");
    const digest =
      "---\n" +
      "Q1. Run `echo $HOME` to print it? still-open\n" +
      "  Cost is $(date) at the `$PATH` boundary.\n" +
      "  Recommended: none — genuinely open\n" +
      "Trailing prose line.";
    const r = run(
      "meta",
      ["--phase", "triage-pending-interview", "--interview-stdin"],
      digest + "\n",
    );
    expect(r.status).toBe(0);
    expect(readInterview("meta")).toBe(digest);
  });

  it("rejects combining --answer-stdin and --interview-stdin with exit 2", () => {
    seedState("excl");
    const r = run(
      "excl",
      ["--answer-stdin", "--interview-stdin"],
      "from stdin\n",
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(
      "cannot combine --answer-stdin and --interview-stdin",
    );
  });

  it("REPLACES the prior digest rather than merging on a second round write", () => {
    seedState("rounds");
    const r1 = run(
      "rounds",
      ["--phase", "triage-pending-interview", "--interview-stdin"],
      `${OPEN_ROUND}\n`,
    );
    expect(r1.status).toBe(0);
    expect(readInterview("rounds")).toBe(OPEN_ROUND);

    const r2 = run(
      "rounds",
      ["--phase", "triage-pending-interview", "--interview-stdin"],
      `${OPEN_ROUND}\nQ2. Budget? still-open\n  Say a number.\n  Recommended: none — genuinely open\n`,
    );
    expect(r2.status).toBe(0);
    // Round 2's digest fully replaces round 1's — no trace of a merge.
    expect(readInterview("rounds")).toBe(
      `${OPEN_ROUND}\nQ2. Budget? still-open\n  Say a number.\n  Recommended: none — genuinely open`,
    );
  });
});

describe("round shape (spawned binary)", () => {
  let home!: string;
  let stateDir!: string;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, "..");

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "flow-round-shape-"));
    stateDir = path.join(home, ".flow", "state");
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(
      path.join(stateDir, "shape.json"),
      JSON.stringify({
        slug: "shape",
        phase: "triaging",
        repo: "/tmp/repo",
        updatedAt: "2026-04-30T12:00:00Z",
      }),
    );
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  function save(phase: string, digest: string) {
    return spawnSync(
      "bun",
      [
        "bin/flow-state-update.ts",
        "shape",
        "--phase",
        phase,
        "--interview-stdin",
      ],
      {
        cwd: repoRoot,
        encoding: "utf8",
        input: `${digest}\n`,
        env: { ...process.env, HOME: home },
      },
    );
  }

  function saved(): { phase: string; interview?: string } {
    return JSON.parse(
      fs.readFileSync(path.join(stateDir, "shape.json"), "utf8"),
    );
  }

  it("should reject a title-only open question and leave the state file unchanged", () => {
    const r = save(
      "triage-pending-interview",
      "Q1. What now? still-open\n  Recommended: a — x",
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("round-shape: Q1 has only its title");
    expect(saved()).toMatchObject({ phase: "triaging" });
    expect(saved().interview).toBeUndefined();
  });

  it("should reject an open question with no Recommended line", () => {
    const r = save(
      "triage-pending-interview",
      "Q1. What now? still-open\n  a) one\n  b) two",
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("round-shape: Q1 has no Recommended: line");
    expect(saved().interview).toBeUndefined();
  });

  it.each([
    ["a full round", OPEN_ROUND],
    [
      "a prose-only question",
      "Q1. Name it? still-open\n  A short name.\n  Recommended: export-run [confidence: low] [anchor: taste: short names]",
    ],
    [
      "a genuinely open question",
      "Q1. Anything? still-open\n  Tell me.\n  Recommended: none — genuinely open",
    ],
    [
      "the goal question asked alone",
      "Q1. OWNER PICKS — which goal? still-open\n  a) one\n  b) two\n  Recommended: a — closest [confidence: medium] [anchor: trade-off: lower risk]",
    ],
    [
      "the one-pause solutions menu",
      "Goal as I read it: ship it\nQ1. OWNER PICKS — which solution? still-open\n  a) small — adds: 1; removes: 0; build: small\n  b) b's bigger — adds: 2; removes: 1; build: large\n  Recommended: a — least [confidence: medium] [anchor: trade-off: lower risk]",
    ],
  ])("should write %s", (_name, digest) => {
    const r = save("triage-pending-interview", digest);
    expect(r.status).toBe(0);
    expect(saved().interview).toBe(digest);
  });

  it("should write any digest under --phase triaging", () => {
    const r = save("triaging", "Q1: scope\nA: whole repo");
    expect(r.status).toBe(0);
    expect(saved().interview).toBe("Q1: scope\nA: whole repo");
  });

  it("should refuse a pick with no basis and leave the state file unchanged", () => {
    const stateFile = path.join(stateDir, "shape.json");
    const before = fs.readFileSync(stateFile, "utf8");
    const r = save(
      "triage-pending-interview",
      "Q1. Scope? still-open\n  a) one\n  b) two\n  Recommended: a — simplest",
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(
      "round-shape: Q1's Recommended: line names no basis",
    );
    expect(r.stdout).toBe("");
    expect(fs.readFileSync(stateFile, "utf8")).toBe(before);
  });

  it.each(["triage-pending-interview", "plan-pending-interview"])(
    "should print each open question's pick line at %s",
    (phase) => {
      const r = save(
        phase,
        `${OPEN_ROUND}\nQ2. Budget? still-open\n  Say a number.\n  Recommended: none — genuinely open\nQ3. Old? — ANSWERED: 1a\n  Recommended: a — x`,
      );
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(
        "Q1\nRecommended: a — simplest (low, taste: short names)\nQ2\nRecommended: none — genuinely open\n",
      );
    },
  );

  it.each([
    ["no basis", "  Recommended: a — x"],
    ["no Recommended: line", "  Pick one."],
  ])(
    "should save a method question with %s and only note it",
    (_name, last) => {
      const digest = `Q1. Method? still-open\n  a) one\n  b) two\n${last}`;
      const r = save("plan-pending-interview", digest);
      expect(r.status).toBe(0);
      expect(saved()).toMatchObject({
        phase: "plan-pending-interview",
        interview: digest,
      });
      expect(r.stdout).toBe("");
      expect(r.stderr.match(/pick-lines:/g)).toHaveLength(1);
    },
  );

  it.each(["triaging", "planning"])("should print nothing at %s", (phase) => {
    const r = save(phase, OPEN_ROUND);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("should print nothing when the save carries no round", () => {
    save("triage-pending-interview", OPEN_ROUND);
    const r = spawnSync(
      "bun",
      [
        "bin/flow-state-update.ts",
        "shape",
        "--phase",
        "plan-pending-interview",
      ],
      { cwd: repoRoot, encoding: "utf8", env: { ...process.env, HOME: home } },
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
  });
});

// --- checkWorktreeBranch + worktree fixture --------------------------------

type WorktreeFixture = { worktreeDir: string; cleanup: () => void };

/**
 * Builds a tmpdir with a real (single-worktree) git repo on `actualBranch`,
 * and a `.flow-branch` marker claiming the branch is `expectedBranch`. When
 * the two differ, the guard should report mismatch.
 */
function makeWorktreeFixture(
  expectedBranch: string,
  actualBranch: string,
): WorktreeFixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flow-guard-"));
  const worktreeDir = path.join(root, "wt");
  fs.mkdirSync(worktreeDir);
  spawnSync("git", ["init", "-b", actualBranch], { cwd: worktreeDir });
  spawnSync("git", ["config", "user.email", "test@example.com"], {
    cwd: worktreeDir,
  });
  spawnSync("git", ["config", "user.name", "Test"], { cwd: worktreeDir });
  spawnSync("git", ["commit", "--allow-empty", "-m", "initial"], {
    cwd: worktreeDir,
  });
  fs.writeFileSync(
    path.join(worktreeDir, ".flow-branch"),
    expectedBranch + "\n",
  );
  return {
    worktreeDir,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

describe("terminal-regression guard", () => {
  it("returns 4 and refuses to regress a terminal phase to a non-terminal phase (e.g. merged→triaging)", () => {
    seed("csv-export", { phase: "merged" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--phase", "triaging"], dir);
    expect(code).toBe(4);
    expect(errSpy.mock.calls.flat().join("\n")).toContain(
      "refusing to regress terminal phase 'merged'",
    );
    expect(errSpy.mock.calls.flat().join("\n")).toContain("triaging");
    errSpy.mockRestore();
    // State must not have changed.
    expect(readState("csv-export", dir)?.phase).toBe("merged");
  });

  it("allows terminal→terminal transitions (e.g. merged→needs-human)", () => {
    seed("csv-export", { phase: "merged" });
    const code = runUpdate(["csv-export", "--phase", "needs-human"], dir);
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("needs-human");
  });

  it("allows non-terminal→non-terminal transitions normally", () => {
    seed("csv-export", { phase: "triaging" });
    const code = runUpdate(["csv-export", "--phase", "planning"], dir);
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("planning");
  });

  it("--force bypasses the regression guard and returns 0", () => {
    seed("csv-export", { phase: "merged" });
    const code = runUpdate(
      ["csv-export", "--phase", "triaging", "--force"],
      dir,
    );
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("triaging");
  });

  it("does NOT fire the regression guard for non-phase updates (e.g. --pr only)", () => {
    seed("csv-export", { phase: "merged" });
    const code = runUpdate(["csv-export", "--pr", "42"], dir);
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.pr).toBe(42);
    expect(readState("csv-export", dir)?.phase).toBe("merged");
  });

  it("allows the allowlisted gated→verifying exit and writes the new phase", () => {
    seed("csv-export", { phase: "gated" });
    const code = runUpdate(["csv-export", "--phase", "verifying"], dir);
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("verifying");
  });

  it("allows the allowlisted gated→gating exit", () => {
    seed("csv-export", { phase: "gated" });
    const code = runUpdate(["csv-export", "--phase", "gating"], dir);
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("gating");
  });

  it("allows the allowlisted gated→merging exit", () => {
    seed("csv-export", { phase: "gated" });
    const code = runUpdate(["csv-export", "--phase", "merging"], dir);
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phase).toBe("merging");
  });

  it("an allowlisted exit still appends exactly one phaseLog entry", () => {
    seed("csv-export", { phase: "gated", phaseLog: [] });
    const code = runUpdate(["csv-export", "--phase", "verifying"], dir);
    expect(code).toBe(0);
    expect(readState("csv-export", dir)?.phaseLog).toHaveLength(1);
  });

  it("still returns 4 for gated→triaging (not in the allowlist) and leaves state unchanged", () => {
    seed("csv-export", { phase: "gated" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--phase", "triaging"], dir);
    errSpy.mockRestore();
    expect(code).toBe(4);
    expect(readState("csv-export", dir)?.phase).toBe("gated");
  });

  it("returns 4 for merged→verifying — the allowlist is keyed on the from-phase, not the target", () => {
    seed("csv-export", { phase: "merged" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--phase", "verifying"], dir);
    errSpy.mockRestore();
    expect(code).toBe(4);
    expect(readState("csv-export", dir)?.phase).toBe("merged");
  });

  it.each(["cancelled", "epic-approved"])(
    "returns 4 for %s→verifying — no allowlist entry outside gated/needs-human",
    (fromPhase) => {
      seed("csv-export", { phase: fromPhase });
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const code = runUpdate(["csv-export", "--phase", "verifying"], dir);
      errSpy.mockRestore();
      expect(code).toBe(4);
      expect(readState("csv-export", dir)?.phase).toBe(fromPhase);
    },
  );

  it.each([
    "planning",
    "plan-pending-review",
    "implementing",
    "installing-skills",
    "verifying",
    "ci-wait",
    "reviewing",
    "gating",
    "epic-designing",
    "epic-validating",
    "epic-pr-open",
    "epic-design-pending-review",
  ])(
    "allows the allowlisted needs-human→%s continue exit and writes the phase",
    (toPhase) => {
      seed("csv-export", { phase: "needs-human" });
      const code = runUpdate(["csv-export", "--phase", toPhase], dir);
      expect(code).toBe(0);
      expect(readState("csv-export", dir)?.phase).toBe(toPhase);
    },
  );

  it.each(["triaging", "starting", "worktree-create", "merging"])(
    "returns 4 for needs-human→%s (not in the allowlist) and leaves state unchanged",
    (toPhase) => {
      seed("csv-export", { phase: "needs-human" });
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const code = runUpdate(["csv-export", "--phase", toPhase], dir);
      errSpy.mockRestore();
      expect(code).toBe(4);
      expect(readState("csv-export", dir)?.phase).toBe("needs-human");
    },
  );

  it("branch-mismatch (exit 3) still wins over an allowlisted gated exit", () => {
    const fx = makeWorktreeFixture("expected-branch", "actual-branch");
    seed("csv-export", { phase: "gated", worktree: fx.worktreeDir });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--phase", "verifying"], dir);
    errSpy.mockRestore();
    expect(code).toBe(3);
    expect(readState("csv-export", dir)?.phase).toBe("gated");
    fx.cleanup();
  });

  it("the exit-4 refusal names the allowed exits for the from-phase", () => {
    seed("csv-export", { phase: "gated" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--phase", "triaging"], dir);
    expect(code).toBe(4);
    const output = errSpy.mock.calls.flat().join("\n");
    errSpy.mockRestore();
    expect(output).toContain("Allowed exits");
    expect(output).toContain("verifying");
  });

  it("the exit-4 refusal says 'none' when the from-phase has no allowlist entry", () => {
    seed("csv-export", { phase: "merged" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = runUpdate(["csv-export", "--phase", "verifying"], dir);
    expect(code).toBe(4);
    const output = errSpy.mock.calls.flat().join("\n");
    errSpy.mockRestore();
    expect(output).toContain("Allowed exits from 'merged': none");
  });
});

describe("parseArgs --slug flag", () => {
  it("--slug <slug> sets slug in the result", () => {
    expect(parseArgs(["--slug", "csv-export", "--phase", "triaging"])).toEqual({
      slug: "csv-export",
      phase: "triaging",
    });
  });

  it("--slug alone (with no other update flag) produces the missing-update-flag error", () => {
    const result = parseArgs(["--slug", "csv-export"]);
    expect(result).toEqual({
      error:
        "at least one of --phase, --pr, --pr-url, --worktree, --auto-merge, --no-auto-merge, --session-id, --answer, --answer-stdin, --interview-stdin, --increment-loop, --reset-loops is required",
    });
  });

  it("combining positional <slug> and --slug returns an error", () => {
    expect(
      parseArgs(["csv-export", "--slug", "other", "--phase", "triaging"]),
    ).toEqual({ error: "cannot combine positional <slug> with --slug" });
  });

  it("an EMPTY --slug reads as not-supplied so the ambient FLOW_SLUG fallback still fires", () => {
    // `--slug "$SLUG"` in a fresh per-Bash-call shell expands to `--slug ""`
    // whenever SLUG is unset. Binding "" would defeat the
    // `parsed.slug ?? resolveSlug()` fallback (an empty string is not nullish)
    // and exit 2 naming FLOW_SLUG as missing when it was in fact set.
    const result = parseArgs(["--slug", "", "--phase", "triaging"]);
    expect("error" in result).toBe(false);
    expect((result as { slug?: string }).slug).toBeUndefined();
  });

  it("a whitespace-only --slug reads as not-supplied too", () => {
    const result = parseArgs(["--slug", "   ", "--phase", "triaging"]);
    expect("error" in result).toBe(false);
    expect((result as { slug?: string }).slug).toBeUndefined();
  });

  it("--slug without a value returns an error", () => {
    expect(parseArgs(["--slug"])).toEqual({
      error: "--slug requires a value",
    });
  });

  it("--slug with value that starts with '--' returns an error (treated as missing value)", () => {
    expect(parseArgs(["--slug", "--phase"])).toEqual({
      error: "--slug requires a value",
    });
  });

  it("an EMPTY positional <slug> reads as not-supplied too (parity with --slug)", () => {
    // `flow-state-update "$SLUG" --phase ...` with an unset $SLUG expands to
    // a positional empty string the same way `--slug "$SLUG"` does. Without
    // the parity guard this would bind out.slug = "" and defeat the
    // `parsed.slug ?? resolveSlug()` ambient fallback identically to the
    // --slug case above.
    const result = parseArgs(["", "--phase", "triaging"]);
    expect("error" in result).toBe(false);
    expect((result as { slug?: string }).slug).toBeUndefined();
  });

  it("a whitespace-only positional <slug> reads as not-supplied too", () => {
    const result = parseArgs(["   ", "--phase", "triaging"]);
    expect("error" in result).toBe(false);
    expect((result as { slug?: string }).slug).toBeUndefined();
  });
});

describe(checkWorktreeBranch, () => {
  it("returns ok when the worktree path is undefined (early phases)", () => {
    expect(checkWorktreeBranch(undefined)).toEqual({ kind: "ok" });
  });

  it("returns ok with a warning when the worktree directory is missing", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = checkWorktreeBranch(
      "/tmp/does-not-exist-flow-guard-test-xyz",
    );
    expect(result).toEqual({ kind: "ok" });
    expect(errSpy.mock.calls.flat().join("\n")).toContain("does not exist");
    errSpy.mockRestore();
  });

  it("returns ok with a warning when the marker file is missing", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "flow-guard-noMarker-"));
    spawnSync("git", ["init", "-b", "main"], { cwd: tmp });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = checkWorktreeBranch(tmp);
    expect(result).toEqual({ kind: "ok" });
    expect(errSpy.mock.calls.flat().join("\n")).toContain(
      ".flow-branch missing",
    );
    errSpy.mockRestore();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("returns ok when marker and current branch match", () => {
    const fx = makeWorktreeFixture("foo", "foo");
    expect(checkWorktreeBranch(fx.worktreeDir)).toEqual({ kind: "ok" });
    fx.cleanup();
  });

  it("returns mismatch with both branch names when they diverge", () => {
    const fx = makeWorktreeFixture("expected", "actual");
    expect(checkWorktreeBranch(fx.worktreeDir)).toEqual({
      kind: "mismatch",
      expected: "expected",
      actual: "actual",
    });
    fx.cleanup();
  });
});

describe("fix-loop resets", () => {
  const SPENT = { ciFix: 3, reviewFix: 2 };
  const loopsOf = () => readState("csv-export", dir)?.loops;

  it.each(["needs-human", "gated"])(
    "leaving %s for verifying clears both counts",
    (phase) => {
      seed("csv-export", { phase, loops: SPENT });
      expect(runUpdate(["csv-export", "--phase", "verifying"], dir)).toBe(0);
      expect(loopsOf()).toEqual({ ciFix: 0, reviewFix: 0 });
    },
  );

  it("--reset-loops alone clears both and keeps every other field", () => {
    expect(parseArgs(["--reset-loops"])).toEqual({ resetLoops: true });
    seed("csv-export", {
      phase: "implementing",
      pr: 142,
      answer: "yes",
      loops: SPENT,
    });
    const before = readState("csv-export", dir);
    expect(runUpdate(["csv-export", "--reset-loops"], dir)).toBe(0);
    expect(readState("csv-export", dir)).toEqual({
      ...before,
      loops: { ciFix: 0, reviewFix: 0 },
      updatedAt: expect.any(String),
    });
  });

  it("three fix rounds with no owner pause and no green read 3", () => {
    seed("csv-export", { phase: "ci-wait" });
    for (let round = 0; round < 3; round++) {
      runUpdate(
        ["csv-export", "--phase", "implementing", "--increment-loop", "ciFix"],
        dir,
      );
      runUpdate(["csv-export", "--phase", "ci-wait"], dir);
    }
    expect(loopsOf()).toEqual({ ciFix: 3, reviewFix: 0 });
  });

  it("restarts the count at 1 after the owner answers a spent cap (PR 1375)", () => {
    seed("csv-export", {
      phase: "needs-human",
      loops: { ciFix: 3, reviewFix: 0 },
    });
    runUpdate(["csv-export", "--phase", "verifying"], dir);
    expect(loopsOf()?.ciFix).toBe(0);
    runUpdate(["csv-export", "--increment-loop", "ciFix"], dir);
    expect(loopsOf()?.ciFix).toBe(1);
  });

  it("resets before incrementing when one call does both", () => {
    seed("csv-export", { phase: "needs-human", loops: SPENT });
    runUpdate(
      ["csv-export", "--phase", "verifying", "--increment-loop", "ciFix"],
      dir,
    );
    expect(loopsOf()).toEqual({ ciFix: 1, reviewFix: 0 });
  });

  it.each([["--phase", "verifying"], ["--reset-loops"]])(
    "prints the previous counts when %s clears them",
    (...flags) => {
      seed("csv-export", { phase: "needs-human", loops: SPENT });
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      runUpdate(["csv-export", ...flags], dir);
      runUpdate(["csv-export", ...flags], dir);
      const lines = err.mock.calls.filter(([l]) =>
        String(l).includes("cleared"),
      );
      err.mockRestore();
      expect(lines).toEqual([
        [
          "flow-state-update: cleared the fix-loop counts (ciFix was 3, reviewFix was 2)",
        ],
      ]);
    },
  );

  it("cancelling a stopped pipeline keeps the counts", () => {
    seed("csv-export", { phase: "needs-human", loops: SPENT });
    expect(runUpdate(["csv-export", "--phase", "cancelled"], dir)).toBe(0);
    expect(loopsOf()).toEqual(SPENT);
  });
});
