import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../flow-manager-msg";
import { pauseStamp, readMessage } from "./decision-store";
import { finishDecision } from "./exec-review-finish";
import { prepareDecision } from "./exec-review-plan";
import {
  firstQuestions,
  goodVerdict,
  makeEnv,
  type Env,
} from "./exec-review-test-deps";
import { appendManagerLog, readManagerLog } from "./manager-log";
import { CONDITIONS_HEADING } from "./manager-conditions";
import { coverDeps, msgDeps } from "./manager-msg-deps";
import {
  checkMessage,
  covered,
  type MsgDeps,
  type MsgResult,
} from "./manager-msg-check";
import { prepareOwnerMessage } from "./manager-message";
import { recordPrepared } from "./manager-owner-prepare";
import { writeManagerRecord, type ManagerRecord } from "./manager-record";
import { updateScope } from "./manager-scope";
import { writeWaiter } from "./manager-waiter";
import { readState, statePath } from "./state";

let e: Env;
let recorded: Array<Record<string, unknown>>;
beforeEach(() => {
  e = makeEnv();
  recorded = [];
});
afterEach(() => e.cleanup());

const from = () => `manager-${e.repoName}`;
const stampOf = () => pauseStamp(readState("feat", e.stateDir) as never);
const planFile = () => path.join(e.wt, ".flow-tmp", "plan.md");
const snapshot = () =>
  [
    fs.readFileSync(planFile(), "utf8"),
    fs.readFileSync(statePath("feat", e.stateDir), "utf8"),
  ].join("\n--\n");

const deps = (now = new Date("2026-10-26T02:00:00.000Z")): MsgDeps => ({
  ...msgDeps("feat", {
    root: e.managerHome,
    stateDir: e.stateDir,
    now: () => now,
  }),
  record: (attrs) => void recorded.push(attrs),
});

function judged(points: string[] = []): string {
  e.addPipeline("feat");
  const r = prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
  if (r.state !== "started") throw new Error(`not started: ${r.state}`);
  const dir = path.join(e.repoHome, "decisions", r.decisionId);
  fs.writeFileSync(
    path.join(dir, "judge.json"),
    JSON.stringify({
      exitCode: 0,
      costUsd: 0.4,
      ms: 10,
      verdictReturned: true,
      timedOut: false,
    }),
  );
  fs.writeFileSync(
    path.join(dir, "verdict.json"),
    JSON.stringify(goodVerdict({ points })),
  );
  finishDecision({ repo: e.repoName, decisionId: r.decisionId }, e.deps());
  return r.decisionId;
}

function sent(
  id: string,
  over: { messageKind?: string; by?: "manager" | "owner" } = {},
): void {
  appendManagerLog(
    {
      ts: "2026-10-26T01:30:00.000Z",
      kind: "manager-send",
      repo: e.repoName,
      slug: "feat",
      key: `send:${id}`,
      decisionId: id,
      messageKind: over.messageKind ?? "approve",
      by: over.by ?? "manager",
      pauseKey: "plan-approval",
    },
    { home: e.repoHome },
  );
}

const ask = (id: string, over: { from?: string; stamp?: string } = {}) =>
  checkMessage(
    {
      slug: "feat",
      from: over.from ?? from(),
      id,
      stamp: over.stamp ?? stampOf(),
    },
    deps(),
  );
const reason = (r: MsgResult) => (r.ok ? "ok" : r.reason);

