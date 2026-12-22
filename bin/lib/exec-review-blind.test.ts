import { describe, expect, it } from "vitest";
import {
  blindRound,
  openPickLines,
  roundFingerprint,
  roundShape,
} from "./exec-review-blind";

const ROUND = [
  "Round 1 (answered):",
  "Q1. Which store? — ANSWERED: 1b",
  "  a) sqlite",
  "  b) json files",
  "  Recommended: a — fewer files [confidence: high] [anchor: inference — none]",
  "",
  "Round 2:",
  "Q2. Where does the check live? still-open",
  "  a) in the helper (recommended)",
  "  b) in the skill",
  "  Recommended: a — the helper already owns it [confidence: medium]",
  "  Flips if: the skill is the only reader.",
  "Q3. Name the setting? still-open",
  "  a) planApproval",
  "  b) plans",
  "  Recommended: b — shorter, and the rationale wraps",
  "    onto a second line that must not reach the brief",
  "  Flips if: you prefer drive vocabulary.",
  "",
  "Resolved without asking (no system/user stakes):",
  "- Q9. naming — adopted recommendation",
].join("\n");

describe("blindRound", () => {
  it("should keep each open question's pick and strip pick-bearing lines", () => {
    const r = blindRound(ROUND);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.questions.map((q) => [q.id, q.pick])).toEqual([
      ["Q2", "a"],
      ["Q3", "b"],
    ]);
    for (const q of r.questions) {
      expect(q.text).not.toMatch(
        /Recommended:|Flips if:|Goal as I read it:|\[confidence|\(recommended\)/i,
      );
    }
    expect(r.text).not.toContain("the helper already owns it");
    expect(r.text).not.toContain("must not reach the brief");
    expect(r.questions[0].options.map((o) => o.letter)).toEqual(["a", "b"]);
  });

  it("should keep answered earlier rounds verbatim", () => {
    const r = blindRound(ROUND);
    if (!r.ok) throw new Error("expected ok");
    expect(r.text).toContain(
      "Recommended: a — fewer files [confidence: high] [anchor: inference — none]",
    );
  });

  it("should not swallow a trailing Resolved-without-asking list into the last block", () => {
    const r = blindRound(ROUND);
    if (!r.ok) throw new Error("expected ok");
    expect(r.text).toContain("Q9. naming — adopted recommendation");
    expect(r.questions[1].text).not.toContain("Q9");
  });

  it("should refuse a title-only open question", () => {
    const r = blindRound(
      "Q1. What now? still-open\n  Recommended: a — because",
    );
    expect(r).toMatchObject({ ok: false, reason: "questions-unreadable" });
    expect(r.ok ? "" : r.detail).toContain("Q1");
  });

  it("should refuse an open question with options but no Recommended line", () => {
    const r = blindRound("Q1. What now? still-open\n  a) one\n  b) two");
    expect(r).toMatchObject({ ok: false, reason: "questions-unreadable" });
  });

  it("should refuse a digest with no open question", () => {
    expect(blindRound("Q1. Done — ANSWERED: 1a\n  a) x")).toMatchObject({
      ok: false,
      reason: "questions-unreadable",
    });
  });

  it("should refuse a surviving (recommended) marker", () => {
    const r = blindRound(
      "Q1. What now? still-open\n  a) one ( recommended )\n  b) two\n  Recommended: a — x",
    );
    expect(r).toMatchObject({ ok: false, reason: "brief-not-blind" });
  });

  it("should not refuse a question whose body says recommendation engine", () => {
    const r = blindRound(
      "Q1. Should the recommendation engine be reused? still-open\n  a) yes\n  b) no\n  Recommended: a — it exists",
    );
    expect(r.ok).toBe(true);
  });

  it("should read a freeform Recommended as a freeform pick, not a letter", () => {
    const r = blindRound(
      "Q1. How? still-open\n  Say it in prose.\n  Recommended: use the existing pattern [confidence: low]",
    );
    if (!r.ok) throw new Error("expected ok");
    expect(r.questions[0]).toMatchObject({
      pick: null,
      freeformPick: "use the existing pattern",
    });
  });
});

