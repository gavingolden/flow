import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkIssueBody } from "./lib/issue-body-rubric";
import {
  checkSkillsRead,
  DESIGN_GAP_TITLE,
  DESIGN_LATE_TITLE,
  EVIDENCE_UNREADABLE_TITLE,
  run,
  SKIPPED_TITLE_PREFIX,
  UNSUPPLIED_TITLE_PREFIX,
} from "./flow-coder-skills-check";
import type { Resolve } from "./lib/coder-guidance";
import type { TranscriptEvidence } from "./lib/coder-transcript";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "flow-coder-skills-check-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const SCRIPT = path.join(__dirname, "flow-coder-skills-check.ts");

const TESTING_DOCS = [
  "/skills/flow-testing/SKILL.md",
  "/skills/flow-testing-svelte/SKILL.md",
  "/skills/flow-svelte/SKILL.md",
];
const DESIGN = [
  "/skills/flow-ui-ux/SKILL.md",
  "/skills/flow-ui-ux/references/layout.md",
  "/skills/flow-ui-ux/references/visual-design.md",
  "/skills/flow-ui-ux/references/accessibility.md",
  "/skills/flow-tailwind-shadcn/SKILL.md",
];

const COPY = "/skills/flow-ux-copy/SKILL.md";

const planFor = (docs: string[]) => ({
  "src/lib/components/BrushOverlay.svelte": docs,
});
const UI_PLAN = planFor(DESIGN.slice(0, 4));

const uiEditSet = [
  {
    file: "src/lib/components/BrushOverlay.svelte",
    intent: "i",
    expected_outcome: "o",
    skill_docs: TESTING_DOCS,
  },
];

