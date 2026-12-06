import { describe, expect, it } from "vitest";
import {
  overlap,
  overlaps,
  sharesFile,
  taskPaths,
  tasksTouching,
} from "./exec-review-overlap";

const backticked = [
  "### Task 1: One",
  "",
  "- **Contract:**",
  "  - **Files:** edit `bin/lib/a.ts`, `bin/lib/b.ts`; create `bin/lib/c.ts`",
  "  - **Call-site edits:** edit `bin/lib/ignored.ts`",
  "",
].join("\n");

const bare = [
  "### Task 2: Two",
  "",
  "- **Contract:**",
  "  - **Files:** edit skills/x/step-04-approval.md; edit bin/lib/a.ts; create evals/x/ (case.json, prompt.md)",
  "",
].join("\n");

describe("taskPaths", () => {
  it("should read backticked paths and drop the verbs", () => {
    expect(taskPaths(backticked)).toEqual([
      "bin/lib/a.ts",
      "bin/lib/b.ts",
      "bin/lib/c.ts",
    ]);
  });

  it("should read bare paths, dropping parentheticals and a trailing slash", () => {
    expect(taskPaths(bare)).toEqual([
      "skills/x/step-04-approval.md",
      "bin/lib/a.ts",
      "evals/x",
    ]);
  });

  it("should resolve a bare and a backticked line to the same path", () => {
    const both = `${backticked}\n${bare}`;
    const paths = taskPaths(both);
    expect(paths.filter((p) => p === "bin/lib/a.ts")).toHaveLength(1);
  });

  it("should trim trailing punctuation and stray backticks from a path", () => {
    const text = "  - **Files:** edit `src/example.ts`. \n";
    expect(taskPaths(text)).toEqual(["src/example.ts"]);
    expect(taskPaths(text)).toEqual(
      taskPaths("  - **Files:** edit src/example.ts\n"),
    );
  });

  it("should read Files lines only, never Call-site edits", () => {
    expect(taskPaths(backticked)).not.toContain("bin/lib/ignored.ts");
  });
});

describe("overlap", () => {
  it("should report a shared file and its directory", () => {
    const o = overlap(["bin/lib/a.ts", "x/y.ts"], ["bin/lib/a.ts"]);
    expect(o).toEqual({ files: ["bin/lib/a.ts"], dirs: ["bin/lib"] });
    expect(overlaps(o)).toBe(true);
    expect(sharesFile(o)).toBe(true);
  });

  it("should treat a shared directory alone as overlap but not a shared file", () => {
    const o = overlap(["bin/lib/a.ts"], ["bin/lib/b.ts"]);
    expect(o).toEqual({ files: [], dirs: ["bin/lib"] });
    expect(overlaps(o)).toBe(true);
    expect(sharesFile(o)).toBe(false);
  });

  it("should not count the repo root as a shared directory", () => {
    const o = overlap(["package.json", "a.md"], ["README.md", "b.md"]);
    expect(o).toEqual({ files: [], dirs: [] });
    expect(overlaps(o)).toBe(false);
  });

  it("should report no overlap for disjoint plans", () => {
    const o = overlap(["a/x.ts"], ["b/y.ts"]);
    expect(overlaps(o)).toBe(false);
    expect(sharesFile(o)).toBe(false);
  });
});

describe("tasksTouching", () => {
  const plan = `# Plan\n\n${backticked}\n${bare}\n### Task 3: Three\n\n  - **Files:** edit docs/z.md\n`;

  it("should return each matching task block whole and unedited", () => {
    const out = tasksTouching(plan, { files: ["bin/lib/a.ts"], dirs: [] });
    expect(out).toContain(backticked.trimEnd());
    expect(out).toContain(bare.trimEnd());
    expect(out).not.toContain("Task 3");
  });

  it("should match a task through a shared directory", () => {
    const out = tasksTouching(plan, { files: [], dirs: ["docs"] });
    expect(out).toContain("### Task 3: Three");
    expect(out).not.toContain("Task 1");
  });

  it("should return an empty string when nothing matches", () => {
    expect(tasksTouching(plan, { files: ["nope.ts"], dirs: ["nowhere"] })).toBe(
      "",
    );
  });
});
