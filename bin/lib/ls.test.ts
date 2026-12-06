import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildRows as buildRowsImpl,
  formatCloseCell,
  formatCostCell,
  formatEpicCell,
  formatKindCell,
  formatNameCell,
  formatRepoCell,
  printCloseFooter,
  printDetail,
  printOrphanRecovery,
  runLs,
  runLsCli,
  type LsOptions,
  type Row,
} from "./ls";
import * as stateModule from "./state";
import * as tmuxModule from "./tmux";
import * as livenessModule from "./liveness";
import * as manageStateModule from "./epic-manage-state";
import type { ManagerState } from "./epic-manage-state";
import { encodeProjectSegment } from "./session-discovery";
import { computeTotals } from "./run-attribution-unit";
import type { PipelineState } from "./state";
import type { TmuxWindow } from "./tmux";
import type { InstallDriftResult } from "./install-drift";
import { writeManagerRecord, type ManagerRecord } from "./manager-record";

const NOW = Date.UTC(2026, 3, 30, 12, 30, 0); // 2026-04-30T12:30:00Z

/** No-drift stub for `checkDrift` — a required LsOptions field most tests
 * here don't exercise directly (install-drift.test.ts owns the detector's
 * own behaviour; the "update notice seam" describe block below covers the
 * emit/no-emit wiring). */
const NO_DRIFT: () => InstallDriftResult = () => ({ status: "clean" });

/** `buildRows` with `checkDrift` defaulted, so the ~26 existing call sites
 * below don't each need to know about a field they never exercise. Any
 * call site that DOES pass its own `opts` still wins via the spread. */
function buildRows(
  states: PipelineState[],
  windows: TmuxWindow[],
  nowMs: number,
  opts: Partial<LsOptions> = {},
  managers: ManagerState[] = [],
): ReturnType<typeof buildRowsImpl> {
  return buildRowsImpl(
    states,
    windows,
    nowMs,
    {
      checkDrift: NO_DRIFT,
      managerHome: NO_ORCHESTRATORS,
      ...opts,
    },
    managers,
  );
}

/** A manager root that does not exist, so no test reads the real `~/.flow/manager`. */
const NO_ORCHESTRATORS = path.join(os.tmpdir(), "flow-ls-no-orchestrators");

const orchestratorRecord = (repo: string): ManagerRecord => ({
  version: 2,
  repo,
  repoPath: `/r/${repo}`,
  window: `manager-${repo}`,
  mode: "drive",
  startedAt: new Date().toISOString(),
  model: "opus",
  effort: "high",
  heartbeatSec: 60,
  stopWhenIdle: false,
});

function managerRoot(repos: string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flow-ls-mgr-"));
  for (const repo of repos) {
    writeManagerRecord(orchestratorRecord(repo), path.join(root, repo));
  }
  return root;
}

// `runLs` reads the real `~/.flow/state/managers/`; keep every test hermetic.
beforeEach(() => {
  vi.spyOn(manageStateModule, "listManagers").mockReturnValue([]);
});

function sequencer(overrides: Partial<ManagerState> = {}): ManagerState {
  return {
    version: 1,
    epicSlug: "my-epic",
    repo: "/repo",
    window: "manage-my-epic",
    pid: 4242,
    procStartedAt: 1000,
    startedAt: new Date(NOW - 600_000).toISOString(),
    heartbeatAt: new Date(NOW - 4_000).toISOString(),
    pollMs: 3000,
    autonomy: "observe",
    model: "opus",
    effort: "high",
    featureFallback: {},
    status: "running",
    launching: null,
    ...overrides,
  };
}

const ALIVE = { isAlive: () => true, pidStartEpoch: () => 1000 };

function state(overrides: Partial<PipelineState>): PipelineState {
  return {
    slug: "csv-export",
    phase: "starting",
    repo: "/repo",
    worktree: "/repo/wt/csv-export",
    updatedAt: new Date(NOW).toISOString(),
    ...overrides,
  };
}

/** Hermetic real git repo for the repo-scoping suite — `resolveRepoRoot` /
 * `makeSameRepository` shell out to real `git`, so a fixture repo path
 * (rather than a fictional string like `/repo`) is required to exercise the
 * scoping branch instead of always landing on the outside-a-repo fallback. */
function initGitRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-ls-repo-"));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  return dir;
}

function window(overrides: Partial<TmuxWindow>): TmuxWindow {
  const name = overrides.name ?? "csv-export";
  return {
    id: `@${name}`,
    name,
    slug: name,
    activity: NOW / 1000,
    ...overrides,
  };
}

