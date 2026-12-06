import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderResumeContext } from "./manager-resume-context";
import { standingPath, type StandingRecord } from "./manager-standing";

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "mresume-"));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const rec = (over: Partial<StandingRecord>): StandingRecord => ({
  id: "x",
  kind: "standing",
  label: "label",
  text: "text",
  ownerPromptId: "w1",
  ts: "2026-12-01T00:00:00.000Z",
  ...over,
});
const store = (...records: StandingRecord[]) =>
  fs.writeFileSync(
    standingPath(home),
    records.map((r) => `${JSON.stringify(r)}\n`).join(""),
  );
const count = (text: string, needle: string) => text.split(needle).length - 1;

const TEXT =
  "Never merge before CI is green,\n  even for a docs fix. $HOME `x`";

describe("renderResumeContext", () => {
  it("shows one instruction, one hold and one open escalation once each, byte for byte", () => {
    store(
      rec({ id: "s", label: "CI first", text: TEXT }),
      rec({
        id: "h",
        kind: "hold",
        label: "site hold",
        text: "Wait on the site rewrite.",
        ts: "2026-12-01T01:00:00.000Z",
      }),
      rec({
        id: "e",
        kind: "escalation",
        label: "storage call",
        text: "Pick the storage engine.",
        pr: 7,
        ts: "2026-12-01T02:00:00.000Z",
      }),
    );
    const out = renderResumeContext(home, 10_000) ?? "";
    expect(count(out, TEXT)).toBe(1);
    expect(count(out, "Wait on the site rewrite.")).toBe(1);
    expect(count(out, "Pick the storage engine.")).toBe(1);
    expect(out).toContain("storage call #7");
    expect(out).toContain("Standing instructions");
    expect(out).toContain("Holds");
    expect(out).toContain("Open escalations");
  });

  it("leaves out a revoked instruction and a closed escalation", () => {
    store(
      rec({ id: "s", text: "gone", revokedAt: "2026-12-02T00:00:00.000Z" }),
      rec({
        id: "e",
        kind: "escalation",
        text: "answered",
        closedAt: "2026-12-02T00:00:00.000Z",
      }),
      rec({ id: "k", text: "kept" }),
    );
    const out = renderResumeContext(home, 10_000) ?? "";
    expect(out).toContain("kept");
    expect(out).not.toContain("gone");
    expect(out).not.toContain("answered");
    expect(out).not.toContain("Open escalations");
  });

  it("gives null when nothing is active", () => {
    expect(renderResumeContext(home, 10_000)).toBeNull();
    store(rec({ revokedAt: "2026-12-02T00:00:00.000Z" }));
    expect(renderResumeContext(home, 10_000)).toBeNull();
  });

  it("over the cap drops whole records from the oldest and says how many", () => {
    const body = "y".repeat(300);
    store(
      rec({ id: "a", label: "oldest", text: body, ts: "2026-12-01T00:00:00Z" }),
      rec({ id: "b", label: "middle", text: body, ts: "2026-12-02T00:00:00Z" }),
      rec({ id: "c", label: "newest", text: body, ts: "2026-12-03T00:00:00Z" }),
    );
    const out = renderResumeContext(home, 560) ?? "";
    expect(out.length).toBeLessThanOrEqual(560);
    expect(out).toContain("newest");
    expect(out).not.toContain("oldest");
    expect(out).toContain("2 older records left out");
    expect(count(out, body)).toBe(1);
  });

  it("never cuts a record: a cap too small for any record says all were left out", () => {
    store(rec({ text: "z".repeat(500) }));
    const out = renderResumeContext(home, 300) ?? "";
    expect(out).toContain("1 older record left out");
    expect(out).not.toContain("zzz");
  });
});