describe("checkSkillsRead", () => {
  it("flags every design path missing in the run-1 fixture, with a consequence-worded title", () => {
    const artifact = { status: "complete", skills_read: TESTING_DOCS };
    const r = checkSkillsRead(artifact, uiEditSet, UI_PLAN);
    expect(r.missing).toEqual(DESIGN.slice(0, 4));
    expect(r.missingDesign).toEqual(DESIGN.slice(0, 4));
    expect(r.needsContinuation).toBe(true);
    expect(r.untrackedTitle).toBe(DESIGN_GAP_TITLE);
    expect(r.untrackedTitle).not.toContain("skill not applied");
    expect(r.untrackedTitle).not.toContain("flow-ui-ux");
    expect(r.untrackedBody).not.toBeNull();
    expect(checkIssueBody(r.untrackedBody as string).misses).toEqual([]);
    expect(r.untrackedBody).not.toContain("\n");
  });

  it("names only the skipped guides in a partial-miss title and anchors without a warning", () => {
    const home = os.homedir();
    const design = [
      `${home}/.flow/skills/flow-ui-ux/SKILL.md`,
      `${home}/.flow/skills/flow-ui-ux/references/layout.md`,
      `${home}/.flow/skills/flow-ui-ux/references/accessibility.md`,
    ];
    const artifact = { skills_read: [...TESTING_DOCS, design[0], design[1]] };
    const r = checkSkillsRead(artifact, uiEditSet, planFor(design));
    expect(r.untrackedTitle).toBe(
      "UI edits skipped required design guidance — keyboard and screen-reader access was not checked against it",
    );
    expect(r.untrackedTitle).not.toContain("layout");
    expect(r.untrackedTitle).not.toContain("skill not applied");
    const body = r.untrackedBody as string;
    const check = checkIssueBody(body, { repoRoot: tmp });
    expect(check.misses).toEqual([]);
    expect(check.warnings).toEqual([]);
    const r2 = checkSkillsRead(
      { skills_read: TESTING_DOCS },
      uiEditSet,
      planFor(design),
    );
    expect(r2.untrackedTitle).toBe(
      "UI edits skipped required design guidance — general UI rules, layout and keyboard and screen-reader access were not checked against it",
    );
  });

  it("treats a path in both skills_read and skills_read_late as late, not missing", () => {
    const artifact = {
      skills_read: [...TESTING_DOCS, ...DESIGN],
      skills_read_late: [DESIGN[0]],
    };
    const r = checkSkillsRead(artifact, uiEditSet, UI_PLAN);
    expect(r.late).toEqual([DESIGN[0]]);
    expect(r.missing).toEqual([]);
    expect(r.needsContinuation).toBe(true);
    expect(r.untrackedTitle).toBe(
      "UI edits were checked against design guidance only after they were made — general UI rules",
    );
    expect(checkIssueBody(r.untrackedBody as string).misses).toEqual([]);
    expect(r.untrackedBody).toContain("read late:");
    expect(r.evidence).toBe("self-report");
    expect(r.artifactWriteRefused).toBeNull();
  });

  it("reports nothing when every required path was read in time", () => {
    const artifact = { skills_read: [...TESTING_DOCS, ...DESIGN] };
    const r = checkSkillsRead(artifact, uiEditSet, UI_PLAN);
    expect(r.missing).toEqual([]);
    expect(r.late).toEqual([]);
    expect(r.needsContinuation).toBe(false);
    expect(r.untrackedTitle).toBeNull();
    expect(r.untrackedBody).toBeNull();
  });

  it("is empty for an edit-set with no skill_docs and no design paths", () => {
    const r = checkSkillsRead({}, [{ file: "bin/x.ts" }], null);
    expect(r.required).toEqual([]);
    expect(r.missing).toEqual([]);
    expect(r.needsContinuation).toBe(false);
    expect(r.untrackedTitle).toBeNull();
  });

  it("does not require design paths for a non-UI edit-set", () => {
    const r = checkSkillsRead({ skills_read: [] }, [{ file: "bin/x.ts" }], {
      "bin/x.ts": [],
    });
    expect(r.required).toEqual([]);
    expect(r.missingDesign).toEqual([]);
    expect(r.untrackedTitle).toBeNull();
  });

  it("reports non-design misses without an owner-facing title", () => {
    const r = checkSkillsRead({ skills_read: [] }, uiEditSet, null);
    expect(r.missing).toEqual(TESTING_DOCS);
    expect(r.needsContinuation).toBe(true);
    expect(r.untrackedTitle).toBeNull();
  });

  it("dedupes required paths in first-seen order and tolerates malformed fields", () => {
    const editSet = [
      { file: "a.ts", skill_docs: ["/a/./b", "/c"] },
      { file: "b.ts", skill_docs: ["/a/b", 7, null] },
      "junk",
      { file: "c.ts", skill_docs: "nope" },
    ];
    const r = checkSkillsRead(
      { skills_read: "nope", skills_read_late: [1] },
      editSet,
      null,
    );
    expect(r.required).toEqual(["/a/./b", "/c"]);
    expect(r.read).toEqual([]);
    expect(r.late).toEqual([]);
  });

  it("matches paths that differ only by normalization", () => {
    const r = checkSkillsRead(
      { skills_read: ["/a/./b/../b/SKILL.md"] },
      [{ file: "a.ts", skill_docs: ["/a/b/SKILL.md"] }],
      null,
    );
    expect(r.missing).toEqual([]);
  });

  it("matches a symlinked path against its real path", () => {
    const real = path.join(tmp, "real");
    fs.mkdirSync(real);
    fs.writeFileSync(path.join(real, "SKILL.md"), "x");
    const link = path.join(tmp, "link");
    fs.symlinkSync(real, link);
    const r = checkSkillsRead(
      { skills_read: [path.join(link, "SKILL.md")] },
      [{ file: "a.ts", skill_docs: [path.join(real, "SKILL.md")] }],
      null,
    );
    expect(r.missing).toEqual([]);
  });
});

