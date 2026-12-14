import { describe, expect, it } from "vitest";
import type { PauseKey } from "./decision-store";
import {
  callCount,
  commitmentCount,
  exchangeCount,
  isQuestion,
  lastCommitmentReset,
  limitSummary,
  MEDIAN_RUN_COST_USD,
  movedPast,
  type LimitEscalation,
  QUESTION_FIRST_WORDS,
  reservedSpendUsd,
  screenRedirectCount,
  shouldReset,
} from "./manager-limits";
import type { DecisionLogPayload, ManagerLogEntry } from "./manager-log";
import type { OwnerWords } from "./manager-owner-words";
import type { PipelineState } from "./state";

const T = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString();

const send = (
  slug: string,
  pauseKey: PauseKey,
  n: number,
  decisionId?: string,
): ManagerLogEntry => ({
  ts: T(n),
  kind: "manager-send",
  repo: "flow",
  slug,
  pauseKey,
  ...(decisionId ? { decisionId } : {}),
});

const decision = (
  slug: string,
  pauseKey: PauseKey,
  action: DecisionLogPayload["action"],
  n: number,
  by?: "manager" | "owner",
): ManagerLogEntry => ({
  ts: T(n),
  kind: "decision",
  repo: "flow",
  slug,
  decision: {
    decisionId: `d${n}`,
    kind: "plan",
    pauseKey,
    stamp: "s",
    action,
    reason: "r",
    verdictReturned: true,
    debateReply: false,
    conditions: 0,
    errorTypes: [],
    oneWay: { words: [], paths: [] },
    overlap: { siblings: 0, files: 0, dirs: 0 },
    newestOwnerPromptId: null,
    ...(by ? { by } : {}),
  },
});

const screenLine = (
  slug: string,
  pauseKey: PauseKey,
  n: number,
  over: Partial<DecisionLogPayload> = {},
): ManagerLogEntry => {
  const base = decision(slug, pauseKey, "redirect", n);
  return {
    ...base,
    decision: {
      ...(base.decision as DecisionLogPayload),
      stoppedBy: "screen",
      costUsd: 0,
      ...over,
    },
  };
};

const prompt = (id: string, text: string, n: number): OwnerWords => ({
  id,
  ts: T(n),
  text,
});

const state = (over: Partial<PipelineState> = {}): PipelineState => ({
  slug: "alpha",
  phase: "plan-pending-review",
  repo: "/work/flow",
  updatedAt: T(0),
  phaseLog: [{ phase: "plan-pending-review", at: T(1) }],
  ...over,
});

describe("isQuestion", () => {
  it("should treat a question mark as a question", () => {
    expect(isQuestion("ship it?")).toBe(true);
  });

  it("should treat each first word on the list as a question, any case", () => {
    for (const w of QUESTION_FIRST_WORDS) {
      expect(isQuestion(`${w} the plan`)).toBe(true);
      expect(isQuestion(`${w.toUpperCase()} the plan`)).toBe(true);
    }
  });

  it("should not treat an instruction as a question", () => {
    expect(isQuestion("continue")).toBe(false);
    expect(isQuestion("go ahead with alpha")).toBe(false);
  });
});

describe("shouldReset", () => {
  const owner = (
    text: string,
    namesTarget = false,
    answersEscalation = false,
  ) => ({
    kind: "owner-prompt" as const,
    text,
    namesTarget,
    answersEscalation,
  });

  it("should not reset the commitment count on a question", () => {
    expect(shouldReset("commitment", owner("what is going on?"))).toBe(false);
  });

  it("should reset the commitment count on `continue`", () => {
    expect(shouldReset("commitment", owner("continue"))).toBe(true);
  });

  it("should not reset the commitment count on moved-past", () => {
    expect(shouldReset("commitment", { kind: "moved-past" })).toBe(false);
  });

  it("should reset the exchange count when the prompt names the pipeline, question or not", () => {
    expect(shouldReset("exchange", owner("why is alpha stuck?", true))).toBe(
      true,
    );
  });

  it("should reset the exchange count when the prompt answers an escalation", () => {
    expect(shouldReset("exchange", owner("do it", false, true))).toBe(true);
  });

  it("should not reset the exchange count for an unrelated prompt", () => {
    expect(shouldReset("exchange", owner("continue"))).toBe(false);
  });

  it("should reset the exchange count on moved-past", () => {
    expect(shouldReset("exchange", { kind: "moved-past" })).toBe(true);
  });
});

