import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run, type WaitDeps } from "./flow-manager-wait";
import { reapStale } from "./lib/exec-review-finish";
import { prepareDecision } from "./lib/exec-review-plan";
import { makeEnv, planWith } from "./lib/exec-review-test-deps";
import { readDecisionMeta, updateDecisionMeta } from "./lib/decision-store";
import { readManagerConfig } from "./lib/manager-config";
import { appendManagerLog, readManagerLog } from "./lib/manager-log";
import {
  updateManagerRecord,
  writeManagerRecord,
  type ManagerRecord,
} from "./lib/manager-record";
import { updateScope } from "./lib/manager-scope";
import { appendThread } from "./lib/manager-thread";
import { parseArgs } from "./lib/manager-wait-args";
import { ackWake, readWaiter, writeWaiter } from "./lib/manager-waiter";
import { writeState, type PipelineState } from "./lib/state";

const T0 = Date.parse("2026-11-12T10:00:00.000Z");
const LONG = { timeout: 30_000 };
let dir: string;
let home: string;
let stateDir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mwaitcli-"));
  home = path.join(dir, "manager");
  stateDir = path.join(dir, "state");
  fs.mkdirSync(stateDir, { recursive: true });
  writeManagerRecord(liveRecord(), home);
  scopeTo(["repo:flow"]);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const scopeTo = (scopes: string[]) =>
  updateScope(
    () => ({
      version: 1,
      scopes,
      updatedAt: new Date(T0).toISOString(),
      source: "owner-words",
    }),
    home,
  );

const liveRecord = (over: Partial<ManagerRecord> = {}): ManagerRecord => ({
  version: 2,
  repo: "flow",
  repoPath: "/r/flow",
  window: "manager-flow",
  mode: "drive",
  startedAt: new Date(T0 - 3_600_000).toISOString(),
  model: "opus",
  effort: "high",
  heartbeatSec: readManagerConfig().heartbeatSec,
  stopWhenIdle: false,
  ...over,
});

const put = (slug: string, phase: string, repo = "/r/flow", at = T0) =>
  writeState(
    {
      slug,
      phase,
      repo,
      updatedAt: new Date(at).toISOString(),
      phaseLog: [{ phase, at: new Date(at).toISOString() }],
    } as PipelineState,
    stateDir,
  );

/** One decision Finish ended: its folder holds `file`, and one `decision` line is logged. */
function finishDecision(
  id: string,
  file: "message.md" | "escalation.md" | "verdict.json",
  slug = "a",
) {
  const folder = path.join(home, "decisions", id);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, file), "text");
  appendManagerLog(
    {
      ts: new Date(T0).toISOString(),
      kind: "decision",
      repo: "flow",
      slug,
      decision: { decisionId: id } as never,
    },
    { home },
  );
}

type Harness = {
  deps: WaitDeps;
  lines: string[];
  notified: string[][];
  recorded: Array<[string, Record<string, unknown>]>;
  reaps: number[];
  tick: number;
};
function harness(onSleep: (n: number) => void = () => {}, start = T0): Harness {
  let t = start;
  const h: Harness = {
    lines: [],
    notified: [],
    recorded: [],
    reaps: [],
    tick: 0,
    deps: {
      home,
      stateDir,
      pid: 4242,
      kill: () => {},
      now: () => t,
      sleep: async (ms) => {
        t += ms;
        h.tick++;
        onSleep(h.tick);
      },
      out: (l) => h.lines.push(l),
      notify: (a) => h.notified.push(a),
      exec: async () => ({ exitCode: 0, stdout: "{}", stderr: "" }),
      record: (e, a) => h.recorded.push([e, a]),
      procs: () => undefined,
      windowGone: () => false,
      reap: () => h.reaps.push(t),
    },
  };
  return h;
}
const result = (h: Harness) => JSON.parse(h.lines.at(-1) ?? "{}");

describe("parseArgs", () => {
  it("defaults to an unbounded 5 s / 10 s waiter and rejects bad values", () => {
    expect(parseArgs([])).toMatchObject({
      intervalSec: 5,
      settleSec: 10,
      maxSec: 0,
      ensure: false,
    });
    expect(parseArgs(["--interval", "x"])).toHaveProperty("error");
    expect(parseArgs(["--bogus"])).toHaveProperty("error");
  });
});