describe(buildRows, () => {
  it("joins state with matching window and pulls phase + activity from state.json", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "csv-export",
          phase: "reviewing",
          pr: 142,
          updatedAt: new Date(NOW - 120_000).toISOString(),
        }),
      ],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "csv-export",
      phase: "reviewing",
      pr: "#142",
      lastActivity: "2m ago",
      annotation: "",
    });
    expect(rows[0].cost).toBeUndefined();
  });

  it("populates Row.prUrl from state.prUrl when present", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "csv-export",
          pr: 142,
          prUrl: "https://github.com/org/repo/pull/142",
        }),
      ],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0].prUrl).toBe("https://github.com/org/repo/pull/142");
  });

  it("leaves Row.prUrl undefined when state has no prUrl (pre-existing state files)", async () => {
    const rows = await buildRows(
      [state({ slug: "csv-export", pr: 142 })],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0].prUrl).toBeUndefined();
  });

  it("annotates state without matching window as (no window)", async () => {
    const rows = await buildRows([state({ slug: "ghost" })], [], NOW);
    expect(rows[0].annotation).toBe("(no window)");
  });

  it("annotates window without matching state as (no state)", async () => {
    const rows = await buildRows([], [window({ name: "manual" })], NOW);
    expect(rows[0].annotation).toBe("(no state)");
    expect(rows[0].phase).toBe("—");
    expect(rows[0].pr).toBe("—");
    expect(rows[0].epic).toBe("");
    // kind: "" is the only legal empty value, documented at bin/lib/ls.ts's
    // unmanaged-window fallback — pin it so a future default change is caught.
    expect(rows[0].kind).toBe("");
  });

  it("shows one row per orchestrator window, with its repo, mode and waiter state, instead of (no state)", async () => {
    const root = managerRoot(["flow", "site"]);
    try {
      const rows = await buildRows(
        [],
        [
          window({ id: "@1", name: "manager-flow", slug: "" }),
          window({ id: "@2", name: "manager-site", slug: "" }),
        ],
        NOW,
        { managerHome: root },
      );
      expect(rows.map((r) => [r.name, r.repo, r.kind, r.annotation])).toEqual([
        ["manager-flow", "flow", "manager", ""],
        ["manager-site", "site", "manager", ""],
      ]);
      expect(rows[0].phase).toBe("managing (drive, waiter stopped)");
      expect(rows[0].needsResumeHint).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("renders no manager row when there is no orchestrator record or its window is closed", async () => {
    const rows = await buildRows([state({ slug: "csv-export" })], [], NOW);
    expect(rows.filter((r) => r.kind === "manager")).toHaveLength(0);
    const root = managerRoot(["flow"]);
    try {
      const closed = await buildRows([], [], NOW, { managerHome: root });
      expect(closed).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("pulls the epic slug from state.epic for an epic-launched pipeline", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "csv-export",
          epic: { slug: "checkout-revamp", featureId: "csv-export" },
        }),
      ],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0].epic).toBe("checkout-revamp");
  });

  it("renders an empty epic field for a non-epic pipeline", async () => {
    const rows = await buildRows([state({ slug: "csv-export" })], [], NOW);
    expect(rows[0].epic).toBe("");
  });

  it.each(["feature", "epic-design", "epic-run"] as const)(
    "buildRows carries the persisted kind %s straight through to the row",
    async (kind) => {
      const rows = await buildRows(
        [state({ slug: "csv-export", kind })],
        [],
        NOW,
      );
      expect(rows[0].kind).toBe(kind);
    },
  );

  it("a kind-less row falls back to epic-design at an epic phase and feature at a non-epic phase", async () => {
    const rows = await buildRows(
      [
        state({ slug: "d", phase: "epic-designing", kind: undefined }),
        state({ slug: "f", phase: "implementing", kind: undefined }),
      ],
      [],
      NOW,
    );
    expect(rows.map((r) => r.kind)).toEqual(["epic-design", "feature"]);
  });

  it("a kind-less epic paused at needs-human reads as epic-design, not feature", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "paused-epic",
          phase: "needs-human",
          kind: undefined,
          phaseLog: [
            { phase: "epic-designing", at: "2026-04-30T12:00:00Z" },
            { phase: "needs-human", at: "2026-04-30T12:05:00Z" },
          ],
        }),
      ],
      [],
      NOW,
    );
    expect(rows[0].kind).toBe("epic-design");
  });

  it("a non-feature row with no state.epic membership falls back to its own slug under EPIC", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "design-thing",
          phase: "epic-designing",
          kind: "epic-design",
        }),
      ],
      [],
      NOW,
    );
    expect(rows[0].epic).toBe("design-thing");
  });

  it("falls back to tmux activity for (no state) rows", async () => {
    const rows = await buildRows(
      [],
      [window({ name: "manual", activity: NOW / 1000 - 90 })],
      NOW,
    );
    expect(rows[0].lastActivity).toBe("1m ago");
  });

  it("renders the pre-worktree window with the supervisor's transitions", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "csv-export",
          phase: "triaging",
          worktree: undefined,
          updatedAt: new Date(NOW - 5_000).toISOString(),
        }),
      ],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0].phase).toBe("triaging");
    expect(rows[0].lastActivity).toBe("5s ago");
  });

  it("renders missing pr as '—'", async () => {
    const rows = await buildRows(
      [state({ slug: "x", pr: undefined })],
      [window({ name: "x" })],
      NOW,
    );
    expect(rows[0].pr).toBe("—");
  });

  it("renders activity for terminal phases (merged) so flow done --merged can audit", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "shipped",
          phase: "merged",
          pr: 99,
          updatedAt: new Date(NOW - 3 * 60 * 60_000).toISOString(),
        }),
      ],
      [window({ name: "shipped" })],
      NOW,
    );
    expect(rows[0].phase).toBe("merged");
    expect(rows[0].lastActivity).toBe("3h ago");
  });

  it("renders — when state.updatedAt is unparseable", async () => {
    const rows = await buildRows(
      [state({ slug: "x", updatedAt: "not-a-date" })],
      [window({ name: "x" })],
      NOW,
    );
    expect(rows[0].lastActivity).toBe("—");
  });

  it("joins state to a renamed window via @flow-slug, not display name", async () => {
    // The user ran `tmux ,` and renamed the display from `csv-export` to
    // something more readable. The @flow-slug option is unchanged; the
    // join must still find the window.
    const rows = await buildRows(
      [state({ slug: "csv-export", phase: "verifying" })],
      [
        window({
          id: "@5",
          name: "csv export prototype",
          slug: "csv-export",
        }),
      ],
      NOW,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("csv-export");
    expect(rows[0].annotation).toBe("");
  });

  it("falls back to display name when @flow-slug is empty (pre-upgrade window)", async () => {
    const rows = await buildRows(
      [state({ slug: "legacy", phase: "implementing" })],
      [window({ id: "@1", name: "legacy", slug: "" })],
      NOW,
    );
    expect(rows[0].annotation).toBe("");
  });

  it("exposes repo as the basename of state.repo for a managed row", async () => {
    const rows = await buildRows(
      [state({ slug: "x", repo: "/Users/me/code/my-project" })],
      [window({ name: "x" })],
      NOW,
    );
    expect(rows[0].repo).toBe("my-project");
  });

  it("leaves repo empty for a (no state) row", async () => {
    const rows = await buildRows([], [window({ name: "manual" })], NOW);
    expect(rows[0].repo).toBe("");
  });

  it("does not double-count a renamed window as both state row and (no state) row", async () => {
    // Regression: if buildRows used `state.slug ↔ window.name` to gate the
    // (no state) emit, a renamed window would appear twice — once as the
    // matched state row, once as an unmanaged "(no state)" row.
    const rows = await buildRows(
      [state({ slug: "csv-export" })],
      [window({ id: "@5", name: "renamed-by-user", slug: "csv-export" })],
      NOW,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].annotation).toBe("");
  });
});

describe("buildRows — sequencer rows", () => {
  it("shows a live sequencer with its heartbeat age and claims its window", async () => {
    const rows = await buildRows(
      [],
      [window({ name: "manage-my-epic" })],
      NOW,
      { liveness: ALIVE },
      [sequencer()],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "manage-my-epic",
      kind: "epic-manage",
      epic: "my-epic",
      phase: "managing",
      lastActivity: "4s ago",
      annotation: "",
      repo: "repo",
    });
    expect(rows.some((r) => r.annotation === "(no state)")).toBe(false);
  });

  it("flags a sequencer stalled once its heartbeat is older than three polls", async () => {
    const rows = await buildRows(
      [],
      [window({ name: "manage-my-epic" })],
      NOW,
      { liveness: ALIVE },
      [sequencer({ heartbeatAt: new Date(NOW - 10_000).toISOString() })],
    );
    expect(rows[0]).toMatchObject({
      phase: "stalled",
      lastActivity: "10s ago",
    });
  });

  it("a parked done sequencer reads as managing, never stalled", async () => {
    const rows = await buildRows([], [], NOW, { liveness: ALIVE }, [
      sequencer({
        status: "done",
        heartbeatAt: new Date(NOW - 3_600_000).toISOString(),
      }),
    ]);
    expect(rows[0]?.phase).toBe("managing");
  });

  it("omits a stopped sequencer's crash-leftover record and leaves its window unclaimed", async () => {
    const rows = await buildRows(
      [],
      [window({ name: "manage-my-epic" })],
      NOW,
      { liveness: { isAlive: () => false } },
      [sequencer()],
    );
    expect(rows.map((r) => [r.name, r.annotation])).toEqual([
      ["manage-my-epic", "(no state)"],
    ]);
  });

  it("renders the sequencer kind cell and never offers it a resume command", async () => {
    const rows = await buildRows([], [], NOW, { liveness: ALIVE }, [
      sequencer(),
    ]);
    expect(formatKindCell(rows[0]!.kind)).toBe("epic-manage");
    expect(rows[0]!.needsResumeHint).toBe(false);
  });
});

