import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  pauseStamp,
  readDecisionMeta,
  readMessage,
  type DecisionOrigin,
} from "./decision-store";
import { finishDecision } from "./exec-review-finish";
import { prepareDecision } from "./exec-review-plan";
import {
  firstQuestions,
  goodVerdict,
  makeEnv,
  planWith,
  type Env,
} from "./exec-review-test-deps";
import { appendManagerLog, type ManagerLogEntry } from "./manager-log";
import {
  prepareMessage,
  prepareNote,
  prepareOwnerMessage,
  type Prepared,
} from "./manager-message";
import { recordPrepared } from "./manager-owner-prepare";
import { writeManagerRecord } from "./manager-record";
import { updateScope } from "./manager-scope";
import { sendCheckDeps } from "./manager-send-deps";
import { checkSend, type SendCheckDeps } from "./manager-send-check";
import { markShown, openEscalation } from "./manager-standing-write";
import { readState } from "./state";

let e: Env;
let n: number;
beforeEach(() => {
  e = makeEnv();
  n = 0;
  e.addPipeline("sib");
  updateScope(
    () => ({
      version: 1,
      scopes: [`repo:${e.repoName}`],
      updatedAt: "2026-10-26T00:00:00.000Z",
      source: "cli",
    }),
    e.repoHome,
  );
  setMode("drive");
  typed("p1", "carry on", "2026-10-26T00:05:00.000Z");
});
afterEach(() => e.cleanup());

function setMode(mode: "drive" | "watch"): void {
  writeManagerRecord(
    {
      version: 2,
      repo: e.repoName,
      repoPath: path.join(e.root, e.repoName),
      window: `manager-${e.repoName}`,
      mode,
      startedAt: "2026-10-26T00:00:00.000Z",
      model: "opus",
      effort: "high",
      heartbeatSec: 900,
    },
    e.repoHome,
  );
}

function typed(id: string, text: string, ts: string): void {
  fs.mkdirSync(e.repoHome, { recursive: true });
  fs.appendFileSync(
    path.join(e.repoHome, "owner-words.jsonl"),
    `${JSON.stringify({ id, ts, text })}\n`,
  );
}

const deps = (
  over: Partial<SendCheckDeps> = {},
  manager: object = {},
): SendCheckDeps => ({
  ...sendCheckDeps({
    home: e.repoHome,
    repo: e.repoName,
    stateDir: e.stateDir,
    readConfig: () => ({ manager }),
  }),
  requeue: (slug, kind) => prepareDecision({ slug, kind }, e.deps()).decisionId,
  ...over,
});

const call = (message: string, to = "feat") => ({
  tool_name: "SendMessage",
  tool_input: { to, message },
});
const check = (
  message: string,
  o: { to?: string; over?: Partial<SendCheckDeps>; manager?: object } = {},
) => checkSend(call(message, o.to), deps(o.over, o.manager));
const refusal = (v: ReturnType<typeof checkSend>) =>
  v.allow ? "allowed" : v.reason;

const stampOf = (slug = "feat") =>
  pauseStamp(readState(slug, e.stateDir) as never);

/** A decision the helper judged and finished, so its message, hash and screened digest are the real ones. */
function judged(slug = "feat"): { id: string; text: string } {
  const r = prepareDecision({ slug, kind: "plan" }, e.deps());
  if (r.state !== "started") throw new Error(`not started: ${r.state}`);
  const dir = path.join(e.repoHome, "decisions", r.decisionId);
  fs.writeFileSync(
    path.join(dir, "judge.json"),
    JSON.stringify({
      exitCode: 0,
      costUsd: 0.4,
      ms: 10,
      verdictReturned: true,
      timedOut: false,
    }),
  );
  fs.writeFileSync(
    path.join(dir, "verdict.json"),
    JSON.stringify(goodVerdict()),
  );
  finishDecision({ repo: e.repoName, decisionId: r.decisionId }, e.deps());
  return {
    id: r.decisionId,
    text: readMessage(e.repoHome, r.decisionId) as string,
  };
}

