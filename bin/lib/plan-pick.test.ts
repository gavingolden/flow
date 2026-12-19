import { describe, expect, it } from "vitest";
import {
  checkSolutionPick,
  extractScopeLine,
  isNamedSkip,
  statesPick,
} from "./plan-pick";

const plan = (scope: string) =>
  `# PRD\n\n**Goal:** x\n\n## Scope Boundary\n\n${scope}\n\n## Next\n\nbody\n`;

describe("extractScopeLine", () => {
  it("returns each of the three labeled lines when present", () => {
    const text = plan(
      "Ceiling: pick B — adds: 1 helper; removes: nothing; build: small\nNot chosen: A — adds: 2 helpers\nPlan adds: 1 helper; beyond the pick: nothing",
    );
    expect(extractScopeLine(text, "Ceiling")).toBe(
      "Ceiling: pick B — adds: 1 helper; removes: nothing; build: small",
    );
    expect(extractScopeLine(text, "Not chosen")).toBe(
      "Not chosen: A — adds: 2 helpers",
    );
    expect(extractScopeLine(text, "Plan adds")).toBe(
      "Plan adds: 1 helper; beyond the pick: nothing",
    );
  });

  it("returns null when the line or the section is absent", () => {
    expect(extractScopeLine(plan("In scope: stuff"), "Ceiling")).toBeNull();
    expect(extractScopeLine("# PRD\n\nCeiling: x\n", "Ceiling")).toBeNull();
  });

  it("ignores a labeled line outside the Scope Boundary section", () => {
    const text = `# PRD\n\nCeiling: outside\n\n## Scope Boundary\n\nIn scope: y\n\n## Other\n\nCeiling: after\n`;
    expect(extractScopeLine(text, "Ceiling")).toBeNull();
  });

  it("returns null when nothing follows the colon", () => {
    expect(extractScopeLine(plan("Ceiling:   "), "Ceiling")).toBeNull();
  });

  it("normalizes a bold label", () => {
    expect(extractScopeLine(plan("**Ceiling:** x"), "Ceiling")).toBe(
      "Ceiling: x",
    );
  });

  it("normalizes a listed label", () => {
    expect(extractScopeLine(plan("- Ceiling: x"), "Ceiling")).toBe(
      "Ceiling: x",
    );
  });

  it("normalizes a backticked label", () => {
    expect(extractScopeLine(plan("* `Plan adds:` y"), "Plan adds")).toBe(
      "Plan adds: y",
    );
  });
});

describe("isNamedSkip", () => {
  it("is true for none followed by a dash and a reason", () => {
    expect(isNamedSkip("Ceiling: none — trivial")).toBe(true);
    expect(isNamedSkip("Ceiling: None - time-critical")).toBe(true);
  });

  it("is false for a pick", () => {
    expect(isNamedSkip("Ceiling: pick B — adds: 1 helper")).toBe(false);
  });

  it("is false for none with no reason", () => {
    expect(isNamedSkip("Ceiling: none")).toBe(false);
    expect(isNamedSkip("Ceiling: none —")).toBe(false);
  });
});

describe("checkSolutionPick", () => {
  const run = (scope: string, intent?: string) => {
    const misses: string[] = [];
    checkSolutionPick(plan(scope), misses, { intent });
    return misses;
  };

  it("names nothing without the feature intent", () => {
    expect(run("In scope: x")).toEqual([]);
    expect(run("In scope: x", "bug")).toEqual([]);
  });

  it("names the missing pick for a feature plan", () => {
    const misses = run("In scope: x", "feature");
    expect(misses).toHaveLength(1);
    expect(misses[0]).toContain("no solution pick and no named skip");
  });

  it("names a bare Ceiling: none with no reason", () => {
    expect(run("Ceiling: none", "feature")).toHaveLength(1);
  });

  it("passes a named skip", () => {
    expect(run("Ceiling: none — trivial", "feature")).toEqual([]);
  });

  it("passes a pick with no adds list", () => {
    expect(run("Ceiling: option B, the helper", "feature")).toEqual([]);
  });

  it("passes a pick that carries the list, however big the plan is", () => {
    const tasks = Array.from({ length: 30 }, (_, i) => `- file${i}.ts`).join(
      "\n",
    );
    expect(
      run(
        `Ceiling: B — adds: 1 helper; removes: nothing; build: small\n${tasks}`,
        "feature",
      ),
    ).toEqual([]);
  });
});

describe("statesPick", () => {
  it("is true for a pick and false for any Ceiling: none line", () => {
    expect(statesPick("Ceiling: B — adds: 1 helper")).toBe(true);
    expect(statesPick("Ceiling: none")).toBe(false);
    expect(statesPick("Ceiling: none — trivial")).toBe(false);
  });
});
