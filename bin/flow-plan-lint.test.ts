import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { TLDR_MAX_WORDS } from "./lib/gate-summary-rows";
import { lintDesign, lintPlan, parseArgs, run } from "./flow-plan-lint";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const EXAMPLE_PRD_PATH = path.join(
  REPO_ROOT,
  "skills/pipeline/flow-product-planning/references/example-prd.md",
);

const CONFORMING_PLAN = `# PRD

# Widget Exporter

**Goal:** Let users export a widget to CSV in one click.

## Problem Statement

Users cannot export widgets today.

## Request vetting

- **Hypothesis:** A one-click CSV export button is the smallest change that resolves the request.
- **Case against:** Adding an export button before a second consumer asks for it risks premature scope; the existing widget list view already exposes the same data via manual copy-paste today. [anchor: bin/flow-plan-lint.ts]
- **Sources:** no outside source: fixture plan, no research pass ran.
- **Verdict:** adopt

## Existing-code assessment

none — no existing surface touched

## Scope Boundary

**In scope:** CSV export.

## Behavioral contrast

### User flow (before -> after)

| Before | After |
| --- | --- |
| No export | CSV export button |

### System flow (before -> after)

- **Before:** nothing.
- **After:** a new export endpoint.

**Lost:** none

## User Stories / Acceptance Criteria

### Story 1

- [ ] Given a widget, when exported, then a CSV downloads.

## Instrumentation

none — UI-only export button; no request handler, job, outbound call or pipeline changes.

## Architecture Decisions

- **Layers touched:** UI, domain.

### Runtime design

none — UI-only export button; no handler, job, queue consumer, outbound call or worker pool changes.

## Technical Constraints

- none beyond repo-wide conventions

## Open Questions

- [ ] [Is CSV the only export format needed? — a second format adds a task]
  - **Stakes:** system — a second format adds a task and a schema change if missed
  - **Recommended:** CSV only — the request names CSV and no other consumer exists. [confidence: high] [anchor: user: "just CSV for now"]

## Recommendation

**Proceed** — clear value. [confidence: medium] [anchor: weighing: risk — self-contained, low-blast-radius scope]

**Redundancy:** none found

## Plan risks

The export format might not match user expectations.

## Cut list

nothing — plan is minimal.

## UI review targets

- \`/export\` — export button

# Task breakdown

### Task 1: Add export button

- **Skill:** \`svelte\`
- **Description:** Add the button.
- **Inputs:** none
- **Outputs:** a button
- **Contract:**
  - **Files:** create src/ExportButton.svelte
  - **Interfaces:** none
  - **Call-site edits:** none
- **Acceptance criteria:** \`npm run test -- ExportButton\`

# PR description draft

## Why

Users want CSV export.
`;

function withoutSection(plan: string, heading: string): string {
  const re = new RegExp(
    `^${heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*?(?=^#{1,2} |$)`,
    "m",
  );
  return plan.replace(re, "");
}

describe("lintPlan — rollback advisory wiring", () => {
  it("surfaces a missing Rollback line for a destructive task", () => {
    const plan = CONFORMING_PLAN.replace(
      "# Task breakdown\n\n",
      "# Task breakdown\n\n### Task 99: Migrate\n\n- alter table sections add column x text.\n\n",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => /'\*\*Rollback:\*\*' line/.test(m))).toBe(true);
  });
});

describe("lintPlan — queue companion settings", () => {
  it("names the SQS visibility-timeout miss", () => {
    const plan = CONFORMING_PLAN.replace(
      "# Task breakdown\n\n",
      "# Task breakdown\n\n- Create the SQS queue with a dead-letter queue.\n",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => /SQS but no task sets its visibility timeout/.test(m)),
    ).toBe(true);
  });
});

