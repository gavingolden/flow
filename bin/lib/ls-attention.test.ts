import { describe, expect, it } from "vitest";
import type { ManagerHealth, ManagerState } from "./epic-manage-state";
import {
  renderAttention,
  waitingLines,
  watcherLines,
  type WaitingLine,
} from "./ls-attention";
import type { ManagerRecord } from "./manager-record";
import type { WaiterRecord } from "./manager-waiter";
import type { PipelineState } from "./state";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const MIN = 60_000;

const st = (
  slug: string,
  phase: string,
  enteredMsAgo: number,
): PipelineState => ({
  slug,
  phase,
  repo: "/r/flow",
  updatedAt: ago(enteredMsAgo),
  phaseLog: [{ phase, at: ago(enteredMsAgo) }],
});

const record = { version: 2, window: "manager-flow" } as ManagerRecord;
const waiter = (aliveMsAgo: number): WaiterRecord => ({
  version: 1,
  pid: 123,
  startedAt: ago(9 * MIN),
  aliveAt: ago(aliveMsAgo),
});
const sequencer = (epic: string, hbMsAgo: number, status = "running") =>
  ({
    epicSlug: epic,
    heartbeatAt: ago(hbMsAgo),
    status,
  }) as ManagerState;

describe("waitingLines", () => {
  it("should list waiting pipelines longest first with their reason and age", () => {
    // Arrange
    const states = [
      st("short", "plan-pending-review", 2 * MIN),
      st("long", "gated", 90 * MIN),
      st("mid", "triage-pending-interview", 10 * MIN),
      st("busy", "implementing", 50 * MIN),
    ];
    // Act
    const lines = waitingLines(states, NOW, () => false);
    // Assert
    expect(lines.map((l) => l.slug)).toEqual(["long", "mid", "short"]);
    expect(lines[0]).toMatchObject({
      phase: "gated",
      waitedMs: 90 * MIN,
      reason: "PR is gated — validate its open Test Steps, then merge",
    });
  });

  it("should leave out a pipeline whose session needs a resume", () => {
    const states = [
      st("alive", "plan-pending-review", MIN),
      st("dead", "plan-pending-review", MIN),
    ];
    const lines = waitingLines(states, NOW, (slug) => slug === "dead");
    expect(lines.map((l) => l.slug)).toEqual(["alive"]);
  });
});

describe("watcherLines", () => {
  it("should report a gone waiter as stopped with its last pass age", () => {
    const lines = watcherLines(
      {
        orchestrators: [{ record, waiter: waiter(5 * MIN) }],
        sequencers: [],
      },
      NOW,
      { waiterLive: () => false },
    );
    expect(lines).toEqual([
      {
        name: "manager-flow waiter",
        kind: "manager-waiter",
        state: "stopped",
        heartbeatAgeMs: 5 * MIN,
      },
    ]);
  });

  it("should list one waiter line per orchestrator, each with its own state", () => {
    const other = { version: 2, window: "manager-site" } as ManagerRecord;
    const lines = watcherLines(
      {
        orchestrators: [
          { record, waiter: waiter(MIN) },
          { record: other, waiter: null },
        ],
        sequencers: [],
      },
      NOW,
      { waiterLive: (w) => w !== null },
    );
    expect(lines.map((l) => [l.name, l.state])).toEqual([
      ["manager-flow waiter", "live"],
      ["manager-site waiter", "stopped"],
    ]);
  });

  it("should show a gone sequencer as stopped with its heartbeat age and skip a finished one", () => {
    const lines = watcherLines(
      {
        orchestrators: [],
        sequencers: [
          sequencer("e1", 30 * MIN),
          sequencer("e2", 20 * MIN, "done"),
          sequencer("e3", 1000),
        ],
      },
      NOW,
      {
        health: (m) =>
          ({
            kind: m.epicSlug === "e3" ? "live" : "stopped",
          }) as ManagerHealth,
      },
    );
    expect(lines.map((l) => [l.name, l.state, l.heartbeatAgeMs])).toEqual([
      ["epic e1 sequencer", "stopped", 30 * MIN],
      ["epic e3 sequencer", "live", 1000],
    ]);
  });

  it("should list no waiter when no orchestrator record exists", () => {
    expect(watcherLines({ orchestrators: [], sequencers: [] }, NOW)).toEqual(
      [],
    );
  });
});

describe("renderAttention", () => {
  const waiting: WaitingLine[] = [
    { slug: "a", phase: "gated", reason: "PR is gated", waitedMs: 90 * MIN },
  ];

  it("should show the notices hint only when notices are off", () => {
    const off = renderAttention(waiting, [], false).join("\n");
    const on = renderAttention(waiting, [], true).join("\n");
    expect(off).toContain("desktop notices are off — set FLOW_NOTIFY=1");
    expect(off).toContain("a — PR is gated (waiting 1h30m)");
    expect(on).not.toContain("desktop notices");
  });

  it("should render stopped watchers plainly", () => {
    const out = renderAttention(
      [],
      [
        {
          name: "epic e1 sequencer",
          kind: "sequencer",
          state: "stopped",
          heartbeatAgeMs: 30 * MIN,
        },
      ],
      false,
    );
    expect(out).toEqual([
      "",
      "Watchers",
      "  epic e1 sequencer — stopped (last heartbeat 30m00s ago)",
    ]);
  });

  it("should render nothing for empty inputs", () => {
    expect(renderAttention([], [], false)).toEqual([]);
  });
});
