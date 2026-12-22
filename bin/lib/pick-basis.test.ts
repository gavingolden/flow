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
    [
      "a complete tag quoted mid-search",
      '[anchor: searched "see [confidence: high]" in skills: 2 hits]',
      'searched "see [confidence: high]" in skills: 2 hits',
    ],
    [
      "a stray quote before a quoted span past the confidence tag",
      '[anchor: 5" screen] [confidence: high] said "b"',
      '5" screen',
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
  it("should drop an anchor that never closes through the line end", () => {
    expect(stripAnchors("  a) one [anchor: read bin/x.ts:62")).toBe("  a) one");
  });

  it("should remove every anchor with its leading space and keep confidence", () => {
    expect(
      stripAnchors("pick [anchor: a/[x]] [confidence: low] end [anchor: b]"),
    ).toBe("pick [confidence: low] end");
  });
});
