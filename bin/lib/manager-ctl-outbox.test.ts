import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDecision,
  updateDecisionMeta,
  type DecisionMeta,
} from "./decision-store";
import {
  outbox,
  renderOutbox,
  SENT_NO_REPLY_SEC,
  type OutboxDeps,
} from "./manager-ctl-outbox";
import { appendManagerLog } from "./manager-log";
import { prepareOwnerMessage } from "./manager-message";
import {
  newDecisionId,
  recordPrepared,
  type ActionDeps,
} from "./manager-owner-prepare";
import { readStandingRecords } from "./manager-standing";
import { openEscalation } from "./manager-standing-write";
import { appendThread } from "./manager-thread";
import { writeState, type PipelineState } from "./state";

let dir: string;
let home: string;
let stateDir: string;
const NOW = new Date("2026-12-01T12:00:00.000Z");
const ENTERED = "2026-12-01T11:00:00.000Z";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mout-"));
  home = path.join(dir, "flow");
  stateDir = path.join(dir, "state");
  fs.mkdirSync(stateDir, { recursive: true });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const put = (slug: string, phase: string, at = ENTERED, pr?: number) =>
  writeState(
    {
      slug,
      phase,
      repo: "/r/flow",
      updatedAt: at,
      phaseLog: [{ phase, at }],
      ...(pr === undefined ? {} : { pr }),
    } as PipelineState,
    stateDir,
  );

const deps = (now = NOW): OutboxDeps & ActionDeps => ({
  repo: "flow",
  now,
  stateDir,
  slugInScope: () => true,
});

function prepare(slug: string, text = "  yes, go ahead  ") {
  const id = newDecisionId();
  const state = JSON.parse(
    fs.readFileSync(path.join(stateDir, `${slug}.json`), "utf8"),
  ) as PipelineState;
  recordPrepared(home, {
    deps: deps(),
    state,
    decisionId: id,
    prepared: prepareOwnerMessage({
      kind: "approve",
      decisionId: id,
      stamp: `${state.phase}@${ENTERED}`,
      ownerLine: text,
      why: "test",
    }),
    by: "owner",
    origin: "owner-reply",
    reason: "test",
    ownerPromptId: "w1",
  });
  return id;
}

const send = (decisionId: string, slug: string, ts: string) =>
  appendManagerLog(
    { ts, kind: "manager-send", repo: "flow", slug, decisionId },
    { home },
  );

describe("outbox messages", () => {
  it("should list a prepared unsent message with its exact text", () => {
    put("alpha", "plan-pending-review");
    const id = prepare("alpha");
    const r = outbox(home, deps());
    expect(r.messages).toHaveLength(1);
    expect(r.messages[0]).toMatchObject({
      slug: "alpha",
      decisionId: id,
      kind: "approve",
      by: "owner",
    });
    expect(r.messages[0].text).toContain("<<<\n  yes, go ahead  \n>>>");
    expect(renderOutbox(r)).toContain(
      `=== begin message ${id} ===\nflow-manager approve`,
    );
  });

  it("should print the owner note after the message block, never inside it", () => {
    put("alpha", "plan-pending-review");
    const id = prepare("alpha");
    const note =
      "Sent back to alpha automatically: rerun its outside review and fix broken plan citations.";
    updateDecisionMeta(home, id, {
      prep: {
        settle: [],
        finalExchange: false,
        oneWay: { words: [], paths: [] },
        ownerNote: note,
      },
    });
    const r = outbox(home, deps());
    expect(r.messages[0].ownerNote).toBe(note);
    const out = renderOutbox(r);
    const end = out.indexOf(`=== end message ${id} ===`);
    const tell = out.indexOf(`TELL THE OWNER: ${note}`);
    expect(end).toBeGreaterThan(0);
    expect(tell).toBeGreaterThan(end);
    expect(out.slice(0, end)).not.toContain("TELL THE OWNER");
    expect(note).not.toMatch(/[/\\]|\d/);
  });

  it("should print no owner line for a message without a note", () => {
    put("alpha", "plan-pending-review");
    prepare("alpha");
    expect(renderOutbox(outbox(home, deps()))).not.toContain("TELL THE OWNER");
  });

  it("should drop one whose pipeline moved on, with a reason", () => {
    put("alpha", "plan-pending-review");
    const id = prepare("alpha");
    put("alpha", "implementing", "2026-12-01T11:30:00.000Z");
    const r = outbox(home, deps());
    expect(r.messages).toEqual([]);
    expect(r.dropped).toEqual([
      { decisionId: id, reason: "the pipeline moved on to implementing" },
    ]);
  });

  it("should not list one that has a manager-send line", () => {
    put("alpha", "plan-pending-review");
    const id = prepare("alpha");
    send(id, "alpha", "2026-12-01T11:55:00.000Z");
    expect(outbox(home, deps()).messages).toEqual([]);
  });

  it("should skip a pipeline outside the window's scope", () => {
    put("alpha", "plan-pending-review");
    prepare("alpha");
    const r = outbox(home, { ...deps(), slugInScope: () => false });
    expect(r.messages).toEqual([]);
    expect(r.dropped).toEqual([]);
  });
});