describe("lintPlan — always-present sections", () => {
  it("returns zero misses for a conforming plan", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses).toEqual([]);
  });

  it("names a miss when the '# PRD' heading itself is absent", () => {
    const plan = CONFORMING_PLAN.replace("# PRD\n\n", "");
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("missing '# PRD' heading"))).toBe(
      true,
    );
  });

  it("names a miss when '**Goal:**' is absent from the '# PRD' section", () => {
    const plan = CONFORMING_PLAN.replace(
      "**Goal:** Let users export a widget to CSV in one click.\n\n",
      "",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Goal"))).toBe(true);
  });

  it("names a miss when '## Problem Statement' is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Problem Statement");
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Problem Statement"))).toBe(true);
  });

  it("names a miss when '## Behavioral contrast' is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Behavioral contrast");
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Behavioral contrast"))).toBe(true);
  });

  it("names a miss when the closing '**Lost:**' line is absent from Behavioral contrast", () => {
    const plan = CONFORMING_PLAN.replace("\n**Lost:** none\n", "\n");
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Behavioral contrast") && m.includes("Lost"),
      ),
    ).toBe(true);
  });

  it("names a miss when '## Recommendation' is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Recommendation");
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Recommendation"))).toBe(true);
  });

  it("names a miss when the '**Redundancy:**' affirmation line is absent from Recommendation", () => {
    const plan = CONFORMING_PLAN.replace(
      "\n**Redundancy:** none found\n",
      "\n",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Recommendation") && m.includes("Redundancy"),
      ),
    ).toBe(true);
  });

  it("names a miss when '## Plan risks' is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Plan risks");
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Plan risks"))).toBe(true);
  });

  it("names a miss when '## Cut list' is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Cut list");
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Cut list"))).toBe(true);
  });

  it("names a miss when '## Cut list' asserts a bare 'nothing' with no justification", () => {
    const plan = CONFORMING_PLAN.replace(
      "nothing — plan is minimal.",
      "nothing",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("Cut list") && m.includes("nothing")),
    ).toBe(true);
  });

  it("names a miss when '## Instrumentation' is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Instrumentation");
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("missing '## Instrumentation' heading")),
    ).toBe(true);
  });

  it("does not let an '## Instrumentation' in the PR description draft satisfy the PRD check", () => {
    const plan =
      withoutSection(CONFORMING_PLAN, "## Instrumentation") +
      "\n## Instrumentation\n\n| Metric | Instrument |\n| --- | --- |\n| a.b | Histogram |\n";
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("missing '## Instrumentation' heading")),
    ).toBe(true);
  });

  it("names a miss when '## Instrumentation' is empty", () => {
    const plan = CONFORMING_PLAN.replace(
      /## Instrumentation\n\nnone[^\n]*\n/,
      "## Instrumentation\n\n<!-- placeholder -->\n",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("'## Instrumentation' is empty")),
    ).toBe(true);
  });

  it("names a miss when '## Instrumentation' says a bare 'none' with no reason", () => {
    const plan = CONFORMING_PLAN.replace(
      /(## Instrumentation\n\n)none[^\n]*\n/,
      "$1none\n",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Instrumentation") && m.includes("no reason"),
      ),
    ).toBe(true);
  });

  it("does not miss a reasoned 'none' or a spec table in '## Instrumentation'", () => {
    expect(
      lintPlan(CONFORMING_PLAN).misses.filter((m) =>
        m.includes("Instrumentation"),
      ),
    ).toEqual([]);
    const withTable = CONFORMING_PLAN.replace(
      /(## Instrumentation\n\n)none[^\n]*\n/,
      "$1**Contract:** `.flow/metrics.md` create\n\n### Metrics\n\n| Metric | Instrument |\n| --- | --- |\n| export.duration | Histogram |\n\n**Attributes:** reuses registered\n",
    );
    expect(
      lintPlan(withTable).misses.filter((m) => m.includes("Instrumentation")),
    ).toEqual([]);
  });

  it("names a miss when a non-none '## Instrumentation' carries no table row", () => {
    const plan = CONFORMING_PLAN.replace(
      /(## Instrumentation\n\n)none[^\n]*\n/,
      "$1Record request latency for the export endpoint.\n",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("no markdown table row"))).toBe(true);
  });

  it("names a miss when a non-none '## Instrumentation' carries no '**Attributes:**' line", () => {
    const plan = CONFORMING_PLAN.replace(
      /(## Instrumentation\n\n)none[^\n]*\n/,
      "$1**Contract:** `.flow/metrics.md` create\n\n### Metrics\n\n| Metric | Instrument |\n| --- | --- |\n| export.duration | Histogram |\n",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Instrumentation") && m.includes("Attributes"),
      ),
    ).toBe(true);
  });

  it("names a 'none' Instrumentation whose task Files name a runtime path", () => {
    const plan = CONFORMING_PLAN.replace(
      "create src/ExportButton.svelte",
      "create src/routes/api/export/+server.ts",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Instrumentation") && m.includes("runtime path"),
      ),
    ).toBe(true);
  });

  const planWithFiles = (files: string) =>
    CONFORMING_PLAN.replace("create src/ExportButton.svelte", files);
  const instrumentationMisses = (plan: string) =>
    lintPlan(plan).misses.filter((m) => m.includes("Instrumentation"));

  it.each([
    "src/lib/server/db.ts",
    "src/worker/sync.ts",
    "src/workers/sync.ts",
    "src/job/nightly.ts",
    "src/jobs/nightly.ts",
    "src/queue/email.ts",
    "src/queues/email.ts",
    "src/cron/cleanup.ts",
    "src/routes/x/+page.server.ts",
    "src/routes/x/+layout.server.ts",
    "src/hooks.server.ts",
    "src/routes/x/+server.ts",
  ])("flags a 'none' Instrumentation when Files names %s", (file) => {
    expect(
      instrumentationMisses(planWithFiles(`create ${file}`)).some((m) =>
        m.includes("runtime path"),
      ),
    ).toBe(true);
  });

  it.each([
    "src/webserver/x.ts",
    "src/my-api/x.ts",
    "src/jobs/export.test.ts",
    "src/routes/api/export/+server.spec.ts",
    "docs/api/README.md",
  ])("does not flag a 'none' Instrumentation for %s", (file) => {
    expect(instrumentationMisses(planWithFiles(`create ${file}`))).toEqual([]);
  });

  it("flags a runtime path on a soft-wrapped Files line", () => {
    const plan = planWithFiles(
      "create src/ExportButton.svelte,\n    src/jobs/export.ts",
    );
    expect(
      instrumentationMisses(plan).some((m) => m.includes("runtime path")),
    ).toBe(true);
  });

  it("accepts a runtime-path 'none' whose reason says refactor-only", () => {
    const plan = CONFORMING_PLAN.replace(
      "create src/ExportButton.svelte",
      "src/jobs/export.ts",
    ).replace(
      /(## Instrumentation\n\n)none[^\n]*\n/,
      "$1none — refactor-only, no behaviour change\n",
    );
    expect(
      lintPlan(plan).misses.filter((m) => m.includes("Instrumentation")),
    ).toEqual([]);
  });

  it("keeps a UI-only SvelteKit page plan clean under 'none'", () => {
    const plan = CONFORMING_PLAN.replace(
      "create src/ExportButton.svelte",
      "create src/routes/x/+page.svelte",
    );
    expect(
      lintPlan(plan).misses.filter((m) => m.includes("Instrumentation")),
    ).toEqual([]);
  });

  it("the shipped example-prd.md lints clean end-to-end (drift pin)", () => {
    const excludedPathsJson = JSON.stringify({
      version: 1,
      excluded: [
        {
          id: "granular-per-user-permissions",
          path: "Granular per-user permissions instead of a single secret link",
          reason: "the Scope Boundary defers per-user sharing",
        },
        {
          id: "signed-jwt-share-tokens",
          path: "Signed JWT share tokens instead of a `dashboard_shares` row",
          reason: "a stateless JWT cannot be revoked before expiry",
        },
      ],
    });
    const { misses } = lintPlan(readFileSync(EXAMPLE_PRD_PATH, "utf8"), {
      planMdFile: EXAMPLE_PRD_PATH,
      excludedPathsJson,
    });
    expect(misses).toEqual([]);
  });

  it("the shipped example-prd.md actually exercises checkInstrumentation (mutation pin)", () => {
    const plan = readFileSync(EXAMPLE_PRD_PATH, "utf8").replace(
      "## Instrumentation\n",
      "",
    );
    const { misses } = lintPlan(plan, { planMdFile: EXAMPLE_PRD_PATH });
    expect(
      misses.some((m) => m.includes("missing '## Instrumentation' heading")),
    ).toBe(true);
  });

  describe("### Runtime design", () => {
    const rdMisses = (plan: string) =>
      lintPlan(plan).misses.filter((m) => m.includes("Runtime design"));
    const RD_NONE = /(### Runtime design\n\n)none[^\n]*\n/;
    const SPEC =
      "| Operation | Est. p99 | Execution model | Timeout / deadline | Retries | Idempotency key | Cost bound |\n| --- | --- | --- | --- | --- | --- | --- |\n| export | ~40 ms | inline — ~40 ms, timeout 2 s | 2 s | none | widget id | none |\n";

    it("names a miss when '### Runtime design' is absent", () => {
      const plan = CONFORMING_PLAN.replace(
        /### Runtime design\n\nnone[^\n]*\n/,
        "",
      );
      expect(rdMisses(plan).some((m) => m.includes("missing"))).toBe(true);
    });

    it("does not let a '### Runtime design' in the PR description draft satisfy the PRD check", () => {
      const plan =
        CONFORMING_PLAN.replace(/### Runtime design\n\nnone[^\n]*\n/, "") +
        "\n### Runtime design\n\nnone — draft only\n";
      expect(rdMisses(plan).some((m) => m.includes("missing"))).toBe(true);
    });

    it("names a miss when the body is empty", () => {
      const plan = CONFORMING_PLAN.replace(RD_NONE, "$1<!-- placeholder -->\n");
      expect(rdMisses(plan).some((m) => m.includes("is empty"))).toBe(true);
    });

    it("names a miss for a bare 'none' with no reason", () => {
      const plan = CONFORMING_PLAN.replace(RD_NONE, "$1none\n");
      expect(rdMisses(plan).some((m) => m.includes("no reason"))).toBe(true);
    });

    it("names a miss for a spec with no table row", () => {
      const plan = CONFORMING_PLAN.replace(
        RD_NONE,
        "$1Queue it.\n\n**Proportionality:** none\n",
      );
      expect(rdMisses(plan).some((m) => m.includes("table row"))).toBe(true);
    });

    it("names a miss for a spec with no '**Proportionality:**' line", () => {
      const plan = CONFORMING_PLAN.replace(RD_NONE, `$1${SPEC}`);
      expect(rdMisses(plan).some((m) => m.includes("Proportionality"))).toBe(
        true,
      );
    });

    it("names the interactive-budget miss for an inline row with a ~65 s p99", () => {
      const spec = SPEC.replace(
        "| export | ~40 ms | inline — ~40 ms, timeout 2 s |",
        "| export | ~65 s | inline, five-way fan-out |",
      );
      const plan = CONFORMING_PLAN.replace(
        RD_NONE,
        `$1${spec}\n**Proportionality:** none\n`,
      );
      expect(
        lintPlan(plan).misses.some((m) => m.includes("interactive budget")),
      ).toBe(true);
    });

    it("accepts a spec table with a Proportionality line", () => {
      const plan = CONFORMING_PLAN.replace(
        RD_NONE,
        `$1${SPEC}\n**Proportionality:** no queue — single-row read\n`,
      );
      expect(rdMisses(plan)).toEqual([]);
    });

    it("names a 'none' whose task Files name a runtime path", () => {
      const plan = CONFORMING_PLAN.replace(
        "create src/ExportButton.svelte",
        "create src/api/reports.ts",
      );
      expect(rdMisses(plan).some((m) => m.includes("runtime path"))).toBe(true);
    });

    it("accepts a runtime-path 'none' whose reason says refactor-only", () => {
      const plan = CONFORMING_PLAN.replace(
        "create src/ExportButton.svelte",
        "create src/api/reports.ts",
      ).replace(RD_NONE, "$1none — refactor-only, no behaviour change\n");
      expect(rdMisses(plan)).toEqual([]);
    });

    it("names a 'none' while '## Instrumentation' is not none", () => {
      const plan = CONFORMING_PLAN.replace(
        /(## Instrumentation\n\n)none[^\n]*\n/,
        "$1| Metric | Instrument |\n| --- | --- |\n| a.b | Histogram |\n\n**Attributes:** reuses registered\n",
      );
      expect(rdMisses(plan).some((m) => m.includes("metrics spec"))).toBe(true);
    });

    it("does not swallow a following '###' subsection inside Architecture Decisions", () => {
      const plan = CONFORMING_PLAN.replace(
        RD_NONE,
        `$1${SPEC}\n### Other notes\n\n**Proportionality:** hidden below another heading\n`,
      );
      expect(rdMisses(plan).some((m) => m.includes("Proportionality"))).toBe(
        true,
      );
    });
  });

  it("does not miss a justified 'nothing' Cut list", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses.some((m) => m.includes("no justification"))).toBe(false);
  });

  it("names a miss when '# Task breakdown' is absent", () => {
    const plan = CONFORMING_PLAN.replace("# Task breakdown\n\n", "");
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Task breakdown"))).toBe(true);
  });

  it("names a miss when a task lacks a '- **Contract:**' block", () => {
    const plan = CONFORMING_PLAN.replace(
      /- \*\*Contract:\*\*[\s\S]*?(?=- \*\*Acceptance criteria:\*\*)/,
      "",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("Task 1") && m.includes("Contract")),
    ).toBe(true);
  });

  it("never throws on malformed markdown", () => {
    expect(() => lintPlan("not markdown at all {{{")).not.toThrow();
    expect(() => lintPlan("")).not.toThrow();
  });
});

describe("lintPlan — Contract sub-structure advisory", () => {
  it("names both sub-structure misses for a hollow Contract block", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Contract:**\n  - **Files:** create src/ExportButton.svelte\n  - **Interfaces:** none\n  - **Call-site edits:** none\n",
      "- **Contract:** see description\n",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("Task 1") && m.includes("'- **Files:**'")),
    ).toBe(true);
    expect(
      misses.some(
        (m) => m.includes("Task 1") && m.includes("no surgical sub-bullet"),
      ),
    ).toBe(true);
  });

  it("names only the second-sub-bullet miss for a Files-only Contract block", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Contract:**\n  - **Files:** create src/ExportButton.svelte\n  - **Interfaces:** none\n  - **Call-site edits:** none\n",
      "- **Contract:**\n  - **Files:** create src/ExportButton.svelte\n",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("Task 1") && m.includes("'- **Files:**'")),
    ).toBe(false);
    expect(
      misses.some(
        (m) => m.includes("Task 1") && m.includes("no surgical sub-bullet"),
      ),
    ).toBe(true);
  });

  it("names no contract misses for a conforming Files+Interfaces+Call-site block", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses.some((m) => m.includes("Contract block"))).toBe(false);
  });

  it("names no contract misses for a conforming config-form block with a non-Interfaces label", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Contract:**\n  - **Files:** create src/ExportButton.svelte\n  - **Interfaces:** none\n  - **Call-site edits:** none\n",
      "- **Contract:**\n  - **Files:** update config.yaml\n  - **Keys:** add `export.enabled`\n",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Contract block"))).toBe(false);
  });

  it("warns (advisory) when acceptance criteria has no backtick-quoted command", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Acceptance criteria:** `npm run test -- ExportButton`",
      "- **Acceptance criteria:** looks right",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.startsWith("warn:") && m.includes("acceptance criteria"),
      ),
    ).toBe(true);
  });

  it("does not warn when acceptance criteria has a backtick-quoted command", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(
      misses.some((m) => m.includes("acceptance criteria has no backtick")),
    ).toBe(false);
  });

  it("does not warn when the acceptance command is on a continuation line", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Acceptance criteria:** `npm run test -- ExportButton`",
      "- **Acceptance criteria:**\n  - `npm run test -- ExportButton` passes",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("acceptance criteria has no backtick")),
    ).toBe(false);
  });

  it("does not fire a Contract-sub-bullet miss when the Contract block runs to end-of-body", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Acceptance criteria:** `npm run test -- ExportButton`\n",
      "",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Contract block"))).toBe(false);
  });

  it("does not warn on missing acceptance criteria when the bullet is absent entirely", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Acceptance criteria:** `npm run test -- ExportButton`\n",
      "",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("acceptance criteria"))).toBe(false);
  });

  it("attributes Contract sub-structure misses to the right task in a multi-task plan", () => {
    const plan = CONFORMING_PLAN.replace(
      "# PR description draft",
      `### Task 2: Wire up the export endpoint

- **Skill:** \`node\`
- **Description:** Add the endpoint.
- **Inputs:** none
- **Outputs:** an endpoint
- **Contract:** see description
- **Acceptance criteria:** looks right

# PR description draft`,
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("Task 2") && m.includes("'- **Files:**'")),
    ).toBe(true);
    expect(
      misses.some((m) => m.includes("Task 1") && m.includes("Contract block")),
    ).toBe(false);
  });
});

