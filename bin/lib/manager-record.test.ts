import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  managerRecordPath,
  readManagerRecord,
  updateManagerRecord,
  writeManagerRecord,
  type ManagerRecord,
} from "./manager-record";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrec-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const record: ManagerRecord = {
  version: 2,
  repo: "flow",
  repoPath: "/r/flow",
  window: "manager",
  mode: "drive",
  startedAt: "2026-11-12T00:00:00.000Z",
  model: "opus",
  effort: "medium",
  heartbeatSec: 900,
  stopWhenIdle: false,
};

describe("manager record", () => {
  it("should round-trip a written record", () => {
    writeManagerRecord(record, dir);
    expect(readManagerRecord(dir)).toEqual(record);
  });

  it("should keep the optional words, lastSeenAt and lastAckAt", () => {
    const full: ManagerRecord = {
      ...record,
      mode: "watch",
      words: "watch the flow repo",
      lastSeenAt: "2026-11-12T01:00:00.000Z",
      lastAckAt: "2026-11-12T01:05:00.000Z",
    };
    writeManagerRecord(full, dir);
    expect(readManagerRecord(dir)).toEqual(full);
  });

  it("should read a missing file as null", () => {
    expect(readManagerRecord(dir)).toBeNull();
  });

  it("should read a version-1 record as null", () => {
    fs.writeFileSync(
      managerRecordPath(dir),
      JSON.stringify({
        version: 1,
        window: "manager",
        startedAt: record.startedAt,
        model: "opus",
        effort: "medium",
        heartbeatSec: 900,
        stopWhenIdle: false,
        notices: false,
      }),
    );
    expect(readManagerRecord(dir)).toBeNull();
  });

  it("should read malformed JSON and an invalid shape as null", () => {
    fs.writeFileSync(managerRecordPath(dir), "{not json");
    expect(readManagerRecord(dir)).toBeNull();
    for (const bad of [
      { model: "gpt" },
      { heartbeatSec: "900" },
      { mode: "sleep" },
      { repo: 3 },
    ]) {
      fs.writeFileSync(
        managerRecordPath(dir),
        JSON.stringify({ ...record, ...bad }),
      );
      expect(readManagerRecord(dir), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("updateManagerRecord", () => {
  it("should apply fn, persist it and return the new record", () => {
    writeManagerRecord(record, dir);
    const next = updateManagerRecord(dir, (r) => ({ ...r, mode: "watch" }));
    expect(next?.mode).toBe("watch");
    expect(readManagerRecord(dir)?.mode).toBe("watch");
  });

  it("should return null and write nothing when there is no record", () => {
    expect(updateManagerRecord(dir, (r) => r)).toBeNull();
    expect(fs.existsSync(managerRecordPath(dir))).toBe(false);
  });

  it("should keep both of two interleaved updates of different fields", () => {
    writeManagerRecord(record, dir);
    updateManagerRecord(dir, (r) => ({ ...r, mode: "watch" }));
    updateManagerRecord(dir, (r) => ({
      ...r,
      lastAckAt: "2026-11-12T02:00:00.000Z",
    }));
    expect(readManagerRecord(dir)).toMatchObject({
      mode: "watch",
      lastAckAt: "2026-11-12T02:00:00.000Z",
    });
  });
});
