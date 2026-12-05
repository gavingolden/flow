import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emit, type EventCtx, type EventDeps } from "./epic-manage-events";
import { appendManagerLog, readManagerLog } from "./manager-log";

let home: string;
let sent: string[][];
let deps: EventDeps;
const NOW = Date.parse("2026-11-12T01:00:00.000Z");

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "emit-"));
  sent = [];
  deps = { now: () => NOW, notify: (a) => sent.push(a), managerHome: home };
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const ctx = (epic = "e1"): EventCtx => ({
  epic,
  repo: "flow",
  runId: "run-1",
  notified: new Set(),
  activeHolds: new Set(),
});

const pause = {
  kind: "owner-needed" as const,
  key: "a:plan-pending-review:3",
  window: "a",
  reason: "plan is waiting for your approval (plan-pending-review)",
  notify: true,
  featureId: "f1",
  slug: "a",
  phase: "plan-pending-review",
};

describe("emit owner-needed", () => {
  it("stays silent when the pipeline's own phase write already logged the key", () => {
    // Arrange
    appendManagerLog(
      {
        ts: "2026-11-12T00:59:00.000Z",
        kind: "owner-needed",
        repo: "flow",
        slug: "a",
        key: pause.key,
      },
      { home },
    );
    // Act
    emit(ctx(), deps, pause);
    // Assert
    expect(sent).toEqual([]);
    expect(readManagerLog({ slug: "a" }, home)).toHaveLength(1);
  });

  it("still notifies when the claim cannot take the log lock", () => {
    fs.writeFileSync(path.join(home, "log.lock"), "1");
    emit(ctx(), deps, pause);
    expect(sent).toHaveLength(1);
  });

  it("notifies and logs once when nothing has claimed the key", () => {
    const c = ctx();
    emit(c, deps, pause);
    emit(c, deps, pause);
    expect(sent).toEqual([
      ["--status", "waiting", "--slug", "a", "--reason", pause.reason],
    ]);
    expect(readManagerLog({ slug: "a" }, home)).toMatchObject([
      { kind: "owner-needed", key: pause.key, epic: "e1", featureId: "f1" },
    ]);
  });

  it("logs a pause the pipeline announces itself without notifying", () => {
    emit(ctx(), deps, { ...pause, notify: false });
    expect(sent).toEqual([]);
    expect(readManagerLog({ slug: "a" }, home)).toHaveLength(1);
  });

  it("does not claim the slug-less done key, so each epic's done notice is sent", () => {
    const done = {
      kind: "owner-needed" as const,
      key: "done",
      window: "manage-e1",
      phase: "done",
      reason: "epic e1 is done — all 2 features merged",
      notify: true,
    };
    emit(ctx("e1"), deps, done);
    emit(ctx("e2"), deps, { ...done, window: "manage-e2" });
    expect(sent).toHaveLength(2);
    expect(
      readManagerLog({}, home).filter((x) => x.key === "done"),
    ).toHaveLength(2);
  });
});
