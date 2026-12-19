import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDecision, decisionDir, DECISION_FILES } from "./decision-store";
import { staleAfterMs } from "./exec-review-queue";
import { appendManagerLog, readManagerLog } from "./manager-log";
import { readPauseEvidence } from "./manager-pause-evidence";
import {
  holderCell,
  pauseHolder,
  PICKUP_MS,
  QUEUED_LIMIT_MS,
  type EvidenceDecision,
  type HolderContext,
  type PauseEvidence,
} from "./manager-pause-holder";
import { openEscalation } from "./manager-standing-write";
import { appendThread } from "./manager-thread";
import { writeState, type PipelineState } from "./state";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

const plan = (over: Partial<PipelineState> = {}): PipelineState => ({
  slug: "p",
  phase: "plan-pending-review",
  repo: "/r/flow",
  updatedAt: ago(5 * MIN),
  ...over,
});
const ctx = (over: Partial<HolderContext> = {}): HolderContext => ({
  mode: "drive",
  ownerHeld: new Set(),
  atExchangeLimit: new Set(),
  commitmentsFull: false,
  budgetReached: false,
  nowMs: NOW,
  ...over,
});
const dec = (over: Partial<EvidenceDecision>): EvidenceDecision => ({
  id: "d1",
  state: "finished",
  createdAt: ago(30 * MIN),
  hasMessage: false,
  ...over,
});
const ev = (
  decisions: EvidenceDecision[],
  liveEscalation?: PauseEvidence["liveEscalation"],
): PauseEvidence => ({
  decisions,
  ...(liveEscalation ? { liveEscalation } : {}),
});
const who = (e: PauseEvidence | undefined, c = ctx(), s = plan()) =>
  pauseHolder(s, e, c);
const OWNER_PHASE = { who: "owner", why: "phase" };
const STALLED = { who: "owner", why: "stalled" };

describe("pauseHolder: the judgment is live", () => {
  it("should name the manager for a queued judgment", () => {
    expect(who(ev([dec({ state: "queued", createdAt: ago(MIN) })]))).toEqual({
      who: "manager",
      why: "deciding",
    });
  });

  it("should time-limit a queued judgment from its creation, just inside and just past", () => {
    const queued = (ms: number) =>
      ev([dec({ state: "queued", createdAt: ago(ms) })]);
    expect(who(queued(QUEUED_LIMIT_MS - 1)).who).toBe("manager");
    expect(who(queued(QUEUED_LIMIT_MS))).toEqual(STALLED);
  });

  it("should measure the queued limit from the oldest queued judgment", () => {
    const e = ev([
      dec({ id: "d0", state: "queued", createdAt: ago(QUEUED_LIMIT_MS + 1) }),
      dec({ id: "d1", state: "queued", createdAt: ago(MIN) }),
    ]);
    expect(who(e)).toEqual(STALLED);
  });

  it("should name the manager for a running judgment inside the stale cutoff", () => {
    const startedAt = ago(staleAfterMs({}) - 1);
    expect(who(ev([dec({ state: "running", startedAt })])).who).toBe("manager");
  });

  it("should hand a running judgment past the stale cutoff to the owner", () => {
    const startedAt = ago(staleAfterMs({}) + 1);
    expect(who(ev([dec({ state: "running", startedAt })]))).toEqual(STALLED);
  });

  it("should allow a live-pid judgment the longer cutoff", () => {
    const startedAt = ago(staleAfterMs({}) + MIN);
    expect(who(ev([dec({ state: "running", startedAt, pid: 7 })])).who).toBe(
      "manager",
    );
  });

  it("should name the manager for a landed judgment under 15 minutes and the owner at 15", () => {
    const landed = (m: number) =>
      ev([dec({ state: "landed", landedAt: ago(m) })]);
    expect(who(landed(PICKUP_MS - 1)).who).toBe("manager");
    expect(who(landed(PICKUP_MS))).toEqual(STALLED);
  });

  it("should ignore a running record that is not in the evidence (an older stamp)", () => {
    expect(who(ev([]))).toEqual(OWNER_PHASE);
  });
});