describe("lintPlan — Candidate follow-up issues ranking table", () => {
  it("never fires when the section is absent", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses.some((m) => m.includes("candidate ranking table"))).toBe(
      false,
    );
  });

  it("misses 'missing candidate ranking table' when items exist with no table", () => {
    const plan =
      CONFORMING_PLAN +
      "\n# Candidate follow-up issues\n\n- [ ] Some idea — one-line body\n";
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("missing candidate ranking table")),
    ).toBe(true);
  });

  it("misses missing-Relation-column when the table lacks that column", () => {
    const plan =
      CONFORMING_PLAN +
      "\n# Candidate follow-up issues\n\n" +
      "| Candidate | Value | Complexity | Rationale | Pull into this pipeline? |\n" +
      "| --- | --- | --- | --- | --- |\n" +
      "| Some idea | High | Trivial | worth it | No |\n\n" +
      "- [ ] Some idea — one-line body\n";
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Relation to current request"))).toBe(
      true,
    );
  });

  it("no misses when a six-column table is present with the section", () => {
    const plan =
      CONFORMING_PLAN +
      "\n# Candidate follow-up issues\n\n" +
      "| Candidate | Value | Complexity | Rationale | Relation to current request | Pull into this pipeline? |\n" +
      "| --- | --- | --- | --- | --- | --- |\n" +
      "| Some idea | High | Trivial | worth it | close | No |\n\n" +
      "- [ ] Some idea — one-line body\n";
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("candidate ranking table"))).toBe(
      false,
    );
  });

  it("never fires when the section is present but empty (no checkbox items)", () => {
    const plan =
      CONFORMING_PLAN + "\n# Candidate follow-up issues\n\nprose only.\n";
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("candidate ranking table"))).toBe(
      false,
    );
  });
});

describe("lintPlan — Prompt interpretation / Recommended path", () => {
  it("does not check Recommended path when '## Prompt interpretation' is absent", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses.some((m) => m.includes("Prompt interpretation"))).toBe(false);
  });

  it("names a miss when '## Prompt interpretation' is present but has no parseable Recommended path", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Prompt interpretation\n\n- **Reading of prescribed methods:** exhaustive\n";
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Prompt interpretation"))).toBe(true);
  });

  it("passes when '## Prompt interpretation' carries a valid one-line Recommended path", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Prompt interpretation\n\n- **Recommended path:** methods plausibly reach target\n";
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Prompt interpretation"))).toBe(false);
  });
});

describe("lintPlan — Method selection", () => {
  it("does not check Method selection when the heading is absent", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses.some((m) => m.includes("Method selection"))).toBe(false);
  });

  it("passes on a well-formed section (verdict + chosen method + quoted judge lines)", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Method selection\n\n" +
      "- **User's method:** a Task-tool judge sub-agent\n" +
      '- **Judge A (Gemini 3.1 Pro (High)):** "Add a supervisor-side blind survey before discovery drafts a plan." — a fan-out over two pinned judges\n' +
      '- **Judge B (Claude Opus 5.5 (High)):** "Run two model-pinned judges over a goal-only brief." — converges with judge A\n' +
      "- **Survey verdict:** converge-against\n" +
      "- **Chosen method:** blind survey — both judges independently converged away from the user's proposed method\n";
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Method selection"))).toBe(false);
  });

  it("names a miss when the verdict line is missing", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Method selection\n\n" +
      '- **Judge A (Gemini 3.1 Pro (High)):** "Add a blind survey." — recommendation\n' +
      "- **Chosen method:** blind survey — rationale\n";
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Method selection") && m.includes("Survey verdict"),
      ),
    ).toBe(true);
  });

  it("names a miss when the verdict is misspelled", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Method selection\n\n" +
      "- **Survey verdict:** converge-againstt\n" +
      "- **Chosen method:** blind survey — rationale\n";
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Method selection") && m.includes("Survey verdict"),
      ),
    ).toBe(true);
  });

  it("names a miss naming the judge when a non-skipped judge line has no quoted excerpt", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Method selection\n\n" +
      "- **Survey verdict:** split\n" +
      "- **Judge A (Gemini 3.1 Pro (High)):** a blind survey with no quoted excerpt\n" +
      "- **Chosen method:** blind survey — rationale\n";
    const { misses } = lintPlan(plan);
    const miss = misses.find(
      (m) => m.includes("Method selection") && m.includes("Judge A"),
    );
    expect(miss).toBeDefined();
  });

  it("does not require a quoted excerpt on a skipped judge line", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Method selection\n\n" +
      "- **Survey verdict:** split\n" +
      "- **Judge A (Gemini 3.1 Pro (High)):** skipped: agy-timeout\n" +
      '- **Judge B (Claude Opus 5.5 (High)):** "Run two model-pinned judges." — recommendation\n' +
      "- **Chosen method:** blind survey — rationale\n";
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Judge A"))).toBe(false);
  });

  it("names a miss when '- **Chosen method:**' is missing", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Method selection\n\n" +
      "- **Survey verdict:** converge-with\n" +
      '- **Judge A (Gemini 3.1 Pro (High)):** "Add a blind survey." — recommendation\n';
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Method selection") && m.includes("Chosen method"),
      ),
    ).toBe(true);
  });

  it("names a miss when the section has a verdict + chosen method but zero Judge A/Judge B lines (the audit trail is the whole point of the section)", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Method selection\n\n" +
      "- **Survey verdict:** converge-against\n" +
      "- **Chosen method:** blind survey — rationale\n";
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) => m.includes("Method selection") && m.includes("Judge A"),
      ),
    ).toBe(true);
    expect(
      misses.some(
        (m) => m.includes("Method selection") && m.includes("Judge B"),
      ),
    ).toBe(true);
  });

  it("an absent heading without opts.surveyRan is still silent (unchanged default)", () => {
    const { misses } = lintPlan(CONFORMING_PLAN, { surveyRan: false });
    expect(misses.some((m) => m.includes("Method selection"))).toBe(false);
  });

  it("an absent heading WITH surveyRan:true is a named miss", () => {
    const { misses } = lintPlan(CONFORMING_PLAN, { surveyRan: true });
    expect(
      misses.some(
        (m) => m.includes("survey ran") && m.includes("Method selection"),
      ),
    ).toBe(true);
  });

  it("a present, well-formed section with surveyRan:true still names no miss", () => {
    const plan =
      CONFORMING_PLAN +
      "\n## Method selection\n\n" +
      '- **Judge A (Gemini 3.1 Pro (High)):** "Add a supervisor-side blind survey before discovery drafts a plan." — a fan-out over two pinned judges\n' +
      '- **Judge B (Claude Opus 5.5 (High)):** "Run two model-pinned judges over a goal-only brief." — converges with judge A\n' +
      "- **Survey verdict:** converge-against\n" +
      "- **Chosen method:** blind survey — both judges independently converged away from the user's proposed method\n";
    const { misses } = lintPlan(plan, { surveyRan: true });
    expect(misses.some((m) => m.includes("Method selection"))).toBe(false);
  });
});

// The exact substring CONFORMING_PLAN carries for its `## Request vetting`
// section — kept as its own constant so per-test variants can `.replace()`
// it wholesale without hand-duplicating the fixture prose.
// The two labelled lines whose soft-wrap / word-floor behaviour the tests below
// vary; kept as constants so a fixture reword does not silently no-op a `.replace()`.
const CASE_AGAINST_LINE =
  "- **Case against:** Adding an export button before a second consumer asks for it risks premature scope; the existing widget list view already exposes the same data via manual copy-paste today. [anchor: bin/flow-plan-lint.ts]";
const SOURCES_LINE_FIXTURE =
  "- **Sources:** no outside source: fixture plan, no research pass ran.";

const VETTING_BLOCK = `## Request vetting

- **Hypothesis:** A one-click CSV export button is the smallest change that resolves the request.
- **Case against:** Adding an export button before a second consumer asks for it risks premature scope; the existing widget list view already exposes the same data via manual copy-paste today. [anchor: bin/flow-plan-lint.ts]
- **Sources:** no outside source: fixture plan, no research pass ran.
- **Verdict:** adopt`;

/** Build a `## Request vetting` section body with exactly `totalLines`
 * non-blank body lines (Hypothesis + Case against + Sources + Verdict,
 * padded with top-level filler bullets to reach the target). */
function buildVettingBody(totalLines: number): string {
  const fillerCount = Math.max(totalLines - 4, 0);
  const fillerLines = Array.from(
    { length: fillerCount },
    (_, i) => `- **Extra ${i}:** filler detail line number ${i}.`,
  );
  const lines = [
    "- **Hypothesis:** A one-click CSV export button is the smallest change that resolves the request.",
    "- **Case against:** Adding an export button before a second consumer asks for it risks premature scope; the existing widget list view already exposes the same data via manual copy-paste today. [anchor: bin/flow-plan-lint.ts]",
    "- **Sources:** no outside source: fixture plan, no research pass ran.",
    ...fillerLines,
    "- **Verdict:** adopt",
  ];
  return "## Request vetting\n\n" + lines.join("\n");
}

const ASSESSMENT_BLOCK = `## Existing-code assessment

none — no existing surface touched`;

