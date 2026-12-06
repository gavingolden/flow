import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONFLICT_STDERR_PATTERNS,
  evaluateEpicRow,
  evaluateMergeGuard,
  evaluateMergePreconditions,
  overrideDisclosureBody,
  OVERRIDE_FRESHNESS_MS,
  parseArgs,
  run,
  type Deps,
  type GuardResult,
  managerRefusal,
  type MergeOutcome,
} from "./flow-merge-guard";
import type { InstallOnlyName } from "./lib/install-only-names";
import { FLOW_MERGE_ALLOW_RULE } from "./lib/merge-allow-rule";
import { advancePhase } from "./lib/phase-advance";
import type { PipelineState } from "./lib/state";

let stateDir!: string;

beforeEach(() => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-merge-guard-"));
});

afterEach(() => {
  fs.rmSync(stateDir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-05-22T12:00:00Z");

function seedState(slug: string, extra: Partial<PipelineState> = {}): void {
  const state: Record<string, unknown> = {
    slug,
    phase: "gating",
    repo: "/tmp/repo",
    updatedAt: "2026-05-22T11:00:00Z",
    ...extra,
  };
  fs.writeFileSync(
    path.join(stateDir, `${slug}.json`),
    JSON.stringify(state) + "\n",
  );
}

function freshOverride(pr: number, ageMs = 0): PipelineState["gateOverride"] {
  return { pr, confirmedAt: new Date(NOW - ageMs).toISOString() };
}

function captureStdout(): { writes: string[]; restore: () => void } {
  const writes: string[] = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((s) => {
    writes.push(s.toString());
    return true;
  });
  return { writes, restore: () => spy.mockRestore() };
}

const HAS_UNCHECKED =
  "## Test Steps\n\n- [ ] Hover the legend entry — the popover opens\n- [ ] Run `npm run verify`\n";
const NO_UNCHECKED = "## Test Steps\n\n- [x] Run `npm run verify` — pass\n";
const MISSING_HEADING = "## Why\n\nbecause.\n";

// --- evaluateMergeGuard ----------------------------------------------------

describe(evaluateMergeGuard, () => {
  it("clears when the section has zero unchecked items", () => {
    const r = evaluateMergeGuard(NO_UNCHECKED, null, 1, NOW);
    expect(r.decision).toBe("clear");
    expect(r.uncheckedItems).toEqual([]);
    expect(r.overrideApplied).toBe(false);
  });

  it("blocks when unchecked items remain and no override token is present", () => {
    const r = evaluateMergeGuard(HAS_UNCHECKED, null, 1, NOW);
    expect(r.decision).toBe("blocked");
    expect(r.uncheckedItems).toEqual([
      "Hover the legend entry — the popover opens",
      "Run `npm run verify`",
    ]);
    expect(r.overrideApplied).toBe(false);
  });

  it("blocks when the state carries no gateOverride at all", () => {
    const state: PipelineState = {
      slug: "x",
      phase: "gating",
      repo: "/r",
      updatedAt: "2026-05-22T11:00:00Z",
    };
    expect(evaluateMergeGuard(HAS_UNCHECKED, state, 7, NOW).decision).toBe(
      "blocked",
    );
  });

  it("clears unchecked items when a fresh matching override token is present", () => {
    const state: PipelineState = {
      slug: "x",
      phase: "gating",
      repo: "/r",
      updatedAt: "2026-05-22T11:00:00Z",
      gateOverride: freshOverride(42),
    };
    const r = evaluateMergeGuard(HAS_UNCHECKED, state, 42, NOW);
    expect(r.decision).toBe("clear");
    expect(r.overrideApplied).toBe(true);
    // The unchecked items are still surfaced so the override is auditable.
    expect(r.uncheckedItems.length).toBe(2);
  });

  it("blocks when the override token is for a different PR", () => {
    const state: PipelineState = {
      slug: "x",
      phase: "gating",
      repo: "/r",
      updatedAt: "2026-05-22T11:00:00Z",
      gateOverride: freshOverride(99),
    };
    expect(evaluateMergeGuard(HAS_UNCHECKED, state, 42, NOW).decision).toBe(
      "blocked",
    );
  });

  it("blocks when the override token is stale (outside the freshness window)", () => {
    const state: PipelineState = {
      slug: "x",
      phase: "gating",
      repo: "/r",
      updatedAt: "2026-05-22T11:00:00Z",
      gateOverride: freshOverride(42, OVERRIDE_FRESHNESS_MS + 60_000),
    };
    expect(evaluateMergeGuard(HAS_UNCHECKED, state, 42, NOW).decision).toBe(
      "blocked",
    );
  });

  it("blocks when the override token has an unparseable confirmedAt", () => {
    // isGateOverride only typechecks confirmedAt as a string, so a
    // string-but-unparseable timestamp survives readState and reaches
    // tokenIsFresh — the malformed value must not clear the merge.
    const state: PipelineState = {
      slug: "x",
      phase: "gating",
      repo: "/r",
      updatedAt: "2026-05-22T11:00:00Z",
      gateOverride: { pr: 42, confirmedAt: "not-a-date" },
    };
    expect(evaluateMergeGuard(HAS_UNCHECKED, state, 42, NOW).decision).toBe(
      "blocked",
    );
  });

  it("blocks a missing heading even when a fresh override token is present", () => {
    // A missing heading is an upstream regression, not a user-skipped step —
    // the token must not clear it.
    const state: PipelineState = {
      slug: "x",
      phase: "gating",
      repo: "/r",
      updatedAt: "2026-05-22T11:00:00Z",
      gateOverride: freshOverride(42),
    };
    const r = evaluateMergeGuard(MISSING_HEADING, state, 42, NOW);
    expect(r.decision).toBe("blocked");
    expect(r.overrideApplied).toBe(false);
    expect(r.reason).toMatch(/heading missing/);
  });
});

// --- parseArgs -------------------------------------------------------------

describe(parseArgs, () => {
  it("requires a PR number", () => {
    expect(parseArgs([])).toEqual({ error: "PR number is required" });
  });

  it("rejects a non-positive PR", () => {
    expect(parseArgs(["0"])).toEqual({
      error: "PR must be a positive integer, got '0'",
    });
  });

  it("parses a PR-only invocation (check mode, slug auto-resolved)", () => {
    expect(parseArgs(["100"])).toEqual({
      pr: 100,
      slug: undefined,
      recordOverride: false,
    });
  });

  it("parses --record-override", () => {
    expect(parseArgs(["100", "--record-override"])).toEqual({
      pr: 100,
      slug: undefined,
      recordOverride: true,
    });
  });

  it("parses --slug with --record-override", () => {
    expect(parseArgs(["100", "--slug", "x", "--record-override"])).toEqual({
      pr: 100,
      slug: "x",
      recordOverride: true,
    });
  });

  it("rejects unknown flags", () => {
    expect(parseArgs(["100", "--bogus"])).toEqual({
      error: "unknown flag: --bogus",
    });
  });
});

// --- run() check mode ------------------------------------------------------

describe("run() check mode", () => {
  function ghBody(body: string, state = "OPEN") {
    return vi.fn(() => ({
      stdout: JSON.stringify({ body, state, url: "https://x/y/pull/5" }),
      stderr: "",
      exitCode: 0,
    }));
  }

  it("exits 0 with decision clear when the section has no unchecked items", () => {
    seedState("alpha", { pr: 5 });
    const cap = captureStdout();
    const exit = run(["5", "--slug", "alpha"], {
      gh: ghBody(NO_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(0);
    expect((JSON.parse(cap.writes.join("")) as GuardResult).decision).toBe(
      "clear",
    );
  });

  it("exits 1 with decision blocked when unchecked items remain and no token", () => {
    seedState("beta", { pr: 5 });
    const cap = captureStdout();
    const exit = run(["5", "--slug", "beta"], {
      gh: ghBody(HAS_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(1);
    expect((JSON.parse(cap.writes.join("")) as GuardResult).decision).toBe(
      "blocked",
    );
  });

  it("exits 0 when unchecked items remain but a fresh override token clears them", () => {
    seedState("gamma", { gateOverride: freshOverride(5), pr: 5 });
    const cap = captureStdout();
    const exit = run(["5", "--slug", "gamma"], {
      gh: ghBody(HAS_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(0);
    const result = JSON.parse(cap.writes.join("")) as GuardResult;
    expect(result.decision).toBe("clear");
    expect(result.overrideApplied).toBe(true);
  });

  it("exits 2 with decision error on a gh failure", () => {
    seedState("delta");
    const gh = vi.fn(() => ({ stdout: "", stderr: "no such PR", exitCode: 1 }));
    const cap = captureStdout();
    const exit = run(["5", "--slug", "delta"], {
      gh,
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(2);
    const result = JSON.parse(cap.writes.join("")) as {
      decision: string;
      reason: string;
    };
    expect(result.decision).toBe("error");
    expect(result.reason).toContain("no such PR");
  });

  it("defers (clear, exit 0) when the PR is already MERGED", () => {
    seedState("epsilon");
    const cap = captureStdout();
    const exit = run(["5", "--slug", "epsilon"], {
      gh: ghBody(HAS_UNCHECKED, "MERGED"),
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(0);
    expect((JSON.parse(cap.writes.join("")) as GuardResult).decision).toBe(
      "clear",
    );
  });

  it("exits 2 on bad args", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = run([], { gh: vi.fn(), stateDir, now: () => NOW });
    errSpy.mockRestore();
    expect(exit).toBe(2);
  });

  it("exits 2 when no slug is given and the pane has none either", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = run(["5"], {
      gh: vi.fn(),
      stateDir,
      resolveSlug: () => null,
      now: () => NOW,
    });
    errSpy.mockRestore();
    expect(exit).toBe(2);
  });
});

// --- run() record mode -----------------------------------------------------

describe("run() record mode", () => {
  it("writes a gateOverride token to state.json and exits 0", () => {
    seedState("zeta", { pr: 5, phase: "gated" });
    const cap = captureStdout();
    const exit = run(["5", "--slug", "zeta", "--record-override"], {
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(0);
    const written = JSON.parse(
      fs.readFileSync(path.join(stateDir, "zeta.json"), "utf8"),
    ) as PipelineState;
    expect(written.gateOverride).toEqual({
      pr: 5,
      confirmedAt: new Date(NOW).toISOString(),
    });
  });

  function recordRun(
    argv: string[],
    deps: Partial<Deps> = {},
  ): { exit: number; out: string } {
    const cap = captureStdout();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = run(argv, { stateDir, now: () => NOW, ...deps });
    cap.restore();
    errSpy.mockRestore();
    return { exit, out: cap.writes.join("") };
  }
  const tokenOf = (slug: string) =>
    (
      JSON.parse(
        fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
      ) as PipelineState
    ).gateOverride;

  it("refuses a PR that is not state.pr, writing no token", () => {
    seedState("rho", { pr: 5, phase: "gated" });
    const { exit, out } = recordRun([
      "6",
      "--slug",
      "rho",
      "--record-override",
    ]);
    expect(exit).toBe(1);
    expect(JSON.parse(out)).toEqual({
      recorded: false,
      reason: "pr-not-owned: this pipeline's PR is #5, not #6",
    });
    expect(tokenOf("rho")).toBeUndefined();
  });

  it("refuses any phase but gated or gating-from-gated (needs-human and implementing), writing no token", () => {
    for (const phase of ["needs-human", "implementing"] as const) {
      const slug = `phase-${phase}`;
      seedState(slug, { pr: 5, phase });
      const { exit, out } = recordRun([
        "5",
        "--slug",
        slug,
        "--record-override",
      ]);
      expect(exit).toBe(1);
      expect(JSON.parse(out).reason).toBe(`not-gated: phase is ${phase}`);
      expect(tokenOf(slug)).toBeUndefined();
    }
  });

  it("accepts gating entered from gated (the gate-decide re-query), writing the token", () => {
    seedState("gd-ok", {
      pr: 5,
      phase: "gating",
      phaseLog: [
        { phase: "reviewing", at: "2026-01-01T00:00:00Z" },
        { phase: "gated", at: "2026-01-01T00:01:00Z" },
        { phase: "gating", at: "2026-01-01T00:02:00Z" },
      ],
    });
    const { exit } = recordRun(["5", "--slug", "gd-ok", "--record-override"]);
    expect(exit).toBe(0);
    expect(tokenOf("gd-ok")?.pr).toBe(5);
  });

  it("accepts an override after the real gate-decide re-query advance", () => {
    seedState("gd-real", {
      pr: 5,
      phase: "gated",
      phaseLog: [
        { phase: "reviewing", at: "2026-01-01T00:00:00Z" },
        { phase: "gated", at: "2026-01-01T00:01:00Z" },
      ],
    });
    const advance = () =>
      advancePhase("gating", {
        slug: "gd-real",
        expectPr: 5,
        dir: stateDir,
        publishBadges: () => {},
      });
    expect(advance().advanced).toBe(true);
    expect(advance().advanced).toBe(false);
    const { exit } = recordRun(["5", "--slug", "gd-real", "--record-override"]);
    expect(exit).toBe(0);
    expect(tokenOf("gd-real")?.pr).toBe(5);
  });

  it("refuses gating reached from a non-gated phase, writing no token", () => {
    seedState("gd-bad", {
      pr: 5,
      phase: "gating",
      phaseLog: [
        { phase: "reviewing", at: "2026-01-01T00:00:00Z" },
        { phase: "gating", at: "2026-01-01T00:01:00Z" },
      ],
    });
    const { exit, out } = recordRun([
      "5",
      "--slug",
      "gd-bad",
      "--record-override",
    ]);
    expect(exit).toBe(1);
    expect(JSON.parse(out).reason).toBe("not-gated: phase is gating");
    expect(tokenOf("gd-bad")).toBeUndefined();
  });

  it("exits 2 on a --slug that is not the ambient pipeline's, writing no token", () => {
    seedState("mine", { pr: 5, phase: "gated" });
    seedState("theirs", { pr: 5, phase: "gated" });
    const { exit } = recordRun(["5", "--slug", "theirs", "--record-override"], {
      resolveSlug: () => "mine",
    });
    expect(exit).toBe(2);
    expect(tokenOf("theirs")).toBeUndefined();
  });

  it("exits 2 when there is no state file to record the token into", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = run(["5", "--slug", "missing", "--record-override"], {
      stateDir,
      now: () => NOW,
    });
    errSpy.mockRestore();
    expect(exit).toBe(2);
  });

  it("a recorded token then clears the same PR in a subsequent check", () => {
    // End-to-end: record-override writes the token, check mode reads it back
    // and clears the merge for that PR.
    seedState("eta", { pr: 9, phase: "gated" });
    const recCap = captureStdout();
    run(["9", "--slug", "eta", "--record-override"], {
      stateDir,
      now: () => NOW,
    });
    recCap.restore();

    const gh = vi.fn(() => ({
      stdout: JSON.stringify({
        body: HAS_UNCHECKED,
        state: "OPEN",
        url: "https://x/y/pull/9",
      }),
      stderr: "",
      exitCode: 0,
    }));
    const chkCap = captureStdout();
    const exit = run(["9", "--slug", "eta"], { gh, stateDir, now: () => NOW });
    chkCap.restore();
    expect(exit).toBe(0);
    const result = JSON.parse(chkCap.writes.join("")) as GuardResult;
    expect(result.decision).toBe("clear");
    expect(result.overrideApplied).toBe(true);
  });
});

// --- phase advance -----------------------------------------------------

describe("run() — phase advance", () => {
  function readWritten(slug: string): Record<string, unknown> {
    return JSON.parse(
      fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
    );
  }

  function ghBody(body: string, state = "OPEN") {
    return vi.fn(() => ({
      stdout: JSON.stringify({ body, state, url: "https://x/y/pull/5" }),
      stderr: "",
      exitCode: 0,
    }));
  }

  it("checkGuard advances a reviewing pipeline to merging as part of the guard check", () => {
    seedState("iota", { phase: "gating", pr: 5 });
    const exit = run(["5", "--slug", "iota"], {
      gh: ghBody(NO_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    expect(exit).toBe(0);
    const written = readWritten("iota");
    expect(written.phase).toBe("merging");
    expect((written.phaseLog as unknown[]) ?? []).toHaveLength(1);
  });

  it("advances gated -> merging when the guard clears (the gate-override merge path records its merging row)", () => {
    seedState("kappa", { phase: "gated", pr: 5 });
    const exit = run(["5", "--slug", "kappa"], {
      gh: ghBody(NO_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    expect(exit).toBe(0);
    expect(readWritten("kappa").phase).toBe("merging");
  });

  it("leaves a gated pipeline at gated when the guard blocks (no override, unchecked items)", () => {
    seedState("kappa2", { phase: "gated", pr: 5 });
    const exit = run(["5", "--slug", "kappa2"], {
      gh: ghBody(HAS_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    expect(exit).toBe(1);
    expect(readWritten("kappa2").phase).toBe("gated");
  });

  it("advances phase to merging even when the decision is blocked (unchecked items present)", () => {
    seedState("lambda", { phase: "gating", pr: 5 });
    const exit = run(["5", "--slug", "lambda"], {
      gh: ghBody(HAS_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    expect(exit).toBe(1);
    expect(readWritten("lambda").phase).toBe("merging");
  });

  it("does not advance the phase on a gh fetch error (exit 2)", () => {
    seedState("mu", { phase: "gating", pr: 5 });
    const gh = vi.fn(() => ({ stdout: "", stderr: "boom", exitCode: 1 }));
    const cap = captureStdout();
    const exit = run(["5", "--slug", "mu"], { gh, stateDir, now: () => NOW });
    cap.restore();
    expect(exit).toBe(2);
    expect(readWritten("mu").phase).toBe("gating");
  });

  it("does not advance the phase when the PR is non-OPEN (defer-clear)", () => {
    seedState("nu", { phase: "gating", pr: 5 });
    const gh = ghBody(NO_UNCHECKED, "MERGED");
    const cap = captureStdout();
    const exit = run(["5", "--slug", "nu"], { gh, stateDir, now: () => NOW });
    cap.restore();
    expect(exit).toBe(0);
    expect(readWritten("nu").phase).toBe("gating");
  });

  it("recordOverrideToken does NOT advance the phase, and the recorded token round-trips unchanged", () => {
    seedState("lambda", { phase: "gated", pr: 5 });
    const cap = captureStdout();
    const exit = run(["5", "--slug", "lambda", "--record-override"], {
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(0);
    const written = readWritten("lambda");
    // The override path leaves phase untouched — it is a fresh-confirmation
    // recording, not a pipeline transition (plan.md Contract adjustment #1).
    expect(written.phase).toBe("gated");
    expect(written.gateOverride).toEqual({
      pr: 5,
      confirmedAt: new Date(NOW).toISOString(),
    });
  });
});

describe("orchestrator window (FLOW_MANAGER=1)", () => {
  const MANAGER = { FLOW_MANAGER: "1" } as NodeJS.ProcessEnv;
  const read = (slug: string) =>
    JSON.parse(
      fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
    ) as PipelineState;
  const ghBody = (body: string) =>
    vi.fn(() => ({
      stdout: JSON.stringify({
        body,
        state: "OPEN",
        url: "https://x/y/pull/5",
      }),
      stderr: "",
      exitCode: 0,
    }));

  function quietRun(argv: string[], deps: Deps): number {
    const cap = captureStdout();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      return run(argv, { stateDir, now: () => NOW, ...deps });
    } finally {
      cap.restore();
      errSpy.mockRestore();
    }
  }

  it("managerRefusal refuses merge and record, never check", () => {
    expect(managerRefusal(MANAGER, "merge")).toContain("refused");
    expect(managerRefusal(MANAGER, "record")).toContain("refused");
    expect(managerRefusal(MANAGER, "check")).toBeNull();
    expect(managerRefusal({}, "merge")).toBeNull();
    expect(managerRefusal({ FLOW_MANAGER: "0" }, "record")).toBeNull();
  });

  it("refuses merge mode with exit 1 and no merge, gh or state write", () => {
    seedState("mgr1", { pr: 5, phase: "gated" });
    const before = fs.readFileSync(path.join(stateDir, "mgr1.json"), "utf8");
    const gh = vi.fn();
    const runMerge = vi.fn();
    const exit = quietRun(["merge", "5", "--slug", "mgr1"], {
      env: MANAGER,
      gh,
      runMerge,
      resolveSlug: () => null,
    });
    expect(exit).toBe(1);
    expect(gh).not.toHaveBeenCalled();
    expect(runMerge).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(stateDir, "mgr1.json"), "utf8")).toBe(
      before,
    );
  });

  it.each([
    ["flag last", ["5", "--slug", "mgr2", "--record-override"]],
    ["flag before --slug", ["5", "--record-override", "--slug", "mgr2"]],
  ])("refuses --record-override (%s), writing no token", (_n, argv) => {
    seedState("mgr2", { pr: 5, phase: "gated" });
    const exit = quietRun(argv, { env: MANAGER, gh: vi.fn() });
    expect(exit).toBe(1);
    expect(read("mgr2").gateOverride).toBeUndefined();
  });

  it("writes no token when the flag leads and the parse fails", () => {
    seedState("mgr3", { pr: 5, phase: "gated" });
    const exit = quietRun(["--record-override", "5", "--slug", "mgr3"], {
      env: MANAGER,
      gh: vi.fn(),
    });
    expect(exit).not.toBe(0);
    expect(read("mgr3").gateOverride).toBeUndefined();
  });

  it("check mode prints its verdict and leaves the phase unchanged", () => {
    seedState("mgr4", { phase: "gating", pr: 5 });
    const cap = captureStdout();
    const exit = run(["5", "--slug", "mgr4"], {
      env: MANAGER,
      gh: ghBody(NO_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(0);
    expect((JSON.parse(cap.writes.join("")) as GuardResult).decision).toBe(
      "clear",
    );
    expect(read("mgr4").phase).toBe("gating");
  });

  it("behaves as before without FLOW_MANAGER", () => {
    seedState("mgr5", { phase: "gating", pr: 5 });
    const cap = captureStdout();
    const exit = run(["5", "--slug", "mgr5"], {
      env: {},
      gh: ghBody(NO_UNCHECKED),
      stateDir,
      now: () => NOW,
    });
    cap.restore();
    expect(exit).toBe(0);
    expect(read("mgr5").phase).toBe("merging");
    seedState("mgr6", { pr: 5, phase: "gated" });
    expect(
      quietRun(["5", "--slug", "mgr6", "--record-override"], {
        env: {},
        gh: vi.fn(),
      }),
    ).toBe(0);
    expect(read("mgr6").gateOverride).toBeDefined();
  });
});

// --- merge mode ------------------------------------------------------------

describe("run() — merge mode", () => {
  const PASSING = JSON.stringify([{ name: "verify", state: "SUCCESS" }]);

  function ghFor(opts: {
    body?: string;
    prState?: string;
    checks?: { stdout: string; stderr?: string; exitCode?: number };
    noHead?: boolean;
  }) {
    return vi.fn((argv: string[]) => {
      if (argv[1] === "comment") return { stdout: "", stderr: "", exitCode: 0 };
      if (argv[1] === "view") {
        return {
          stdout: JSON.stringify({
            body: opts.body ?? NO_UNCHECKED,
            state: opts.prState ?? "OPEN",
            url: "https://x/y/pull/5",
            ...(opts.noHead ? {} : { headRefOid: "headsha1" }),
          }),
          stderr: "",
          exitCode: 0,
        };
      }
      const c = opts.checks ?? { stdout: PASSING };
      return {
        stdout: c.stdout,
        stderr: c.stderr ?? "",
        exitCode: c.exitCode ?? 0,
      };
    });
  }

  function seedMerge(slug: string, extra: Partial<PipelineState> = {}): string {
    const worktree = path.join(stateDir, `wt-${slug}`);
    fs.mkdirSync(worktree, { recursive: true });
    seedState(slug, { pr: 5, repo: "/base/checkout", worktree, ...extra });
    return worktree;
  }

  const phaseOf = (slug: string) =>
    JSON.parse(fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"))
      .phase as string;

  function runMerge(
    argv: string[],
    deps: Partial<Deps>,
  ): { exit: number; out: MergeOutcome } {
    const cap = captureStdout();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let exit: number;
    try {
      exit = run(argv, {
        stateDir,
        now: () => NOW,
        resolveSlug: () => null,
        epicsDir: path.join(stateDir, "epics"),
        readWorkflowRuns: () => [],
        ...deps,
      });
    } finally {
      cap.restore();
      errSpy.mockRestore();
    }
    const line = cap.writes.join("").trim();
    return { exit, out: (line ? JSON.parse(line) : {}) as MergeOutcome };
  }

  const okMerge = () => ({ exitCode: 0, stderr: "" });

  it("merges with a bare --squash <pr> from state.repo, writes merging and merge-result.json", () => {
    const wt = seedMerge("m1");
    const runMergeSpy = vi.fn(okMerge);
    const gh = ghFor({});
    const { exit, out } = runMerge(["merge", "5", "--slug", "m1"], {
      gh,
      runMerge: runMergeSpy,
    });
    expect(exit).toBe(0);
    expect(out).toEqual({ decision: "merged", reason: "merged" });
    expect(runMergeSpy.mock.calls).toEqual([[5, "/base/checkout"]]);
    expect(phaseOf("m1")).toBe("merging");
    expect(
      JSON.parse(
        fs.readFileSync(
          path.join(wt, ".flow-tmp", "merge-result.json"),
          "utf8",
        ),
      ),
    ).toEqual(out);
    expect(gh).toHaveBeenCalledWith([
      "pr",
      "checks",
      "5",
      "--json",
      "name,state",
    ]);
  });

  it("the default runner invokes bare `gh pr merge --squash <pr>` (no --body/--subject/--delete-branch)", () => {
    seedMerge("m1b");
    const calls: Array<{ pr: number; cwd: string }> = [];
    runMerge(["merge", "5", "--slug", "m1b"], {
      gh: ghFor({}),
      runMerge: (pr, cwd) => {
        calls.push({ pr, cwd });
        return okMerge();
      },
    });
    expect(calls).toEqual([{ pr: 5, cwd: "/base/checkout" }]);
    const src = fs.readFileSync(
      path.join(__dirname, "flow-merge-guard.ts"),
      "utf8",
    );
    expect(src).toContain('["pr", "merge", "--squash", String(pr)]');
    // The disclosure comment legitimately uses --body; scope the check to the merge runner.
    const runner = src.slice(
      src.indexOf("const defaultRunMerge"),
      src.indexOf("const MERGE_EXIT"),
    );
    expect(runner).not.toMatch(/--body|--subject|--delete-branch|--admin/);
  });

  it("refuses unchecked Test Steps without an override token (exit 1, no merge, phase untouched)", () => {
    seedMerge("m2");
    const spy = vi.fn(okMerge);
    const { exit, out } = runMerge(["merge", "5", "--slug", "m2"], {
      gh: ghFor({ body: HAS_UNCHECKED }),
      runMerge: spy,
    });
    expect(exit).toBe(1);
    expect(out.decision).toBe("refused");
    expect(out.reason).toContain("gate-blocked");
    expect(out.uncheckedItems).toHaveLength(2);
    expect(spy).not.toHaveBeenCalled();
    expect(phaseOf("m2")).toBe("gating");
  });

  it("merges unchecked items when a fresh override token exists", () => {
    seedMerge("m3", { gateOverride: freshOverride(5, 1000) });
    const { exit } = runMerge(["merge", "5", "--slug", "m3"], {
      gh: ghFor({ body: HAS_UNCHECKED }),
      runMerge: okMerge,
    });
    expect(exit).toBe(0);
  });

  it("refuses a pending check and a failed check", () => {
    seedMerge("m4");
    const spy = vi.fn(okMerge);
    const pending = runMerge(["merge", "5", "--slug", "m4"], {
      gh: ghFor({
        checks: {
          stdout: JSON.stringify([{ name: "v", state: "IN_PROGRESS" }]),
        },
      }),
      runMerge: spy,
    });
    expect(pending.exit).toBe(1);
    expect(pending.out.reason).toBe("checks-pending");
    const failed = runMerge(["merge", "5", "--slug", "m4"], {
      gh: ghFor({
        checks: {
          stdout: JSON.stringify([{ name: "lint", state: "FAILURE" }]),
          exitCode: 1,
        },
      }),
      runMerge: spy,
    });
    expect(failed.exit).toBe(1);
    expect(failed.out.reason).toBe("checks-failed: lint");
    expect(spy).not.toHaveBeenCalled();
  });

  it("refuses when the checks read fails (fail-closed), but treats gh's 'no checks reported' as an empty CI", () => {
    seedMerge("m5");
    const spy = vi.fn(okMerge);
    const unreadable = runMerge(["merge", "5", "--slug", "m5"], {
      gh: ghFor({
        checks: { stdout: "", stderr: "HTTP 502: bad gateway", exitCode: 1 },
      }),
      runMerge: spy,
    });
    expect(unreadable.exit).toBe(1);
    expect(unreadable.out.reason).toContain("checks-unreadable");
    expect(spy).not.toHaveBeenCalled();
    const none = runMerge(["merge", "5", "--slug", "m5"], {
      gh: ghFor({
        checks: {
          stdout: "",
          stderr: "no checks reported on the 'x' branch",
          exitCode: 1,
        },
      }),
      runMerge: spy,
    });
    expect(none.exit).toBe(0);
  });

  it("refuses when autoMerge is false and no fresh token exists", () => {
    seedMerge("m6", { autoMerge: false });
    const { exit, out } = runMerge(["merge", "5", "--slug", "m6"], {
      gh: ghFor({}),
      runMerge: okMerge,
    });
    expect(exit).toBe(1);
    expect(out.reason).toContain("auto-merge-disabled");
  });

  it("refuses another pipeline's PR and a closed PR", () => {
    seedMerge("m7", { pr: 99 });
    const other = runMerge(["merge", "5", "--slug", "m7"], {
      gh: ghFor({}),
      runMerge: okMerge,
    });
    expect(other.exit).toBe(1);
    expect(other.out.reason).toContain("pr-not-owned");
    seedMerge("m7b");
    const closed = runMerge(["merge", "5", "--slug", "m7b"], {
      gh: ghFor({ prState: "CLOSED" }),
      runMerge: okMerge,
    });
    expect(closed.exit).toBe(1);
    expect(closed.out.reason).toBe("pr-not-open: CLOSED");
  });

  it("refuses with phase-not-advanceable from needs-human and does not merge", () => {
    seedMerge("m8", { phase: "needs-human" });
    const spy = vi.fn(okMerge);
    const { exit, out } = runMerge(["merge", "5", "--slug", "m8"], {
      gh: ghFor({}),
      runMerge: spy,
    });
    expect(exit).toBe(1);
    expect(out.reason).toBe("phase-not-advanceable: terminal");
    expect(spy).not.toHaveBeenCalled();
    expect(phaseOf("m8")).toBe("needs-human");
  });

  it("merges from gated (the GATED manual-merge command works at the phase it is printed at)", () => {
    seedMerge("m8g", { phase: "gated" });
    const spy = vi.fn(okMerge);
    const { exit, out } = runMerge(["merge", "5", "--slug", "m8g"], {
      gh: ghFor({}),
      runMerge: spy,
    });
    expect(exit).toBe(0);
    expect(out.decision).toBe("merged");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(phaseOf("m8g")).toBe("merging");
  });

  it("re-entry at merging (a retry after a resolver) proceeds", () => {
    seedMerge("m9", { phase: "merging" });
    const { exit } = runMerge(["merge", "5", "--slug", "m9"], {
      gh: ghFor({}),
      runMerge: okMerge,
    });
    expect(exit).toBe(0);
  });

  it("an already-MERGED PR is idempotent success: exit 0, no gh merge, no phase write", () => {
    seedMerge("m10");
    const spy = vi.fn(okMerge);
    const { exit, out } = runMerge(["merge", "5", "--slug", "m10"], {
      gh: ghFor({ prState: "MERGED" }),
      runMerge: spy,
    });
    expect(exit).toBe(0);
    expect(out).toEqual({ decision: "merged", reason: "already-merged" });
    expect(spy).not.toHaveBeenCalled();
    expect(phaseOf("m10")).toBe("gating");
  });

  it("classifies each conflict stderr pattern as conflict and anything else as other (exit 3)", () => {
    seedMerge("m11");
    for (const pattern of CONFLICT_STDERR_PATTERNS) {
      const { exit, out } = runMerge(["merge", "5", "--slug", "m11"], {
        gh: ghFor({}),
        runMerge: () => ({ exitCode: 1, stderr: `GraphQL: ${pattern} (x)` }),
      });
      expect(exit).toBe(3);
      expect(out).toMatchObject({
        decision: "merge-failed",
        failureClass: "conflict",
      });
      expect(out.stderr).toContain(pattern);
    }
    const other = runMerge(["merge", "5", "--slug", "m11"], {
      gh: ghFor({}),
      runMerge: () => ({ exitCode: 1, stderr: "HTTP 401" }),
    });
    expect(other.exit).toBe(3);
    expect(other.out.failureClass).toBe("other");
  });

  it("exits 2 on a gh error reading the PR, and on usage errors including --record-override", () => {
    seedMerge("m12");
    const boom = vi.fn(() => ({ stdout: "", stderr: "boom", exitCode: 1 }));
    expect(runMerge(["merge", "5", "--slug", "m12"], { gh: boom }).exit).toBe(
      2,
    );
    const spy = vi.fn(okMerge);
    for (const argv of [
      ["merge"],
      ["merge", "abc"],
      ["merge", "5", "--record-override", "--slug", "m12"],
      ["merge", "5", "--bogus"],
      ["merge", "5", "--slug"],
    ]) {
      expect(runMerge(argv, { gh: ghFor({}), runMerge: spy }).exit).toBe(2);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(phaseOf("m12")).toBe("gating");
  });

  it("a missing state file is an error (exit 2), not a merge", () => {
    const spy = vi.fn(okMerge);
    const { exit, out } = runMerge(["merge", "5", "--slug", "no-such-slug"], {
      gh: ghFor({}),
      runMerge: spy,
    });
    expect(exit).toBe(2);
    expect(out.decision).toBe("error");
    expect(spy).not.toHaveBeenCalled();
  });

  it("merges with autoMerge:false when a fresh override token exists", () => {
    seedMerge("m6b", {
      autoMerge: false,
      gateOverride: freshOverride(5, 1000),
    });
    const spy = vi.fn(okMerge);
    const { exit, out } = runMerge(["merge", "5", "--slug", "m6b"], {
      gh: ghFor({}),
      runMerge: spy,
    });
    expect(exit).toBe(0);
    expect(out.decision).toBe("merged");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("discloses the override when autoMerge:false merges on a fresh token", () => {
    seedMerge("m6f", {
      autoMerge: false,
      gateOverride: freshOverride(5, 1000),
    });
    const gh = ghFor({});
    const { exit } = runMerge(["merge", "5", "--slug", "m6f"], {
      gh,
      runMerge: okMerge,
    });
    expect(exit).toBe(0);
    const comments = gh.mock.calls.filter((c) => c[0][1] === "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0][0][4]).toContain("auto-merge was paused");
    expect(comments[0][0][4]).not.toContain("0 Test");
  });

  it("names what was overridden in the disclosure wording", () => {
    const at = "2026-10-20T16:31:45.000Z";
    expect(overrideDisclosureBody(at, 2, false)).toBe(
      "Merged on a gate override confirmed at 2026-10-20 16:31 UTC; 2 Test Steps were unchecked.",
    );
    expect(overrideDisclosureBody(at, 1, false)).toContain(
      "1 Test Step was unchecked.",
    );
    expect(overrideDisclosureBody(at, 0, true)).toBe(
      "Merged on a gate override confirmed at 2026-10-20 16:31 UTC; auto-merge was paused.",
    );
    expect(overrideDisclosureBody(at, 3, true)).toContain(
      "3 Test Steps were unchecked and auto-merge was paused.",
    );
    expect(overrideDisclosureBody(undefined, 1, false)).toContain(
      "an unrecorded time",
    );
  });

  it("posts one disclosure comment when it merged on an override token", () => {
    seedMerge("m6c", { gateOverride: freshOverride(5, 1000) });
    const gh = ghFor({ body: HAS_UNCHECKED });
    const { exit, out } = runMerge(["merge", "5", "--slug", "m6c"], {
      gh,
      runMerge: okMerge,
    });
    expect(exit).toBe(0);
    expect(out.decision).toBe("merged");
    const comments = gh.mock.calls.filter((c) => c[0][1] === "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0][0]).toEqual([
      "pr",
      "comment",
      "5",
      "--body",
      `Merged on a gate override confirmed at ${new Date(NOW - 1000).toISOString().slice(0, 16).replace("T", " ")} UTC; 2 Test Steps were unchecked.`,
    ]);
  });

  it("posts no disclosure comment on a normal merge", () => {
    seedMerge("m6d");
    const gh = ghFor({});
    runMerge(["merge", "5", "--slug", "m6d"], { gh, runMerge: okMerge });
    expect(gh.mock.calls.some((c) => c[0][1] === "comment")).toBe(false);
  });

  it("a failing disclosure comment never blocks the merge", () => {
    seedMerge("m6e", { gateOverride: freshOverride(5, 1000) });
    const base = ghFor({ body: HAS_UNCHECKED });
    const gh = vi.fn((argv: string[]) =>
      argv[1] === "comment"
        ? { stdout: "", stderr: "HTTP 500", exitCode: 1 }
        : base(argv),
    );
    const { exit, out } = runMerge(["merge", "5", "--slug", "m6e"], {
      gh,
      runMerge: okMerge,
    });
    expect(exit).toBe(0);
    expect(out.decision).toBe("merged");
  });

  it("refuses a check state outside the pending/failed/passing sets (fail-closed)", () => {
    seedMerge("m13");
    const spy = vi.fn(okMerge);
    for (const state of [
      "ERROR",
      "ACTION_REQUIRED",
      "WAITING",
      "REQUESTED",
      "EXPECTED",
      "SOMETHING_NEW",
    ]) {
      const { exit, out } = runMerge(["merge", "5", "--slug", "m13"], {
        gh: ghFor({
          checks: {
            stdout: JSON.stringify([
              { name: "ok", state: "SUCCESS" },
              { name: "odd", state },
            ]),
          },
        }),
        runMerge: spy,
      });
      expect(exit).toBe(1);
      expect(out.reason).toBe(`checks-unrecognised: odd=${state}`);
    }
    const malformed = runMerge(["merge", "5", "--slug", "m13"], {
      gh: ghFor({
        checks: { stdout: JSON.stringify([{ name: "no-state" }]) },
      }),
      runMerge: spy,
    });
    expect(malformed.exit).toBe(1);
    expect(malformed.out.reason).toContain("checks-unrecognised");
    expect(spy).not.toHaveBeenCalled();
    expect(phaseOf("m13")).toBe("gating");
  });

  it("passes SUCCESS, NEUTRAL and SKIPPED checks", () => {
    seedMerge("m14");
    const { exit } = runMerge(["merge", "5", "--slug", "m14"], {
      gh: ghFor({
        checks: {
          stdout: JSON.stringify([
            { name: "a", state: "SUCCESS" },
            { name: "b", state: "NEUTRAL" },
            { name: "c", state: "SKIPPED" },
          ]),
        },
      }),
      runMerge: okMerge,
    });
    expect(exit).toBe(0);
  });

  it("reads gate inputs with cwd = state.repo, the same repo the merge targets", () => {
    seedMerge("m15");
    const gh = ghFor({});
    const ghInRepo = vi.fn((_cwd: string) => gh);
    const { exit } = runMerge(["merge", "5", "--slug", "m15"], {
      ghInRepo,
      runMerge: okMerge,
    });
    expect(exit).toBe(0);
    expect(ghInRepo).toHaveBeenCalledWith("/base/checkout");
  });

  it("refuses a forged --slug (path traversal or wrong shape) before reading any state", () => {
    const forged = path.join(stateDir, "forged.json");
    fs.writeFileSync(
      forged,
      JSON.stringify({
        slug: "x",
        phase: "gating",
        repo: "/base/checkout",
        updatedAt: "2026-05-22T11:00:00Z",
        pr: 5,
        gateOverride: freshOverride(5),
      }),
    );
    const spy = vi.fn(okMerge);
    const gh = ghFor({ body: HAS_UNCHECKED });
    for (const slug of [
      `../${path.basename(stateDir)}/forged`,
      "../forged",
      "/abs/forged",
      "A_B",
      "a/b",
    ]) {
      const { exit } = runMerge(["merge", "5", "--slug", slug], {
        gh,
        runMerge: spy,
      });
      expect(exit).toBe(2);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(gh).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(forged, "utf8")).phase).toBe("gating");
  });

  it("refuses a malformed ambient slug and a --slug that differs from the pipeline's own FLOW_SLUG", () => {
    seedMerge("own");
    seedMerge("other");
    const spy = vi.fn(okMerge);
    const bad = runMerge(["merge", "5"], {
      gh: ghFor({}),
      resolveSlug: () => "../own",
      runMerge: spy,
    });
    expect(bad.exit).toBe(2);
    const mismatch = runMerge(["merge", "5", "--slug", "other"], {
      gh: ghFor({}),
      resolveSlug: () => "own",
      runMerge: spy,
    });
    expect(mismatch.exit).toBe(2);
    expect(spy).not.toHaveBeenCalled();
    const same = runMerge(["merge", "5", "--slug", "own"], {
      gh: ghFor({}),
      resolveSlug: () => "own",
      runMerge: spy,
    });
    expect(same.exit).toBe(0);
  });

  describe("workflow run cross-check", () => {
    const failedRun = {
      databaseId: 9,
      workflowId: 1,
      name: "Build",
      event: "pull_request",
      status: "completed",
      conclusion: "failure",
      url: "https://github.com/o/r/actions/runs/9",
    };

    it("refuses checks-failed naming the workflow when a head-SHA run failed behind green checks", () => {
      seedMerge("wr1");
      const spy = vi.fn(okMerge);
      const readWorkflowRuns = vi.fn(() => [failedRun]);
      const { exit, out } = runMerge(["merge", "5", "--slug", "wr1"], {
        gh: ghFor({}),
        runMerge: spy,
        readWorkflowRuns,
      });
      expect(exit).toBe(1);
      expect(out.reason).toBe("checks-failed: Build (workflow run failure)");
      expect(readWorkflowRuns).toHaveBeenCalledWith(
        expect.any(Function),
        "headsha1",
      );
      expect(spy).not.toHaveBeenCalled();
    });

    it("refuses checks-failed when gh reports no checks but a run failed at startup", () => {
      seedMerge("wr6");
      const spy = vi.fn(okMerge);
      const { exit, out } = runMerge(["merge", "5", "--slug", "wr6"], {
        gh: ghFor({
          checks: {
            stdout: "",
            stderr: "no checks reported on the 'x' branch",
            exitCode: 1,
          },
        }),
        runMerge: spy,
        readWorkflowRuns: () => [
          { ...failedRun, conclusion: "startup_failure" },
        ],
      });
      expect(exit).toBe(1);
      expect(out.reason).toBe(
        "checks-failed: Build (workflow run startup_failure)",
      );
      expect(spy).not.toHaveBeenCalled();
    });

    it("refuses checks-unreadable when the workflow runs read is null, and never merges", () => {
      seedMerge("wr2");
      const spy = vi.fn(okMerge);
      const { out } = runMerge(["merge", "5", "--slug", "wr2"], {
        gh: ghFor({}),
        runMerge: spy,
        readWorkflowRuns: () => null,
      });
      expect(out.reason).toBe("checks-unreadable: workflow runs");
      expect(spy).not.toHaveBeenCalled();
    });

    it("refuses checks-unreadable when the PR has no head SHA", () => {
      seedMerge("wr3");
      const spy = vi.fn(okMerge);
      const { out } = runMerge(["merge", "5", "--slug", "wr3"], {
        gh: ghFor({ noHead: true }),
        runMerge: spy,
      });
      expect(out.reason).toBe("checks-unreadable: no head SHA");
      expect(spy).not.toHaveBeenCalled();
    });

    it("refuses checks-pending while a pull_request run is in progress", () => {
      seedMerge("wr4");
      const { out } = runMerge(["merge", "5", "--slug", "wr4"], {
        gh: ghFor({}),
        runMerge: vi.fn(okMerge),
        readWorkflowRuns: () => [
          { ...failedRun, status: "in_progress", conclusion: "" },
        ],
      });
      expect(out.reason).toBe("checks-pending");
    });

    it("merges when the head-SHA runs are clean", () => {
      seedMerge("wr5");
      const spy = vi.fn(okMerge);
      const { exit } = runMerge(["merge", "5", "--slug", "wr5"], {
        gh: ghFor({}),
        runMerge: spy,
        readWorkflowRuns: () => [{ ...failedRun, conclusion: "success" }],
      });
      expect(exit).toBe(0);
      expect(spy).toHaveBeenCalledOnce();
    });
  });

  describe("epic board row check", () => {
    const boardWith = (status: "merged" | "not-started") =>
      JSON.stringify({
        version: 1,
        epicId: "demo-id",
        features: { a: { status }, b: { status: "not-started" } },
      });
    const ghHead = () =>
      vi.fn((argv: string[]) =>
        argv[1] === "view"
          ? {
              stdout: JSON.stringify({
                body: NO_UNCHECKED,
                state: "OPEN",
                url: "https://x/y/pull/5",
                headRefOid: "deadbeef",
              }),
              stderr: "",
              exitCode: 0,
            }
          : { stdout: PASSING, stderr: "", exitCode: 0 },
      );
    const seedEpic = (slug: string) =>
      seedMerge(slug, { epic: { slug: "demo", featureId: "a" } });

    it("refuses epic-row-missing when the head has no board, and never merges", () => {
      seedEpic("e1");
      const spy = vi.fn(okMerge);
      const readHeadBoard = vi.fn(() => ({ kind: "absent" as const }));
      const { exit, out } = runMerge(["merge", "5", "--slug", "e1"], {
        gh: ghHead(),
        runMerge: spy,
        readHeadBoard,
      });
      expect(exit).toBe(1);
      expect(out.reason).toContain("epic-row-missing: demo/a");
      expect(out.reason).toContain(
        "flow-epic-self-mark --slug e1 --commit --push",
      );
      expect(spy).not.toHaveBeenCalled();
      expect(phaseOf("e1")).toBe("gating");
      expect(readHeadBoard).toHaveBeenCalledWith(
        expect.objectContaining({
          path: ".flow/epics/demo/status.json",
          ref: "deadbeef",
        }),
      );
    });

    it("refuses when the own row is not merged at the head", () => {
      seedEpic("e2");
      const spy = vi.fn(okMerge);
      const { out } = runMerge(["merge", "5", "--slug", "e2"], {
        gh: ghHead(),
        runMerge: spy,
        readHeadBoard: () => ({ kind: "ok", text: boardWith("not-started") }),
      });
      expect(out.reason).toContain("epic-row-missing");
      expect(spy).not.toHaveBeenCalled();
    });

    it("merges when the own row is merged at the head, whatever its pr", () => {
      seedEpic("e3");
      const spy = vi.fn(okMerge);
      const { exit } = runMerge(["merge", "5", "--slug", "e3"], {
        gh: ghHead(),
        runMerge: spy,
        readHeadBoard: () => ({ kind: "ok", text: boardWith("merged") }),
      });
      expect(exit).toBe(0);
      expect(spy).toHaveBeenCalledOnce();
    });

    describe("default head-board reader (gh api)", () => {
      const ghApi = (api: string[][], reply: Record<string, unknown>) => {
        const head = ghHead();
        return vi.fn((argv: string[]) => {
          if (argv[0] !== "api") return head(argv);
          api.push(argv);
          return reply as { stdout: string; stderr: string; exitCode: number };
        });
      };

      it("reads the board raw at the head commit; HTTP 404 on stderr is epic-row-missing", () => {
        seedEpic("e7");
        const api: string[][] = [];
        const gh = ghApi(api, {
          stdout: '{"message":"Not Found"}',
          stderr: "gh: Not Found (HTTP 404)",
          exitCode: 1,
        });
        const spy = vi.fn(okMerge);
        const { out } = runMerge(["merge", "5", "--slug", "e7"], {
          gh,
          runMerge: spy,
        });
        expect(api[0]).toEqual([
          "api",
          "-H",
          "Accept: application/vnd.github.raw",
          "repos/{owner}/{repo}/contents/.flow/epics/demo/status.json?ref=deadbeef",
        ]);
        expect(out.reason).toContain("epic-row-missing");
        expect(spy).not.toHaveBeenCalled();
      });

      it("treats a non-404 failure as epic-row-unverifiable, not missing", () => {
        seedEpic("e8");
        const gh = ghApi([], { stdout: "", stderr: "HTTP 502", exitCode: 1 });
        const { out } = runMerge(["merge", "5", "--slug", "e8"], {
          gh,
          runMerge: vi.fn(okMerge),
        });
        expect(out.reason).toContain("epic-row-unverifiable");
      });

      it("merges when the raw board read returns the merged row", () => {
        seedEpic("e9");
        const gh = ghApi([], {
          stdout: boardWith("merged"),
          stderr: "",
          exitCode: 0,
        });
        const spy = vi.fn(okMerge);
        const { exit } = runMerge(["merge", "5", "--slug", "e9"], {
          gh,
          runMerge: spy,
        });
        expect(exit).toBe(0);
        expect(spy).toHaveBeenCalledOnce();
      });
    });

    it("refuses epic-row-unverifiable on a read failure", () => {
      seedEpic("e4");
      const spy = vi.fn(okMerge);
      const { out } = runMerge(["merge", "5", "--slug", "e4"], {
        gh: ghHead(),
        runMerge: spy,
        readHeadBoard: () => ({ kind: "error", detail: "rate limited" }),
      });
      expect(out.reason).toBe("epic-row-unverifiable: rate limited");
      expect(spy).not.toHaveBeenCalled();
    });

    it("refuses checks-unreadable before the epic row when gh returns no head commit", () => {
      seedEpic("e5");
      const { out } = runMerge(["merge", "5", "--slug", "e5"], {
        gh: ghFor({ noHead: true }),
        runMerge: vi.fn(okMerge),
        readHeadBoard: () => ({ kind: "ok", text: boardWith("merged") }),
      });
      expect(out.reason).toBe("checks-unreadable: no head SHA");
    });

    it("refuses epic-binding-conflict when the tag and run.json disagree", () => {
      seedEpic("e6");
      fs.mkdirSync(path.join(stateDir, "epics", "demo"), { recursive: true });
      fs.writeFileSync(
        path.join(stateDir, "epics", "demo", "run.json"),
        JSON.stringify({
          epicSlug: "demo",
          repo: "/base/checkout",
          manifestPath: "m",
          manifestSha: "s",
          createdAt: "x",
          updatedAt: "x",
          features: { b: { slug: "e6", launchedAt: "x" } },
        }),
      );
      const spy = vi.fn(okMerge);
      const { out } = runMerge(["merge", "5", "--slug", "e6"], {
        gh: ghHead(),
        runMerge: spy,
      });
      expect(out.reason).toContain("epic-binding-conflict");
      expect(spy).not.toHaveBeenCalled();
    });

    it("makes no board read for a non-epic PR", () => {
      seedMerge("n1");
      const readHeadBoard = vi.fn(() => ({ kind: "absent" as const }));
      const { exit } = runMerge(["merge", "5", "--slug", "n1"], {
        gh: ghFor({}),
        runMerge: vi.fn(okMerge),
        readHeadBoard,
      });
      expect(exit).toBe(0);
      expect(readHeadBoard).not.toHaveBeenCalled();
    });
  });

  it("existing parseArgs shape is untouched by merge mode", () => {
    expect(parseArgs(["100"])).toEqual({
      pr: 100,
      slug: undefined,
      recordOverride: false,
    });
    expect(parseArgs(["merge", "5"])).toHaveProperty("error");
  });

  it("an invocation of merge mode starts with the owner's allow-rule prefix", () => {
    const prefix = FLOW_MERGE_ALLOW_RULE.slice("Bash(".length, -" *)".length);
    expect("flow-merge-guard merge 1 --slug x".startsWith(`${prefix} `)).toBe(
      true,
    );
  });
});

describe(evaluateEpicRow, () => {
  const bound = {
    kind: "bound" as const,
    epicSlug: "demo",
    featureId: "a",
    source: "state" as const,
  };

  it("passes a non-epic PR without needing a board", () => {
    expect(
      evaluateEpicRow({ binding: { kind: "none" }, board: { kind: "absent" } }),
    ).toEqual({ ok: true });
  });

  it("flags a board that is not valid JSON as unverifiable", () => {
    const r = evaluateEpicRow({
      binding: bound,
      board: { kind: "ok", text: "{nope" },
    });
    expect(r).toMatchObject({ ok: false });
    expect((r as { reason: string }).reason).toContain("epic-row-unverifiable");
  });
});

describe(evaluateMergePreconditions, () => {
  const base = {
    body: NO_UNCHECKED,
    prState: "OPEN",
    state: {
      slug: "s",
      phase: "gating",
      repo: "/r",
      updatedAt: "x",
      pr: 5,
    } as PipelineState,
    pr: 5,
    checks: { kind: "all-passed" } as const,
    nowMs: NOW,
  };

  it("passes when everything holds, including no-checks-reported", () => {
    const clean = { ok: true, overrideApplied: false, uncheckedCount: 0 };
    expect(evaluateMergePreconditions(base)).toEqual(clean);
    expect(
      evaluateMergePreconditions({
        ...base,
        checks: { kind: "no-checks-reported" },
      }),
    ).toEqual(clean);
  });

  it("refuses a missing state file", () => {
    expect(evaluateMergePreconditions({ ...base, state: null })).toEqual({
      ok: false,
      reason: "no-state",
    });
  });
});

// --- design-review backstop ------------------------------------------------

describe("UI review backstop", () => {
  const UNREVIEWED = {
    required: true,
    satisfied: false,
    reason: "UI review did not run: no UI review record for this PR",
  };
  const token = (): PipelineState => ({
    slug: "x",
    phase: "gated",
    repo: "/r",
    updatedAt: "x",
    pr: 5,
    gateOverride: freshOverride(5),
  });

  it("blocks a no-unchecked body when the UI review check is unsatisfied", () => {
    const r = evaluateMergeGuard(NO_UNCHECKED, null, 5, NOW, UNREVIEWED);
    expect(r.decision).toBe("blocked");
    expect(r.uncheckedItems).toHaveLength(1);
    expect(r.uncheckedItems[0]).toContain("UI review did not run");
  });

  it("a fresh gate-override token clears it, like any unchecked item", () => {
    const r = evaluateMergeGuard(NO_UNCHECKED, token(), 5, NOW, UNREVIEWED);
    expect(r).toMatchObject({ decision: "clear", overrideApplied: true });
  });

  it("clears a satisfied or absent check", () => {
    const ok = { required: true, satisfied: true, reason: null };
    expect(evaluateMergeGuard(NO_UNCHECKED, null, 5, NOW, ok).decision).toBe(
      "clear",
    );
    expect(evaluateMergeGuard(NO_UNCHECKED, null, 5, NOW).decision).toBe(
      "clear",
    );
  });

  it("merge-mode preconditions refuse an unreviewed UI diff", () => {
    const r = evaluateMergePreconditions({
      body: NO_UNCHECKED,
      prState: "OPEN",
      state: {
        slug: "s",
        phase: "gating",
        repo: "/r",
        updatedAt: "x",
        pr: 5,
      },
      pr: 5,
      checks: { kind: "all-passed" },
      nowMs: NOW,
      uiReview: UNREVIEWED,
    });
    expect(r).toMatchObject({ ok: false });
    expect(r.ok === false && r.reason).toContain("gate-blocked");
  });

  it("run() merge mode computes the check from the worktree and refuses", () => {
    const worktree = path.join(stateDir, "wt-ui");
    fs.mkdirSync(worktree, { recursive: true });
    seedState("ui", { pr: 5, repo: "/base/checkout", worktree });
    const gh = vi.fn((argv: string[]) =>
      argv[1] === "view"
        ? {
            stdout: JSON.stringify({
              body: NO_UNCHECKED,
              state: "OPEN",
              url: "https://x/y/pull/5",
              baseRefName: "release",
              headRefOid: "headsha1",
            }),
            stderr: "",
            exitCode: 0,
          }
        : {
            stdout: JSON.stringify([{ name: "verify", state: "SUCCESS" }]),
            stderr: "",
            exitCode: 0,
          },
    );
    const bases: (string | null | undefined)[] = [];
    const runMerge = vi.fn(() => ({ exitCode: 0, stderr: "" }));
    const cap = captureStdout();
    const exit = run(["merge", "5", "--slug", "ui"], {
      gh,
      stateDir,
      now: () => NOW,
      resolveSlug: () => null,
      runMerge,
      readWorkflowRuns: () => [],
      uiReview: {
        changedFiles: (_w, base) => {
          bases.push(base);
          return ["src/routes/a/+page.svelte"];
        },
        home: "/home/none",
      },
    });
    cap.restore();
    expect(exit).toBe(1);
    expect(bases).toEqual(["release"]);
    expect(runMerge).not.toHaveBeenCalled();
    const out = JSON.parse(cap.writes.join("").trim()) as MergeOutcome;
    expect(out.decision).toBe("refused");
    expect(out.uncheckedItems?.[0]).toContain("UI review did not run");
  });

  it("run() check mode blocks the same shape", () => {
    const worktree = path.join(stateDir, "wt-ui2");
    fs.mkdirSync(worktree, { recursive: true });
    seedState("ui2", { pr: 5, worktree });
    const gh = vi.fn(() => ({
      stdout: JSON.stringify({
        body: NO_UNCHECKED,
        state: "OPEN",
        url: "https://x/y/pull/5",
      }),
      stderr: "",
      exitCode: 0,
    }));
    const cap = captureStdout();
    const exit = run(["5", "--slug", "ui2"], {
      gh,
      stateDir,
      now: () => NOW,
      uiReview: {
        changedFiles: () => ["a.svelte"],
        home: "/home/none",
      },
    });
    cap.restore();
    expect(exit).toBe(1);
    expect((JSON.parse(cap.writes.join("")) as GuardResult).decision).toBe(
      "blocked",
    );
  });
});

describe("After merge: items (parity with flow-gate-decide)", () => {
  const names: InstallOnlyName[] = [
    { name: "manage", kind: "verb", change: "added" },
  ];
  const VERIFIED = "- [ ] After merge: run `flow manage` and read the window.";
  const ORDINARY = "- [ ] Run `npm run verify` — green";
  const body = (...lines: string[]) => `## Test Steps\n\n${lines.join("\n")}\n`;

  it("clears a body whose only unchecked item is a verified After merge item", () => {
    const r = evaluateMergeGuard(
      body(VERIFIED),
      null,
      1,
      NOW,
      undefined,
      names,
    );
    expect(r).toMatchObject({ decision: "clear", uncheckedItems: [] });
  });

  it("blocks the same body when names are null or absent", () => {
    expect(
      evaluateMergeGuard(body(VERIFIED), null, 1, NOW, undefined, null)
        .decision,
    ).toBe("blocked");
    expect(evaluateMergeGuard(body(VERIFIED), null, 1, NOW).decision).toBe(
      "blocked",
    );
  });

  it("still blocks an unsatisfied UI review when only verified After merge items remain", () => {
    const r = evaluateMergeGuard(
      body(VERIFIED),
      null,
      1,
      NOW,
      {
        required: true,
        satisfied: false,
        reason: "UI review did not run: no UI review record for this PR",
      },
      names,
    );
    expect(r.decision).toBe("blocked");
    expect(r.uncheckedItems[0]).toContain("UI review did not run");
  });

  it("run() merge mode passes the worktree and base to the install-names reader, lazily", () => {
    const worktree = path.join(stateDir, "wt-am");
    fs.mkdirSync(worktree, { recursive: true });
    seedState("am", { pr: 5, repo: "/base/checkout", worktree });
    const view = (b: string) => ({
      stdout: JSON.stringify({
        body: b,
        state: "OPEN",
        url: "https://x/y/pull/5",
        baseRefName: "release",
        headRefOid: "headsha1",
      }),
      stderr: "",
      exitCode: 0,
    });
    const mk = (b: string) =>
      vi.fn((argv: string[]) =>
        argv[1] === "view"
          ? view(b)
          : {
              stdout: JSON.stringify([{ name: "verify", state: "SUCCESS" }]),
              stderr: "",
              exitCode: 0,
            },
      );
    const seen: [string, string | undefined][] = [];
    const installNames = (wt: string, base: string | undefined) => {
      seen.push([wt, base]);
      return names;
    };
    const runMerge = vi.fn(() => ({ exitCode: 0, stderr: "" }));
    const cap = captureStdout();
    const exit = run(["merge", "5", "--slug", "am"], {
      gh: mk(body(VERIFIED)),
      stateDir,
      now: () => NOW,
      resolveSlug: () => null,
      runMerge,
      installNames,
      readWorkflowRuns: () => [],
      uiReview: { changedFiles: () => [], home: "/home/none" },
    });
    cap.restore();
    expect(exit).toBe(0);
    expect(seen).toEqual([[worktree, "origin/release"]]);
    expect(runMerge).toHaveBeenCalled();

    seen.length = 0;
    runMerge.mockClear();
    seedState("am2", { pr: 5, repo: "/base/checkout", worktree });
    const cap2 = captureStdout();
    const exit2 = run(["merge", "5", "--slug", "am2"], {
      gh: mk("## Test Steps\n\n- [x] done\n"),
      stateDir,
      now: () => NOW,
      resolveSlug: () => null,
      runMerge,
      installNames,
      readWorkflowRuns: () => [],
      uiReview: { changedFiles: () => [], home: "/home/none" },
    });
    cap2.restore();
    expect(exit2).toBe(0);
    expect(runMerge).toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it("blocks a mixed body counting only the ordinary item", () => {
    const r = evaluateMergeGuard(
      body(VERIFIED, ORDINARY),
      null,
      1,
      NOW,
      undefined,
      names,
    );
    expect(r.decision).toBe("blocked");
    expect(r.uncheckedItems).toEqual(["Run `npm run verify` — green"]);
  });

  it("merge-mode preconditions thread the names through", () => {
    const state = {
      slug: "s",
      phase: "gating",
      repo: "/r",
      updatedAt: "x",
      pr: 5,
    } as PipelineState;
    const input = {
      body: body(VERIFIED),
      prState: "OPEN",
      state,
      pr: 5,
      checks: { kind: "all-passed" } as const,
      nowMs: NOW,
    };
    expect(
      evaluateMergePreconditions({ ...input, installNames: names }).ok,
    ).toBe(true);
    expect(evaluateMergePreconditions(input).ok).toBe(false);
  });
});
