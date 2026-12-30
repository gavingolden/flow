import { describe, expect, it } from "vitest";
import {
  countCoverage,
  coverageText,
  diffFilePaths,
  EMBED_MAX_BYTES,
  fitDiffToBytes,
  PART_MAX_BYTES,
  PART_MAX_LINES,
  splitDiffParts,
  type DiffFiles,
} from "./diff-parts";

function block(file: string, lines: number, width = 20): string {
  return [
    `diff --git a/${file} b/${file}`,
    "index abc..def 100644",
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${lines} +1,${lines} @@`,
    ...Array.from({ length: lines }, () => `+${"x".repeat(width)}`),
  ].join("\n");
}

function manyFiles(count: number, lines: number, width = 20): string {
  const blocks = Array.from({ length: count }, (_, i) =>
    block(`src/f${i}.ts`, lines, width),
  );
  return blocks.join("\n") + "\n";
}

const names = (count: number) =>
  Array.from({ length: count }, (_, i) => `src/f${i}.ts`);

describe("splitDiffParts", () => {
  it("covers every line exactly once with no file in two parts", () => {
    const diff = manyFiles(60, 120, 60);
    const total = diff.split("\n").length - 1;

    const parts = splitDiffParts(diff);

    let next = 1;
    for (const part of parts) {
      expect(part.start_line).toBe(next);
      expect(part.end_line - part.start_line + 1).toBeLessThanOrEqual(
        PART_MAX_LINES,
      );
      next = part.end_line + 1;
    }
    expect(next - 1).toBe(total);
    expect(parts.flatMap((p) => p.files)).toEqual(names(60));
    expect(parts.length).toBeGreaterThan(1);
  });

  it("keeps each part under the byte limit", () => {
    const diff = manyFiles(10, 100, 200);
    const lines = diff.split("\n");

    for (const part of splitDiffParts(diff)) {
      const text = lines.slice(part.start_line - 1, part.end_line).join("\n");
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(PART_MAX_BYTES);
    }
  });

  it("gives an oversized file a part of its own", () => {
    const diff = `${block("a.ts", 5)}\n${block("big.ts", 3000)}\n${block("z.ts", 5)}\n`;
    expect(splitDiffParts(diff).map((p) => p.files)).toEqual([
      ["a.ts"],
      ["big.ts"],
      ["z.ts"],
    ]);
  });

  it("returns no parts for an empty diff", () => {
    expect(splitDiffParts("")).toEqual([]);
  });
});

describe("diffFilePaths", () => {
  it("names renames, deletions, mode-only, binary, quoted and spaced paths", () => {
    const diff = [
      "diff --git a/old.ts b/new.ts",
      "similarity index 100%",
      "rename from old.ts",
      "rename to new.ts",
      "diff --git a/gone.ts b/gone.ts",
      "deleted file mode 100644",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-bye",
      "diff --git a/run.sh b/run.sh",
      "old mode 100644",
      "new mode 100755",
      "diff --git a/my logo.png b/my logo.png",
      "Binary files a/my logo.png and b/my logo.png differ",
      'diff --git "a/caf\\303\\251.txt" "b/caf\\303\\251.txt"',
      "new file mode 100644",
      "--- /dev/null",
      '+++ "b/caf\\303\\251.txt"',
      "@@ -0,0 +1 @@",
      "+++ b/not-a-header",
      "",
    ].join("\n");

    expect(diffFilePaths(diff)).toEqual([
      "new.ts",
      "gone.ts",
      "run.sh",
      "my logo.png",
      "café.txt",
    ]);
    const coverage = countCoverage({
      diff,
      expectedFiles: ["café.txt", "new.ts", "old.ts"],
      shortened: 0,
      source: "github",
    });
    expect(coverage.missing).toEqual([]);
  });
});

describe("countCoverage", () => {
  it("compares names, so one extra file does not hide one missing file", () => {
    const coverage = countCoverage({
      diff: `${block("a.ts", 1)}\n${block("extra.ts", 1)}\n`,
      expectedFiles: ["a.ts", "b.ts"],
      shortened: 0,
      source: "local",
    });

    expect(coverage).toEqual({
      expected: 2,
      delivered: 1,
      shortened: 0,
      missing: ["b.ts"],
      source: "local",
    });
  });
});

describe("fitDiffToBytes", () => {
  it("returns a diff that fits unchanged", () => {
    const diff = manyFiles(2, 5);
    expect(fitDiffToBytes(diff, EMBED_MAX_BYTES)).toBe(diff);
  });

  it.each([
    [192, 300, 30],
    [2000, 20, 30],
  ])("fits %i files under the limit with every file", (count, lines, width) => {
    const diff = manyFiles(count, lines, width);
    expect(Buffer.byteLength(diff)).toBeGreaterThan(1_000_000);

    const fitted = fitDiffToBytes(diff, EMBED_MAX_BYTES);

    expect(Buffer.byteLength(fitted)).toBeLessThanOrEqual(EMBED_MAX_BYTES);
    expect(diffFilePaths(fitted)).toEqual(names(count));
  });

  it("falls back to one stat line per file when no line limit is enough", () => {
    const fitted = fitDiffToBytes(manyFiles(3, 50), 200);
    expect(fitted).toContain("[+50/-0 lines]");
    expect(diffFilePaths(fitted)).toEqual(names(3));
  });
});

describe("coverageText", () => {
  const files: DiffFiles = {
    expected: 158,
    delivered: 158,
    shortened: 0,
    missing: [],
    source: "github",
  };

  it("counts files in the diff before any read count", () => {
    expect(coverageText(files)).toBe("158 of 158 changed files in the diff");
  });

  it("counts files read, the shortened ones and shorter copies", () => {
    expect(
      coverageText({
        ...files,
        read: 158,
        shortened: 3,
        shorter_copy: ["gemini"],
      }),
    ).toBe(
      "158 of 158 changed files read by at least one reviewer (3 shortened); a shorter copy went to gemini",
    );
  });
});

describe("coverageText after a re-review of new commits", () => {
  it("names the narrower scope", () => {
    expect(
      coverageText({
        expected: 3,
        delivered: 3,
        shortened: 0,
        missing: [],
        source: "local",
        read: 3,
        since_last_review: true,
      }),
    ).toBe(
      "3 of 3 files changed since the last review read by at least one reviewer",
    );
  });
});
