import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeDecisionHash } from "../flow-plan-review";
import { main as sendGuard, type GuardDeps } from "../flow-manager-send-guard";
import { listDecisions, pauseStamp } from "./decision-store";
import { planPath } from "./exec-review-docs";
import { runJudge } from "./exec-review-judge";
import { prepareDecision } from "./exec-review-plan";
import { goodVerdict, makeEnv, type Env } from "./exec-review-test-deps";
import { readManagerLog } from "./manager-log";
import { writeManagerRecord } from "./manager-record";
import { updateScope } from "./manager-scope";
import { sendCheckDeps } from "./manager-send-deps";
import { checkMessage } from "./manager-msg-check";
import { msgDeps } from "./manager-msg-deps";
import { outbox } from "./manager-ctl-outbox";
import { readState } from "./state";

const CONDITIONS = ["add a rollback test", "name the on-call owner"];
const REVIEW_MARKER = /<!--\s*flow-plan-review-hash:[^>]*-->/;

let e: Env;
beforeEach(() => {
  e = makeEnv();
  writeManagerRecord(
    {
      version: 2,
      repo: e.repoName,
      repoPath: path.join(e.root, e.repoName),
      window: `manager-${e.repoName}`,
      mode: "drive",
      startedAt: "2026-10-26T00:00:00.000Z",
      model: "opus",
      effort: "high",
      heartbeatSec: 900,
    },
    e.repoHome,
  );
  updateScope(
    () => ({
      version: 1,
      scopes: [`repo:${e.repoName}`],
      updatedAt: "2026-10-26T00:00:00.000Z",
      source: "cli",
    }),
    e.repoHome,
  );
  e.reply.result = goodVerdict({ points: CONDITIONS });
});
afterEach(() => e.cleanup());

const readPlan = () => fs.readFileSync(planPath(e.wt), "utf8");

function decideAndFinish(): { decisionId: string; text: string } {
  const started = prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
  expect(started.state).toBe("started");
  runJudge(e.repoHome, started.decisionId, e.deps());
  const listed = outbox(e.repoHome, {
    now: new Date(Date.UTC(2026, 9, 26, 2)),
    stateDir: e.stateDir,
    slugInScope: () => true,
  });
  expect(listed.messages).toHaveLength(1);
  const [m] = listed.messages;
  return { decisionId: m.decisionId, text: m.text };
}

async function send(
  text: string,
  over: Partial<GuardDeps> = {},
): Promise<{ out: string; code: number }> {
  let out = "";
  const code = await sendGuard(
    [],
    {
      readStdin: async () =>
        JSON.stringify({
          tool_name: "SendMessage",
          tool_input: { to: "feat", message: text },
        }),
      out: (s) => {
        out += s;
      },
      err: () => {},
    },
    {
      env: { FLOW_MANAGER_REPO: e.repoName },
      root: e.managerHome,
      stateDir: e.stateDir,
      readConfig: () => undefined,
      now: () => new Date(Date.UTC(2026, 9, 26, 2, 5)),
      record: () => {},
      ...over,
    },
  );
  return { out, code };
}

const sends = () =>
  readManagerLog({ repo: e.repoName }, e.repoHome).filter(
    (l) => l.kind === "manager-send",
  );

const receipt = (decisionId: string) =>
  checkMessage(
    {
      slug: "feat",
      from: `manager-${e.repoName}`,
      id: decisionId,
      stamp: pauseStamp(readState("feat", e.stateDir)!),
    },
    msgDeps("feat", {
      root: e.managerHome,
      stateDir: e.stateDir,
      readConfig: () => undefined,
      now: () => new Date(Date.UTC(2026, 9, 26, 2, 10)),
      record: () => {},
    }),
  );

describe("the drive path from a pause to an applied approve", () => {
  it("lets the window send only the prepared text, once, and the pipeline apply it once", async () => {
    // Arrange: a pipeline paused at plan approval and a judged approve with two conditions
    const hashBefore = computeDecisionHash(readPlan());
    const { decisionId, text } = decideAndFinish();
    expect(text).toContain("Go ahead with these conditions:");

    // Act: the window sends the prepared text
    const first = await send(text);

    // Assert: the guard allowed it and logged the send before delivery
    expect(first.out).toBe("");
    expect(sends().map((s) => s.decisionId)).toEqual([decisionId]);

    // Act: the pipeline checks the message it received
    const applied = receipt(decisionId);

    // Assert: it applies once; the plan gains C1 and C2 and its review hash is unchanged
    expect(applied).toMatchObject({
      ok: true,
      kind: "approve",
      by: "manager",
      conditions: CONDITIONS,
    });
    const plan = readPlan();
    expect(plan).toContain("# Approval conditions");
    expect(plan).toContain(`- **C1** (${decisionId}): ${CONDITIONS[0]}`);
    expect(plan).toContain(`- **C2** (${decisionId}): ${CONDITIONS[1]}`);
    expect(computeDecisionHash(plan)).toBe(hashBefore);
    expect(plan.match(REVIEW_MARKER)?.[0]).toMatch(hashBefore);
    expect(readState("feat", e.stateDir)).toMatchObject({
      appliedDecisions: [decisionId],
      approvalConditions: [
        { id: "C1", text: CONDITIONS[0], decisionId },
        { id: "C2", text: CONDITIONS[1], decisionId },
      ],
    });

    // Assert: neither side repeats
    const again = await send(text);
    expect(JSON.parse(again.out).hookSpecificOutput).toMatchObject({
      permissionDecision: "deny",
    });
    expect(again.out).toContain("already-sent");
    expect(sends()).toHaveLength(1);
    expect(receipt(decisionId)).toEqual({
      ok: false,
      reason: "already-applied",
    });
    expect(readPlan()).toBe(plan);
  });

  it("refuses the send and queues the decision again when the owner typed after the packet was built", async () => {
    // Arrange: the same judged approve, then an owner prompt the packet never held
    const { decisionId, text } = decideAndFinish();
    fs.writeFileSync(
      path.join(e.repoHome, "owner-words.jsonl"),
      `${JSON.stringify({
        id: "o1",
        ts: "2026-10-26T02:01:00.000Z",
        text: "hold on, check the schema first",
      })}\n`,
    );
    const requeue = (slug: string, kind: "plan" | "interview") => {
      const r = prepareDecision({ slug, kind }, e.deps());
      return ["started", "queued", "existing", "finished"].includes(r.state)
        ? r.decisionId
        : null;
    };
    const before = listDecisions(e.repoHome).length;

    // Act
    const refused = await send(text, {
      check: {
        ...sendCheckDeps({
          home: e.repoHome,
          repo: e.repoName,
          stateDir: e.stateDir,
          readConfig: () => undefined,
        }),
        requeue,
      },
    });

    // Assert: the send is refused, nothing is logged as sent, and a fresh decision exists
    expect(refused.out).toContain("owner-line-since");
    expect(sends()).toHaveLength(0);
    const after = listDecisions(e.repoHome);
    expect(after).toHaveLength(before + 1);
    const fresh = after.find((d) => d.id !== decisionId);
    expect(fresh).toMatchObject({ slug: "feat", kind: "plan" });
    expect(refused.out).toContain(fresh?.id);
    expect(receipt(decisionId)).toEqual({ ok: false, reason: "not-sent" });
  });
});
