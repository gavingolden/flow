import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listDecisions, readDecisionMeta } from "./decision-store";
import { finishDecision, reapStale, startPrepared } from "./exec-review-finish";
import { prepareDecision } from "./exec-review-plan";
import { judgedDigest } from "./exec-review-docs";
import { startJudge } from "./exec-review-queue";
import { screenedDocsUnchanged } from "./exec-review-recheck";
import {
  FQ_REQUEST as REQUEST,
  FQ_ROUND as ROUND,
  firstQuestions,
  makeEnv,
  type Env,
} from "./exec-review-test-deps";
import { outbox, renderOutbox } from "./manager-ctl-outbox";
import { appendManagerLog, readManagerLog } from "./manager-log";
import { parseMessageHead } from "./manager-message";
import { readStandingRecords } from "./manager-standing";
import { appendThread, readThread } from "./manager-thread";
import { collectFeed, type FeedCursor } from "./manager-wait-feed";
import { recordLastPause } from "./pause-capture";
import { readState } from "./state";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const docDeps = () => ({
  readFile: (p: string) => fs.readFileSync(p, "utf8"),
  stateDir: e.stateDir,
});

const seedFirst = () =>
  e.seed({
    kind: "interview",
    pauseKey: "first-questions",
    stamp: "triage-pending-interview@2026-10-26T00:00:00.000Z",
  });

describe("a worktree-less first-questions round", () => {
  it("should keep its documents unchanged when the saved last pause is rewritten", () => {
    firstQuestions(e);
    const meta = seedFirst();
    expect(
      screenedDocsUnchanged(meta, readState("feat", e.stateDir), e.deps()),
    ).toBe(true);

    recordLastPause(
      "feat",
      "triage-pending-interview",
      "**TLDR:** the round, rendered\n\n**Next action:** answer",
      e.stateDir,
    );
    firstQuestions(e, { interview: `${ROUND}\n` });

    expect(
      screenedDocsUnchanged(meta, readState("feat", e.stateDir), e.deps()),
    ).toBe(true);
  });

  it("should change its documents when an option's wording or the request changes", () => {
    const state = firstQuestions(e);
    const before = judgedDigest("interview", state, docDeps());
    const reworded = firstQuestions(e, {
      interview: ROUND.replace("json files", "yaml files"),
    });
    expect(judgedDigest("interview", reworded, docDeps())).not.toBe(before);
    firstQuestions(e, {}, "Add an import command instead.");
    expect(judgedDigest("interview", reworded, docDeps())).not.toBe(before);
  });

  it("should spawn its call from the repo checkout", () => {
    const state = firstQuestions(e);
    const meta = seedFirst();
    const r = startJudge(e.repoHome, meta.id, e.deps());
    expect(r.kind).toBe("started");
    const argv = e.spawns[0];
    expect(argv[argv.indexOf("--cwd") + 1]).toBe(state.repo);
    expect(listDecisions(e.repoHome)[0].state).toBe("running");
  });

  it("should still refuse to start a plan decision that has no working copy", () => {
    e.addPipeline("feat", { worktree: undefined });
    const meta = e.seed();
    expect(startJudge(e.repoHome, meta.id, e.deps())).toEqual({
      kind: "spawn-failed",
    });
    expect(e.spawns).toHaveLength(0);
  });
});

describe("the commitment limit", () => {
  const limited = () =>
    e.deps({ readConfig: () => ({ manager: { maxCommitments: 1 } }) });
  const launch = () =>
    appendManagerLog(
      {
        ts: "2026-10-25T00:00:00.000Z",
        kind: "launch",
        repo: e.repoName,
        slug: "other",
      },
      { home: e.repoHome },
    );
  const opinion = {
    settle: [],
    finalExchange: false,
    oneWay: { words: [], paths: [] },
    opinion: { fingerprint: "f" },
  };
  const state = (id: string) => readDecisionMeta(e.repoHome, id)?.state;

  it("an opinion starts at the commitment limit", () => {
    firstQuestions(e);
    launch();
    const r = prepareDecision({ slug: "feat", kind: "interview" }, limited());
    expect(r.state).toBe("started");
  });

  it("starts a queued opinion in the queue pass and in the claim, but holds a plan decision", () => {
    firstQuestions(e);
    e.addPipeline("p2");
    launch();
    const claimed = seedFirst();
    e.seed({
      id: "int-pass",
      kind: "interview",
      pauseKey: "first-questions",
      stamp: "triage-pending-interview@2026-10-26T00:00:00.000Z",
      prep: opinion,
    });
    const plan = e.seed({ id: "plan-held", slug: "p2" });
    expect(startJudge(e.repoHome, claimed.id, limited())).toMatchObject({
      kind: "blocked",
      blockedBy: "commitment-limit",
    });

    reapStale(e.repoHome, limited());

    expect(state("int-pass")).toBe("running");
    expect(state(plan.id)).toBe("queued");
    const marked = e.seed({
      id: "int-claim",
      kind: "interview",
      pauseKey: "first-questions",
      stamp: "triage-pending-interview@2026-10-26T00:00:00.000Z",
      prep: opinion,
    });
    expect(startJudge(e.repoHome, marked.id, limited()).kind).toBe("started");
  });
});