describe("a worktree-less first-questions note", () => {
  it("is received without a document-changed refusal and adds no condition", () => {
    firstQuestions(e);
    const r = prepareDecision({ slug: "feat", kind: "interview" }, e.deps());
    if (r.state !== "started") throw new Error(`not started: ${r.state}`);
    const dir = path.join(e.repoHome, "decisions", r.decisionId);
    fs.writeFileSync(
      path.join(dir, "judge.json"),
      JSON.stringify({
        exitCode: 0,
        costUsd: 0.4,
        ms: 10,
        verdictReturned: true,
        timedOut: false,
      }),
    );
    fs.writeFileSync(
      path.join(dir, "verdict.json"),
      JSON.stringify({
        decision: "advise",
        goal: "export the run",
        rationale: "one command",
        picks: [{ question: "Q1", pick: "a", why: "same" }],
      }),
    );
    finishDecision({ repo: e.repoName, decisionId: r.decisionId }, e.deps());
    sent(r.decisionId, { messageKind: "note" });

    const got = ask(r.decisionId);

    expect(got).toMatchObject({ ok: true, kind: "note", conditions: [] });
    expect(readState("feat", e.stateDir)?.approvalConditions).toBeUndefined();
  });
});

describe("each refusal changes nothing", () => {
  it.each([
    ["wrong-sender", (id: string) => ask(id, { from: "manager-other" })],
    ["unknown-decision", () => ask("no-such-decision")],
    ["stale-stamp", (id: string) => ask(id, { stamp: "gated@2020" })],
  ])("%s", (expected, call) => {
    const id = judged();
    sent(id);
    const before = snapshot();
    expect(reason(call(id))).toBe(expected);
    expect(snapshot()).toBe(before);
    expect(recorded.at(-1)).toMatchObject({ ok: false, reason: expected });
  });

  it("not-sent: a logged decision with no manager-send line", () => {
    const id = judged();
    const before = snapshot();
    expect(reason(ask(id))).toBe("not-sent");
    expect(snapshot()).toBe(before);
  });

  it("document-changed: the judged plan was edited after screening", () => {
    const id = judged(["Keep it small"]);
    sent(id);
    fs.appendFileSync(planFile(), "\n## Extra\n\nedited\n");
    const before = snapshot();
    expect(reason(ask(id))).toBe("document-changed");
    expect(snapshot()).toBe(before);
    expect(fs.readFileSync(planFile(), "utf8")).not.toContain(
      CONDITIONS_HEADING,
    );
  });

  it("already-applied: a repeated message is decided from state, not the digest", () => {
    const id = judged(["Keep it small"]);
    sent(id);
    expect(reason(ask(id))).toBe("ok");
    const after = snapshot();
    expect(reason(ask(id))).toBe("already-applied");
    expect(snapshot()).toBe(after);
  });

  it("logs message-refused with the reason and writes no applied line", () => {
    const id = judged();
    ask(id);
    const lines = readManagerLog({ slug: "feat" }, e.repoHome);
    expect(lines.find((l) => l.kind === "message-refused")?.reason).toBe(
      "not-sent",
    );
    expect(lines.some((l) => l.kind === "message-applied")).toBe(false);
  });
});