describe("pauseHolder: blocked and escalated", () => {
  it("should give a queued judgment to the owner when the commitment cap is full", () => {
    expect(
      who(ev([dec({ state: "queued" })]), ctx({ commitmentsFull: true })),
    ).toEqual({ who: "owner", why: "commitment-limit" });
  });

  it("should not give a queued first-questions opinion to the owner for a full commitment cap", () => {
    expect(
      who(
        ev([dec({ state: "queued", opinion: true, createdAt: ago(MIN) })]),
        ctx({ commitmentsFull: true }),
      ),
    ).toEqual({ who: "manager", why: "deciding" });
  });

  it("should give a queued judgment to the owner when the daily budget is reached", () => {
    expect(
      who(ev([dec({ state: "queued" })]), ctx({ budgetReached: true })),
    ).toEqual({ who: "owner", why: "budget" });
  });

  it("should not let a full cap affect a running judgment", () => {
    const e = ev([dec({ state: "running", startedAt: ago(MIN) })]);
    expect(who(e, ctx({ commitmentsFull: true })).who).toBe("manager");
  });

  it("should name the owner for a live escalation newer than the newest judgment", () => {
    const e = ev([dec({ state: "finished" })], {
      id: "e-1",
      ts: ago(10 * MIN),
    });
    expect(who(e)).toEqual({
      who: "owner",
      why: "escalated",
      escalationId: "e-1",
    });
  });

  it("should name the owner for a live escalation with no judgment at all", () => {
    expect(who(ev([], { id: "e-2", ts: ago(MIN) }))).toMatchObject({
      why: "escalated",
    });
  });

  it("should let a running judgment newer than the escalation win", () => {
    const e = ev([dec({ state: "running", startedAt: ago(MIN) })], {
      id: "e-1",
      ts: ago(40 * MIN),
    });
    expect(who(e).who).toBe("manager");
  });
});

describe("pauseHolder: answers", () => {
  const answer = (over: Partial<EvidenceDecision>) =>
    dec({
      action: "approve",
      messageKind: "approve",
      hasMessage: true,
      finishedAt: ago(5 * MIN),
      ...over,
    });

  it("should call a finished unsent answer ready for 5 minutes and the owner's at 15", () => {
    expect(who(ev([answer({})]))).toEqual({
      who: "manager",
      why: "answer-ready",
    });
    expect(who(ev([answer({ finishedAt: ago(PICKUP_MS) })]))).toEqual(STALLED);
  });

  it("should never count a note send as an answer sent", () => {
    const note = answer({
      action: "note",
      messageKind: "note",
      sentAt: ago(MIN),
    });
    expect(who(ev([note]))).toEqual(OWNER_PHASE);
  });

  it("should name the pipeline for a send up to 15m ago and the owner past it, as the outbox does", () => {
    const sent = (ms: number) => ev([answer({ sentAt: ago(ms) })]);
    expect(who(sent(PICKUP_MS - 1000))).toEqual({
      who: "pipeline",
      sentAt: ago(PICKUP_MS - 1000),
    });
    expect(who(sent(PICKUP_MS)).who).toBe("pipeline");
    expect(who(sent(PICKUP_MS + 1))).toEqual({
      who: "owner",
      why: "not-picked-up",
    });
  });

  it("should give a send with an unreadable time to the owner", () => {
    expect(who(ev([answer({ sentAt: "not-a-time" })]))).toEqual({
      who: "owner",
      why: "not-picked-up",
    });
  });

  it("should return the pause to the owner once the pipeline replied after the send", () => {
    const e = ev([
      answer({ sentAt: ago(5 * MIN), pipelineRepliedAt: ago(MIN) }),
    ]);
    expect(who(e)).toEqual(OWNER_PHASE);
  });

  it("should judge by the newest answer, not an older sent one", () => {
    const older = answer({
      id: "d0",
      sentAt: ago(20 * MIN),
      createdAt: ago(40 * MIN),
    });
    const newer = answer({ id: "d1", createdAt: ago(10 * MIN) });
    expect(who(ev([older, newer]))).toMatchObject({ why: "answer-ready" });
  });

  it("should name a refused newest judgment even when an older answer was sent and replied to", () => {
    const old = answer({
      id: "d0",
      sentAt: ago(20 * MIN),
      pipelineRepliedAt: ago(10 * MIN),
    });
    const refused = dec({ id: "d1", state: "refused", createdAt: ago(MIN) });
    expect(who(ev([old, refused]))).toEqual({ who: "owner", why: "refused" });
  });

  it("should name the owner for a refused newest judgment", () => {
    expect(who(ev([dec({ state: "refused" })]))).toEqual({
      who: "owner",
      why: "refused",
    });
  });
});

