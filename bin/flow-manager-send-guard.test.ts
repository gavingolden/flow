import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { denyOutput, main, type GuardDeps } from "./flow-manager-send-guard";
import { pauseStamp } from "./lib/decision-store";
import { makeEnv, type Env } from "./lib/exec-review-test-deps";
import { readManagerLog } from "./lib/manager-log";
import { prepareMessage, prepareOwnerMessage } from "./lib/manager-message";
import { recordPrepared } from "./lib/manager-owner-prepare";
import { writeManagerRecord } from "./lib/manager-record";
import { updateScope } from "./lib/manager-scope";
import { peerSlug } from "./lib/manager-send-check";
import { readStandingRecords } from "./lib/manager-standing";
import { markShown, openEscalation } from "./lib/manager-standing-write";
import { readState } from "./lib/state";

let e: Env;
let events: Array<Record<string, unknown>>;
let n: number;
beforeEach(() => {
  e = makeEnv();
  events = [];
  n = 0;
  updateScope(
    () => ({
      version: 1,
      scopes: [`repo:${e.repoName}`],
      updatedAt: "2026-10-26T00:00:00.000Z",
      source: "cli",
    }),
    e.repoHome,
  );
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
  fs.appendFileSync(
    path.join(e.repoHome, "owner-words.jsonl"),
    `${JSON.stringify({ id: "p1", ts: "2026-10-26T00:05:00.000Z", text: "carry on" })}\n`,
  );
});
afterEach(() => e.cleanup());

const guardDeps = (over: Partial<GuardDeps> = {}): GuardDeps => ({
  env: { FLOW_MANAGER_REPO: e.repoName },
  root: e.managerHome,
  stateDir: e.stateDir,
  readConfig: () => undefined,
  now: () => new Date("2026-10-26T02:00:00.000Z"),
  record: (a) => void events.push(a),
  ...over,
});

const io = (stdin: string) => {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      readStdin: async () => stdin,
      out: (s: string) => void out.push(s),
      err: (s: string) => void err.push(s),
    },
  };
};

const hook = (message: string, to = "feat") =>
  JSON.stringify({ tool_name: "SendMessage", tool_input: { to, message } });

function manager(kind: "redirect" | "ask" = "redirect"): {
  id: string;
  text: string;
} {
  const id = `d-${n++}`;
  const state = readState("feat", e.stateDir) as never;
  const p = prepareMessage({
    decision: {
      action: kind,
      conditions: [],
      points: ["Fix it"],
      text: "A question?",
      reason: "r",
      recommendation: "",
      errorTypes: [],
      debateReply: false,
    },
    decisionId: id,
    stamp: pauseStamp(state),
    by: "manager",
    slug: "feat",
  });
  record(id, p, "manager", "p1");
  return { id, text: p.text };
}

function record(
  id: string,
  p: ReturnType<typeof prepareMessage>,
  by: "manager" | "owner",
  ownerPromptId: string,
): void {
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
    by,
    origin: "owner-reply",
    reason: "test",
    ownerPromptId,
  });
}

const sends = () =>
  readManagerLog({}, e.repoHome).filter((l) => l.kind === "manager-send");

describe("peerSlug", () => {
  it("should strip a trailing [ref] and surrounding space", () => {
    expect(peerSlug("my-slug [abc123]")).toBe("my-slug");
    expect(peerSlug("my-slug")).toBe("my-slug");
    expect(peerSlug("  my-slug  [x y] ")).toBe("my-slug");
  });
});

