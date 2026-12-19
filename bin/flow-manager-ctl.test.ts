import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "./flow-manager-ctl";
import { upsertGrant } from "./lib/manager-grants";
import { appendManagerLog, readManagerLog } from "./lib/manager-log";
import { addProposal } from "./lib/manager-proposals";
import { readManagerRecord, writeManagerRecord } from "./lib/manager-record";
import { readScope, updateScope } from "./lib/manager-scope";
import { writeState, type PipelineState } from "./lib/state";

let dir: string;
let home: string;
let stateDir: string;
const NOW = new Date("2026-11-12T10:00:00.000Z");
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mctl-"));
  home = path.join(dir, "flow");
  stateDir = path.join(dir, "state");
  fs.mkdirSync(stateDir, { recursive: true });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const put = (slug: string, repo: string, phase = "gated") =>
  writeState(
    {
      slug,
      phase,
      repo,
      updatedAt: NOW.toISOString(),
      phaseLog: [{ phase, at: NOW.toISOString() }],
    } as PipelineState,
    stateDir,
  );
const scopeTo = (...scopes: string[]) =>
  updateScope(
    () => ({ version: 1, scopes, updatedAt: NOW.toISOString(), source: "cli" }),
    home,
  );
const REC = {
  version: 2 as const,
  repo: "flow",
  repoPath: "/r/flow",
  window: "manager-flow",
  mode: "watch" as const,
  startedAt: "2026-11-12T09:00:00.000Z",
  model: "opus" as const,
  effort: "high" as const,
  heartbeatSec: 900,
  stopWhenIdle: false,
};
const ownerTyped = (ts: string, text = "go") => {
  fs.mkdirSync(home, { recursive: true });
  fs.appendFileSync(
    path.join(home, "owner-words.jsonl"),
    `${JSON.stringify({ id: `w-${ts}`, ts, text })}\n`,
  );
};
async function ctl(...argv: string[]) {
  const lines: string[] = [];
  const errs: string[] = [];
  const code = await run(argv, {
    root: dir,
    env: { FLOW_MANAGER_REPO: "flow" },
    stateDir,
    now: () => NOW,
    exec: async () => ({ exitCode: 1, stdout: "", stderr: "" }),
    out: (s) => lines.push(s),
    err: (s) => errs.push(s),
  });
  return { code, out: lines.join("\n"), err: errs.join("\n") };
}

describe("the window home", () => {
  it("exits 2 with one line when FLOW_MANAGER_REPO is not set", async () => {
    const errs: string[] = [];
    const code = await run(["scope", "show"], {
      root: dir,
      env: {},
      out: () => {},
      err: (m) => errs.push(m),
    });
    expect(code).toBe(2);
    expect(errs).toHaveLength(1);
    expect(fs.existsSync(home)).toBe(false);
  });
});

describe("mode", () => {
  it("watch writes the record and prints the mode", async () => {
    writeManagerRecord({ ...REC, mode: "drive" }, home);
    const r = await ctl("mode", "watch");
    expect(r.code).toBe(0);
    expect(r.out).toBe("mode watch");
    expect(readManagerRecord(home)?.mode).toBe("watch");
  });

  it("drive needs an owner prompt since the wake, then switches", async () => {
    writeManagerRecord(REC, home);
    const refused = await ctl("mode", "drive");
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("a question does not count");
    expect(readManagerRecord(home)?.mode).toBe("watch");
    expect(refused.err).toContain("a question does not count");
    ownerTyped("2026-11-12T09:30:00.000Z", "what is waiting?");
    expect((await ctl("mode", "drive")).code).toBe(2);
    ownerTyped("2026-11-12T09:31:00.000Z");
    ownerTyped("2026-11-12T09:32:00.000Z", "is it running?");
    expect((await ctl("mode", "drive")).code).toBe(0);
    expect(readManagerRecord(home)?.mode).toBe("drive");
  });

  it("rejects any other mode", async () => {
    writeManagerRecord(REC, home);
    expect((await ctl("mode", "auto")).code).toBe(2);
  });
});

