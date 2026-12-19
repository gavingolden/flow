import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeManagerRecord, type ManagerRecord } from "./manager-record";
import { stateInScope, updateScope } from "./manager-scope";
import {
  AGE_FLAG_MS,
  ageFlag,
  costFlag,
  limitsLine,
  renderManagerStatus,
  writeManagerStatus,
} from "./manager-status";
import {
  approvedBy,
  reversedApprovals,
  statusFacts,
} from "./manager-status-facts";
import {
  appendManagerLog,
  readManagerLog,
  type ManagerLogEntry,
} from "./manager-log";
import { pauseStamp } from "./decision-store";
import type { PauseEvidence } from "./manager-pause-holder";
import { renderSamples } from "./manager-status-samples";
import type { PipelineState } from "./state";

const NOW = new Date("2026-11-08T00:00:00.000Z");
const state = (over: Partial<PipelineState>): PipelineState => ({
  slug: "s",
  phase: "implementing",
  repo: "/r/flow",
  updatedAt: "2026-11-07T23:00:00.000Z",
  ...over,
});
const extra = {
  limits: {
    atExchangeLimit: [],
    commitments: 0,
    commitmentCap: 30,
    spentUsd: 0,
    budgetUsd: 300,
  },
  reversals: 0,
};

const minutesAgo = (m: number) =>
  new Date(NOW.getTime() - m * 60_000).toISOString();
const judging: PauseEvidence = {
  decisions: [
    {
      id: "d1",
      state: "running",
      createdAt: minutesAgo(2),
      startedAt: minutesAgo(1),
      hasMessage: false,
    },
  ],
};
const queuedOnly: PauseEvidence = {
  decisions: [
    { id: "d1", state: "queued", createdAt: minutesAgo(1), hasMessage: false },
  ],
};
const answerReady: PauseEvidence = {
  decisions: [
    {
      id: "d1",
      state: "finished",
      createdAt: minutesAgo(6),
      action: "approve",
      messageKind: "approve",
      hasMessage: true,
      finishedAt: minutesAgo(1),
    },
  ],
};
const sentUnanswered = (m: number): PauseEvidence => ({
  decisions: [
    {
      id: "d1",
      state: "finished",
      createdAt: minutesAgo(m + 5),
      action: "approve",
      messageKind: "approve",
      hasMessage: true,
      finishedAt: minutesAgo(m + 1),
      sentAt: minutesAgo(m),
    },
  ],
});