function withAssessment(body: string): string {
  return CONFORMING_PLAN.replace(
    ASSESSMENT_BLOCK,
    `## Existing-code assessment\n\n${body}`,
  );
}

const assessmentMisses = (plan: string) =>
  lintPlan(plan).misses.filter((m) => m.includes("Existing-code assessment"));

describe("lintPlan — Existing-code assessment", () => {
  it("is clean on the conforming fixture", () => {
    expect(assessmentMisses(CONFORMING_PLAN)).toEqual([]);
  });

  it("names a miss when the heading is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Existing-code assessment");
    expect(assessmentMisses(plan)).toHaveLength(1);
    expect(assessmentMisses(plan)[0]).toContain(
      "missing '## Existing-code assessment' heading",
    );
  });

  it("passes a keep-only body", () => {
    const plan = withAssessment(
      "- **bin/foo.ts:** keep — shape fits, extend in place.",
    );
    expect(assessmentMisses(plan)).toEqual([]);
  });

  it("passes an anchored rewrite", () => {
    const plan = withAssessment(
      "- **bin/foo.ts:** rewrite — stacked workarounds. [anchor: bin/flow-plan-lint.ts]",
    );
    expect(assessmentMisses(plan)).toEqual([]);
  });

  it("names a miss for an unanchored rewrite", () => {
    const plan = withAssessment(
      "- **bin/foo.ts:** rewrite — stacked workarounds.",
    );
    expect(assessmentMisses(plan)[0]).toContain("has no [anchor:");
  });

  it("names a miss for a verdict outside the closed enum", () => {
    const plan = withAssessment("- **bin/foo.ts:** refactor — messy.");
    expect(assessmentMisses(plan)[0]).toContain("keep | simplify | rewrite");
  });

  it("names a miss for a .flow-tmp anchor", () => {
    const plan = withAssessment(
      "- **bin/foo.ts:** simplify — cleanup. [anchor: .flow-tmp/scout.md]",
    );
    expect(assessmentMisses(plan)[0]).toContain(".flow-tmp/");
  });

  it("names a miss when the body has neither none nor a bullet", () => {
    expect(assessmentMisses(withAssessment("Some prose."))).toHaveLength(1);
  });

  it("names a miss when the section precedes '## Request vetting'", () => {
    const moved = withoutSection(
      CONFORMING_PLAN,
      "## Existing-code assessment",
    ).replace(
      "## Request vetting",
      `${ASSESSMENT_BLOCK}\n\n## Request vetting`,
    );
    expect(assessmentMisses(moved)[0]).toContain("must precede");
  });
});

describe("lintPlan — Request vetting", () => {
  it("returns zero misses for the conforming fixture section", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses.some((m) => m.includes("Request vetting"))).toBe(false);
  });

  it("names a miss when the '## Request vetting' heading is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Request vetting");
    const { misses } = lintPlan(plan);
    expect(
      misses.includes(
        "missing '## Request vetting' heading — every plan must argue against the request before adopting it",
      ),
    ).toBe(true);
  });

  it("names a miss when the verdict is off-enum", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Verdict:** adopt",
      "- **Verdict:** adopt with conditions",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) =>
          m.includes(
            "'## Request vetting' has no exact-match '- **Verdict:**",
          ) && m.includes("(got 'adopt with conditions')"),
      ),
    ).toBe(true);
  });

  it("passes at exactly the 12-non-blank-line ceiling", () => {
    const plan = CONFORMING_PLAN.replace(VETTING_BLOCK, buildVettingBody(12));
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("non-blank lines"))).toBe(false);
  });

  it("names a miss at 13 lines, one over the ceiling", () => {
    const plan = CONFORMING_PLAN.replace(VETTING_BLOCK, buildVettingBody(13));
    const { misses } = lintPlan(plan);
    expect(
      misses.includes(
        "'## Request vetting' is 13 non-blank lines (ceiling: 12) — trim it",
      ),
    ).toBe(true);
  });

  it("a '- **Cross-model case against:**' line is exempt from the 12-line ceiling", () => {
    const body =
      buildVettingBody(12) +
      "\n- **Cross-model case against:** a reviewer's finding appended post-hoc.";
    const plan = CONFORMING_PLAN.replace(VETTING_BLOCK, body);
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("non-blank lines"))).toBe(false);
  });

  it("names a miss when the case against cites no [anchor: …] or URL", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Case against:** Adding an export button before a second consumer asks for it risks premature scope; the existing widget list view already exposes the same data via manual copy-paste today. [anchor: bin/flow-plan-lint.ts]",
      "- **Case against:** Adding an export button before a second consumer asks for it risks premature scope with no outside grounding cited anywhere in this line at all.",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.includes(
        "'## Request vetting' case against cites no [anchor: …] or URL — an ungrounded case is same-model self-critique",
      ),
    ).toBe(true);
  });

  it("counts a soft-wrapped continuation line as part of the case against, so a wrapped anchor is not a false miss", () => {
    const plan = CONFORMING_PLAN.replace(
      CASE_AGAINST_LINE,
      "- **Case against:** Adding an export button before a second consumer asks for it risks premature scope; the existing widget list view already exposes the same data via manual copy-paste today.\n  [anchor: bin/flow-plan-lint.ts]",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("cites no [anchor:"))).toBe(false);
    expect(misses.some((m) => m.includes("under 15 words"))).toBe(false);
  });

  it("counts a soft-wrapped Sources continuation line, so a wrapped URL is not a false miss", () => {
    const plan = CONFORMING_PLAN.replace(
      SOURCES_LINE_FIXTURE,
      "- **Sources:**\n  https://example.com/research",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Sources"))).toBe(false);
  });

  it("passes at exactly 15 words and misses at 14 — the word floor's boundary", () => {
    // Token count includes the two `[anchor: …]` tokens, matching the
    // implementation's `caseAgainstBlock.split(/\s+/)` counting.
    const fifteen =
      "- **Case against:** Adding this button before another consumer asks risks premature scope and extra maintenance [anchor: bin/flow-plan-lint.ts]";
    const fourteen =
      "- **Case against:** Adding this button before another consumer asks risks premature scope and maintenance [anchor: bin/flow-plan-lint.ts]";
    expect(
      lintPlan(CONFORMING_PLAN.replace(CASE_AGAINST_LINE, fifteen)).misses.some(
        (m) => m.includes("under 15 words"),
      ),
    ).toBe(false);
    expect(
      lintPlan(
        CONFORMING_PLAN.replace(CASE_AGAINST_LINE, fourteen),
      ).misses.some((m) => m.includes("under 15 words")),
    ).toBe(true);
  });

  it("names a miss when the case against is under 15 words even with an anchor", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Case against:** Adding an export button before a second consumer asks for it risks premature scope; the existing widget list view already exposes the same data via manual copy-paste today. [anchor: bin/flow-plan-lint.ts]",
      "- **Case against:** Premature scope. [anchor: bin/flow-plan-lint.ts]",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("under 15 words"))).toBe(true);
  });

  it("names a miss when the Sources line carries neither a URL nor 'no outside source:'", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Sources:** no outside source: fixture plan, no research pass ran.",
      "- **Sources:** internal review only.",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.includes("no '- **Sources:**' line carrying a URL")),
    ).toBe(true);
  });

  it("passes when the Sources line carries a URL instead of the literal marker", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Sources:** no outside source: fixture plan, no research pass ran.",
      "- **Sources:** https://example.com/research",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Sources"))).toBe(false);
  });

  it("names a miss when a non-adopt verdict has no '## Decision analysis' fork", () => {
    const plan = CONFORMING_PLAN.replace(
      "- **Verdict:** adopt",
      "- **Verdict:** push back: do nothing",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.includes(
        "'## Request vetting' verdict is 'push back' but plan.md has no '## Decision analysis' fork",
      ),
    ).toBe(true);
  });

  it("no fork miss when a non-adopt verdict has a '## Decision analysis' heading", () => {
    const plan =
      CONFORMING_PLAN.replace(
        "- **Verdict:** adopt",
        "- **Verdict:** push back: do nothing",
      ) + "\n## Decision analysis\n\nSome analysis.\n";
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("Decision analysis' fork"))).toBe(
      false,
    );
  });

  it("names a miss when '## Decision analysis' precedes '## Request vetting'", () => {
    const plan = `# PRD

# X

**Goal:** x.

## Decision analysis

fork content

## Request vetting

- **Hypothesis:** h.
- **Case against:** case with anchor and enough words to clear the fifteen word floor for this check. [anchor: bin/flow-plan-lint.ts]
- **Sources:** no outside source: none.
- **Verdict:** adopt
`;
    const { misses } = lintPlan(plan);
    expect(
      misses.includes(
        "'## Request vetting' must precede '## Decision analysis' — the argument against the request comes before its resolution fork",
      ),
    ).toBe(true);
  });
});

describe(lintDesign, () => {
  it("runs ONLY the vetting check — a design missing the section gets exactly one miss", () => {
    const { misses } = lintDesign(
      "# Epic design\n\nSome prose with no Request vetting section, and no Goal/Contract/Cut-list sections either.\n",
    );
    expect(misses).toEqual([
      "missing '## Request vetting' heading — every plan must argue against the request before adopting it",
    ]);
  });

  it("passes on a conforming '## Request vetting' section with no other checks firing", () => {
    const design = `# Epic design\n\n${VETTING_BLOCK}\n`;
    const { misses } = lintDesign(design);
    expect(misses).toEqual([]);
  });
});

describe("lintPlan — Goal-line length advisory", () => {
  it("warns (advisory) when the Goal line exceeds 30 words", () => {
    const longGoal = Array.from({ length: 35 }, (_, i) => `word${i}`).join(" ");
    const plan = CONFORMING_PLAN.replace(
      "**Goal:** Let users export a widget to CSV in one click.",
      `**Goal:** ${longGoal}`,
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some((m) => m.startsWith("warn:") && m.includes("Goal")),
    ).toBe(true);
  });

  it("does not warn when the Goal line is <=30 words", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses.some((m) => m.includes("advisory bound"))).toBe(false);
  });
});

