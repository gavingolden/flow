import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readDecisionMeta,
  type DecisionMeta,
  type DecisionPrep,
} from "./decision-store";
import { finishDecision, reapStale } from "./exec-review-finish";
import type { PreconditionFailure } from "./exec-review-preconditions";
import { callCount, screenRedirectCount } from "./manager-limits";
import { prepareDecision } from "./exec-review-plan";
import {
  goodVerdict,
  makeEnv,
  planWith,
  type Env,
} from "./exec-review-test-deps";
import { readManagerLog } from "./manager-log";
import { parseMessageHead } from "./manager-message";
import { readStandingRecords } from "./manager-standing";
import { readThread } from "./manager-thread";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const prep = (over: Partial<DecisionPrep> = {}): DecisionPrep => ({
  settle: [],
  finalExchange: false,
  oneWay: {
    words: [{ pattern: "p", line: "l", where: "prose" }],
    paths: ["infra/a.tf"],
  },
  packetPath: "/p/packet.md",
  packetChars: 1234,
  movedOut: 2,
  overlap: { siblings: 1, files: 1, dirs: 2 },
  newestOwnerPromptId: "o9",
  ...over,
});
const dir = (id: string) => path.join(e.repoHome, "decisions", id);
const has = (id: string, f: string) => fs.existsSync(path.join(dir(id), f));
const read = (id: string, f: string) =>
  fs.readFileSync(path.join(dir(id), f), "utf8");
const judgeJson = (id: string, over: object = {}) =>
  fs.writeFileSync(
    path.join(dir(id), "judge.json"),
    JSON.stringify({
      exitCode: 0,
      costUsd: 0.75,
      ms: 4200,
      verdictReturned: true,
      timedOut: false,
      ...over,
    }),
  );
const verdictJson = (id: string, v: unknown) =>
  fs.writeFileSync(
    path.join(dir(id), "verdict.json"),
    typeof v === "string" ? v : JSON.stringify(v),
  );
const finish = (id: string) =>
  finishDecision({ repo: e.repoName, decisionId: id }, e.deps());
const log = () =>
  readManagerLog({ repo: e.repoName }, e.repoHome).filter(
    (l) => l.kind === "decision",
  );
const landed = (over: Partial<DecisionMeta> = {}) =>
  e.seed({ id: "plan-a", state: "landed", prep: prep(), ...over });

describe("a verdict file written by a stub", () => {
  it("gets the same check, bar, log line and prepared message as one a call wrote", () => {
    // Arrange: no call ever ran; the test wrote both files
    const m = landed();
    judgeJson(m.id);
    verdictJson(m.id, goodVerdict());

    // Act
    const r = finish(m.id);

    // Assert
    expect(r).toMatchObject({ action: "approve", already: false, started: [] });
    const text = read(m.id, "message.md");
    expect(parseMessageHead(text)).toMatchObject({
      kind: "approve",
      decisionId: m.id,
      by: "manager",
    });
    expect(r.messageSha256).toHaveLength(64);
    expect(e.calls).toHaveLength(0);
  });

  it("rejects a malformed verdict to an escalation", () => {
    const m = landed();
    judgeJson(m.id);
    verdictJson(m.id, { decision: "nonsense" });

    const r = finish(m.id);

    expect(r.action).toBe("escalate");
    expect(has(m.id, "message.md")).toBe(false);
    expect(read(m.id, "escalation.md")).toContain("malformed");
  });
});