describe("buildRows — liveness annotation ('(crashed)')", () => {
  // buildRows' job here is only to WIRE a matched window's livenessOf verdict
  // to the annotation — livenessOf's own dead/stale/alive/unknown logic is
  // liveness.test.ts's job, so every case here spies on livenessOf directly
  // rather than re-deriving a real verdict (no real process probe needed).
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // This whole block is scoped to NON-TERMINAL phases — buildRows checks
  // phase before liveness (see the phase-x-liveness matrix below), so every
  // fixture in THIS block pins an explicit "verifying" phase rather than
  // relying on state()'s default. This assertion instead guards the
  // fixtures elsewhere that DO rely on state()'s default phase and assume
  // it stays non-terminal: the top-level describe("buildRows") block, the
  // waitForCopilot block, and the orphan-recovery footnote block.
  // If "starting" (state()'s default phase) is ever changed to a terminal
  // value, those blocks would silently stop exercising the liveness path
  // they claim to cover.
  it("state()'s default phase is non-terminal (guards this block's premise)", () => {
    expect(stateModule.TERMINAL_PHASE_SET.has(state({}).phase)).toBe(false);
  });

  it("annotates a matched window whose recorded process is dead/stale as (crashed)", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("stale");
    const rows = await buildRows(
      [
        state({
          slug: "csv-export",
          phase: "verifying",
          pid: 4242,
          procStartedAt: 1_700_000_000,
        }),
      ],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0].annotation).toBe("(crashed)");
  });

  it("does not annotate a matched window whose recorded process is alive (regression pin: liveness does not disturb the healthy case)", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("alive");
    const rows = await buildRows(
      [
        state({
          slug: "csv-export",
          phase: "verifying",
          pid: 4242,
          procStartedAt: 1_700_000_000,
        }),
      ],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0].annotation).toBe("");
  });

  it("does not annotate a matched window with no liveness signal (old-format state, unknown verdict — regression pin)", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("unknown");
    const rows = await buildRows(
      [state({ slug: "csv-export", phase: "verifying" })], // no pid/procStartedAt — old-format
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0].annotation).toBe("");
  });

  // Liveness-first verdict matrix: the file-signal verdict outranks window
  // existence, so a live PLAIN pipeline (windowless by design) shows healthy.
  it("windowless + alive ⇒ no annotation (a live plain pipeline is never reaped-looking)", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("alive");
    const rows = await buildRows(
      [
        state({
          slug: "plain-live",
          phase: "verifying",
          pid: 4242,
          procStartedAt: 1_700_000_000,
        }),
      ],
      [],
      NOW,
    );
    expect(rows[0].annotation).toBe("");
  });

  it("windowless + dead/stale ⇒ (crashed)", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("dead");
    const rows = await buildRows(
      [
        state({
          slug: "ghost",
          phase: "verifying",
          pid: 4242,
          procStartedAt: 1_700_000_000,
        }),
      ],
      [],
      NOW,
    );
    expect(rows[0].annotation).toBe("(crashed)");
  });

  it("windowless + unknown (legacy state, no pid signal) ⇒ (no window)", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("unknown");
    const rows = await buildRows(
      [state({ slug: "ghost", phase: "verifying" })],
      [],
      NOW,
    );
    expect(rows[0].annotation).toBe("(no window)");
  });
});

describe("buildRows — phase-aware annotation (terminal phases outrank liveness)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const LIVENESS_VERDICTS = ["alive", "dead", "stale", "unknown"] as const;
  const matrix = stateModule.TERMINAL_PHASES.flatMap((phase) =>
    LIVENESS_VERDICTS.map((verdict) => [phase, verdict] as const),
  );

  // Literal bucket-membership pin, independent of FINISHED_PHASES: the
  // matrix test below derives its expected annotation from the SAME
  // constant the implementation reads, so a bucket misclassification
  // (e.g. someone moves "cancelled" into AWAITING_HUMAN_PHASES) would flip
  // both sides in lockstep and the matrix test would still pass. This
  // table hand-lists every terminal phase's expected annotation so moving
  // a phase between buckets fails the suite.
  const EXPECTED_ANNOTATION_BY_PHASE: Record<string, "(done)" | ""> = {
    merged: "(done)",
    cancelled: "(done)",
    "epic-approved": "(done)",
    gated: "",
    "needs-human": "",
  };

  it("pins every terminal phase's expected annotation bucket by literal", () => {
    expect(Object.keys(EXPECTED_ANNOTATION_BY_PHASE).sort()).toEqual(
      [...stateModule.TERMINAL_PHASES].sort(),
    );
  });

  it.each(matrix)(
    "phase=%s, liveness=%s ⇒ correct bucket annotation, needsResumeHint false",
    async (phase, verdict) => {
      vi.spyOn(livenessModule, "livenessOf").mockReturnValue(verdict);
      const rows = await buildRows(
        [
          state({
            slug: "terminal-row",
            phase,
            pid: 4242,
            procStartedAt: 1_700_000_000,
          }),
        ],
        [], // no window: proves the phase check pre-empts BOTH the liveness
        // verdict and the window-existence fallback, not just the verdict.
        NOW,
      );
      expect(rows[0].annotation).toBe(EXPECTED_ANNOTATION_BY_PHASE[phase]);
      expect(rows[0].needsResumeHint).toBe(false);
    },
  );

  // NEW case, not a re-parametrization of EXPECTED_ANNOTATION_BY_PHASE
  // above: that table's rows carry no `kind`, so the fallback resolves
  // "epic-approved" to "epic-design" and stays green untouched. A row whose
  // persisted kind IS "epic-run" is the carve-out — but ONLY while its run
  // window is still live: its shared state.json's phase describes the
  // design lifecycle, not the run, so a FINISHED phase must render no
  // annotation and no resume hint while the window is present (the row is
  // live, not orphaned).
  it("kind=epic-run at a FINISHED phase with a live window ⇒ empty annotation, needsResumeHint false", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "run-row",
          phase: "epic-approved",
          kind: "epic-run",
        }),
      ],
      [window({ name: "run-row" })],
      NOW,
    );
    expect(rows[0].annotation).toBe("");
    expect(rows[0].needsResumeHint).toBe(false);
  });

  // Regression pin for the finding this PR fixed: without the `window`
  // condition, a FINISHED (or never-launched) epic-run row with no window
  // suppressed "(done)" unconditionally and rendered blank forever,
  // indistinguishable from a genuinely live run. With no window present,
  // "(done)" must render — and must NOT fall through to `livenessOf`
  // (no pid is recorded for the run window, so that path would misread
  // "(crashed)").
  it("kind=epic-run at a FINISHED phase with NO window ⇒ (done), not blank or (crashed)", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "run-row",
          phase: "epic-approved",
          kind: "epic-run",
        }),
      ],
      [],
      NOW,
    );
    expect(rows[0].annotation).toBe("(done)");
    expect(rows[0].needsResumeHint).toBe(false);
  });

  // Regression pin alongside the carve-out above: a "feature" row (or any
  // non-epic-run kind) at a FINISHED phase still renders "(done)".
  it("kind=feature at a FINISHED phase still renders (done) (regression pin)", async () => {
    const rows = await buildRows(
      [
        state({
          slug: "done-row",
          phase: "merged",
          kind: "feature",
        }),
      ],
      [],
      NOW,
    );
    expect(rows[0].annotation).toBe("(done)");
  });

  // Named regression case: this is the bug report. A merged pipeline with a
  // dead recorded pid must read (done), never (crashed).
  it("phase=merged + dead pid ⇒ (done), never (crashed) (regression pin)", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("dead");
    const rows = await buildRows(
      [
        state({
          slug: "merged-row",
          phase: "merged",
          pid: 4242,
          procStartedAt: 1_700_000_000,
        }),
      ],
      [window({ name: "merged-row" })],
      NOW,
    );
    expect(rows[0].annotation).toBe("(done)");
    expect(rows[0].annotation).not.toBe("(crashed)");
  });

  // Story 3: a merged pipeline's (done) label must not depend on whether a
  // pid was ever recorded at all — dead, live, and pid-less all agree.
  it("merged ⇒ (done) regardless of dead pid, live pid, or no pid recorded", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("dead");
    const deadRows = await buildRows(
      [state({ slug: "m1", phase: "merged", pid: 1, procStartedAt: 1 })],
      [],
      NOW,
    );
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("alive");
    const liveRows = await buildRows(
      [state({ slug: "m2", phase: "merged", pid: 2, procStartedAt: 2 })],
      [],
      NOW,
    );
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("unknown");
    const noPidRows = await buildRows(
      [state({ slug: "m3", phase: "merged" })], // no pid/procStartedAt at all
      [],
      NOW,
    );
    expect(deadRows[0].annotation).toBe("(done)");
    expect(liveRows[0].annotation).toBe("(done)");
    expect(noPidRows[0].annotation).toBe("(done)");
  });
});

describe("buildRows — waitForCopilot indicator", () => {
  it("carries waitForCopilot:true onto the row and into the NAME cell", async () => {
    const rows = await buildRows(
      [state({ slug: "csv-export", waitForCopilot: true })],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0]).toMatchObject({ waitForCopilot: true, annotation: "" });
    expect(formatNameCell(rows[0])).toBe("csv-export (wait-copilot)");
  });

  it("leaves waitForCopilot false (no marker) when absent", async () => {
    const rows = await buildRows(
      [state({ slug: "csv-export" })],
      [window({ name: "csv-export" })],
      NOW,
    );
    expect(rows[0].waitForCopilot).toBe(false);
    expect(formatNameCell(rows[0])).toBe("csv-export");
  });

  it("(no state) rows are never wait-copilot", async () => {
    const rows = await buildRows([], [window({ name: "manual" })], NOW);
    expect(rows[0].waitForCopilot).toBe(false);
  });

  it("composes a (no window) drift annotation AND the wait-copilot marker", async () => {
    const rows = await buildRows(
      [state({ slug: "ghost", waitForCopilot: true })],
      [],
      NOW,
    );
    expect(rows[0]).toMatchObject({
      annotation: "(no window)",
      waitForCopilot: true,
    });
    expect(formatNameCell(rows[0])).toBe("ghost (no window) (wait-copilot)");
  });
});