describe("movedPast", () => {
  it("should be false across a redirect's re-entry at the same pause", () => {
    const s = state({
      phaseLog: [
        { phase: "plan-pending-review", at: T(1) },
        { phase: "planning", at: T(5) },
        { phase: "plan-pending-review", at: T(8) },
      ],
    });
    expect(movedPast(s, "plan-approval", T(2))).toBe(false);
  });

  it("should be true once the pipeline enters a later phase after the stamp", () => {
    const s = state({
      phase: "implementing",
      phaseLog: [
        { phase: "plan-pending-review", at: T(1) },
        { phase: "implementing", at: T(5) },
      ],
    });
    expect(movedPast(s, "plan-approval", T(2))).toBe(true);
    expect(movedPast(s, "plan-approval", T(6))).toBe(false);
  });
});

describe("exchangeCount", () => {
  const base = {
    state: state(),
    pauseKey: "plan-approval" as PauseKey,
    escalations: [] as LimitEscalation[],
  };

  it("should count messages sent to the pipeline at that pause key", () => {
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 3),
      send("alpha", "gate", 4),
      send("beta", "plan-approval", 5),
    ];
    expect(exchangeCount({ ...base, log, ownerPrompts: [] })).toBe(2);
  });

  it("should carry across a redirect's re-entry with a new phaseEnteredAt", () => {
    const s = state({
      phaseLog: [
        { phase: "plan-pending-review", at: T(1) },
        { phase: "planning", at: T(3) },
        { phase: "plan-pending-review", at: T(6) },
      ],
    });
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 4),
    ];
    expect(
      exchangeCount({
        log,
        ownerPrompts: [],
        escalations: [],
        state: s,
        pauseKey: "plan-approval",
      }),
    ).toBe(2);
  });

  it("should reset on a prompt naming the pipeline even when it is a question", () => {
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 5),
    ];
    const ownerPrompts = [prompt("p1", "why is alpha waiting?", 4)];
    expect(exchangeCount({ ...base, log, ownerPrompts })).toBe(1);
  });

  it("should reset nothing for another pipeline when the prompt names alpha", () => {
    const log = [
      send("beta", "plan-approval", 2),
      send("beta", "plan-approval", 3),
    ];
    const ownerPrompts = [prompt("p1", "why is alpha waiting?", 4)];
    expect(
      exchangeCount({
        log,
        ownerPrompts,
        escalations: [],
        state: state({ slug: "beta" }),
        pauseKey: "plan-approval",
      }),
    ).toBe(2);
  });

  it("should reset when the pipeline has moved past the pause", () => {
    const s = state({
      phase: "implementing",
      phaseLog: [
        { phase: "plan-pending-review", at: T(1) },
        { phase: "implementing", at: T(6) },
      ],
    });
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 3),
    ];
    expect(
      exchangeCount({
        log,
        ownerPrompts: [],
        escalations: [],
        state: s,
        pauseKey: "plan-approval",
      }),
    ).toBe(0);
  });

  const esc = (
    id: string,
    slug: string,
    pr: number,
    shown: number | undefined,
    closed?: number,
  ): LimitEscalation => ({
    id,
    slug,
    pr,
    ...(shown === undefined ? {} : { shownAt: T(shown) }),
    ...(closed === undefined ? {} : { closedAt: T(closed) }),
  });

  it("should reset when the prompt answers the one open escalation", () => {
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 6),
    ];
    const ownerPrompts = [prompt("p1", "go with option b", 4)];
    const escalations = [esc("e1", "alpha", 12, 3)];
    expect(exchangeCount({ ...base, log, ownerPrompts, escalations })).toBe(1);
  });

  it("should reset on an unnamed line after two escalations for one pipeline were shown", () => {
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 6),
    ];
    const ownerPrompts = [prompt("p1", "ok", 4)];
    const escalations = [esc("e1", "alpha", 12, 3), esc("e2", "alpha", 12, 3)];
    expect(exchangeCount({ ...base, log, ownerPrompts, escalations })).toBe(1);
  });

  it("should still count the answer after the escalation is closed", () => {
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 6),
    ];
    const ownerPrompts = [prompt("p1", "go with option b", 4)];
    const escalations = [esc("e1", "alpha", 12, 3, 5)];
    expect(exchangeCount({ ...base, log, ownerPrompts, escalations })).toBe(1);
  });

  it("should reset on a prompt naming the pipeline's PR number and not another's", () => {
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 6),
      send("beta", "plan-approval", 2),
      send("beta", "plan-approval", 6),
    ];
    const ownerPrompts = [prompt("p1", "carry on with #12", 4)];
    const mk = (slug: string, pr: number) =>
      exchangeCount({
        ...base,
        log,
        ownerPrompts,
        state: state({ slug, pr }),
      });
    expect(mk("alpha", 12)).toBe(1);
    expect(mk("beta", 13)).toBe(2);
  });

  it("should reset nothing when a prompt answers another pipeline's escalation", () => {
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 6),
    ];
    const ownerPrompts = [prompt("p1", "go with beta", 4)];
    const escalations = [esc("e1", "alpha", 12, 3), esc("e2", "beta", 13, 3)];
    expect(exchangeCount({ ...base, log, ownerPrompts, escalations })).toBe(2);
  });

  it("should not reset on a question that answers an escalation, and not before it was shown", () => {
    const log = [
      send("alpha", "plan-approval", 2),
      send("alpha", "plan-approval", 6),
    ];
    const escalations = [esc("e1", "alpha", 12, 5)];
    expect(
      exchangeCount({
        ...base,
        log,
        ownerPrompts: [prompt("p1", "go with option b", 4)],
        escalations,
      }),
    ).toBe(2);
    expect(
      exchangeCount({
        ...base,
        log,
        ownerPrompts: [prompt("p1", "is option b ok?", 4)],
        escalations: [esc("e1", "alpha", 12, 3)],
      }),
    ).toBe(2);
  });
});

