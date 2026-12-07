import { describe, expect, it } from "vitest";
import type { NormalizedDecision } from "./exec-review-envelope";
import {
  MESSAGE_KINDS,
  REVIEW_REQUEST_POINT,
  UNDO_LINES,
  canonicalMessage,
  messageSha256,
  parseMessageHead,
  prepareMessage,
  prepareNote,
  prepareOwnerMessage,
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
      parseMessageHead("flow-manager merge decision=a stamp=b by=manager"),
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

describe("canonical hash", () => {
  it("should ignore trailing spaces on a line and trailing blank lines", () => {
    const a = "head\nbody line\n";
    const b = "head   \r\nbody line\t \n\n\n";
    expect(canonicalMessage(b)).toBe("head\nbody line");
    expect(messageSha256(a)).toBe(messageSha256(b));
  });

  it("should change when a word changes", () => {
    expect(messageSha256("go ahead")).not.toBe(messageSha256("go ahed"));
  });

  it("should keep leading and inner whitespace significant", () => {
    expect(messageSha256("a  b")).not.toBe(messageSha256("a b"));
    expect(messageSha256(" a")).not.toBe(messageSha256("a"));
  });
});

describe("prepareOwnerMessage", () => {
  const ownerLine = "  yes —  ship it,\tplease  é ";
  it.each(["approve", "redirect", "answer", "cancel"] as const)(
    "should quote the owner's line byte for byte in a %s message",
    (kind) => {
      const m = prepareOwnerMessage({
        kind,
        decisionId: "d-2",
        stamp: "plan@t",
        ownerLine,
        why: "the owner said so",
      });
      expect(m.kind).toBe(kind);
      expect(m.text).toContain(`<<<\n${ownerLine}\n>>>`);
      expect(parseMessageHead(m.text)).toMatchObject({ kind, by: "owner" });
      expect(m.sha256).toBe(messageSha256(m.text));
    },
  );
});

describe("prepareNote", () => {
  it("should produce a note head with the text copied after the blank line", () => {
    const m = prepareNote({
      decisionId: "d-3",
      stamp: "impl@t",
      by: "manager",
      text: "Always use bun.\n",
    });
    expect(parseMessageHead(m.text)).toEqual({
      kind: "note",
      decisionId: "d-3",
      stamp: "impl@t",
      by: "manager",
    });
    expect(m.text.endsWith("\n\nAlways use bun.\n")).toBe(true);
  });
});

describe("every kind", () => {
  it("should have a non-empty Undo line from the table and parse back", () => {
    expect(MESSAGE_KINDS).toHaveLength(6);
    for (const kind of MESSAGE_KINDS) {
      expect(UNDO_LINES[kind].length).toBeGreaterThan(0);
    }
    const note = prepareNote({
      decisionId: "d",
      stamp: "s",
      by: "owner",
      text: "t",
    });
    expect(note.text.split("\n")[2]).toBe(`Undo: ${UNDO_LINES.note}`);
    const cancel = prepareOwnerMessage({
      kind: "cancel",
      decisionId: "d",
      stamp: "s",
      ownerLine: "stop",
      why: "w",
    });
    expect(cancel.text.split("\n")[2]).toBe(`Undo: ${UNDO_LINES.cancel}`);
  });

  it("should carry one fixed review-request sentence", () => {
    expect(REVIEW_REQUEST_POINT).toMatch(/plan review/);
    expect(REVIEW_REQUEST_POINT).not.toContain("\n");
  });
});
