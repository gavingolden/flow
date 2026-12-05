import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "./flow-exec-review";
import { upsertGrant } from "./lib/manager-grants";
import { writeRuling } from "./lib/manager-rulings";
import { updateScope } from "./lib/manager-scope";
import { appendManagerLog } from "./lib/manager-log";
import { defaultExecDeps, type ExecReviewDeps } from "./lib/exec-review-shared";
import {
  goodVerdict,
  makeEnv,
  planWith,
  type Env,
} from "./lib/exec-review-test-deps";
import { writeState } from "./lib/state";

const CHARTER =
  "# Brief\n\n## Deciding on my behalf\n\n1. goal first\n\n### Standing corrections\n";

let root: string;
let home: string;
let stateDir: string;
let managerHome: string;
let printed: string[];
let errors: string[];

function w(p: string, c: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c);
}

const deps = (): Partial<ExecReviewDeps> => ({
  ...defaultExecDeps(),
  stateDir,
  managerHome,
  homeDir: home,
  now: () => new Date(Date.UTC(2026, 9, 26, 3, 0, 0)),
  recordEvent: () => {},
  spawnHeadless: () => ({ ran: false, skipReason: "test" }),
});

const call = (args: string[]) => {
  printed = [];
  const code = run(args, deps());
  return { code, json: printed.length ? JSON.parse(printed[0]) : null };
};