describe("renderManagerStatus", () => {
  it("lists a gated pipeline first with its owner action and a 3d waiting age", () => {
    const out = renderManagerStatus(
      [
        state({ slug: "busy", phase: "implementing" }),
        state({
          slug: "waiting",
          phase: "gated",
          epic: { slug: "e", featureId: "f1" },
          updatedAt: "2026-11-05T00:00:00.000Z",
        }),
      ],
      NOW,
      extra,
    );
    const rows = out
      .split("\n")
      .filter(
        (l) =>
          l.startsWith("| ") &&
          !l.startsWith("| Pipeline") &&
          !l.startsWith("| ---"),
      );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("| waiting | flow | e | gated |");
    expect(rows[0]).toContain("PR is gated");
    expect(rows[0]).toContain("| 3d |");
    expect(rows[1]).toContain("| busy |");
    expect(rows[1]).toContain("| - | 1h |");
    expect(out).toContain(
      "Limits: 0/30 runs committed · $0.00 of $300.00 decision calls today (window turns not included) · at exchange limit: none",
    );
    expect(out).not.toContain("#1 ");
  });

  it("flags a plan or gated pause waiting a day or more, and only then", () => {
    const out = (phase: string, hoursAgo: number) =>
      renderManagerStatus(
        [
          state({
            slug: "old",
            phase,
            updatedAt: new Date(
              NOW.getTime() - hoursAgo * 3_600_000,
            ).toISOString(),
          }),
        ],
        NOW,
        extra,
      );
    expect(out("plan-pending-review", 25)).toContain("— waiting 1d on you");
    expect(out("gated", 25)).toContain("— waiting 1d on you");
    expect(out("gated", 23)).not.toContain("on you");
    expect(out("gated", 25)).not.toContain("waited 7+");
  });

  it("names how many pipelines the scope filter hides when none are in scope", () => {
    const out = renderManagerStatus(
      [state({ slug: "elsewhere", phase: "gated" })],
      NOW,
      extra,
      { inScope: () => false },
    );
    expect(out).toContain("No unfinished pipelines in scope (1 not in scope");
    expect(out).not.toContain("elsewhere");
  });

  it("says an unaccepted ruling's pipeline needs an answer in its own window", () => {
    const out = renderManagerStatus(
      [state({ slug: "stuck", phase: "plan-pending-review" })],
      NOW,
      {
        ...extra,
        mode: "drive",
        evidence: { stuck: sentUnanswered(16) },
      },
    );
    expect(out).toContain(
      "manager's answer not picked up — answer in window stuck",
    );
    const plain = renderManagerStatus(
      [state({ slug: "stuck", phase: "plan-pending-review" })],
      NOW,
      extra,
    );
    expect(plain).not.toContain("not picked up");
  });

  it("measures the wait from the last phaseLog entry for the current phase", () => {
    const out = renderManagerStatus(
      [
        state({
          slug: "a",
          phase: "gated",
          updatedAt: "2026-11-07T23:59:00.000Z",
          phaseLog: [
            { phase: "gated", at: "2026-11-01T00:00:00.000Z" },
            { phase: "ci", at: "2026-11-02T00:00:00.000Z" },
            { phase: "gated", at: "2026-11-06T00:00:00.000Z" },
          ],
        }),
      ],
      NOW,
      extra,
    );
    expect(out).toContain("| 2d |");
  });

  it("orders owner-needed rows oldest first and omits finished pipelines", () => {
    const out = renderManagerStatus(
      [
        state({
          slug: "new",
          phase: "gated",
          updatedAt: "2026-11-07T00:00:00.000Z",
        }),
        state({
          slug: "old",
          phase: "needs-human",
          updatedAt: "2026-11-01T00:00:00.000Z",
        }),
        state({ slug: "done", phase: "merged" }),
      ],
      NOW,
      extra,
    );
    expect(out.indexOf("| old |")).toBeLessThan(out.indexOf("| new |"));
    expect(out).not.toContain("| done |");
  });

  it("says so when nothing is unfinished", () => {
    expect(
      renderManagerStatus([state({ phase: "merged" })], NOW, extra),
    ).toContain("No unfinished pipelines.");
  });
});

describe("renderManagerStatus view", () => {
  const states = [
    state({ slug: "mine", phase: "implementing", repo: "/r/flow" }),
    state({ slug: "theirs", phase: "gated", repo: "/r/other" }),
    state({ slug: "theirs-busy", phase: "implementing", repo: "/r/other" }),
  ];
  const inScope = (s: PipelineState) => s.repo === "/r/flow";

  it("lists only in-scope rows", () => {
    const out = renderManagerStatus(states, NOW, extra, { inScope });
    expect(out).toContain("| mine |");
    expect(out).not.toContain("theirs");
  });

  it("prints the PR number beside a needs-you row", () => {
    const out = renderManagerStatus(
      [state({ slug: "theirs", phase: "gated", pr: 3 })],
      NOW,
      extra,
    );
    expect(out).toContain("| #3 PR is gated");
  });

  it("is unchanged from the plain table with no view", () => {
    expect(renderManagerStatus(states, NOW, extra)).toBe(
      renderManagerStatus(states, NOW, extra, {}),
    );
  });
});

