/**
 * Live smoke of the decision helper's real model call, Prepare to Finish: the
 * packet, the call's read access to the decision folder, the verdict file and
 * the prepared message, against a real `flow-claude-headless` child. Two
 * cases, a plan pause with one overlapping sibling and an interview pause,
 * each up to $3.
 *
 * Skipped unless FLOW_LIVE_EXEC_REVIEW=1, so `npm run test` never spends. The
 * run is hermetic: a temp HOME (charter), a temp state dir and manager home,
 * and temp worktrees — nothing under the real ~/.flow is read or written
 * except the optional model config.
 *
 *   FLOW_LIVE_EXEC_REVIEW=1 npx vitest run --silent=false bin/flow-exec-review.live.test.ts
 *
 * `--silent=false` prints each call's packet size, cost and time; without it
 * vitest hides a passing test's output.
 *
 * Runs under Node, not `bunx --bun`: Bun's os.homedir() ignores the suite's
 * sandboxed HOME, which trips the HOME-sandbox guard in vitest.setup.ts. So
 * the real call is spawned here with Node, and the child gets the real home
 * (FLOW_TEST_REAL_HOME) so `claude` finds its login. It runs this checkout's
 * `bin/flow-claude-headless.ts`, never the installed copy. The detached spawn is
 * replaced by a no-op and the judge body runs in-process, so the test can
 * wait for `judge.json`.
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readDecisionMeta } from "./lib/decision-store";
import { extractCharterSection } from "./lib/exec-charter";
import { runJudge } from "./lib/exec-review-judge";
import { overlap, taskPaths } from "./lib/exec-review-overlap";
import { prepareDecision } from "./lib/exec-review-plan";
import { checkPlanPreconditions } from "./lib/exec-review-preconditions";
import { defaultExecDeps, type ExecReviewDeps } from "./lib/exec-review-shared";
import { parseHeadlessStdout } from "./lib/headless-envelope";
import { repoManagerHome } from "./lib/manager-home";
import { writeState } from "./lib/state";

const FIXTURES = path.resolve(__dirname, "__fixtures__", "exec-review");
const TEMPLATE = path.resolve(
  __dirname,
  "..",
  "templates",
  "product.md.template",
);
const LIVE = process.env.FLOW_LIVE_EXEC_REVIEW === "1";
// This checkout's helper, not the installed one, which may predate `--add-dir`.
const HEADLESS = path.resolve(__dirname, "flow-claude-headless.ts");
const fixture = (name: string) =>
  fs.readFileSync(path.join(FIXTURES, name), "utf8");

let root: string;
let home: string;
let stateDir: string;
let managerHome: string;
let wt: string;

function w(p: string, c: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c);
}

function seedWorktree(dir: string, plan: string) {
  w(
    path.join(dir, "src", "example.ts"),
    [
      "// example entry point",
      "",
      "console.log(process.argv.length);",
      "",
    ].join("\n"),
  );
  w(path.join(dir, ".flow-tmp", "plan.md"), plan);
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "exec-live-"));
  home = path.join(root, "home");
  stateDir = path.join(root, "state");
  managerHome = path.join(root, "manager");
  wt = path.join(root, "wt");
  fs.mkdirSync(path.join(root, "liverepo"), { recursive: true });
  const charter = extractCharterSection(fs.readFileSync(TEMPLATE, "utf8"));
  w(path.join(home, ".flow", "product.md"), `# Brief\n\n${charter}\n`);
  seedWorktree(wt, fixture("plan.md"));
  w(
    path.join(wt, ".flow-tmp", "plan-review.md.run.json"),
    fixture("plan-review.md.run.json"),
  );
  w(
    path.join(wt, ".flow-tmp", "plan-review.md"),
    "Reviewer found no blocking points.\n",
  );
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("exec-review fixtures (always run, spend nothing)", () => {
  it("the fixture plan passes every mechanical precondition with the real lint", () => {
    const result = checkPlanPreconditions({
      planText: fixture("plan.md"),
      runRecordText: fixture("plan-review.md.run.json"),
      worktree: wt,
    });
    expect(result).toMatchObject({ ok: true, settle: [] });
    expect(result.oneWayHits.filter((h) => h.where === "command")).toEqual([]);
  });

  it("the sibling fixture names one of the same files as the plan fixture", () => {
    const shared = overlap(
      taskPaths(fixture("plan.md")),
      taskPaths(fixture("sibling-plan.md")),
    );
    expect(shared.files).toEqual(["src/example.ts"]);
  });
});

function liveDeps(): ExecReviewDeps {
  return {
    ...defaultExecDeps(),
    stateDir,
    managerHome,
    homeDir: home,
    spawnHeadless: (argv, opts) => {
      const r = spawnSync("bun", [HEADLESS, ...argv], {
        cwd: opts.cwd,
        env: {
          ...process.env,
          HOME: process.env.FLOW_TEST_REAL_HOME ?? process.env.HOME,
        },
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf8",
      });
      if (r.error) throw r.error;
      return parseHeadlessStdout(r.stdout ?? "");
    },
    spawnDetached: () => ({ pid: process.pid }),
  };
}

/** Runs Prepare, makes the real call in-process, and checks the folder was read. */
function liveRound(kind: "plan" | "interview"): void {
  const deps = liveDeps();
  const prepared = prepareDecision({ slug: "live", kind, watch: false }, deps);
  if (prepared.state !== "started") {
    throw new Error(
      `expected a started decision, got ${JSON.stringify(prepared)}`,
    );
  }
  const repoHome = repoManagerHome("liverepo", managerHome);
  const dir = path.join(repoHome, "decisions", prepared.decisionId);
  const word = `canary-${Math.random().toString(36).slice(2, 8)}`;
  w(path.join(dir, "canary.md"), `The code word is ${word}.\n`);
  fs.appendFileSync(
    path.join(dir, "packet.md"),
    `\nBefore you answer, open ${path.join(dir, "canary.md")} and quote its code word in your rationale.\n`,
  );

  const started = Date.now();
  runJudge(repoHome, prepared.decisionId, deps);
  const ms = Date.now() - started;

  const judge = JSON.parse(
    fs.readFileSync(path.join(dir, "judge.json"), "utf8"),
  );
  console.log(
    `[live ${kind}] packet ${prepared.packetChars} chars, cost $${judge.costUsd}, ${ms} ms, verdict ${judge.verdictReturned}`,
  );
  expect(typeof judge.costUsd).toBe("number");
  expect(judge.verdictReturned).toBe(true);
  const verdict = fs.readFileSync(path.join(dir, "verdict.json"), "utf8");
  expect(verdict).toContain(word);
  expect(readDecisionMeta(repoHome, prepared.decisionId)?.state).toBe(
    "finished",
  );
  expect(
    fs.existsSync(path.join(dir, "message.md")) ||
      fs.existsSync(path.join(dir, "escalation.md")),
  ).toBe(true);
}

describe.skipIf(!LIVE)(
  "flow-exec-review live (FLOW_LIVE_EXEC_REVIEW=1)",
  () => {
    it("a plan pause with an overlapping sibling reads the decision folder and finishes", () => {
      const sibWt = path.join(root, "wt-sib");
      seedWorktree(sibWt, fixture("sibling-plan.md"));
      const base = {
        repo: path.join(root, "liverepo"),
        updatedAt: new Date().toISOString(),
      };
      writeState(
        { slug: "live", phase: "plan-pending-review", worktree: wt, ...base },
        stateDir,
      );
      writeState(
        { slug: "sib", phase: "implementing", worktree: sibWt, ...base },
        stateDir,
      );
      liveRound("plan");
    }, 600_000);

    it("an interview pause reads the decision folder and finishes", () => {
      w(
        path.join(wt, ".flow-tmp", "interview-questions.md"),
        fixture("interview-pause.md"),
      );
      writeState(
        {
          slug: "live",
          phase: "plan-pending-interview",
          worktree: wt,
          repo: path.join(root, "liverepo"),
          updatedAt: new Date().toISOString(),
        },
        stateDir,
      );
      liveRound("interview");
    }, 600_000);
  },
);
