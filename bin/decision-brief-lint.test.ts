import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Drift + anchor lint for the decision-brief rule. The canonical block in
 * `references/output-style.md` is copied byte-for-byte (marker-delimited)
 * into the seeded-repo template `templates/references/agent-conduct.md`,
 * which never receives flow's own reference — so drift between the copies is
 * a silent authoring bug this lint exists to catch. Same cross-file
 * byte-identity idiom as `bin/flow-confidence-rubric-lint.test.ts`.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");

function read(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

const BRIEF_BLOCK_RE =
  /<!-- flow-decision-brief:begin -->\n([\s\S]*?)<!-- flow-decision-brief:end -->/;

const OUTPUT_STYLE = "references/output-style.md";
const AGENT_CONDUCT = "templates/references/agent-conduct.md";
const PLAYBOOK =
  "skills/pipeline/flow-pipeline/references/interview-playbook.md";
const TRIAGE =
  "skills/pipeline/flow-pipeline/references/phases/step-01-triage.md";
const DISCOVERY =
  "skills/pipeline/flow-product-planning/references/discovery-instructions.md";
const PRD_TEMPLATE =
  "skills/pipeline/flow-product-planning/templates/prd-template.md";

function playbookSection(heading: string): string {
  const doc = read(PLAYBOOK);
  const start = doc.indexOf(`\n${heading}`);
  expect(
    start,
    `${PLAYBOOK} must carry a "${heading}" section`,
  ).toBeGreaterThan(-1);
  const next = doc.indexOf("\n## ", start + 1);
  return doc.slice(start, next === -1 ? undefined : next);
}

describe("decision-brief: canonical block drift", () => {
  it("output-style.md carries the marker-delimited block", () => {
    expect(
      BRIEF_BLOCK_RE.test(read(OUTPUT_STYLE)),
      `${OUTPUT_STYLE} must carry the <!-- flow-decision-brief:begin/end --> block: it is the canonical body the shipped template copies`,
    ).toBe(true);
  });

  it("agent-conduct.md's block is byte-identical to the canonical block", () => {
    const canonical = BRIEF_BLOCK_RE.exec(read(OUTPUT_STYLE))?.[1];
    const shipped = BRIEF_BLOCK_RE.exec(read(AGENT_CONDUCT))?.[1];
    expect(
      shipped,
      `${AGENT_CONDUCT} must carry the decision-brief marker block: seeded repos never receive ${OUTPUT_STYLE}`,
    ).toBeDefined();
    expect(
      shipped,
      `${AGENT_CONDUCT}'s block drifted from ${OUTPUT_STYLE}'s: edit both together`,
    ).toBe(canonical);
  });
});

describe("decision-brief: anchors", () => {
  it("AGENTS.md carries exactly one always-loaded brief bullet with the check-first clause", () => {
    const lines = read("AGENTS.md")
      .split("\n")
      .filter((l) =>
        /^- \*\*Write every hand-off as a decision brief\.\*\*/.test(l),
      );
    expect(
      lines.length,
      "AGENTS.md must carry the anchored bullet exactly once: it is the only always-loaded copy of the rule",
    ).toBe(1);
    expect(
      lines[0],
      "AGENTS.md's bullet must carry the check-first clause: the on-demand reference alone did not stop unchecked claims",
    ).toContain("check anything a read can settle");
  });

  it("output-style.md carries the section heading", () => {
    expect(
      read(OUTPUT_STYLE).includes(
        "## Write every hand-off as a decision brief",
      ),
      `${OUTPUT_STYLE} needs the section heading AGENTS.md's bullet points at`,
    ).toBe(true);
  });

  it("interview-playbook.md carries the check-first rule", () => {
    expect(
      read(PLAYBOOK).includes("**Check before you lean.**"),
      `${PLAYBOOK} ## 4 must carry the rule the triage step cites`,
    ).toBe(true);
  });

  it.each(["## 3.", "## 8."])(
    "interview-playbook.md %s carries a 'Flips if:' line",
    (heading) => {
      expect(
        /^Flips if: /m.test(playbookSection(heading)),
        `${PLAYBOOK} ${heading} templates must carry a 'Flips if:' line so a pick states what would change it`,
      ).toBe(true);
    },
  );

  it("interview-playbook.md ## 8 carries **TLDR:** under every template heading", () => {
    const parts = playbookSection("## 8.").split(/^### /m).slice(1);
    expect(
      parts.length,
      `${PLAYBOOK} ## 8 must keep its ### template headings`,
    ).toBeGreaterThan(0);
    for (const part of parts) {
      expect(
        part.includes("**TLDR:**"),
        `${PLAYBOOK} ## 8 template "### ${part.split("\n")[0]}" must carry the pause contract's mandatory TLDR`,
      ).toBe(true);
    }
  });

  it("interview-playbook.md shows every interview pick's basis in chat", () => {
    const templates =
      playbookSection("## 8.").match(/^Recommended: .*$/gm) ?? [];
    expect(templates.length).toBeGreaterThan(0);
    for (const line of templates) {
      expect(line).toMatch(/\((?:high\|medium\|low|<level>), [^()]+\)$/);
    }
    expect(playbookSection("## 8.")).not.toMatch(
      /\((?:high|high\|medium\|low)\)/,
    );

    const rules = playbookSection("## 3.").replace(/\s+/g, " ");
    for (const spelling of [
      "`read ",
      '`searched "',
      '`you said "',
      "`similar case: ",
      "`trade-off: ",
      "`taste: ",
      "`guess: firmer if",
    ]) {
      expect(rules).toContain(spelling);
    }
    expect(rules).toContain(
      "a file, a similar case or a search with hits, the rationale states the fact found",
    );

    const solutionFit = read(
      "skills/pipeline/flow-pipeline/references/solution-fit.md",
    );
    for (const doc of [read(PLAYBOOK), solutionFit]) {
      const flat = doc.replace(/\s+/g, " ").toLowerCase();
      expect(flat).not.toContain("chat renders show only");
      expect(flat).not.toContain("it stays on disk");
      expect(flat).not.toContain("the anchor stays on disk");
    }
  });

  it("agent-conduct.md carries the ## Decision briefs heading its options pointer names", () => {
    expect(
      /^## Decision briefs$/m.test(read(AGENT_CONDUCT)),
      `${AGENT_CONDUCT} must keep the "## Decision briefs" heading the options sentence points at`,
    ).toBe(true);
  });

  it.each([TRIAGE, DISCOVERY])(
    "%s references Check before you lean at the compose step",
    (file) => {
      expect(
        read(file).includes("Check before you lean"),
        `${file} composes interview questions and must check repo facts before a recommendation leans on them`,
      ).toBe(true);
    },
  );

  it.each([DISCOVERY, PRD_TEMPLATE])("%s carries **Flips if:**", (file) => {
    expect(
      read(file).includes("**Flips if:**"),
      `${file} Open Questions must carry the Flips if sub-bullet on multi-option picks`,
    ).toBe(true);
  });
});