describe("status", () => {
  it("prints the limits line first, then rows with run costs", async () => {
    scopeTo("repo:flow");
    writeManagerRecord(REC, home);
    put("mine", "/r/flow", "implementing");
    put("elsewhere", "/r/other", "implementing");
    const lines: string[] = [];
    const code = await run(["status"], {
      root: dir,
      env: { FLOW_MANAGER_REPO: "flow" },
      stateDir,
      now: () => NOW,
      cost: async () => ({
        total: 12.5,
        byModel: {},
        delegatedUsd: 0,
        unknownModels: [],
        hasData: true,
      }),
      out: (s) => lines.push(s),
      err: () => {},
    });
    const out = lines.join("\n");
    expect(code).toBe(0);
    const body = out.split("\n").filter((l) => l !== "");
    expect(body[0]).toBe("# Manager status");
    expect(body[2]).toBe(
      "Mode: watch — nothing is sent to pipelines except a note",
    );
    expect(body[3]).toBe("Live pipelines: 1 · 0 need you");
    expect(body[4]).toMatch(/^Limits: 0\/\d+ runs committed/);
    expect(out).toContain("(window turns not included)");
    expect(out).toMatch(/\| mine \|.*\| - \| \$12\.50 \|/);
    expect(out).not.toContain("elsewhere");
  });
});

describe("ack", () => {
  it("sets lastAckAt on the record", async () => {
    writeManagerRecord(REC, home);
    expect((await ctl("ack")).code).toBe(0);
    expect(readManagerRecord(home)?.lastAckAt).toBe(NOW.toISOString());
  });
});

describe("scope limits", () => {
  it("narrowing always works; widening needs a fresh owner prompt", async () => {
    put("mine", "/r/flow");
    put("other-one", "/r/flow");
    writeManagerRecord(REC, home);
    scopeTo("pipeline:mine");
    const refused = await ctl("scope", "add", "--scope", "pipeline:other-one");
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("a question does not count");
    expect(readScope(home)?.scopes).toEqual(["pipeline:mine"]);
    ownerTyped("2026-11-12T09:29:00.000Z", "which pipelines are open?");
    expect(
      (await ctl("scope", "add", "--scope", "pipeline:other-one")).code,
    ).toBe(2);
    ownerTyped("2026-11-12T09:30:00.000Z");
    expect(
      (await ctl("scope", "add", "--scope", "pipeline:other-one")).code,
    ).toBe(0);
    expect(
      (await ctl("scope", "remove", "--scope", "pipeline:mine")).code,
    ).toBe(0);
    expect(readScope(home)?.scopes).toEqual(["pipeline:other-one"]);
  });

  it("refuses an entry for another repo, whatever the owner typed", async () => {
    put("theirs", "/r/other");
    writeManagerRecord(REC, home);
    ownerTyped("2026-11-12T09:30:00.000Z");
    for (const entry of ["repo:other", "pipeline:theirs"]) {
      const r = await ctl("scope", "add", "--scope", entry);
      expect(r.code, entry).toBe(2);
      expect(r.err).toContain("outside this window's repo");
    }
    expect(readScope(home)).toBeNull();
  });
});

describe("brief", () => {
  it("exits 3 with no content for an out-of-scope slug", async () => {
    put("mine", "/r/flow");
    put("theirs", "/r/other");
    scopeTo("repo:flow");
    const r = await ctl("brief", "--slug", "theirs");
    expect(r.code).toBe(3);
    expect(JSON.parse(r.out)).toEqual({ ok: false, reason: "out-of-scope" });
    const ok = await ctl("brief", "--slug", "mine");
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.out)).toMatchObject({
      ok: true,
      slug: "mine",
      pauseMissing: true,
    });
  });
});

