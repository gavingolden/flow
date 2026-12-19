import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drivingLine } from "./manage-launch";
import {
  orchestratorWindowName,
  runManageCli,
  type ManageOptions,
} from "./manage";
import {
  readManagerRecord,
  writeManagerRecord,
  type ManagerRecord,
} from "./manager-record";
import { readScope, updateScope } from "./manager-scope";
import { writeState, type PipelineState } from "./state";
import { createWindowVerified } from "./tmux";
import { flowClaudeHome } from "./paths";

vi.mock("./tmux", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tmux")>()),
  createWindowVerified: vi.fn(),
}));

const TRUST_MENU = `Accessing workspace:

 /r/flow

 Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team).

 ❯ 1. Yes, I trust this folder
   2. No, exit

 Enter to confirm · Esc to cancel`;
const ADD_DIR_MENU = `╭──────────────────────────────╮
│ Adding a new directory:      │
│ ${flowClaudeHome()}
│ This session hasn't worked here before. Is this a directory you created or one you trust?
│ ❯ No, exit
│   Yes, add it
╰──────────────────────────────╯`;

const NOW = "2026-11-12T10:00:00.000Z";
let dir: string;
let root: string;
let home: string;
let stateDir: string;
let logs: string[];
let errs: string[];
const launches: Array<{ command: string[]; cwd: string }> = [];

const put = (slug: string, repo = "/r/flow", phase = "implementing") =>
  writeState({ slug, phase, repo, updatedAt: NOW } as PipelineState, stateDir);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "manage-"));
  root = path.join(dir, "manager");
  home = path.join(root, "flow");
  stateDir = path.join(dir, "state");
  logs = [];
  errs = [];
  launches.length = 0;
  vi.spyOn(console, "log").mockImplementation(
    (...a) => void logs.push(a.join(" ")),
  );
  vi.spyOn(console, "error").mockImplementation(
    (...a) => void errs.push(a.join(" ")),
  );
  put("alpha");
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const opts = (over: Partial<ManageOptions> = {}): ManageOptions => ({
  root,
  cwd: dir,
  stateDir,
  isTTY: true,
  env: { PATH: "/usr/bin" },
  now: () => new Date(NOW),
  tmuxOnPath: () => true,
  windowExists: () => false,
  killWindow: () => true,
  rearm: () => {},
  setPaneKind: () => {},
  retrySleepMs: 0,
  isAlive: () => true,
  readPane: () => "",
  sleep: () => {},
  checkInTimeoutMs: 3000,
  launch: (command, cwd) => {
    launches.push({ command, cwd });
    const rec = readManagerRecord(home);
    if (rec) {
      writeManagerRecord(
        { ...rec, lastSeenAt: "2026-11-12T10:00:05.000Z" },
        home,
      );
    }
    return { status: "started", stderr: "" };
  },
  ...over,
});

const REPO = ["--repo", "flow"];
const RUNNING: ManagerRecord = {
  version: 2 as const,
  repo: "flow",
  repoPath: "/r/flow",
  window: "manager-flow",
  mode: "drive" as const,
  startedAt: NOW,
  model: "opus" as const,
  effort: "high" as const,
  heartbeatSec: 900,
  stopWhenIdle: false,
  lastSeenAt: "2026-11-12T10:00:05.000Z",
};
const running = (over: Partial<ManagerRecord> = {}) =>
  writeManagerRecord({ ...RUNNING, ...over }, home);
const open = (over: Partial<ManageOptions> = {}) =>
  opts({ windowExists: (n) => n === "manager-flow", ...over });

describe("orchestratorWindowName", () => {
  it("is manager-<repo>, apart from the epic sequencer's manage-<epic>", () => {
    expect(orchestratorWindowName("flow")).toBe("manager-flow");
  });
});

