import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { statusText } from "./manager-ctl-status";
import { writeManagerStatus } from "./manager-status";
import { createDecision, pauseStamp } from "./decision-store";
import { readManagerRecord, writeManagerRecord } from "./manager-record";
import { updateScope } from "./manager-scope";
import {
  departureBaseline,
  departureLines,
  howEnded,
  markVerified,
  printedPath,
  readPrinted,
  writePrinted,
  type PrintedSnapshot,
} from "./manager-status-departures";
import { writeState, type PipelineState } from "./state";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const at = (h: number) => `2026-12-01T${String(h).padStart(2, "0")}:00:00.000Z`;
const st = (over: Partial<PipelineState> = {}): PipelineState => ({
  slug: "a",
  phase: "implementing",
  repo: "/r/flow",
  updatedAt: at(10),
  ...over,
});
const log = (...phases: string[]) =>
  phases.map((phase, i) => ({ phase, at: at(i + 1) }));

describe("howEnded", () => {
  it("says only that how it ended is not on record, and where it was last shown", () => {
    expect(howEnded("gated", null, true)).toBe(
      "closed — how it ended is not on record (last shown at gated)",
    );
  });

  it("says the pipeline left the scope", () => {
    expect(howEnded("gated", st(), false)).toBe("left the scope");
  });

  it("names a gate override and when it was confirmed", () => {
    const s = st({
      phase: "merged",
      pr: 7,
      gateOverride: { pr: 7, confirmedAt: "2026-12-01T09:05:00.000Z" },
      phaseLog: log("gated", "merging", "merged"),
    });
    expect(howEnded("gated", s, true)).toBe(
      "merged: you overrode the gate (confirmed 09:05 UTC)",
    );
  });

  it("ignores an override recorded for a different PR", () => {
    const s = st({
      phase: "merged",
      pr: 8,
      gateOverride: { pr: 7, confirmedAt: at(9) },
      phaseLog: log("gating", "merging", "merged"),
    });
    expect(howEnded("gating", s, true)).toBe(
      "auto-merged by its pipeline after its gate passed",
    );
  });

  it("says a merge from gating was the pipeline's own", () => {
    const s = st({
      phase: "merged",
      phaseLog: log("gating", "merging", "merged"),
    });
    expect(howEnded("merging", s, true)).toBe(
      "auto-merged by its pipeline after its gate passed",
    );
  });

  it("says a merge from gated with no override is unexplained", () => {
    const s = st({
      phase: "merged",
      phaseLog: log("gated", "merging", "merged"),
    });
    expect(howEnded("gated", s, true)).toBe(
      "merged from gated with no override on record",
    );
  });

  it("says when how it merged is not on record", () => {
    const s = st({ phase: "merged", phaseLog: log("merged") });
    expect(howEnded("ci-waiting", s, true)).toBe(
      "merged — how it merged is not on record",
    );
  });

  it("names the phase a cancelled pipeline was cancelled at", () => {
    const s = st({
      phase: "cancelled",
      phaseLog: log("implementing", "plan-pending-review", "cancelled"),
    });
    expect(howEnded("implementing", s, true)).toBe(
      "cancelled at plan-pending-review",
    );
  });

  it("falls back to the phase a still-live pipeline is in now", () => {
    expect(howEnded("gated", st({ phase: "ci-waiting" }), true)).toBe(
      "no longer listed (now ci-waiting)",
    );
  });
});

const snap = (over: Partial<PrintedSnapshot> = {}): PrintedSnapshot => ({
  version: 1,
  printedAt: at(8),
  mode: "drive",
  rows: { gone: { phase: "gated" }, kept: { phase: "implementing" } },
  mustShow: [],
  verified: true,
  since: { at: at(1), rows: { older: { phase: "implementing" } } },
  ...over,
});

