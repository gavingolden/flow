import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MODULES } from "./lib/modules";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...segments: string[]) =>
  fs.readFileSync(path.resolve(HERE, "..", ...segments), "utf8");
const skillRoot = ["skills", "universal", "flow-ux-copy"];

describe("flow-ux-copy wiring", () => {
  it("SKILL.md links every reference file and every link resolves", () => {
    const skill = read(...skillRoot, "SKILL.md");
    expect(skill).toMatch(/^name: flow-ux-copy$/m);
    const onDisk = fs
      .readdirSync(path.resolve(HERE, "..", ...skillRoot, "references"))
      .filter((f) => f.endsWith(".md"))
      .sort();
    const linked = [...skill.matchAll(/\]\(references\/([\w-]+\.md)\)/g)]
      .map((m) => m[1])
      .filter((f, i, all) => all.indexOf(f) === i)
      .sort();
    expect(linked).toEqual(onDisk);
  });

  it("R1-R8 appear in the SKILL.md table and as rules.md headings", () => {
    const skill = read(...skillRoot, "SKILL.md");
    const rules = read(...skillRoot, "references", "rules.md");
    for (let n = 1; n <= 8; n++) {
      expect(skill).toMatch(new RegExp(`^\\| R${n} \\|`, "m"));
      expect(rules).toMatch(new RegExp(`^### R${n}\\.`, "m"));
    }
    expect(rules).toMatch(/^## Mechanics vs\. outcomes$/m);
    expect(rules).toMatch(/^## Sources$/m);
  });

  it("SKILL.md carries the never-say list, glossary path, self-check questions and notes channel", () => {
    const skill = read(...skillRoot, "SKILL.md");
    expect(skill).toMatch(/^## Never say \(any product\)$/m);
    expect(skill).toContain(".flow/copy-glossary.md");
    for (const question of [
      "what does this click do",
      "what does it cost",
      "what does the meter read after",
      "can I undo it",
      "what do I have now",
    ]) {
      expect(skill).toContain(question);
    }
    expect(skill).toContain("anti_patterns_found");
  });

  it("the core module registers flow-ux-copy", () => {
    expect(MODULES.find((m) => m.id === "core")?.skills).toContain(
      "flow-ux-copy",
    );
  });

  it("flow-ui-ux routes wording to flow-ux-copy from its description, When NOT to Use and the destructive-action reference", () => {
    const skill = read("skills", "universal", "flow-ui-ux", "SKILL.md");
    const description = skill.split(/^---$/m)[1];
    expect(description).toContain("flow-ux-copy");
    const whenNot = skill.split(/^# When NOT to Use$/m)[1].split(/^# /m)[0];
    expect(whenNot).toContain("flow-ux-copy");
    expect(
      read(
        "skills",
        "universal",
        "flow-ui-ux",
        "references",
        "component-interaction.md",
      ),
    ).toContain("flow-ux-copy");
  });

  it("target-architecture.md has a flow-ux-copy row", () => {
    const row = read("docs", "target-architecture.md")
      .split("\n")
      .find((line) => line.startsWith("|") && line.includes("flow-ux-copy"));
    const cells = (row ?? "").split("|").map((c) => c.trim());
    expect(cells).toContain("`flow-ux-copy`");
  });
});