describe("a first start", () => {
  it("writes a drive record under the per-repo home and launches in the repo's main checkout", () => {
    expect(runManageCli([...REPO, "watch the flow repo"], opts())).toBe(0);
    expect(readManagerRecord(home)).toMatchObject({
      version: 2,
      repo: "flow",
      repoPath: "/r/flow",
      window: "manager-flow",
      mode: "drive",
      words: "watch the flow repo",
      startedAt: NOW,
    });
    expect(readScope(home)?.scopes).toEqual(["repo:flow"]);
    const { command, cwd } = launches[0];
    expect(cwd).toBe("/r/flow");
    expect(command.slice(0, 7)).toEqual([
      "env",
      "-u",
      "FLOW_SLUG",
      "-u",
      "FLOW_PIPELINE",
      "FLOW_MANAGER=1",
      "FLOW_MANAGER_REPO=flow",
    ]);
    expect(command[command.indexOf("--name") + 1]).toBe("manager-flow");
    expect(command[command.indexOf("--settings") + 1]).toBe(
      path.join(home, "launch-settings.json"),
    );
    expect(logs.join("\n")).toContain("flow attach manager-flow");
    expect(logs.join("\n")).not.toContain("reminders");
  });

  it("prints the ceilings line before the window opens, naming --watch", () => {
    runManageCli(REPO, opts());
    const line = logs.find((l) => l.includes("Ceilings"));
    expect(line).toContain("covers 1 open pipeline.");
    expect(line).toContain("30 runs (about $1,392.60");
    expect(line).toContain("$46.42");
    expect(line).toContain("$300 of decision calls a day");
    expect(line).toContain("--watch");
    expect(logs.indexOf(line!)).toBeLessThan(
      logs.findIndex((l) => l.includes("started")),
    );
  });

  it("names whether the manager approves plans or only advises", () => {
    expect(drivingLine(1, () => undefined)).toContain(
      "Plans: the manager advises and you approve (manager.planApproval: advise).",
    );
    expect(
      drivingLine(1, () => ({ manager: { planApproval: "decide" } })),
    ).toContain(
      "Plans: the manager may approve (manager.planApproval: decide).",
    );
    runManageCli(REPO, opts());
    expect(logs.find((l) => l.includes("Ceilings"))).toContain("Plans:");
  });

  it("--watch starts in watch mode and prints no ceilings line", () => {
    expect(runManageCli([...REPO, "--watch"], opts())).toBe(0);
    expect(readManagerRecord(home)?.mode).toBe("watch");
    expect(logs.join("\n")).not.toContain("Ceilings");
  });

  it("resolves the repo from the current folder when no --repo is given", () => {
    expect(runManageCli([], opts({ cwd: "/r/flow/sub" }))).toBe(0);
    expect(readManagerRecord(home)?.repo).toBe("flow");
  });

  it("narrows the default scope with --scope and refuses another repo's", () => {
    expect(runManageCli([...REPO, "--scope", "pipeline:alpha"], opts())).toBe(
      0,
    );
    expect(readScope(home)?.scopes).toEqual(["pipeline:alpha"]);
    expect(runManageCli([...REPO, "--scope", "repo:other"], opts())).toBe(2);
    expect(errs.join("\n")).toContain("outside flow");
  });

  it("clears the last session's baseline and unacked wake", () => {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, "waiter-seen.json"), "{}");
    fs.writeFileSync(path.join(home, "wake.json"), "{}");
    fs.writeFileSync(path.join(home, "status-printed.json"), "{}");
    runManageCli(REPO, opts());
    expect(fs.existsSync(path.join(home, "waiter-seen.json"))).toBe(false);
    expect(fs.existsSync(path.join(home, "status-printed.json"))).toBe(false);
    expect(fs.existsSync(path.join(home, "wake.json"))).toBe(false);
  });

  it("passes --model and --effort, and records --stop-when-idle", () => {
    runManageCli(
      [...REPO, "--model", "sonnet", "--effort", "low", "--stop-when-idle"],
      opts(),
    );
    const { command } = launches[0];
    expect(command[command.indexOf("--model") + 1]).toBe("sonnet");
    expect(command[command.indexOf("--effort") + 1]).toBe("low");
    expect(readManagerRecord(home)?.stopWhenIdle).toBe(true);
  });

  it("with no repo resolved, prints the known repos and exits 2", () => {
    expect(runManageCli([], opts())).toBe(2);
    expect(errs.join("\n")).toContain("Known repos: flow");
    expect(runManageCli(["--repo", "nope"], opts())).toBe(2);
    expect(errs.join("\n")).toContain("no repo named 'nope'");
    expect(launches).toEqual([]);
  });

  it("refuses without tmux, and rejects --notices as an unknown flag", () => {
    expect(runManageCli(REPO, opts({ tmuxOnPath: () => false }))).toBe(2);
    expect(errs.join("\n")).toContain("tmux");
    expect(runManageCli([...REPO, "--notices"], opts())).toBe(2);
    expect(errs.join("\n")).toContain("unknown flag: --notices");
    expect(launches).toEqual([]);
  });

  it("names a leftover global window in a one-line notice", () => {
    runManageCli(REPO, opts({ windowExists: (n) => n === "manager" }));
    expect(logs.join("\n")).toContain("old global window 'manager'");
  });
});

