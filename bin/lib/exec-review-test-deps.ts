/**
 * Shared fakes for the decision-helper suites: a temp machine (charter,
 * pipeline state, worktree with a plan), an injected `ExecReviewDeps`, and a
 * decision seeder. No model call and no real spawn.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { computeDecisionHash } from "../flow-plan-review";
import {
  createDecision,
  type DecisionMeta,
  type PauseKey,
} from "./decision-store";
import { judgedDigest } from "./exec-review-docs";
import { defaultExecDeps, type ExecReviewDeps } from "./exec-review-shared";
import type { HeadlessEnvelope } from "./headless-envelope";
import { repoManagerHome } from "./manager-home";
import { readState, type PipelineState } from "./state";

export const CHARTER =
  "# Brief\n\n## Deciding on my behalf\n\n1. goal first\n\n### Standing corrections\n";
export const RUN = JSON.stringify({
  reviewers: [{ model: "Gemini", ran: true, lensesEngaged: 7 }],
});

export const goodVerdict = (over: object = {}) => ({
  decision: "approve",
  doorType: "two-way",
  confidence: "high",
  rationale: "the design settles it",
  evidence: ["src/feat.ts:10"],
  points: [],
  recommendation: "go ahead",
  undo: "redirect the plan",
  ...over,
});

export type PlanOpts = {
  /** Text placed before the Recommendation section (a whole `## ` section may go here). */
  extra?: string;
  rec?: string;
  acceptance?: string;
  /** An extra line inside the task's Contract block. */
  contractLine?: string;
  /** Replaces the review-hash comment, to make the cross-model review stale. */
  hash?: string;
};

export function planWith(files: string[], o: PlanOpts = {}): string {
  const plan = `# PRD

# Title

**Goal:** Do it.

## Request vetting

- **Verdict:** adopt

${o.extra ?? ""}
## Recommendation

${o.rec ?? "**Proceed** — go."}

# Task breakdown

### Task 1: T

- **Description:** d
- **Contract:**
  - **Files:** edit ${files.map((f) => `\`${f}\``).join(", ")}.${o.contractLine ? `\n  - ${o.contractLine}` : ""}