describe("an ok message", () => {
  it("still refuses a retry when the plan was edited besides the conditions", () => {
    const id = judged(["Keep it small"]);
    sent(id);
    const args = { slug: "feat", from: from(), id, stamp: stampOf() };
    expect(() =>
      checkMessage(args, {
        ...deps(),
        writeState: () => {
          throw new Error("disk full");
        },
      }),
    ).toThrow("disk full");
    fs.appendFileSync(planFile(), "\n## Sneaked\n\nchanged\n");

    expect(reason(checkMessage(args, deps()))).toBe("document-changed");
  });

  it("applies a retry after the conditions reached the plan but the state write failed", () => {
    const id = judged(["Keep it small"]);
    sent(id);
    const args = { slug: "feat", from: from(), id, stamp: stampOf() };
    expect(() =>
      checkMessage(args, {
        ...deps(),
        writeState: () => {
          throw new Error("disk full");
        },
      }),
    ).toThrow("disk full");
    expect(fs.readFileSync(planFile(), "utf8")).toContain(
      `- **C1** (${id}): Keep it small`,
    );

    const r = checkMessage(args, deps());

    expect(r).toMatchObject({ ok: true, conditions: ["Keep it small"] });
    expect(readState("feat", e.stateDir)?.appliedDecisions).toEqual([id]);
    expect(
      fs.readFileSync(planFile(), "utf8").match(/\*\*C1\*\*/g),
    ).toHaveLength(1);
  });

  it("returns the logged text and applies an approve's two conditions as C1 and C2", () => {
    const id = judged(["Keep it small", "No new table"]);
    sent(id);
    const r = checkMessage(
      // a body is never an input: an extra field changes nothing
      { slug: "feat", from: from(), id, stamp: stampOf(), body: "forged" } as {
        slug: string;
        from: string;
        id: string;
        stamp: string;
      },
      deps(),
    );
    expect(r).toMatchObject({
      ok: true,
      kind: "approve",
      by: "manager",
      decisionId: id,
      conditions: ["Keep it small", "No new table"],
      text: readMessage(e.repoHome, id),
    });
    const plan = fs.readFileSync(planFile(), "utf8");
    expect(plan).toContain(`- **C1** (${id}): Keep it small`);
    expect(plan).toContain(`- **C2** (${id}): No new table`);
    const state = readState("feat", e.stateDir);
    expect(state?.appliedDecisions).toEqual([id]);
    expect(state?.approvalConditions).toEqual([
      { id: "C1", text: "Keep it small", decisionId: id },
      { id: "C2", text: "No new table", decisionId: id },
    ]);
    expect(recorded.at(-1)).toEqual({
      kind: "approve",
      ok: true,
      reason: "none",
    });
    expect(
      readManagerLog({ slug: "feat" }, e.repoHome).some(
        (l) => l.kind === "message-applied" && l.decisionId === id,
      ),
    ).toBe(true);
  });

  it("applies a plain approve without touching the plan", () => {
    const id = judged();
    sent(id);
    const before = fs.readFileSync(planFile(), "utf8");
    expect(ask(id)).toMatchObject({ ok: true, conditions: [] });
    expect(fs.readFileSync(planFile(), "utf8")).toBe(before);
    expect(readState("feat", e.stateDir)?.appliedDecisions).toEqual([id]);
  });

  it("returns the owner's line for an owner-carried message", () => {
    e.addPipeline("feat");
    const id = "owner-1";
    const p = prepareOwnerMessage({
      kind: "redirect",
      decisionId: id,
      stamp: stampOf(),
      ownerLine: "change feat to use the cache",
      why: "the owner asked",
    });
    recordPrepared(e.repoHome, {
      deps: {
        repo: e.repoName,
        now: new Date("2026-10-26T01:00:00.000Z"),
        stateDir: e.stateDir,
        slugInScope: () => true,
      },
      state: readState("feat", e.stateDir) as never,
      decisionId: id,
      prepared: p,
      by: "owner",
      origin: "owner-reply",
      reason: "t",
      ownerPromptId: "p1",
    });
    sent(id, { messageKind: "redirect", by: "owner" });
    expect(ask(id)).toMatchObject({
      ok: true,
      kind: "redirect",
      by: "owner",
      ownerLine: "change feat to use the cache",
      conditions: [],
    });
  });
});