describe("departureLines", () => {
  const merged = st({
    slug: "gone",
    pr: 12,
    phase: "merged",
    phaseLog: log("gating", "merging", "merged"),
  });
  const read = (slug: string) => (slug === "gone" ? merged : null);

  it("lists a departed slug with its PR and how it ended", () => {
    expect(departureLines(snap(), new Set(["kept"]), read, () => true)).toEqual(
      ["- #12 gone — auto-merged by its pipeline after its gate passed"],
    );
  });

  it("omits the PR when the state has none, and lists nothing without a snapshot", () => {
    const lines = departureLines(
      snap(),
      new Set(),
      () => null,
      () => true,
    );
    expect(lines).toContain(
      "- kept — closed — how it ended is not on record (last shown at implementing)",
    );
    expect(departureLines(null, new Set(), read, () => true)).toEqual([]);
  });

  it("keeps the PR it was shown with when the state is gone", () => {
    const prev = snap({
      rows: { gone: { phase: "gated", pr: 812 } },
    });
    expect(
      departureLines(
        prev,
        new Set(),
        () => null,
        () => true,
      ),
    ).toEqual([
      "- #812 gone — closed — how it ended is not on record (last shown at gated)",
    ]);
  });

  it("carries the last verified baseline forward from an unverified print", () => {
    const prev = snap({ verified: false });
    expect(departureBaseline(prev)).toEqual(prev.since);
    expect(
      departureLines(
        prev,
        new Set(),
        () => null,
        () => true,
      ),
    ).toEqual([
      "- older — closed — how it ended is not on record (last shown at implementing)",
    ]);
  });

  it("uses the print itself as the baseline once verified", () => {
    expect(departureBaseline(snap())).toEqual({
      at: at(8),
      rows: snap().rows,
    });
  });
});

describe("the print snapshot", () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "mdepart-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("round-trips, marks verified, and reads malformed or missing as null", () => {
    expect(readPrinted(home)).toBeNull();
    writePrinted(snap({ verified: false }), home);
    expect(readPrinted(home)?.verified).toBe(false);
    markVerified(home);
    expect(readPrinted(home)?.verified).toBe(true);
    fs.writeFileSync(printedPath(home), "{not json");
    expect(readPrinted(home)).toBeNull();
    fs.writeFileSync(printedPath(home), JSON.stringify({ version: 1 }));
    expect(readPrinted(home)).toBeNull();
  });
});