describe("buildRows + cost", () => {
  let projectsRoot: string;

  beforeEach(() => {
    projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "flow-ls-cost-"));
  });

  afterEach(() => {
    fs.rmSync(projectsRoot, { recursive: true, force: true });
  });

  function seedSession(repo: string, slug: string, lines: object[]): void {
    const projectDir = path.join(projectsRoot, encodeProjectSegment(repo));
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, `${slug}.jsonl`),
      lines.map((l) => JSON.stringify(l)).join("\n"),
    );
  }

  it("attaches a CostBreakdown when opts.cost is true", async () => {
    const repo = "/some/repo";
    seedSession(repo, "csv-export", [
      {
        type: "user",
        message: { content: "Use the /flow-pipeline skill for: csv export" },
      },
      {
        type: "assistant",
        message: {
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 1_000_000,
            output_tokens: 0,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
        },
      },
    ]);
    const rows = await buildRows(
      [state({ slug: "csv-export", repo })],
      [window({ name: "csv-export" })],
      NOW,
      { cost: true, projectsRoot },
    );
    expect(rows[0].cost?.hasData).toBe(true);
    expect(rows[0].cost?.total).toBeCloseTo(3, 6);
  });

  it("falls back to the attribution row once the session logs are pruned", async () => {
    const attributionLogPath = path.join(projectsRoot, "attr.jsonl");
    const unit = {
      session_id: "gone",
      model: "claude-sonnet-4-6",
      runs: [["claude-sonnet-4-6", "low", 1]],
      run_costs: [4.5],
      turns: 1,
      tokens: {
        input: 1,
        cache_creation: 0,
        cache_read: 0,
        output: 0,
        total: 1,
      },
      cost_usd: 4.5,
    };
    fs.writeFileSync(
      attributionLogPath,
      `${JSON.stringify({
        version: 1,
        slug: "csv-export",
        pr: null,
        repo: "/no/jsonl/here",
        sessions: [unit],
        spawns: [],
        delegated: [],
        totals: computeTotals([unit as never], [], 0),
        ts: "2026-11-06T00:00:00Z",
        status: "merged",
      })}\n`,
    );
    const rows = await buildRows(
      [state({ slug: "csv-export", repo: "/no/jsonl/here" })],
      [window({ name: "csv-export" })],
      NOW,
      { cost: true, projectsRoot, attributionLogPath },
    );
    expect(rows[0].cost?.hasData).toBe(true);
    expect(rows[0].cost?.total).toBeCloseTo(4.5, 6);
  });

  it("still populates the repo column when opts.cost is true", async () => {
    const rows = await buildRows(
      [state({ slug: "widget-pipeline", repo: "/a/b/widget" })],
      [window({ name: "widget-pipeline" })],
      NOW,
      { cost: true, projectsRoot },
    );
    expect(rows[0].repo).toBe("widget");
  });

  it("returns hasData:false in the cost field when no JSONL exists", async () => {
    const rows = await buildRows(
      [state({ slug: "csv-export", repo: "/no/jsonl/here" })],
      [window({ name: "csv-export" })],
      NOW,
      { cost: true, projectsRoot },
    );
    expect(rows[0].cost).toBeDefined();
    expect(rows[0].cost?.hasData).toBe(false);
  });
});

describe(formatCostCell, () => {
  it("renders — when no data", () => {
    expect(formatCostCell(undefined)).toBe("—");
    expect(
      formatCostCell({
        total: 0,
        byModel: {},
        delegatedUsd: 0,
        unknownModels: [],
        hasData: false,
      }),
    ).toBe("—");
  });

  it("renders $ with two decimals when data is present", () => {
    expect(
      formatCostCell({
        total: 2.345,
        byModel: {},
        delegatedUsd: 0,
        unknownModels: [],
        hasData: true,
      }),
    ).toBe("$2.35");
  });

  it("prefixes with ~ when unknown models inflated under-counting risk", () => {
    expect(
      formatCostCell({
        total: 1.2,
        byModel: {},
        delegatedUsd: 0,
        unknownModels: ["claude-experimental"],
        hasData: true,
      }),
    ).toBe("~$1.20");
  });
});

describe(formatRepoCell, () => {
  it("renders — for an unmanaged (no state) row with no repo", () => {
    expect(formatRepoCell("")).toBe("—");
  });

  it("renders the basename verbatim for a managed row", () => {
    expect(formatRepoCell("my-project")).toBe("my-project");
  });
});

describe(formatEpicCell, () => {
  it("renders — for a pipeline that isn't epic-launched", () => {
    expect(formatEpicCell("")).toBe("—");
  });

  it("renders the epic slug verbatim for an epic-launched pipeline", () => {
    expect(formatEpicCell("checkout-revamp")).toBe("checkout-revamp");
  });
});

describe(formatKindCell, () => {
  it("renders — for the empty-string kind (unmanaged '(no state)' rows only)", () => {
    expect(formatKindCell("")).toBe("—");
  });

  it("renders each PipelineKind verbatim", () => {
    expect(formatKindCell("feature")).toBe("feature");
    expect(formatKindCell("epic-design")).toBe("epic-design");
    expect(formatKindCell("epic-run")).toBe("epic-run");
  });
});

describe("runLsCli (--help / -h short-circuit)", () => {
  // The help check must precede every state read and tmux query so the
  // shim is safe to invoke even when ~/.flow/state/ is unreadable.

  for (const flag of ["--help", "-h"]) {
    it(`exits 0 and prints help when args is ['${flag}']`, async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const err = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const code = await runLsCli([flag]);
      expect(code).toBe(0);
      expect(err).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalled();
      expect(log.mock.calls[0][0]).toMatch(/^flow ls — list active pipelines/);
      log.mockRestore();
      err.mockRestore();
    });
  }

  it("mentions the repository in the printed ls help text", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const code = await runLsCli(["--help"]);
    expect(code).toBe(0);
    const logged = log.mock.calls.map((c) => String(c[0]));
    expect(logged.some((s) => /repositor/i.test(s))).toBe(true);
    log.mockRestore();
  });
});

describe("runLsCli — flag parsing (--all-repos / --all / -a / unknown)", () => {
  // runLsCli dispatches to the real runLs with the real checkInstallDrift,
  // so mock stateModule/tmuxModule (the idiom at the top of this file)
  // rather than letting it read the developer's live ~/.flow state.
  beforeEach(() => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  for (const flag of ["--all-repos", "--all", "-a"]) {
    it(`accepts '${flag}' and exits 0`, async () => {
      const code = await runLsCli([flag]);
      expect(code).toBe(0);
    });
  }

  it("--bogus is still an unknown option, exit 2", async () => {
    const err = vi.spyOn(console, "error");
    const code = await runLsCli(["--bogus"]);
    expect(code).toBe(2);
    expect(err.mock.calls.map((c) => String(c[0])).join("\n")).toContain(
      "flow ls: unknown option '--bogus'",
    );
  });

  it("actually forwards allRepos:true to runLs — a foreign-repo pipeline is hidden by bare 'flow ls' and revealed by --all-repos", async () => {
    // Regression guard: deleting `allRepos` from the `runLsCli`->`runLs`
    // call site would keep every test above green (they only assert
    // exit 0 with an empty state list), so this test seeds a real
    // foreign-repo state and observes the flag's actual effect through
    // the CLI entry point rather than calling `runLs` directly.
    const foreignRepo = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-ls-cli-foreign-"),
    );
    try {
      spawnSync("git", ["init", "-q", "-b", "main"], { cwd: foreignRepo });
      vi.spyOn(stateModule, "listStates").mockReturnValue([
        state({
          slug: "foreign-cli-pipeline",
          repo: foreignRepo,
          phase: "verifying",
        }),
      ]);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

      const bareCode = await runLsCli([]);
      expect(bareCode).toBe(0);
      const bareOut = log.mock.calls.map((c) => String(c[0])).join("\n");
      expect(bareOut).not.toContain("foreign-cli-pipeline");

      log.mockClear();
      const allReposCode = await runLsCli(["--all-repos"]);
      expect(allReposCode).toBe(0);
      const allReposOut = log.mock.calls.map((c) => String(c[0])).join("\n");
      expect(allReposOut).toContain("foreign-cli-pipeline");
    } finally {
      fs.rmSync(foreignRepo, { recursive: true, force: true });
    }
  });
});

