import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseArgs,
  run,
  type Deps,
  type FanoutAggregate,
} from "./flow-blind-survey";
import { DELEGATE_MODEL_DEFAULTS } from "./lib/delegate-models";
import { defaultReadConfigFile } from "./lib/models-config";
import { DELEGATE_TIMEOUT_DEFAULTS, godurToSec } from "./lib/delegate-timeouts";

describe("judge limits", () => {
  it("keeps judge A at or above the 10-minute floor", () => {
    expect(
      godurToSec(DELEGATE_TIMEOUT_DEFAULTS.blindSurvey),
    ).toBeGreaterThanOrEqual(600);
  });
});

const MODEL_A = DELEGATE_MODEL_DEFAULTS.blindSurvey!;
const MODEL_B = DELEGATE_MODEL_DEFAULTS.blindSurveySecond!;

const JUDGE_PROSE =
  '### 1. Goal as understood\n\nShip a way to validate the user\'s method.\n\n### 2. Recommended method\n\n"Add a supervisor-side blind survey before discovery drafts a plan." It runs two model-pinned judges over a goal-only brief.\n\n### 3. Alternatives considered and why not\n\nA Task-tool judge sub-agent — rejected, off-limits by policy.\n\n### 4. Risks and what would change your mind\n\nCosts one extra fan-out call per feature pipeline.';

const BRIEF =
  "Ship a way to validate the user's proposed method before building it, so the pipeline builds the right thing.";
const DESCRIPTION =
  "Add a Task subagent that reads the whole plan and vetoes it before implementation starts.\nPause the pipeline and ask before proceeding.";

const BRIEF_FILE = "/wt/.flow-tmp/blind-survey-brief.md";
const DESCRIPTION_FILE = "/wt/.flow-tmp/blind-survey-description.txt";
const OUT = "/wt/.flow-tmp/blind-survey.md";
const WORKTREE = "/wt";
const BASE_ARGV = [
  "--brief-file",
  BRIEF_FILE,
  "--description-file",
  DESCRIPTION_FILE,
  "--out",
  OUT,
  "--worktree",
  WORKTREE,
];