describe("scope", () => {
  it("add --focus --resolved changes entries, focus and pendingResolve in one write", async () => {
    updateScope(
      () => ({
        version: 1,
        scopes: ["repo:flow"],
        updatedAt: NOW.toISOString(),
        source: "cli",
        focus: [
          {
            id: "launch-1",
            text: "cover the flow repo",
            at: NOW.toISOString(),
            from: "launch",
          },
        ],
        pendingResolve: true,
      }),
      home,
    );
    const r = await ctl(
      "scope",
      "add",
      "--scope",
      "epic:e1",
      "--focus",
      "watch the migration",
      "--resolved",
    );
    expect(r.code).toBe(0);
    const file = readScope(home);
    expect(file?.scopes).toEqual(["repo:flow", "epic:e1"]);
    expect(file?.focus?.map((f) => f.text)).toEqual([
      "cover the flow repo",
      "watch the migration",
    ]);
    expect(file?.pendingResolve).toBeUndefined();
    expect(file?.source).toBe("owner-words");
    expect(JSON.parse(r.out).scopes).toEqual([
      { scope: "repo:flow", origin: "flag" },
      { scope: "epic:e1", origin: "words" },
    ]);
    expect(file?.origins).toEqual({
      "repo:flow": "flag",
      "epic:e1": "words",
    });
  });

  it("set marks the named entries as words, and remove drops an entry's origin", async () => {
    await ctl("scope", "set", "--scope", "repo:flow", "--scope", "epic:e1");
    await ctl("scope", "remove", "--scope", "epic:e1");
    expect(readScope(home)?.origins).toEqual({ "repo:flow": "words" });
    const shown = JSON.parse((await ctl("scope", "show")).out);
    expect(shown.scopes).toEqual([{ scope: "repo:flow", origin: "words" }]);
  });

  it("drops a focus note by id and rejects a malformed scope", async () => {
    updateScope(
      () => ({
        version: 1,
        scopes: ["repo:flow"],
        updatedAt: NOW.toISOString(),
        source: "cli",
        focus: [
          { id: "f-1", text: "x", at: NOW.toISOString(), from: "launch" },
        ],
      }),
      home,
    );
    await ctl("scope", "remove", "--drop-focus", "f-1");
    expect(readScope(home)?.focus).toBeUndefined();
    const bad = await ctl("scope", "add", "--scope", "all");
    expect(bad.code).toBe(2);
  });

  it("show lists each in-scope pipeline, keeps pending launch words and stamps lastSeenAt", async () => {
    put("mine", "/r/flow");
    updateScope(
      () => ({
        version: 1,
        scopes: ["repo:flow"],
        updatedAt: NOW.toISOString(),
        source: "cli",
        focus: [
          {
            id: "l",
            text: "watch flow",
            at: NOW.toISOString(),
            from: "launch",
          },
        ],
        pendingResolve: true,
      }),
      home,
    );
    writeManagerRecord(REC, home);
    const r = JSON.parse((await ctl("scope", "show")).out);
    expect(r.pipelines).toEqual([{ slug: "mine", phase: "gated" }]);
    expect(r.pendingLaunchWords).toEqual(["watch flow"]);
    expect(readManagerRecord(home)?.lastSeenAt).toBe(NOW.toISOString());
  });

  it("show lists live pipelines under pipelines and finished ones under finished", async () => {
    scopeTo("repo:flow");
    put("live-a", "/r/flow", "implementing");
    put("live-b", "/r/flow", "gated");
    put("done-a", "/r/flow", "merged");
    put("done-b", "/r/flow", "cancelled");
    writeManagerRecord(REC, home);
    const r = JSON.parse((await ctl("scope", "show")).out);
    expect(r.pipelines).toEqual(
      expect.arrayContaining([
        { slug: "live-a", phase: "implementing" },
        { slug: "live-b", phase: "gated" },
      ]),
    );
    expect(r.pipelines).toHaveLength(2);
    expect(r.finished).toEqual(
      expect.arrayContaining([
        { slug: "done-a", phase: "merged" },
        { slug: "done-b", phase: "cancelled" },
      ]),
    );
    expect(r.finished).toHaveLength(2);
  });

  it("candidates carry slug, repo and epic only", async () => {
    put("mine", "/r/flow", "plan-pending-review");
    const r = await ctl("scope", "candidates");
    expect(r.out).toBe("mine\tflow\t-");
    expect(r.out).not.toContain("plan-pending");
  });
});

