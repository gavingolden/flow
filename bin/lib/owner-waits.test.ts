import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  median,
  ownerWaitsFrom,
  renderWaitSummary,
  runWaitSummary,
} from "./owner-waits";

const row = (
  from: string,
  ms: unknown,
  over: Record<string, unknown> = {},
  attrs: Record<string, unknown> = {},
): string =>
  JSON.stringify({
    version: 1,
    ts: "2026-12-01T10:00:00.000Z",
    event: "phase.transition",
    slug: "a",
    repo: "/r/flow",
    attrs: { from, to: "implementing", since_prev_ms: ms, ...attrs },
    ...over,
  });

describe("median", () => {
  it("should return the middle of an odd list, the mean of an even one and null for none", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 10])).toBe(3);
    expect(median([])).toBeNull();
  });
});

describe("ownerWaitsFrom", () => {
  it("should keep only owner-needed pauses that ended in a different phase", () => {
    const waits = ownerWaitsFrom([
      row("plan-pending-review", 60_000),
      row("implementing", 5_000),
      row("plan-pending-review", 9_000, {}, { to: "plan-pending-review" }),
      row("plan-pending-review", 7_000, { slug: null }),
      row("plan-pending-review", null),
      "not json",
      "",
    ]);
    expect(waits).toMatchObject([{ phase: "plan-pending-review", ms: 60_000 }]);
  });

  it("should drop rows before --since", () => {
    const waits = ownerWaitsFrom(
      [
        row("gated", 1_000, { ts: "2026-11-30T23:59:59.000Z" }),
        row("gated", 2_000, { ts: "2026-12-01T00:00:00.000Z" }),
      ],
      { since: "2026-12-01" },
    );
    expect(waits.map((w) => w.ms)).toEqual([2_000]);
  });

  it("should scope by repo and drop rows without one", () => {
    const waits = ownerWaitsFrom(
      [
        row("gated", 1_000),
        row("gated", 2_000, { repo: "/r/other" }),
        row("gated", 3_000, { repo: null }),
      ],
      { sameRepo: (r) => r === "/r/flow" },
    );
    expect(waits.map((w) => w.ms)).toEqual([1_000]);
  });
});

describe("renderWaitSummary", () => {
  it("should print a line per phase by count, then the overall median", () => {
    // Arrange
    const waits = ownerWaitsFrom([
      row("plan-pending-review", 60_000),
      row("plan-pending-review", 180_000),
      row("plan-pending-review", 120_000),
      row("gated", 3_600_000),
    ]);
    // Act
    const out = renderWaitSummary(waits).split("\n");
    // Assert
    expect(out[0]).toContain("Time spent waiting");
    expect(out[1]).toBe(
      "  plan is waiting for your approval — 3 pauses, median 2m00s",
    );
    expect(out[2]).toContain("1 pause, median 1h00m");
    expect(out[3]).toBe("  all owner-needed pauses — 4 pauses, median 2m30s");
  });

  it("should say so when there are no waits", () => {
    expect(renderWaitSummary([])).toBe("no owner waits recorded");
  });
});

describe("runWaitSummary", () => {
  it("should read a log file and treat a missing one as empty", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waits-"));
    try {
      const file = path.join(dir, "events.jsonl");
      expect(runWaitSummary(file)).toBe("no owner waits recorded");
      fs.writeFileSync(file, `${row("gated", 4_000)}\n`);
      expect(runWaitSummary(file)).toContain("median 4s");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