describe("outbox escalations", () => {
  function escalate(slug: string, pr: number) {
    const id = `esc-${slug}`;
    const meta: DecisionMeta = {
      id,
      repo: "flow",
      slug,
      kind: "plan",
      pauseKey: "plan-approval",
      stamp: `plan-pending-review@${ENTERED}`,
      state: "finished",
      createdAt: ENTERED,
      taskPaths: [],
      evidenceKey: "",
    };
    createDecision(home, meta);
    return openEscalation(
      home,
      {
        decisionId: id,
        slug,
        pr,
        text: "# Needs you\n**Recommendation:** approve",
      },
      new Date(ENTERED),
    );
  }

  it("should list an open escalation with its PR number and mark it shown once", () => {
    put("alpha", "plan-pending-review", ENTERED, 12);
    const e = escalate("alpha", 12);
    const first = outbox(home, deps());
    expect(first.escalations).toEqual([
      {
        id: e.id,
        slug: "alpha",
        pr: 12,
        text: expect.stringContaining("Recommendation"),
      },
    ]);
    expect(renderOutbox(first)).toContain(`ESCALATION ${e.id} - alpha #12`);
    const shown = readStandingRecords(home)[0]?.shownAt;
    expect(shown).toBe(NOW.toISOString());
    outbox(home, deps(new Date("2026-12-01T13:00:00.000Z")));
    expect(readStandingRecords(home)[0]?.shownAt).toBe(shown);
  });

  it("should list a pipeline once when two legacy records share its pause", () => {
    put("alpha", "plan-pending-review", ENTERED, 12);
    for (const [i, ts] of [
      ["1", "2026-12-01T11:10:00.000Z"],
      ["2", "2026-12-01T11:20:00.000Z"],
    ] as const) {
      createDecision(home, {
        id: `dup-${i}`,
        repo: "flow",
        slug: "alpha",
        kind: "plan",
        pauseKey: "plan-approval",
        stamp: `plan-pending-review@${ENTERED}`,
        state: "finished",
        createdAt: ENTERED,
        taskPaths: [],
        evidenceKey: "",
      });
      fs.appendFileSync(
        path.join(home, "standing.jsonl"),
        `${JSON.stringify({
          id: `e-${i}`,
          kind: "escalation",
          label: "alpha",
          text: `# Needs you ${i}`,
          ownerPromptId: "",
          ts,
          slug: "alpha",
          decisionId: `dup-${i}`,
        })}\n`,
      );
    }
    const r = outbox(home, deps());
    expect(r.escalations.map((e) => e.id)).toEqual(["e-2"]);
    expect(r.dropped).toEqual([
      {
        decisionId: "dup-1",
        reason:
          "escalation e-1: an older copy of alpha's question, replaced by the newer one for the same pause",
      },
    ]);
  });

  it("should name an escalation whose pipeline left the pause as dropped", () => {
    put("alpha", "implementing", ENTERED, 12);
    const e = escalate("alpha", 12);
    const r = outbox(home, deps());
    expect(r.escalations).toEqual([]);
    expect(r.dropped[0]?.reason).toContain(e.id);
    expect(readStandingRecords(home)[0]?.shownAt).toBeUndefined();
  });
});

describe("outbox sent with no reply", () => {
  const sentAt = new Date(NOW.getTime() - (SENT_NO_REPLY_SEC + 100) * 1000);

  it("should list a message sent over 900 s ago with no pipeline reply", () => {
    put("alpha", "plan-pending-review");
    const id = prepare("alpha");
    send(id, "alpha", sentAt.toISOString());
    const r = outbox(home, deps());
    expect(r.messages).toEqual([]);
    expect(r.noReply).toEqual([
      { slug: "alpha", decisionId: id, sentAt: sentAt.toISOString() },
    ]);
  });

  it("should not list one with a later pipeline reply or a recent send", () => {
    put("alpha", "plan-pending-review");
    const id = prepare("alpha");
    send(id, "alpha", sentAt.toISOString());
    appendThread(home, "alpha", "plan-approval", {
      ts: new Date(sentAt.getTime() + 60_000).toISOString(),
      from: "pipeline",
      text: "applied",
    });
    expect(outbox(home, deps()).noReply).toEqual([]);

    put("beta", "plan-pending-review");
    const fresh = prepare("beta");
    send(fresh, "beta", new Date(NOW.getTime() - 60_000).toISOString());
    expect(outbox(home, deps()).noReply).toEqual([]);
  });
});
