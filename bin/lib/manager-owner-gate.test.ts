import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ownerSaidSoSinceWake } from "./manager-owner-gate";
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

const typed = (ts: string, text = "go") =>
  fs.appendFileSync(
    path.join(home, "owner-words.jsonl"),
    `${JSON.stringify({ id: `w-${ts}`, ts, text })}\n`,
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

describe("ownerSaidSoSinceWake", () => {
  it("is false with no owner prompt, and with no record", () => {
    expect(ownerSaidSoSinceWake(home)).toBe(false);
    fs.rmSync(path.join(home, "manager.json"));
    typed("2026-11-12T11:00:00.000Z");
    expect(ownerSaidSoSinceWake(home)).toBe(false);
  });

  it("is false for a prompt older than the launch", () => {
    typed("2026-11-12T09:59:00.000Z");
    expect(ownerSaidSoSinceWake(home)).toBe(false);
  });

  it("is true for a prompt newer than the last acknowledgement", () => {
    acked("2026-11-12T10:30:00.000Z");
    typed("2026-11-12T10:20:00.000Z");
    expect(ownerSaidSoSinceWake(home)).toBe(false);
    typed("2026-11-12T10:40:00.000Z");
    expect(ownerSaidSoSinceWake(home)).toBe(true);
  });

  it("counts only a prompt newer than an unacknowledged wake", () => {
    typed("2026-11-12T10:10:00.000Z");
    writeWake([], new Date("2026-11-12T10:20:00.000Z"), home);
    expect(ownerSaidSoSinceWake(home)).toBe(false);
    typed("2026-11-12T10:25:00.000Z");
    expect(ownerSaidSoSinceWake(home)).toBe(true);
  });

  it("does not count a question", () => {
    typed("2026-11-12T10:10:00.000Z", "what's waiting?");
    typed("2026-11-12T10:11:00.000Z", "show me the queue");
    expect(ownerSaidSoSinceWake(home)).toBe(false);
  });

  it("counts a non-question, and a later question does not undo it", () => {
    typed("2026-11-12T10:10:00.000Z", "go ahead and drive");
    typed("2026-11-12T10:11:00.000Z", "is it running?");
    expect(ownerSaidSoSinceWake(home)).toBe(true);
  });
});
