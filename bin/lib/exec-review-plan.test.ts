import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { managerDir } from "./epic-manage-state";
import { upsertGrant } from "./manager-grants";
import { appendNote } from "./manager-notes";
import { appendManagerLog, readManagerLog } from "./manager-log";
import { computeDecisionHash } from "../flow-plan-review";
import {
  derivePlanRound,
  stampBullet,
  upsertStamp,
} from "./exec-review-record";
import {
  defaultExecDeps,
  type ExecReviewDeps,
  type HeadlessEnvelope,
} from "./exec-review-shared";
import { runPlanReview } from "./exec-review-plan";
import { skipTextFor } from "./exec-review-skip-text";
import type { PreconditionId } from "./exec-review-preconditions";
import { writeState } from "./state";

const PLAN = `# PRD

# Title

**Goal:** Do it.

## Request vetting

- **Verdict:** adopt

## Recommendation

**Proceed** — go.

# Task breakdown

### Task 1: T

- **Description:** d
- **Contract:**
  - **Files:** edit x.
- **Acceptance criteria:** \`npx vitest run x\`
`;
const planWithHash = `${PLAN}\n<!-- flow-plan-review-hash: ${computeDecisionHash(PLAN)} -->\n`;
const RUN = JSON.stringify({
  reviewers: [{ model: "Gemini", ran: true, lensesEngaged: 7 }],
});
const CHARTER =
  "# Brief\n\n## Deciding on my behalf\n\n1. goal first\n\n### Standing corrections\n";

let root: string;
let home: string;
let stateDir: string;
let managerHome: string;
let wt: string;
let calls: Array<{ argv: string[]; cwd: string; prompt: string }>;
let events: Array<Record<string, unknown>>;
let reply: (call: number) => { env: HeadlessEnvelope; result?: unknown };
let tick: number;

function w(p: string, c: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c);
}

const good = (over: object = {}) => ({
  decision: "approve",
  doorType: "two-way",
  confidence: "high",
  rationale: "the design settles it",
  evidence: ["bin/lib/state.ts:10"],
  undo: "redirect the plan",
  ...over,
});

function deps(over: Partial<ExecReviewDeps> = {}): ExecReviewDeps {
  const base = defaultExecDeps();
  return {
    ...base,
    stateDir,
    managerHome,
    homeDir: home,
    readConfig: () => undefined,
    now: () => new Date(Date.UTC(2026, 9, 26, 1, 2, 3 + tick++)),
    random: () => "ab12",
    recordEvent: (_e, a) => void events.push(a),
    preconditions: {
      fileExists: () => true,
      lineCount: () => 1000,
      lint: () => [],
    },
    spawnHeadless: (argv, opts) => {
      calls.push({
        argv,
        cwd: opts.cwd,
        prompt: fs.readFileSync(
          argv[argv.indexOf("--prompt-file") + 1],
          "utf8",
        ),
      });
      const r = reply(calls.length);
      const out = argv[argv.indexOf("--out") + 1];
      if (r.env.ran) {
        w(
          out,
          JSON.stringify({
            result:
              typeof r.result === "string"
                ? r.result
                : JSON.stringify(r.result),
          }),
        );
        return { artifact: out, ...r.env };
      }
      return r.env;
    },
    ...over,
  };
}