describe("writeManagerStatus", () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "mstatus-"));
  });
  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });
  const record: ManagerRecord = {
    version: 2,
    repo: "flow",
    repoPath: "/r/flow",
    window: "manager",
    mode: "drive",
    startedAt: "2026-11-08T00:00:00.000Z",
    model: "opus",
    effort: "medium",
    heartbeatSec: 900,
    stopWhenIdle: false,
  };
  const scope = () =>
    updateScope(
      () => ({
        version: 1,
        scopes: ["repo:flow"],
        updatedAt: NOW.toISOString(),
        source: "cli",
      }),
      home,
    );
  const states = [
    state({ slug: "mine", repo: "/r/flow" }),
    state({ slug: "theirs", phase: "gated", repo: "/r/other" }),
  ];
  const read = () => fs.readFileSync(path.join(home, "status.md"), "utf8");

  it("renders the full table with no scope.json", () => {
    writeManagerStatus(states, NOW, {}, home);
    expect(read()).toBe(
      renderManagerStatus(states, NOW, statusFacts(states, home, NOW)),
    );
    expect(read()).toContain("| theirs |");
  });

  it("filters to the scope while a manager record exists", () => {
    scope();
    writeManagerRecord(record, home);
    writeManagerStatus(states, NOW, {}, home);
    expect(read()).toContain("| mine |");
    expect(read()).not.toContain("theirs");
  });

  it("renders the full table when scope.json exists but no manager record does", () => {
    scope();
    writeManagerStatus(states, NOW, {}, home);
    expect(read()).toContain("| mine |");
    expect(read()).toContain("| theirs |");
    expect(read()).not.toContain("## Not in scope");
  });

  it("agrees with stateInScope for a finished in-scope pipeline", () => {
    expect(stateInScope(state({ phase: "merged" }), scope())).toBe(true);
  });

  it("renders no handle column and writes no handles file", () => {
    writeManagerStatus(
      [state({ slug: "a", phase: "gated", pr: 7 })],
      NOW,
      {},
      home,
    );
    expect(read()).toMatch(/\| a \|.*\| #7 PR is gated/);
    expect(fs.existsSync(path.join(home, "handles.json"))).toBe(false);
  });

  it("takes the mode line from the manager record", () => {
    writeManagerRecord({ ...record, mode: "watch" }, home);
    writeManagerStatus(states, NOW, {}, home);
    expect(read()).toContain("Mode: watch — nothing is sent");
  });

  it("writes the limits line and no run costs", () => {
    writeManagerStatus(states, NOW, {}, home);
    expect(read()).toMatch(/Limits: 0\/\d+ runs committed/);
    expect(read()).toContain("(window turns not included)");
    expect(read()).not.toContain("Run cost");
  });

  it("reports changed only when the content differs apart from the timestamp", () => {
    expect(writeManagerStatus(states, NOW, {}, home).changed).toBe(true);
    const later = new Date(NOW.getTime() + 60_000);
    expect(writeManagerStatus(states, later, {}, home).changed).toBe(false);
    expect(
      writeManagerStatus(states, later, { budgetLine: "paused" }, home).changed,
    ).toBe(true);
  });
});

describe("limitsLine", () => {
  const base = {
    atExchangeLimit: [],
    commitments: 0,
    commitmentCap: 30,
    spentUsd: 0,
    budgetUsd: 300,
  };

  it("reads with zero values and names the omitted window turns", () => {
    expect(limitsLine(base)).toBe(
      "Limits: 0/30 runs committed · $0.00 of $300.00 decision calls today (window turns not included) · at exchange limit: none",
    );
  });

  it("reads with non-zero values and the pipelines at their limit", () => {
    expect(
      limitsLine({
        ...base,
        atExchangeLimit: ["a", "b"],
        commitments: 3,
        spentUsd: 1.2,
      }),
    ).toBe(
      "Limits: 3/30 runs committed · $1.20 of $300.00 decision calls today (window turns not included) · at exchange limit: a, b",
    );
  });
});