describe("a re-run with the window open", () => {
  it("checks whether the window's waiter died, once per re-run, and not on a fresh launch", () => {
    const seen: string[] = [];
    const rearm = (h: string, r: ManagerRecord) =>
      void seen.push(`${path.basename(h)}:${r.window}`);
    runManageCli(REPO, opts({ rearm }));
    expect(seen).toEqual([]);
    running();
    runManageCli(REPO, open({ rearm }));
    expect(seen).toEqual(["flow:manager-flow"]);
  });

  it("launches no second window and updates the words", () => {
    running({ words: "old" });
    expect(runManageCli([...REPO, "new words"], open())).toBe(0);
    expect(launches).toEqual([]);
    expect(readManagerRecord(home)?.words).toBe("new words");
    expect(logs.join("\n")).toContain("manager updated: words");
  });

  it("--model on an open window says it was not applied, names both ways to switch, and changes nothing", () => {
    running({ model: "opus" });
    const before = fs.readFileSync(path.join(home, "manager.json"), "utf8");
    expect(runManageCli([...REPO, "--model", "sonnet"], open())).toBe(0);
    const err = errs.join("\n");
    expect(err).toContain("--model sonnet was not applied");
    expect(err).toContain("(opus)");
    expect(err).toContain("type /model sonnet in its window");
    expect(err).toContain(
      "flow manage --stop, then flow manage --model sonnet",
    );
    expect(launches).toEqual([]);
    expect(fs.readFileSync(path.join(home, "manager.json"), "utf8")).toBe(
      before,
    );
  });

  it("--effort on an open window names only the restart route", () => {
    running({ effort: "high" });
    expect(runManageCli([...REPO, "--effort", "low"], open())).toBe(0);
    const err = errs.join("\n");
    expect(err).toContain("--effort low was not applied");
    expect(err).toContain("flow manage --stop, then flow manage --effort low");
    expect(err).not.toContain("/model");
    expect(launches).toEqual([]);
  });

  it("--watch switches a drive window to watch", () => {
    running();
    expect(runManageCli([...REPO, "--watch"], open())).toBe(0);
    expect(readManagerRecord(home)?.mode).toBe("watch");
  });

  it("a person's plain re-run switches watch to drive and prints the ceilings", () => {
    running({ mode: "watch" });
    expect(runManageCli(REPO, open())).toBe(0);
    expect(readManagerRecord(home)?.mode).toBe("drive");
    expect(logs.join("\n")).toContain("Ceilings");
  });

  it("an agent caller cannot switch watch to drive; the record is unchanged", () => {
    running({ mode: "watch" });
    const before = fs.readFileSync(path.join(home, "manager.json"), "utf8");
    expect(runManageCli(REPO, open({ isTTY: false }))).toBe(2);
    expect(
      runManageCli(REPO, open({ env: { PATH: "/usr/bin", CLAUDECODE: "1" } })),
    ).toBe(2);
    expect(fs.readFileSync(path.join(home, "manager.json"), "utf8")).toBe(
      before,
    );
  });

  it("an agent caller may switch to watch, but cannot widen the scope", () => {
    put("beta");
    running();
    updateScope(
      () => ({
        version: 1,
        scopes: ["pipeline:alpha"],
        updatedAt: NOW,
        source: "cli",
      }),
      home,
    );
    const agent = open({ isTTY: false });
    expect(runManageCli([...REPO, "--scope", "repo:flow"], agent)).toBe(2);
    expect(readScope(home)?.scopes).toEqual(["pipeline:alpha"]);
    expect(runManageCli([...REPO, "--watch"], agent)).toBe(0);
    expect(readManagerRecord(home)?.mode).toBe("watch");
  });

  it("a person may widen or narrow the scope", () => {
    running();
    expect(runManageCli([...REPO, "--scope", "pipeline:alpha"], open())).toBe(
      0,
    );
    expect(readScope(home)?.scopes).toEqual(["pipeline:alpha"]);
  });

  it("refuses a record whose repo path differs, naming both paths", () => {
    running({ repoPath: "/old/flow" });
    expect(runManageCli(REPO, open())).toBe(2);
    const err = errs.join("\n");
    expect(err).toContain("/old/flow");
    expect(err).toContain("/r/flow");
  });

  it("with a never-started window open, any re-run says it has not started yet", () => {
    running({ lastSeenAt: undefined });
    expect(runManageCli([...REPO, "words"], open())).toBe(2);
    expect(errs.join("\n")).toContain("has not started yet");
    expect(readManagerRecord(home)?.words).toBeUndefined();
  });

  it("re-run while the add-directory question blocks it: prints the same steps", () => {
    running({ lastSeenAt: undefined });
    expect(runManageCli(REPO, open({ readPane: () => ADD_DIR_MENU }))).toBe(2);
    expect(errs.join("\n")).toContain("Yes, add it");
    expect(errs.join("\n")).not.toContain("has not started yet");
  });
});