describe("checkSkillsRead with planned guidance", () => {
  const METRICS = [
    "/skills/flow-metrics/SKILL.md",
    "/skills/flow-metrics/references/conventions.md",
  ];
  const srcSet = [{ file: "src/x.ts", skill_docs: TESTING_DOCS }];

  it("lists never-supplied planned paths as unsupplied and names metrics", () => {
    const r = checkSkillsRead({ skills_read: TESTING_DOCS }, srcSet, {
      "src/x.ts": METRICS,
    });
    expect(r.unsupplied).toEqual(METRICS);
    expect(r.needsContinuation).toBe(true);
    expect(r.untrackedTitle).toBe(`${UNSUPPLIED_TITLE_PREFIX}metrics`);
    expect(checkIssueBody(r.untrackedBody as string).misses).toEqual([]);
  });

  it("matches a no-plan verdict when the edit-set already carries every planned path", () => {
    const set = [
      { file: "src/x.ts", skill_docs: [...TESTING_DOCS, ...METRICS] },
    ];
    const artifact = { skills_read: [...TESTING_DOCS, ...METRICS] };
    const withPlan = checkSkillsRead(artifact, set, { "src/x.ts": METRICS });
    expect(withPlan.unsupplied).toEqual([]);
    expect({ ...withPlan, unsupplied: undefined }).toEqual({
      ...checkSkillsRead(artifact, set, null),
      unsupplied: undefined,
    });
  });

  it("names a still-unread supplied metrics doc", () => {
    const set = [
      { file: "src/x.ts", skill_docs: [...TESTING_DOCS, ...METRICS] },
    ];
    const r = checkSkillsRead({ skills_read: TESTING_DOCS }, set, {
      "src/x.ts": METRICS,
    });
    expect(r.unsupplied).toEqual([]);
    expect(r.untrackedTitle).toBe(`${SKIPPED_TITLE_PREFIX}metrics guidance`);
    expect(r.untrackedBody).toContain("edited without reading it: src/x.ts;");
  });

  it("names the files and the recovery step in the unsupplied body", () => {
    const r = checkSkillsRead({ skills_read: TESTING_DOCS }, srcSet, {
      "src/x.ts": METRICS,
    });
    expect(r.untrackedBody).toContain("edited without it: src/x.ts;");
    expect(r.untrackedBody).toContain(
      "before merge, or re-run the implement step",
    );
  });

  it("maps a repo .flow/metrics.md to the metrics clause", () => {
    const doc = "/repo/.flow/metrics.md";
    const r = checkSkillsRead({ skills_read: TESTING_DOCS }, srcSet, {
      "src/x.ts": [doc],
    });
    expect(r.unsupplied).toEqual([doc]);
    expect(r.untrackedTitle).toBe(`${UNSUPPLIED_TITLE_PREFIX}metrics`);
    const other = checkSkillsRead({ skills_read: TESTING_DOCS }, srcSet, {
      "src/x.ts": ["/repo/.flow/other.md"],
    });
    expect(other.untrackedTitle).toBeNull();
  });

  it("joins a design gap and an unreadable log into one title", () => {
    const r = checkSkillsRead(
      { skills_read: TESTING_DOCS },
      uiEditSet,
      UI_PLAN,
      {
        evidence: null,
        evidenceSkip: "transcript-unrecognized",
        transcripts: ["/home/u/.claude/projects/p/s/subagents/agent-x.jsonl"],
      },
    );
    expect(r.untrackedTitle).toBe(
      `${DESIGN_GAP_TITLE}; ${EVIDENCE_UNREADABLE_TITLE}`,
    );
  });

  it("composes a late design read and unsupplied system-design guidance into one title", () => {
    const sysDesign = ["/skills/flow-system-design/SKILL.md"];
    const ui = DESIGN.slice(0, 4);
    const set = [
      {
        file: "src/lib/components/A.svelte",
        skill_docs: [...TESTING_DOCS, ...ui],
      },
    ];
    const r = checkSkillsRead(
      { skills_read: [...TESTING_DOCS, ...ui], skills_read_late: [ui[1]] },
      set,
      { "src/lib/components/A.svelte": [...ui, ...sysDesign] },
    );
    expect(r.untrackedTitle).toContain("only after they were made");
    expect(r.untrackedTitle).toContain(
      `${UNSUPPLIED_TITLE_PREFIX}system design`,
    );
    expect(checkIssueBody(r.untrackedBody as string).misses).toEqual([]);
  });
});

