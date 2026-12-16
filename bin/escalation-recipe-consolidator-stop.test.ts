import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECIPES = path.join(
  ROOT,
  "skills/pipeline/flow-pr-review/references/escalation-recipes.md",
);

function recipeBlock(): string {
  const text = fs.readFileSync(RECIPES, "utf8");
  const start = text.indexOf("## `consolidator-safeguards-stop`");
  const fence = text.indexOf("```bash\n", start) + "```bash\n".length;
  return text.slice(fence, text.indexOf("\n```", fence));
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});

function runRecipe(records: object[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "esc-recipe-"));
  dirs.push(root);
  const worktree = path.join(root, "wt");
  fs.mkdirSync(path.join(worktree, ".flow-tmp"), { recursive: true });
  fs.writeFileSync(
    path.join(worktree, ".flow-tmp/safeguards-retries.jsonl"),
    records.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, "flow-pr-review-result-schema"),
    "#!/bin/sh\nexit 0\n",
    { mode: 0o755 },
  );
  const r = spawnSync("bash", ["-c", recipeBlock()], {
    env: {
      ...process.env,
      WORKTREE: worktree,
      PATH: `${bin}:${process.env.PATH}`,
    },
    encoding: "utf8",
    input: "",
  });
  expect(r.status).toBe(0);
  return JSON.parse(
    fs.readFileSync(
      path.join(worktree, ".flow-tmp/pr-review-result.json"),
      "utf8",
    ),
  ).summary as string;
}

const rec = (first: string, retry: string | null) => ({
  site: "consolidator",
  firstRequestId: first,
  retryRequestId: retry,
  outcome: "stopped-again",
});

describe("consolidator-safeguards-stop recipe summary", () => {
  it("names only the new request after a no-retry stop that follows an older retried stop", () => {
    const s = runRecipe([rec("A", "B"), rec("C", null)]);
    expect(s).not.toContain("twice");
    expect(s).toContain("request C");
    expect(s).not.toMatch(/\bA\b|\bB\b/);
  });

  it("names both requests for a single retried stop", () => {
    expect(runRecipe([rec("A", "B")])).toContain("twice (requests A and B)");
  });
});