describe("flow-manager-wait", () => {
  it("wakes once for a transition and keeps it in wake.json until acked", async () => {
    put("a", "implementing");
    const h = harness((n) => {
      if (n === 1) put("a", "gated", "/r/flow", T0 + 6000);
    });
    expect(await run([], h.deps)).toBe(0);
    const r = result(h);
    expect(r.outcome).toBe("wake");
    expect(r.reread).toBe("wake-protocol.md");
    expect(r.events).toEqual([
      {
        kind: "transition",
        slug: "a",
        repo: "flow",
        from: "implementing",
        to: "gated",
      },
    ]);
    const wake = JSON.parse(
      fs.readFileSync(path.join(home, "wake.json"), "utf8"),
    );
    expect(wake.events).toHaveLength(1);
  });

  it("re-emits unacknowledged events from a fresh waiter at once", async () => {
    put("a", "implementing");
    const first = harness((n) => {
      if (n === 1) put("a", "gated", "/r/flow", T0 + 6000);
    });
    await run([], first.deps);
    const again = harness();
    await run([], again.deps);
    expect(result(again).events).toEqual(result(first).events);
    expect(again.tick).toBe(0);
    expect(again.recorded.filter(([e]) => e === "manager.wake")).toHaveLength(
      1,
    );
  });

  it("--ensure reports a live waiter without starting one, and start-needed otherwise", async () => {
    const h = harness();
    expect((await run(["--ensure"], h.deps), result(h).outcome)).toBe(
      "start-needed",
    );
    const rec = {
      version: 1 as const,
      pid: 4242,
      startedAt: new Date(T0).toISOString(),
      aliveAt: new Date(T0).toISOString(),
    };
    writeWaiter(rec, home);
    const h2 = harness();
    await run(["--ensure"], h2.deps);
    expect(result(h2).outcome).toBe("already-running");
    expect(readWaiter(home)).toEqual(rec);
    expect(h2.tick).toBe(0);
  });

  it("--ensure does not count a waiter that started before this manager launched", async () => {
    writeManagerRecord(
      liveRecord({
        startedAt: new Date(T0 + 1000).toISOString(),
        heartbeatSec: 900,
      }),
      home,
    );
    writeWaiter(
      {
        version: 1,
        pid: 4242,
        startedAt: new Date(T0).toISOString(),
        aliveAt: new Date(T0).toISOString(),
      },
      home,
    );
    const h = harness();
    await run(["--ensure"], h.deps);
    expect(result(h).outcome).toBe("start-needed");
  });

  it("exits 2 with one line when it runs outside a manager window", async () => {
    const saved = process.env.FLOW_MANAGER_REPO;
    delete process.env.FLOW_MANAGER_REPO;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const h = harness();
      const { home: _unused, ...noHome } = h.deps;
      expect(await run([], noHome)).toBe(2);
      expect(err).toHaveBeenCalledTimes(1);
      expect(h.lines).toEqual([]);
    } finally {
      err.mockRestore();
      if (saved !== undefined) process.env.FLOW_MANAGER_REPO = saved;
    }
  });

  it("resumes the heartbeat clock from the previous waiter process", async () => {
    put("a", "implementing");
    await run(["--max-sec", "40", "--heartbeat", "60"], harness().deps);
    const h = harness(() => {}, T0 + 40_000);
    await run(["--max-sec", "40", "--heartbeat", "60"], h.deps);
    expect(h.recorded.filter(([e]) => e === "manager.heartbeat")).toHaveLength(
      1,
    );
  });

  it("a stale waiter record counts as dead", async () => {
    writeWaiter(
      {
        version: 1,
        pid: 4242,
        startedAt: "x",
        aliveAt: new Date(T0 - 600_000).toISOString(),
      },
      home,
    );
    const h = harness();
    await run(["--ensure"], h.deps);
    expect(result(h).outcome).toBe("start-needed");
  });

  it("a newer waiter supersedes the older one", async () => {
    const h = harness((n) => {
      if (n === 1) {
        writeWaiter(
          {
            version: 1,
            pid: 9,
            startedAt: "2099-01-01T00:00:00.000Z",
            aliveAt: "2099-01-01T00:00:00.000Z",
          },
          home,
        );
      }
    });
    await run([], h.deps);
    expect(result(h).outcome).toBe("superseded");
  });

  it("rewrites status.md only on change and shows when the watcher was last alive", async () => {
    put("a", "implementing");
    const generated: string[] = [];
    const read = () =>
      fs
        .readFileSync(path.join(home, "status.md"), "utf8")
        .split("\n")
        .find((l) => l.startsWith("Generated")) ?? "";
    const h = harness(() => generated.push(read()));
    await run(["--max-sec", "20"], h.deps);
    expect(result(h).outcome).toBe("timeout");
    expect(new Set(generated).size).toBe(1);
    expect(generated[0]).toMatch(/watcher last alive at \d\d:\d\d/);
  });

  it(
    "wakes once when a heartbeat finds an in-scope PR merged out of band, and not again after the ack",
    LONG,
    async () => {
      writeState(
        {
          slug: "a",
          phase: "ci-waiting",
          repo: "/r/flow",
          pr: 7,
          prUrl: "https://github.com/acme/flow/pull/7",
          updatedAt: new Date(T0).toISOString(),
          phaseLog: [{ phase: "ci-waiting", at: new Date(T0).toISOString() }],
        } as PipelineState,
        stateDir,
      );
      const merged = async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            r0: {
              nameWithOwner: "acme/flow",
              p7: { number: 7, state: "MERGED" },
            },
          },
        }),
        stderr: "",
      });
      const args = [
        "--heartbeat",
        "60",
        "--settle",
        "0",
        "--max-sec",
        "130",
        "--interval",
        "10",
      ];
      const h = harness();
      h.deps.exec = merged;
      await run(args, h.deps);
      expect(result(h).outcome).toBe("wake");
      expect(result(h).events).toEqual([
        { kind: "merged-out-of-band", slug: "a", repo: "flow", to: "MERGED" },
      ]);
      ackWake(home);
      const h2 = harness(() => {}, T0 + 10_000);
      h2.deps.exec = merged;
      await run(args, h2.deps);
      expect(result(h2).outcome).toBe("timeout");
    },
  );

  it(
    "records a heartbeat event each time the heartbeat query runs",
    LONG,
    async () => {
      put("a", "implementing");
      const h = harness();
      await run(
        ["--max-sec", "130", "--heartbeat", "60", "--interval", "10"],
        h.deps,
      );
      expect(
        h.recorded.filter(([e]) => e === "manager.heartbeat"),
      ).toHaveLength(2);
    },
  );

  it("neither wake.json nor stdout names an out-of-scope slug", async () => {
    put("a", "implementing");
    put("secret-o", "implementing", "/r/other");
    const h = harness((n) => {
      if (n === 1) put("secret-o", "gated", "/r/other", T0 + 6000);
    });
    await run(["--max-sec", "30"], h.deps);
    expect(result(h).outcome).toBe("timeout");
    expect(h.lines.join("")).not.toContain("secret-o");
    expect(fs.existsSync(path.join(home, "wake.json"))).toBe(false);
  });

  it("wakes once for a stale pipeline without touching its state, and not for an owner-needed one", async () => {
    const old = T0 - 8 * 86_400_000;
    put("stale-one", "implementing", "/r/flow", old);
    put("stale-gated", "gated", "/r/flow", old);
    const before = fs.readFileSync(
      path.join(stateDir, "stale-one.json"),
      "utf8",
    );
    const h1 = harness();
    await run(["--max-sec", "20", "--settle", "0"], h1.deps);
    expect(result(h1).events).toEqual([
      { kind: "new", slug: "stale-gated", repo: "flow", to: "gated" },
    ]);
    ackWake(home);
    const h2 = harness();
    await run(["--max-sec", "10", "--settle", "0"], h2.deps);
    expect(result(h2).events).toEqual([
      { kind: "stale", slug: "stale-one", repo: "flow", to: "implementing" },
    ]);
    ackWake(home);
    const h3 = harness();
    await run(["--max-sec", "10", "--settle", "0"], h3.deps);
    expect(result(h3).outcome).toBe("timeout");
    expect(fs.readFileSync(path.join(home, "status.md"), "utf8")).toMatch(
      /\| stale-gated \|.*waiting \d+d on you/,
    );
    expect(fs.readFileSync(path.join(stateDir, "stale-one.json"), "utf8")).toBe(
      before,
    );
  });

  it("a waiter started with no seen store wakes with a new event for a pause already waiting", async () => {
    put("a", "gated");
    const h = harness();
    await run(["--max-sec", "20", "--settle", "0"], h.deps);
    expect(result(h).outcome).toBe("wake");
    expect(result(h).events).toEqual([
      { kind: "new", slug: "a", repo: "flow", to: "gated" },
    ]);
  });

  it("notifies once for a new in-scope plan-pending-review and not for gated", async () => {
    put("a", "implementing");
    put("b", "implementing");
    const h = harness((n) => {
      if (n === 1) {
        put("a", "plan-pending-review", "/r/flow", T0 + 6000);
        put("b", "gated", "/r/flow", T0 + 6000);
      }
    });
    await run([], h.deps);
    const sends = h.notified.filter((a) => a.includes("--reason"));
    expect(sends).toHaveLength(1);
    expect(sends[0]).toContain("a");
  });

  it("--stop-when-idle with an empty scope never reports idle", async () => {
    scopeTo([]);
    put("a", "gated");
    const h = harness();
    await run(["--stop-when-idle", "--max-sec", "30"], h.deps);
    expect(result(h).outcome).toBe("timeout");
  });

  it("honours the manager record's stopWhenIdle without the flag", async () => {
    writeManagerRecord(
      liveRecord({ startedAt: new Date(T0).toISOString(), stopWhenIdle: true }),
      home,
    );
    put("a", "implementing");
    const h = harness((n) => {
      if (n === 1) put("a", "gated", "/r/flow", T0 + 6000);
    });
    await run(["--settle", "0"], h.deps);
    const kinds = result(h).events.map((e: { kind: string }) => e.kind);
    expect(kinds).toContain("idle");
  });

  it("a fresh stop-when-idle start wakes on the inherited pause alone; idle only after the ack", async () => {
    writeManagerRecord(
      liveRecord({ startedAt: new Date(T0).toISOString(), stopWhenIdle: true }),
      home,
    );
    put("a", "gated");
    const h = harness();
    await run(["--settle", "10"], h.deps);
    expect(result(h).events).toEqual([
      { kind: "new", slug: "a", repo: "flow", to: "gated" },
    ]);
    ackWake(home);
    const h2 = harness();
    await run(["--settle", "0"], h2.deps);
    expect(result(h2).events.map((e: { kind: string }) => e.kind)).toEqual([
      "idle",
    ]);
  });

  it("--stop-when-idle ignores another repo's busy pipelines, even when the scope names that repo", async () => {
    scopeTo(["repo:flow", "repo:other"]);
    writeManagerRecord(
      liveRecord({ startedAt: new Date(T0).toISOString(), stopWhenIdle: true }),
      home,
    );
    put("a", "implementing");
    put("busy-o", "implementing", "/r/other");
    const h = harness((n) => {
      if (n === 1) put("a", "gated", "/r/flow", T0 + 6000);
    });
    await run(["--settle", "0"], h.deps);
    const kinds = result(h).events.map((e: { kind: string }) => e.kind);
    expect(kinds).toContain("idle");
    expect(h.lines.join("")).not.toContain("busy-o");
  });
});