function makeDeps(overrides: Partial<Deps> = {}): Deps & {
  calls: {
    fanout: Array<{
      manifestPath: string;
      outPath: string;
      concurrency: number;
    }>;
    writes: Array<{ path: string; contents: string }>;
    removed: string[];
    out: string[];
  };
  files: Map<string, string>;
} {
  const files = new Map<string, string>();
  const calls = {
    fanout: [] as Array<{
      manifestPath: string;
      outPath: string;
      concurrency: number;
    }>,
    writes: [] as Array<{ path: string; contents: string }>,
    removed: [] as string[],
    out: [] as string[],
  };
  const base: Deps = {
    runFanout: (input) => {
      calls.fanout.push(input);
      let manifest: Array<{ task: string; model: string; out?: string }> = [];
      try {
        manifest = JSON.parse(files.get(input.manifestPath) ?? "[]");
      } catch {
        manifest = [];
      }
      const entries = manifest.map((m, i) => {
        const artifactPath = m.out ?? `${input.outPath}.artifact.${i}.md`;
        files.set(artifactPath, JUDGE_PROSE);
        return { task: m.task, model: m.model, ran: true, artifactPath };
      });
      return {
        entries,
        anyRan: entries.length > 0,
        allSkipped: entries.length === 0,
      } as FanoutAggregate;
    },
    readConfig: defaultReadConfigFile,
    rename: (from, to) => {
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    readFile: (p) => {
      if (!files.has(p)) throw new Error(`ENOENT: ${p}`);
      return files.get(p)!;
    },
    writeFile: (p, c) => {
      calls.writes.push({ path: p, contents: c });
      files.set(p, c);
    },
    removeFile: (p) => {
      calls.removed.push(p);
      files.delete(p);
    },
    mkdirp: () => {},
    writeOut: (line) => calls.out.push(line),
    dirExists: () => true,
    fileExists: (p) => files.has(p),
  };
  files.set(BRIEF_FILE, BRIEF);
  files.set(DESCRIPTION_FILE, DESCRIPTION);
  return Object.assign(base, overrides, { calls, files });
}

const envelope = (deps: { calls: { out: string[] } }) =>
  JSON.parse(deps.calls.out[0] as string);

describe("parseArgs", () => {
  it("requires every flag", () => {
    expect(parseArgs([])).toEqual({ error: "--brief-file is required" });
    expect(parseArgs(["--brief-file", "/b.md"])).toEqual({
      error: "--description-file is required",
    });
    expect(
      parseArgs(["--brief-file", "/b.md", "--description-file", "/d.txt"]),
    ).toEqual({ error: "--out is required" });
  });

  it("--worktree is optional at parse time (checked at run() time instead)", () => {
    expect(
      parseArgs([
        "--brief-file",
        "/b.md",
        "--description-file",
        "/d.txt",
        "--out",
        "/o.md",
      ]),
    ).toMatchObject({
      briefFile: "/b.md",
      descriptionFile: "/d.txt",
      out: "/o.md",
      worktree: undefined,
    });
  });

  it("parses a full arg set", () => {
    expect(parseArgs(BASE_ARGV)).toEqual({
      briefFile: BRIEF_FILE,
      descriptionFile: DESCRIPTION_FILE,
      out: OUT,
      worktree: WORKTREE,
    });
  });

  it("rejects an unknown flag (e.g. --config, deliberately dropped)", () => {
    expect(parseArgs([...BASE_ARGV, "--config", "/c.json"])).toEqual({
      error: "unknown flag: --config",
    });
  });

  it("rejects a value-flag with no value", () => {
    expect(parseArgs(["--brief-file"])).toEqual({
      error: "--brief-file requires a value",
    });
  });
});

describe("run — brief-not-blind (mechanical blindness guard)", () => {
  it("fires on a verbatim 8-word run from the description, with no fanout call", () => {
    const deps = makeDeps({
      readFile: (p) => {
        if (p === BRIEF_FILE) {
          return "We should add a Task subagent that reads the whole plan and vetoes it.";
        }
        if (p === DESCRIPTION_FILE) return DESCRIPTION;
        throw new Error(`ENOENT: ${p}`);
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "brief-not-blind",
    });
    expect(deps.calls.fanout).toHaveLength(0);
    expect(deps.files.has(OUT)).toBe(false);
  });

  it("fires on a run copied from a digest-answer line appended to the description", () => {
    const deps = makeDeps({
      readFile: (p) => {
        if (p === BRIEF_FILE) {
          return "The plan should pause the pipeline and ask before proceeding with implementation.";
        }
        if (p === DESCRIPTION_FILE) return DESCRIPTION;
        throw new Error(`ENOENT: ${p}`);
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "brief-not-blind",
    });
    expect(deps.calls.fanout).toHaveLength(0);
  });
});

describe("run — happy path", () => {
  it("builds a 2-entry manifest at concurrency 1 with the pinned models/timeouts/addDirs", () => {
    const deps = makeDeps();
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(deps.calls.fanout).toHaveLength(1);
    expect(deps.calls.fanout[0]!.concurrency).toBe(1);
    const manifestWrite = deps.calls.writes.find(
      (w) => w.path === deps.calls.fanout[0]!.manifestPath,
    )!;
    const manifest = JSON.parse(manifestWrite.contents);
    expect(manifest).toHaveLength(2);
    expect(manifest[0]).toMatchObject({
      task: "blind-survey-judge-a",
      model: MODEL_A,
      timeout: DELEGATE_TIMEOUT_DEFAULTS.blindSurvey,
      addDirs: [WORKTREE],
    });
    expect(manifest[1]).toMatchObject({
      task: "blind-survey-judge-b",
      model: MODEL_B,
      timeout: DELEGATE_TIMEOUT_DEFAULTS.blindSurveySecond,
      addDirs: [WORKTREE],
    });
    expect(manifest[0].promptFile).toEqual(expect.any(String));
    expect(manifest[0].out).toEqual(expect.any(String));
    expect(manifest[1].promptFile).toEqual(expect.any(String));
    expect(manifest[1].out).toEqual(expect.any(String));
    const written = deps.calls.writes.map((w) => w.path);
    expect(written).toEqual(
      expect.arrayContaining([manifest[0].promptFile, manifest[1].promptFile]),
    );
  });

  it("passes configured judge limits to the manifest and writes the give-up to the limits file", () => {
    const deps = makeDeps({
      readConfig: () => ({
        delegate: { timeouts: { blindSurvey: "30m", blindSurveySecond: "9m" } },
      }),
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    const manifest = JSON.parse(
      deps.calls.writes.find(
        (w) => w.path === deps.calls.fanout[0]!.manifestPath,
      )!.contents,
    );
    expect(manifest[0].timeout).toBe("30m");
    expect(manifest[1].timeout).toBe("9m");
    expect(JSON.parse(deps.files.get(`${OUT}.limits.json`)!)).toEqual({
      limitsSec: { judgeA: 1800, judgeB: 540 },
      giveUpSec: 1800 + 540 + 300,
    });
  });

  it("writes the default give-up (A + B + 5 minutes) before the judges start", () => {
    const deps = makeDeps();
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(JSON.parse(deps.files.get(`${OUT}.limits.json`)!).giveUpSec).toBe(
      600 + 360 + 300,
    );
  });

  it("writes a prompt file per judge containing the brief and BLIND_FRAMING, never the description text", () => {
    const deps = makeDeps();
    run(BASE_ARGV, deps);
    const promptWrites = deps.calls.writes.filter((w) =>
      w.path.includes(".prompt"),
    );
    expect(promptWrites.length).toBeGreaterThanOrEqual(1);
    for (const w of promptWrites) {
      expect(w.contents).toContain(BRIEF);
      expect(w.contents).toMatch(
        /you do not know what solution the requester has in mind/,
      );
      expect(w.contents).not.toContain(DESCRIPTION.split("\n")[0]);
    }
  });

  it("emits ran:true with the survey file starting with the v1 marker", () => {
    const deps = makeDeps();
    expect(run(BASE_ARGV, deps)).toBe(0);
    const env = envelope(deps);
    expect(env.ran).toBe(true);
    expect(env.surveyPath).toBe(OUT);
    expect(env.skipReason).toBeNull();
    expect(
      deps.files.get(OUT)!.startsWith("<!-- flow-blind-survey v1 -->"),
    ).toBe(true);
  });

  it("cleans up scratch siblings on success", () => {
    const deps = makeDeps();
    run(BASE_ARGV, deps);
    expect(deps.files.has(`${OUT}.judge-a.prompt`)).toBe(false);
    expect(deps.files.has(`${OUT}.judge-b.prompt`)).toBe(false);
    expect(deps.files.has(`${OUT}.fanout-manifest.json`)).toBe(false);
    expect(deps.files.has(OUT)).toBe(true);
  });
});

describe("run — worktree gate", () => {
  it("skips with worktree-not-provided when --worktree is omitted", () => {
    const deps = makeDeps();
    const argv = [
      "--brief-file",
      BRIEF_FILE,
      "--description-file",
      DESCRIPTION_FILE,
      "--out",
      OUT,
    ];
    expect(run(argv, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "worktree-not-provided",
    });
    expect(deps.calls.fanout).toHaveLength(0);
  });

  it("skips with worktree-not-found when --worktree does not exist", () => {
    const deps = makeDeps({ dirExists: () => false });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "worktree-not-found",
    });
    expect(deps.calls.fanout).toHaveLength(0);
  });
});

describe("run — input files", () => {
  it("skips with brief-unreadable when the brief file read throws", () => {
    const deps = makeDeps({
      readFile: (p) => {
        if (p === BRIEF_FILE) throw new Error("ENOENT");
        if (p === DESCRIPTION_FILE) return DESCRIPTION;
        throw new Error(`ENOENT: ${p}`);
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "brief-unreadable",
    });
  });

  it("skips with description-unreadable when the description file read throws", () => {
    const deps = makeDeps({
      readFile: (p) => {
        if (p === BRIEF_FILE) return BRIEF;
        throw new Error(`ENOENT: ${p}`);
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "description-unreadable",
    });
  });

  it("skips with description-unreadable when the description file is empty, with no fanout call", () => {
    const deps = makeDeps();
    deps.files.set(DESCRIPTION_FILE, "");
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "description-unreadable",
    });
    expect(deps.calls.fanout).toHaveLength(0);
  });

  it("skips with brief-unreadable when the brief file is whitespace-only, with no fanout call", () => {
    const deps = makeDeps();
    deps.files.set(BRIEF_FILE, "  \n\t\n");
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "brief-unreadable",
    });
    expect(deps.calls.fanout).toHaveLength(0);
  });
});

describe("run — fanout skip propagation", () => {
  it("both judges agy-not-found ⇒ {ran:false, skipReason:'agy-not-found'} and no --out file", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        return {
          entries: manifest.map((m) => ({
            task: m.task,
            ran: false,
            skipReason: "agy-not-found",
          })),
          allSkipped: true,
        } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({ ran: false, skipReason: "agy-not-found" });
    expect(deps.files.has(OUT)).toBe(false);
  });

  it("judge B agy-timeout + judge A ok ⇒ ran:true, judges[1].skipReason judge-timeout, survey carries A's body", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string; model: string; out?: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m, i) => {
          if (m.task === "blind-survey-judge-b") {
            return { task: m.task, ran: false, skipReason: "agy-timeout" };
          }
          const artifactPath = m.out ?? `${input.outPath}.artifact.${i}.md`;
          deps.files.set(artifactPath, JUDGE_PROSE);
          return { task: m.task, model: m.model, ran: true, artifactPath };
        });
        return { entries, anyRan: true, allSkipped: false } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    const env = envelope(deps);
    expect(env.ran).toBe(true);
    expect(env.judges[1].skipReason).toBe("judge-timeout");
    const survey = deps.files.get(OUT)!;
    expect(survey).toContain(JUDGE_PROSE);
    expect(survey).toContain("_Judge B skipped: judge-timeout_");
  });

  it("a dispatched-class skip (judge-timeout) forwards exitCode/stderrTail and retains the judge's raw artifact as partialArtifactPath", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string; model: string; out?: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m, i) => {
          if (m.task === "blind-survey-judge-b") {
            // Simulate agy's --print-timeout kill: the raw --out file still
            // holds partial content, and the fanout entry carries the
            // dispatch's own diagnostics.
            deps.files.set(m.out!, "partial output before the kill...");
            return {
              task: m.task,
              ran: false,
              skipReason: "agy-timeout",
              exitCode: 1,
              stderrTail: "Error: timeout waiting for response",
            };
          }
          const artifactPath = m.out ?? `${input.outPath}.artifact.${i}.md`;
          deps.files.set(artifactPath, JUDGE_PROSE);
          return { task: m.task, model: m.model, ran: true, artifactPath };
        });
        return { entries, anyRan: true, allSkipped: false } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    const env = envelope(deps);
    expect(env.judges[1]).toMatchObject({
      ran: false,
      skipReason: "judge-timeout",
      exitCode: 1,
      stderrTail: "Error: timeout waiting for response",
      partialArtifactPath: `${OUT}.judge-b.md`,
    });
    // Retained, not swept by the scratch cleanup.
    expect(deps.files.has(`${OUT}.judge-b.md`)).toBe(true);
    expect(deps.calls.removed).not.toContain(`${OUT}.judge-b.md`);
  });

  it("a non-dispatched skip (agy-not-found) never emits partialArtifactPath even if the judge's --out path happens to exist", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string; model: string; out?: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m, i) => {
          if (m.task === "blind-survey-judge-b") {
            return { task: m.task, ran: false, skipReason: "agy-not-found" };
          }
          const artifactPath = m.out ?? `${input.outPath}.artifact.${i}.md`;
          deps.files.set(artifactPath, JUDGE_PROSE);
          return { task: m.task, model: m.model, ran: true, artifactPath };
        });
        return { entries, anyRan: true, allSkipped: false } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    const env = envelope(deps);
    expect(env.judges[1].skipReason).toBe("agy-not-found");
    expect(env.judges[1].partialArtifactPath).toBeUndefined();
  });

  it("a judge-B agy-model-unavailable skip surfaces as that reason and never emits partialArtifactPath even if the --out path exists", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string; model: string; out?: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m, i) => {
          if (m.task === "blind-survey-judge-b") {
            deps.files.set(m.out!, "stale partial");
            return {
              task: m.task,
              ran: false,
              skipReason: "agy-model-unavailable",
            };
          }
          const artifactPath = m.out ?? `${input.outPath}.artifact.${i}.md`;
          deps.files.set(artifactPath, JUDGE_PROSE);
          return { task: m.task, model: m.model, ran: true, artifactPath };
        });
        return { entries, anyRan: true, allSkipped: false } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    const env = envelope(deps);
    expect(env.judges[1].skipReason).toBe("agy-model-unavailable");
    expect(env.judges[1].partialArtifactPath).toBeUndefined();
    expect(deps.files.get(OUT)).toContain(
      "_Judge B skipped: agy-model-unavailable_",
    );
  });

  it("an empty entries array ⇒ fanout-error (fanout binary missing / usage-error / malformed aggregate, distinct from a per-entry agy-not-found)", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        return { allSkipped: true, entries: [] } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({ ran: false, skipReason: "fanout-error" });
    expect(deps.files.has(OUT)).toBe(false);
  });

  it("an aggregate with no entries field at all ⇒ fanout-error", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        return { allSkipped: true } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({ ran: false, skipReason: "fanout-error" });
    expect(deps.files.has(OUT)).toBe(false);
  });

  it("an artifact under 40 chars ⇒ judge-empty", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string; model: string; out?: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m, i) => {
          const artifactPath = m.out ?? `${input.outPath}.artifact.${i}.md`;
          deps.files.set(
            artifactPath,
            m.task === "blind-survey-judge-a" ? "too short" : JUDGE_PROSE,
          );
          return { task: m.task, model: m.model, ran: true, artifactPath };
        });
        return { entries, anyRan: true, allSkipped: false } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    const env = envelope(deps);
    expect(env.judges[0]).toMatchObject({
      skipReason: "judge-empty",
      partialArtifactPath: `${OUT}.judge-a.md`,
    });
    // The short artifact is still on disk (retained, not deleted).
    expect(deps.files.has(`${OUT}.judge-a.md`)).toBe(true);
  });

  it("a ran:true entry with no artifactPath ⇒ judge-empty (missing artifact, not just short)", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string; model: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m) => {
          if (m.task === "blind-survey-judge-a") {
            return { task: m.task, model: m.model, ran: true };
          }
          const artifactPath = `${input.outPath}.artifact.b.md`;
          deps.files.set(artifactPath, JUDGE_PROSE);
          return { task: m.task, model: m.model, ran: true, artifactPath };
        });
        return { entries, anyRan: true, allSkipped: false } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    const env = envelope(deps);
    expect(env.judges[0].skipReason).toBe("judge-empty");
    // No artifact was ever written for judge A's out path in this fixture,
    // so there is no evidence file to point at.
    expect(env.judges[0].partialArtifactPath).toBeUndefined();
  });

  it("A agy-not-authenticated + B agy-error ⇒ A's reason wins (both-skipped precedence)", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m) => ({
          task: m.task,
          ran: false,
          skipReason:
            m.task === "blind-survey-judge-a"
              ? "agy-not-authenticated"
              : "agy-error",
        }));
        return { entries, allSkipped: true } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "agy-not-authenticated",
    });
  });

  it("B agy-not-authenticated + A agy-error ⇒ A's reason (agy-error) wins regardless of order", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m) => ({
          task: m.task,
          ran: false,
          skipReason:
            m.task === "blind-survey-judge-a"
              ? "agy-error"
              : "agy-not-authenticated",
        }));
        return { entries, allSkipped: true } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({ ran: false, skipReason: "agy-error" });
  });

  it("judge A agy-timeout + judge B ok ⇒ ran:true, judges[0].skipReason judge-timeout, survey carries B's body (mirror of the B-skipped case)", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string; model: string; out?: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        const entries = manifest.map((m, i) => {
          if (m.task === "blind-survey-judge-a") {
            return { task: m.task, ran: false, skipReason: "agy-timeout" };
          }
          const artifactPath = m.out ?? `${input.outPath}.artifact.${i}.md`;
          deps.files.set(artifactPath, JUDGE_PROSE);
          return { task: m.task, model: m.model, ran: true, artifactPath };
        });
        return { entries, anyRan: true, allSkipped: false } as FanoutAggregate;
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    const env = envelope(deps);
    expect(env.ran).toBe(true);
    expect(env.judges[0].skipReason).toBe("judge-timeout");
    const survey = deps.files.get(OUT)!;
    expect(survey).toContain(JUDGE_PROSE);
    expect(survey).toContain("_Judge A skipped: judge-timeout_");
  });
});