describe("checkSkillsRead copy clause", () => {
  it("names copy in the gap title when a supplied copy skill stays unread", () => {
    const set = [
      {
        file: "src/lib/domain/follow-copy.ts",
        skill_docs: [...TESTING_DOCS, COPY],
      },
    ];
    const r = checkSkillsRead(
      { status: "complete", skills_read: TESTING_DOCS },
      set,
      { "src/lib/domain/follow-copy.ts": [COPY] },
    );
    expect(r.untrackedTitle).toBe(`${SKIPPED_TITLE_PREFIX}copy guidance`);
  });

  it("raises no gap when the copy skill was read", () => {
    const set = [
      {
        file: "src/lib/domain/follow-copy.ts",
        skill_docs: [...TESTING_DOCS, COPY],
      },
    ];
    const r = checkSkillsRead(
      { status: "complete", skills_read: [...TESTING_DOCS, COPY] },
      set,
      { "src/lib/domain/follow-copy.ts": [COPY] },
    );
    expect(r.untrackedTitle).toBeNull();
  });
});

const FIXTURE = path.join(
  __dirname,
  "fixtures",
  "coder-continuation-2026-11-30",
);
const REPLAY_ARTIFACT =
  "bin/fixtures/coder-continuation-2026-11-30/artifact.json";

function evidenceOf(
  reads: Partial<TranscriptEvidence["reads"][number]>[],
  refused = false,
): TranscriptEvidence {
  return {
    recognized: true,
    reads: reads.map((r) => ({
      path: "",
      afterEdit: false,
      afterFollowUp: false,
      ...r,
    })),
    artifactWriteRefused: refused,
  };
}

