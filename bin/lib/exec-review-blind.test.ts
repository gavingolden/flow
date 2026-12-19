import { describe, expect, it } from "vitest";
import { blindRound, roundFingerprint, roundShape } from "./exec-review-blind";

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
    expect(roundShape(ROUND)).toEqual({ ok: true });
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