describe("runLsCli — --waits and --since", () => {
  beforeEach(() => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [["--since", "2026-12-01"]],
    [["--waits", "--since", "yesterday"]],
    [["--waits", "--since", "2026-02-31"]],
    [["--waits", "--since", "2026-13-01"]],
    [["--waits", "--since"]],
    [["--waits", "--cost"]],
    [["--waits", "--cost", "--detail"]],
  ])("exits 2 for %j", async (args) => {
    expect(await runLsCli(args)).toBe(2);
  });

  it("prints the wait summary instead of the table and exits 0", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const code = await runLsCli(["--waits", "--since", "2026-12-01", "--all"]);
    expect(code).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toBe(
      "no waits on you recorded in this repo yet",
    );
  });

  describe("with a telemetry log", () => {
    let home: string;
    let repo: string;
    let other: string;
    const gated = (ts: string, repoPath: string) =>
      JSON.stringify({
        version: 1,
        ts,
        event: "phase.transition",
        slug: "a",
        repo: repoPath,
        attrs: { from: "gated", to: "merging", since_prev_ms: 60_000 },
      });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), "flow-ls-home-"));
      repo = fs.realpathSync(initGitRepo());
      other = fs.realpathSync(initGitRepo());
      fs.mkdirSync(path.join(home, ".flow", "telemetry"), { recursive: true });
      fs.writeFileSync(
        path.join(home, ".flow", "telemetry", "events.jsonl"),
        [
          gated("2026-11-01T10:00:00.000Z", repo),
          gated("2026-12-02T10:00:00.000Z", repo),
          gated("2026-12-02T11:00:00.000Z", other),
        ].join("\n"),
      );
      vi.stubEnv("HOME", home);
      vi.spyOn(process, "cwd").mockReturnValue(repo);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      for (const d of [home, repo, other])
        fs.rmSync(d, { recursive: true, force: true });
    });

    const summary = async (args: string[]): Promise<string> => {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      expect(await runLsCli(args)).toBe(0);
      return String(log.mock.calls[0][0]);
    };

    it("applies --since and, with --all, every repo", async () => {
      expect(
        await summary(["--waits", "--since", "2026-12-01", "--all"]),
      ).toContain("all pauses waiting on you — 2 pauses");
    });

    it("scopes to the current repo by default", async () => {
      expect(await summary(["--waits", "--since", "2026-12-01"])).toContain(
        "all pauses waiting on you — 1 pause,",
      );
    });
  });
});

describe("runLs — attention lists", () => {
  let mine: string;
  let managerHome: string;

  beforeEach(() => {
    mine = initGitRepo();
    managerHome = fs.mkdtempSync(path.join(os.tmpdir(), "flow-ls-mgr-"));
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "waiting-one" }),
    ]);
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("alive");
  });

  afterEach(() => {
    fs.rmSync(mine, { recursive: true, force: true });
    fs.rmSync(managerHome, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const run = async (notifyOn: boolean) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    log.mockClear();
    const code = await runLs({
      cwd: mine,
      managerHome,
      notifyOn,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    return log.mock.calls.map((c) => String(c[0])).join("\n");
  };

  it("lists a waiting pipeline after the table, with the notices hint when notices are off", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({
        slug: "waiting-one",
        repo: mine,
        phase: "plan-pending-review",
        updatedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      }),
    ]);
    const out = await run(false);
    expect(out.indexOf("Waiting on you")).toBeGreaterThan(out.indexOf("PHASE"));
    expect(out).toContain("waiting-one — plan is waiting for your approval");
    expect(out).toContain("desktop notices are off");
    expect(out).not.toContain("Watchers");
    expect(await run(true)).not.toContain("desktop notices are off");
  });

  it("lists an orchestrator whose waiter is gone as a stopped watcher, even with no pipelines", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    writeManagerRecord(
      orchestratorRecord("flow"),
      path.join(managerHome, "flow"),
    );
    const out = await run(false);
    expect(out).toContain("flow ls: no active pipelines");
    expect(out).toContain("manager-flow waiter — stopped");
  });

  it("re-arms each orchestrator record once per ls", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    for (const repo of ["flow", "site"]) {
      writeManagerRecord(
        orchestratorRecord(repo),
        path.join(managerHome, repo),
      );
    }
    const seen: string[] = [];
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await runLs({
      cwd: mine,
      managerHome,
      notifyOn: false,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
      rearm: (home, record) =>
        void seen.push(`${path.basename(home)}:${record.window}`),
    });
    expect(seen).toEqual(["flow:manager-flow", "site:manager-site"]);
  });
});

describe("runLs empty state (Story 5 cross-verb voice)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("prints the 'flow ls:'-prefixed empty-state line when no pipelines exist", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toBe("flow ls: no active pipelines");
  });
});

describe("runLs — printed table header", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("the header row includes an EPIC column (unit-automates PR Test Steps item 4: `bun bin/flow ls | head -1 | grep -q 'EPIC'`)", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "some-pipeline", phase: "verifying", repo: "/repo" }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const headerLine = String(log.mock.calls[0][0]);
    expect(headerLine).toContain("EPIC");
  });

  it("the header row includes a KIND column, and a data row renders its cell", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({
        slug: "some-pipeline",
        phase: "verifying",
        repo: "/repo",
        kind: "feature",
      }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const headerLine = String(log.mock.calls[0][0]);
    const kindHeaderIndex = headerLine.indexOf("KIND");
    expect(kindHeaderIndex).toBeGreaterThan(-1);

    // Not just "the word appears somewhere" — the data row must actually
    // render a kind value at (roughly) the same column as the header.
    const dataLine = String(
      log.mock.calls.find((call) =>
        String(call[0]).includes("some-pipeline"),
      )?.[0],
    );
    expect(dataLine).toContain("feature");
  });
});