describe("--stop", () => {
  it("removes the record and closes the window", () => {
    running();
    const kill = vi.fn(() => true);
    expect(runManageCli([...REPO, "--stop"], opts({ killWindow: kill }))).toBe(
      0,
    );
    expect(kill).toHaveBeenCalledWith("manager-flow");
    expect(readManagerRecord(home)).toBeNull();
  });

  it("also closes a leftover global window, naming it first", () => {
    running();
    const kill = vi.fn(() => true);
    runManageCli(
      [...REPO, "--stop"],
      opts({ killWindow: kill, windowExists: (n) => n === "manager" }),
    );
    expect(kill).toHaveBeenCalledWith("manager");
    expect(logs[0]).toContain("old global window 'manager'");
  });
});

describe("the launch outcome", () => {
  const unconfirmed = () => ({
    status: "launched-not-confirmed" as const,
    stderr: "",
  });

  it("removes the record when every launch attempt fails", () => {
    const launch = vi.fn(() => ({ status: "failed" as const, stderr: "boom" }));
    expect(runManageCli(REPO, opts({ launch }))).toBe(2);
    expect(launch).toHaveBeenCalledTimes(3);
    expect(readManagerRecord(home)).toBeNull();
  });

  it("trust question: exits 2 naming the question, keeps the window and record", () => {
    const code = runManageCli(
      REPO,
      opts({ launch: unconfirmed, readPane: () => TRUST_MENU }),
    );
    expect(code).toBe(2);
    expect(logs.join("\n")).not.toContain("started");
    expect(errs.join("\n")).toContain("Yes, I trust this folder");
    expect(errs.join("\n")).toContain("flow attach manager-flow");
    expect(readManagerRecord(home)).not.toBeNull();
  });

  it("never checks in: exits 2 after the timeout, keeps the window and record", () => {
    const kill = vi.fn(() => true);
    expect(
      runManageCli(REPO, opts({ launch: unconfirmed, killWindow: kill })),
    ).toBe(2);
    expect(errs.join("\n")).toContain("may still be starting");
    expect(kill).not.toHaveBeenCalled();
    expect(readManagerRecord(home)).not.toBeNull();
  });

  it("dies: exits 2, deletes the record and kills the dead window", () => {
    const kill = vi.fn(() => true);
    expect(
      runManageCli(
        REPO,
        opts({ launch: unconfirmed, isAlive: () => false, killWindow: kill }),
      ),
    ).toBe(2);
    expect(errs.join("\n")).toContain(
      "claude exited before the manager checked in",
    );
    expect(readManagerRecord(home)).toBeNull();
    expect(kill).toHaveBeenCalledWith("manager-flow");
  });

  it("the default launch hands /flow-manage to the shared launcher as the seed and waits once", () => {
    const create = vi.mocked(createWindowVerified);
    create.mockReturnValue({ status: "launched-not-confirmed", stderr: "" });
    const o = opts();
    delete o.launch;
    expect(runManageCli(REPO, o)).toBe(2);
    const [slug, cwd, command, seed, deps] = create.mock.calls[0];
    expect(slug).toBe("manager-flow");
    expect(cwd).toBe("/r/flow");
    expect(command[command.indexOf("--settings") + 1]).toBe(
      path.join(home, "launch-settings.json"),
    );
    expect(seed).toBe("/flow-manage");
    expect(deps?.consumeAttempts).toBe(1);
  });
});
