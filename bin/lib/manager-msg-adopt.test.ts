import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../flow-manager-msg";
import { pauseStamp } from "./decision-store";
import { finishDecision } from "./exec-review-finish";
import { prepareDecision } from "./exec-review-plan";
import { goodVerdict, makeEnv, type Env } from "./exec-review-test-deps";
import { CONDITIONS_HEADING } from "./manager-conditions";
import { appendManagerLog } from "./manager-log";
import { msgDeps } from "./manager-msg-deps";
import { adoptConditions } from "./manager-msg-adopt";
import { checkMessage, type MsgDeps } from "./manager-msg-check";
import { readState, statePath } from "./state";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const from = () => `manager-${e.repoName}`;
const stampOf = () => pauseStamp(readState("feat", e.stateDir) as never);
const planFile = () => path.join(e.wt, ".flow-tmp", "plan.md");
const plan = () => fs.readFileSync(planFile(), "utf8");
const state = () => readState("feat", e.stateDir);
const deps = (): MsgDeps => ({
  ...msgDeps("feat", { root: e.managerHome, stateDir: e.stateDir }),
  record: () => {},
});

/** A plan judged under advise: the approve arrives as a note carrying `points` as conditions. */
function advised(points: string[], mode: "advise" | "decide" = "advise") {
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
  finishDecision(
    { repo: e.repoName, decisionId: r.decisionId },
    e.deps({ readConfig: () => ({ manager: { planApproval: mode } }) }),
  );
  appendManagerLog(
    {
      ts: "2026-10-26T01:30:00.000Z",
      kind: "manager-send",
      repo: e.repoName,
      slug: "feat",
      key: `send:${r.decisionId}`,
      decisionId: r.decisionId,
      messageKind: mode === "advise" ? "note" : "approve",
      by: "manager",
      pauseKey: "plan-approval",
    },
    { home: e.repoHome },
  );
  return r.decisionId;
}

const receive = (id: string) =>
  checkMessage({ slug: "feat", from: from(), id, stamp: stampOf() }, deps());
const adopt = (id: string, stamp = stampOf()) =>
  adoptConditions({ slug: "feat", id, stamp }, deps());

describe("advised conditions: approve, redirect, without conditions", () => {
  it("should leave the plan and the state's conditions unchanged when the note is received", () => {
    const id = advised(["Keep it small", "No new table"]);
    const before = plan();

    const r = receive(id);

    expect(r).toMatchObject({ ok: true, kind: "note", conditions: [] });
    expect(plan()).toBe(before);
    expect(plan()).not.toContain(CONDITIONS_HEADING);
    expect(state()?.approvalConditions).toBeUndefined();
  });

  it("should add C1 and C2 once when the owner approves and the pipeline adopts", () => {
    const id = advised(["Keep it small", "No new table"]);
    receive(id);

    expect(adopt(id)).toEqual({ ok: true, ids: ["C1", "C2"] });
    expect(plan()).toContain(CONDITIONS_HEADING);
    expect(plan()).toContain("Keep it small");
    expect(state()?.approvalConditions?.map((c) => c.id)).toEqual(["C1", "C2"]);
    const afterFirst = [
      plan(),
      fs.readFileSync(statePath("feat", e.stateDir), "utf8"),
    ];

    expect(adopt(id)).toEqual({ ok: true, ids: ["C1", "C2"] });
    expect([
      plan(),
      fs.readFileSync(statePath("feat", e.stateDir), "utf8"),
    ]).toEqual(afterFirst);
  });

  it("should refuse adopt as stale and add nothing after a redirect moved the phase", () => {
    const id = advised(["Keep it small"]);
    receive(id);
    const stamp = stampOf();
    e.addPipeline("feat", {
      phase: "plan-pending-interview",
      appliedDecisions: [id],
    });
    const before = plan();

    expect(adopt(id, stamp)).toEqual({ ok: false, reason: "stale-stamp" });
    expect(plan()).toBe(before);
    expect(state()?.approvalConditions).toBeUndefined();
  });

  it("should adopt at approval-pending-clarification while the plan is unchanged", () => {
    const id = advised(["Keep it small"]);
    receive(id);
    const stamp = stampOf();
    e.addPipeline("feat", {
      phase: "approval-pending-clarification",
      appliedDecisions: [id],
    });

    expect(adopt(id, stamp)).toEqual({ ok: true, ids: ["C1"] });
  });

  it("should refuse adopt when the decision's own stamp is not the stamp passed", () => {
    const id = advised(["Keep it small"]);
    receive(id);

    expect(adopt(id, `${stampOf()}-later`)).toEqual({
      ok: false,
      reason: "stale-stamp",
    });
    expect(state()?.approvalConditions).toBeUndefined();
  });

  it("should add no condition when the owner types approve without conditions and no adopt call is made", () => {
    const id = advised(["Keep it small"]);
    receive(id);
    expect(state()?.approvalConditions).toBeUndefined();
    expect(state()?.appliedDecisions).toEqual([id]);
  });

  it("should refuse a note that was never received", () => {
    const id = advised(["Keep it small"]);
    expect(adopt(id)).toEqual({ ok: false, reason: "not-received" });
  });

  it("should refuse a decision that is not a plan opinion", () => {
    const id = advised(["Keep it small"], "decide");
    receive(id);
    expect(adopt(id)).toEqual({ ok: false, reason: "not-a-plan-opinion" });
  });

  it("should add nothing for an opinion with no conditions", () => {
    const id = advised([]);
    receive(id);
    expect(adopt(id)).toEqual({ ok: true, ids: [] });
    expect(state()?.approvalConditions).toBeUndefined();
  });
});

describe("flow-manager-msg adopt", () => {
  const args = ["adopt", "--id", "d-1", "--stamp", "s", "--slug", "feat"];

  it("should be a usage error in a manager window", () => {
    const err: string[] = [];
    const code = run(args, {
      env: { FLOW_MANAGER: "1" },
      err: (s) => void err.push(s),
    });
    expect(code).toBe(2);
    expect(err.join("")).toContain("adopt does not run in a manager window");
  });

  it("should require --id and --stamp", () => {
    e.addPipeline("feat");
    const err: string[] = [];
    expect(
      run(["adopt", "--slug", "feat"], {
        env: {},
        err: (s) => void err.push(s),
      }),
    ).toBe(2);
    expect(err.join("")).toContain("adopt requires --id and --stamp");
  });

  it("should print one JSON line and exit 0 for a refusal", () => {
    e.addPipeline("feat", { phase: "plan-pending-interview" });
    const out: string[] = [];
    const code = run(args, {
      env: {},
      out: (s) => void out.push(s),
      options: { root: e.managerHome, stateDir: e.stateDir, record: () => {} },
    });
    expect(code).toBe(0);
    expect(JSON.parse(out.join(""))).toEqual({
      ok: false,
      reason: "stale-stamp",
    });
  });
});
