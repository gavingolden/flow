import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ownerTypedSinceWake } from "./manager-owner-gate";
import { writeManagerRecord } from "./manager-record";
import { writeWake } from "./manager-waiter";

let home: string;
const STARTED = "2026-11-12T10:00:00.000Z";
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "ogate-"));
  writeManagerRecord(
    {
      version: 2,
      repo: "flow",
      repoPath: "/r/flow",
      window: "manager-flow",
      mode: "watch",
      startedAt: STARTED,
      model: "opus",
      effort: "high",
      heartbeatSec: 900,
    },
    home,
  );
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const typed = (ts: string) =>
  fs.appendFileSync(
    path.join(home, "owner-words.jsonl"),
    `${JSON.stringify({ id: `w-${ts}`, ts, text: "go" })}\n`,
  );
const acked = (lastAckAt: string) =>
  writeManagerRecord(
    {
      version: 2,
      repo: "flow",
      repoPath: "/r/flow",
      window: "manager-flow",
      mode: "watch",
      startedAt: STARTED,
      model: "opus",
      effort: "high",
      heartbeatSec: 900,
      lastAckAt,
    },
    home,
  );

describe("ownerTypedSinceWake", () => {
  it("is false with no owner prompt, and with no record", () => {
    expect(ownerTypedSinceWake(home)).toBe(false);
    fs.rmSync(path.join(home, "manager.json"));
    typed("2026-11-12T11:00:00.000Z");
    expect(ownerTypedSinceWake(home)).toBe(false);
  });

  it("is false for a prompt older than the launch", () => {
    typed("2026-11-12T09:59:00.000Z");
    expect(ownerTypedSinceWake(home)).toBe(false);
  });

  it("is true for a prompt newer than the last acknowledgement", () => {
    acked("2026-11-12T10:30:00.000Z");
    typed("2026-11-12T10:20:00.000Z");
    expect(ownerTypedSinceWake(home)).toBe(false);
    typed("2026-11-12T10:40:00.000Z");
    expect(ownerTypedSinceWake(home)).toBe(true);
  });

  it("counts only a prompt newer than an unacknowledged wake", () => {
    typed("2026-11-12T10:10:00.000Z");
    writeWake([], new Date("2026-11-12T10:20:00.000Z"), home);
    expect(ownerTypedSinceWake(home)).toBe(false);
    typed("2026-11-12T10:25:00.000Z");
    expect(ownerTypedSinceWake(home)).toBe(true);
  });
});