describe("checkSkillsRead with transcript evidence", () => {
  const readAll = (over: Partial<TranscriptEvidence["reads"][number]> = {}) =>
    [...TESTING_DOCS, ...DESIGN].map((p) => ({ path: p, ...over }));

  it("replays the 2026-11-30 run: six late guides, a refused record write, every guide named", () => {
    const artifact = JSON.parse(
      fs.readFileSync(path.join(FIXTURE, "artifact.json"), "utf8"),
    );
    const editSet = JSON.parse(
      fs.readFileSync(path.join(FIXTURE, "edit-set.json"), "utf8"),
    );
    const out: string[] = [];
    const status = run(
      [
        "--artifact",
        REPLAY_ARTIFACT,
        "--edit-set-file",
        path.join(FIXTURE, "edit-set.json"),
        "--transcript",
        path.join(FIXTURE, "transcript.jsonl"),
      ],
      { stdout: (s) => out.push(s), stderr: () => {} },
    );
    expect(status).toBe(0);
    const r = JSON.parse(out.join(""));
    expect(r.evidence).toBe("transcript");
    expect(r.missing).toEqual([]);
    expect(r.late).toHaveLength(6);
    expect(r.late).toEqual(editSet[0].skill_docs);
    expect(r.artifactWriteRefused).toBe(true);
    expect(r.needsContinuation).toBe(true);
    expect(r.untrackedTitle).toBe(DESIGN_LATE_TITLE);
    expect(checkIssueBody(r.untrackedBody).misses).toEqual([]);
    // main's self-report verdict for the same inputs: six missing, nothing late.
    const selfReport = checkSkillsRead(artifact, editSet, null);
    expect(selfReport.missing).toHaveLength(6);
    expect(selfReport.late).toEqual([]);
  });

  it("counts a claimed-but-never-read path as missing and unverified", () => {
    const artifact = { skills_read: [...TESTING_DOCS, ...DESIGN] };
    const ev = evidenceOf(readAll().filter((r) => r.path !== DESIGN[2]));
    const r = checkSkillsRead(artifact, uiEditSet, UI_PLAN, { evidence: ev });
    expect(r.missing).toEqual([DESIGN[2]]);
    expect(r.unverified).toEqual([DESIGN[2]]);
    expect(r.needsContinuation).toBe(true);
    expect(r.untrackedTitle).toContain("spacing and visual hierarchy");
  });

  it("does not treat an up-front read the record omits as a gap", () => {
    const ev = evidenceOf(readAll());
    const r = checkSkillsRead({ skills_read: [] }, uiEditSet, UI_PLAN, {
      evidence: ev,
    });
    expect(r.missing).toEqual([]);
    expect(r.late).toEqual([]);
    expect(r.unverified).toEqual([]);
    expect(r.needsContinuation).toBe(false);
    expect(r.untrackedTitle).toBeNull();
    expect(r.evidence).toBe("transcript");
    expect(r.artifactWriteRefused).toBe(false);
  });

  it("marks reads after the first edit as late even when the record says up front", () => {
    const ev = evidenceOf(
      readAll().map((r) =>
        r.path === DESIGN[1] ? { ...r, afterEdit: true } : r,
      ),
    );
    const r = checkSkillsRead(
      { skills_read: [...TESTING_DOCS, ...DESIGN] },
      uiEditSet,
      UI_PLAN,
      { evidence: ev },
    );
    expect(r.late).toEqual([DESIGN[1]]);
    expect(r.untrackedTitle).toBe(
      "UI edits were checked against design guidance only after they were made — layout",
    );
  });

  it("lists both the skipped and the late guides in one note", () => {
    const ev = evidenceOf(
      readAll()
        .filter((r) => r.path !== DESIGN[2])
        .map((r) => (r.path === DESIGN[1] ? { ...r, afterEdit: true } : r)),
    );
    const r = checkSkillsRead({ skills_read: [] }, uiEditSet, UI_PLAN, {
      evidence: ev,
    });
    expect(r.missingDesign).toEqual([DESIGN[2]]);
    expect(r.late).toEqual([DESIGN[1]]);
    const body = r.untrackedBody as string;
    expect(body).toContain("skipped:");
    expect(body).toContain("read late:");
  });

  it("derives the design set from flow-ui-ux skill_docs on UI entries", () => {
    const editSet = [
      {
        file: "src/lib/components/A.svelte",
        skill_docs: [...TESTING_DOCS, DESIGN[0], DESIGN[1]],
      },
    ];
    const r = checkSkillsRead({ skills_read: TESTING_DOCS }, editSet, null);
    expect(r.missingDesign).toEqual([DESIGN[0], DESIGN[1]]);
    expect(r.untrackedTitle).toContain("general UI rules and layout");
  });

  it("falls back to self-report with a named skip, and flags an unreadable log", () => {
    const notFound = checkSkillsRead(
      { skills_read: [...TESTING_DOCS, ...DESIGN] },
      uiEditSet,
      UI_PLAN,
      {
        evidence: null,
        evidenceSkip: "transcript-not-found",
      },
    );
    expect(notFound.evidence).toBe("self-report");
    expect(notFound.evidenceSkip).toBe("transcript-not-found");
    expect(notFound.untrackedTitle).toBeNull();
    const unreadable = checkSkillsRead(
      { skills_read: [...TESTING_DOCS, ...DESIGN] },
      uiEditSet,
      UI_PLAN,
      {
        evidence: null,
        evidenceSkip: "transcript-unrecognized",
        transcripts: ["/home/u/.claude/projects/p/s/subagents/agent-x.jsonl"],
      },
    );
    expect(unreadable.untrackedTitle).toBe(EVIDENCE_UNREADABLE_TITLE);
    expect(checkIssueBody(unreadable.untrackedBody as string).misses).toEqual(
      [],
    );
    expect(unreadable.needsContinuation).toBe(false);
  });

  it("flags an unreadable log on a non-UI edit-set with no design paths", () => {
    const result = checkSkillsRead(
      { skills_read: TESTING_DOCS },
      [
        {
          file: "src/lib/db/repo.ts",
          intent: "i",
          expected_outcome: "o",
          skill_docs: TESTING_DOCS,
        },
      ],
      null,
      {
        evidence: null,
        evidenceSkip: "transcript-unrecognized",
        transcripts: ["/home/u/.claude/projects/p/s/subagents/agent-x.jsonl"],
      },
    );
    expect(result.untrackedTitle).toBe(EVIDENCE_UNREADABLE_TITLE);
    expect(result.missingDesign).toEqual([]);
    expect(result.needsContinuation).toBe(false);
  });
});