function seedFeature(slug: string, epic?: { slug: string; featureId: string }) {
  writeState(
    {
      slug,
      phase: "planning",
      repo: root,
      worktree: path.join(root, slug),
      updatedAt: "2026-10-26T00:00:00.000Z",
      ...(epic ? { epic } : {}),
    },
    stateDir,
  );
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "execcli-"));
  home = path.join(root, "home");
  stateDir = path.join(root, "state");
  managerHome = path.join(root, "manager");
  w(path.join(home, ".flow", "product.md"), CHARTER);
  vi.spyOn(console, "log").mockImplementation(
    (...a) => void printed.push(a.join(" ")),
  );
  vi.spyOn(console, "error").mockImplementation(
    (...a) => void (errors ??= []).push(a.join(" ")),
  );
  errors = [];
  w(
    path.join(root, "feat", ".flow/epics/e1/manifest.json"),
    JSON.stringify({
      epicId: "e1",
      prompt: "p",
      createdAt: "t",
      features: [{ id: "f1", title: "One", description: "d", dependsOn: [] }],
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("usage", () => {
  it("exits 2 for no subcommand, an unknown one, or missing flags", () => {
    expect(call([]).code).toBe(2);
    expect(call(["bogus"]).code).toBe(2);
    expect(call(["status"]).code).toBe(2);
    expect(call(["order", "--epic", "e1"]).code).toBe(2);
    expect(call(["charter"]).code).toBe(2);
    expect(call(["stamp-check", "--slug", "a"]).code).toBe(2);
    expect(call(["status", "--slug", "a", "--wat", "x"]).code).toBe(2);
  });

  it("exits 2 with the usage line for the removed review and outcome subcommands", () => {
    for (const args of [
      ["review", "--kind", "plan", "--slug", "solo"],
      ["review", "--kind", "wave", "--epic", "e1"],
      ["outcome", "--slug", "a", "--decision", "d", "--reply", "accept"],
    ]) {
      errors = [];
      expect(call(args).code).toBe(2);
      expect(errors.join("\n")).toContain(`unknown subcommand: ${args[0]}`);
      expect(errors.join("\n")).toContain("usage: flow-exec-review");
    }
  });

  it("exits 2 for a valued flag given no value instead of silently dropping it", () => {
    expect(call(["status", "--slug", "a", "--epic"]).code).toBe(2);
    expect(call(["status", "--slug", "--epic", "e1"]).code).toBe(2);
    expect(call(["charter", "--add", "x", "--decision"]).code).toBe(2);
    expect(errors.join("\n")).toContain("--decision requires a value");
  });
});

describe("status", () => {
  it("reports each scope reason and a granted feature", () => {
    seedFeature("solo");
    seedFeature("feat", { slug: "e1", featureId: "f1" });
    seedFeature("other", { slug: "e2", featureId: "f1" });
    expect(call(["status", "--slug", "ghost"]).json).toEqual({
      granted: false,
      reason: "state-missing",
    });
    expect(call(["status", "--slug", "solo"]).json).toEqual({
      granted: false,
      reason: "no-grant",
    });
    expect(call(["status", "--slug", "feat"]).json).toEqual({
      granted: false,
      reason: "no-grant",
    });
    upsertGrant(
      {
        scope: "epic:e1",
        classes: ["plan"],
        grantedAt: "t",
        grantedBy: "owner-cli",
      },
      managerHome,
    );
    expect(call(["status", "--slug", "other", "--epic", "e1"]).json).toEqual({
      granted: false,
      reason: "other-epic",
    });
    expect(call(["status", "--slug", "feat", "--epic", "e1"]).json).toEqual({
      granted: true,
      scope: "epic:e1",
      classes: ["plan"],
      epic: "e1",
      featureId: "f1",
    });
  });

  it("reports a loose pipeline under a pipeline grant with its scope and no epic", () => {
    seedFeature("solo");
    upsertGrant(
      {
        scope: "pipeline:solo",
        classes: ["plan"],
        grantedAt: "t",
        grantedBy: "owner-cli",
      },
      managerHome,
    );
    const r = call(["status", "--slug", "solo"]).json;
    expect(r).toMatchObject({ granted: true, scope: "pipeline:solo" });
    expect(r.epic).toBeUndefined();
  });
});

describe("order", () => {
  it("returns the frontier in the newest applied order", () => {
    appendManagerLog(
      {
        ts: "t",
        kind: "exec-decision",
        epic: "e1",
        repo: "r",
        exec: {
          decisionId: "d",
          reviewKind: "wave",
          action: "reorder",
          order: ["b", "a"],
        },
      },
      { home: managerHome },
    );
    expect(call(["order", "--epic", "e1", "--frontier", "a,b,c"]).json).toEqual(
      { order: ["b", "a", "c"] },
    );
    expect(call(["order", "--epic", "none", "--frontier", "x,y"]).json).toEqual(
      { order: ["x", "y"] },
    );
  });
});

describe("charter", () => {
  it("adds a dated correction, with an optional decision suffix, in either flag order", () => {
    expect(call(["charter", "--add", "Never approve X"]).json).toMatchObject({
      ok: true,
    });
    expect(
      call(["charter", "--add", "--decision", "plan-1", "Never approve Y"])
        .json,
    ).toMatchObject({ ok: true });
    expect(
      call(["charter", "--add", "Z", "--decision", "plan-2"]).json,
    ).toMatchObject({ ok: true });
    const text = fs.readFileSync(
      path.join(home, ".flow", "product.md"),
      "utf8",
    );
    expect(text).toMatch(/- \d{4}-\d{2}-\d{2}: Never approve X\n/);
    expect(text).toContain(": Never approve Y (decision plan-1)");
    expect(text).toContain(": Z (decision plan-2)");
  });

  it("accepts correction text that starts with `--`, literally or after a `--` terminator", () => {
    expect(
      call(["charter", "--add", "--linked migrations never approved"]).json,
    ).toMatchObject({ ok: true });
    expect(
      call(["charter", "--add", "--", "--max-budget-usd must not be raised"])
        .json,
    ).toMatchObject({ ok: true });
    expect(
      call(["charter", "--add", "--decision", "plan-3", "--", "--x line"]).json,
    ).toMatchObject({ ok: true });
    const text = fs.readFileSync(
      path.join(home, ".flow", "product.md"),
      "utf8",
    );
    expect(text).toContain(": --linked migrations never approved\n");
    expect(text).toContain(": --max-budget-usd must not be raised\n");
    expect(text).toContain(": --x line (decision plan-3)");
  });

  it("accepts `--` text after --add --decision <id> (the offered command's flag order)", () => {
    expect(
      call(["charter", "--add", "--decision", "plan-4", "--wide scope"]).json,
    ).toMatchObject({ ok: true });
    const text = fs.readFileSync(
      path.join(home, ".flow", "product.md"),
      "utf8",
    );
    expect(text).toContain(": --wide scope (decision plan-4)");
  });

  it("reports a missing section as JSON with exit 0", () => {
    w(path.join(home, ".flow", "product.md"), "# no charter\n");
    expect(call(["charter", "--add", "x"])).toEqual({
      code: 0,
      json: { ok: false, reason: "section-missing" },
    });
  });
});

describe("stamp-check", () => {
  const body = path.join(os.tmpdir(), `stamp-body-${process.pid}.md`);
  afterEach(() => fs.rmSync(body, { force: true }));

  beforeEach(() => {
    seedFeature("feat", { slug: "e1", featureId: "f1" });
  });
  const check = () =>
    call(["stamp-check", "--slug", "feat", "--body-file", body]);

  it("is ok with a null id when no approve is on record", () => {
    fs.writeFileSync(body, "nothing");
    expect(check().json).toEqual({ ok: true, decisionId: null });
    appendManagerLog(
      {
        ts: "t",
        kind: "exec-decision",
        epic: "e1",
        repo: "r",
        slug: "feat",
        exec: { decisionId: "plan-0", reviewKind: "plan", action: "defer" },
      },
      { home: managerHome },
    );
    expect(check().json).toEqual({ ok: true, decisionId: null });
  });

  it("fails when the PR body lacks the decision id and passes when it carries it", () => {
    appendManagerLog(
      {
        ts: "t",
        kind: "exec-decision",
        epic: "e1",
        repo: "r",
        slug: "feat",
        exec: { decisionId: "plan-9", reviewKind: "plan", action: "approve" },
      },
      { home: managerHome },
    );
    fs.writeFileSync(body, "## Key decisions\n\n- other\n");
    expect(check().json).toEqual({ ok: false, decisionId: "plan-9" });
    fs.writeFileSync(body, "- **Plan approved ... (decision plan-9):** why");
    expect(check().json).toEqual({ ok: true, decisionId: "plan-9" });
  });

  it("treats an unreadable body file as missing the stamp", () => {
    appendManagerLog(
      {
        ts: "t",
        kind: "exec-decision",
        epic: "e1",
        repo: "r",
        slug: "feat",
        exec: { decisionId: "plan-9", reviewKind: "plan", action: "approve" },
      },
      { home: managerHome },
    );
    expect(check().json).toEqual({ ok: false, decisionId: "plan-9" });
  });

  const approve = (id: string) =>
    appendManagerLog(
      {
        ts: "t",
        kind: "exec-decision",
        epic: "e1",
        repo: "r",
        slug: "feat",
        exec: { decisionId: id, reviewKind: "plan", action: "approve" },
      },
      { home: managerHome },
    );

  it("stops demanding the stamp once the owner redirected or cancelled that approval", () => {
    fs.writeFileSync(body, "no stamp");
    approve("plan-1");
    expect(check().json).toEqual({ ok: false, decisionId: "plan-1" });
    appendManagerLog(
      {
        ts: "t",
        epic: "e1",
        repo: "r",
        kind: "exec-owner-reply",
        slug: "feat",
        exec: {
          decisionId: "plan-1",
          reviewKind: "plan",
          ownerReply: "redirect",
          wrongApproval: true,
        },
      },
      { home: managerHome },
    );
    expect(check().json).toEqual({ ok: true, decisionId: null });
  });

  it("redirect on an EARLIER decision does not excuse a newer approve; cancel does excuse its own", () => {
    fs.writeFileSync(body, "no stamp");
    approve("plan-1");
    const reply = (id: string, ownerReply: "redirect" | "cancel") =>
      appendManagerLog(
        {
          ts: "t",
          epic: "e1",
          repo: "r",
          kind: "exec-owner-reply",
          slug: "feat",
          exec: { decisionId: id, reviewKind: "plan", ownerReply },
        },
        { home: managerHome },
      );
    reply("plan-1", "redirect");
    approve("plan-2");
    expect(check().json).toEqual({ ok: false, decisionId: "plan-2" });
    reply("plan-2", "cancel");
    expect(check().json).toEqual({ ok: true, decisionId: null });
  });

  it("stops demanding the stamp when a newer plan review was skipped", () => {
    fs.writeFileSync(body, "no stamp");
    approve("plan-1");
    appendManagerLog(
      {
        ts: "t",
        epic: "e1",
        repo: "r",
        kind: "exec-skip",
        slug: "feat",
        reason: "precondition-failed",
        exec: { decisionId: "plan-2", reviewKind: "plan" },
      },
      { home: managerHome },
    );
    expect(check().json).toEqual({ ok: true, decisionId: null });
  });

  it("still demands the stamp after an accept reply or an unrelated skip on another slug", () => {
    fs.writeFileSync(body, "no stamp");
    approve("plan-1");
    appendManagerLog(
      {
        ts: "t",
        epic: "e1",
        repo: "r",
        kind: "exec-owner-reply",
        slug: "feat",
        exec: {
          decisionId: "plan-1",
          reviewKind: "plan",
          ownerReply: "accept",
          accepted: true,
        },
      },
      { home: managerHome },
    );
    appendManagerLog(
      {
        ts: "t",
        epic: "e1",
        repo: "r",
        kind: "exec-skip",
        slug: "other",
        reason: "x",
        exec: { decisionId: "plan-9", reviewKind: "plan" },
      },
      { home: managerHome },
    );
    expect(check().json).toEqual({ ok: false, decisionId: "plan-1" });
  });
});

describe("ruling", () => {
  const T0 = "2026-10-26T01:00:00.000Z";
  const savedSlug = process.env.FLOW_SLUG;
  beforeEach(() => {
    delete process.env.FLOW_SLUG;
  });
  afterEach(() => {
    if (savedSlug === undefined) delete process.env.FLOW_SLUG;
    else process.env.FLOW_SLUG = savedSlug;
  });
  function seedPaused() {
    w(path.join(root, "feat", ".flow-tmp", "plan.md"), "# Task breakdown\n");
    writeState(
      {
        slug: "feat",
        phase: "plan-pending-review",
        repo: root,
        worktree: path.join(root, "feat"),
        updatedAt: T0,
        phaseLog: [{ phase: "plan-pending-review", at: T0 }],
      },
      stateDir,
    );
    upsertGrant(
      {
        scope: "pipeline:feat",
        classes: ["plan"],
        grantedAt: "t",
        grantedBy: "owner-cli",
      },
      managerHome,
    );
    updateScope(
      () => ({
        version: 1,
        scopes: ["pipeline:feat"],
        updatedAt: T0,
        source: "cli",
      }),
      managerHome,
    );
    appendManagerLog(
      {
        ts: "2026-10-26T02:00:00.000Z",
        kind: "exec-decision",
        repo: "r",
        slug: "feat",
        exec: { decisionId: "plan-1", reviewKind: "plan", action: "approve" },
      },
      { home: managerHome },
    );
  }

  it("exits 2 without --slug and --id", () => {
    expect(call(["ruling", "--slug", "feat"]).code).toBe(2);
    expect(call(["ruling", "--id", "r-1"]).code).toBe(2);
  });

  it("prints one ok:false JSON line and exits 0 for an unknown ruling", () => {
    expect(call(["ruling", "--slug", "feat", "--id", "r-nope"])).toEqual({
      code: 0,
      json: { ok: false, reason: "not-found" },
    });
  });

  it("refuses another pipeline's slug without consuming its ruling", () => {
    seedPaused();
    const r = writeRuling(
      {
        slug: "feat",
        reply: "approve",
        reason: "r",
        source: "manager",
        decisionId: "plan-1",
      },
      { home: managerHome, stateDir, now: deps().now },
    );
    if (!r.ok) throw new Error(r.reason);
    const args = ["ruling", "--slug", "feat", "--id", r.ruling.id];
    process.env.FLOW_SLUG = "other";
    expect(call(args).json).toEqual({ ok: false, reason: "wrong-slug" });
    process.env.FLOW_SLUG = "feat";
    expect(call(args).json).toMatchObject({ ok: true });
  });

  it("accepts a written ruling once, then reports it consumed", () => {
    seedPaused();
    const r = writeRuling(
      {
        slug: "feat",
        reply: "approve",
        reason: "r",
        source: "manager",
        decisionId: "plan-1",
      },
      { home: managerHome, stateDir, now: deps().now },
    );
    if (!r.ok) throw new Error(r.reason);
    const args = ["ruling", "--slug", "feat", "--id", r.ruling.id];
    expect(call(args).json).toEqual({
      ok: true,
      reply: "approve",
      source: "manager",
      decisionId: "plan-1",
    });
    expect(call(args).json).toEqual({ ok: false, reason: "consumed" });
  });
});

describe("decide, judge and finish", () => {
  let env: Env;
  beforeEach(() => {
    env = makeEnv();
  });
  afterEach(() => env.cleanup());

  const go = (args: string[]) => {
    printed = [];
    errors = [];
    const code = run(args, env.deps());
    return {
      code,
      lines: printed,
      json: printed.length ? JSON.parse(printed[0]) : null,
    };
  };
  const decide = (...more: string[]) =>
    go(["decide", "--kind", "plan", "--slug", "feat", ...more]);

  it("prints one JSON line and exits 0 for started, queued, watched, existing and refused", () => {
    const started = decide();
    expect(started).toMatchObject({ code: 0, json: { state: "started" } });
    expect(started.lines).toHaveLength(1);

    expect(decide().json).toMatchObject({
      state: "existing",
      decisionId: started.json.decisionId,
    });

    env.addPipeline("feat", { phase: "plan-pending-interview" });
    expect(
      go(["decide", "--kind", "plan", "--slug", "feat"]).json,
    ).toMatchObject({ state: "refused", failed: "kind-mismatch" });

    env.addPipeline("feat", { updatedAt: "2026-10-26T00:05:00.000Z" });
    expect(decide("--watch")).toMatchObject({
      code: 0,
      json: { state: "watched" },
    });
  });

  it("prints queued with the blocker for a decision behind a running one", () => {
    env.seed({
      id: "plan-run",
      slug: "p",
      state: "running",
      taskPaths: ["src/feat.ts"],
    });
    env.addPipeline("feat", {}, planWith(["src/feat.ts"]));
    expect(decide()).toMatchObject({
      code: 0,
      json: { state: "queued", blockedBy: "plan-run" },
    });
  });

  it("accepts no context file and no free text", () => {
    expect(decide("--context-file", "x").code).toBe(2);
    expect(errors.join("\n")).toContain("unknown flag: --context-file");
    expect(
      go(["decide", "--kind", "plan", "--slug", "feat", "free text"]).code,
    ).toBe(2);
  });

  it("exits 2 for a missing or bad kind or a missing slug", () => {
    expect(go(["decide", "--slug", "feat"]).code).toBe(2);
    expect(go(["decide", "--kind", "wave", "--slug", "feat"]).code).toBe(2);
    expect(go(["decide", "--kind", "plan"]).code).toBe(2);
    expect(errors.join("\n")).toContain("decide|judge|finish|order|charter");
  });

  it("runs judge and finish on a decision and prints one JSON line each", () => {
    const id = decide().json.decisionId;
    env.reply = {
      env: { ran: true, total_cost_usd: 0.2 },
      result: goodVerdict(),
    };

    const judged = go(["judge", "--repo", "myrepo", "--decision", id]);
    expect(judged).toMatchObject({
      code: 0,
      json: { ok: true, decisionId: id },
    });
    expect(judged.lines).toHaveLength(1);

    const finished = go(["finish", "--repo", "myrepo", "--decision", id]);
    expect(finished).toMatchObject({
      code: 0,
      json: { decisionId: id, action: "approve", already: true },
    });
    expect(finished.lines).toHaveLength(1);
  });

  it("treats an unknown decision or a bad repo name as a handled outcome", () => {
    for (const sub of ["judge", "finish"]) {
      expect(go([sub, "--repo", "myrepo", "--decision", "nope"])).toMatchObject(
        {
          code: 0,
          json: { ok: false, reason: "unknown-decision" },
        },
      );
      expect(
        go([sub, "--repo", "rulings", "--decision", "nope"]),
      ).toMatchObject({
        code: 0,
        json: { ok: false, reason: "repo-name" },
      });
    }
    expect(go(["finish", "--repo", "myrepo"]).code).toBe(2);
  });
});
