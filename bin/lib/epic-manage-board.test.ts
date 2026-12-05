import { describe, expect, it } from "vitest";
import type { GuardResult } from "./epic-manage-guard";
import { NOTIFY_PHASES, OWNER_NEEDED_PHASES } from "./owner-needed-phases";
import {
  ownerNeededFor,
  renderManageBoard,
  type BoardModel,
} from "./epic-manage-board";
import type { EpicManifest, Feature } from "./epic-manifest-schema";
import { reconcile } from "./epic-reconcile";
import type { EpicRunState } from "./epic-run-state";
import type { PipelineState } from "./state";

const EPIC = "my-epic";

const feat = (
  id: string,
  dependsOn: string[] = [],
  waitFor?: string,
): Feature => ({
  id,
  title: id,
  description: id,
  dependsOn,
  ...(waitFor ? { waitFor } : {}),
});

const manifest = (...features: Feature[]): EpicManifest => ({
  epicId: EPIC,
  prompt: "p",
  createdAt: "2026-10-26",
  features,
});

const stateOf = (
  slug: string,
  phase: string,
  over: Partial<PipelineState> = {},
): PipelineState => ({
  slug,
  phase,
  repo: "/repo",
  updatedAt: "2026-10-26T00:00:00Z",
  ...over,
});

function reconciled(
  m: EpicManifest,
  bound: Record<string, string>,
  states: PipelineState[],
) {
  const runState: EpicRunState = {
    epicSlug: EPIC,
    repo: "/repo",
    manifestPath: "/repo/m.json",
    manifestSha: "s",
    createdAt: "t",
    updatedAt: "t",
    features: Object.fromEntries(
      Object.entries(bound).map(([id, slug]) => [
        id,
        { slug, launchedAt: "x" },
      ]),
    ),
  };
  return reconcile({
    manifest: m,
    runState,
    readFeatureState: (slug) => states.find((s) => s.slug === slug) ?? null,
    maxParallel: 3,
  });
}

const noGuard: GuardResult = {
  verdicts: [],
  globalDrift: [],
  boundDrift: [],
  observedMerged: [],
};

function model(over: Partial<BoardModel> = {}): BoardModel {
  const m = manifest(feat("alpha"), feat("beta", ["alpha"]));
  return {
    epicSlug: EPIC,
    result: reconciled(m, {}, []),
    manager: {
      model: "opus",
      effort: "high",
      autonomy: "observe",
      featureFallback: {},
    },
    headSha: "abc1234",
    notifyOn: true,
    ownerNeeded: [],
    guard: {
      ...noGuard,
      verdicts: [{ id: "alpha", action: "launch", overrides: {} }],
    },
    github: { ok: true, ageMs: 12_000 },
    updatedAt: "2026-10-26T12:00:00Z",
    final: false,
    ...over,
  };
}