describe("lintPlan — Open Questions resolution", () => {
  it("passes when an unchecked entry carries a Recommended marker on a nested sub-bullet", () => {
    const { misses } = lintPlan(CONFORMING_PLAN);
    expect(misses.some((m) => m.includes("resolution-first"))).toBe(false);
  });

  it("names a miss when an unchecked entry lacks both markers", () => {
    const plan = CONFORMING_PLAN.replace(
      '- [ ] [Is CSV the only export format needed? — a second format adds a task]\n  - **Stakes:** system — a second format adds a task and a schema change if missed\n  - **Recommended:** CSV only — the request names CSV and no other consumer exists. [confidence: high] [anchor: user: "just CSV for now"]',
      "- [ ] Should exports be paginated?",
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) =>
          m.includes("resolution-first") &&
          m.includes("Should exports be paginated?"),
      ),
    ).toBe(true);
  });

  it("exits 1 via the CLI when an entry lacks both markers", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "flow-plan-lint-oq-"));
    try {
      const planPath = path.join(dir, "plan.md");
      writeFileSync(
        planPath,
        CONFORMING_PLAN.replace(
          '  - **Recommended:** CSV only — the request names CSV and no other consumer exists. [confidence: high] [anchor: user: "just CSV for now"]\n',
          "",
        ),
      );
      expect(run(["--plan-md-file", planPath])).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exempts checked '- [x]' entries", () => {
    const plan = CONFORMING_PLAN.replace(
      "## Open Questions\n",
      "## Open Questions\n\n- [x] Resolved: format is CSV (decision note).\n",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("resolution-first"))).toBe(false);
  });

  it("exempts uppercase checked '- [X]' entries", () => {
    const plan = CONFORMING_PLAN.replace(
      "## Open Questions\n",
      "## Open Questions\n\n- [X] Resolved: format is CSV (decision note).\n",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("resolution-first"))).toBe(false);
  });

  it("flags an unchecked entry followed by a resolved top-level entry (block-boundary slicing)", () => {
    const plan = CONFORMING_PLAN.replace(
      '- [ ] [Is CSV the only export format needed? — a second format adds a task]\n  - **Stakes:** system — a second format adds a task and a schema change if missed\n  - **Recommended:** CSV only — the request names CSV and no other consumer exists. [confidence: high] [anchor: user: "just CSV for now"]',
      "- [ ] Should exports be paginated?\n" +
        "- [ ] [Is CSV the only export format needed? — a second format adds a task]\n" +
        "  - **Stakes:** system — a second format adds a task and a schema change if missed\n" +
        '  - **Recommended:** CSV only — the request names CSV and no other consumer exists. [confidence: high] [anchor: user: "just CSV for now"]',
    );
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) =>
          m.includes("resolution-first") &&
          m.includes("Should exports be paginated?"),
      ),
    ).toBe(true);
    expect(
      misses.some(
        (m) =>
          m.includes("resolution-first") &&
          m.includes("Is CSV the only export format needed?"),
      ),
    ).toBe(false);
  });

  it("does not fire when the '## Open Questions' heading is absent", () => {
    const plan = withoutSection(CONFORMING_PLAN, "## Open Questions");
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("resolution-first"))).toBe(false);
  });

  it("passes when the '**Recommended:**' marker sits on the entry's own line", () => {
    const plan = CONFORMING_PLAN.replace(
      '- [ ] [Is CSV the only export format needed? — a second format adds a task]\n  - **Stakes:** system — a second format adds a task and a schema change if missed\n  - **Recommended:** CSV only — the request names CSV and no other consumer exists. [confidence: high] [anchor: user: "just CSV for now"]',
      "- [ ] Should exports be paginated? **Recommended:** no — out of scope.",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("resolution-first"))).toBe(false);
  });

  it("truncates a long entry line to 60 characters in the miss message", () => {
    const longLine =
      "Should this extremely long open question line get truncated in the miss message for readability purposes?";
    const plan = CONFORMING_PLAN.replace(
      '- [ ] [Is CSV the only export format needed? — a second format adds a task]\n  - **Stakes:** system — a second format adds a task and a schema change if missed\n  - **Recommended:** CSV only — the request names CSV and no other consumer exists. [confidence: high] [anchor: user: "just CSV for now"]',
      `- [ ] ${longLine}`,
    );
    const { misses } = lintPlan(plan);
    const miss = misses.find((m) => m.includes("resolution-first"));
    expect(miss).toBeDefined();
    expect(miss).toContain(`'${`- [ ] ${longLine}`.slice(0, 60)}'`);
    expect(miss).not.toContain(longLine.slice(60));
  });

  it("accepts a '**Needs user input:**' escape in place of a recommendation", () => {
    const plan = CONFORMING_PLAN.replace(
      '  - **Recommended:** CSV only — the request names CSV and no other consumer exists. [confidence: high] [anchor: user: "just CSV for now"]',
      "  - **Needs user input:** user-held preference on export format.",
    );
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.includes("resolution-first"))).toBe(false);
  });
});

