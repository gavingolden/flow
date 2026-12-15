import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDecision,
  readDecisionMeta,
  readMessage,
  type DecisionMeta,
} from "./decision-store";
import { appendManagerLog, readManagerLog } from "./manager-log";
import { parseMessageHead } from "./manager-message";
import {
  ownerReply,
  prepareNoteFor,
  reverseDecision,
} from "./manager-owner-actions";
import type { ActionDeps } from "./manager-owner-prepare";
import { readStandingRecords } from "./manager-standing";
import { addRecord, markShown, openEscalation } from "./manager-standing-write";
import { writeState, type PipelineState } from "./state";

let dir: string;
let home: string;
let stateDir: string;
const NOW = new Date("2026-12-01T12:00:00.000Z");
const ENTERED = "2026-12-01T11:00:00.000Z";
const SHOWN = new Date("2026-12-01T11:30:00.000Z");
const TYPED = "2026-12-01T11:45:00.000Z";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mact-"));
  home = path.join(dir, "flow");
  stateDir = path.join(dir, "state");
  fs.mkdirSync(stateDir, { recursive: true });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const deps: () => ActionDeps = () => ({
  repo: "flow",
  now: NOW,
  stateDir,
  slugInScope: () => true,
});

const put = (slug: string, phase: string, pr: number) =>
  writeState(
    {
      slug,
      phase,
      repo: "/r/flow",
      updatedAt: ENTERED,
      phaseLog: [{ phase, at: ENTERED }],
      pr,
    } as PipelineState,
    stateDir,
  );

const typed = (id: string, text: string, ts = TYPED) => {
  fs.mkdirSync(home, { recursive: true });
  fs.appendFileSync(
    path.join(home, "owner-words.jsonl"),
    `${JSON.stringify({ id, ts, text })}\n`,
  );
};

function escalate(
  slug: string,
  pr: number,
  oneWay = false,
  phase = "plan-pending-review",
) {
  const id = `esc-${slug}`;
  const meta: DecisionMeta = {
    id,
    repo: "flow",
    slug,
    kind: "plan",
    pauseKey: "plan-approval",
    stamp: `${phase}@${ENTERED}`,
    state: "finished",
    createdAt: ENTERED,
    taskPaths: [],
    evidenceKey: "",
  };
  createDecision(home, meta);
  appendManagerLog(
    {
      ts: ENTERED,
      kind: "decision",
      repo: "flow",
      slug,
      decision: {
        decisionId: id,
        kind: "plan",
        pauseKey: "plan-approval",
        stamp: meta.stamp,
        action: "escalate",
        reason: "r",
        verdictReturned: true,
        debateReply: false,
        conditions: 0,
        errorTypes: [],
        oneWay: oneWay
          ? {
              words: [{ pattern: "drop table", line: "x", where: "command" }],
              paths: ["db/migrations/001.sql"],
            }
          : { words: [], paths: [] },
        overlap: { siblings: 0, files: 0, dirs: 0 },
        newestOwnerPromptId: null,
      },
    },
    { home },
  );
  const e = openEscalation(
    home,
    { decisionId: id, slug, pr, text: "# Needs you" },
    new Date(ENTERED),
  );
  markShown(home, e.id, SHOWN);
  return e;
}

const log = () => readManagerLog({}, home);