describe("finishing an opinion", () => {
  const dir = (id: string) => path.join(e.repoHome, "decisions", id);
  const has = (id: string, f: string) => fs.existsSync(path.join(dir(id), f));
  const read = (id: string, f: string) =>
    fs.readFileSync(path.join(dir(id), f), "utf8");
  const opinion = (over: object = {}) => ({
    decision: "advise",
    goal: "export the run as CSV",
    rationale: "the request names one command",
    picks: [
      { question: "Q1", pick: "b", why: "no new dependency" },
      { question: "Q2", pick: "use the existing pattern", why: "it exists" },
    ],
    missing: ["Who reads the file?"],
    ...over,
  });
  const decide = () => {
    firstQuestions(e);
    const r = prepareDecision({ slug: "feat", kind: "interview" }, e.deps());
    if (r.state !== "started") throw new Error(`not started: ${r.state}`);
    return r.decisionId;
  };
  const land = (id: string, verdict: unknown | null, judge: object = {}) => {
    if (verdict !== null) {
      fs.writeFileSync(
        path.join(dir(id), "verdict.json"),
        typeof verdict === "string" ? verdict : JSON.stringify(verdict),
      );
    }
    fs.writeFileSync(
      path.join(dir(id), "judge.json"),
      JSON.stringify({
        exitCode: 0,
        costUsd: 0.4,
        ms: 900,
        verdictReturned: verdict !== null,
        timedOut: false,
        ...judge,
      }),
    );
    return finishDecision({ repo: e.repoName, decisionId: id }, e.deps());
  };
  const noEscalation = (id: string) => {
    expect(has(id, "escalation.md")).toBe(false);
    expect(readStandingRecords(e.repoHome)).toEqual([]);
    expect(readDecisionMeta(e.repoHome, id)).toMatchObject({
      state: "finished",
      result: { action: "no-verdict", opinion: true },
    });
  };
  const slugs = { slugInScope: () => true };
  const out = () =>
    outbox(e.repoHome, {
      now: new Date("2026-10-26T02:00:00.000Z"),
      stateDir: e.stateDir,
      ...slugs,
    });
  const feedFrom = (cursor: FeedCursor | null) =>
    collectFeed({
      home: e.repoHome,
      repo: e.repoName,
      mode: "drive",
      slugs: ["feat"],
      cursor,
    });

  it("writes a note by the manager and appends it to the thread", () => {
    const id = decide();
    const r = land(id, opinion());
    expect(r).toMatchObject({ action: "note", messageKind: "note" });
    const text = read(id, "message.md");
    expect(parseMessageHead(text)).toMatchObject({
      kind: "note",
      by: "manager",
    });
    expect(text).toContain("### ❓ The manager's view");
    expect(text).toContain("Manager's picks: 1b; 2: use the existing pattern");
    expect(
      readThread(e.repoHome, "feat", "first-questions").map(
        (t) => t.decisionId,
      ),
    ).toEqual([id]);
    const line = readManagerLog({ repo: e.repoName }, e.repoHome).find(
      (l) => l.kind === "decision",
    );
    expect(line?.decision).toMatchObject({
      action: "note",
      messageKind: "note",
    });
    expect(readDecisionMeta(e.repoHome, id)?.prep?.ownerNote).toBe(
      "Sent feat my opinion on its questions (disagree on Q1); you answer in its window: flow attach feat",
    );
    expect(
      fs.readFileSync(path.join(dir(id), "meta.json"), "utf8"),
    ).not.toContain("fewer files");
  });

  it("one opinion per round", () => {
    const id = decide();
    land(id, opinion());
    appendThread(e.repoHome, "feat", "first-questions", {
      ts: "2026-10-26T03:00:00.000Z",
      from: "pipeline",
      text: "shown to the owner",
    });
    const again = prepareDecision(
      { slug: "feat", kind: "interview" },
      e.deps(),
    );
    expect(again).toMatchObject({ state: "existing", decisionId: id });
    expect(e.spawns).toHaveLength(1);
  });

  it("ends a malformed opinion with an owner line and no escalation", () => {
    const id = decide();
    land(id, "not an opinion at all");
    noEscalation(id);
    expect(read(id, "owner-line.md")).toContain("could not form an opinion");
    expect(read(id, "owner-line.md")).toContain("flow attach feat");
  });

  it("ends a timed-out call with an owner line and no escalation", () => {
    const id = decide();
    land(id, null, { exitCode: 1, timedOut: true, costUsd: null });
    noEscalation(id);
    expect(read(id, "owner-line.md")).toContain("ran out of time");
  });

  it("returns no-opinion when the packet could not be built", () => {
    firstQuestions(e);
    const m = e.seed({
      id: "int-nopacket",
      kind: "interview",
      pauseKey: "first-questions",
      stamp: "triage-pending-interview@2026-10-26T00:00:00.000Z",
      prep: {
        settle: [],
        finalExchange: false,
        oneWay: { words: [], paths: [] },
        opinion: { fingerprint: "f" },
      },
    });
    fs.rmSync(path.join(e.homeDir, ".flow", "product.md"));
    const r = startPrepared(e.repoHome, m.id, e.deps());
    expect(r).toMatchObject({ state: "no-opinion", decisionId: m.id });
    expect(r.state === "no-opinion" ? r.ownerLine : "").toContain(
      "could not form an opinion",
    );
    noEscalation(m.id);
  });

  it("returns no-opinion when the call could not be started", () => {
    firstQuestions(e);
    e.spawn.result = null;
    const r = prepareDecision({ slug: "feat", kind: "interview" }, e.deps());
    expect(r).toMatchObject({ state: "no-opinion" });
    if (r.state !== "no-opinion") return;
    noEscalation(r.decisionId);
  });

  it("failed opinion reaches the owner once", () => {
    const start = feedFrom(null).cursor;
    firstQuestions(e);
    e.spawn.result = null;
    const r = prepareDecision({ slug: "feat", kind: "interview" }, e.deps());
    const woke = feedFrom(start);
    expect(woke.events).toEqual([
      {
        kind: "decision-ready",
        slug: "feat",
        repo: e.repoName,
        decisionId: r.decisionId,
        outcome: "owner-line",
      },
    ]);
    expect(renderOutbox(out())).toContain(
      `TELL THE OWNER about feat (decision ${r.decisionId}): feat: the manager could not form an opinion`,
    );
    expect(renderOutbox(out())).toBe("nothing to send");
  });

  it("late opinion reaches the owner once", () => {
    const start = feedFrom(null).cursor;
    const id = decide();
    firstQuestions(e, { phase: "triaging" });
    land(id, opinion());
    expect(feedFrom(start).events).toMatchObject([{ outcome: "owner-line" }]);
    const first = renderOutbox(out());
    expect(first).toContain(
      "feat moved on before my opinion arrived; I would have disagreed on Q1 (b, not a)",
    );
    expect(has(id, "message.md")).toBe(false);
    expect(renderOutbox(out())).toBe("nothing to send");
  });

  it("late opinion that matches every pick says it agreed", () => {
    const id = decide();
    firstQuestions(e, { phase: "triaging" });
    land(
      id,
      opinion({
        picks: [
          { question: "Q1", pick: "a", why: "" },
          { question: "Q2", pick: "use the existing pattern", why: "" },
        ],
      }),
    );
    expect(renderOutbox(out())).toContain("I agreed with every pick");
  });

  it("late opinion with a different freeform pick does not claim agreement", () => {
    const id = decide();
    firstQuestions(e, { phase: "triaging" });
    land(
      id,
      opinion({
        picks: [
          { question: "Q1", pick: "a", why: "" },
          { question: "Q2", pick: "something else", why: "" },
        ],
      }),
    );
    const text = renderOutbox(out());
    expect(text).not.toContain("I agreed with every pick");
    expect(text).toContain("Q2 (something else, not use the existing pattern)");
  });

  it("late opinion on a round the pipeline no longer holds lists its picks", () => {
    const id = decide();
    firstQuestions(e, { phase: "triaging", interview: undefined });
    land(id, opinion());
    expect(renderOutbox(out())).toContain(
      "my picks were Q1 b, Q2 use the existing pattern",
    );
  });

  it("stale opinion note reaches the owner once", () => {
    const start = feedFrom(null).cursor;
    const id = decide();
    land(id, opinion());
    expect(feedFrom(start).events).toMatchObject([{ outcome: "message" }]);
    firstQuestions(e, { phase: "triaging" });
    const first = renderOutbox(out());
    expect(first).toContain("DROPPED as stale");
    expect(first).toContain("feat moved on before my opinion arrived");
    expect(renderOutbox(out())).not.toContain("moved on before my opinion");
  });
});