describe("status facts", () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "mfacts-"));
  });
  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });
  const at = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
  const log = (e: Partial<ManagerLogEntry> & Pick<ManagerLogEntry, "kind">) =>
    appendManagerLog({ ts: at(30), repo: "flow", ...e }, { home });
  const approve = (
    slug: string,
    decisionId: string,
    by?: "owner" | "manager",
    ts = at(30),
  ) =>
    log({
      kind: "decision",
      slug,
      ts,
      decision: {
        decisionId,
        kind: "plan",
        action: "approve",
        ...(by ? { by } : {}),
      } as ManagerLogEntry["decision"],
    });
  const readLog = () => readManagerLog({}, home);

  it("lists a pipeline with five exchanges at its pause as at its limit", () => {
    const s = state({ slug: "busy", phase: "plan-pending-review" });
    for (let i = 0; i < 5; i++) {
      log({
        kind: "manager-send",
        slug: "busy",
        pauseKey: "plan-approval",
        decisionId: `d${i}`,
        ts: at(20 - i),
      });
    }
    const facts = statusFacts([s], home, NOW, () => ({}));
    expect(facts.limits.atExchangeLimit).toEqual(["busy"]);
    const idle = state({ slug: "idle", phase: "plan-pending-review" });
    expect(
      statusFacts([idle], home, NOW, () => ({})).limits.atExchangeLimit,
    ).toEqual([]);
  });

  it("lists a held pause and a parked pause as the owner's, and a woken parked one not", () => {
    const held = state({ slug: "held", phase: "plan-pending-review" });
    const parked = state({ slug: "parked", phase: "plan-pending-review" });
    const woken = state({ slug: "woken", phase: "plan-pending-review" });
    fs.writeFileSync(
      path.join(home, "standing.jsonl"),
      `${JSON.stringify({ id: "h1", kind: "hold", label: "h", text: "wait", ownerPromptId: "o", ts: at(60), slug: "held" })}\n`,
    );
    const seen = (s: PipelineState) => [
      `${s.slug}|${pauseStamp(s)}`,
      { at: at(10), parked: true },
    ];
    fs.writeFileSync(
      path.join(home, "first-seen.json"),
      JSON.stringify(Object.fromEntries([seen(parked), seen(woken)])),
    );
    fs.writeFileSync(
      path.join(home, "owner-words.jsonl"),
      `${JSON.stringify({ id: "w1", ts: at(0), text: "go ahead with woken" })}\n`,
    );
    expect(
      statusFacts([held, parked, woken], home, NOW, () => ({})).ownerHeld,
    ).toEqual(["held", "parked"]);
  });

  it("counts an approve later reversed by a decision-reversed line once", () => {
    approve("a", "d1");
    log({ kind: "decision-reversed", slug: "a", decisionId: "d1" });
    log({ kind: "decision-reversed", slug: "a", decisionId: "d1" });
    expect(reversedApprovals(readLog(), [state({ slug: "a" })])).toBe(1);
  });

  it("counts a manager approve followed by a return to planning once, and ignores an owner approve", () => {
    approve("a", "d1");
    approve("b", "d2", "owner");
    const back = state({
      slug: "a",
      phase: "planning",
      phaseLog: [
        { phase: "implementing", at: at(20) },
        { phase: "planning", at: at(10) },
      ],
    });
    const quiet = state({
      slug: "b",
      phase: "planning",
      phaseLog: [{ phase: "planning", at: at(10) }],
    });
    expect(reversedApprovals(readLog(), [back, quiet])).toBe(1);
    const before = state({
      slug: "a",
      phaseLog: [{ phase: "planning", at: at(60) }],
    });
    expect(reversedApprovals(readLog(), [before])).toBe(0);
  });

  it("reports who approved the plan: owner, manager or nobody", () => {
    approve("o", "d1", "owner");
    approve("m", "d2");
    approve("w", "d3", "manager");
    expect(approvedBy(readLog(), "o")).toBe("owner");
    expect(approvedBy(readLog(), "m")).toBe("manager");
    expect(approvedBy(readLog(), "w")).toBe("manager");
    expect(approvedBy(readLog(), "none")).toBe("-");
  });
});