describe("flow-coder-skills-check CLI", () => {
  const artifactPath = path.join(tmp, "artifact.json");
  const editSetPath = path.join(tmp, "edit-set.json");
  fs.writeFileSync(
    artifactPath,
    JSON.stringify({ status: "complete", skills_read: TESTING_DOCS }),
  );
  fs.writeFileSync(editSetPath, JSON.stringify(uiEditSet));

  const emptyRoot = path.join(tmp, "empty-projects");
  fs.mkdirSync(emptyRoot, { recursive: true });
  const fakeResolve: Resolve = (skill, ref) => ({
    path: `/skills/${skill}/${ref ?? "SKILL.md"}`,
  });
  const cli = (args: string[], projectsRoot = emptyRoot, resolve?: Resolve) => {
    const out: string[] = [];
    const err: string[] = [];
    const status = run(
      args,
      {
        stdout: (x) => out.push(x),
        stderr: (x) => err.push(x),
      },
      { projectsRoot, resolve },
    );
    return { status, stdout: out.join(""), stderr: err.join("") };
  };

  it("runs end to end as a real process", () => {
    const r = spawnSync(
      "bun",
      [SCRIPT, "--artifact", artifactPath, "--edit-set-file", editSetPath],
      { encoding: "utf8", env: { ...process.env, HOME: tmp } },
    );
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout.trim());
    expect(out.needsContinuation).toBe(false);
    expect(out.evidence).toBe("self-report");
    expect(out.evidenceSkip).toBe("transcript-not-found");
  });

  it("discovers the coder transcript without --transcript and judges lateness from it", () => {
    const root = path.join(tmp, "projects");
    const dir = path.join(root, "p", "sess", "subagents");
    fs.mkdirSync(dir, { recursive: true });
    const ts = new Date(Date.now() + 1000).toISOString();
    const doc = TESTING_DOCS[0];
    const file = uiEditSet[0].file;
    const entries = [
      {
        type: "user",
        timestamp: ts,
        promptId: "p1",
        cwd: tmp,
        message: { content: `write ${artifactPath}` },
      },
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "w1",
              name: "Bash",
              input: { command: `python -c "open('${file}','w').write('x')"` },
            },
          ],
        },
      },
      {
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "w1", content: "ok" }],
        },
      },
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "r1",
              name: "Read",
              input: { file_path: doc },
            },
          ],
        },
      },
      {
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "r1", content: "ok" }],
        },
      },
    ];
    fs.writeFileSync(
      path.join(dir, "agent-x.jsonl"),
      `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`,
    );
    const prev = process.env.CLAUDE_CODE_SESSION_ID;
    process.env.CLAUDE_CODE_SESSION_ID = "sess";
    try {
      const r = cli(
        ["--artifact", artifactPath, "--edit-set-file", editSetPath],
        root,
      );
      const out = JSON.parse(r.stdout);
      expect(out.evidence).toBe("transcript");
      expect(out.late).toContain(doc);
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
      else process.env.CLAUDE_CODE_SESSION_ID = prev;
    }
  });

  it("falls back to self-report for a missing or unrecognized --transcript", () => {
    const junk = path.join(tmp, "junk.jsonl");
    fs.writeFileSync(junk, "not a transcript\n");
    const base = ["--artifact", artifactPath, "--edit-set-file", editSetPath];
    const missing = JSON.parse(
      cli([...base, "--transcript", path.join(tmp, "nope.jsonl")]).stdout,
    );
    expect(missing.evidence).toBe("self-report");
    expect(missing.evidenceSkip).toBe("transcript-not-found");
    const unreadable = JSON.parse(cli([...base, "--transcript", junk]).stdout);
    expect(unreadable.evidenceSkip).toBe("transcript-unrecognized");
    expect(unreadable.untrackedTitle).toBe(EVIDENCE_UNREADABLE_TITLE);
  });

  it("derives the design set from --plan none and prints one JSON verdict", () => {
    const r = cli(
      [
        "--artifact",
        artifactPath,
        "--edit-set-file",
        editSetPath,
        "--plan",
        "none",
      ],
      emptyRoot,
      fakeResolve,
    );
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout.trim());
    expect(out.missingDesign).toEqual(DESIGN.slice(0, 4));
    expect(out.unsupplied).toEqual([...DESIGN, COPY]);
    expect(out.untrackedTitle).toContain("UI edits skipped required design");
    expect(out.untrackedTitle).toContain(UNSUPPLIED_TITLE_PREFIX);
    expect(out.untrackedTitle).toContain(
      "Tailwind/shadcn component conventions",
    );
  });

  it("exits 2 on an unreadable --plan path and on the removed --design flag", () => {
    const base = ["--artifact", artifactPath, "--edit-set-file", editSetPath];
    expect(cli([...base, "--plan", path.join(tmp, "nope.md")]).status).toBe(2);
    expect(cli([...base, "--design", DESIGN[0]]).status).toBe(2);
  });

  describe("--plan auto", () => {
    const planText =
      "# PRD\n\n## Instrumentation\n\n- counter `x`\n\n# Task breakdown\n";
    const worktreeWithSet = () => {
      const wt = fs.mkdtempSync(path.join(tmp, "auto-wt-"));
      fs.mkdirSync(path.join(wt, ".flow-tmp"));
      const setFile = path.join(wt, ".flow-tmp", "coder-edit-set.json");
      fs.writeFileSync(
        setFile,
        JSON.stringify([{ file: "src/x.ts", skill_docs: TESTING_DOCS }]),
      );
      return { wt, setFile };
    };
    const args = (setFile: string, plan: string) => [
      "--artifact",
      artifactPath,
      "--edit-set-file",
      setFile,
      "--plan",
      plan,
    ];

    it("resolves <worktree>/.flow-tmp/plan.md", () => {
      const { wt, setFile } = worktreeWithSet();
      fs.writeFileSync(path.join(wt, ".flow-tmp", "plan.md"), planText);
      const r = cli(args(setFile, "auto"), emptyRoot, fakeResolve);
      const out = JSON.parse(r.stdout.trim());
      expect(out.unsupplied).toContain("/skills/flow-metrics/SKILL.md");
    });

    it("behaves as none, with a stderr note, when plan.md is missing", () => {
      const { setFile } = worktreeWithSet();
      const auto = cli(args(setFile, "auto"), emptyRoot, fakeResolve);
      const none = cli(args(setFile, "none"), emptyRoot, fakeResolve);
      expect(auto.status).toBe(0);
      expect(auto.stdout).toEqual(none.stdout);
      expect(auto.stderr).toContain("--plan auto:");
    });

    it("behaves as none, with a stderr note, when the edit-set is outside .flow-tmp", () => {
      const auto = cli(args(editSetPath, "auto"), emptyRoot, fakeResolve);
      const none = cli(args(editSetPath, "none"), emptyRoot, fakeResolve);
      expect(auto.status).toBe(0);
      expect(auto.stdout).toEqual(none.stdout);
      expect(auto.stderr).toContain("--plan auto:");
    });
  });

  it("exits 2 naming the flag on an empty or whitespace-only --plan", () => {
    const base = ["--artifact", artifactPath, "--edit-set-file", editSetPath];
    for (const plan of ["", "  "]) {
      const r = cli([...base, "--plan", plan]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain("--plan needs a non-empty value");
    }
  });

  it("exits 2 naming the flag on a blank --artifact or --edit-set-file", () => {
    for (const [flag, args] of [
      ["--artifact", ["--artifact", " ", "--edit-set-file", editSetPath]],
      ["--edit-set-file", ["--artifact", artifactPath, "--edit-set-file", ""]],
    ] as const) {
      const r = cli([...args]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`${flag} needs a non-empty value`);
    }
  });

  it("reports unsupplied metrics guidance from a plan file", () => {
    const planFile = path.join(tmp, "plan.md");
    fs.writeFileSync(
      planFile,
      "# PRD\n\n## Instrumentation\n\n- counter `x`\n\n# Task breakdown\n",
    );
    const setFile = path.join(tmp, "src-edit-set.json");
    fs.writeFileSync(
      setFile,
      JSON.stringify([{ file: "src/x.ts", skill_docs: TESTING_DOCS }]),
    );
    const r = cli(
      [
        "--artifact",
        artifactPath,
        "--edit-set-file",
        setFile,
        "--plan",
        planFile,
      ],
      emptyRoot,
      fakeResolve,
    );
    const out = JSON.parse(r.stdout.trim());
    expect(out.unsupplied).toEqual([
      "/skills/flow-metrics/SKILL.md",
      "/skills/flow-metrics/references/conventions.md",
    ]);
    expect(out.needsContinuation).toBe(true);
    expect(out.untrackedTitle).toBe(`${UNSUPPLIED_TITLE_PREFIX}metrics`);
    expect(checkIssueBody(out.untrackedBody).misses).toEqual([]);
  });

  it("requires the repo .flow/metrics.md when the edit-set sits in <worktree>/.flow-tmp", () => {
    const wt = fs.mkdtempSync(path.join(tmp, "wt-"));
    fs.mkdirSync(path.join(wt, ".flow-tmp"));
    fs.mkdirSync(path.join(wt, ".flow"));
    fs.writeFileSync(path.join(wt, ".flow", "metrics.md"), "# m\n");
    const planFile = path.join(wt, "plan.md");
    fs.writeFileSync(
      planFile,
      "# PRD\n\n## Instrumentation\n\n- counter `x`\n\n# Task breakdown\n",
    );
    const setFile = path.join(wt, ".flow-tmp", "coder-edit-set.json");
    fs.writeFileSync(
      setFile,
      JSON.stringify([{ file: "src/x.ts", skill_docs: TESTING_DOCS }]),
    );
    const r = cli(
      [
        "--artifact",
        artifactPath,
        "--edit-set-file",
        setFile,
        "--plan",
        planFile,
      ],
      emptyRoot,
      fakeResolve,
    );
    const out = JSON.parse(r.stdout.trim());
    expect(out.unsupplied).toContain(path.join(wt, ".flow", "metrics.md"));
  });

  it("accepts the inline --edit-set form", () => {
    const r = cli([
      "--artifact",
      artifactPath,
      "--edit-set",
      JSON.stringify(uiEditSet),
    ]);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout.trim()).needsContinuation).toBe(false);
  });

  it.each([
    ["missing --artifact", ["--edit-set-file", editSetPath]],
    ["missing edit-set", ["--artifact", artifactPath]],
    [
      "unreadable artifact",
      [
        "--artifact",
        path.join(tmp, "nope.json"),
        "--edit-set-file",
        editSetPath,
      ],
    ],
    ["unknown flag", ["--artifact", artifactPath, "--bogus", "x"]],
  ])("exits 2 on %s", (_label, args) => {
    const r = cli(args);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("flow-coder-skills-check");
  });

  it("exits 2 on an unparseable artifact", () => {
    const bad = path.join(tmp, "bad.json");
    fs.writeFileSync(bad, "{not json");
    const r = cli(["--artifact", bad, "--edit-set-file", editSetPath]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("not valid JSON");
  });

  it("exits 2 when the edit-set is not a JSON array", () => {
    const r = cli(["--artifact", artifactPath, "--edit-set", "{}"]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("JSON array");
  });
});