- **Acceptance criteria:** ${o.acceptance ?? "`npx vitest run x`"}
`;
  return `${plan}\n<!-- flow-plan-review-hash: ${o.hash ?? computeDecisionHash(plan)} -->\n`;
}

export type Call = { argv: string[]; cwd: string; prompt: string };

export type Env = {
  root: string;
  homeDir: string;
  stateDir: string;
  managerHome: string;
  repoName: string;
  repoHome: string;
  wt: string;
  calls: Call[];
  spawns: string[][];
  events: Array<Record<string, unknown>>;
  alive: Set<number>;
  reply: { env: HeadlessEnvelope; result?: unknown };
  spawn: { result: { pid: number } | null };
  deps: (over?: Partial<ExecReviewDeps>) => ExecReviewDeps;
  put: (p: string, c: string) => void;
  addPipeline: (
    slug: string,
    over?: Partial<PipelineState>,
    plan?: string,
  ) => PipelineState;
  seed: (over?: Partial<DecisionMeta>) => DecisionMeta;
  cleanup: () => void;
};

export function makeEnv(): Env {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "execreview-"));
  const repoName = "myrepo";
  const repoDir = path.join(root, repoName);
  fs.mkdirSync(repoDir, { recursive: true });
  const managerHome = path.join(root, "manager");
  const env: Env = {
    root,
    homeDir: path.join(root, "home"),
    stateDir: path.join(root, "state"),
    managerHome,
    repoName,
    repoHome: repoManagerHome(repoName, managerHome),
    wt: path.join(root, "wt-feat"),
    calls: [],
    spawns: [],
    events: [],
    alive: new Set([process.pid]),
    reply: { env: { ran: true, total_cost_usd: 0.3 }, result: undefined },
    spawn: { result: { pid: 4242 } },
    put: (p, c) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, c);
    },
    deps: () => {
      throw new Error("replaced below");
    },
    addPipeline: () => {
      throw new Error("replaced below");
    },
    seed: () => {
      throw new Error("replaced below");
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
  let tick = 0;
  let nth = 0;
  env.deps = (over = {}) => ({
    ...defaultExecDeps(),
    stateDir: env.stateDir,
    managerHome,
    homeDir: env.homeDir,
    readConfig: () => ({ manager: { planApproval: "decide" } }),
    now: () => new Date(Date.UTC(2026, 9, 26, 1, 2, 3 + tick++)),
    random: () => (nth++).toString(16).padStart(4, "0"),
    recordEvent: (_e, a) => void env.events.push(a),
    notify: () => {},
    preconditions: {
      fileExists: () => true,
      lineCount: () => 1000,
      lint: () => [],
    },
    spawnDetached: (argv) => {
      env.spawns.push(argv);
      return env.spawn.result;
    },
    pidAlive: (pid) => env.alive.has(pid),
    spawnHeadless: (argv, opts) => {
      env.calls.push({
        argv,
        cwd: opts.cwd,
        prompt: fs.readFileSync(
          argv[argv.indexOf("--prompt-file") + 1],
          "utf8",
        ),
      });
      const out = argv[argv.indexOf("--out") + 1];
      const { env: e, result } = env.reply;
      if (e.ran && result !== undefined) {
        env.put(
          out,
          JSON.stringify({
            result:
              typeof result === "string" ? result : JSON.stringify(result),
          }),
        );
        return { artifact: out, ...e };
      }
      return e;
    },
    ...over,
  });
  env.addPipeline = (slug, over = {}, plan = planWith([`src/${slug}.ts`])) => {
    const wt = slug === "feat" ? env.wt : path.join(root, `wt-${slug}`);
    env.put(path.join(wt, ".flow-tmp", "plan.md"), plan);
    env.put(path.join(wt, ".flow-tmp", "plan-review.md.run.json"), RUN);
    env.put(path.join(wt, ".flow-tmp", "plan-review.md"), "cross-model prose");
    const state = {
      slug,
      phase: "plan-pending-review",
      repo: repoDir,
      worktree: wt,
      updatedAt: "2026-10-26T00:00:00.000Z",
      ...over,
    } as PipelineState;
    env.put(
      path.join(env.stateDir, `${slug}.json`),
      `${JSON.stringify(state, null, 2)}\n`,
    );
    return state;
  };
  env.seed = (over = {}) => {
    const n = fs.existsSync(path.join(env.repoHome, "decisions"))
      ? fs.readdirSync(path.join(env.repoHome, "decisions")).length
      : 0;
    const meta: DecisionMeta = {
      id: `plan-seed-${n}`,
      repo: repoName,
      slug: "feat",
      kind: "plan",
      pauseKey: "plan-approval" as PauseKey,
      stamp: "plan-pending-review@2026-10-26T00:00:00.000Z",
      state: "queued",
      createdAt: new Date(Date.UTC(2026, 9, 26, 0, 0, n)).toISOString(),
      taskPaths: [],
      evidenceKey: `seed-${n}`,
      snapshotAt: new Date(Date.UTC(2026, 9, 26, 0, 0, n)).toISOString(),
      ...over,
    };
    const pipeline = readState(meta.slug, env.stateDir);
    if (pipeline && meta.screenedSha === undefined) {
      meta.screenedSha = judgedDigest(meta.kind, pipeline, {
        readFile: (p) => fs.readFileSync(p, "utf8"),
        stateDir: env.stateDir,
      });
    }
    createDecision(env.repoHome, meta);
    return meta;
  };
  env.put(path.join(env.homeDir, ".flow", "product.md"), CHARTER);
  env.addPipeline("feat");
  return env;
}

export const FQ_ROUND = [
  "Q1. Which store? still-open",
  "  a) sqlite",
  "  b) json files",
  "  Recommended: a — fewer files [confidence: high]",
  "  Flips if: the data must be hand-edited.",
  "Q2. Name the flag? still-open",
  "  A short name.",
  "  Recommended: use the existing pattern",
].join("\n");

export const FQ_REQUEST = "Add an export command that writes the run as CSV.";

/** A pipeline at its first questions: no working copy yet, the round in `state.interview`, the request file written. */
export function firstQuestions(
  env: Env,
  over: Partial<PipelineState> = {},
  request: string | null = FQ_REQUEST,
) {
  const state = env.addPipeline("feat", {
    phase: "triage-pending-interview",
    worktree: undefined,
    interview: FQ_ROUND,
    ...over,
  });
  if (request !== null) {
    env.put(path.join(env.stateDir, "feat.request.md"), request);
  }
  return state;
}