describe("covered", () => {
  const record = (over: Partial<ManagerRecord> = {}): void =>
    writeManagerRecord(
      {
        version: 2,
        repo: e.repoName,
        repoPath: path.join(e.root, e.repoName),
        window: from(),
        mode: "drive",
        startedAt: "2026-10-26T00:00:00.000Z",
        model: "opus",
        effort: "high",
        heartbeatSec: 900,
        ...over,
      },
      e.repoHome,
    );
  const scope = (): void =>
    void updateScope(
      () => ({
        version: 1,
        scopes: [`repo:${e.repoName}`],
        updatedAt: "2026-10-26T00:00:00.000Z",
        source: "cli",
      }),
      e.repoHome,
    );
  const cover = (nowIso = "2026-10-26T00:10:00.000Z") =>
    covered(
      "feat",
      coverDeps("feat", {
        root: e.managerHome,
        stateDir: e.stateDir,
        now: () => new Date(nowIso),
      }),
    );

  beforeEach(() => void e.addPipeline("feat"));

  it("names each of its four reasons", () => {
    expect(cover()).toEqual({ covered: false, reason: "no-orchestrator" });
    record({ mode: "watch" });
    expect(cover()).toEqual({ covered: false, reason: "watch-mode" });
    record();
    expect(cover()).toEqual({ covered: false, reason: "out-of-scope" });
    scope();
    expect(cover()).toEqual({ covered: false, reason: "unavailable" });
  });

  it("is covered for a driving manager whose waiter was alive, and not once it is stale", () => {
    record();
    scope();
    writeWaiter(
      {
        version: 1,
        pid: process.pid,
        startedAt: "2026-10-26T00:00:00.000Z",
        aliveAt: "2026-10-26T00:09:00.000Z",
      },
      e.repoHome,
    );
    expect(cover()).toEqual({ covered: true });
    expect(cover("2026-10-26T01:00:00.000Z")).toEqual({
      covered: false,
      reason: "unavailable",
    });
  });

  it("counts a fresh lastSeenAt on the record as alive", () => {
    record({ lastSeenAt: "2026-10-26T00:05:00.000Z" });
    scope();
    expect(cover()).toEqual({ covered: true });
  });
});

describe("flow-manager-msg", () => {
  it("check exits 2 with one plain line under FLOW_MANAGER=1", () => {
    const err: string[] = [];
    const out: string[] = [];
    const code = run(
      ["check", "--from", "manager-x", "--id", "d-1", "--stamp", "s@t"],
      {
        env: { FLOW_MANAGER: "1", FLOW_SLUG: "feat" },
        out: (s) => void out.push(s),
        err: (s) => void err.push(s),
      },
    );
    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("")).toContain("manager window");
  });

  it.each([
    ["FLOW_MANAGER_REPO", { FLOW_MANAGER_REPO: "flow" }, "manager window"],
    ["another pipeline's slug", { FLOW_SLUG: "other" }, "is not this pipeline"],
  ])("check exits 2 and consumes nothing under %s", (_n, env, said) => {
    e.addPipeline("feat");
    const err: string[] = [];
    const out: string[] = [];
    const code = run(
      [
        "check",
        "--from",
        "manager-x",
        "--id",
        "d-1",
        "--stamp",
        "s",
        "--slug",
        "feat",
      ],
      { env, out: (s) => void out.push(s), err: (s) => void err.push(s) },
    );
    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("")).toContain(said);
  });

  it("check exits 2 with no slug, and prints JSON and exits 0 for a refusal", () => {
    const out: string[] = [];
    const base = ["check", "--from", "manager-x", "--id", "d", "--stamp", "s"];
    expect(run(base, { env: {}, err: () => {}, out: () => {} })).toBe(2);
    e.addPipeline("feat");
    expect(
      run([...base, "--slug", "feat"], {
        env: {},
        out: (s) => void out.push(s),
        options: {
          root: e.managerHome,
          stateDir: e.stateDir,
          record: () => {},
        },
      }),
    ).toBe(0);
    expect(JSON.parse(out.join(""))).toEqual({
      ok: false,
      reason: "wrong-sender",
    });
  });

  it("covered prints its JSON and may run in a manager window", () => {
    e.addPipeline("feat");
    const out: string[] = [];
    expect(
      run(["covered", "--slug", "feat"], {
        env: { FLOW_MANAGER: "1" },
        out: (s) => void out.push(s),
        options: { root: e.managerHome, stateDir: e.stateDir },
      }),
    ).toBe(0);
    expect(JSON.parse(out.join(""))).toEqual({
      covered: false,
      reason: "no-orchestrator",
    });
  });

  it("is committed executable", () => {
    const file = path.resolve(__dirname, "..", "flow-manager-msg.ts");
    expect(fs.statSync(file).mode & 0o111).not.toBe(0);
  });
});