describe("plan approval under manager.planApproval", () => {
  const advise = () =>
    finishDecision(
      { repo: e.repoName, decisionId: "plan-a" },
      e.deps({ readConfig: () => ({ manager: { planApproval: "advise" } }) }),
    );
  const withConditions = () => {
    const m = landed({
      prep: prep({ settle: ["Q1 lacks confidence"] }),
    });
    judgeJson(m.id);
    verdictJson(
      m.id,
      goodVerdict({
        settled: [{ item: "Q1 lacks confidence", how: "condition" }],
        points: ["Confirm Q1 before building"],
      }),
    );
    return m;
  };

  it("advise records a late line that names the conditions, and one for no conditions", () => {
    const m = withConditions();
    advise();
    const lateNote = readDecisionMeta(e.repoHome, m.id)?.prep?.lateNote;
    expect(lateNote).toContain("moved on before my opinion arrived");
    expect(lateNote).toContain("C1 Confirm Q1 before building");
  });

  it("advise turns a plan approve into a note", () => {
    const m = withConditions();
    const plan = fs.readFileSync(
      path.join(e.wt, ".flow-tmp", "plan.md"),
      "utf8",
    );

    const r = advise();

    expect(r).toMatchObject({ action: "note", messageKind: "note" });
    const text = read(m.id, "message.md");
    expect(parseMessageHead(text)).toMatchObject({
      kind: "note",
      by: "manager",
    });
    expect(text).toContain(
      "The manager would approve this plan with these conditions:",
    );
    expect(text).toContain("1. Confirm Q1 before building");
    expect(text).toContain("approve without conditions adds none");
    expect(readDecisionMeta(e.repoHome, m.id)).toMatchObject({
      result: {
        action: "note",
        opinion: true,
        conditions: ["Confirm Q1 before building"],
      },
    });
    expect(readDecisionMeta(e.repoHome, m.id)?.prep?.ownerNote).toContain(
      "I would approve its plan",
    );
    expect(
      fs.readFileSync(path.join(e.wt, ".flow-tmp", "plan.md"), "utf8"),
    ).toBe(plan);
    const line = log().find((l) => l.decision?.decisionId === m.id);
    expect(line?.decision).toMatchObject({
      action: "note",
      messageKind: "note",
    });
  });

  it("decide keeps the approve message", () => {
    const m = withConditions();
    const r = finish(m.id);
    expect(r).toMatchObject({ action: "approve", messageKind: "approve" });
  });

  it("advise leaves a redirect as it is", () => {
    const m = landed();
    judgeJson(m.id);
    verdictJson(
      m.id,
      goodVerdict({ decision: "redirect", points: ["Fix the plan"] }),
    );
    expect(advise()).toMatchObject({
      action: "redirect",
      messageKind: "redirect",
    });
  });
});

describe("no verdict", () => {
  it("gives an escalation and starts no retry", () => {
    const m = landed();
    judgeJson(m.id, { verdictReturned: false });

    const r = finish(m.id);

    expect(r.action).toBe("no-verdict");
    expect(has(m.id, "escalation.md")).toBe(true);
    const records = readStandingRecords(e.repoHome);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      kind: "escalation",
      decisionId: m.id,
      text: read(m.id, "escalation.md"),
    });
    finish(m.id);
    expect(readStandingRecords(e.repoHome)).toHaveLength(1);
    expect(e.calls).toHaveLength(0);
    expect(e.spawns).toHaveLength(0);
    expect(log()[0].decision).toMatchObject({
      action: "no-verdict",
      verdictReturned: false,
    });
  });
});

describe("the bar", () => {
  it("prepares no approve message for an approve below high confidence", () => {
    const m = landed();
    judgeJson(m.id);
    verdictJson(m.id, goodVerdict({ confidence: "medium" }));

    const r = finish(m.id);

    expect(r.action).toBe("escalate");
    expect(has(m.id, "message.md")).toBe(false);
    expect(log()[0].decision).toMatchObject({
      action: "escalate",
      stoppedBy: "judge",
    });
  });

  it("ends a judge escalation with standalone head lines and the legal replies", () => {
    const m = landed();
    judgeJson(m.id);
    verdictJson(m.id, goodVerdict({ confidence: "medium" }));

    finish(m.id);

    const text = read(m.id, "escalation.md");
    const [h1, h2, h3] = text.split("\n");
    expect(h1).toBe(`# Needs you: feat (plan, decision ${m.id})`);
    expect(h2).toMatch(/^Stopped: .+/);
    expect(h3).toMatch(/^No default: only you can rule on this plan/);
    expect(text).toContain("Nothing was sent to the pipeline.");
    expect(text).toContain("`ok feat`");
    expect(text).toContain("`feat: <what to change>`");
    expect(text).toContain("`cancel feat`");
    expect(text).not.toContain("answer the pipeline yourself");
    expect(text).not.toContain("fix what is named above");
  });

  it("turns a final-exchange ask into an escalation stating both positions", () => {
    const m = landed({ prep: prep({ finalExchange: true }) });
    judgeJson(m.id);
    verdictJson(
      m.id,
      goodVerdict({ decision: "ask", question: "Which flag name?" }),
    );

    const r = finish(m.id);

    expect(r.action).toBe("escalate");
    const text = read(m.id, "escalation.md");
    expect(text).toContain("Both positions");
    expect(text).toContain("Which flag name?");
  });
});