describe("callCount", () => {
  it("should ignore refused and watched lines", () => {
    const log = [
      decision("alpha", "plan-approval", "redirect", 2),
      decision("alpha", "plan-approval", "refused", 3),
      decision("alpha", "plan-approval", "watched", 4),
      decision("alpha", "plan-approval", "escalate", 5),
      decision("alpha", "gate", "approve", 6),
      decision("beta", "plan-approval", "approve", 7),
    ];
    expect(
      callCount({
        log,
        ownerPrompts: [],
        escalations: [],
        state: state(),
        pauseKey: "plan-approval",
      }),
    ).toBe(2);
  });

  it("should not count a decision-cost line as a call or an exchange", () => {
    const cost: ManagerLogEntry = {
      ...decision("alpha", "plan-approval", "no-verdict", 3),
      kind: "decision-cost",
    };
    const log = [decision("alpha", "plan-approval", "redirect", 2), cost];
    const args = {
      log,
      ownerPrompts: [],
      escalations: [],
      state: state(),
      pauseKey: "plan-approval" as PauseKey,
    };

    expect(callCount(args)).toBe(1);
    expect(exchangeCount(args)).toBe(0);
  });

  it("should restart after a prompt naming the pipeline", () => {
    const log = [
      decision("alpha", "plan-approval", "redirect", 2),
      decision("alpha", "plan-approval", "redirect", 5),
    ];
    expect(
      callCount({
        log,
        ownerPrompts: [prompt("p1", "alpha: carry on", 4)],
        escalations: [],
        state: state(),
        pauseKey: "plan-approval",
      }),
    ).toBe(1);
  });
});

describe("screen redirects", () => {
  const args = (
    log: ManagerLogEntry[],
    ownerPrompts: OwnerWords[] = [],
    escalations: LimitEscalation[] = [],
  ) => ({
    log,
    ownerPrompts,
    escalations,
    state: state(),
    pauseKey: "plan-approval" as PauseKey,
  });

  it("is zero before any redirect", () => {
    expect(screenRedirectCount(args([]))).toBe(0);
  });

  it("is one after a screen redirect", () => {
    expect(
      screenRedirectCount(args([screenLine("alpha", "plan-approval", 3)])),
    ).toBe(1);
  });

  it("stays one after an owner question naming the pipeline", () => {
    const log = [screenLine("alpha", "plan-approval", 3)];
    const asked = [prompt("p1", "what is happening with alpha", 5)];
    expect(screenRedirectCount(args(log, asked))).toBe(1);
    const withMark = [prompt("p1", "alpha status?", 5)];
    expect(screenRedirectCount(args(log, withMark))).toBe(1);
  });

  it("is zero after an owner line that answers the pipeline's escalation", () => {
    const log = [screenLine("alpha", "plan-approval", 3)];
    expect(
      screenRedirectCount(args(log, [prompt("p1", "alpha: carry on", 5)])),
    ).toBe(0);
    const open: LimitEscalation = {
      id: "e1",
      slug: "alpha",
      shownAt: T(4),
    } as LimitEscalation;
    expect(
      screenRedirectCount(args(log, [prompt("p2", "go ahead", 5)], [open])),
    ).toBe(0);
  });

  it("is zero once the pipeline moved past the pause", () => {
    const moved = {
      ...args([screenLine("alpha", "plan-approval", 3)]),
      state: state({
        phase: "implementing",
        phaseLog: [
          { phase: "plan-pending-review", at: T(1) },
          { phase: "implementing", at: T(6) },
        ],
      }),
    };
    expect(screenRedirectCount(moved)).toBe(0);
  });

  it("ignores another pipeline, another pause, an owner line and a paid line", () => {
    const log = [
      screenLine("beta", "plan-approval", 3),
      screenLine("alpha", "gate", 3),
      screenLine("alpha", "plan-approval", 3, { by: "owner" }),
      screenLine("alpha", "plan-approval", 3, { costUsd: 0.22 }),
    ];
    expect(screenRedirectCount(args(log))).toBe(0);
  });

  it("adds nothing to callCount for a zero-cost screen redirect, but a judge line still adds one", () => {
    const screen = screenLine("alpha", "plan-approval", 3);
    expect(callCount(args([screen]))).toBe(0);
    expect(
      callCount(
        args([screen, decision("alpha", "plan-approval", "redirect", 4)]),
      ),
    ).toBe(1);
  });

  it("counts an advisory escalate line as a paid call even when its cost is missing", () => {
    const advisory = screenLine("alpha", "plan-approval", 3, {
      action: "escalate",
    });
    delete advisory.decision?.costUsd;
    expect(callCount(args([advisory]))).toBe(1);
    expect(screenRedirectCount(args([advisory]))).toBe(0);
  });
});

