import { describe, expect, it } from "vitest";
import { findAnchor, stripAnchors } from "./pick-basis";

describe("findAnchor", () => {
  it.each([
    [
      "a stray quote before a later quoted span",
      '[anchor: 5" screen] uses "b" [confidence: high]',
      '5" screen',
    ],
    [
      "a bracketed route segment",
      "[anchor: src/routes/[slug]/x.ts] [confidence: high]",
      "src/routes/[slug]/x.ts",
    ],
    [
      "a doubly bracketed route segment",
      "[anchor: src/routes/[[lang]]/x.ts]",
      "src/routes/[[lang]]/x.ts",
    ],
    [
      "unbalanced brackets inside quotes",
      '[anchor: searched "a]b[" in bin: 0 hits] tail',
      'searched "a]b[" in bin: 0 hits',
    ],
    [
      "a quoted opener",
      '[anchor: searched "[anchor:" in bin]',
      'searched "[anchor:" in bin',
    ],
    [
      "a quoted complete tag",
      '[anchor: searched "[confidence: high]" in skills: 12 hits]',
      'searched "[confidence: high]" in skills: 12 hits',
    ],
    ["an unbalanced open bracket", "[anchor: a[b] c", "a[b"],
    ["an upper-case tag", "[Anchor:  taste: short ]", "taste: short"],
  ])("should read %s", (_name, line, text) => {
    expect(findAnchor(line)?.text).toBe(text);
  });

  it("should return null for a tag that never closes", () => {
    expect(
      findAnchor('Recommended: a [anchor: searched "x" in bin'),
    ).toBeNull();
  });

  it("should return promptly on an unclosed tag full of quoted pairs", () => {
    expect(findAnchor(`[anchor: ${'"a" '.repeat(2000)}`)).toBeNull();
  });
});

describe("stripAnchors", () => {
  it("should remove every anchor with its leading space and keep confidence", () => {
    expect(
      stripAnchors("pick [anchor: a/[x]] [confidence: low] end [anchor: b]"),
    ).toBe("pick [confidence: low] end");
  });
});