describe("digest and proposals", () => {
  it("digest ignores decisions about out-of-scope pipelines", async () => {
    put("mine", "/r/flow");
    put("theirs", "/r/other");
    scopeTo("repo:flow");
    for (const slug of ["mine", "theirs"]) {
      appendManagerLog(
        {
          ts: NOW.toISOString(),
          kind: "manager-decision",
          repo: "flow",
          slug,
          reason: "nudged",
        },
        { home },
      );
    }
    const d = await ctl("digest", "--mark-seen");
    expect(d.out).toContain("1 decisions made for you");
    expect((await ctl("digest")).out).toContain("0 decisions made for you");
  });

  it("lists only proposals whose slug or epic is in scope", async () => {
    put("mine", "/r/flow");
    put("theirs", "/r/other");
    scopeTo("repo:flow");
    const base = {
      kind: "stale-cancel" as const,
      text: "t",
      createdAt: NOW.toISOString(),
    };
    addProposal({ ...base, id: "p-000001", repo: "flow", slug: "mine" }, home);
    addProposal(
      { ...base, id: "p-000002", repo: "other", slug: "theirs" },
      home,
    );
    const r = JSON.parse((await ctl("proposal", "list")).out);
    expect(r.map((x: { id: string }) => x.id)).toEqual(["p-000001"]);
    expect(
      (await ctl("proposal", "answer", "p-000002", "--answer", "yes")).code,
    ).toBe(3);
    expect(
      (await ctl("proposal", "answer", "p-000001", "--answer", "yes")).code,
    ).toBe(0);
  });

  it("adds a proposal for an in-scope slug and logs it", async () => {
    put("mine", "/r/flow");
    scopeTo("repo:flow");
    const r = await ctl(
      "proposal",
      "add",
      "--kind",
      "stale-cancel",
      "--text",
      "cancel it?",
      "--slug",
      "mine",
    );
    expect(r.code).toBe(0);
    expect(readManagerLog({}, home).map((e) => e.kind)).toEqual([
      "proposal-added",
    ]);
  });

  it("ignores a caller-chosen --id and always generates one", async () => {
    put("mine", "/r/flow");
    scopeTo("repo:flow");
    const r = await ctl(
      "proposal",
      "add",
      "--kind",
      "stale-cancel",
      "--text",
      "cancel it?",
      "--slug",
      "mine",
      "--id",
      "",
    );
    expect(JSON.parse(r.out).id).toMatch(/^p-[0-9a-f]{6}$/);
  });

  it("rejects an unknown verb, and `log` is no longer one", async () => {
    expect((await ctl("bogus")).code).toBe(2);
    const r = await ctl(
      "log",
      "--kind",
      "manager-decision",
      "--slug",
      "mine",
      "--reason",
      "x",
    );
    expect(r.code).toBe(2);
    expect(r.err).toContain("usage:");
    expect(readManagerLog({}, home)).toEqual([]);
  });
});

describe("ruling write", () => {
  const W = "2026-11-12T09:00:00.000Z";
  function paused() {
    const wt = path.join(dir, "wt");
    fs.mkdirSync(path.join(wt, ".flow-tmp"), { recursive: true });
    fs.writeFileSync(
      path.join(wt, ".flow-tmp", "plan.md"),
      "# Task breakdown\n\n- **Contract:**\n  - edit x\n",
    );
    writeState(
      {
        slug: "mine",
        phase: "plan-pending-review",
        repo: "/r/flow",
        worktree: wt,
        updatedAt: W,
        phaseLog: [{ phase: "plan-pending-review", at: W }],
      } as PipelineState,
      stateDir,
    );
    upsertGrant(
      {
        scope: "pipeline:mine",
        classes: ["plan"],
        grantedAt: W,
        grantedBy: "owner-cli",
      },
      home,
    );
    appendManagerLog(
      {
        ts: "2026-11-12T09:30:00.000Z",
        kind: "exec-decision",
        repo: "flow",
        slug: "mine",
        exec: { decisionId: "plan-1", reviewKind: "plan", action: "approve" },
      },
      { home },
    );
  }
  const write = (...extra: string[]) =>
    ctl(
      "ruling",
      "write",
      "--slug",
      "mine",
      "--reply",
      "approve",
      "--source",
      "manager",
      "--reason",
      "executive approved",
      ...extra,
    );

  it("writes a ruling for an in-scope pipeline and prints the RULING message to send", async () => {
    paused();
    scopeTo("pipeline:mine");
    const r = await write("--decision", "plan-1");
    expect(r.code).toBe(0);
    const o = JSON.parse(r.out);
    expect(o).toMatchObject({ ok: true });
    expect(o.message).toBe(`RULING ${o.id}`);
    expect(fs.existsSync(path.join(home, "rulings", `${o.id}.json`))).toBe(
      true,
    );
    expect(
      readManagerLog({ slug: "mine" }, home).some(
        (e) => e.kind === "ruling-written" && e.key === `ruling:${o.id}`,
      ),
    ).toBe(true);
  });

  it("refuses an out-of-scope slug with exit 3 and writes nothing", async () => {
    paused();
    scopeTo("pipeline:someone-else");
    const r = await write("--decision", "plan-1");
    expect(r.code).toBe(3);
    expect(JSON.parse(r.out)).toEqual({ ok: false, reason: "out-of-scope" });
    expect(fs.existsSync(path.join(home, "rulings"))).toBe(false);
  });

  it("passes a writer refusal through (no executive approve named)", async () => {
    paused();
    scopeTo("pipeline:mine");
    const r = await write();
    expect(r.code).toBe(3);
    expect(JSON.parse(r.out)).toEqual({
      ok: false,
      reason: "no-exec-approval",
    });
  });

  it("exits 2 on missing or invalid arguments, and a redirect needs --text", async () => {
    expect((await ctl("ruling", "write", "--slug", "mine")).code).toBe(2);
    expect((await ctl("ruling")).code).toBe(2);
    const r = await ctl(
      "ruling",
      "write",
      "--slug",
      "mine",
      "--reply",
      "redirect",
      "--source",
      "manager",
      "--reason",
      "memo",
    );
    expect(r.code).toBe(2);
    expect(r.err).toContain("needs --text");
  });
});

