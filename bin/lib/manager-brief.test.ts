import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecFn } from "./epic-manage-observe";
import {
  buildBrief,
  extractPrSections,
  scopeCandidates,
  BRIEF_PR_SECTIONS,
} from "./manager-brief";
import { recordLastPause } from "./pause-capture";
import { writeState, type PipelineState } from "./state";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mbrief-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const BODY = `## TLDR
Fixes the export hang.

## User-facing changes
Export streams now.

## Secrets
do-not-show

## Deviations from plan
none
`;

describe("extractPrSections", () => {
  it("returns only listed sections and leaves missing ones absent", () => {
    const out = extractPrSections(BODY, BRIEF_PR_SECTIONS);
    expect(Object.keys(out)).toEqual([
      "TLDR",
      "User-facing changes",
      "Deviations from plan",
    ]);
    expect(JSON.stringify(out)).not.toContain("do-not-show");
  });
});

const put = (over: Partial<PipelineState> = {}) =>
  writeState(
    {
      slug: "a",
      phase: "gated",
      repo: "/r/flow",
      pr: 7,
      updatedAt: "2026-11-12T00:00:10.000Z",
      phaseLog: [
        {
          phase: "gated",
          at: "2026-11-12T00:00:05.000Z",
          outcome: "tests pending",
        },
      ],
      ...over,
    } as PipelineState,
    dir,
  );
const exec: ExecFn = async () => ({
  exitCode: 0,
  stdout: JSON.stringify({ body: BODY }),
  stderr: "",
});