describe("an allowed send", () => {
  it("prints nothing and logs one manager-send line with the decision, kind, sender and pause", async () => {
    const d = manager();
    const t = io(hook(d.text));

    expect(await main([], t.io, guardDeps())).toBe(0);

    expect(t.out).toEqual([]);
    expect(sends()).toHaveLength(1);
    expect(sends()[0]).toMatchObject({
      slug: "feat",
      repo: e.repoName,
      decisionId: d.id,
      messageKind: "redirect",
      by: "manager",
      pauseKey: "plan-approval",
    });
    expect(events).toEqual([
      { kind: "redirect", by: "manager", allowed: true, refusal: "none" },
    ]);
  });

  it("counts toward the exchange limit that was always zero before", async () => {
    for (let i = 0; i < 5; i++) {
      const d = manager();
      await main([], io(hook(d.text)).io, guardDeps());
    }
    const sixth = manager();
    const t = io(hook(sixth.text));

    await main([], t.io, guardDeps());

    expect(sends()).toHaveLength(5);
    expect(
      JSON.parse(t.out.join("")).hookSpecificOutput.permissionDecisionReason,
    ).toContain("exchange-limit");
  });

  it("sends a decision once: a second try is refused as already sent", async () => {
    const d = manager();
    await main([], io(hook(d.text)).io, guardDeps());
    const t = io(hook(d.text));

    await main([], t.io, guardDeps());

    expect(sends()).toHaveLength(1);
    expect(t.out.join("")).toContain("already-sent");
  });

  it("closes the escalation an owner-carried message answers", async () => {
    e.seed({ id: "esc-1" });
    const esc = openEscalation(
      e.repoHome,
      { decisionId: "esc-1", slug: "feat", text: "needs you" },
      new Date("2026-10-26T00:10:00.000Z"),
    );
    markShown(e.repoHome, esc.id, new Date("2026-10-26T00:20:00.000Z"));
    fs.appendFileSync(
      path.join(e.repoHome, "owner-words.jsonl"),
      `${JSON.stringify({ id: "p2", ts: "2026-10-26T00:30:00.000Z", text: "ok feat" })}\n`,
    );
    const id = "o-1";
    const p = prepareOwnerMessage({
      kind: "approve",
      decisionId: id,
      stamp: pauseStamp(readState("feat", e.stateDir) as never),
      ownerLine: "ok feat",
      why: "the owner answered",
    });
    record(id, p, "owner", "p2");

    await main([], io(hook(p.text)).io, guardDeps());

    const closed = readStandingRecords(e.repoHome).find((r) => r.id === esc.id);
    expect(closed?.closedAt).toBe("2026-10-26T02:00:00.000Z");
    expect(closed?.answerPromptId).toBe("p2");
    expect(sends()[0]).toMatchObject({ by: "owner", messageKind: "approve" });
  });
});

describe("a refused send", () => {
  it("prints the PreToolUse deny JSON with the reason, writes no log line and records a refusal event", async () => {
    const t = io(hook("hello there"));

    expect(await main([], t.io, guardDeps())).toBe(0);

    const parsed = JSON.parse(t.out.join(""));
    expect(parsed.hookSpecificOutput).toMatchObject({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
    });
    expect(parsed.hookSpecificOutput.permissionDecisionReason).toContain(
      "no-head",
    );
    expect(sends()).toEqual([]);
    expect(events).toEqual([
      { kind: "none", by: "none", allowed: false, refusal: "no-head" },
    ]);
  });

  it("names the first differing line of a changed body", async () => {
    const d = manager();
    const t = io(hook(d.text.replace("1. Fix it", "1. Fix that")));

    await main([], t.io, guardDeps());

    expect(t.out.join("")).toContain(
      'line 6: expected \\"1. Fix it\\", got \\"1. Fix that\\"',
    );
    expect(events[0]).toMatchObject({
      allowed: false,
      refusal: "body-mismatch",
    });
  });

  it("names the queued-again decision when the owner typed since the packet", async () => {
    const d = manager();
    fs.appendFileSync(
      path.join(e.repoHome, "owner-words.jsonl"),
      `${JSON.stringify({ id: "p9", ts: "2026-10-26T05:00:00.000Z", text: "one more thing" })}\n`,
    );
    const t = io(hook(d.text));

    await main([], t.io, guardDeps({ check: { requeue: () => "plan-new-1" } }));

    expect(t.out.join("")).toContain("owner-line-since");
    expect(t.out.join("")).toContain("plan-new-1");
    expect(sends()).toEqual([]);
  });

  it("denies when FLOW_MANAGER_REPO is unset", async () => {
    const d = manager();
    const t = io(hook(d.text));

    expect(await main([], t.io, guardDeps({ env: {} }))).toBe(0);

    expect(
      JSON.parse(t.out.join("")).hookSpecificOutput.permissionDecision,
    ).toBe("deny");
    expect(sends()).toEqual([]);
  });

  it("denies on unparseable or empty stdin", async () => {
    for (const stdin of ["", "{nope"]) {
      const t = io(stdin);
      expect(await main([], t.io, guardDeps())).toBe(0);
      expect(
        JSON.parse(t.out.join("")).hookSpecificOutput.permissionDecision,
      ).toBe("deny");
    }
    expect(sends()).toEqual([]);
  });

  it("records only closed values in the event, never a name or text", async () => {
    await main([], io(hook("secret words", "feat")).io, guardDeps());
    expect(JSON.stringify(events)).not.toContain("feat");
    expect(JSON.stringify(events)).not.toContain("secret");
  });

  it("refuses stray arguments", async () => {
    const t = io("");
    expect(await main(["--to", "feat"], t.io, guardDeps())).toBe(2);
  });
});

describe("denyOutput", () => {
  it("should be one JSON line", () => {
    expect(denyOutput("no").endsWith("\n")).toBe(true);
  });
});

describe("file mode", () => {
  it("should be executable", () => {
    const mode = fs.statSync(
      path.join(__dirname, "flow-manager-send-guard.ts"),
    ).mode;
    expect(mode & 0o111).not.toBe(0);
  });
});