describe("accepts every shape the interview rules allow", () => {
  it("should accept a prose-only question with a freeform recommendation", () => {
    const r = blindRound(
      "Q1. What should the export be called? still-open\n  A short name.\n  Recommended: export-run",
    );
    expect(r.ok).toBe(true);
  });

  it("should accept Recommended: none with no Flips if line", () => {
    const r = blindRound(
      "Q1. Anything else? still-open\n  Tell me.\n  Recommended: none — genuinely open [confidence: low] [anchor: inference — none]",
    );
    if (!r.ok) throw new Error("expected ok");
    expect(r.questions[0]).toMatchObject({ pick: null, freeformPick: null });
  });

  it("should accept the goal question asked alone", () => {
    const r = blindRound(
      [
        "Q1. OWNER PICKS — which goal? still-open",
        "  a) reading one",
        "  b) reading two",
        "  c) reading three",
        "  Recommended: b — closest [confidence: medium]",
      ].join("\n"),
    );
    if (!r.ok) throw new Error("expected ok");
    expect(r.questions[0].options).toHaveLength(3);
  });

  it("should accept the one-pause solutions menu and strip its goal line", () => {
    const r = blindRound(
      [
        "Goal as I read it: ship the thing — reply with a correction if that is wrong",
        "Q1. OWNER PICKS — which solution? still-open",
        "  a) small — adds: 1 flag; removes: nothing; build: small",
        "  b) bigger — adds: b's parts plus a; removes: x; build: large",
        "  Recommended: a — least to build [confidence: high]",
      ].join("\n"),
    );
    if (!r.ok) throw new Error("expected ok");
    expect(r.text).not.toContain("Goal as I read it:");
    expect(r.text).toContain("b's parts plus a");
  });
});

describe("roundShape and roundFingerprint", () => {
  it("should report the shape without stripping", () => {
    const based = [
      "Q1. Where does the check live? still-open",
      "  a) in the helper",
      "  b) in the skill",
      "  Recommended: a — it owns it [confidence: high] [anchor: read bin/x.ts:62]",
    ].join("\n");
    expect(roundShape(based)).toEqual({ ok: true });
    expect(roundShape("Q1. Title only still-open")).toMatchObject({
      ok: false,
    });
  });

  it("should ignore whitespace-only re-saves", () => {
    const a = blindRound(ROUND);
    const b = blindRound(ROUND.replace(/ {2}a\)/g, "    a)  "));
    if (!a.ok || !b.ok) throw new Error("expected ok");
    expect(roundFingerprint(b.questions)).toBe(roundFingerprint(a.questions));
  });

  it("should change when an option's wording changes", () => {
    const a = blindRound(ROUND);
    const b = blindRound(ROUND.replace("in the skill", "in the docs"));
    if (!a.ok || !b.ok) throw new Error("expected ok");
    expect(roundFingerprint(b.questions)).not.toBe(
      roundFingerprint(a.questions),
    );
  });
});

describe("freeform pick rationale separator", () => {
  const round = (rec: string) =>
    blindRound(
      ["Q1. Name? still-open", "  A name.", `  Recommended: ${rec}`].join("\n"),
    );

  it("should strip a dash rationale but keep a hyphenated pick", () => {
    const a = round("use my - own helper — it exists");
    const b = round("pick a-b - style");
    if (!a.ok || !b.ok) throw new Error("round unreadable");
    expect(a.questions[0].freeformPick).toBe("use my - own helper");
    expect(b.questions[0].freeformPick).toBe("pick a-b - style");
  });
});

const asked = (...rec: string[]) =>
  ["Q1. Name? still-open", "  a) one", "  b) two", ...rec].join("\n");
const pick = (anchor: string) => `  Recommended: a — x [anchor: ${anchor}]`;