describe("flow-manager-wait decisions, replies and the queue pass", () => {
  it("two decisions finishing within the settle period exit once with two decision-ready events", async () => {
    put("a", "implementing");
    const h = harness((n) => {
      if (n === 1) finishDecision("d-1", "message.md");
      if (n === 2) finishDecision("d-2", "escalation.md");
    });
    await run([], h.deps);
    expect(h.lines).toHaveLength(1);
    expect(result(h).events).toEqual([
      {
        kind: "decision-ready",
        slug: "a",
        repo: "flow",
        decisionId: "d-1",
        outcome: "message",
      },
      {
        kind: "decision-ready",
        slug: "a",
        repo: "flow",
        decisionId: "d-2",
        outcome: "escalation",
      },
    ]);
  });

  it("a decision folder with only verdict.json wakes nothing", async () => {
    put("a", "implementing");
    const h = harness((n) => {
      if (n === 1) finishDecision("d-1", "verdict.json");
    });
    await run(["--max-sec", "30"], h.deps);
    expect(result(h).outcome).toBe("timeout");
    expect(fs.existsSync(path.join(home, "wake.json"))).toBe(false);
  });

  it("a decision that finished while no waiter ran wakes the next waiter, and an old one does not", async () => {
    put("a", "implementing");
    finishDecision("d-old", "message.md");
    await run(["--max-sec", "10"], harness().deps);
    finishDecision("d-new", "message.md");
    const h = harness();
    await run(["--settle", "0"], h.deps);
    expect(result(h).events).toMatchObject([{ decisionId: "d-new" }]);
  });

  it("a pipeline reply in a thread wakes with reply", async () => {
    put("a", "implementing");
    const h = harness((n) => {
      if (n === 1) {
        appendThread(home, "a", "plan-approval", {
          ts: new Date(T0).toISOString(),
          from: "manager",
          text: "go on",
        });
      }
      if (n === 2) {
        appendThread(home, "a", "plan-approval", {
          ts: new Date(T0).toISOString(),
          from: "pipeline",
          decisionId: "d-1",
          text: "done",
        });
      }
    });
    await run([], h.deps);
    expect(result(h).events).toEqual([
      {
        kind: "reply",
        slug: "a",
        repo: "flow",
        to: "plan-approval",
        decisionId: "d-1",
      },
    ]);
  });

  it("a mode change and a limit alert wake with their own kinds", async () => {
    put("a", "implementing");
    const h = harness((n) => {
      if (n === 1) {
        updateManagerRecord(home, (r) => ({ ...r, mode: "watch" }));
        appendManagerLog(
          {
            ts: new Date(T0).toISOString(),
            kind: "limit-alert",
            repo: "flow",
            key: "budget:2026-11-12",
          },
          { home },
        );
      }
    });
    await run([], h.deps);
    expect(result(h).events).toEqual([
      { kind: "limit-reached", repo: "flow", to: "budget:2026-11-12" },
      { kind: "mode-changed", repo: "flow", from: "drive", to: "watch" },
    ]);
  });

  it("a spent day notifies the repo's manager window once, with the per-repo summary", async () => {
    put("a", "implementing");
    appendManagerLog(
      {
        ts: new Date(T0).toISOString(),
        kind: "decision",
        repo: "flow",
        slug: "a",
        decision: { decisionId: "d-big", costUsd: 100000 } as never,
      },
      { home },
    );
    const h = harness();
    await run(["--max-sec", "30"], h.deps);
    const alerts = h.notified.filter((a) => a.includes("--slug"));
    expect(alerts).toHaveLength(1);
    expect(alerts[0][alerts[0].indexOf("--slug") + 1]).toBe("manager-flow");
  });

  it("an auto-merge logs one line and wakes nothing", async () => {
    put("a", "merging");
    const h = harness((n) => {
      if (n === 1) put("a", "merged", "/r/flow", T0 + 6000);
    });
    await run(["--max-sec", "30"], h.deps);
    expect(result(h).outcome).toBe("timeout");
    expect(fs.existsSync(path.join(home, "wake.json"))).toBe(false);
    const lines = readManagerLog({ slug: "a" }, home).filter(
      (e) => e.kind === "merged-observed",
    );
    expect(lines).toHaveLength(1);
  });

  it("runs the queue pass at 60 s of fake time and not before", async () => {
    put("a", "implementing");
    const early = harness();
    await run(["--max-sec", "55"], early.deps);
    expect(early.reaps).toEqual([]);
    const h = harness();
    await run(["--max-sec", "130"], h.deps);
    expect(h.reaps).toEqual([T0 + 60_000, T0 + 120_000]);
    expect(h.lines.map((l) => JSON.parse(l).outcome)).toEqual(["timeout"]);
  });

  it("a queue pass that throws does not end the waiter", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const h = harness();
      h.deps.reap = () => {
        throw new Error("lock busy");
      };
      await run(["--max-sec", "70"], h.deps);
      expect(result(h).outcome).toBe("timeout");
      expect(err).toHaveBeenCalledTimes(1);
    } finally {
      err.mockRestore();
    }
  });

  it("the queue pass clears a decision a crash left at landed, with no wake", async () => {
    const e = makeEnv();
    try {
      const shared = planWith(["src/shared.ts"]);
      e.addPipeline("feat", {}, shared);
      e.addPipeline("other", {}, shared);
      const a = prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
      e.alive.add(4242);
      const b = prepareDecision({ slug: "other", kind: "plan" }, e.deps());
      expect(b.state).toBe("queued");
      fs.writeFileSync(
        path.join(e.repoHome, "decisions", a.decisionId, "judge.json"),
        JSON.stringify({
          exitCode: 0,
          costUsd: 0.1,
          ms: 1,
          verdictReturned: false,
          timedOut: false,
        }),
      );
      updateDecisionMeta(e.repoHome, a.decisionId, { state: "landed" });
      writeManagerRecord(
        liveRecord({ repo: e.repoName, repoPath: e.root }),
        e.repoHome,
      );
      const h = harness();
      h.deps.home = e.repoHome;
      h.deps.stateDir = e.stateDir;
      h.deps.reap = (at) => void reapStale(at, e.deps());
      await run(["--max-sec", "70"], h.deps);
      expect(result(h).outcome).toBe("timeout");
      expect(readDecisionMeta(e.repoHome, a.decisionId)?.state).toBe(
        "finished",
      );
      expect(readDecisionMeta(e.repoHome, b.decisionId)?.state).toBe("running");
    } finally {
      e.cleanup();
    }
  });
});