describe("open Test Steps", () => {
  const evidence = (n: number) =>
    `  <!-- flow:evidence -->\n  <details><summary>output ${n}</summary>\n\n  ${"EVIDENCE-LINE ".repeat(400)}\n\n  </details>`;
  const ticked = Array.from(
    { length: 9 },
    (_, i) =>
      `- [x] Run \`npx vitest run a${i}.test.ts\` — passes.\n${evidence(i)}`,
  ).join("\n");
  const SUBJECTIVE = [
    "- [ ] SUBJECTIVE: the export button looks right next to the title.",
    "  - Open /export on a 1280px window.",
    "",
    "  - Compare the button with the header buttons.",
    "  ![export page](.flow-tmp/shots/export.png)",
  ].join("\n");
  const BODY_STEPS = `## TLDR
Ships it.

## Test Steps

${ticked}
- [ ] After merge: run \`flow install --upgrade\` and check the verb.
${SUBJECTIVE}

## Deviations from plan
none
`;
  const stepsExec: ExecFn = async () => ({
    exitCode: 0,
    stdout: JSON.stringify({ body: BODY_STEPS }),
    stderr: "",
  });

  it("holds the open step with its sub-bullets and screenshot, and no evidence", async () => {
    put();
    const b = await buildBrief("a", { stateDir: dir, exec: stepsExec });
    expect(b?.openTestSteps).toHaveLength(1);
    const step = b?.openTestSteps?.[0];
    expect(step?.kind).toBe("subjective");
    expect(step?.text).toContain("SUBJECTIVE: the export button");
    expect(step?.text).toContain("Open /export on a 1280px window.");
    expect(step?.text).toContain("Compare the button with the header buttons.");
    expect(step?.images.map((i) => i.ref)).toEqual([
      ".flow-tmp/shots/export.png",
    ]);
    const json = JSON.stringify(b);
    expect(json).not.toContain("EVIDENCE-LINE");
    expect(json).not.toContain("<details");
    expect(json).not.toContain("flow:evidence");
  });

  it("strips evidence from an open step that carries it, closed or not", async () => {
    put();
    const body = `## Test Steps

- [ ] Run x — passes.
  - check the count
${evidence(99)}
- [ ] Run y — passes.
  - check the name
  <!-- flow:evidence -->
  <details><summary>unclosed</summary>
  EVIDENCE-LINE
`;
    const e: ExecFn = async () => ({
      exitCode: 0,
      stdout: JSON.stringify({ body }),
      stderr: "",
    });
    const b = await buildBrief("a", { stateDir: dir, exec: e });
    expect(b?.openTestSteps).toHaveLength(2);
    expect(b?.openTestSteps?.[0].text).toContain("check the count");
    expect(b?.openTestSteps?.[1].text).toContain("check the name");
    const json = JSON.stringify(b);
    expect(json).not.toContain("EVIDENCE-LINE");
    expect(json).not.toContain("<details");
    expect(json).not.toContain("flow:evidence");
  });

  it("counts open, ticked and after-merge steps apart, and drops Test Steps from prSections", async () => {
    put();
    const b = await buildBrief("a", { stateDir: dir, exec: stepsExec });
    expect(b?.testStepCounts).toEqual({ open: 1, ticked: 9, afterMerge: 1 });
    expect(Object.keys(b?.prSections ?? {})).toEqual([
      "TLDR",
      "Deviations from plan",
    ]);
  });

  it("omits both fields when the body has no Test Steps heading", async () => {
    put();
    const b = await buildBrief("a", { stateDir: dir, exec });
    expect(b?.openTestSteps).toBeUndefined();
    expect(b?.testStepCounts).toBeUndefined();
  });

  it("cuts a long step at 600 characters", async () => {
    put();
    const long = `## Test Steps\n\n- [ ] SUBJECTIVE: look.\n  - ${"word ".repeat(300)}\n`;
    const longExec: ExecFn = async () => ({
      exitCode: 0,
      stdout: JSON.stringify({ body: long }),
      stderr: "",
    });
    const b = await buildBrief("a", { stateDir: dir, exec: longExec });
    const text = b?.openTestSteps?.[0].text ?? "";
    expect(text.endsWith("(cut)")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(606);
  });

  it("lists a nested checkbox as its own step, as the parser reads it", async () => {
    put();
    const nested = `## Test Steps\n\n- [ ] SUBJECTIVE: look.\n  - [ ] DECISION: pick one.\n`;
    const nestedExec: ExecFn = async () => ({
      exitCode: 0,
      stdout: JSON.stringify({ body: nested }),
      stderr: "",
    });
    const b = await buildBrief("a", { stateDir: dir, exec: nestedExec });
    expect(b?.openTestSteps?.map((s) => s.kind)).toEqual([
      "subjective",
      "decision",
    ]);
  });
});

describe("buildBrief", () => {
  it("returns null for an unknown slug", async () => {
    expect(await buildBrief("nope", { stateDir: dir, exec })).toBeNull();
  });

  it("carries PR sections and the saved pause block, with no diff", async () => {
    put();
    recordLastPause(
      "a",
      "gated",
      "**TLDR:** Gated: validate export.\n\n**Next action:** say merge.",
      dir,
    );
    const b = await buildBrief("a", {
      stateDir: dir,
      exec,
      now: () => new Date("2026-11-12T01:00:00.000Z"),
    });
    expect(b?.pause?.tldr).toContain("validate export");
    expect(b?.pauseMissing).toBe(false);
    expect(Object.keys(b?.prSections ?? {})).toContain("TLDR");
    expect(b?.ageMs).toBe(60 * 60_000 - 5_000);
    expect(JSON.stringify(b)).not.toContain("diff --git");
  });

  it("reads the plan's Candidate follow-up issues section, a top-level heading", async () => {
    const wt = path.join(dir, "wt-plan");
    fs.mkdirSync(path.join(wt, ".flow-tmp"), { recursive: true });
    fs.writeFileSync(
      path.join(wt, ".flow-tmp", "plan.md"),
      "## Open Questions\n- [ ] which db?\n\n# Candidate follow-up issues\n\n- [ ] split the exporter\n\n# Task breakdown\nTask 1\n",
    );
    put({ worktree: wt });
    const b = await buildBrief("a", { stateDir: dir, exec });
    expect(Object.keys(b?.planSections ?? {})).toEqual([
      "Open Questions",
      "Candidate follow-up issues",
    ]);
    expect(b?.planSections?.["Candidate follow-up issues"]).toContain(
      "split the exporter",
    );
    expect(b?.planSections?.["Candidate follow-up issues"]).not.toContain(
      "Task 1",
    );
  });

  it("falls back to the outcome text and says the block is missing", async () => {
    put();
    const b = await buildBrief("a", { stateDir: dir, exec });
    expect(b?.pauseMissing).toBe(true);
    expect(b?.pause).toBeNull();
    expect(b?.outcome).toBe("tests pending");
  });

  it("reads a transcript tail only when asked and no pause block exists", async () => {
    const root = path.join(dir, "projects");
    const wt = path.join(dir, "wt");
    put({ worktree: wt });
    const proj = path.join(root, wt.replace(/[^A-Za-z0-9-]/g, "-"));
    fs.mkdirSync(proj, { recursive: true });
    const lines = [
      {
        type: "user",
        message: {
          content: "[pipeline-slug: a] Use the /flow-pipeline skill.",
        },
      },
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "working on it" }] },
      },
    ].map((l) => JSON.stringify(l));
    fs.writeFileSync(path.join(proj, "s.jsonl"), lines.join("\n") + "\n");
    const none = await buildBrief("a", {
      stateDir: dir,
      exec,
      projectsRoot: root,
    });
    expect(none?.transcriptTail).toBeUndefined();
    const tail = await buildBrief("a", {
      stateDir: dir,
      exec,
      projectsRoot: root,
      transcriptTail: 1,
    });
    expect(tail?.transcriptTail).toEqual(["assistant: working on it"]);
  });
});

describe("scopeCandidates", () => {
  it("lists unfinished pipelines by slug, repo and epic only", () => {
    const out = scopeCandidates([
      {
        slug: "b",
        phase: "gated",
        repo: "/r/flow",
        updatedAt: "x",
        epic: { slug: "e", featureId: "f" },
      },
      { slug: "a", phase: "merged", repo: "/r/flow", updatedAt: "x" },
    ] as PipelineState[]);
    expect(out).toEqual([{ slug: "b", repo: "flow", epic: "e" }]);
    expect(JSON.stringify(out)).not.toContain("gated");
  });
});