describe("lintPlan — confidence + stakes markers", () => {
  function oqPlan(entry: string): string {
    return `## Open Questions\n\n${entry}\n`;
  }

  function daPlan(verdictLine: string): string {
    return `## Decision analysis\n\n${verdictLine}\n\n## Recommendation\n\n**Proceed** — fine. [confidence: high] [anchor: user: "ok"]\n`;
  }

  it("names a miss when the Recommended line has no confidence tag", () => {
    const { misses } = lintPlan(
      oqPlan(
        '- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [anchor: user: "quote"]',
      ),
    );
    expect(misses.some((m) => m.startsWith("confidence-missing"))).toBe(true);
  });

  it("does not false-positive when a soft-wrapped Recommended entry carries the tag pair on its last line (example-prd.md's shape)", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [ ] Should share links have an expiration date? — redirect adds a nullable\n" +
          "      `expires_at` column + an expiry check to Task 1's RPC, no other task changes\n" +
          "  - **Stakes:** system — an unrevocable, non-expiring link is a standing data-exposure\n" +
          "    surface if the default is wrong\n" +
          "  - **Recommended:** no expiration for v1, but the schema accommodates adding\n" +
          "    `expires_at` later — the existing `is_active` toggle (see Architecture Decisions)\n" +
          "    already gives O(1) revocation, so an expiry column is additive, not a redesign\n" +
          '    [confidence: high] [anchor: user: "see architecture decisions"]',
      ),
    );
    expect(
      misses.some(
        (m) =>
          m.startsWith("confidence-missing") ||
          m.startsWith("anchor-missing-tag"),
      ),
    ).toBe(false);
  });

  it("ends the last Open Question entry at a following '### Product critique (blind)' heading", () => {
    const plan =
      oqPlan(
        '- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: high] [anchor: user: "quote"]\n\n### Product critique (blind)\n\n- P1 [accepted] — the wait only helps repos that declare dependencies.\n- P2 [overridden] — the deferred pause stays deferred.',
      ) + "\n## Decision analysis\n\nNone.\n";
    const { misses } = lintPlan(plan);
    expect(
      misses.some(
        (m) =>
          m.startsWith("anchor-missing-tag") ||
          m.startsWith("confidence-missing") ||
          m.includes("resolution-first"),
      ),
    ).toBe(false);
  });

  it("does not false-positive when a soft-wrapped '## Recommendation' verdict carries the tag pair on a later line (example-prd.md's shape)", () => {
    const plan =
      "## Recommendation\n\n" +
      "**Proceed** — clear user value with a self-contained, low-risk scope; the read-only viewer\n" +
      "follows the existing domain-module and route patterns, and the open questions are deferrable\n" +
      'to v1+. [confidence: medium] [anchor: user: "ok"]\n';
    const { misses } = lintPlan(plan);
    expect(misses.some((m) => m.startsWith("verdict-confidence-missing"))).toBe(
      false,
    );
  });

  it("the shipped example-prd.md's '## Existing-code assessment' passes its own check (drift pin)", () => {
    const { misses } = lintPlan(readFileSync(EXAMPLE_PRD_PATH, "utf8"), {
      planMdFile: EXAMPLE_PRD_PATH,
    });
    expect(
      misses.filter((m) => m.includes("Existing-code assessment")),
    ).toEqual([]);
  });

  it("a malformed bullet next to a valid one is reported, not skipped", () => {
    const base = readFileSync(EXAMPLE_PRD_PATH, "utf8");
    const start = base.indexOf("## Existing-code assessment");
    const end = base.indexOf("\n## ", start + 5);
    const plan =
      base.slice(0, start) +
      "## Existing-code assessment\n\n- **bin/foo.ts:** keep — fits.\n- **bin/bar.ts**: keep — bad colon.\n" +
      base.slice(end);
    const { misses } = lintPlan(plan, { planMdFile: EXAMPLE_PRD_PATH });
    expect(misses.some((m) => m.includes("is malformed"))).toBe(true);
  });

  it("the shipped example-prd.md's '## Open Questions' and '## Recommendation' sections never trip the soft-wrap checks (drift pin)", () => {
    const planText = readFileSync(EXAMPLE_PRD_PATH, "utf8");
    const oqStart = planText.indexOf("## Open Questions");
    const altStart = planText.indexOf("## Alternatives considered");
    const recStart = planText.indexOf("## Recommendation");
    const planRisksStart = planText.indexOf("## Plan risks");
    expect(oqStart).toBeGreaterThanOrEqual(0);
    expect(altStart).toBeGreaterThan(oqStart);
    expect(recStart).toBeGreaterThan(altStart);
    expect(planRisksStart).toBeGreaterThan(recStart);
    const snippet =
      planText.slice(oqStart, altStart) +
      "\n" +
      planText.slice(recStart, planRisksStart);
    const { misses } = lintPlan(snippet, { planMdFile: EXAMPLE_PRD_PATH });
    expect(
      misses.filter(
        (m) =>
          m.startsWith("confidence-missing") ||
          m.startsWith("anchor-missing-tag") ||
          m.startsWith("verdict-confidence-missing"),
      ),
    ).toEqual([]);
  });

  it("names a miss when the Recommended line has a confidence tag but no anchor tag, without the 'must END the line' wording", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: high]",
      ),
    );
    const anchorMiss = misses.find((m) => m.startsWith("anchor-missing-tag"));
    expect(anchorMiss).toBeDefined();
    expect(anchorMiss).not.toContain("must END the line");
  });

  it("names anchor-missing for a 'high' entry whose file path does not exist", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "flow-plan-lint-anchor-"));
    try {
      spawnSync("git", ["init", "-q"], { cwd: dir });
      const planPath = path.join(dir, "plan.md");
      const plan = oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: high] [anchor: does/not/exist.ts:1]",
      );
      writeFileSync(planPath, plan);
      const { misses } = lintPlan(plan, { planMdFile: planPath });
      expect(misses.some((m) => m.startsWith("anchor-missing:"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has no miss for a 'high' entry whose file path exists", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "flow-plan-lint-anchor-"));
    try {
      spawnSync("git", ["init", "-q"], { cwd: dir });
      writeFileSync(path.join(dir, "real.ts"), "export {};\n");
      const planPath = path.join(dir, "plan.md");
      const plan = oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: high] [anchor: real.ts:1]",
      );
      writeFileSync(planPath, plan);
      const { misses } = lintPlan(plan, { planMdFile: planPath });
      expect(
        misses.some(
          (m) =>
            m.startsWith("anchor-missing") || m.startsWith("high-anchor-form"),
        ),
      ).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has no miss for a 'high' entry with a user-quote anchor", () => {
    const { misses } = lintPlan(
      oqPlan(
        '- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: high] [anchor: user: "just do it"]',
      ),
    );
    expect(
      misses.some(
        (m) =>
          m.startsWith("anchor-missing") || m.startsWith("high-anchor-form"),
      ),
    ).toBe(false);
  });

  it("names high-anchor-form for a 'high' entry whose anchor is a weighing or inference form", () => {
    for (const anchor of [
      "weighing: risk — feels safe",
      "inference — rises to medium if a precedent surfaces",
    ]) {
      const { misses } = lintPlan(
        oqPlan(
          `- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: high] [anchor: ${anchor}]`,
        ),
      );
      expect(misses.some((m) => m.startsWith("high-anchor-form"))).toBe(true);
    }
  });

  it("does not false-positive when the rationale mentions the tag syntax mid-line and ends with a real tag pair", () => {
    const { misses } = lintPlan(
      oqPlan(
        '- [ ] Q?\n  - **Stakes:** system — d\n  - **Recommended:** yes — write it as `[confidence: <level>] [anchor: <ref>]` per the rubric. [confidence: high] [anchor: user: "ok"]',
      ),
    );
    expect(
      misses.some(
        (m) =>
          m.startsWith("confidence-missing") ||
          m.startsWith("anchor-missing-tag"),
      ),
    ).toBe(false);
  });

  it("names confidence-missing when the Recommended line carries two confidence tags", () => {
    const { misses } = lintPlan(
      oqPlan(
        '- [ ] Q?\n  - **Stakes:** system — d\n  - **Recommended:** yes [confidence: medium] — because. [confidence: high] [anchor: user: "ok"]',
      ),
    );
    expect(
      misses.some(
        (m) =>
          m.startsWith("confidence-missing") && m.includes("more than one"),
      ),
    ).toBe(true);
  });

  it("names medium-anchor-form for a 'medium' entry with a bare path", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: medium] [anchor: bin/flow-plan-lint.ts:1]",
      ),
    );
    expect(misses.some((m) => m.startsWith("medium-anchor-form"))).toBe(true);
  });

  it("has no miss for a 'medium' entry with an existing 'adjacent:' path", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "flow-plan-lint-anchor-"));
    try {
      spawnSync("git", ["init", "-q"], { cwd: dir });
      writeFileSync(path.join(dir, "real.ts"), "export {};\n");
      const planPath = path.join(dir, "plan.md");
      const plan = oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: medium] [anchor: adjacent: real.ts:1]",
      );
      writeFileSync(planPath, plan);
      const { misses } = lintPlan(plan, { planMdFile: planPath });
      expect(
        misses.some(
          (m) =>
            m.startsWith("anchor-missing") ||
            m.startsWith("medium-anchor-form"),
        ),
      ).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names anchor-missing for a 'medium' entry with a nonexistent 'adjacent:' path", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "flow-plan-lint-anchor-"));
    try {
      spawnSync("git", ["init", "-q"], { cwd: dir });
      const planPath = path.join(dir, "plan.md");
      const plan = oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: medium] [anchor: adjacent: does/not/exist.ts:1]",
      );
      writeFileSync(planPath, plan);
      const { misses } = lintPlan(plan, { planMdFile: planPath });
      expect(misses.some((m) => m.startsWith("anchor-missing:"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has no miss for a 'medium' entry with a closed-list 'weighing:' factor", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: medium] [anchor: weighing: footprint — smaller blast radius]",
      ),
    );
    expect(misses.some((m) => m.startsWith("medium-anchor-form"))).toBe(false);
  });

  it("names medium-anchor-form for a 'medium' entry with an unlisted 'weighing:' factor", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: medium] [anchor: weighing: vibes — feels right]",
      ),
    );
    expect(misses.some((m) => m.startsWith("medium-anchor-form"))).toBe(true);
  });

  it("has no miss for a 'low' entry with an 'inference' anchor", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: low] [anchor: inference — rises to medium if a precedent surfaces]",
      ),
    );
    expect(misses.some((m) => m.startsWith("low-anchor-form"))).toBe(false);
  });

  it("names low-anchor-form for a 'low' entry with a path anchor", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: low] [anchor: bin/flow-plan-lint.ts:1]",
      ),
    );
    expect(misses.some((m) => m.startsWith("low-anchor-form"))).toBe(true);
  });

  it("names stakes-missing when an unchecked entry has no Stakes line", () => {
    const { misses } = lintPlan(
      oqPlan(
        '- [ ] Q?\n  - **Recommended:** yes — because. [confidence: high] [anchor: user: "quote"]',
      ),
    );
    expect(misses.some((m) => m.startsWith("stakes-missing"))).toBe(true);
  });

  it("names stakes-missing when an unchecked entry declares 'Stakes: none'", () => {
    const { misses } = lintPlan(
      oqPlan(
        '- [ ] Q?\n  - **Stakes:** none — resolved without asking\n  - **Recommended:** yes — because. [confidence: high] [anchor: user: "quote"]',
      ),
    );
    expect(misses.some((m) => m.startsWith("stakes-missing"))).toBe(true);
  });

  it("has no miss for a checked '- [x]' entry with 'Stakes: none'", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [x] Q? — resolved without asking\n  - **Stakes:** none — resolved without asking",
      ),
    );
    expect(misses.some((m) => m.startsWith("stakes-missing"))).toBe(false);
  });

  it("names verdict-confidence-missing for a Decision analysis Verdict line with no tag", () => {
    const { misses } = lintPlan(
      daPlan("**Decision A — fork?** Verdict: **branch 1** — rationale."),
    );
    expect(misses.some((m) => m.startsWith("verdict-confidence-missing"))).toBe(
      true,
    );
  });

  it("names verdict-confidence-missing for a Recommendation verdict line with no tag", () => {
    const { misses } = lintPlan(
      "## Recommendation\n\n**Proceed** — clear value, no tag.\n",
    );
    expect(misses.some((m) => m.startsWith("verdict-confidence-missing"))).toBe(
      true,
    );
  });

  it("names verdict-confidence-missing for only D1 when two Decision analysis Verdict lines are adjacent with no blank line between them", () => {
    const { misses } = lintPlan(
      daPlan(
        "**D1 — q?** a b. Verdict: **A** — no tag here.\n" +
          "**D2 — q?** a b. Verdict: **B** — tagged. [confidence: high] [anchor: AGENTS.md]",
      ),
    );
    const verdictMisses = misses.filter((m) =>
      m.startsWith("verdict-confidence-missing"),
    );
    expect(verdictMisses.length).toBe(1);
    expect(verdictMisses[0]).toContain("D1");
    expect(verdictMisses[0]).not.toContain("D2");
  });

  it("does not fire verdict-confidence-missing when a tagged verdict soft-wraps onto a continuation line that opens with a bold token", () => {
    const { misses } = lintPlan(
      daPlan(
        "**D1 — q?** a b. Verdict: **A** — same floor, wider count;\n" +
          "**0 additional interruptions per run** in the common case. [confidence: medium] [anchor: AGENTS.md]",
      ),
    );
    expect(misses.some((m) => m.startsWith("verdict-confidence-missing"))).toBe(
      false,
    );
  });

  it("names an anchor-missing-tag miss that says the tag pair must END the line when trailing prose follows it", () => {
    const { misses } = lintPlan(
      oqPlan(
        "- [ ] Q?\n  - **Stakes:** system — degrades reliability\n  - **Recommended:** yes — because. [confidence: high] [anchor: AGENTS.md] (see also Q1)",
      ),
    );
    const anchorMiss = misses.find((m) => m.startsWith("anchor-missing-tag"));
    expect(anchorMiss).toBeDefined();
    expect(anchorMiss).toContain("must END the line");
  });

  it("does not fire any of the new checks when the relevant headings are absent", () => {
    const { misses } = lintPlan(
      "# Widget Exporter\n\nJust prose, no headings.\n",
    );
    expect(
      misses.some((m) =>
        [
          "confidence-missing",
          "anchor-missing",
          "medium-anchor-form",
          "low-anchor-form",
          "stakes-missing",
          "verdict-confidence-missing",
        ].some((prefix) => m.startsWith(prefix)),
      ),
    ).toBe(false);
  });
});