describe("run — scratch cleanup on skip", () => {
  it("removes scratch siblings when a post-fanout skip fires", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        let manifest: Array<{ task: string }> = [];
        try {
          manifest = JSON.parse(deps.files.get(input.manifestPath) ?? "[]");
        } catch {
          manifest = [];
        }
        return {
          entries: manifest.map((m) => ({
            task: m.task,
            ran: false,
            skipReason: "agy-not-found",
          })),
          allSkipped: true,
        } as FanoutAggregate;
      },
    });
    run(BASE_ARGV, deps);
    expect(deps.files.has(`${OUT}.judge-a.prompt`)).toBe(false);
    expect(deps.files.has(`${OUT}.judge-b.prompt`)).toBe(false);
    expect(deps.files.has(`${OUT}.fanout-manifest.json`)).toBe(false);
    expect(deps.files.has(`${OUT}.fanout.json`)).toBe(false);
  });

  it("removes a pre-existing stale --out file even on an early skip", () => {
    const deps = makeDeps({
      readFile: (p) => {
        if (p === BRIEF_FILE) throw new Error("ENOENT");
        if (p === DESCRIPTION_FILE) return DESCRIPTION;
        throw new Error(`ENOENT: ${p}`);
      },
    });
    deps.files.set(OUT, "stale prior survey");
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(deps.files.has(OUT)).toBe(false);
    expect(deps.calls.removed).toContain(OUT);
  });

  it("removes scratch siblings when the fanout aggregate comes back with no entries", () => {
    const deps = makeDeps({
      runFanout: (input) => {
        deps.calls.fanout.push(input);
        return { allSkipped: true, entries: [] } as FanoutAggregate;
      },
    });
    run(BASE_ARGV, deps);
    expect(deps.files.has(`${OUT}.judge-a.prompt`)).toBe(false);
    expect(deps.files.has(`${OUT}.judge-b.prompt`)).toBe(false);
    expect(deps.files.has(`${OUT}.fanout-manifest.json`)).toBe(false);
    expect(deps.files.has(`${OUT}.fanout.json`)).toBe(false);
  });

  it("mkdirp throwing before the fanout call ⇒ survey-prep-failed, no fanout call", () => {
    const deps = makeDeps({
      mkdirp: () => {
        throw new Error("EACCES");
      },
    });
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "survey-prep-failed",
    });
    expect(deps.calls.fanout).toHaveLength(0);
  });

  it("a prompt-file write throwing before the fanout call ⇒ survey-prep-failed, no fanout call", () => {
    const deps = makeDeps();
    const realWriteFile = deps.writeFile;
    deps.writeFile = (p, c) => {
      if (p.endsWith(".prompt")) throw new Error("EACCES");
      return realWriteFile(p, c);
    };
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "survey-prep-failed",
    });
    expect(deps.calls.fanout).toHaveLength(0);
  });

  it("the final --out write throwing after both judges ran ⇒ survey-finalize-failed, and every scratch sibling (incl. the raw judge artifacts) is removed", () => {
    const deps = makeDeps();
    const realWriteFile = deps.writeFile;
    deps.writeFile = (p, c) => {
      if (p === OUT) throw new Error("EACCES");
      return realWriteFile(p, c);
    };
    expect(run(BASE_ARGV, deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "survey-finalize-failed",
    });
    expect(deps.files.has(`${OUT}.judge-a.prompt`)).toBe(false);
    expect(deps.files.has(`${OUT}.judge-b.prompt`)).toBe(false);
    expect(deps.files.has(`${OUT}.fanout-manifest.json`)).toBe(false);
    expect(deps.files.has(`${OUT}.fanout.json`)).toBe(false);
    expect(deps.files.has(`${OUT}.judge-a.md`)).toBe(false);
    expect(deps.files.has(`${OUT}.judge-b.md`)).toBe(false);
    expect(deps.files.has(OUT)).toBe(false);
  });
});