/** A decision recorded the way the owner actions and the note helper record theirs. */
function prepared(
  o: {
    slug?: string;
    kind?: "redirect" | "answer" | "approve" | "cancel" | "note";
    by?: "manager" | "owner";
    origin?: DecisionOrigin;
    ownerLine?: string;
    ownerPromptId?: string;
  } = {},
): { id: string; text: string } {
  const slug = o.slug ?? "feat";
  const by = o.by ?? "manager";
  const kind = o.kind ?? "redirect";
  const id = `d-${n++}`;
  const stamp = stampOf(slug);
  let p: Prepared;
  if (kind === "note") {
    p = prepareNote({ decisionId: id, stamp, by, text: "mind the deadline" });
  } else if (by === "owner") {
    p = prepareOwnerMessage({
      kind: kind as "approve",
      decisionId: id,
      stamp,
      ownerLine: o.ownerLine ?? "ok feat",
      why: "the owner answered",
    });
  } else {
    p = prepareMessage({
      decision: {
        action: kind as "redirect",
        conditions: [],
        points: ["Fix it"],
        text: "An answer.",
        reason: "r",
        recommendation: "",
        errorTypes: [],
        debateReply: false,
      },
      decisionId: id,
      stamp,
      by,
      slug,
    });
  }
  recordPrepared(e.repoHome, {
    deps: {
      repo: e.repoName,
      now: new Date("2026-10-26T01:00:00.000Z"),
      stateDir: e.stateDir,
      slugInScope: () => true,
    },
    state: readState(slug, e.stateDir) as never,
    decisionId: id,
    prepared: p,
    by,
    origin: o.origin ?? (kind === "note" ? "note" : "owner-reply"),
    reason: "test",
    ownerPromptId: o.ownerPromptId ?? "p1",
  });
  return { id, text: p.text };
}

const sendLine = (over: Partial<ManagerLogEntry> = {}) =>
  appendManagerLog(
    {
      ts: "2026-10-26T00:10:00.000Z",
      kind: "manager-send",
      repo: e.repoName,
      slug: "feat",
      pauseKey: "plan-approval",
      ...over,
    },
    { home: e.repoHome },
  );

