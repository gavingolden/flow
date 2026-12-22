import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELPER = path.join(ROOT, "bin/flow-safeguards.ts");
const RECIPES = path.join(
  ROOT,
  "skills/pipeline/flow-pr-review/references/escalation-recipes.md",
);

function recipeBlock(): string {
  const text = fs.readFileSync(RECIPES, "utf8");
  const start = text.indexOf("## `consolidator-missing-artifact`");
  const fence = text.indexOf("```bash\n", start) + "```bash\n".length;
  return text.slice(fence, text.indexOf("\n```", fence));
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});

const STOP = "A safety classifier stopped my run";
const LIMIT = "You've hit your weekly limit";

function worktree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "esc-recipe-"));
  dirs.push(root);
  const wt = path.join(root, "wt");
  fs.mkdirSync(path.join(wt, ".flow-tmp"), { recursive: true });
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, "flow-pr-review-result-schema"),
    "#!/bin/sh\nexit 0\n",
    { mode: 0o755 },
  );
  const result = path.join(wt, ".flow-tmp/pr-review-result.json");

  // One lost combining step, saved the way the review skill saves it.
  const lose = (text: string, extra: string[] = [], site = "consolidator") => {
    fs.writeFileSync(path.join(wt, ".flow-tmp/text.txt"), text);
    const r = spawnSync(
      "bun",
      [
        HELPER,
        "agent-lost",
        "--site",
        site,
        "--text-file",
        ".flow-tmp/text.txt",
        "--log",
        ".flow-tmp/safeguards-retries.jsonl",
        ...extra,
      ],
      { cwd: wt, encoding: "utf8" },
    );
    expect(r.status).toBe(0);
    fs.writeFileSync(
      path.join(wt, `.flow-tmp/agent-lost-${site.replace(":", "-")}.json`),
      r.stdout,
    );
  };

  const escalate = (env: Record<string, string> = {}) => {
    const r = spawnSync("bash", ["-c", recipeBlock()], {
      env: {
        ...process.env,
        ...env,
        WORKTREE: wt,
        PATH: `${bin}:${process.env.PATH}`,
      },
      encoding: "utf8",
      input: "",
    });
    expect(r.status).toBe(0);
    return JSON.parse(fs.readFileSync(result, "utf8")) as {
      escalation_tag: string;
      summary: string;
    };
  };

  return { dir: wt, result, lose, escalate };
}

describe("consolidator escalation recipe", () => {
  it.each([
    ["stop then stop", STOP, STOP, "consolidator-safeguards-stop"],
    ["stop then unknown", STOP, "gone", "consolidator-safeguards-stop"],
    ["unknown then unknown", "gone", "gone", "consolidator-missing-artifact"],
  ])("tags %s after one retry", (_name, first, second, tag) => {
    const wt = worktree();
    wt.lose(first);
    wt.lose(second);
    const out = wt.escalate();
    expect(out.escalation_tag).toBe(tag);
    expect(out.summary).toContain("One automatic retry ran.");
    expect(out.summary).toContain("re-run only the combining step");
  });

  it("says the cause is unknown and never mentions safeguards", () => {
    const wt = worktree();
    wt.lose("gone");
    wt.lose("gone");
    const { summary } = wt.escalate();
    expect(summary).toContain("The cause is unknown.");
    expect(summary).not.toMatch(/safe(guard|ty)/i);
  });

  it("quotes a cause no retry can fix and says none was used", () => {
    const wt = worktree();
    wt.lose(LIMIT);
    const out = wt.escalate();
    expect(out.escalation_tag).toBe("consolidator-missing-artifact");
    expect(out.summary).toContain(`"${LIMIT}"`);
    expect(out.summary).toContain("No automatic retry ran");
  });

  it("says no retry ran for an already slim spawn", () => {
    const wt = worktree();
    wt.lose(STOP, ["--no-retry"]);
    const out = wt.escalate();
    expect(out.escalation_tag).toBe("consolidator-safeguards-stop");
    expect(out.summary).toContain("No automatic retry ran");
  });

  it("uses the combining agent's own reason over a saved output", () => {
    const wt = worktree();
    wt.lose(STOP, ["--no-retry"]);
    const out = wt.escalate({
      SUMMARY: "the security reviewer left no result",
    });
    expect(out).toMatchObject({
      escalation_tag: "consolidator-missing-artifact",
      summary: "the security reviewer left no result",
    });
  });

  it("pauses for a required reviewer through its own saved output", () => {
    const wt = worktree();
    wt.lose(LIMIT, ["--head-sha", "abc1234def"], "lens:security");
    const out = wt.escalate({
      AGENT_LOST: path.join(wt.dir, ".flow-tmp/agent-lost-lens-security.json"),
    });
    expect(out.escalation_tag).toBe("consolidator-missing-artifact");
    expect(out.summary).toContain("The security reviewer");
    expect(out.summary).toContain(LIMIT);
  });

  it("falls back to a default tag and sentence with no saved output", () => {
    expect(worktree().escalate()).toMatchObject({
      escalation_tag: "consolidator-missing-artifact",
      summary: expect.stringContaining("left no result"),
    });
  });

  it("leaves an already escalated result untouched", () => {
    const wt = worktree();
    const saved = JSON.stringify({
      status: "escalated",
      escalation_tag: "consolidator-schema-failure",
    });
    fs.writeFileSync(wt.result, saved);
    wt.lose(STOP, ["--no-retry"]);
    wt.escalate();
    expect(fs.readFileSync(wt.result, "utf8")).toBe(saved);
  });
});