describe("run — diversity guard", () => {
  let originalHome: string | undefined;
  let tmp: string;
  let errSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    originalHome = process.env.HOME;
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "flow-blind-survey-home-"));
    process.env.HOME = tmp;
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    fs.rmSync(tmp, { recursive: true, force: true });
    errSpy.mockRestore();
  });

  it("falls back to the other pinned default and warns when blindSurveySecond equals blindSurvey", () => {
    fs.mkdirSync(path.join(tmp, ".flow"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, ".flow", "config.json"),
      JSON.stringify({ delegate: { models: { blindSurveySecond: MODEL_A } } }),
    );
    const deps = makeDeps();
    expect(run(BASE_ARGV, deps)).toBe(0);
    const manifestWrite = deps.calls.writes.find(
      (w) => w.path === deps.calls.fanout[0]!.manifestPath,
    )!;
    const manifest = JSON.parse(manifestWrite.contents);
    expect(manifest[1].model).not.toBe(manifest[0].model);
    expect(manifest[1].model).toBe(MODEL_B);
    const warned = errSpy.mock.calls.some((c: unknown[]) =>
      String(c[0]).includes("blindSurveySecond resolved equal to blindSurvey"),
    );
    expect(warned).toBe(true);
  });

  it("falls back to the other pinned default and warns when blindSurvey is pinned to the default second model (blindSurveySecond left unset)", () => {
    fs.mkdirSync(path.join(tmp, ".flow"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, ".flow", "config.json"),
      JSON.stringify({ delegate: { models: { blindSurvey: MODEL_B } } }),
    );
    const deps = makeDeps();
    expect(run(BASE_ARGV, deps)).toBe(0);
    const manifestWrite = deps.calls.writes.find(
      (w) => w.path === deps.calls.fanout[0]!.manifestPath,
    )!;
    const manifest = JSON.parse(manifestWrite.contents);
    expect(manifest[0].model).toBe(MODEL_B);
    expect(manifest[1].model).toBe(MODEL_A);
    expect(manifest[1].model).not.toBe(manifest[0].model);
    const warned = errSpy.mock.calls.some((c: unknown[]) =>
      String(c[0]).includes("blindSurveySecond resolved equal to blindSurvey"),
    );
    expect(warned).toBe(true);
  });

  it("falls back to the stand-in when judge B is written as a display name of judge A's id model", () => {
    fs.mkdirSync(path.join(tmp, ".flow"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, ".flow", "config.json"),
      JSON.stringify({
        delegate: {
          models: {
            blindSurvey: "gemini-4-carbon-medium",
            blindSurveySecond: "Gemini 4 Carbon (Medium)",
          },
        },
      }),
    );
    const deps = makeDeps();
    expect(run(BASE_ARGV, deps)).toBe(0);
    const manifest = JSON.parse(
      deps.calls.writes.find(
        (w) => w.path === deps.calls.fanout[0]!.manifestPath,
      )!.contents,
    );
    expect(manifest[0].model).toBe("gemini-4-carbon-medium");
    expect(manifest[1].model).toBe(DELEGATE_MODEL_DEFAULTS.blindSurveySecond);
  });

  it("falls back to the stand-in when judge A is written as a display name of judge B's default id", () => {
    fs.mkdirSync(path.join(tmp, ".flow"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, ".flow", "config.json"),
      JSON.stringify({
        delegate: { models: { blindSurvey: "Claude Opus 5.5 (High)" } },
      }),
    );
    const deps = makeDeps();
    expect(run(BASE_ARGV, deps)).toBe(0);
    const manifest = JSON.parse(
      deps.calls.writes.find(
        (w) => w.path === deps.calls.fanout[0]!.manifestPath,
      )!.contents,
    );
    expect(manifest[0].model).toBe("Claude Opus 5.5 (High)");
    expect(manifest[1].model).toBe(DELEGATE_MODEL_DEFAULTS.blindSurvey);
  });
});