describe("pauseHolder: the exchange limit", () => {
  const limited = ctx({ atExchangeLimit: new Set(["p"]) });

  it("should still show the last allowed exchange's answer as the manager's, then the pipeline's", () => {
    const ready = ev([
      dec({
        action: "approve",
        messageKind: "approve",
        hasMessage: true,
        finishedAt: ago(MIN),
      }),
    ]);
    expect(who(ready, limited)).toEqual({
      who: "manager",
      why: "answer-ready",
    });
    const sentAt = ago(MIN);
    const sent = ev([
      dec({
        action: "approve",
        messageKind: "approve",
        hasMessage: true,
        finishedAt: ago(2 * MIN),
        sentAt,
      }),
    ]);
    expect(who(sent, limited)).toEqual({ who: "pipeline", sentAt });
  });

  it("should give a queued judgment at the limit to the owner", () => {
    const e = ev([dec({ state: "queued", createdAt: ago(MIN) })]);
    expect(who(e, limited)).toEqual(OWNER_PHASE);
  });
});

describe("pauseHolder: the owner by default", () => {
  it("should name the owner with no evidence in drive mode", () => {
    expect(who(undefined)).toEqual(OWNER_PHASE);
  });

  it.each([
    ["watch mode", plan(), ctx({ mode: "watch" })],
    ["no manager", plan(), ctx({ mode: null })],
    ["a gated pipeline", plan({ phase: "gated" }), ctx()],
    [
      "a phase the manager cannot decide",
      plan({ phase: "needs-human" }),
      ctx(),
    ],
    ["a held slug", plan(), ctx({ ownerHeld: new Set(["p"]) })],
  ])(
    "should name the owner for %s even with a running judgment",
    (_n, s, c) => {
      const e = ev([dec({ state: "running", startedAt: ago(MIN) })]);
      expect(pauseHolder(s, e, c)).toEqual(OWNER_PHASE);
    },
  );
});

describe("holderCell", () => {
  const s = plan();
  const cell = (h: Parameters<typeof holderCell>[1]) => holderCell(s, h);

  it("should word every holder", () => {
    expect(cell({ who: "manager", why: "deciding" })).toBe(
      "the manager is deciding",
    );
    expect(cell({ who: "manager", why: "answer-ready" })).toBe(
      "answer ready — manager sending",
    );
    expect(cell({ who: "pipeline", sentAt: "x" })).toBe(
      "answer sent — pipeline picking it up",
    );
    expect(cell({ who: "owner", why: "escalated", escalationId: "e-9" })).toBe(
      "manager escalated (e-9) — answer in window p",
    );
    expect(cell({ who: "owner", why: "refused" })).toBe(
      "manager can't decide this — answer in window p",
    );
    expect(cell({ who: "owner", why: "not-picked-up" })).toBe(
      "manager's answer not picked up — answer in window p",
    );
    expect(cell({ who: "owner", why: "commitment-limit" })).toBe(
      "manager's commitment limit reached — answer in window p",
    );
    expect(cell({ who: "owner", why: "stalled" })).toBe(
      "manager's judgment stalled — answer in window p",
    );
    expect(cell({ who: "owner", why: "budget" })).toBe(
      "manager's daily budget reached — answer in window p",
    );
    expect(cell({ who: "owner", why: "phase" })).toBe(
      "plan is waiting for your approval",
    );
  });

  it("should fall back to the phase name for a phase with no reason", () => {
    expect(
      holderCell(plan({ phase: "implementing" }), OWNER_PHASE as never),
    ).toBe("implementing");
  });
});