describe("runLs — PR column linking (bin/lib/link.ts)", () => {
  let origIsTTY: boolean | undefined;
  let origNoColor: string | undefined;
  let origNoHyperlinks: string | undefined;

  beforeEach(() => {
    origIsTTY = process.stdout.isTTY;
    origNoColor = process.env.NO_COLOR;
    origNoHyperlinks = process.env.FLOW_NO_HYPERLINKS;
    delete process.env.NO_COLOR;
    delete process.env.FLOW_NO_HYPERLINKS;
  });

  afterEach(() => {
    Object.defineProperty(process.stdout, "isTTY", {
      value: origIsTTY,
      configurable: true,
      writable: true,
    });
    if (origNoColor === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = origNoColor;
    if (origNoHyperlinks === undefined) delete process.env.FLOW_NO_HYPERLINKS;
    else process.env.FLOW_NO_HYPERLINKS = origNoHyperlinks;
    vi.restoreAllMocks();
  });

  function setIsTTY(value: boolean | undefined): void {
    Object.defineProperty(process.stdout, "isTTY", {
      value,
      configurable: true,
      writable: true,
    });
  }

  it("on a TTY, links the PR cell with the bare '#123' as its visible label", async () => {
    setIsTTY(true);
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({
        slug: "linked-pipeline",
        phase: "gated",
        pr: 123,
        prUrl: "https://github.com/org/repo/pull/123",
      }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "linked-pipeline" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const dataLine = String(
      log.mock.calls.find((call) =>
        String(call[0]).includes("linked-pipeline"),
      )?.[0],
    );
    expect(dataLine).toContain(
      "\x1b]8;;https://github.com/org/repo/pull/123\x1b\\#123\x1b]8;;\x1b\\",
    );
    // The label is the narrow '#123' cell, never the full URL.
    expect(dataLine).not.toContain(
      "]#123https://github.com/org/repo/pull/123[",
    );
  });

  it("a PR-less row stays bare even on a TTY", async () => {
    setIsTTY(true);
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "no-pr-pipeline", phase: "implementing" }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "no-pr-pipeline" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const dataLine = String(
      log.mock.calls.find((call) =>
        String(call[0]).includes("no-pr-pipeline"),
      )?.[0],
    );
    expect(dataLine).not.toContain("\x1b]8;;");
    expect(dataLine).toContain("—");
  });

  it("every row's visible column width is identical with and without OSC 8 escapes", async () => {
    setIsTTY(true);
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({
        slug: "linked-pipeline",
        phase: "gated",
        pr: 123,
        prUrl: "https://github.com/org/repo/pull/123",
      }),
      state({ slug: "bare-pipeline", phase: "implementing" }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "linked-pipeline" }),
      window({ name: "bare-pipeline" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);

    const lines = log.mock.calls.map((c) => String(c[0]));
    const strip = (s: string) =>
      s.replace(/\x1b\]8;;.*?\x1b\\|\x1b\[[0-9;]*m/g, "");
    // The LAST ACTIVITY column starts at the same visible offset on every
    // line once escapes are stripped — proof the width math accounted for
    // the OSC 8 bytes rather than padding to their raw byte length.
    const lastActivityOffsets = lines.map((l) => strip(l).indexOf("ago"));
    // Only compare lines that actually have a "last activity" cell.
    const withOffset = lastActivityOffsets.filter((i) => i >= 0);
    expect(new Set(withOffset).size).toBeLessThanOrEqual(1);
  });
});

describe("runLs — orphan recovery footnote", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("surfaces `flow feature resume <slug>` below the table for an orphan ('(no window)') row", async () => {
    // A PAST-`starting` crash for `ghost` with no matching tmux window → buildRows
    // annotates it `(no window)` and the recovery footnote prints its restart
    // command. (phase must be past `starting`, else the lazy reaper would silently
    // reap it as a never-started orphan rather than offer a resume.)
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "ghost", phase: "verifying", repo: "/repo" }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("flow feature resume ghost");
  });

  it("surfaces `flow feature resume <slug>` below the table for a (crashed) row (window present, process dead/stale)", async () => {
    // A window IS matched for the slug, but the file-signal liveness check
    // reports the recorded process dead/stale — buildRows annotates
    // "(crashed)" and printOrphanRecovery's widened filter must still catch
    // it (not just the "(no window)" case).
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "zombie", phase: "verifying", repo: "/repo" }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "zombie" }),
    ]);
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("dead");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("(crashed)");
    expect(out).toContain("flow feature resume zombie");
  });

  it("preserved behaviour: phase=reviewing + dead pid ⇒ (crashed) and present in the footer", async () => {
    // Pins a second non-terminal phase (not just 'verifying') through the
    // same crashed+footer path, so the phase-first branch is proven not to
    // special-case 'verifying' specifically.
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({
        slug: "reviewing-zombie",
        phase: "reviewing",
        repo: "/repo",
        pid: 4242,
        procStartedAt: 1_700_000_000,
      }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "reviewing-zombie" }),
    ]);
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("dead");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("(crashed)");
    expect(out).toContain("flow feature resume reviewing-zombie");
  });

  it("does NOT surface a merged pipeline under 'pipelines needing resume', even with a dead recorded pid", async () => {
    // Sibling to the (crashed) case above, opposite outcome: a finished
    // pipeline is never a resume candidate, regardless of liveness.
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({
        slug: "done-pipeline",
        phase: "merged",
        repo: "/repo",
        pid: 4242,
        procStartedAt: 1_700_000_000,
      }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("dead");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("done-pipeline (done)");
    expect(out).not.toContain("pipelines needing resume");
    expect(out).not.toContain("flow feature resume done-pipeline");
  });

  it("footer eligibility follows needsResumeHint, not the annotation string (decoupling guard)", () => {
    // Real buildRows always sets annotation and needsResumeHint together
    // (by design — see the phase-first block's comment), so this
    // deliberately hand-builds a Row[] that decouples them: a row whose
    // annotation happens to read "(crashed)" but whose needsResumeHint is
    // false must be ABSENT from the footer, and the converse (annotation
    // "" but needsResumeHint true) must be PRESENT. This is the only
    // regression guard against printOrphanRecovery silently reverting to
    // string-matching the annotation instead of reading needsResumeHint.
    const falseFlagCrashed: Row = {
      name: "false-flag",
      repo: "/repo",
      kind: "feature",
      epic: "",
      phase: "merged",
      pr: "—",
      lastActivity: "—",
      annotation: "(crashed)",
      close: "—",
      needsResumeHint: false,
      waitForCopilot: false,
    };
    const trueFlagHealthyLooking: Row = {
      name: "true-flag",
      repo: "/repo",
      kind: "feature",
      epic: "",
      phase: "verifying",
      pr: "—",
      lastActivity: "—",
      annotation: "",
      close: "—",
      needsResumeHint: true,
      waitForCopilot: false,
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    printOrphanRecovery([falseFlagCrashed, trueFlagHealthyLooking]);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).not.toContain("flow feature resume false-flag");
    expect(out).toContain("flow feature resume true-flag");
  });

  it("names the epic command for an orphaned epic-design row and epic-run row, never flow feature resume", () => {
    const base: Row = {
      name: "",
      repo: "/repo",
      kind: "epic-design",
      epic: "",
      phase: "epic-designing",
      pr: "—",
      lastActivity: "—",
      annotation: "(crashed)",
      close: "—",
      needsResumeHint: true,
      waitForCopilot: false,
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    printOrphanRecovery([
      { ...base, name: "design-row", kind: "epic-design" },
      { ...base, name: "run-row", kind: "epic-run" },
    ]);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("flow epic create --resume design-row");
    expect(out).toContain("flow epic run run-row");
    expect(out).not.toContain("flow feature resume");
  });

  it("prints no recovery footnote when every pipeline has a live window", async () => {
    // Non-orphan output must be unchanged — no `flow feature resume` line leaks.
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "csv-export", repo: "/repo" }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "csv-export" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).not.toMatch(/flow feature resume/);
  });
});

describe("runLs — lazy orphan reaper (Task 6)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reaps a stale phase=starting no-window orphan (absent) but keeps a past-starting (no window) resume hint", async () => {
    // A never-started orphan: phase `starting`, no window, updatedAt far older
    // than the grace window (NOW is months before the real Date.now() runLs
    // uses). A past-`starting` crash with no window is a legitimately resumable
    // pipeline and must survive the sweep with its `(no window)` annotation.
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "reap-ls-stale", phase: "starting", repo: "/repo" }),
      state({ slug: "reap-ls-crashed", phase: "verifying", repo: "/repo" }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    // Stub the reaper's delete so it never touches the real ~/.flow.
    const del = vi.spyOn(stateModule, "deleteState").mockReturnValue(true);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });

    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    // The stale starting/no-window orphan was reaped: deleted + not shown.
    expect(del).toHaveBeenCalledWith("reap-ls-stale", undefined);
    expect(out).not.toContain("reap-ls-stale");
    // The past-starting crash survives with its resume hint.
    expect(out).toContain("reap-ls-crashed");
    expect(out).toContain("(no window)");
  });

  it("reaps a foreign-repo stale starting orphan under a bare (repo-scoped) flow ls", async () => {
    // The reap runs over the UNFILTERED survivor set, before the repo
    // partition — a foreign repo's never-started orphan must not be
    // strandable just because a bare `flow ls` would otherwise hide it.
    const localRepo = initGitRepo();
    const foreignRepo = initGitRepo();
    try {
      vi.spyOn(stateModule, "listStates").mockReturnValue([
        state({
          slug: "foreign-reap-stale",
          phase: "starting",
          repo: foreignRepo,
        }),
      ]);
      vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
      const del = vi.spyOn(stateModule, "deleteState").mockReturnValue(true);
      vi.spyOn(console, "log").mockImplementation(() => undefined);

      // Awaited properly (not returned from inside try/finally): the
      // previous shape returned the promise while `finally` synchronously
      // deleted both fixture repos, passing only because repo resolution
      // happened to precede the first `await` inside `runLs`.
      const code = await runLs({
        cwd: localRepo,
        checkUpdate: () => ({ status: "current" }),
        checkDrift: NO_DRIFT,
      });
      expect(code).toBe(0);
      expect(del).toHaveBeenCalledWith("foreign-reap-stale", undefined);
    } finally {
      fs.rmSync(localRepo, { recursive: true, force: true });
      fs.rmSync(foreignRepo, { recursive: true, force: true });
    }
  });
});