describe("commitmentCount", () => {
  const launch = (slug: string, n: number): ManagerLogEntry => ({
    ts: T(n),
    kind: "launch",
    repo: "flow",
    slug,
  });

  it("should count a pipeline once for a launch and a sent approve", () => {
    const log = [
      launch("alpha", 1),
      decision("alpha", "plan-approval", "approve", 2),
      send("alpha", "plan-approval", 3, "d2"),
      launch("beta", 4),
    ];
    expect(commitmentCount({ log, ownerPrompts: [] })).toBe(2);
  });

  it("should not count an approve that was never sent or a redirect that was", () => {
    const log = [
      decision("alpha", "plan-approval", "approve", 2),
      decision("beta", "plan-approval", "redirect", 3),
      send("beta", "plan-approval", 4, "d3"),
    ];
    expect(commitmentCount({ log, ownerPrompts: [] })).toBe(0);
  });

  it("should not count an owner-decided approve", () => {
    const log = [
      decision("alpha", "plan-approval", "approve", 2, "owner"),
      send("alpha", "plan-approval", 3, "d2"),
    ];
    expect(commitmentCount({ log, ownerPrompts: [] })).toBe(0);
  });

  it("should pair a send with its decision by id, not by order", () => {
    const log = [
      decision("alpha", "plan-approval", "approve", 2),
      decision("alpha", "plan-approval", "redirect", 3),
      send("alpha", "plan-approval", 4, "d2"),
      send("beta", "plan-approval", 5),
    ];
    expect(commitmentCount({ log, ownerPrompts: [] })).toBe(1);
  });

  it("should reset the commitment count on a non-question line that is not `continue`", () => {
    const log = [launch("alpha", 1), launch("beta", 3)];
    expect(
      commitmentCount({ log, ownerPrompts: [prompt("p1", "ok", 2)] }),
    ).toBe(1);
  });

  it("should reset on `continue` and not on a question", () => {
    const log = [launch("alpha", 1), launch("beta", 3)];
    expect(
      commitmentCount({ log, ownerPrompts: [prompt("p1", "status?", 2)] }),
    ).toBe(2);
    expect(
      commitmentCount({ log, ownerPrompts: [prompt("p1", "continue", 2)] }),
    ).toBe(1);
  });
});

describe("limitSummary", () => {
  const base = { commitments: 30, cap: 30, spentUsd: 12.5, budgetUsd: 300 };

  it("should state the count, the dollars committed, the day's spend and how to go on at the commitment limit", () => {
    const text = limitSummary({ at: "commitment", ...base });

    expect(text).toContain("30 of 30");
    expect(text).toContain("$1,392.60");
    expect(text).toContain("$46.42");
    expect(text).toContain("$12.50 of $300.00");
    expect(text).toContain("continue");
  });

  it("should multiply the count by the median run cost", () => {
    expect(MEDIAN_RUN_COST_USD).toBe(46.42);
    expect(
      limitSummary({ at: "commitment", ...base, commitments: 3 }),
    ).toContain("$139.26");
  });

  it("should say it resumes the next day or when the budget is raised at the budget limit", () => {
    const text = limitSummary({ at: "budget", ...base });

    expect(text).toContain("$12.50 of $300.00");
    expect(text).toContain("tomorrow");
    expect(text).toContain("manager.dailyBudgetUsd");
    expect(text).not.toContain("continue");
  });
});

describe("lastCommitmentReset", () => {
  it("should be the newest prompt that is not a question, and the epoch with none", () => {
    expect(lastCommitmentReset([])).toBe(new Date(0).toISOString());
    expect(
      lastCommitmentReset([
        { id: "a", ts: T(1), text: "go on" },
        { id: "b", ts: T(2), text: "what is going on?" },
      ]),
    ).toBe(T(1));
  });
});

describe("reservedSpendUsd", () => {
  it("should reserve one full call per running decision", () => {
    expect(reservedSpendUsd(0)).toBe(0);
    expect(reservedSpendUsd(2)).toBe(6);
  });
});