describe("renderManageBoard snapshots", () => {
  it("idle: nothing launched, nothing needed", () => {
    expect(renderManageBoard(model())).toMatchSnapshot();
  });

  it("launching: one flow epic launch in flight", () => {
    const m = manifest(feat("alpha"), feat("beta"));
    expect(
      renderManageBoard(
        model({
          result: reconciled(m, {}, []),
          guard: {
            ...noGuard,
            verdicts: [
              { id: "alpha", action: "launching" },
              { id: "beta", action: "capacity" },
            ],
          },
        }),
      ),
    ).toMatchSnapshot();
  });

  it("drift: bound and global drift name the pointer", () => {
    const m = manifest(feat("alpha"), feat("beta"));
    expect(
      renderManageBoard(
        model({
          result: reconciled(m, { alpha: "alpha-old" }, []),
          guard: {
            verdicts: [
              {
                id: "beta",
                action: "drift",
                reason: "a merged PR #9 is on branch 'beta'",
              },
            ],
            globalDrift: [
              "the epic's launch record names 'ghost', which the manifest no longer has",
            ],
            boundDrift: [
              {
                id: "alpha",
                reason:
                  "alpha was launched as 'alpha-old', but that pipeline no longer exists",
              },
            ],
            observedMerged: [],
          },
        }),
      ),
    ).toMatchSnapshot();
  });

  it("waiting: a wait node shows waiting on: <waitFor>", () => {
    const m = manifest(
      feat("alpha"),
      feat("gate", [], "the rollout lands in prod"),
    );
    expect(
      renderManageBoard(
        model({
          result: reconciled(m, {}, []),
          guard: {
            ...noGuard,
            verdicts: [
              { id: "alpha", action: "launch", overrides: {} },
              {
                id: "gate",
                action: "waiting",
                waitFor: "the rollout lands in prod",
              },
            ],
          },
        }),
      ),
    ).toMatchSnapshot();
  });

  it("owner-needed: names the window to answer in", () => {
    const m = manifest(feat("alpha"), feat("beta"));
    const states = [
      stateOf("alpha", "plan-pending-review", {
        phaseLog: [{ phase: "planning", at: "t" }],
      }),
      stateOf("beta", "gated", { pr: 41 }),
    ];
    const result = reconciled(m, { alpha: "alpha", beta: "beta" }, states);
    expect(
      renderManageBoard(
        model({
          result,
          ownerNeeded: ownerNeededFor(
            result.board,
            new Map(states.map((s) => [s.slug, s])),
            {},
          ),
          guard: noGuard,
          notifyOn: false,
        }),
      ),
    ).toMatchSnapshot();
  });

  it("GitHub unreachable and failed launch lines", () => {
    const m = manifest(feat("alpha"), feat("beta"));
    expect(
      renderManageBoard(
        model({
          result: reconciled(m, {}, []),
          github: { ok: false, ageMs: 400_000, error: "gh: HTTP 502" },
          guard: {
            ...noGuard,
            verdicts: [
              { id: "alpha", action: "github-unverified" },
              {
                id: "beta",
                action: "failed",
                reason: "flow feature create exited 1",
              },
            ],
          },
          manager: {
            model: "haiku",
            effort: "low",
            autonomy: "observe",
            featureFallback: { model: "haiku", effort: "low" },
          },
        }),
      ),
    ).toMatchSnapshot();
  });

  it("final: every feature merged", () => {
    const m = manifest(feat("alpha"), feat("beta", ["alpha"]));
    const states = [stateOf("alpha", "merged"), stateOf("beta", "merged")];
    expect(
      renderManageBoard(
        model({
          result: reconciled(m, { alpha: "alpha", beta: "beta" }, states),
          guard: noGuard,
          final: true,
        }),
      ),
    ).toMatchSnapshot();
  });
});

describe("renderManageBoard slots", () => {
  it("header names the plan-less feature default and the later executive-call model in plain words", () => {
    const header = renderManageBoard(model());
    expect(header).toContain(
      "features with no model in the plan: config · later executive calls: opus/high · autonomy observe · checkout abc1234",
    );
    expect(header).not.toContain("unhinted features");
    expect(
      renderManageBoard(
        model({
          manager: {
            model: "haiku",
            effort: "low",
            autonomy: "observe",
            featureFallback: { model: "haiku", effort: "low" },
          },
        }),
      ),
    ).toContain(
      "features with no model in the plan: haiku/low · later executive calls: haiku/low",
    );
  });

  it("flags notifications off only when FLOW_NOTIFY is not on", () => {
    expect(renderManageBoard(model({ notifyOn: false }))).toContain(
      "notifications off — set FLOW_NOTIFY=1",
    );
    expect(renderManageBoard(model({ notifyOn: true }))).not.toContain(
      "notifications off",
    );
  });

  it("ends with the Next action slot, last", () => {
    const lines = renderManageBoard(model()).split("\n");
    expect(lines.at(-1)).toMatch(/^\*\*Next action:\*\* /);
  });

  it("every drift, hold, and launch-failed line carries a reason and no self-referencing window suffix", () => {
    const out = renderManageBoard(
      model({
        guard: {
          verdicts: [
            { id: "a1", action: "drift", reason: "R1" },
            { id: "a2", action: "failed", reason: "R2" },
            { id: "a3", action: "capacity" },
          ],
          globalDrift: [],
          boundDrift: [],
          observedMerged: [],
        },
      }),
    );
    for (const prefix of ["drift: a1", "launch failed: a2", "hold: a3"]) {
      const line = out.split("\n").find((l) => l.includes(prefix))!;
      expect(line).not.toContain("(window manage-");
    }
    expect(out).toContain("run /flow-epic-run reconcile-drift");
    expect(out).not.toContain("(window manage-");
  });

  it("keeps the window pointer only on owner-needed lines", () => {
    const out = renderManageBoard(
      model({
        ownerNeeded: [
          {
            id: "alpha",
            slug: "alpha",
            phase: "plan-pending-review",
            window: "alpha",
            reason: "plan is waiting for your approval",
            key: "k",
            notify: true,
          },
        ],
      }),
    );
    expect(out).toContain("answer in window alpha (flow attach alpha)");
  });

  it("a wait node is In progress, not Unsolved, and does not change the headline", () => {
    const waitGuard = {
      ...noGuard,
      verdicts: [
        {
          id: "gate",
          action: "waiting" as const,
          waitFor: "the rollout lands in prod",
        },
      ],
    };
    const m = manifest(feat("gate", [], "the rollout lands in prod"));
    const out = renderManageBoard(
      model({ result: reconciled(m, {}, []), guard: waitGuard }),
    );
    const lines = out.split("\n");
    const wait = lines.findIndex((l) => l.includes("waiting on:"));
    expect(wait).toBeGreaterThan(-1);
    expect(lines[wait]).toContain(
      'flow epic bind my-epic gate --external "<ref>"',
    );
    expect(lines.lastIndexOf("**In progress:**", wait)).toBeGreaterThan(
      lines.lastIndexOf("**Unsolved:**", wait),
    );
    expect(out).not.toContain("**Unsolved:**");
    expect(out).toContain("RUNNING");
  });
});