describe("runLs — repo scoping", () => {
  let localRepo: string;
  let foreignRepo: string;

  beforeEach(() => {
    localRepo = initGitRepo();
    foreignRepo = initGitRepo();
  });

  afterEach(() => {
    fs.rmSync(localRepo, { recursive: true, force: true });
    fs.rmSync(foreignRepo, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("hides a foreign-repo pipeline by default and reveals it with allRepos", async () => {
    // `foreign-pipeline` deliberately has NO matching tmux window: buildRows
    // only receives the repo-filtered `states`, so a foreign state's window
    // (if any) would otherwise get misclassified as an unmanaged "(no
    // state)" row (documented, deliberate fail-open — see the sibling
    // "keeps an unmanaged (no state) row" case) — omitting the window here
    // keeps this case's assertions about the STATE-level hide focused.
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "local-pipeline", repo: localRepo, phase: "verifying" }),
      state({
        slug: "foreign-pipeline",
        repo: foreignRepo,
        phase: "verifying",
      }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "local-pipeline" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      cwd: localRepo,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    let out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("local-pipeline");
    expect(out).not.toContain("foreign-pipeline");
    // `foreign-pipeline` has no window, so it also needs a resume once
    // revealed — the footer's parenthetical reflects that.
    expect(out).toContain(
      "1 pipeline in other repos hidden (1 needs resume) — show them with 'flow ls --all-repos'",
    );

    log.mockClear();
    const allReposCode = await runLs({
      cwd: localRepo,
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(allReposCode).toBe(0);
    out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("local-pipeline");
    expect(out).toContain("foreign-pipeline");
    expect(out).not.toContain("hidden — show them");
  });

  it("prints the repo-scoped empty-state line naming the hidden-elsewhere count", async () => {
    // No window for `foreign-only` either — see the comment on the sibling
    // "hides a foreign-repo pipeline" case above for why.
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "foreign-only", repo: foreignRepo, phase: "verifying" }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      cwd: localRepo,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    // `foreign-only` has no window, so — matching the non-empty footer's
    // `(N needs resume)` parenthetical — the empty-state line carries it too.
    expect(log.mock.calls[0][0]).toBe(
      "flow ls: no pipelines in this repo (1 in other repos (1 needs resume) — show them with 'flow ls --all-repos')",
    );
  });

  it("does not re-emit a hidden foreign-repo pipeline as an unmanaged '(no state)' row", async () => {
    // Regression for the bug where buildRows received the repo-FILTERED
    // `states` but the UNFILTERED `windows`: `matchedWindowIds` was built
    // only from the filtered states, so the unclaimed-window loop
    // re-emitted the hidden foreign-repo pipeline's own window as a
    // synthetic `<slug> (no state)` row — even though a state file DOES
    // exist for it (it's merely hidden by repo scope, not unmanaged).
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "local-pipeline", repo: localRepo, phase: "verifying" }),
      state({
        slug: "foreign-with-window",
        repo: foreignRepo,
        phase: "verifying",
      }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "local-pipeline" }),
      window({ name: "foreign-with-window" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      cwd: localRepo,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("local-pipeline");
    expect(out).not.toContain("foreign-with-window");
    expect(out).not.toContain("(no state)");
    expect(out).toContain(
      "1 pipeline in other repos hidden — show them with 'flow ls --all-repos'",
    );
  });

  it("keeps an unmanaged (no state) row regardless of repo scope — it fails open by construction", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "local-pipeline", repo: localRepo }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "local-pipeline" }),
      window({ name: "untracked-window" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      cwd: localRepo,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("untracked-window");
    expect(out).toContain("(no state)");
  });

  it("keeps a linked-worktree cwd's own rows under the default repo scope", async () => {
    const worktreeDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-ls-worktree-"),
    );
    fs.rmSync(worktreeDir, { recursive: true, force: true });
    spawnSync("git", ["config", "user.email", "test@example.com"], {
      cwd: localRepo,
    });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: localRepo });
    fs.writeFileSync(path.join(localRepo, "README.md"), "hello\n");
    spawnSync("git", ["add", "README.md"], { cwd: localRepo });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: localRepo });
    spawnSync("git", ["worktree", "add", "-b", "feature-branch", worktreeDir], {
      cwd: localRepo,
    });
    try {
      vi.spyOn(stateModule, "listStates").mockReturnValue([
        state({ slug: "wt-pipeline", repo: fs.realpathSync(localRepo) }),
      ]);
      vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
        window({ name: "wt-pipeline" }),
      ]);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

      const code = await runLs({
        cwd: worktreeDir,
        checkUpdate: () => ({ status: "current" }),
        checkDrift: NO_DRIFT,
      });
      expect(code).toBe(0);
      expect(log.mock.calls.map((c) => String(c[0])).join("\n")).toContain(
        "wt-pipeline",
      );
    } finally {
      spawnSync("git", ["worktree", "remove", "--force", worktreeDir], {
        cwd: localRepo,
      });
      fs.rmSync(worktreeDir, { recursive: true, force: true });
    }
  });

  it("fails OPEN outside a git repo: full table on stdout, one dimmed note on stderr", async () => {
    const outsideDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-ls-outside-"),
    );
    try {
      vi.spyOn(stateModule, "listStates").mockReturnValue([
        state({ slug: "local-pipeline", repo: localRepo }),
        state({ slug: "foreign-pipeline", repo: foreignRepo }),
      ]);
      vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
        window({ name: "local-pipeline" }),
        window({ name: "foreign-pipeline" }),
      ]);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const err = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      const code = await runLs({
        cwd: outsideDir,
        checkUpdate: () => ({ status: "current" }),
        checkDrift: NO_DRIFT,
      });
      expect(code).toBe(0);
      const out = log.mock.calls.map((c) => String(c[0])).join("\n");
      expect(out).toContain("local-pipeline");
      expect(out).toContain("foreign-pipeline");
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0][0])).toContain(
        "not in a git repo — showing every pipeline",
      );
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("footer/table agreement: a crashed foreign-repo pipeline's (1 needs resume) matches exactly one --all-repos recovery line", async () => {
    // A TERMINAL-phase local anchor keeps `rows` non-empty in the default
    // scope (so printHiddenRepos actually runs) without itself being
    // affected by the global `livenessOf` mock below (TERMINAL_PHASE_SET
    // short-circuits before needsResume ever calls it). No window for
    // `foreign-zombie` — see the comment on "hides a foreign-repo pipeline"
    // above for why.
    vi.spyOn(stateModule, "listStates").mockReturnValue([
      state({ slug: "local-anchor", repo: localRepo, phase: "merged" }),
      state({ slug: "foreign-zombie", phase: "verifying", repo: foreignRepo }),
    ]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "local-anchor" }),
    ]);
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("dead");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await runLs({
      cwd: localRepo,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    let out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain(
      "1 pipeline in other repos hidden (1 needs resume) — show them with 'flow ls --all-repos'",
    );

    log.mockClear();
    const allReposCode = await runLs({
      cwd: localRepo,
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(allReposCode).toBe(0);
    out = log.mock.calls.map((c) => String(c[0])).join("\n");
    const resumeLines = out
      .split("\n")
      .filter((l) => l.includes("flow feature resume"));
    expect(resumeLines).toHaveLength(1);
    expect(resumeLines[0]).toContain("flow feature resume foreign-zombie");
  });
});