describe("run costs", () => {
  const costs = {
    a: { approvedBy: "owner" as const, usd: 10 },
    b: { approvedBy: "owner" as const, usd: 30 },
    c: { approvedBy: "manager" as const, usd: 5 },
    d: { approvedBy: "-" as const, usd: null },
  };
  const rows = ["a", "b", "c", "d"].map((slug) => state({ slug }));

  it("renders per-row costs and a median per group when present", () => {
    const out = renderManagerStatus(rows, NOW, { ...extra, costs });
    expect(out).toContain("| Plan approved by | Run cost |");
    expect(out).toMatch(/\| a \|.*\| owner \| \$10\.00 \|/);
    expect(out).toMatch(/\| d \|.*\| - \| - \|/);
    expect(out).toContain(
      "Median run cost by who approved the plan: owner $20.00 (2 runs) · manager $5.00 (1 run)",
    );
  });

  it("renders no cost columns without costs, as in the waiter's write", () => {
    const out = renderManagerStatus(rows, NOW, extra);
    expect(out).not.toContain("Run cost");
    expect(out).not.toContain("Median run cost");
    expect(out).not.toContain("Plan approved by");
  });

  it("states how many approvals were later redirected or cancelled", () => {
    expect(
      renderManagerStatus(rows, NOW, { ...extra, reversals: 2 }),
    ).toContain("Manager approvals later redirected or cancelled: 2");
  });
});

describe("cost flag", () => {
  const row = (usd: number) =>
    renderManagerStatus([state({ slug: "a" })], NOW, {
      ...extra,
      costs: { a: { approvedBy: "owner", usd } },
    });

  it("shows how far a run is above a typical one", () => {
    expect(row(75.68)).toContain("$75.68 (1.6x a typical run, $46.42)");
  });

  it("leaves a run below 1.5x the typical cost unflagged", () => {
    expect(row(60)).toMatch(/\| \$60\.00 \|/);
    expect(row(60)).not.toContain("typical run");
  });
});

describe("flag thresholds at their edges", () => {
  it("flags a cost at 1.5x the $46.42 median and not a cent below", () => {
    expect(costFlag(69.63)).toBe("$69.63 (1.5x a typical run, $46.42)");
    expect(costFlag(69.62)).toBeNull();
  });

  it("flags a pause at exactly 24 h and not a millisecond before", () => {
    expect(AGE_FLAG_MS).toBe(24 * 3_600_000);
    expect(ageFlag(AGE_FLAG_MS)).toBe("waiting 1d on you");
    expect(ageFlag(AGE_FLAG_MS - 1)).toBeNull();
  });
});