describe("an advisory decision", () => {
  const fit = (
    reason: PreconditionFailure["reason"],
    quote: string,
  ): PreconditionFailure => ({
    failed: "plan-deviates-from-request",
    reason,
    detail: "the plan's recommendation is not Proceed",
    quotes: [quote],
  });
  const advisoryMeta = (f: PreconditionFailure) =>
    landed({ prep: prep({ advisory: { failures: [f] } }) });
  const scope = () =>
    fit("fit-scope-change", "**Reconsider scope** — narrow it.");

  it("stays an escalation under planApproval advise", () => {
    const m = advisoryMeta(scope());
    judgeJson(m.id, { costUsd: 0.22 });
    verdictJson(m.id, goodVerdict());

    const r = finishDecision(
      { repo: e.repoName, decisionId: m.id },
      e.deps({ readConfig: () => ({ manager: { planApproval: "advise" } }) }),
    );

    expect(r.action).toBe("escalate");
    expect(has(m.id, "message.md")).toBe(false);
    expect(read(m.id, "escalation.md")).toContain("advice only");
  });

  it("writes an escalation, never a message, and spends the judge's cost on the line", () => {
    const m = advisoryMeta(scope());
    judgeJson(m.id, { costUsd: 0.22 });
    verdictJson(m.id, goodVerdict());

    const r = finish(m.id);

    expect(r.action).toBe("escalate");
    expect(has(m.id, "message.md")).toBe(false);
    const text = read(m.id, "escalation.md");
    expect(text).toContain("advice only");
    expect(text).toContain("> **Reconsider scope** — narrow it.");
    expect(text.split("\n")[2]).toContain("(the judge agrees)");
    expect(text).toContain("The judge ran as advice (about $0.22)");
    expect(text).not.toContain("nothing was spent");
    expect(log()[0].decision).toMatchObject({
      action: "escalate",
      stoppedBy: "screen",
      failedCheck: "plan-deviates-from-request",
      costUsd: 0.22,
    });
    expect(e.events.at(-1)).toMatchObject({
      action: "escalate",
      cost_usd: 0.22,
    });
    expect(readThread(e.repoHome, "feat", "plan-approval")).toEqual([]);
  });

  it("makes a redirecting judge's points the default on a scope change", () => {
    const m = advisoryMeta(scope());
    judgeJson(m.id);
    verdictJson(
      m.id,
      goodVerdict({
        decision: "redirect",
        points: ["Cut the settings screen."],
      }),
    );

    finish(m.id);

    const line = read(m.id, "escalation.md").split("\n")[2];
    expect(line).toContain("feat: Cut the settings screen.");
    expect(line).toContain("restate the recommendation as Proceed");
  });

  it("keeps No default on a push-back plan even when the judge approves", () => {
    const m = advisoryMeta(
      fit("fit-push-back", "push back: do something else"),
    );
    judgeJson(m.id);
    verdictJson(m.id, goodVerdict());

    finish(m.id);

    expect(read(m.id, "escalation.md").split("\n")[2]).toMatch(/^No default/);
  });

  it("a judge redirect on a Defer plan prints only as what the judge would send", () => {
    const m = advisoryMeta(fit("fit-not-build", "**Defer** — later."));
    judgeJson(m.id);
    verdictJson(
      m.id,
      goodVerdict({ decision: "redirect", points: ["Build it now."] }),
    );

    finish(m.id);

    const text = read(m.id, "escalation.md");
    expect(text.split("\n")[2]).toMatch(/^No default/);
    expect(text).toContain("The judge would send: Build it now.");
  });

  it("a judge that returned no verdict ends in the fixed fit text and says it could not finish", () => {
    const m = advisoryMeta(scope());
    judgeJson(m.id, { verdictReturned: false, costUsd: null });

    const r = finish(m.id);

    expect(r.action).toBe("escalate");
    const text = read(m.id, "escalation.md");
    expect(text).toContain("The judge could not finish as advice");
    expect(text).toContain("> **Reconsider scope** — narrow it.");
    expect(has(m.id, "message.md")).toBe(false);
  });

  it("does not use up the automatic redirect, but still counts as one paid call", () => {
    e.addPipeline(
      "feat",
      {},
      planWith(["src/feat.ts"], { hash: "0".repeat(64) }),
    );
    const m = advisoryMeta(scope());
    judgeJson(m.id, { costUsd: 0.22 });
    verdictJson(
      m.id,
      goodVerdict({
        decision: "redirect",
        points: ["Cut the settings screen."],
      }),
    );
    finish(m.id);
    const state = JSON.parse(
      fs.readFileSync(path.join(e.stateDir, "feat.json"), "utf8"),
    );
    const counted = {
      log: readManagerLog({ repo: e.repoName }, e.repoHome),
      ownerPrompts: [],
      escalations: [],
      state,
      pauseKey: "plan-approval" as const,
    };

    expect(screenRedirectCount(counted)).toBe(0);
    expect(callCount(counted)).toBe(1);
    const next = prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
    expect(next).toMatchObject({ state: "finished", action: "redirect" });
  });
});