describe("ownerReply", () => {
  it("should refuse a line naming two pipelines and name both", () => {
    put("alpha", "plan-pending-review", 12);
    put("beta", "plan-pending-review", 13);
    escalate("alpha", 12);
    escalate("beta", 13);
    typed("w1", "alpha and beta are fine");
    const r = ownerReply(home, { kind: "approve" }, deps());
    expect(r).toMatchObject({ ok: false, reason: "names-several" });
    if (!r.ok) {
      expect(r.say).toContain("(alpha, beta)");
      expect(r.say).not.toContain("<slugs>");
    }
  });

  it("should carry the owner's line byte for byte, log by owner and one disposition per one-way hit", () => {
    put("alpha", "plan-pending-review", 12);
    const e = escalate("alpha", 12, true);
    const line = "  yes —  go ahead\twith it ";
    typed("w1", line);
    const r = ownerReply(home, { kind: "approve" }, deps());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = readMessage(home, r.decisionId) ?? "";
    expect(text).toContain(`<<<\n${line}\n>>>`);
    expect(parseMessageHead(text)).toMatchObject({
      kind: "approve",
      by: "owner",
      stamp: `plan-pending-review@${ENTERED}`,
    });
    expect(readDecisionMeta(home, r.decisionId)?.state).toBe("finished");
    expect(readDecisionMeta(home, r.decisionId)?.origin).toBe("owner-reply");
    const decided = log().find((x) => x.decision?.decisionId === r.decisionId);
    expect(decided?.decision).toMatchObject({
      origin: "owner-reply",
      by: "owner",
      ownerPromptId: "w1",
      action: "approve",
    });
    const dispositions = log().filter((x) => x.kind === "one-way-disposition");
    expect(dispositions).toHaveLength(2);
    expect(dispositions.map((d) => d.reason).join("\n")).toContain(
      'word "drop table" (command): the owner chose approve',
    );
    expect(dispositions[0]?.decisionId).toBe(`esc-alpha`);
    expect(readStandingRecords(home)[0]?.closedAt).toBeUndefined();
    expect(e.id).toBeTruthy();
  });

  it("should prepare once for one line", () => {
    put("alpha", "plan-pending-review", 12);
    escalate("alpha", 12);
    typed("w1", "ok");
    const a = ownerReply(home, { kind: "approve" }, deps());
    const b = ownerReply(home, { kind: "approve" }, deps());
    expect(a.ok && b.ok && a.decisionId === b.decisionId).toBe(true);
  });

  it("should refuse and list both PR numbers when two are open and the line names none", () => {
    put("alpha", "plan-pending-review", 12);
    put("beta", "plan-pending-review", 13);
    escalate("alpha", 12);
    escalate("beta", 13);
    typed("w1", "ok");
    const r = ownerReply(home, { kind: "approve" }, deps());
    expect(r).toMatchObject({ ok: false, reason: "names-none-of-several" });
    if (r.ok) return;
    expect(r.say).toContain("#12");
    expect(r.say).toContain("#13");
    expect(log().filter((x) => x.kind === "decision")).toHaveLength(2);
  });

  it("should answer a line naming a pipeline escalated twice at one pause", () => {
    put("alpha", "plan-pending-review", 12);
    put("beta", "plan-pending-review", 13);
    escalate("alpha", 12);
    escalate("beta", 13);
    createDecision(home, {
      id: "esc-alpha-2",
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
        id: "e-alpha-2",
        kind: "escalation",
        label: "alpha",
        text: "# Needs you again",
        ownerPromptId: "",
        ts: "2026-12-01T11:10:00.000Z",
        slug: "alpha",
        decisionId: "esc-alpha-2",
        pr: 12,
        shownAt: "2026-12-01T11:31:00.000Z",
      })}\n`,
    );
    typed("w1", "alpha is fine, go");
    const r = ownerReply(home, { kind: "approve" }, deps());
    expect(r).toMatchObject({ ok: true, slug: "alpha" });
  });

  it("should name the one a PR number picks out of two", () => {
    put("alpha", "plan-pending-review", 12);
    put("beta", "plan-pending-review", 13);
    escalate("alpha", 12);
    escalate("beta", 13);
    typed("w1", "ok #13");
    const r = ownerReply(home, { kind: "approve" }, deps());
    expect(r).toMatchObject({ ok: true, slug: "beta" });
  });

  it("should prepare nothing for a question, and say why", () => {
    put("alpha", "plan-pending-review", 12);
    escalate("alpha", 12);
    typed("w1", "is alpha safe?");
    const r = ownerReply(home, { kind: "approve" }, deps());
    expect(r).toMatchObject({ ok: false, reason: "question" });
    if (!r.ok) expect(r.say).toContain("was a question");
  });

  it("should refuse a kind that is not legal at the pipeline's phase", () => {
    put("alpha", "approval-pending-clarification", 12);
    escalate("alpha", 12, false, "approval-pending-clarification");
    typed("w1", "ok");
    const r = ownerReply(home, { kind: "approve" }, deps());
    expect(r).toMatchObject({ ok: false, reason: "kind-not-legal" });
  });
});

describe("prepareNoteFor", () => {
  it("should copy a standing record's text word for word", () => {
    put("alpha", "implementing", 12);
    typed("w1", "  always use\tbun é\n");
    const rec = addRecord(home, { kind: "standing", label: "runtime" }, NOW);
    const id = (rec as { id: string }).id;
    const r = prepareNoteFor(home, { slug: "alpha", standingId: id }, deps());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = readMessage(home, r.decisionId) ?? "";
    expect(text.endsWith("\n\n  always use\tbun é\n")).toBe(true);
    expect(parseMessageHead(text)).toMatchObject({
      kind: "note",
      by: "manager",
    });
    expect(readDecisionMeta(home, r.decisionId)?.pauseKey).toBeUndefined();
    expect(readDecisionMeta(home, r.decisionId)?.origin).toBe("note");
    expect(
      log().find((x) => x.decision?.decisionId === r.decisionId)?.decision
        ?.origin,
    ).toBe("note");
  });

  it("should copy an owner prompt's text", () => {
    put("alpha", "implementing", 12);
    typed("w7", "mind the cache");
    const r = prepareNoteFor(home, { slug: "alpha", promptId: "w7" }, deps());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(parseMessageHead(readMessage(home, r.decisionId) ?? "")?.by).toBe(
      "owner",
    );
  });

  it("should refuse with neither id, both ids, or an unknown id", () => {
    put("alpha", "implementing", 12);
    typed("w1", "x");
    expect(prepareNoteFor(home, { slug: "alpha" }, deps())).toMatchObject({
      ok: false,
      reason: "one-id",
    });
    expect(
      prepareNoteFor(
        home,
        { slug: "alpha", standingId: "s", promptId: "w1" },
        deps(),
      ),
    ).toMatchObject({ ok: false, reason: "one-id" });
    expect(
      prepareNoteFor(home, { slug: "alpha", promptId: "nope" }, deps()),
    ).toMatchObject({ ok: false, reason: "no-prompt" });
  });
});

describe("reverseDecision", () => {
  function approved() {
    put("alpha", "plan-pending-review", 12);
    const meta: DecisionMeta = {
      id: "d-approve",
      repo: "flow",
      slug: "alpha",
      kind: "plan",
      pauseKey: "plan-approval",
      stamp: `plan-pending-review@${ENTERED}`,
      state: "finished",
      createdAt: ENTERED,
      taskPaths: [],
      evidenceKey: "",
    };
    createDecision(home, meta);
    appendManagerLog(
      {
        ts: ENTERED,
        kind: "manager-send",
        repo: "flow",
        slug: "alpha",
        decisionId: "d-approve",
        messageKind: "approve",
        by: "manager",
        pauseKey: "plan-approval",
      },
      { home },
    );
  }

  it("should refuse without an owner line naming the pipeline", () => {
    approved();
    typed("w1", "change of plan");
    const r = reverseDecision(
      home,
      { decisionId: "d-approve", kind: "redirect" },
      deps(),
    );
    expect(r).toMatchObject({ ok: false, reason: "owner-line-missing" });
    expect(log().some((x) => x.kind === "decision-reversed")).toBe(false);
  });

  it("should append a reversal mark and prepare a message for the current stamp", () => {
    approved();
    typed("w1", "redirect alpha: use the small plan");
    const r = reverseDecision(
      home,
      { decisionId: "d-approve", kind: "redirect" },
      deps(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const mark = log().find((x) => x.kind === "decision-reversed");
    expect(mark).toMatchObject({ slug: "alpha", decisionId: "d-approve" });
    const text = readMessage(home, r.decisionId) ?? "";
    expect(parseMessageHead(text)).toMatchObject({
      kind: "redirect",
      by: "owner",
      stamp: `plan-pending-review@${ENTERED}`,
    });
    expect(text).toContain("redirect alpha: use the small plan");
    expect(readDecisionMeta(home, r.decisionId)?.origin).toBe("reverse");
    expect(
      log().find((x) => x.decision?.decisionId === r.decisionId)?.decision
        ?.origin,
    ).toBe("reverse");
  });

  it("should log one reversal and return the same message when the same line reverses again", () => {
    approved();
    typed("w1", "redirect alpha: use the small plan");
    const args = { decisionId: "d-approve", kind: "redirect" as const };
    const first = reverseDecision(home, args, deps());
    const second = reverseDecision(home, args, deps());
    expect(first).toEqual(second);
    expect(log().filter((x) => x.kind === "decision-reversed")).toHaveLength(1);
  });

  it("should refuse a decision the manager never sent", () => {
    approved();
    fs.writeFileSync(path.join(home, "log.jsonl"), "");
    typed("w1", "redirect alpha: use the small plan");
    expect(
      reverseDecision(
        home,
        { decisionId: "d-approve", kind: "redirect" },
        deps(),
      ),
    ).toMatchObject({ ok: false, reason: "decision-not-sent" });
    expect(log().some((x) => x.kind === "decision-reversed")).toBe(false);
  });

  it("should refuse an unknown decision", () => {
    expect(
      reverseDecision(home, { decisionId: "nope", kind: "cancel" }, deps()),
    ).toMatchObject({ ok: false, reason: "unknown-decision" });
  });
});
