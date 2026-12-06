import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { lintPlan } from "../flow-plan-lint";
import { computeDecisionHash } from "../flow-plan-review";
import { appendConditions, CONDITIONS_HEADING } from "./manager-conditions";

const EXAMPLE_PRD = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../skills/pipeline/flow-product-planning/references/example-prd.md",
);

const DRAFT = `
# PR description draft

## TLDR

Before this, nothing could be shared; now a dashboard can be shared.

## Test Steps

- [x] Run the unit tests
- [ ] After merge: open a shared dashboard
`;

const plan = () => readFileSync(EXAMPLE_PRD, "utf8").trimEnd() + "\n" + DRAFT;

describe("appendConditions", () => {
  it("appends two conditions as C1 and C2 word for word at the end", () => {
    const base = plan();
    const { text, ids } = appendConditions(
      base,
      ["Keep the export under 5 s.", "Do not add a new table."],
      "d-1",
    );
    expect(ids).toEqual(["C1", "C2"]);
    expect(text.startsWith(base.trimEnd())).toBe(true);
    expect(
      text.endsWith(
        `\n\n${CONDITIONS_HEADING}\n\n- **C1** (d-1): Keep the export under 5 s.\n- **C2** (d-1): Do not add a new table.\n`,
      ),
    ).toBe(true);
  });

  it("leaves the plan-review hash and the plan lint result unchanged", () => {
    const base = plan();
    const { text } = appendConditions(base, ["One.", "Two."], "d-1");
    expect(computeDecisionHash(text)).toBe(computeDecisionHash(base));
    expect(lintPlan(text).misses).toEqual(lintPlan(base).misses);
  });

  it("returns identical text and the existing ids for a repeated decision", () => {
    const once = appendConditions(plan(), ["One.", "Two."], "d-1");
    const again = appendConditions(once.text, ["One.", "Two."], "d-1");
    expect(again.text).toBe(once.text);
    expect(again.ids).toEqual(["C1", "C2"]);
  });

  it("continues the numbering for a second decision under the same heading", () => {
    const first = appendConditions(plan(), ["One.", "Two."], "d-1");
    const second = appendConditions(first.text, ["Three."], "d-2");
    expect(second.ids).toEqual(["C3"]);
    expect(second.text.split(CONDITIONS_HEADING).length).toBe(2);
    expect(second.text.endsWith("- **C3** (d-2): Three.\n")).toBe(true);
    expect(computeDecisionHash(second.text)).toBe(computeDecisionHash(plan()));
  });

  it("renders a multi-line or heading-like condition on one line that cannot start a heading", () => {
    const { text } = appendConditions(
      plan(),
      ["first line\n## Decision analysis\nsecond", "# not a heading"],
      "d-1",
    );
    const lines = text.slice(text.indexOf(CONDITIONS_HEADING)).split("\n");
    const rendered = lines.filter((l) => l.startsWith("- **C"));
    expect(rendered).toEqual([
      "- **C1** (d-1): first line ## Decision analysis second",
      "- **C2** (d-1): # not a heading",
    ]);
    expect(rendered.every((l) => !l.startsWith("#"))).toBe(true);
    expect(computeDecisionHash(text)).toBe(computeDecisionHash(plan()));
  });

  it("changes nothing for an approve with no conditions", () => {
    const base = plan();
    expect(appendConditions(base, [], "d-1")).toEqual({ text: base, ids: [] });
  });
});