describe("head lines", () => {
  const plan = state({ slug: "p", phase: "plan-pending-review" });
  const gated = state({ slug: "g", phase: "gated" });
  const busy = state({ slug: "b" });
  const render = (mode: "drive" | "watch" | null) =>
    renderManagerStatus([plan, gated, busy], NOW, { ...extra, mode });

  it("opens with the watch mode line and the live count right after Generated", () => {
    const lines = render("watch").split("\n");
    const at = lines.findIndex((l) => l.startsWith("Generated"));
    expect(lines.slice(at + 2, at + 4)).toEqual([
      "Mode: watch — nothing is sent to pipelines except a note",
      "Live pipelines: 3 · 2 need you",
    ]);
  });

  it("in drive mode counts a plan pause with a running judgment as the manager's, and gated as the owner's", () => {
    const out = renderManagerStatus([plan, gated, busy], NOW, {
      ...extra,
      mode: "drive",
      evidence: { p: judging },
    });
    expect(out).toContain(
      "Mode: drive — prepared messages are sent to pipelines",
    );
    expect(out).toContain(
      "Live pipelines: 3 · 1 need you · 1 awaiting the manager's decision · 0 with the pipeline (answer sent)",
    );
  });

  it("in drive mode counts a plan pause with no evidence as the owner's", () => {
    expect(render("drive")).toContain(
      "Live pipelines: 3 · 2 need you · 0 awaiting the manager's decision · 0 with the pipeline (answer sent)",
    );
  });

  it("counts a plan at the exchange limit with nothing in flight, or unpicked, as the owner's, in the head line and the row", () => {
    const limited = {
      ...extra,
      mode: "drive" as const,
      limits: { ...extra.limits, atExchangeLimit: ["p"] },
      evidence: { p: queuedOnly },
    };
    const out = renderManagerStatus([plan, gated, busy], NOW, limited);
    expect(out).toContain("Live pipelines: 3 · 2 need you · 0 awaiting");
    expect(out).not.toContain("the manager is deciding");
    const unpicked = renderManagerStatus([plan], NOW, {
      ...extra,
      mode: "drive",
      evidence: { p: sentUnanswered(16) },
    });
    expect(unpicked).toContain("Live pipelines: 1 · 1 need you");
    expect(unpicked).toContain(
      "manager's answer not picked up — answer in window p",
    );
  });

  it("in drive mode counts a sent answer under 15 minutes as the pipeline's, with no age flag", () => {
    const old = {
      ...plan,
      phaseLog: [{ phase: plan.phase, at: minutesAgo(25 * 60) }],
    };
    const out = renderManagerStatus([old], NOW, {
      ...extra,
      mode: "drive",
      evidence: { p: sentUnanswered(5) },
    });
    expect(out).toContain(
      "Live pipelines: 1 · 0 need you · 0 awaiting the manager's decision · 1 with the pipeline (answer sent)",
    );
    const row = out.split("\n").find((l) => l.startsWith("| p |"))!;
    expect(row).toContain("answer sent — pipeline picking it up");
    expect(row).not.toContain("on you");
  });

  it("in drive mode counts an unsent finished answer as the manager's, also on the last allowed exchange", () => {
    const at = (atExchangeLimit: string[]) =>
      renderManagerStatus([plan], NOW, {
        ...extra,
        mode: "drive",
        limits: { ...extra.limits, atExchangeLimit },
        evidence: { p: answerReady },
      });
    for (const out of [at([]), at(["p"])]) {
      expect(out).toContain(
        "Live pipelines: 1 · 0 need you · 1 awaiting the manager's decision · 0 with the pipeline",
      );
      expect(out).toContain("answer ready — manager sending");
    }
  });

  it("in drive mode a stalled judgment returns to the owner with its reason and window", () => {
    const stalled: PauseEvidence = {
      decisions: [
        {
          id: "d1",
          state: "running",
          createdAt: minutesAgo(600),
          startedAt: minutesAgo(599),
          hasMessage: false,
        },
      ],
    };
    const out = renderManagerStatus([plan], NOW, {
      ...extra,
      mode: "drive",
      evidence: { p: stalled },
    });
    expect(out).toContain("manager's judgment stalled — answer in window p");
    expect(out).toContain("Live pipelines: 1 · 1 need you");
  });

  it("in drive mode a queued judgment at the commitment cap is the owner's, one under it the manager's", () => {
    const queued: PauseEvidence = {
      decisions: [
        {
          id: "d1",
          state: "queued",
          createdAt: minutesAgo(1),
          hasMessage: false,
        },
      ],
    };
    const at = (commitments: number) =>
      renderManagerStatus([plan], NOW, {
        ...extra,
        mode: "drive",
        limits: { ...extra.limits, commitments, commitmentCap: 30 },
        evidence: { p: queued },
      });
    const full = at(30);
    expect(full).toContain("manager's commitment limit reached");
    expect(full).toContain("Live pipelines: 1 · 1 need you");
    const under = at(29);
    expect(under).toContain("the manager is deciding");
    expect(under).toContain("Live pipelines: 1 · 0 need you");
  });

  it("in drive mode a plan the manager is judging is not worded as waiting on the owner", () => {
    const row = renderManagerStatus([plan], NOW, {
      ...extra,
      mode: "drive",
      evidence: { p: judging },
    })
      .split("\n")
      .find((l) => l.startsWith("| p |"))!;
    expect(row).toContain("the manager is deciding");
    expect(row).not.toContain("on you");
  });

  it("in drive mode a plan with no evidence reads as the owner's phase reason", () => {
    const row = render("drive")
      .split("\n")
      .find((l) => l.startsWith("| p |"))!;
    expect(row).toContain("plan is waiting for your approval");
    expect(row).not.toContain("the manager is deciding");
  });

  it("says no manager is running without a record", () => {
    expect(render(null)).toContain("Mode: no manager running");
    expect(renderManagerStatus([busy], NOW, extra)).toContain(
      "Mode: no manager running",
    );
  });
});

describe("rendered samples", () => {
  it("pins the status table, both limit summaries, the exchange-limit hand-back and the escalation wording", () => {
    expect(renderSamples()).toMatchSnapshot();
  });
});