describe("the rows, in order", () => {
  it("refuses a payload that is not a SendMessage with a target and a message (malformed)", () => {
    const bad = [
      null,
      "text",
      {},
      { tool_name: "Bash", tool_input: { to: "feat", message: "x" } },
      { tool_name: "SendMessage", tool_input: { to: "feat" } },
      { tool_name: "SendMessage", tool_input: { message: "x" } },
    ];
    for (const input of bad) {
      expect(refusal(checkSend(input, deps())), JSON.stringify(input)).toBe(
        "malformed",
      );
    }
  });

  it("refuses a target that is not a slug (not-a-slug)", () => {
    for (const to of ["*", "../a", "A", "a b", "manager"]) {
      expect(refusal(check("x", { to })), to).toBe("not-a-slug");
    }
  });

  it("refuses a pipeline of another repo, and one outside the scope (out-of-scope)", () => {
    e.addPipeline("away", { repo: path.join(e.root, "otherrepo") });
    expect(refusal(check(prepared().text, { to: "away" }))).toBe(
      "out-of-scope",
    );
    updateScope(
      () => ({
        version: 1,
        scopes: ["pipeline:sib"],
        updatedAt: "2026-10-26T00:00:00.000Z",
        source: "cli",
      }),
      e.repoHome,
    );
    expect(refusal(check(prepared().text))).toBe("out-of-scope");
  });

  it("refuses a first line that is not a typed head (no-head)", () => {
    expect(refusal(check("hello there"))).toBe("no-head");
  });

  it("refuses everything but a note while the window only watches (watch-mode)", () => {
    const approve = prepared();
    const note = prepared({ kind: "note" });
    setMode("watch");
    expect(refusal(check(approve.text))).toBe("watch-mode");
    expect(check(note.text).allow).toBe(true);
  });

  it("refuses a decision that was never logged (unknown-decision)", () => {
    const head = `flow-manager redirect decision=nope stamp=${stampOf()} by=manager\nWhy: x\nUndo: y\n\nbody`;
    expect(refusal(check(head))).toBe("unknown-decision");
  });

  it("refuses another pipeline's decision (wrong-target)", () => {
    expect(refusal(check(prepared().text, { to: "sib" }))).toBe("wrong-target");
  });

  it("refuses a decision already sent (already-sent)", () => {
    const d = prepared();
    sendLine({ decisionId: d.id });
    expect(refusal(check(d.text))).toBe("already-sent");
  });

  it("refuses when the state cannot be read, and not for good (state-unreadable)", () => {
    const d = prepared();
    updateScope(
      () => ({
        version: 1,
        scopes: ["pipeline:feat"],
        updatedAt: "2026-10-26T00:00:00.000Z",
        source: "cli",
      }),
      e.repoHome,
    );
    fs.writeFileSync(path.join(e.stateDir, "feat.json"), "{not json");
    const v = check(d.text);
    expect(refusal(v)).toBe("state-unreadable");
    fs.writeFileSync(
      path.join(e.stateDir, "feat.json"),
      JSON.stringify({
        slug: "feat",
        phase: "plan-pending-review",
        repo: path.join(e.root, e.repoName),
        updatedAt: "2026-10-26T00:00:00.000Z",
      }),
    );
    expect(check(d.text).allow).toBe(true);
  });

  it("refuses a message for a pause the pipeline has left (stale-stamp)", () => {
    const d = prepared();
    e.addPipeline("feat", { updatedAt: "2026-10-27T00:00:00.000Z" });
    expect(refusal(check(d.text))).toBe("stale-stamp");
  });

  it("refuses a kind the phase does not take (kind-not-legal)", () => {
    expect(refusal(check(prepared({ kind: "answer" }).text))).toBe(
      "kind-not-legal",
    );
  });

  it("refuses a body that differs, naming the first differing line (body-mismatch)", () => {
    const d = prepared();
    const v = check(d.text.replace("1. Fix it", "1. Fix that"));
    expect(refusal(v)).toBe("body-mismatch");
    expect(!v.allow && v.detail).toContain(
      'line 6: expected "1. Fix it", got "1. Fix that"',
    );
  });

  it("allows a body that differs only in trailing spaces", () => {
    const d = prepared();
    const spaced = `${d.text
      .split("\n")
      .map((l) => `${l}   `)
      .join("\n")}\n\n`;
    expect(check(spaced).allow).toBe(true);
  });

  it("refuses a message whose judged plan was edited in place after Finish (document-changed)", () => {
    const d = judged();
    e.addPipeline("feat", {}, planWith(["src/feat.ts", "src/new.ts"]));
    expect(refusal(check(d.text))).toBe("document-changed");
  });

  it("allows a first-questions opinion note for a pipeline with no working copy", () => {
    firstQuestions(e);
    const r = prepareDecision({ slug: "feat", kind: "interview" }, e.deps());
    if (r.state !== "started") throw new Error(`not started: ${r.state}`);
    const dir = path.join(e.repoHome, "decisions", r.decisionId);
    fs.writeFileSync(
      path.join(dir, "judge.json"),
      JSON.stringify({
        exitCode: 0,
        costUsd: 0.4,
        ms: 10,
        verdictReturned: true,
        timedOut: false,
      }),
    );
    fs.writeFileSync(
      path.join(dir, "verdict.json"),
      JSON.stringify({
        decision: "advise",
        goal: "export the run",
        rationale: "one command",
        picks: [{ question: "Q1", pick: "a", why: "same" }],
      }),
    );
    finishDecision({ repo: e.repoName, decisionId: r.decisionId }, e.deps());
    const text = readMessage(e.repoHome, r.decisionId) as string;
    expect(text.split("\n", 1)[0]).toContain("flow-manager note");
    expect(refusal(check(text))).toBe("allowed");
  });

  it("refuses a message when the owner typed after the packet, and queues the judgment again (owner-line-since)", () => {
    const d = judged();
    typed("p2", "one more thing", "2026-10-26T05:00:00.000Z");
    const v = check(d.text);
    expect(refusal(v)).toBe("owner-line-since");
    const requeued = !v.allow ? v.requeued : undefined;
    expect(requeued).toBeDefined();
    expect(requeued).not.toBe(d.id);
    const meta = readDecisionMeta(e.repoHome, requeued as string);
    expect(["queued", "running"]).toContain(meta?.state);
    expect(
      fs.readFileSync(
        path.join(e.repoHome, "decisions", requeued as string, "packet.md"),
        "utf8",
      ),
    ).toContain("one more thing");
  });

  it("refuses an owner-carried message whose line is not on record, not quoted, or answers nothing (owner-line-invalid)", () => {
    const missing = prepared({
      by: "owner",
      kind: "approve",
      ownerPromptId: "p9",
    });
    expect(refusal(check(missing.text))).toBe("owner-line-invalid");
    typed("p3", "ok feat", "2026-10-26T00:30:00.000Z");
    const noEscalation = prepared({
      by: "owner",
      kind: "approve",
      ownerPromptId: "p3",
    });
    expect(refusal(check(noEscalation.text))).toBe("owner-line-invalid");
    const misquoted = prepared({
      by: "owner",
      kind: "approve",
      ownerPromptId: "p3",
      ownerLine: "ok feat, and merge it",
    });
    expect(refusal(check(misquoted.text))).toBe("owner-line-invalid");
  });

  it("refuses a sixth message of any kind to one pipeline at one pause, and no other pipeline (exchange-limit)", () => {
    const first = prepared();
    const other = prepared({ slug: "sib" });
    for (let i = 0; i < 5; i++) sendLine({ decisionId: `old-${i}` });
    expect(refusal(check(first.text))).toBe("exchange-limit");
    expect(refusal(check(prepared({ kind: "note" }).text))).toBe(
      "exchange-limit",
    );
    expect(check(other.text, { to: "sib" }).allow).toBe(true);
  });

  it("counts a pause's exchanges across a redirect back to planning and a re-entry (exchange-limit)", () => {
    for (let i = 0; i < 5; i++) sendLine({ decisionId: `old-${i}` });
    e.addPipeline("feat", {
      phaseLog: [
        { phase: "plan-pending-review", at: "2026-10-26T00:00:00.000Z" },
        { phase: "planning", at: "2026-10-26T00:20:00.000Z" },
        { phase: "plan-pending-review", at: "2026-10-26T00:40:00.000Z" },
      ],
    });
    expect(stampOf()).toContain("2026-10-26T00:40:00.000Z");
    expect(refusal(check(prepared().text))).toBe("exchange-limit");
  });

  it("refuses the manager's own approve at the commitment limit (commitment-limit)", () => {
    const d = judged();
    appendManagerLog(
      {
        ts: "2026-10-26T00:10:00.000Z",
        kind: "launch",
        repo: e.repoName,
        slug: "other",
      },
      { home: e.repoHome },
    );
    expect(refusal(check(d.text, { manager: { maxCommitments: 1 } }))).toBe(
      "commitment-limit",
    );
    expect(check(d.text).allow).toBe(true);
  });
});

