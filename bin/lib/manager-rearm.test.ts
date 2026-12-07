import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  REARM_DEAD_MS,
  REARM_DEBOUNCE_MS,
  REARM_OWNER_QUIET_MS,
  rearmIfDead,
  type RearmDeps,
} from "./manager-rearm";
import {
  readManagerRecord,
  writeManagerRecord,
  type ManagerRecord,
} from "./manager-record";
import { writeWaiter } from "./manager-waiter";

const T0 = Date.parse("2026-12-01T12:00:00.000Z");
const iso = (ms: number): string => new Date(ms).toISOString();

let home: string;
let now: number;
let windowOpen: boolean;
let delivered: string[];

const deps = (): RearmDeps => ({
  now: () => now,
  windowExists: () => windowOpen,
  deliver: (w) => void delivered.push(w),
});

const record = (): ManagerRecord => ({
  version: 2,
  repo: "flow",
  repoPath: "/r/flow",
  window: "manager-flow",
  mode: "drive",
  startedAt: iso(T0 - 3_600_000),
  model: "opus",
  effort: "high",
  heartbeatSec: 900,
});

const waiterAlive = (msAgo: number, pid = process.pid) =>
  writeWaiter(
    {
      version: 1,
      pid,
      startedAt: iso(T0 - 3_000_000),
      aliveAt: iso(now - msAgo),
    },
    home,
  );

const ownerTyped = (msAgo: number) =>
  fs.writeFileSync(
    path.join(home, "owner-words.jsonl"),
    `${JSON.stringify({ id: "w1", ts: iso(now - msAgo), text: "hello" })}\n`,
  );

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "mrearm-"));
  now = T0;
  windowOpen = true;
  delivered = [];
  writeManagerRecord(record(), home);
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("rearmIfDead", () => {
  it("leaves a live waiter alone", () => {
    waiterAlive(5_000);
    expect(rearmIfDead(home, record(), deps())).toBe("live");
    expect(delivered).toEqual([]);
  });

  it("types the resume line once into the window when the waiter has been dead 2 minutes", () => {
    waiterAlive(REARM_DEAD_MS + 1000);
    expect(rearmIfDead(home, record(), deps())).toBe("rearmed");
    expect(delivered).toEqual(["manager-flow"]);
    expect(readManagerRecord(home)?.lastRearmAt).toBe(iso(now));
  });

  it("does nothing for a waiter dead only 1 minute", () => {
    waiterAlive(60_000, 999_999_999);
    expect(rearmIfDead(home, record(), deps())).toBe("live");
    expect(delivered).toEqual([]);
  });

  it("types one line for two calls a minute apart", () => {
    waiterAlive(REARM_DEAD_MS + 1000);
    expect(rearmIfDead(home, record(), deps())).toBe("rearmed");
    now += 60_000;
    expect(rearmIfDead(home, record(), deps())).toBe("debounced");
    expect(delivered).toHaveLength(1);
  });

  it("types again once the debounce has passed", () => {
    waiterAlive(REARM_DEAD_MS + 1000);
    rearmIfDead(home, record(), deps());
    now += REARM_DEBOUNCE_MS;
    expect(rearmIfDead(home, record(), deps())).toBe("rearmed");
    expect(delivered).toHaveLength(2);
  });

  it("stays out of the way while the owner is typing in that window", () => {
    waiterAlive(REARM_DEAD_MS + 1000);
    ownerTyped(60_000);
    expect(rearmIfDead(home, record(), deps())).toBe("owner-active");
    expect(delivered).toEqual([]);
    expect(readManagerRecord(home)?.lastRearmAt).toBeUndefined();
    now += REARM_OWNER_QUIET_MS;
    expect(rearmIfDead(home, record(), deps())).toBe("rearmed");
  });

  it("does nothing when the window is gone", () => {
    waiterAlive(REARM_DEAD_MS + 1000);
    windowOpen = false;
    expect(rearmIfDead(home, record(), deps())).toBe("no-window");
    expect(delivered).toEqual([]);
  });

  it("re-arms a window that never started a waiter once it is past the dead time", () => {
    expect(rearmIfDead(home, record(), deps())).toBe("rearmed");
    expect(delivered).toEqual(["manager-flow"]);
  });

  it("starts no waiter process: the only side effects are the record stamp and the typed line", () => {
    waiterAlive(REARM_DEAD_MS + 1000);
    rearmIfDead(home, record(), deps());
    expect(fs.readdirSync(home).sort()).toEqual([
      "manager.json",
      "waiter.json",
    ]);
  });
});
