import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readManagerLog } from "./manager-log";
import { announceOwnerNeededEntry } from "./owner-needed-announce";
import type { PipelineState } from "./state";

const NOW = new Date("2026-11-12T01:00:00.000Z");
let home: string;
let calls: string[][];

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "announce-"));
  calls = [];
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const st = (phase: string, log: string[] = [phase]): PipelineState => ({
  slug: "a",
  phase,
  repo: "/r/flow-does-not-exist",
  updatedAt: NOW.toISOString(),
  phaseLog: log.map((p) => ({ phase: p, at: NOW.toISOString() })),
});

const run = (
  prev: PipelineState,
  next: PipelineState,
  env: Record<string, string | undefined> = { FLOW_NOTIFY: "1" },
) =>
  announceOwnerNeededEntry(prev, next, {
    env,
    notify: (a) => calls.push(a),
    now: NOW,
    managerHome: home,
  });

describe("announceOwnerNeededEntry", () => {
  it("notifies and logs once on entering a notify phase", () => {
    // Arrange
    const prev = st("planning");
    const next = st("plan-pending-review", ["planning", "plan-pending-review"]);
    // Act
    const sent = run(prev, next);
    // Assert
    expect(sent).toBe(true);
    expect(calls).toEqual([
      [
        "--status",
        "waiting",
        "--slug",
        "a",
        "--reason",
        "plan is waiting for your approval (plan-pending-review)",
      ],
    ]);
    expect(readManagerLog({ slug: "a" }, home)).toMatchObject([
      {
        kind: "owner-needed",
        repo: "flow-does-not-exist",
        phase: "plan-pending-review",
        key: "a:plan-pending-review:2",
        window: "a",
      },
    ]);
  });

  it("stays quiet for a repeat write of the same phase", () => {
    const prev = st("planning");
    const next = st("plan-pending-review", ["planning", "plan-pending-review"]);
    expect(run(prev, next)).toBe(true);
    expect(run(next, next)).toBe(false);
    expect(run(prev, next)).toBe(false);
    expect(calls).toHaveLength(1);
    expect(readManagerLog({ slug: "a" }, home)).toHaveLength(1);
  });

  it("sends and logs nothing when FLOW_NOTIFY is not 1", () => {
    const next = st("plan-pending-review");
    expect(run(st("planning"), next, {})).toBe(false);
    expect(run(st("planning"), next, { FLOW_NOTIFY: "0" })).toBe(false);
    expect(calls).toEqual([]);
    expect(readManagerLog({}, home)).toEqual([]);
  });

  it("ignores phases the pipeline announces itself or that need no owner", () => {
    for (const phase of ["gated", "needs-human", "implementing"]) {
      expect(run(st("planning"), st(phase))).toBe(false);
    }
    expect(calls).toEqual([]);
    expect(readManagerLog({}, home)).toEqual([]);
  });

  it("still notifies when the claim cannot take the log lock", () => {
    fs.writeFileSync(path.join(home, "log.lock"), "1");
    expect(run(st("planning"), st("plan-pending-review"))).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("defers to a key another writer already logged", () => {
    const next = st("plan-pending-review");
    expect(run(st("planning"), next)).toBe(true);
    calls.length = 0;
    expect(run(st("triage"), next)).toBe(false);
    expect(calls).toEqual([]);
  });
});