describe("ownerNeededFor", () => {
  const m = manifest(feat("alpha"), feat("beta"), feat("gamma"), feat("delta"));

  it("lists owner-needed phases with window, reason, key, and per-phase notify flag", () => {
    const states = [
      stateOf("alpha", "plan-pending-review", {
        phaseLog: [
          { phase: "x", at: "t" },
          { phase: "y", at: "t" },
        ],
      }),
      stateOf("beta", "gated", { pr: 3 }),
      stateOf("gamma", "needs-human"),
      stateOf("delta", "implementing"),
    ];
    const result = reconciled(
      m,
      { alpha: "alpha", beta: "beta", gamma: "gamma", delta: "delta" },
      states,
    );
    const lines = ownerNeededFor(
      result.board,
      new Map(states.map((s) => [s.slug, s])),
      {},
    );
    expect(lines.map((l) => [l.id, l.phase, l.window, l.notify])).toEqual([
      ["alpha", "plan-pending-review", "alpha", true],
      ["beta", "gated", "beta", false],
      ["gamma", "needs-human", "gamma", false],
    ]);
    expect(lines[0]).toMatchObject({
      key: "alpha:plan-pending-review:2",
      reason: expect.any(String),
    });
    expect(lines[1]!.pr).toBe(3);
  });

  it("never notifies for the phases pipelines already announce", () => {
    for (const phase of ["gated", "needs-human", "browser-retry-pending"]) {
      expect(OWNER_NEEDED_PHASES.has(phase)).toBe(true);
      expect(NOTIFY_PHASES.has(phase)).toBe(false);
    }
    for (const phase of [
      "plan-pending-review",
      "plan-pending-interview",
      "triage-pending-interview",
      "triage-pending-clarification",
      "approval-pending-clarification",
      "checkpoint-pending-clear",
      "triaged-no-change",
    ]) {
      expect(NOTIFY_PHASES.has(phase)).toBe(true);
    }
    expect(OWNER_NEEDED_PHASES.has("ci-wait-pending")).toBe(false);
    expect(OWNER_NEEDED_PHASES.has("plan-review-pending")).toBe(false);
  });
});