describe("the record", () => {
  it("carries every field on one log line and keeps the packet and verdict files", () => {
    const m = landed();
    fs.writeFileSync(path.join(dir(m.id), "packet.md"), "the packet");
    judgeJson(m.id);
    verdictJson(m.id, goodVerdict());

    finish(m.id);

    expect(log()).toHaveLength(1);
    expect(log()[0].decision).toMatchObject({
      decisionId: "plan-a",
      kind: "plan",
      pauseKey: "plan-approval",
      stamp: m.stamp,
      action: "approve",
      reason: "the design settles it",
      packetPath: "/p/packet.md",
      packetChars: 1234,
      movedOut: 2,
      verdictPath: path.join(dir(m.id), "verdict.json"),
      verdictReturned: true,
      costUsd: 0.75,
      msToVerdict: 4200,
      debateReply: false,
      conditions: 0,
      errorTypes: [],
      oneWay: { paths: ["infra/a.tf"] },
      overlap: { siblings: 1, files: 1, dirs: 2 },
      newestOwnerPromptId: "o9",
      messageKind: "approve",
      model: expect.any(String),
      effort: expect.any(String),
    });
    expect(log()[0].decision?.messageSha256).toHaveLength(64);
    expect(has(m.id, "packet.md") && has(m.id, "verdict.json")).toBe(true);
    expect(e.events.at(-1)).toMatchObject({
      kind: "plan",
      action: "approve",
      packet_chars: 1234,
      cost_usd: 0.75,
      ms: 4200,
      verdict_returned: true,
    });
    expect(Object.keys(e.events.at(-1) ?? {})).not.toContain("slug");
  });

  it("appends the message to the thread", () => {
    const m = landed();
    judgeJson(m.id);
    verdictJson(m.id, goodVerdict());

    finish(m.id);

    const thread = readThread(e.repoHome, "feat", "plan-approval");
    expect(thread).toHaveLength(1);
    expect(thread[0]).toMatchObject({ from: "manager", decisionId: m.id });
    expect(thread[0].text).toBe(read(m.id, "message.md"));
  });

  it("changes nothing on a second Finish and reports already", () => {
    const m = landed();
    judgeJson(m.id);
    verdictJson(m.id, goodVerdict());
    const first = finish(m.id);

    const second = finish(m.id);

    expect(second).toMatchObject({
      already: true,
      action: "approve",
      messageSha256: first.messageSha256,
      started: [],
    });
    expect(log()).toHaveLength(1);
    expect(readThread(e.repoHome, "feat", "plan-approval")).toHaveLength(1);
  });
});

describe("the queue", () => {
  it("starts a queued decision it unblocks, with a packet that holds the finished verdict's log entry", () => {
    // Arrange: A runs on src/feat.ts; B (another pipeline) waits on the same file
    e.addPipeline("sib", {}, planWith(["src/feat.ts"]));
    const a = e.seed({
      id: "plan-a",
      state: "running",
      taskPaths: ["src/feat.ts"],
      prep: prep(),
    });
    const b = e.seed({
      id: "plan-b",
      slug: "sib",
      state: "queued",
      taskPaths: ["src/feat.ts"],
    });
    fs.mkdirSync(path.join(dir(b.id), "siblings"), { recursive: true });
    fs.writeFileSync(
      path.join(dir(b.id), "siblings", "feat.plan.md"),
      planWith(["src/feat.ts"]),
    );
    judgeJson(a.id);
    verdictJson(a.id, goodVerdict({ rationale: "marker-rationale-from-a" }));

    // Act
    const r = finish(a.id);

    // Assert
    expect(r.started).toEqual(["plan-b"]);
    expect(readDecisionMeta(e.repoHome, b.id)?.state).toBe("running");
    expect(e.spawns).toHaveLength(1);
    expect(read(b.id, "packet.md")).toContain("marker-rationale-from-a");
  });
});

describe("reapStale", () => {
  it("finishes a dead running decision as no verdict and frees its slot for a queued one", () => {
    const dead = e.seed({ id: "plan-dead", state: "running", pid: 7 });
    const waiting = e.seed({ id: "plan-wait", state: "queued" });

    const reaped = reapStale(e.repoHome, e.deps());

    expect(reaped).toEqual(["plan-dead"]);
    expect(readDecisionMeta(e.repoHome, dead.id)?.state).toBe("finished");
    expect(JSON.parse(read(dead.id, "judge.json"))).toMatchObject({
      verdictReturned: false,
    });
    expect(has(dead.id, "escalation.md")).toBe(true);
    expect(readDecisionMeta(e.repoHome, waiting.id)?.state).toBe("running");
  });

  it("leaves a live running decision alone", () => {
    e.alive.add(7);
    const run = e.seed({
      id: "plan-live",
      state: "running",
      pid: 7,
      startedAt: new Date(Date.UTC(2026, 9, 26, 1, 2, 0)).toISOString(),
    });
    expect(reapStale(e.repoHome, e.deps())).toEqual([]);
    expect(readDecisionMeta(e.repoHome, run.id)?.state).toBe("running");
  });
});
