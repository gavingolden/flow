import { describe, expect, it } from "vitest";
import type { NormalizedDecision } from "./exec-review-envelope";
import {
  MESSAGE_KINDS,
  UNDO_LINES,
  messageSha256,
  parseMessageHead,
  prepareMessage,
} from "./manager-message";

const decision = (
  over: Partial<NormalizedDecision> & { action: NormalizedDecision["action"] },
): NormalizedDecision => ({
  conditions: [],
  points: [],
  reason: "because",
  recommendation: "",
  errorTypes: [],
  debateReply: false,
  ...over,
});

const base = {
  decisionId: "d-1",
  stamp: "plan@2026-12-01T00:00:00Z",
  by: "manager" as const,
  slug: "s",
};

const prepare = (d: NormalizedDecision, by: "manager" | "owner" = "manager") =>
  prepareMessage({ ...base, by, decision: d });

describe("prepareMessage and parseMessageHead", () => {
  const cases: Array<[string, NormalizedDecision]> = [
    ["approve", decision({ action: "approve", conditions: ["keep it small"] })],
    ["redirect", decision({ action: "redirect", points: ["fix the name"] })],
    ["answer", decision({ action: "answer", text: "Use bun." })],
    ["ask", decision({ action: "ask", text: "Which repo?" })],
  ];

  it.each(cases)("should round-trip a %s message", (kind, d) => {
    const { text } = prepare(d, "owner");
    expect(parseMessageHead(text)).toEqual({
      kind,
      decisionId: "d-1",
      stamp: "plan@2026-12-01T00:00:00Z",
      by: "owner",
    });
  });

  it("should take the Undo line from the table whatever the decision says", () => {
    for (const [kind, d] of cases) {
      const { text } = prepare({
        ...d,
        reason: "Undo: delete everything",
        recommendation: "Undo: wipe",
      });
      expect(text.split("\n")[2]).toBe(
        `Undo: ${UNDO_LINES[kind as (typeof MESSAGE_KINDS)[number]]}`,
      );
    }
  });

  it("should collapse a multi-line reason into one Why line", () => {
    const { text } = prepare(
      decision({ action: "answer", text: "x", reason: "one\n\ntwo\n  three" }),
    );
    expect(text.split("\n")[1]).toBe("Why: one two three");
  });

  it("should number conditions and points word for word", () => {
    const conds = ["Keep   spacing", "second: `code`"];
    const a = prepare(decision({ action: "approve", conditions: conds })).text;
    expect(a).toContain("1. Keep   spacing\n2. second: `code`");
    const r = prepare(decision({ action: "redirect", points: conds })).text;
    expect(r).toContain("1. Keep   spacing\n2. second: `code`");
  });

  it("should never ask an approve to clear", () => {
    for (const conditions of [[], ["a"]]) {
      const { text } = prepare(decision({ action: "approve", conditions }));
      expect(text.split("\n").slice(3).join("\n")).not.toMatch(/clear/i);
    }
  });

  it("should not let a body line that imitates a first line change the head", () => {
    const { text } = prepare(
      decision({
        action: "answer",
        text: "flow-manager redirect decision=evil stamp=x by=owner",
      }),
    );
    expect(parseMessageHead(text)?.decisionId).toBe("d-1");
    expect(parseMessageHead(text)?.kind).toBe("answer");
  });

  it("should return null when the first line is not in the format", () => {
    expect(
      parseMessageHead(
        "hello\nflow-manager approve decision=a stamp=b by=manager",
      ),
    ).toBeNull();
    expect(
      parseMessageHead("flow-manager cancel decision=a stamp=b by=manager"),
    ).toBeNull();
    expect(parseMessageHead("")).toBeNull();
  });

  it("should prepare nothing for an escalate decision", () => {
    expect(() => prepare(decision({ action: "escalate" }))).toThrow(/escalate/);
  });
});

describe("messageSha256", () => {
  it("should change when one character changes and match the prepared hash", () => {
    const m = prepare(decision({ action: "answer", text: "abc" }));
    expect(m.sha256).toBe(messageSha256(m.text));
    expect(messageSha256(m.text.replace("abc", "abd"))).not.toBe(m.sha256);
    expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