describe("readPauseEvidence", () => {
  let dir: string;
  let home: string;
  let stateDir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mpev-"));
    home = path.join(dir, "flow");
    stateDir = path.join(dir, "state");
    fs.mkdirSync(stateDir, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("should carry a first-questions opinion flag and no flag on a plan decision", () => {
    const enteredAt = ago(60 * MIN);
    const s = plan({
      phaseLog: [{ phase: "plan-pending-review", at: enteredAt }],
    });
    writeState(s, stateDir);
    const base = {
      repo: "flow",
      slug: "p",
      kind: "plan" as const,
      pauseKey: "plan-approval" as const,
      taskPaths: [],
      evidenceKey: "",
      stamp: `plan-pending-review@${enteredAt}`,
      state: "queued" as const,
      createdAt: ago(30 * MIN),
    };
    createDecision(home, {
      ...base,
      id: "d-op",
      prep: {
        settle: [],
        finalExchange: false,
        oneWay: { words: [], paths: [] },
        opinion: { fingerprint: "f" },
      },
    });
    createDecision(home, { ...base, id: "d-plan", createdAt: ago(20 * MIN) });

    const out = readPauseEvidence(
      [s],
      home,
      readManagerLog({}, home),
      stateDir,
    );

    const by = (id: string) => out.p?.decisions.find((d) => d.id === id);
    expect(by("d-op")?.opinion).toBe(true);
    expect(by("d-plan")).not.toHaveProperty("opinion");
  });

  it("should gather the decision, send, reply and escalation at the current pause", () => {
    const enteredAt = ago(60 * MIN);
    const s = plan({
      phaseLog: [{ phase: "plan-pending-review", at: enteredAt }],
    });
    writeState(s, stateDir);
    const stamp = `plan-pending-review@${enteredAt}`;
    const base = {
      repo: "flow",
      slug: "p",
      kind: "plan" as const,
      pauseKey: "plan-approval" as const,
      taskPaths: [],
      evidenceKey: "",
    };
    createDecision(home, {
      ...base,
      id: "d-now",
      stamp,
      state: "finished",
      createdAt: ago(30 * MIN),
      result: { action: "approve", messageKind: "approve" },
    });
    createDecision(home, {
      ...base,
      id: "d-old",
      stamp: `plan-pending-review@${ago(300 * MIN)}`,
      state: "running",
      createdAt: ago(290 * MIN),
    });
    fs.writeFileSync(path.join(decisionDir(home, "d-now"), "message.md"), "hi");
    appendManagerLog(
      {
        ts: ago(20 * MIN),
        kind: "manager-send",
        repo: "flow",
        slug: "p",
        decisionId: "d-now",
        pauseKey: "plan-approval",
        messageKind: "approve",
      },
      { home },
    );
    appendThread(home, "p", "plan-approval", {
      ts: ago(10 * MIN),
      from: "pipeline",
      text: "ok",
    });
    openEscalation(
      home,
      { decisionId: "d-now", slug: "p", text: "needs you" },
      new Date(NOW - 15 * MIN),
    );

    const log = readManagerLog({}, home);
    const out = readPauseEvidence([s], home, log, stateDir);

    expect(Object.keys(out)).toEqual(["p"]);
    expect(out.p?.decisions.map((d) => d.id)).toEqual(["d-now"]);
    expect(out.p?.decisions[0]).toMatchObject({
      state: "finished",
      action: "approve",
      hasMessage: true,
      sentAt: ago(20 * MIN),
      pipelineRepliedAt: ago(10 * MIN),
    });
    expect(out.p?.liveEscalation?.ts).toBe(ago(15 * MIN));
  });

  it("should derive finishedAt from the decision log, landedAt from the judge file, and no sentAt for a note", () => {
    const enteredAt = ago(60 * MIN);
    const s = plan({
      phaseLog: [{ phase: "plan-pending-review", at: enteredAt }],
    });
    writeState(s, stateDir);
    const base = {
      repo: "flow",
      slug: "p",
      kind: "plan" as const,
      pauseKey: "plan-approval" as const,
      stamp: `plan-pending-review@${enteredAt}`,
      taskPaths: [],
      evidenceKey: "",
    };
    createDecision(home, {
      ...base,
      id: "d-fin",
      state: "finished",
      createdAt: ago(30 * MIN),
      result: { action: "approve", messageKind: "approve" },
    });
    createDecision(home, {
      ...base,
      id: "d-land",
      state: "landed",
      createdAt: ago(25 * MIN),
      startedAt: ago(24 * MIN),
    });
    const judgeFile = path.join(
      decisionDir(home, "d-land"),
      DECISION_FILES.judge,
    );
    fs.writeFileSync(judgeFile, "{}");
    const landedAt = new Date(NOW - 21 * MIN);
    fs.utimesSync(judgeFile, landedAt, landedAt);
    appendManagerLog(
      {
        ts: ago(20 * MIN),
        kind: "decision",
        repo: "flow",
        slug: "p",
        key: "decision:d-fin",
      },
      { home },
    );
    appendManagerLog(
      {
        ts: ago(19 * MIN),
        kind: "manager-send",
        repo: "flow",
        slug: "p",
        decisionId: "d-fin",
        pauseKey: "plan-approval",
        messageKind: "note",
      },
      { home },
    );

    const out = readPauseEvidence(
      [s],
      home,
      readManagerLog({}, home),
      stateDir,
    );
    const byId = Object.fromEntries(
      (out.p?.decisions ?? []).map((d) => [d.id, d]),
    );

    expect(byId["d-fin"]?.finishedAt).toBe(ago(20 * MIN));
    expect(byId["d-fin"]?.sentAt).toBeUndefined();
    expect(byId["d-land"]?.landedAt).toBe(ago(21 * MIN));
    expect(byId["d-land"]?.finishedAt).toBeUndefined();
  });

  it("should read nothing for a pipeline not at a decidable pause and survive an empty home", () => {
    const out = readPauseEvidence(
      [plan({ phase: "implementing" }), plan({ slug: "q" })],
      home,
      [],
      stateDir,
    );
    expect(Object.keys(out)).toEqual(["q"]);
    expect(out.q).toEqual({ decisions: [] });
  });
});