describe("statusText snapshot", () => {
  let dir: string;
  let home: string;
  let stateDir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mdepart-st-"));
    home = path.join(dir, "manager");
    stateDir = path.join(dir, "state");
    fs.mkdirSync(stateDir, { recursive: true });
    writeManagerRecord(
      {
        version: 2,
        repo: "flow",
        repoPath: "/r/flow",
        window: "manager-flow",
        mode: "watch",
        startedAt: at(0),
        model: "opus",
        effort: "high",
        heartbeatSec: 900,
        stopWhenIdle: false,
      },
      home,
    );
    updateScope(
      () => ({
        version: 1,
        scopes: ["repo:flow"],
        updatedAt: at(0),
        source: "cli",
      }),
      home,
    );
    writeState(st({ slug: "kept", phase: "gated" }), stateDir);
    writeState(
      st({
        slug: "gone",
        pr: 12,
        phase: "merged",
        phaseLog: log("gating", "merging", "merged"),
      }),
      stateDir,
    );
    writePrinted(
      snap({
        rows: { gone: { phase: "gating" }, kept: { phase: "gated" } },
      }),
      home,
    );
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const deps = (env: NodeJS.ProcessEnv) => ({
    home,
    now: NOW,
    stateDir,
    env,
    cost: async () => ({
      total: 1,
      byModel: {},
      delegatedUsd: 0,
      unknownModels: [],
      hasData: true,
    }),
  });

  it("under FLOW_MANAGER=1 records the lines the manager must show, unverified", async () => {
    const text = await statusText(deps({ FLOW_MANAGER: "1" }));
    const dep =
      "- #12 gone — auto-merged by its pipeline after its gate passed";
    expect(text).toContain("Left the table since 08:00 UTC:");
    expect(text).toContain(dep);
    const printed = readPrinted(home)!;
    expect(printed.verified).toBe(false);
    expect(printed.rows).toEqual({ kept: { phase: "gated" } });
    expect(printed.mustShow).toEqual([
      "Mode: watch — nothing is sent to pipelines except a note",
      "Live pipelines: 1 · 1 need you",
      dep,
    ]);
    expect(printed.since).toEqual({
      at: at(8),
      rows: { gone: { phase: "gating" }, kept: { phase: "gated" } },
    });
  });

  it("in drive mode joins a running judgment on disk to the row and the must-show head line", async () => {
    writeManagerRecord({ ...readManagerRecord(home)!, mode: "drive" }, home);
    const pause = st({
      slug: "pl",
      phase: "plan-pending-review",
      phaseLog: [{ phase: "plan-pending-review", at: at(11) }],
    });
    writeState(pause, stateDir);
    createDecision(home, {
      id: "d-run",
      repo: "flow",
      slug: "pl",
      kind: "plan",
      pauseKey: "plan-approval",
      stamp: pauseStamp(pause),
      state: "running",
      createdAt: "2026-12-01T11:58:00.000Z",
      startedAt: "2026-12-01T11:59:00.000Z",
      taskPaths: [],
      evidenceKey: "",
    });

    const text = await statusText(deps({ FLOW_MANAGER: "1" }));

    const row = text.split("\n").find((l) => l.startsWith("| pl |"))!;
    expect(row).toContain("the manager is deciding");
    const head = text.split("\n").find((l) => l.startsWith("Live pipelines:"))!;
    expect(head).toContain(
      "1 awaiting the manager's decision · 0 with the pipeline (answer sent)",
    );
    expect(readPrinted(home)!.mustShow).toContain(head);
  });

  it("without FLOW_MANAGER prints the same text and leaves the snapshot alone", async () => {
    const before = fs.readFileSync(printedPath(home), "utf8");
    const plain = await statusText(deps({}));
    expect(plain).toContain("Left the table since 08:00 UTC:");
    expect(fs.readFileSync(printedPath(home), "utf8")).toBe(before);
    expect(await statusText(deps({ FLOW_MANAGER: "1" }))).toBe(plain);
  });
});

describe("writeManagerStatus state folder", () => {
  it("reads escalation liveness from the state folder the rows came from", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mdepart-ws-"));
    try {
      const home = path.join(dir, "manager");
      const stateDir = path.join(dir, "state");
      fs.mkdirSync(stateDir, { recursive: true });
      writeManagerRecord(
        {
          version: 2,
          repo: "flow",
          repoPath: "/r/flow",
          window: "manager-flow",
          mode: "drive",
          startedAt: at(0),
          model: "opus",
          effort: "high",
          heartbeatSec: 900,
          stopWhenIdle: false,
        },
        home,
      );
      const pause = st({
        slug: "pl",
        phase: "plan-pending-review",
        phaseLog: [{ phase: "plan-pending-review", at: at(11) }],
      });
      writeState(pause, stateDir);
      createDecision(home, {
        id: "d-esc",
        repo: "flow",
        slug: "pl",
        kind: "plan",
        pauseKey: "plan-approval",
        stamp: pauseStamp(pause),
        state: "finished",
        createdAt: "2026-12-01T11:10:00.000Z",
        taskPaths: [],
        evidenceKey: "",
      });
      fs.appendFileSync(
        path.join(home, "standing.jsonl"),
        `${JSON.stringify({
          id: "e-1",
          kind: "escalation",
          label: "pl",
          text: "t",
          ownerPromptId: "",
          ts: "2026-12-01T11:20:00.000Z",
          slug: "pl",
          decisionId: "d-esc",
        })}\n`,
      );
      const { path: file } = writeManagerStatus(
        [pause],
        NOW,
        {},
        home,
        stateDir,
      );
      expect(fs.readFileSync(file, "utf8")).toContain(
        "manager escalated (e-1) — answer in window pl",
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
