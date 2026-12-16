import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "./flow-coder-guidance";
import type { Resolve } from "./lib/coder-guidance";

const fake: Resolve = (skill, ref) => ({
  path: `/skills/${skill}/${ref ?? "SKILL.md"}`,
});

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-coder-guidance-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function exec(argv: string[], resolve: Resolve = fake) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(
    argv,
    { stdout: (s) => out.push(s), stderr: (s) => err.push(s) },
    { resolve },
  );
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function writeEditSet(content: unknown): string {
  const f = path.join(dir, "edit-set.json");
  fs.writeFileSync(
    f,
    typeof content === "string" ? content : JSON.stringify(content),
  );
  return f;
}

const base = (f: string, plan = "none") => [
  "--worktree",
  dir,
  "--plan",
  plan,
  "--edit-set-file",
  f,
];

describe("flow-coder-guidance", () => {
  it("should merge guidance in place, existing paths first and deduped, leaving untouched entries alone", () => {
    const planFile = path.join(dir, "plan.md");
    fs.writeFileSync(
      planFile,
      "# PRD\n\n**Platform:** gcp\n\n## Architecture Decisions\n\n### Runtime design\n\n| a | b |\n\n## Instrumentation\n\nnone\n\n# Task breakdown\n",
    );
    const f = writeEditSet([
      {
        file: "src/x.ts",
        intent: "i",
        skill_docs: ["/mine.md", "/skills/flow-system-design/SKILL.md"],
      },
      { file: "docs/y.md", intent: "i" },
    ]);
    const r = exec(base(f, planFile));
    const set = JSON.parse(fs.readFileSync(f, "utf8"));
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual({ added: 1, skips: [] });
    expect(set[0].skill_docs).toEqual([
      "/mine.md",
      "/skills/flow-system-design/SKILL.md",
      "/skills/flow-system-design/references/gcp.md",
    ]);
    expect(set[1]).toEqual({ file: "docs/y.md", intent: "i" });
  });

  it("should add the UI paths to a .svelte entry under --plan none", () => {
    const f = writeEditSet([{ file: "a.svelte", skill_docs: ["/mine.md"] }]);
    const r = exec(base(f));
    const set = JSON.parse(fs.readFileSync(f, "utf8"));
    expect(JSON.parse(r.out).added).toBe(6);
    expect(set[0].skill_docs[0]).toBe("/mine.md");
    expect(set[0].skill_docs).toContain(
      "/skills/flow-ui-ux/references/accessibility.md",
    );
  });

  it("should add the flow-ux-copy path to a .svelte entry but not to a server messages file", () => {
    const f = writeEditSet([
      { file: "a.svelte", skill_docs: [] },
      { file: "src/lib/server/messages.ts", skill_docs: [] },
    ]);
    exec(base(f));
    const set = JSON.parse(fs.readFileSync(f, "utf8"));
    expect(set[0].skill_docs).toContain("/skills/flow-ux-copy/SKILL.md");
    expect(set[1].skill_docs).not.toContain("/skills/flow-ux-copy/SKILL.md");
  });

  it("should still merge planned paths when the caller's skill_docs hold duplicates", () => {
    const f = writeEditSet([
      { file: "a.svelte", skill_docs: ["/a.md", "/a.md"] },
    ]);
    exec(base(f));
    const set = JSON.parse(fs.readFileSync(f, "utf8"));
    expect(set[0].skill_docs[0]).toBe("/a.md");
    expect(set[0].skill_docs.filter((x: string) => x === "/a.md")).toHaveLength(
      1,
    );
    expect(set[0].skill_docs).toContain(
      "/skills/flow-ui-ux/references/accessibility.md",
    );
  });

  it("should report a resolver skip in skips and still exit 0", () => {
    const f = writeEditSet([{ file: "a.svelte" }]);
    const r = exec(base(f), (skill, ref) =>
      ref === "references/layout.md"
        ? { skip: "not found", inactive: false }
        : fake(skill, ref),
    );
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).skips).toHaveLength(1);
  });

  it("should exit 2 and leave a non-array edit-set byte-identical", () => {
    const f = writeEditSet('{"file":"a.svelte"}');
    const before = fs.readFileSync(f, "utf8");
    expect(exec(base(f)).code).toBe(2);
    expect(fs.readFileSync(f, "utf8")).toBe(before);
  });

  it("should exit 2 on an unreadable --plan path", () => {
    const f = writeEditSet([{ file: "a.svelte" }]);
    const before = fs.readFileSync(f, "utf8");
    const r = exec(base(f, path.join(dir, "missing.md")));
    expect(r.code).toBe(2);
    expect(fs.readFileSync(f, "utf8")).toBe(before);
  });

  it("should exit 2 on an unknown flag", () => {
    const f = writeEditSet([]);
    const r = exec([...base(f), "--bogus", "x"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("unknown argument");
  });

  describe("--plan auto and blank flags", () => {
    const PLAN =
      "# PRD\n\n**Platform:** gcp\n\n## Architecture Decisions\n\n### Runtime design\n\n| a | b |\n\n## Instrumentation\n\nmetrics here\n\n# Task breakdown\n";
    const entries = [{ file: "src/x.ts", intent: "i" }];

    function seedMetrics() {
      fs.mkdirSync(path.join(dir, ".flow"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".flow", "metrics.md"), "m");
    }

    it("should merge --plan auto like the explicit path when the plan exists", () => {
      seedMetrics();
      fs.mkdirSync(path.join(dir, ".flow-tmp"));
      const planFile = path.join(dir, ".flow-tmp", "plan.md");
      fs.writeFileSync(planFile, PLAN);
      const a = writeEditSet(entries);
      const autoRun = exec(base(a, "auto"));
      const autoSet = fs.readFileSync(a, "utf8");
      const b = writeEditSet(entries);
      const explicit = exec(base(b, planFile));
      expect(autoRun.code).toBe(0);
      expect(autoRun.out).toBe(explicit.out);
      expect(autoSet).toBe(fs.readFileSync(b, "utf8"));
      expect(JSON.parse(autoRun.out).added).toBeGreaterThan(0);
    });

    it("should merge as --plan none and note it on stderr when --plan auto finds no plan", () => {
      const a = writeEditSet([{ file: "a.svelte" }]);
      const autoRun = exec(base(a, "auto"));
      const autoSet = fs.readFileSync(a, "utf8");
      const b = writeEditSet([{ file: "a.svelte" }]);
      const none = exec(base(b));
      expect(autoRun.code).toBe(0);
      expect(autoRun.out).toBe(none.out);
      expect(autoSet).toBe(fs.readFileSync(b, "utf8"));
      expect(autoRun.err).toContain("--plan auto:");
    });

    it("should lead stderr with the real error, not the plan note, when --plan auto finds no plan and the edit-set is malformed", () => {
      const f = path.join(dir, "bad.json");
      fs.writeFileSync(f, "{not json");
      const r = exec(base(f, "auto"));
      expect(r.code).toBe(2);
      expect(r.err.split("\n")[0]).toMatch(/^flow-coder-guidance: /);
      expect(r.err).not.toContain("--plan auto:");
    });

    it.each(["", "  "])(
      "should exit 2 on a blank --plan %j with the edit-set untouched",
      (blank) => {
        const f = writeEditSet(entries);
        const before = fs.readFileSync(f, "utf8");
        const r = exec(base(f, blank));
        expect(r.code).toBe(2);
        expect(r.err).toContain("--plan needs a non-empty value");
        expect(fs.readFileSync(f, "utf8")).toBe(before);
      },
    );

    it.each(["--worktree", "--edit-set-file"])(
      "should exit 2 naming a blank %s",
      (flag) => {
        const f = writeEditSet(entries);
        const argv = base(f);
        argv[argv.indexOf(flag) + 1] = " ";
        const r = exec(argv);
        expect(r.code).toBe(2);
        expect(r.err).toContain(`${flag} needs a non-empty value`);
      },
    );
  });
});