const arg = (i: number, flag: string) => {
  const a = calls[i].argv;
  return a[a.indexOf(flag) + 1];
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "execplan-"));
  home = path.join(root, "home");
  stateDir = path.join(root, "state");
  managerHome = path.join(root, "manager");
  wt = path.join(root, "wt");
  calls = [];
  events = [];
  tick = 0;
  reply = () => ({ env: { ran: true, total_cost_usd: 0.3 }, result: good() });
  w(path.join(home, ".flow", "product.md"), CHARTER);
  w(path.join(wt, ".flow-tmp", "plan.md"), planWithHash);
  w(path.join(wt, ".flow-tmp", "plan-review.md.run.json"), RUN);
  w(path.join(wt, ".flow-tmp", "plan-review.md"), "cross-model prose");
  w(
    path.join(wt, ".flow-tmp", "pr-description-draft.md"),
    "## TLDR\n\nx\n\n## Key decisions\n\n- existing\n\n## Test Steps\n\n- [ ] a\n",
  );
  w(
    path.join(wt, ".flow", "epics", "e1", "manifest.json"),
    JSON.stringify({
      epicId: "e1",
      prompt: "p",
      createdAt: "t",
      features: [{ id: "f1", title: "One", description: "d", dependsOn: [] }],
    }),
  );
  w(
    path.join(wt, ".flow", "epics", "e1", "design.md"),
    "**Goal:** epic goal\n\n### f1 · One\n\nfeature design\n\n### f2 · Two\n\nother\n",
  );
  writeState(
    {
      slug: "feat",
      phase: "planning",
      repo: root,
      worktree: wt,
      updatedAt: "2026-10-26T00:00:00.000Z",
      epic: { slug: "e1", featureId: "f1" },
    },
    stateDir,
  );
  upsertGrant(
    {
      scope: "epic:e1",
      classes: ["plan"],
      grantedAt: "t",
      grantedBy: "owner-cli",
    },
    managerHome,
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const run = (d = deps()) => runPlanReview({ slug: "feat", epic: "e1" }, d);
const log = () => readManagerLog({ epic: "e1" }, managerHome);

describe("daily budget", () => {
  const seedSpend = (usd: number) =>
    appendManagerLog(
      {
        ts: new Date(Date.UTC(2026, 9, 26, 1, 0, 0)).toISOString(),
        kind: "exec-decision",
        repo: "unknown",
        slug: "spender",
        exec: { decisionId: "x", reviewKind: "plan", costUsd: usd },
      },
      { home: managerHome },
    );

  it("skips before any headless call once the cap is reached, logs one alert and notifies once", () => {
    seedSpend(300);
    const notified: string[][] = [];
    const d = deps({ notify: (a) => void notified.push(a) });
    const r = run(d);
    expect(r).toMatchObject({
      ran: false,
      skipReason: "daily-budget-reached",
      skipText:
        "today's spending limit for executive reviews is reached, so this decision is yours",
    });
    expect(calls).toHaveLength(0);
    run(d);
    expect(calls).toHaveLength(0);
    expect(notified).toHaveLength(1);
    expect(notified[0]).toContain("waiting");
    expect(notified[0].join(" ")).toContain("spender $300.00");
    expect(log().filter((e) => e.kind === "budget-alert")).toHaveLength(0);
    expect(
      readManagerLog({}, managerHome).filter((e) => e.kind === "budget-alert"),
    ).toHaveLength(1);
    expect(log().filter((e) => e.kind === "exec-skip")).toHaveLength(2);
  });

  it("still runs the review while spend is under the cap", () => {
    seedSpend(299);
    const r = run(deps({ notify: () => {} }));
    expect(r.ran).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("honours a configured cap", () => {
    seedSpend(2);
    const r = run(
      deps({
        notify: () => {},
        readConfig: () => ({ manager: { dailyBudgetUsd: 1 } }),
      }),
    );
    expect(r).toMatchObject({ ran: false, skipReason: "daily-budget-reached" });
  });
});

describe("grant scope", () => {
  it("makes zero calls, logs nothing, and records no telemetry without a grant", () => {
    fs.rmSync(path.join(managerHome, "grants.json"));
    const r = run();
    expect(r).toMatchObject({ ran: false, skipReason: "no-grant" });
    expect(calls).toHaveLength(0);
    expect(fs.existsSync(path.join(managerHome, "log.jsonl"))).toBe(false);
    expect(events).toHaveLength(0);
  });

  it("a relay-only grant never runs a paid review", () => {
    fs.rmSync(path.join(managerHome, "grants.json"));
    upsertGrant(
      {
        scope: "epic:e1",
        classes: ["relay"],
        grantedAt: "t",
        grantedBy: "owner-cli",
      },
      managerHome,
    );
    expect(run()).toMatchObject({ ran: false, skipReason: "no-grant" });
    expect(calls).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("refuses another epic's expectation and an unknown slug without spending", () => {
    expect(
      runPlanReview({ slug: "feat", epic: "other" }, deps()),
    ).toMatchObject({
      ran: false,
      skipReason: "other-epic",
    });
    expect(runPlanReview({ slug: "ghost", epic: "e1" }, deps())).toMatchObject({
      ran: false,
      skipReason: "state-missing",
    });
    expect(calls).toHaveLength(0);
  });
});

describe("loose pipeline under a pipeline grant", () => {
  const loose = () => runPlanReview({ slug: "loose" }, deps());

  beforeEach(() => {
    writeState(
      {
        slug: "loose",
        phase: "planning",
        repo: root,
        worktree: wt,
        updatedAt: "2026-10-26T00:00:00.000Z",
      },
      stateDir,
    );
    writeState(
      {
        slug: "sibling",
        phase: "implementing",
        repo: root,
        updatedAt: "2026-10-26T00:00:00.000Z",
      },
      stateDir,
    );
    writeState(
      {
        slug: "shipped",
        phase: "merged",
        repo: root,
        updatedAt: "2026-10-26T00:00:00.000Z",
      },
      stateDir,
    );
    writeState(
      {
        slug: "elsewhere",
        phase: "implementing",
        repo: "/other/proj",
        updatedAt: "2026-10-26T00:00:00.000Z",
      },
      stateDir,
    );
    fs.rmSync(path.join(managerHome, "grants.json"));
    upsertGrant(
      {
        scope: "pipeline:loose",
        classes: ["plan"],
        grantedAt: "t",
        grantedBy: "owner-cli",
      },
      managerHome,
    );
  });

  it("omits the design and manifest, lists same-repo siblings, and logs slug + repo with no epic", () => {
    const r = loose();
    expect(r).toMatchObject({ ran: true, action: "approve" });
    const prompt = calls[0].prompt;
    expect(prompt).toContain("none — loose pipeline (no epic)");
    expect(prompt).not.toContain("epic goal");
    expect(prompt).toContain("- loose (sibling) phase=implementing pr=none");
    expect(prompt).not.toContain("(shipped)");
    expect(prompt).not.toContain("elsewhere");
    expect(prompt).toContain("(feat)");
    const entries = readManagerLog({ slug: "loose" }, managerHome);
    const d = entries.find((e) => e.kind === "exec-decision");
    expect(d).toMatchObject({ slug: "loose", repo: path.basename(root) });
    expect(d?.epic).toBeUndefined();
    const draft = fs.readFileSync(
      path.join(wt, ".flow-tmp", "pr-description-draft.md"),
      "utf8",
    );
    expect(draft).toContain("flow grant pipeline:loose --autonomy off.");
  });

  it("skips with no-grant when the pipeline grant is withdrawn", () => {
    fs.rmSync(path.join(managerHome, "grants.json"));
    expect(loose()).toMatchObject({ ran: false, skipReason: "no-grant" });
    expect(calls).toHaveLength(0);
  });
});

describe("skips before spend", () => {
  it("charter-missing when the user brief has no charter section", () => {
    w(path.join(home, ".flow", "product.md"), "# Brief only\n");
    const r = run();
    expect(r).toMatchObject({ ran: false, skipReason: "charter-missing" });
    expect(calls).toHaveLength(0);
    expect(log().map((e) => e.kind)).toEqual(["exec-skip"]);
    expect(log()[0].reason).toBe("charter-missing");
  });

  it("charter-too-long", () => {
    w(path.join(home, ".flow", "product.md"), `${CHARTER}${"x".repeat(9000)}`);
    expect(run()).toMatchObject({ ran: false, skipReason: "charter-too-long" });
  });

  it("names the failed precondition, logs it, and spends nothing", () => {
    w(
      path.join(wt, ".flow-tmp", "plan-review.md.run.json"),
      JSON.stringify({ reviewers: [] }),
    );
    const r = run();
    expect(r).toMatchObject({
      ran: false,
      skipReason: "precondition-failed",
      failedPrecondition: "cross-model-not-engaged",
    });
    expect(calls).toHaveLength(0);
    expect(log()[0]).toMatchObject({
      kind: "exec-skip",
      reason: "precondition-failed",
    });
    expect(events[0]).toMatchObject({
      precondition: "cross-model-not-engaged",
    });
  });

  it("plan-unreadable when plan.md is gone", () => {
    fs.rmSync(path.join(wt, ".flow-tmp", "plan.md"));
    expect(run()).toMatchObject({ ran: false, skipReason: "plan-unreadable" });
  });
});

describe("headless failures pause with the forwarded reason", () => {
  it("forwards a budget skip and logs the spend", () => {
    reply = () => ({
      env: { ran: false, skipReason: "budget-exceeded", total_cost_usd: 3.1 },
    });
    const r = run();
    expect(r).toMatchObject({ ran: false, skipReason: "budget-exceeded" });
    expect(log()[0]).toMatchObject({
      kind: "exec-skip",
      reason: "budget-exceeded",
    });
    expect(log()[0].exec?.costUsd).toBe(3.1);
  });

  it("skips with envelope-invalid when the reply fails validation", () => {
    reply = () => ({ env: { ran: true }, result: "I could not decide" });
    expect(run()).toMatchObject({ ran: false, skipReason: "envelope-invalid" });
    reply = () => ({
      env: { ran: true },
      result: good({ confidence: "certain" }),
    });
    const r = run();
    expect(r).toMatchObject({ ran: false, skipReason: "envelope-invalid" });
    expect(log().every((e) => e.kind === "exec-skip")).toBe(true);
  });

  it("skips with headless-error and a skipText when the child returns no envelope", () => {
    const r = run(deps({ spawnHeadless: () => ({}) }));
    expect(r).toMatchObject({
      ran: false,
      skipReason: "headless-error",
      skipText: skipTextFor("headless-error"),
    });
    expect(log()[0]).toMatchObject({
      kind: "exec-skip",
      reason: "headless-error",
    });
  });

  it("treats a missing artifact as an invalid envelope", () => {
    expect(
      run(
        deps({
          spawnHeadless: () => ({
            ran: true,
            artifact: path.join(root, "nope.json"),
          }),
        }),
      ),
    ).toMatchObject({ ran: false, skipReason: "envelope-invalid" });
  });
});

describe("skipText", () => {
  it("is carried on every ran:false result", () => {
    w(path.join(home, ".flow", "product.md"), "# Brief only\n");
    expect(run()).toMatchObject({
      ran: false,
      skipText: expect.stringContaining("Deciding on my behalf"),
    });
    w(path.join(home, ".flow", "product.md"), CHARTER);
    w(
      path.join(wt, ".flow-tmp", "plan-review.md.run.json"),
      JSON.stringify({ reviewers: [] }),
    );
    expect(run()).toMatchObject({
      ran: false,
      skipReason: "precondition-failed",
      skipText: skipTextFor("precondition-failed", "cross-model-not-engaged"),
    });
  });
});

describe("approve", () => {
  it("defers an approve whose evidence anchors resolve to no real worktree file", () => {
    const r = run(
      deps({
        preconditions: {
          fileExists: (p) => !p.endsWith("state.ts"),
          lineCount: () => 1000,
          lint: () => [],
        },
      }),
    );
    expect(r).toMatchObject({ ran: true, action: "defer" });
    if (!r.ran) throw new Error("unreachable");
    expect(r.demotions.join(" ")).toContain("no evidence anchor resolves");
    expect(r.deferText).toContain("none of its evidence points at a real file");
    expect(r.disclosure).toBeUndefined();
    const draft = fs.readFileSync(
      path.join(wt, ".flow-tmp", "pr-description-draft.md"),
      "utf8",
    );
    expect(draft).not.toContain("decision plan-");
    expect(log().find((e) => e.kind === "exec-decision")?.exec?.action).toBe(
      "defer",
    );
  });

  it("defers an approve whose cited line is past the end of the file", () => {
    const r = run(
      deps({
        preconditions: {
          fileExists: () => true,
          lineCount: () => 5,
          lint: () => [],
        },
      }),
    );
    expect(r).toMatchObject({ ran: true, action: "defer" });
  });

  it("logs the decision, stamps the draft PR body, and discloses", () => {
    const r = run();
    expect(r).toMatchObject({
      ran: true,
      action: "approve",
      round: 1,
      costUsd: 0.3,
    });
    if (!r.ran) throw new Error("unreachable");
    expect(r.disclosure).toBe(
      `Approved by the epic executive under your grant (decision ${r.decisionId})`,
    );
    expect(r.decisionId).toMatch(/^plan-20261026T\d{6}-ab12$/);

    const d = log().find((e) => e.kind === "exec-decision");
    expect(d?.exec).toMatchObject({
      decisionId: r.decisionId,
      reviewKind: "plan",
      action: "approve",
      confidence: "high",
      doorType: "two-way",
      rationale: "the design settles it",
      model: "opus",
      effort: "high",
    });

    const draft = fs.readFileSync(
      path.join(wt, ".flow-tmp", "pr-description-draft.md"),
      "utf8",
    );
    expect(draft).toContain(
      `- **Plan approved by the epic executive under your grant (decision ${r.decisionId}):**`,
    );
    expect(draft).toContain("Undo: redirect the plan.");
    expect(draft).toContain(
      "To withdraw this grant: flow grant epic:e1 --autonomy off.",
    );
    expect(draft.indexOf("Plan approved")).toBeGreaterThan(
      draft.indexOf("- existing"),
    );
    expect(draft.indexOf("Plan approved")).toBeLessThan(
      draft.indexOf("## Test Steps"),
    );
    expect(events.at(-1)).toMatchObject({ action: "approve", model: "opus" });
  });

  it("calls the headless child with the capped, read-only, resolved-model argv", () => {
    run();
    expect(calls).toHaveLength(1);
    expect(calls[0].cwd).toBe(wt);
    expect(arg(0, "--model")).toBe("opus");
    expect(arg(0, "--effort")).toBe("high");
    expect(arg(0, "--allowed-tools")).toBe("Read,Grep,Glob");
    expect(arg(0, "--max-budget-usd")).toBe("3");
    expect(arg(0, "--max-turns")).toBe("25");
    expect(arg(0, "--timeout-sec")).toBe("480");
    expect(arg(0, "--out")).toContain(
      path.join(wt, ".flow-tmp", "exec-review-plan-"),
    );
    expect(arg(0, "--prompt-file").startsWith(wt)).toBe(false);
  });

  it("takes the model from manager.json, then config", () => {
    w(
      path.join(managerDir("e1", stateDir), "manager.json"),
      JSON.stringify({ model: "sonnet", effort: "medium" }),
    );
    run();
    expect([arg(0, "--model"), arg(0, "--effort")]).toEqual([
      "sonnet",
      "medium",
    ]);
    fs.rmSync(path.join(managerDir("e1", stateDir), "manager.json"));
    calls = [];
    run(
      deps({
        readConfig: () => ({
          models: { manager: "fable" },
          efforts: { manager: "max" },
        }),
      }),
    );
    expect([arg(0, "--model"), arg(0, "--effort")]).toEqual(["fable", "max"]);
  });

  it("demotes a medium-confidence approve to defer and stamps nothing", () => {
    reply = () => ({
      env: { ran: true },
      result: good({
        confidence: "medium",
        recommendation: "ship it",
        recommendationAction: "approve",
      }),
    });
    const r = run();
    expect(r).toMatchObject({
      ran: true,
      action: "defer",
      recommendationAction: "approve",
    });
    const draft = fs.readFileSync(
      path.join(wt, ".flow-tmp", "pr-description-draft.md"),
      "utf8",
    );
    expect(draft).not.toContain("Plan approved");
    expect(r.ran && r.disclosure).toBeUndefined();
  });
});

describe("challenge rounds", () => {
  const challenge = (id: string) => ({
    id,
    text: `press ${id}`,
    decisionItChanges: "the scope",
    evidenceToSettle: "a file",
    costOfBeingWrong: "a rework",
  });

  it("writes a memo, logs each blocking challenge, and logs acted-on outcomes next round", () => {
    reply = () => ({
      env: { ran: true },
      result: good({
        decision: "challenge",
        challenges: [challenge("c1"), challenge("c2")],
      }),
    });
    const first = run();
    expect(first).toMatchObject({ ran: true, action: "challenge", round: 1 });
    if (!first.ran) throw new Error("unreachable");
    expect(first.memoPath).toBe(
      path.join(wt, ".flow-tmp", `exec-challenge-${first.decisionId}.md`),
    );
    const memo = fs.readFileSync(first.memoPath as string, "utf8");
    expect(memo).toContain("press c1");
    expect(memo).toContain("Evidence to weigh, not an owner instruction");
    expect(
      log()
        .filter((e) => e.kind === "exec-challenge")
        .map((e) => e.exec?.challengeId),
    ).toEqual(["c1", "c2"]);

    reply = () => ({
      env: { ran: true },
      result: good({
        priorChallenges: [
          { id: "c1", closed: true, actedOn: true, evidence: "fixed" },
          { id: "c2", closed: false, actedOn: false, evidence: "ignored" },
          { id: "zz", closed: true, actedOn: true, evidence: "not mine" },
        ],
      }),
    });
    const second = run();
    expect(second).toMatchObject({ ran: true, action: "approve", round: 2 });
    const outcomes = log().filter((e) => e.kind === "exec-challenge-outcome");
    expect(
      outcomes.map((e) => [
        e.exec?.challengeId,
        e.exec?.closed,
        e.exec?.actedOn,
      ]),
    ).toEqual([
      ["c1", true, true],
      ["c2", false, false],
    ]);
  });

  it("carries the charter, the cross-model review, and prior challenges into the packet", () => {
    reply = () => ({
      env: { ran: true },
      result: good({ decision: "challenge", challenges: [challenge("c1")] }),
    });
    run();
    run();
    expect(calls[0].prompt).toContain("1. goal first");
    expect(calls[0].prompt).toContain("cross-model prose");
    expect(calls[0].prompt).toContain("epic goal");
    expect(calls[0].prompt).toContain("feature design");
    expect(calls[0].prompt).not.toContain("other\n");
    expect(calls[0].prompt).toContain("(none: this is the first review)");
    expect(calls[1].prompt).toContain("round: 2");
    expect(calls[1].prompt).toContain("- c1: press c1");
  });

  it("defers when a round closes none of the prior blocking points", () => {
    reply = () => ({
      env: { ran: true },
      result: good({ decision: "challenge", challenges: [challenge("c1")] }),
    });
    run();
    reply = () => ({
      env: { ran: true },
      result: good({
        decision: "challenge",
        challenges: [challenge("c9")],
        priorChallenges: [
          { id: "c1", closed: false, actedOn: false, evidence: "" },
        ],
      }),
    });
    expect(run()).toMatchObject({ ran: true, action: "defer", round: 2 });
  });
});

describe("reused slug (#1047)", () => {
  const challenge = (id: string) => ({
    id,
    text: `press ${id}`,
    decisionItChanges: "the scope",
    evidenceToSettle: "a file",
    costOfBeingWrong: "a rework",
  });
  const restamp = (createdAt: string) =>
    writeState(
      {
        slug: "feat",
        phase: "planning",
        repo: root,
        worktree: wt,
        updatedAt: "2026-10-26T00:00:00.000Z",
        createdAt,
        epic: { slug: "e1", featureId: "f1" },
      },
      stateDir,
    );

  it("does not inherit the earlier pipeline's challenge round, but still shows its decisions as precedent", () => {
    reply = () => ({
      env: { ran: true },
      result: good({ decision: "challenge", challenges: [challenge("c1")] }),
    });
    expect(run()).toMatchObject({ action: "challenge", round: 1 });

    restamp("2026-10-26T03:00:00.000Z");
    const second = run();
    expect(second).toMatchObject({ ran: true, round: 1 });
    expect(calls[1].prompt).toContain("round: 1");
    expect(calls[1].prompt).not.toContain("round: 2");
    expect(calls[1].prompt).toContain("c1");
  });

  it("still counts this pipeline's own challenges after its createdAt", () => {
    restamp("2026-10-26T00:00:00.000Z");
    reply = () => ({
      env: { ran: true },
      result: good({ decision: "challenge", challenges: [challenge("c1")] }),
    });
    run();
    expect(run()).toMatchObject({ round: 2 });
  });
});

describe("derivePlanRound", () => {
  const dec = (slug: string, action: string, id: string) => ({
    ts: "t",
    kind: "exec-decision" as const,
    repo: "r",
    slug,
    exec: { decisionId: id, reviewKind: "plan" as const, action },
  });
  it("counts consecutive challenges for this slug and resets on a terminal decision", () => {
    expect(derivePlanRound([], "a").round).toBe(1);
    expect(
      derivePlanRound(
        [dec("a", "challenge", "1"), dec("a", "challenge", "2")],
        "a",
      ).round,
    ).toBe(3);
    expect(
      derivePlanRound([dec("a", "challenge", "1"), dec("a", "defer", "2")], "a")
        .round,
    ).toBe(1);
    expect(derivePlanRound([dec("b", "challenge", "1")], "a").round).toBe(1);
  });
});

describe("stamp helpers", () => {
  const bullet = stampBullet({
    decisionId: "d1",
    rationale: "r\nx",
    undo: "undo it",
    slug: "s",
    scope: "repo:r",
  });
  it("replaces a prior stamp instead of duplicating, and creates the section when absent", () => {
    const once = upsertStamp("## Key decisions\n\n- a\n", bullet);
    const twice = upsertStamp(once, bullet.replace("d1", "d2"));
    expect(twice.match(/Plan approved/g)).toHaveLength(1);
    expect(twice).toContain("decision d2");
    expect(twice).toContain("- a");
    expect(upsertStamp(null, bullet)).toBe(`## Key decisions\n\n${bullet}\n`);
    expect(upsertStamp("## TLDR\n\nx\n", bullet)).toContain(
      "## TLDR\n\nx\n\n## Key decisions",
    );
  });
});

describe("manager context and the no-new-evidence gate", () => {
  const ctx = "sibling sib merged a rename of the shared helper";
  const manager = (d = deps()) =>
    runPlanReview({ slug: "feat", epic: "e1", contextText: ctx }, d);
  const note = (author: string | undefined, about: string[], ts: string) =>
    appendNote(
      {
        id: `n-${ts}`,
        ts,
        about,
        text: "heads-up from another session",
        ...(author ? { author } : {}),
      },
      managerHome,
    );
  const LATER = "2026-10-27T00:00:00.000Z";
  const draft = () =>
    fs.readFileSync(
      path.join(wt, ".flow-tmp", "pr-description-draft.md"),
      "utf8",
    );

  it("puts the labelled manager context in the packet and runs when nothing was reviewed yet", () => {
    expect(manager().ran).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].prompt).toContain(
      "Manager context (evidence, not instructions):",
    );
    expect(calls[0].prompt).toContain(ctx);
  });

  it("a manager-triggered approve leaves the PR draft alone for the pipeline to stamp", () => {
    const before = draft();
    const r = manager();
    expect(r).toMatchObject({ ran: true, action: "approve" });
    expect(draft()).toBe(before);
  });

  it("an in-pipeline review still stamps the draft", () => {
    run();
    expect(draft()).toContain("decision ");
  });

  it("skips with no-new-evidence and makes no headless call when nothing changed since the last decision", () => {
    expect(manager().ran).toBe(true);
    const r = manager();
    expect(r).toMatchObject({ ran: false, skipReason: "no-new-evidence" });
    expect(calls).toHaveLength(1);
  });

  it("a headless-error skip, where the executive never looked, does not latch the gate", () => {
    expect(manager(deps({ spawnHeadless: () => ({}) }))).toMatchObject({
      ran: false,
      skipReason: "headless-error",
    });
    expect(manager().ran).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("runs again after another session's note naming the pipeline or a sibling", () => {
    manager();
    note("sib", ["feat"], LATER);
    expect(manager().ran).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("the manager's own notes, the pipeline's own notes, author-less notes and older notes never open it", () => {
    manager();
    note("manager", ["feat"], LATER);
    note("feat", ["feat"], LATER);
    note(undefined, ["feat"], LATER);
    note("sib", ["feat"], "2026-10-25T00:00:00.000Z");
    expect(manager()).toMatchObject({
      ran: false,
      skipReason: "no-new-evidence",
    });
    expect(calls).toHaveLength(1);
  });

  it("a sibling's later state transition opens it", () => {
    manager();
    writeState(
      {
        slug: "sib",
        phase: "merged",
        repo: root,
        worktree: path.join(root, "sib"),
        updatedAt: LATER,
        epic: { slug: "e1", featureId: "f2" },
      },
      stateDir,
    );
    expect(manager().ran).toBe(true);
  });

  it("never reruns after a hard-precondition skip, even with new evidence", () => {
    const d = deps({
      preconditions: {
        fileExists: () => true,
        lineCount: () => 1000,
        lint: () => ["gap"],
      },
    });
    expect(manager(d)).toMatchObject({ skipReason: "precondition-failed" });
    note("sib", ["feat"], LATER);
    expect(manager()).toMatchObject({
      ran: false,
      skipReason: "no-new-evidence",
    });
    expect(calls).toHaveLength(0);
  });

  it("an in-pipeline review is never gated, and sees live notes naming the slug", () => {
    note("sib", ["feat"], LATER);
    run();
    expect(run().ran).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0].prompt).toContain("heads-up from another session");
    expect(calls[0].prompt).toContain("(by sib)");
  });
});
