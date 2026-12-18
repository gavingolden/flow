import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  main,
  REARM_MESSAGE,
  REPRINT_MESSAGE,
  shouldBlock,
} from "./flow-manager-stop-guard";
import { writeManagerRecord } from "./lib/manager-record";
import {
  printedPath,
  readPrinted,
  writePrinted,
} from "./lib/manager-status-departures";
import { writeWaiter } from "./lib/manager-waiter";

let root: string;
let home: string;
const MGR = "2026-11-12T10:00:00.000Z";
const NOW = Date.parse("2026-11-12T10:05:00.000Z");
const env = { FLOW_MANAGER: "1", FLOW_MANAGER_REPO: "flow" };
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mstop-"));
  home = path.join(root, "flow");
  writeManagerRecord(
    {
      version: 2,
      repo: "flow",
      repoPath: "/r/flow",
      window: "manager-flow",
      mode: "drive",
      startedAt: MGR,
      model: "opus",
      effort: "high",
      heartbeatSec: 900,
      stopWhenIdle: false,
    },
    home,
  );
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const deps = (kill: (pid: number, s: 0) => void = () => {}) => ({
  root,
  now: () => NOW,
  kill,
});
const waiter = (
  startedAt: string,
  aliveAt = new Date(NOW - 5000).toISOString(),
) => writeWaiter({ version: 1, pid: 77, startedAt, aliveAt }, home);

describe("shouldBlock", () => {
  it("blocks when no waiter is recorded", () => {
    expect(shouldBlock({}, env, deps())).toBe(REARM_MESSAGE);
  });

  it("allows a live waiter that started after the manager launched", () => {
    waiter("2026-11-12T10:01:00.000Z");
    expect(shouldBlock({}, env, deps())).toBeNull();
  });

  it("blocks a live waiter left over from before this manager launched", () => {
    waiter("2026-11-12T09:00:00.000Z");
    expect(shouldBlock({}, env, deps())).toBe(REARM_MESSAGE);
  });

  it("blocks when the waiter pid is gone or its last pass is old", () => {
    waiter("2026-11-12T10:01:00.000Z");
    const gone = () => {
      throw Object.assign(new Error("x"), { code: "ESRCH" });
    };
    expect(shouldBlock({}, env, deps(gone))).toBe(REARM_MESSAGE);
    waiter("2026-11-12T10:01:00.000Z", new Date(NOW - 600_000).toISOString());
    expect(shouldBlock({}, env, deps())).toBe(REARM_MESSAGE);
  });

  it("does nothing outside the manager, without a record, or on the second stop of a turn", () => {
    expect(shouldBlock({}, {}, deps())).toBeNull();
    expect(shouldBlock({}, { FLOW_MANAGER: "1" }, deps())).toBeNull();
    expect(shouldBlock({ stop_hook_active: true }, env, deps())).toBeNull();
    fs.rmSync(path.join(home, "manager.json"));
    expect(shouldBlock({}, env, deps())).toBeNull();
  });
});

const MODE = "Mode: drive — prepared messages are sent to pipelines";
const LIVE =
  "Live pipelines: 2 · 1 need you · 1 awaiting the manager's decision · 0 with the pipeline (answer sent)";
const printed = (verified = false) =>
  writePrinted(
    {
      version: 1,
      printedAt: MGR,
      mode: "drive",
      rows: {},
      mustShow: [MODE, LIVE],
      verified,
      since: { at: MGR, rows: {} },
    },
    home,
  );
const full = `${MODE}\n${LIVE}`;

describe("shouldBlock on the printed status", () => {
  beforeEach(() => waiter("2026-11-12T10:01:00.000Z"));

  it("never blocks on reprint grounds when the snapshot is missing or malformed", () => {
    expect(
      shouldBlock({ last_assistant_message: "hi" }, env, deps()),
    ).toBeNull();
    fs.writeFileSync(printedPath(home), "{broken");
    expect(
      shouldBlock({ last_assistant_message: "hi" }, env, deps()),
    ).toBeNull();
  });

  it("lets a complete final message through and marks the print verified", () => {
    printed();
    expect(
      shouldBlock({ last_assistant_message: `report\n${full}` }, env, deps()),
    ).toBeNull();
    expect(readPrinted(home)?.verified).toBe(true);
  });

  it("blocks a final message missing the mode line, naming it", () => {
    printed();
    const reason = shouldBlock({ last_assistant_message: LIVE }, env, deps());
    expect(reason).toBe(`${REPRINT_MESSAGE}${MODE}`);
    expect(readPrinted(home)?.verified).toBe(false);
  });

  it("does not ask again for a print that was already verified", () => {
    printed(true);
    expect(shouldBlock({ last_assistant_message: "" }, env, deps())).toBeNull();
  });

  it("returns one message carrying both reasons when the waiter is also down", () => {
    fs.rmSync(path.join(home, "waiter.json"), { force: true });
    printed();
    const reason = shouldBlock(
      { last_assistant_message: "no table" },
      env,
      deps(),
    );
    expect(reason).toContain(REARM_MESSAGE);
    expect(reason).toContain(`${REPRINT_MESSAGE}${MODE}`);
  });

  it("never blocks on the second stop of a turn, but still marks a complete print verified", () => {
    printed();
    expect(
      shouldBlock(
        { stop_hook_active: true, last_assistant_message: "x" },
        env,
        deps(),
      ),
    ).toBeNull();
    expect(readPrinted(home)?.verified).toBe(false);
    expect(
      shouldBlock(
        { stop_hook_active: true, last_assistant_message: full },
        env,
        deps(),
      ),
    ).toBeNull();
    expect(readPrinted(home)?.verified).toBe(true);
  });
});

describe("main", () => {
  it("exits 2 with the re-arm reminder", async () => {
    const errs: string[] = [];
    const code = await main(
      async () => "{}",
      env,
      deps(),
      (s) => errs.push(s),
    );
    expect(code).toBe(2);
    expect(errs.join("")).toContain(REARM_MESSAGE);
  });

  it("exits 0 for a manager with a live waiter", async () => {
    waiter("2026-11-12T10:01:00.000Z");
    expect(await main(async () => "{}", env, deps())).toBe(0);
  });
});