describe("standing, hold and unhold", () => {
  const typed = (id: string, text: string) => {
    fs.mkdirSync(home, { recursive: true });
    fs.appendFileSync(
      path.join(home, "owner-words.jsonl"),
      `${JSON.stringify({ id, ts: NOW.toISOString(), text })}\n`,
    );
  };

  it("adds a standing instruction with the owner's text and lists it", async () => {
    typed("w1", "  always use bun\n");
    const added = await ctl("standing", "add", "--label", "runtime");
    expect(added.code).toBe(0);
    const listed = await ctl("standing", "list");
    expect(listed.code).toBe(0);
    expect(listed.out).toMatch(
      /^s-[0-9a-f]{6} standing - runtime\n {2} {2}always use bun/,
    );
  });

  it("holds a pipeline and unholds it by slug", async () => {
    typed("w1", "hold alpha");
    expect((await ctl("hold", "--slug", "alpha", "--label", "wait")).code).toBe(
      0,
    );
    expect((await ctl("standing", "list")).out).toContain("hold alpha - wait");
    const r = await ctl("unhold", "--slug", "alpha");
    expect(r.out).toBe("released 1 hold on alpha");
    expect((await ctl("standing", "list")).out).toBe(
      "no standing instructions or holds",
    );
  });

  it("revokes a standing instruction by id", async () => {
    typed("w1", "words");
    await ctl("standing", "add", "--label", "x");
    const id = (await ctl("standing", "list")).out.split(" ")[0];
    expect((await ctl("standing", "revoke", id)).code).toBe(0);
    expect((await ctl("standing", "revoke", id)).code).toBe(2);
  });

  it("exits 2 with one line for a long label, no prompt, or no slug", async () => {
    const noPrompt = await ctl("standing", "add", "--label", "x");
    expect(noPrompt.code).toBe(2);
    expect(noPrompt.err.split("\n")).toHaveLength(1);
    typed("w1", "words");
    const long = await ctl("standing", "add", "--label", "x".repeat(81));
    expect(long.code).toBe(2);
    expect(long.err).toContain("80");
    expect((await ctl("hold", "--label", "x")).code).toBe(2);
    expect((await ctl("unhold")).code).toBe(2);
  });
});

describe("outbox, owner-reply, note and reverse", () => {
  it("prints nothing to send, and exits 2 with the reason when nothing is open", async () => {
    expect((await ctl("outbox")).out).toBe("nothing to send");
    expect(JSON.parse((await ctl("outbox", "--json")).out)).toEqual({
      messages: [],
      escalations: [],
      told: [],
      dropped: [],
      noReply: [],
    });
    const r = await ctl("owner-reply", "--kind", "approve");
    expect(r.code).toBe(2);
    expect(r.err).toContain("no line from you");
  });

  it("exits 2 on bad arguments", async () => {
    expect((await ctl("owner-reply", "--kind", "merge")).code).toBe(2);
    expect((await ctl("note", "--slug", "a")).code).toBe(2);
    expect((await ctl("reverse", "--decision", "d")).code).toBe(2);
  });
});