describe("runLs — sequencer rows", () => {
  let mine: string;
  let other: string;

  beforeEach(() => {
    mine = initGitRepo();
    other = initGitRepo();
  });

  afterEach(() => {
    fs.rmSync(mine, { recursive: true, force: true });
    fs.rmSync(other, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("shows this repo's sequencer, hides another repo's, and never mislabels either window (no state)", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([]);
    vi.spyOn(manageStateModule, "listManagers").mockReturnValue([
      sequencer({ repo: mine }),
      sequencer({
        repo: other,
        epicSlug: "their-epic",
        window: "manage-their-epic",
      }),
    ]);
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("alive");
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([
      window({ name: "manage-my-epic" }),
      window({ name: "manage-their-epic" }),
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const code = await runLs({
      cwd: mine,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("manage-my-epic");
    expect(out).toContain("epic-manage");
    expect(out).not.toContain("manage-their-epic");
    expect(out).not.toContain("(no state)");
  });

  it("--all-repos shows every repo's sequencer", async () => {
    vi.spyOn(stateModule, "listStates").mockReturnValue([]);
    vi.spyOn(manageStateModule, "listManagers").mockReturnValue([
      sequencer({ repo: mine }),
      sequencer({
        repo: other,
        epicSlug: "their-epic",
        window: "manage-their-epic",
      }),
    ]);
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("alive");
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await runLs({
      cwd: mine,
      allRepos: true,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("manage-my-epic");
    expect(out).toContain("manage-their-epic");
  });
});

describe("runLs — update notice seam", () => {
  // Pin `cwd` to a real, hermetic git repo rather than relying on the
  // ambient `process.cwd()` being one: these tests assert EXACT stderr
  // call counts, and an ambient cwd outside any git repo would add the
  // "not in a git repo" fail-open notice as an extra console.error call,
  // desyncing the count from what the ambient environment happens to be.
  let repoDir: string;

  beforeEach(() => {
    repoDir = initGitRepo();
    vi.spyOn(stateModule, "listStates").mockReturnValue([]);
    vi.spyOn(tmuxModule, "listWindows").mockReturnValue([]);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    fs.rmSync(repoDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("should print an update notice to stderr when checkUpdate reports behind", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const code = await runLs({
      cwd: repoDir,
      checkUpdate: () => ({
        status: "behind",
        behind: 2,
        upgradeCmd: "flow install --upgrade",
      }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toContain("2 commits behind");
  });

  it("should not print a notice when checkUpdate reports current", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const code = await runLs({
      cwd: repoDir,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    expect(err).not.toHaveBeenCalled();
  });

  it("should not print a notice when checkUpdate reports skipped", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const code = await runLs({
      cwd: repoDir,
      checkUpdate: () => ({ status: "skipped", reason: "fetch-failed" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    expect(err).not.toHaveBeenCalled();
  });

  it("should print a drift notice to stderr when checkDrift reports drift", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const code = await runLs({
      cwd: repoDir,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: () => ({
        status: "drifted",
        entries: [
          { kind: "missing", displayName: "flow-foo", target: "/x/flow-foo" },
        ],
      }),
    });
    expect(code).toBe(0);
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toContain("flow install --upgrade");
  });

  it("should not print a drift notice when checkDrift reports clean", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const code = await runLs({
      cwd: repoDir,
      checkUpdate: () => ({ status: "current" }),
      checkDrift: NO_DRIFT,
    });
    expect(code).toBe(0);
    expect(err).not.toHaveBeenCalled();
  });
});

describe("printDetail", () => {
  it("lists delegated headless spend so the parts sum to the total", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      printDetail([
        {
          name: "csv-export",
          cost: {
            total: 5,
            byModel: { "claude-sonnet-4-6": 3 },
            delegatedUsd: 2,
            unknownModels: [],
            hasData: true,
          },
        } as unknown as Row,
      ]);
      const out = log.mock.calls.map((c) => String(c[0])).join("\n");
      expect(out).toContain("csv-export:");
      expect(out).toContain("delegated (headless) $2.00");
    } finally {
      log.mockRestore();
    }
  });
});

describe("CLOSE? column", () => {
  const open = [{ id: 1, title: "t", source: "x", at: "t" }];
  const rowsFor = (...states: PipelineState[]) => buildRows(states, [], NOW);

  it("reads yes for a merged row with nothing open and keeps (done)", async () => {
    const [r] = await rowsFor(state({ phase: "merged", kind: "feature" }));
    expect(r.close).toBe("yes");
    expect(r.annotation).toBe("(done)");
  });

  it("reads no: N open for a merged row with open items and drops (done)", async () => {
    const [r] = await rowsFor(
      state({
        phase: "merged",
        kind: "feature",
        untracked: [...open, { ...open[0], id: 2 }],
      }),
    );
    expect(r.close).toBe("no: 2 open");
    expect(r.annotation).toBe("");
  });

  it("reads a resolved ledger as yes", async () => {
    const [r] = await rowsFor(
      state({
        phase: "cancelled",
        kind: "feature",
        untracked: [{ ...open[0], droppedAt: "t" }],
      }),
    );
    expect(r.close).toBe("yes");
  });

  it("reads no: PR gated, no: stalled and no: waiting on you for those phases", async () => {
    const rows = await rowsFor(
      state({ slug: "a", phase: "gated", kind: "feature" }),
      state({ slug: "b", phase: "needs-human", kind: "feature" }),
      state({ slug: "c", phase: "plan-pending-review", kind: "feature" }),
    );
    expect(rows.map((r) => r.close)).toEqual([
      "no: PR gated",
      "no: stalled",
      "no: waiting on you",
    ]);
  });

  it("reads no: crashed for a non-terminal row annotated crashed, and — for a running one", async () => {
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("dead");
    const crashed = await rowsFor(
      state({ phase: "implementing", kind: "feature" }),
    );
    expect(crashed[0].annotation).toBe("(crashed)");
    expect(crashed[0].close).toBe("no: crashed");
    vi.spyOn(livenessModule, "livenessOf").mockReturnValue("alive");
    const [running] = await rowsFor(
      state({ phase: "implementing", kind: "feature" }),
    );
    expect(running.close).toBe("—");
  });

  it("keeps epic rows on today's (done) logic with a — cell", async () => {
    const [r] = await rowsFor(
      state({ phase: "epic-approved", kind: "epic-design", untracked: open }),
    );
    expect(r.close).toBe("—");
    expect(r.annotation).toBe("(done)");
  });

  it("formatCloseCell maps a verdict and the crashed flag", () => {
    expect(
      formatCloseCell(
        { kind: "n/a", reason: "", openItems: [], steps: [] },
        true,
      ),
    ).toBe("—");
    expect(
      formatCloseCell(
        { kind: "working", reason: "r", openItems: [], steps: [] },
        true,
      ),
    ).toBe("no: crashed");
  });

  it("prints a dim footer counting safe-to-close windows, and nothing at zero", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const mk = (close: string): Row => ({
      name: close,
      repo: "r",
      kind: "feature",
      epic: "",
      phase: "merged",
      pr: "—",
      lastActivity: "—",
      annotation: "",
      close,
      needsResumeHint: false,
      waitForCopilot: false,
    });
    printCloseFooter([mk("no: 1 open")]);
    expect(log).not.toHaveBeenCalled();
    printCloseFooter([mk("yes"), mk("yes"), mk("no: 1 open")]);
    const out = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(out).toContain("2 windows safe to close — flow done --merged");
    printCloseFooter([mk("yes")]);
    expect(log.mock.calls.map((c) => String(c[0])).join("\n")).toContain(
      "1 window safe to close",
    );
    log.mockRestore();
  });
});