describe("roundShape pick basis", () => {
  it.each([
    ["a missing anchor", "  Recommended: a — x [confidence: high]"],
    ["an empty anchor", pick("")],
    ["a <ref> placeholder", pick("<ref>")],
    [
      "a half-filled search template",
      pick('searched "<pattern>" in bin: 0 hits'),
    ],
    ["none", pick("none")],
    ["n/a", pick("N/A")],
    ["an unfilled slot", pick("<why this lean>")],
    [
      "an unclosed anchor",
      "  Recommended: a — x [anchor: read bin/x.ts [confidence: high]",
    ],
    [
      "an anchor wrapped onto a second line",
      "  Recommended: a — x\n    [anchor: read bin/x.ts:62]",
    ],
    ["a pick that only begins with none", "  Recommended: none of these — x"],
  ])("should refuse %s", (_name, rec) => {
    const r = roundShape(asked(rec));
    expect(r.ok ? "" : r.reason).toContain(
      "Q1's Recommended: line names no basis",
    );
  });

  it.each([
    "src/<slug>/x.ts",
    "src/[slug]/x.ts",
    "src/[[lang]]/x.ts",
    "read bin/x.ts:62",
    'searched "retry" in bin/lib: 0 hits',
    'you said "keep it short"',
    "similar case: bin/y.ts:10",
    "trade-off: lower risk",
    "taste: short names",
    "guess: firmer if the webhook retries",
    'searched "[confidence: high]" in skills: 12 hits',
    'searched "Map<string, number>" in bin: 0 hits',
  ])("should accept the basis %s", (basis) => {
    expect(roundShape(asked(pick(basis)))).toEqual({ ok: true });
  });

  it("should refuse a later question with no basis when the first has one", () => {
    const second =
      "Q2. Where? still-open\n  a) one\n  b) two\n  Recommended: b — x";
    const r = roundShape(`${asked(pick("taste: short names"))}\n${second}`);
    expect(r.ok ? "" : r.reason).toContain(
      "Q2's Recommended: line names no basis",
    );
  });

  it("should not ask an answered question for a basis", () => {
    const answered = "Q9. Old? — ANSWERED: 1a\n  Recommended: a — x";
    expect(
      roundShape(`${answered}\n${asked(pick("taste: short names"))}`),
    ).toEqual({ ok: true });
  });

  it("should accept a none pick without a basis", () => {
    expect(roundShape(asked("  Recommended: none — genuinely open"))).toEqual({
      ok: true,
    });
  });
});

describe("blindRound and the basis", () => {
  it("should leave no part of a bracketed search basis behind", () => {
    const basis = 'searched "a]b[c" in bin: 0 hits';
    const r = blindRound(
      [
        "Q1. How? still-open",
        `  Reuse it [anchor: ${basis}]`,
        `  Recommended: use the helper [anchor: ${basis}]`,
      ].join("\n"),
    );
    if (!r.ok) throw new Error("expected ok");
    expect(r.questions[0].freeformPick).toBe("use the helper");
    expect(r.text).not.toMatch(/searched|b\[c|0 hits/);
  });

  it("should still read a round with no basis", () => {
    expect(blindRound(asked("  Recommended: a — x")).ok).toBe(true);
  });
});

describe("blindRound and an unclosed anchor", () => {
  it("should stay readable and drop the basis text", () => {
    const r = blindRound(
      asked("  Recommended: a — x").replace(
        /^( +a\).*)$/m,
        "$1 [anchor: read bin/secret.ts:62",
      ),
    );
    if (!r.ok) throw new Error("expected ok");
    expect(r.text).not.toContain("secret");
  });
});

describe("openPickLines", () => {
  const digest = asked(
    "  Recommended: a — first part",
    "    second part [anchor: taste: short names]",
    "    Flips if: never.",
  );

  it("should join a wrapped pick and stop before Flips if", () => {
    expect(openPickLines(digest)).toEqual([
      {
        id: "Q1",
        saved:
          "Recommended: a — first part second part [anchor: taste: short names]",
        first: "  Recommended: a — first part",
        none: false,
      },
    ]);
  });

  it("should return only text the blind reader drops", () => {
    const r = blindRound(digest);
    if (!r.ok) throw new Error("expected ok");
    expect(r.text).not.toContain("first part");
    expect(r.text).not.toContain("second part");
  });
});