describe("flow-manager-wait manager-gone", () => {
  const procs = (): import("./lib/worktree-orphans").OrphanProc[] => {
    const p = (pid: number, ppid: number, command: string) => ({
      pid,
      ppid,
      pgid: pid,
      uid: 1,
      tty: null,
      ageSec: 1,
      cpuSec: 0,
      command,
      cwd: null,
    });
    return [
      p(10, 1, "claude --x"),
      p(20, 10, "/bin/zsh -c eval"),
      p(4242, 20, "bun flow-manager-wait"),
    ];
  };

  it("exits manager-gone when the manager record is removed", async () => {
    const h = harness((n) => {
      if (n === 1) fs.rmSync(path.join(home, "manager.json"));
    });
    expect(await run([], h.deps)).toBe(0);
    expect(result(h).outcome).toBe("manager-gone");
  });

  it("exits manager-gone when the manager's tmux window is gone", async () => {
    let gone = false;
    const h = harness((n) => {
      if (n === 1) gone = true;
    });
    h.deps.windowGone = () => gone;
    await run([], h.deps);
    expect(result(h).outcome).toBe("manager-gone");
  });

  it("asks about the record's own window", async () => {
    const asked: string[] = [];
    const h = harness();
    h.deps.windowGone = (name) => (asked.push(name), false);
    await run(["--max-sec", "5"], h.deps);
    expect(new Set(asked)).toEqual(new Set(["manager-flow"]));
  });

  it("keeps waiting through a single failed tmux probe", async () => {
    let calls = 0;
    const h = harness();
    h.deps.windowGone = () => ++calls === 2;
    await run(["--max-sec", "20"], h.deps);
    expect(result(h).outcome).toBe("timeout");
  });

  it("keeps waiting when one ps start-time read fails", async () => {
    let calls = 0;
    const h = harness();
    h.deps.procs = procs;
    h.deps.alive = () => true;
    h.deps.startEpochOf = () => (++calls === 3 ? null : 500);
    await run(["--max-sec", "20"], h.deps);
    expect(result(h).outcome).toBe("timeout");
  });

  it("exits manager-gone when the owning claude dies while the pane survives", async () => {
    let claudeAlive = true;
    const h = harness((n) => {
      if (n === 1) claudeAlive = false;
    });
    h.deps.procs = procs;
    h.deps.startEpochOf = () => 500;
    h.deps.alive = () => claudeAlive;
    await run([], h.deps);
    expect(result(h).outcome).toBe("manager-gone");
  });

  it("exits manager-gone when the owning claude's pid was recycled", async () => {
    let epoch = 500;
    const h = harness((n) => {
      if (n === 1) epoch = 900;
    });
    h.deps.procs = procs;
    h.deps.startEpochOf = () => epoch;
    h.deps.alive = () => true;
    await run([], h.deps);
    expect(result(h).outcome).toBe("manager-gone");
  });

  it("with no claude ancestor, exits manager-gone once reparented to pid 1", async () => {
    const h = harness();
    h.deps.procs = () => [];
    h.deps.ppid = () => 1;
    await run([], h.deps);
    expect(result(h).outcome).toBe("manager-gone");
  });

  it("with no claude ancestor and a live parent, keeps waiting", async () => {
    const h = harness();
    h.deps.procs = () => [];
    h.deps.ppid = () => 777;
    await run(["--max-sec", "20"], h.deps);
    expect(result(h).outcome).toBe("timeout");
  });

  it("keeps waiting while the record, window and claude are all live", async () => {
    const h = harness();
    h.deps.procs = procs;
    h.deps.startEpochOf = () => 500;
    h.deps.alive = () => true;
    await run(["--max-sec", "20"], h.deps);
    expect(result(h).outcome).toBe("timeout");
  });
});