describe("lintPlan — excluded-paths.json cross-check", () => {
  const PLAN_WITH_ALTERNATIVES =
    CONFORMING_PLAN +
    "\n## Alternatives considered\n\n" +
    "- **Server-side rendering** — rejected: adds a build step for no gain.\n" +
    "- **Client-only PDF export** — rejected: browser support is inconsistent.\n";

  it("is clean when both the section and the file are absent", () => {
    const { misses } = lintPlan(CONFORMING_PLAN, {
      excludedPathsJson: undefined,
    });
    expect(misses).toEqual([]);
  });

  it("names a miss when the section is non-empty but the file is absent", () => {
    const { misses } = lintPlan(PLAN_WITH_ALTERNATIVES, {
      excludedPathsJson: undefined,
    });
    expect(
      misses.some(
        (m) => m.includes("excluded-paths.json") && m.includes("missing"),
      ),
    ).toBe(true);
  });

  it("names a miss when excludedPathsJson is malformed JSON", () => {
    const { misses } = lintPlan(PLAN_WITH_ALTERNATIVES, {
      excludedPathsJson: "{not valid json",
    });
    expect(misses.some((m) => m.includes("not valid JSON"))).toBe(true);
  });

  it("is clean when the mirror matches the prose exactly", () => {
    const json = JSON.stringify({
      version: 1,
      excluded: [
        {
          id: "server-side-rendering",
          path: "Server-side rendering",
          reason: "adds a build step for no gain.",
        },
        {
          id: "client-only-pdf-export",
          path: "Client-only PDF export",
          reason: "browser support is inconsistent.",
        },
      ],
    });
    const { misses } = lintPlan(PLAN_WITH_ALTERNATIVES, {
      excludedPathsJson: json,
    });
    expect(misses).toEqual([]);
  });

  it("names a drift miss for a prose bullet missing from the JSON mirror", () => {
    const json = JSON.stringify({
      version: 1,
      excluded: [
        {
          id: "server-side-rendering",
          path: "Server-side rendering",
          reason: "adds a build step for no gain.",
        },
      ],
    });
    const { misses } = lintPlan(PLAN_WITH_ALTERNATIVES, {
      excludedPathsJson: json,
    });
    expect(misses.some((m) => m.includes("Client-only PDF export"))).toBe(true);
  });

  it("names a drift miss for a JSON entry with no matching prose bullet", () => {
    const json = JSON.stringify({
      version: 1,
      excluded: [
        {
          id: "server-side-rendering",
          path: "Server-side rendering",
          reason: "adds a build step for no gain.",
        },
        {
          id: "client-only-pdf-export",
          path: "Client-only PDF export",
          reason: "browser support is inconsistent.",
        },
        { id: "ghost", path: "A ghost entry", reason: "nowhere in prose." },
      ],
    });
    const { misses } = lintPlan(PLAN_WITH_ALTERNATIVES, {
      excludedPathsJson: json,
    });
    expect(misses.some((m) => m.includes("A ghost entry"))).toBe(true);
  });

  it("names a miss when the file has entries but the prose section is empty/absent", () => {
    const json = JSON.stringify({
      version: 1,
      excluded: [{ id: "x", path: "X", reason: "y" }],
    });
    const { misses } = lintPlan(CONFORMING_PLAN, { excludedPathsJson: json });
    expect(
      misses.some(
        (m) => m.includes("excluded-paths.json") && m.includes("empty"),
      ),
    ).toBe(true);
  });
});

describe("parseArgs", () => {
  it("parses --plan-md-file, defaulting surveyRan to false", () => {
    const parsed = parseArgs(["--plan-md-file", "/tmp/plan.md"]);
    expect(parsed).toEqual({ planMdFile: "/tmp/plan.md", surveyRan: false });
  });

  it("parses --survey-ran as a valueless flag alongside --plan-md-file", () => {
    const parsed = parseArgs([
      "--plan-md-file",
      "/tmp/plan.md",
      "--survey-ran",
    ]);
    expect(parsed).toEqual({ planMdFile: "/tmp/plan.md", surveyRan: true });
  });

  it("errors when --plan-md-file is missing", () => {
    const parsed = parseArgs([]);
    expect("error" in parsed).toBe(true);
  });

  it("errors on an unknown flag", () => {
    const parsed = parseArgs(["--bogus"]);
    expect("error" in parsed).toBe(true);
  });

  it("errors on an unknown flag even alongside --survey-ran", () => {
    const parsed = parseArgs([
      "--plan-md-file",
      "/tmp/plan.md",
      "--survey-ran",
      "--config",
      "/c.json",
    ]);
    expect("error" in parsed).toBe(true);
  });

  it("errors when --plan-md-file has no value", () => {
    const parsed = parseArgs(["--plan-md-file"]);
    expect("error" in parsed).toBe(true);
  });

  it("parses --design-md-file", () => {
    const parsed = parseArgs(["--design-md-file", "/tmp/design.md"]);
    expect(parsed).toEqual({ designMdFile: "/tmp/design.md" });
  });

  it("errors when --design-md-file has no value", () => {
    const parsed = parseArgs(["--design-md-file"]);
    expect("error" in parsed).toBe(true);
  });

  it("errors when both --plan-md-file and --design-md-file are given", () => {
    const parsed = parseArgs([
      "--plan-md-file",
      "/tmp/plan.md",
      "--design-md-file",
      "/tmp/design.md",
    ]);
    expect("error" in parsed).toBe(true);
  });

  it("errors when neither --plan-md-file nor --design-md-file is given", () => {
    const parsed = parseArgs(["--survey-ran"]);
    expect("error" in parsed).toBe(true);
  });
});

describe("run — CLI exit codes", () => {
  function tmpDir(): string {
    return mkdtempSync(path.join(os.tmpdir(), "flow-plan-lint-test-"));
  }

  it("exits 2 on bad args", () => {
    expect(run([])).toBe(2);
  });

  it("exits 2 when the plan file cannot be read", () => {
    expect(run(["--plan-md-file", "/nonexistent/plan.md"])).toBe(2);
  });

  it("exits 0 on a conforming plan with no excluded-paths.json sibling", () => {
    const dir = tmpDir();
    const planPath = path.join(dir, "plan.md");
    writeFileSync(planPath, CONFORMING_PLAN);
    expect(run(["--plan-md-file", planPath])).toBe(0);
  });

  it("exits 1 and prints misses when the plan is non-conforming", () => {
    const dir = tmpDir();
    const planPath = path.join(dir, "plan.md");
    writeFileSync(planPath, "# PRD\n\nnothing here\n");
    expect(run(["--plan-md-file", planPath])).toBe(1);
  });

  it("reads the sibling excluded-paths.json when present", () => {
    const dir = tmpDir();
    const planPath = path.join(dir, "plan.md");
    const plan =
      CONFORMING_PLAN +
      "\n## Alternatives considered\n\n- **X** — rejected: y.\n";
    writeFileSync(planPath, plan);
    writeFileSync(
      path.join(dir, "excluded-paths.json"),
      JSON.stringify({
        version: 1,
        excluded: [{ id: "x", path: "X", reason: "y" }],
      }),
    );
    expect(run(["--plan-md-file", planPath])).toBe(0);
  });

  it("--survey-ran turns an absent '## Method selection' into exit 1 with the named miss", () => {
    const dir = tmpDir();
    const planPath = path.join(dir, "plan.md");
    writeFileSync(planPath, CONFORMING_PLAN);
    const out: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      expect(run(["--plan-md-file", planPath])).toBe(0);
      expect(run(["--plan-md-file", planPath, "--survey-ran"])).toBe(1);
      expect(out.join("")).toContain(
        "survey ran but plan.md has no '## Method selection' section",
      );
    } finally {
      process.stdout.write = orig;
    }
  });

  it("--intent feature passes through to the solution-pick check end to end", () => {
    const dir = tmpDir();
    const planPath = path.join(dir, "plan.md");
    const skipPath = path.join(dir, "skip.md");
    writeFileSync(planPath, CONFORMING_PLAN);
    writeFileSync(
      skipPath,
      CONFORMING_PLAN.replace(
        "## Scope Boundary\n\n",
        "## Scope Boundary\n\nCeiling: none — trivial\n\n",
      ),
    );
    const out: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      expect(run(["--plan-md-file", planPath])).toBe(0);
      expect(run(["--plan-md-file", planPath, "--intent", "feature"])).toBe(1);
      expect(out.join("")).toContain("no solution pick and no named skip");
      expect(run(["--plan-md-file", skipPath, "--intent", "feature"])).toBe(0);
    } finally {
      process.stdout.write = orig;
    }
  });

  it("--design-md-file exits 1 with exactly the vetting miss when the section is absent", () => {
    const dir = tmpDir();
    const designPath = path.join(dir, "design.md");
    writeFileSync(designPath, "# Epic design\n\nno vetting section here.\n");
    expect(run(["--design-md-file", designPath])).toBe(1);
  });

  it("--design-md-file exits 0 on a conforming section", () => {
    const dir = tmpDir();
    const designPath = path.join(dir, "design.md");
    writeFileSync(designPath, `# Epic design\n\n${VETTING_BLOCK}\n`);
    expect(run(["--design-md-file", designPath])).toBe(0);
  });

  it("--design-md-file exits 2 when the path cannot be read", () => {
    const dir = tmpDir();
    const missing = path.join(dir, "does-not-exist.md");
    expect(run(["--design-md-file", missing])).toBe(2);
  });

  it("exits 2 (usage error) when both --plan-md-file and --design-md-file are given", () => {
    const dir = tmpDir();
    const planPath = path.join(dir, "plan.md");
    writeFileSync(planPath, CONFORMING_PLAN);
    expect(
      run(["--plan-md-file", planPath, "--design-md-file", planPath]),
    ).toBe(2);
  });

  it("exits 2 (usage error) when neither --plan-md-file nor --design-md-file is given", () => {
    expect(run(["--survey-ran"])).toBe(2);
  });
});