describe("renderManageBoard headline and sections", () => {
  const m = () => manifest(feat("alpha"), feat("beta"));
  const heading = (text: string): string => text.split("\n")[0]!;
  const tldr = (text: string): string =>
    text.split("\n").find((l) => l.startsWith("**TLDR:**")) ?? "";

  it("drift on an unbound feature alone asks for the owner", () => {
    const text = renderManageBoard(
      model({
        result: reconciled(m(), {}, []),
        guard: {
          ...noGuard,
          verdicts: [
            {
              id: "alpha",
              action: "drift",
              reason: "a merged PR #9 is on branch 'alpha'",
            },
          ],
        },
      }),
    );
    expect(heading(text)).toContain("NEEDS YOU");
    expect(text).toContain("run /flow-epic-run reconcile-drift, then restart");
    expect(text).not.toContain("nothing needed");
  });

  it("a failed launch asks for the owner", () => {
    const text = renderManageBoard(
      model({
        result: reconciled(m(), {}, []),
        guard: {
          ...noGuard,
          verdicts: [{ id: "alpha", action: "failed", reason: "boom" }],
        },
      }),
    );
    expect(heading(text)).toContain("NEEDS YOU");
  });

  it("a GitHub outage is PAUSED, not RUNNING", () => {
    const text = renderManageBoard(
      model({
        github: { ok: false, ageMs: 400_000, error: "gh: HTTP 502" },
        guard: {
          ...noGuard,
          verdicts: [{ id: "alpha", action: "github-unverified" }],
        },
      }),
    );
    expect(heading(text)).toContain("PAUSED");
    expect(text).toContain("GitHub unreachable for 7m");
  });

  it("in-flight launches and capacity holds are status, not problems", () => {
    const text = renderManageBoard(
      model({
        result: reconciled(m(), {}, []),
        guard: {
          ...noGuard,
          verdicts: [
            { id: "alpha", action: "launching" },
            { id: "beta", action: "capacity" },
          ],
        },
      }),
    );
    expect(heading(text)).toContain("RUNNING");
    expect(text).not.toContain("**Unsolved:**");
    expect(text).not.toContain("held back");
    expect(text).toContain("**In progress:**");
    expect(text).toContain("launching: alpha");
    expect(text).toContain("hold: beta");
    expect(tldr(text)).toContain("0 running, 1 launching");
  });

  it("a board with no launching verdict leaves launching out of the TLDR", () => {
    const text = renderManageBoard(model({ result: reconciled(m(), {}, []) }));
    expect(tldr(text)).not.toContain("launching");
  });

  it("global drift prints once, not once per ready feature", () => {
    const reason =
      "the epic's launch record names 'ghost', which the manifest no longer has";
    const text = renderManageBoard(
      model({
        result: reconciled(m(), {}, []),
        guard: {
          ...noGuard,
          globalDrift: [reason],
          verdicts: [
            { id: "alpha", action: "drift", reason },
            { id: "beta", action: "drift", reason },
          ],
        },
      }),
    );
    expect(text.split(reason).length - 1).toBe(1);
  });

  it("renders the outage age coarsely (under a minute, minutes, hours)", () => {
    const at = (ageMs: number): string =>
      renderManageBoard(model({ github: { ok: false, ageMs, error: "e" } }));
    expect(at(30_000)).toContain("GitHub unreachable for under a minute");
    expect(at(30_000)).toBe(at(31_000));
    expect(at(400_000)).toContain("for 7m");
    expect(at(3 * 3_600_000)).toContain("for 3h");
  });

  it("a feature merged on GitHub is not owner-needed even while its state file says gated", () => {
    const mm = manifest(feat("alpha"));
    const result = reconciled(mm, { alpha: "alpha" }, [
      stateOf("alpha", "gated", { pr: 4 }),
    ]);
    const states = new Map([["alpha", stateOf("alpha", "gated", { pr: 4 })]]);
    expect(ownerNeededFor(result.board, states, {})).toHaveLength(1);
    const merged = result.board.map((r) => ({
      ...r,
      status: "merged" as const,
    }));
    expect(ownerNeededFor(merged, states, {})).toEqual([]);
  });

  it("ignores a newer same-name pipeline's gated state under the old feature id", () => {
    const mm = manifest(feat("alpha"));
    const foreign = stateOf("alpha", "gated", {
      pr: 4,
      createdAt: "2026-11-08T00:00:00.000Z",
    });
    const records = {
      alpha: { slug: "alpha", launchedAt: "2026-08-03T00:00:00.000Z" },
    };
    const result = reconciled(mm, { alpha: "alpha" }, [foreign]);
    const states = new Map([["alpha", foreign]]);
    expect(ownerNeededFor(result.board, states, records)).toEqual([]);
    expect(ownerNeededFor(result.board, states, {})).toHaveLength(1);
  });
});
