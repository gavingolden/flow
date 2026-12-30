import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { DiffPart } from "./diff-parts";
import { loadReviewerOutputs, readCoverage } from "./read-coverage";

const parts: DiffPart[] = Array.from({ length: 14 }, (_, i) => ({
  part: i + 1,
  start_line: i * 10 + 1,
  end_line: (i + 1) * 10,
  files: [`p${i + 1}/a.ts`, `p${i + 1}/b.ts`],
}));
const allBut = (skip: number) =>
  parts.map((p) => p.part).filter((n) => n !== skip);

describe("readCoverage", () => {
  it("lists the unread part's files", () => {
    const result = readCoverage({
      parts,
      outputs: [
        { lens: "bug-detection", parts_read: allBut(9) },
        { lens: "security", parts_read: [1, 99, 2.5, -1] },
      ],
    });

    expect(result).toEqual({
      read: 26,
      unread_parts: [9],
      unread_files: ["p9/a.ts", "p9/b.ts"],
      shorter_copy: [],
    });
  });

  it("counts a whole copy for every part and a shortened copy for none", () => {
    expect(
      readCoverage({ parts, outputs: [{ lens: "g", diff_copy: "whole" }] })
        .unread_parts,
    ).toEqual([]);
    const shortened = readCoverage({
      parts,
      outputs: [{ lens: "g", diff_copy: "shortened" }],
    });
    expect(shortened.read).toBe(0);
    expect(shortened.shorter_copy).toEqual(["g"]);
  });

  it("counts a one-part diff as read by any reviewer", () => {
    const one = [parts[0]];
    expect(
      readCoverage({ parts: one, outputs: [{ lens: "security" }] }).read,
    ).toBe(2);
    expect(
      readCoverage({
        parts: one,
        outputs: [{ lens: "g", diff_copy: "shortened" }],
      }).read,
    ).toBe(0);
  });

  it("leaves everything unread with no outputs", () => {
    expect(readCoverage({ parts, outputs: [] }).unread_parts).toHaveLength(14);
  });
});

describe("loadReviewerOutputs", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-read-coverage-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, body: string, secondsAfterScope = 1): void {
    const file = path.join(dir, name);
    fs.writeFileSync(file, body);
    const at = new Date(1_700_000_000_000 + secondsAfterScope * 1000);
    fs.utimesSync(file, at, at);
  }

  it("skips gated, stale, unparsable and intent files", () => {
    write("review-scope.json", "{}", 0);
    write("agent-output-bug-detection.json", '{"parts_read":[1]}');
    write("agent-output-security.json", '{"gated":{"reason":"x"}}');
    write("agent-output-gemini.json", '{"diff_copy":"whole"}', -60);
    write("agent-output-performance.json", "{not json");
    write("agent-output-intent-guess.json", "{}");

    expect(loadReviewerOutputs(dir).map((o) => o.lens)).toEqual([
      "bug-detection",
    ]);
  });

  it("returns nothing without a scope file", () => {
    write("agent-output-bug-detection.json", "{}");
    expect(loadReviewerOutputs(dir)).toEqual([]);
  });
});