describe("lintPlan — Problem Statement lead", () => {
  const PLAIN_LEAD =
    "Exports are how people move widget data into spreadsheets. Today they copy it by hand, which is slow and error-prone. That costs every analyst a few minutes per report.";
  const withProblem = (body: string): string =>
    CONFORMING_PLAN.replace("Users cannot export widgets today.", body);
  const leadMisses = (body: string): string[] =>
    lintPlan(withProblem(body)).misses.filter((m) =>
      m.includes("'## Problem Statement'"),
    );

  it("stays clean for a plain lead followed by a premise-check paragraph", () => {
    expect(
      leadMisses(`${PLAIN_LEAD}\n\n**Premise check:** holds.\n\n- evidence`),
    ).toEqual([]);
  });

  it("names a plan that opens with the premise check", () => {
    const misses = leadMisses(`**Premise check:** holds.\n\n${PLAIN_LEAD}`);
    expect(misses).toHaveLength(1);
    expect(misses[0]).toContain("opens with the premise check");
    expect(misses[0]).toContain("lead with 2-4 plain sentences");
  });

  it("names a plan that opens with a table", () => {
    const misses = leadMisses(
      `| a | b |\n| - | - |\n| 1 | 2 |\n\n${PLAIN_LEAD}`,
    );
    expect(misses).toHaveLength(1);
    expect(misses[0]).toContain("opens with a table");
  });

  it("names a plan that opens with a list", () => {
    for (const marker of ["-", "*", "1."]) {
      const misses = leadMisses(`${marker} first thing\n\n${PLAIN_LEAD}`);
      expect(misses).toHaveLength(1);
      expect(misses[0]).toContain("opens with a list");
    }
  });

  it("names a lead paragraph that carries an anchor", () => {
    const misses = leadMisses(`${PLAIN_LEAD} [anchor: bin/flow-plan-lint.ts]`);
    expect(misses).toEqual([
      "'## Problem Statement' lead paragraph carries an anchor — move evidence below the lead",
    ]);
  });

  it("names a lead paragraph with a backticked code path", () => {
    for (const token of ["bin/flow-plan-lint.ts", "plan.md"]) {
      expect(leadMisses(`${PLAIN_LEAD} See \`${token}\`.`)).toEqual([
        "'## Problem Statement' lead paragraph names a code path — move it below the lead",
      ]);
    }
  });

  it("ignores a backticked slash command", () => {
    for (const cmd of ["/clear", "/flow-pipeline"]) {
      expect(leadMisses(`${PLAIN_LEAD} Type \`${cmd}\`.`)).toEqual([]);
    }
  });

  it("ignores a backticked token with no slash or extension", () => {
    expect(leadMisses(`${PLAIN_LEAD} Run \`flow-plan-lint\`.`)).toEqual([]);
  });

  it("ignores HTML comments and blockquote lines above the lead", () => {
    expect(
      leadMisses(`<!-- note -->\n> [!NOTE]\n> aside\n\n${PLAIN_LEAD}`),
    ).toEqual([]);
  });

  it("names an empty Problem Statement", () => {
    expect(leadMisses("")).toEqual([
      "'## Problem Statement' has no lead paragraph",
    ]);
  });

  it("stays silent when the heading is absent (the presence check reports it)", () => {
    const { misses } = lintPlan(
      withoutSection(CONFORMING_PLAN, "## Problem Statement"),
    );
    expect(misses.some((m) => m.includes("lead paragraph"))).toBe(false);
    expect(misses.some((m) => m.includes("opens with"))).toBe(false);
  });
});

describe("lintPlan — drafted PR TLDR", () => {
  const withTldr = (tldr: string): string =>
    CONFORMING_PLAN.replace(
      "# PR description draft\n",
      `# PR description draft\n\n## TLDR\n\n${tldr}\n`,
    );
  const tldrMisses = (tldr: string): string[] =>
    lintPlan(withTldr(tldr)).misses.filter((m) =>
      m.includes("drafted PR TLDR"),
    );

  it("warns when the drafted TLDR runs past 35 words", () => {
    const words = Array.from(
      { length: TLDR_MAX_WORDS + 1 },
      (_, i) => `w${i + 1}`,
    );
    words[3] = "before";
    expect(tldrMisses(words.join(" "))).toEqual([
      "warn: drafted PR TLDR is 36 words (cap: 35)",
    ]);
  });

  it("accepts a 35-word TLDR that names a before-state", () => {
    const words = Array.from({ length: 35 }, (_, i) => `w${i + 1}`);
    words[3] = "before";
    expect(tldrMisses(words.join(" "))).toEqual([]);
  });

  it("warns when the drafted TLDR names no before-state", () => {
    expect(
      tldrMisses("Users can now export widgets to CSV in one click."),
    ).toEqual([
      "warn: drafted PR TLDR names no before-state — say what was wrong or missing before",
    ]);
  });

  it("accepts a before-marker such as 'used to'", () => {
    expect(
      tldrMisses("Exports used to need a manual copy; now one click does it."),
    ).toEqual([]);
  });

  it("matches before-markers as whole words only", () => {
    expect(
      tldrMisses("Users can export widgets, a todayish tweak."),
    ).toHaveLength(1);
  });

  it("reads a hard-wrapped TLDR as one paragraph", () => {
    expect(
      tldrMisses("Exports are one click now:\nthey used to need a copy."),
    ).toEqual([]);
  });

  it("skips an HTML comment left under '## TLDR'", () => {
    expect(
      tldrMisses("<!-- template hint -->\n\nExports used to be manual."),
    ).toEqual([]);
  });

  it("stays silent when '## TLDR' is empty and the next heading follows", () => {
    expect(tldrMisses("\n## Why")).toEqual([]);
  });

  it("pins the shared TLDR cap at 35 words", () => {
    expect(TLDR_MAX_WORDS).toBe(35);
  });

  it("stays silent when the plan has no '# PR description draft'", () => {
    const plan = CONFORMING_PLAN.replace("# PR description draft", "# Notes");
    expect(
      lintPlan(plan).misses.filter((m) => m.includes("drafted PR TLDR")),
    ).toEqual([]);
  });

  it("stays silent when the draft has no '## TLDR'", () => {
    expect(
      lintPlan(CONFORMING_PLAN).misses.filter((m) =>
        m.includes("drafted PR TLDR"),
      ),
    ).toEqual([]);
  });
});

describe("lintPlan — drafted PR change bullets", () => {
  const withBullet = (bullet: string): string =>
    CONFORMING_PLAN.replace(
      "# PR description draft\n",
      `# PR description draft\n\n## User-facing changes\n\n${bullet}\n`,
    );

  it("warns when the draft writes a Before → After arrow bullet", () => {
    const misses = lintPlan(withBullet("- Before → After: x → y")).misses;
    expect(
      misses.some((m) => m.startsWith("warn: PR '## User-facing changes'")),
    ).toBe(true);
  });

  it("stays silent for a nested Before/After pair in the draft", () => {
    const pair =
      "- Starting is now explicit:\n  - **Before:** you ran x.\n  - **After:** you run y.";
    expect(
      lintPlan(withBullet(pair)).misses.filter((m) =>
        m.startsWith("warn: PR "),
      ),
    ).toEqual([]);
  });
});

describe("lintPlan — ui-review-targets-missing", () => {
  const withFiles = (files: string, extra = "") =>
    CONFORMING_PLAN.replace(
      "  - **Files:** create src/ExportButton.svelte",
      `  - **Files:** ${files}`,
    ).replace(
      "## UI review targets\n\n- `/export` — export button\n\n# Task breakdown",
      `${extra}# Task breakdown`,
    );
  const warns = (plan: string) =>
    lintPlan(plan).misses.some((m) => m.includes("ui-review-targets-missing"));

  it("warns when a task changes a render-bearing file and no targets section exists", () => {
    expect(warns(withFiles("`src/lib/components/A.svelte` (create)"))).toBe(
      true,
    );
  });

  it("stays quiet when the plan carries a '## UI review targets' section", () => {
    const plan = withFiles(
      "`src/lib/components/A.svelte`",
      "## UI review targets\n\n- `/analysis/AVGO` — empty state\n\n",
    );
    expect(warns(plan)).toBe(false);
  });

  it("stays quiet for tests, stubs and non-rendering files", () => {
    expect(
      warns(
        withFiles(
          "`src/A.svelte.test.ts` (create), `src/__stubs__/H.svelte`, `bin/x.ts`",
        ),
      ),
    ).toBe(false);
  });
});

describe("lintPlan — solution pick", () => {
  const withCeiling = (line: string) =>
    CONFORMING_PLAN.replace(
      "## Scope Boundary\n\n",
      `## Scope Boundary\n\n${line}\n\n`,
    );
  const pickMiss = (misses: string[]) =>
    misses.some((m) => m.includes("no solution pick and no named skip"));

  it("names the missing pick for a feature plan, and only with the intent", () => {
    expect(
      pickMiss(lintPlan(CONFORMING_PLAN, { intent: "feature" }).misses),
    ).toBe(true);
    expect(pickMiss(lintPlan(CONFORMING_PLAN).misses)).toBe(false);
    expect(pickMiss(lintPlan(CONFORMING_PLAN, { intent: "bug" }).misses)).toBe(
      false,
    );
  });

  it("passes a pick and a named skip", () => {
    for (const line of [
      "Ceiling: B — adds: 1 helper; removes: nothing; build: small",
      "Ceiling: none — trivial",
    ]) {
      expect(
        pickMiss(lintPlan(withCeiling(line), { intent: "feature" }).misses),
      ).toBe(false);
    }
  });

  it("parseArgs accepts --intent feature", () => {
    expect(
      parseArgs(["--plan-md-file", "/tmp/plan.md", "--intent", "feature"]),
    ).toEqual({
      planMdFile: "/tmp/plan.md",
      surveyRan: false,
      intent: "feature",
    });
  });

  it("parseArgs rejects a trailing --intent", () => {
    const parsed = parseArgs(["--plan-md-file", "/tmp/plan.md", "--intent"]);
    expect(parsed).toEqual({ error: "--intent requires a value" });
  });

  it("parseArgs rejects the INTENT-NOT-SET placeholder, naming it and the allowed words", () => {
    const parsed = parseArgs([
      "--plan-md-file",
      "/tmp/plan.md",
      "--intent",
      "INTENT-NOT-SET",
    ]);
    expect(parsed).toEqual({
      error:
        "unknown --intent 'INTENT-NOT-SET'; allowed: feature, bug, refactor, docs, infra, chore",
    });
  });
});
