import { describe, expect, it } from "vitest";
import { chatPickLine, renderPickLines } from "./interview-pick-lines";

describe("chatPickLine", () => {
  it.each([
    [
      "tags after the rationale",
      "Recommended: a — why [confidence: high] [anchor: read bin/x.ts:62]",
      "Recommended: a — why (high, read bin/x.ts:62)",
    ],
    [
      "tags before the rationale",
      "Recommended: a [confidence: high] [anchor: taste: short] — why",
      "Recommended: a — why (high, taste: short)",
    ],
    [
      "no rationale",
      "Recommended: a [confidence: low] [anchor: taste: short]",
      "Recommended: a (low, taste: short)",
    ],
    [
      "a missing level",
      "Recommended: a — why [anchor: trade-off: lower risk]",
      "Recommended: a — why (trade-off: lower risk)",
    ],
    [
      "a missing basis",
      "Recommended: a — why [confidence: low]",
      "Recommended: a — why (low)",
    ],
    ["no tags", "Recommended: a — why", "Recommended: a — why"],
    [
      "indentation, a list marker and a bold label",
      "  - **Recommended:** a — why [confidence: high]",
      "Recommended: a — why (high)",
    ],
    [
      "a bracketed route path",
      "Recommended: a [confidence: high] [anchor: read src/[slug]/[[lang]]/x.ts]",
      "Recommended: a (high, read src/[slug]/[[lang]]/x.ts)",
    ],
  ])("should move %s into the ending", (_name, saved, chat) => {
    expect(chatPickLine(saved)).toBe(chat);
  });

  it.each([
    "read bin/x.ts:62",
    'searched "a]b" in bin/lib: 0 hits',
    'you said "keep it short"',
    "similar case: bin/y.ts:10",
    "trade-off: lower risk",
    "taste: short names",
    "guess: firmer if the webhook retries",
  ])("should show the basis %s unchanged", (basis) => {
    expect(
      chatPickLine(`Recommended: a [confidence: medium] [anchor: ${basis}]`),
    ).toBe(`Recommended: a (medium, ${basis})`);
  });
});

describe("renderPickLines", () => {
  const question = (id: string, ...body: string[]) =>
    [`${id}. OWNER PICKS — which? still-open`, "  a) one", ...body].join("\n");

  it("should print an id and a joined pick line per open question only", () => {
    const digest = [
      question(
        "Q1",
        "  Recommended: a [confidence: high] [anchor: taste: short] — starts here",
        "    and wraps",
        "  Flips if: never.",
      ),
      "Q2. Old? — ANSWERED: 1a",
      "  Recommended: a — old [anchor: taste: old]",
    ].join("\n");
    expect(renderPickLines(digest)).toEqual({
      text: "Q1\nRecommended: a — starts here and wraps (high, taste: short)",
      notes: [],
    });
  });

  it.each([
    ["without a basis", "", ""],
    ["with a basis", " [anchor: guess: firmer if x]", " (guess: firmer if x)"],
  ])("should print a none pick %s", (_name, tag, ending) => {
    expect(
      renderPickLines(
        question("Q1", `  Recommended: none — genuinely open${tag}`),
      ),
    ).toEqual({
      text: `Q1\nRecommended: none — genuinely open${ending}`,
      notes: [],
    });
  });

  const noBasis =
    "pick-lines: Q3 has no basis on its Recommended: line; add one and save again";

  it.each([
    ["no basis", "  Recommended: a — x", noBasis],
    [
      "a none pick with an unfilled basis",
      "  Recommended: none — genuinely open [anchor: guess: firmer if <named evidence>]",
      noBasis,
    ],
    [
      "a pick that only begins with none",
      "  Recommended: none of these",
      noBasis,
    ],
    [
      "a basis wrapped onto a second line",
      "  Recommended: a — x\n    [anchor: taste: short]",
      noBasis,
    ],
    [
      "no pick line",
      "  Say more.",
      "pick-lines: Q3 has no Recommended: line; add one with its basis and save again",
    ],
  ])("should note and skip a question with %s", (_name, body, note) => {
    expect(renderPickLines(question("Q3", body))).toEqual({
      text: "",
      notes: [note],
    });
  });
});