describe("what is allowed", () => {
  it("allows the manager's approve with the facts the caller logs", () => {
    const d = judged();
    const v = check(d.text);
    expect(v).toEqual({
      allow: true,
      slug: "feat",
      decisionId: d.id,
      kind: "approve",
      by: "manager",
      pauseKey: "plan-approval",
    });
  });

  it("allows an owner-carried approve and names the escalation it answers", () => {
    e.seed({ id: "esc-1" });
    const esc = openEscalation(
      e.repoHome,
      { decisionId: "esc-1", slug: "feat", text: "needs you" },
      new Date("2026-10-26T00:10:00.000Z"),
    );
    markShown(e.repoHome, esc.id, new Date("2026-10-26T00:20:00.000Z"));
    typed("p4", "ok feat", "2026-10-26T00:30:00.000Z");
    const d = prepared({ by: "owner", kind: "approve", ownerPromptId: "p4" });

    const v = check(d.text);

    expect(v).toMatchObject({
      allow: true,
      by: "owner",
      answeredEscalation: esc.id,
      ownerPromptId: "p4",
    });
  });

  it("answers the one live escalation with an unnamed line while a stale one for a gone pipeline stays unclosed", () => {
    e.seed({ id: "esc-1" });
    const stale = openEscalation(
      e.repoHome,
      { decisionId: "esc-old", slug: "gone", text: "old" },
      new Date("2026-10-26T00:09:00.000Z"),
    );
    markShown(e.repoHome, stale.id, new Date("2026-10-26T00:19:00.000Z"));
    const live = openEscalation(
      e.repoHome,
      { decisionId: "esc-1", slug: "feat", text: "needs you" },
      new Date("2026-10-26T00:10:00.000Z"),
    );
    markShown(e.repoHome, live.id, new Date("2026-10-26T00:20:00.000Z"));
    typed("p4", "approve", "2026-10-26T00:30:00.000Z");
    const d = prepared({
      by: "owner",
      kind: "approve",
      ownerPromptId: "p4",
      ownerLine: "approve",
    });

    expect(check(d.text)).toMatchObject({
      allow: true,
      answeredEscalation: live.id,
    });
  });

  it("allows an owner's reverse that names the pipeline without an open escalation", () => {
    typed("p5", "cancel feat please", "2026-10-26T00:30:00.000Z");
    const d = prepared({
      by: "owner",
      kind: "cancel",
      origin: "reverse",
      ownerPromptId: "p5",
      ownerLine: "cancel feat please",
    });
    expect(check(d.text).allow).toBe(true);
  });

  it("refuses an owner-reply redirect that names the pipeline but answers no shown escalation (owner-line-invalid)", () => {
    typed("p7", "redirect feat please", "2026-10-26T00:30:00.000Z");
    const d = prepared({
      by: "owner",
      kind: "redirect",
      origin: "owner-reply",
      ownerPromptId: "p7",
      ownerLine: "redirect feat please",
    });
    expect(refusal(check(d.text))).toBe("owner-line-invalid");
  });

  it("refuses a reverse whose owner line does not name the pipeline (owner-line-invalid)", () => {
    typed("p8", "cancel it please", "2026-10-26T00:30:00.000Z");
    const d = prepared({
      by: "owner",
      kind: "cancel",
      origin: "reverse",
      ownerPromptId: "p8",
      ownerLine: "cancel it please",
    });
    expect(refusal(check(d.text))).toBe("owner-line-invalid");
  });

  it("refuses an owner-carried decision with no origin, and a kind its origin cannot produce (owner-line-invalid)", () => {
    typed("p9", "cancel feat please", "2026-10-26T00:30:00.000Z");
    const d = prepared({
      by: "owner",
      kind: "cancel",
      origin: "reverse",
      ownerPromptId: "p9",
      ownerLine: "cancel feat please",
    });
    expect(check(d.text).allow).toBe(true);
    const noOrigin = (v: ReturnType<typeof deps>) => ({
      ...v,
      readLog: () =>
        v
          .readLog()
          .map((l) =>
            l.decision === undefined
              ? l
              : { ...l, decision: { ...l.decision, origin: undefined } },
          ),
    });
    expect(refusal(checkSend(call(d.text), noOrigin(deps())))).toBe(
      "owner-line-invalid",
    );
    const wrongKind = prepared({
      by: "owner",
      kind: "cancel",
      origin: "note",
      ownerPromptId: "p9",
      ownerLine: "cancel feat please",
    });
    expect(refusal(check(wrongKind.text))).toBe("owner-line-invalid");
  });

  it("allows an owner-carried note that names the pipeline", () => {
    typed("p6", "tell feat to mind the deadline", "2026-10-26T00:30:00.000Z");
    const id = "n-1";
    const p = prepareNote({
      decisionId: id,
      stamp: stampOf(),
      by: "owner",
      text: "tell feat to mind the deadline",
    });
    recordPrepared(e.repoHome, {
      deps: {
        repo: e.repoName,
        now: new Date("2026-10-26T01:00:00.000Z"),
        stateDir: e.stateDir,
        slugInScope: () => true,
      },
      state: readState("feat", e.stateDir) as never,
      decisionId: id,
      prepared: p,
      by: "owner",
      origin: "note",
      reason: "t",
      ownerPromptId: "p6",
    });
    expect(check(p.text).allow).toBe(true);
  });
});

describe("failing closed", () => {
  it("treats a thrown dependency as a refusal, never an allow", () => {
    const d = prepared();
    const boom = () => {
      throw new Error("disk gone");
    };
    for (const over of [
      { readLog: boom },
      { readState: boom },
      { mode: boom },
      { readMeta: boom },
      { readOwnerWords: boom },
      { limits: boom },
    ] as Array<Partial<SendCheckDeps>>) {
      expect(check(d.text, { over }).allow, Object.keys(over)[0]).toBe(false);
    }
  });

  it("writes no manager-send line when it refuses", () => {
    check("hello there");
    check(prepared().text, { to: "sib" });
    const raw = fs.existsSync(path.join(e.repoHome, "log.jsonl"))
      ? fs.readFileSync(path.join(e.repoHome, "log.jsonl"), "utf8")
      : "";
    expect(raw).not.toContain('"manager-send"');
  });
});
