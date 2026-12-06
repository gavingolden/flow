import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activeRecords,
  readStandingRecords,
  standingPath,
  type StandingRecord,
} from "./manager-standing";

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "mstand-"));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

const rec = (
  id: string,
  over: Partial<StandingRecord> = {},
): StandingRecord => ({
  id,
  kind: "standing",
  label: "L",
  text: "  keep   the spacing\n",
  ownerPromptId: "p1",
  ts: "2026-12-01T00:00:00.000Z",
  ...over,
});

describe("readStandingRecords", () => {
  it("should read records and leave their text unaltered", () => {
    fs.writeFileSync(
      standingPath(home),
      `${JSON.stringify(rec("a"))}\n${JSON.stringify(rec("b", { kind: "hold", slug: "alpha" }))}\n`,
    );
    const all = readStandingRecords(home);
    expect(all.map((r) => r.id)).toEqual(["a", "b"]);
    expect(all[0]?.text).toBe("  keep   the spacing\n");
  });

  it("should read a missing file as an empty list", () => {
    expect(readStandingRecords(home)).toEqual([]);
  });

  it("should skip a malformed line and a record with an unknown kind", () => {
    fs.writeFileSync(
      standingPath(home),
      `{oops\n${JSON.stringify({ ...rec("x"), kind: "weird" })}\n${JSON.stringify(rec("ok"))}\n`,
    );
    expect(readStandingRecords(home).map((r) => r.id)).toEqual(["ok"]);
  });
});

describe("activeRecords", () => {
  it("should drop records that carry revokedAt", () => {
    const all = [rec("a"), rec("b", { revokedAt: "2026-12-02T00:00:00.000Z" })];
    expect(activeRecords(all).map((r) => r.id)).toEqual(["a"]);
  });
});

describe("fold and closed filter", () => {
  it("should return one entry per id, the last line winning, in first-seen order", () => {
    fs.writeFileSync(
      standingPath(home),
      [rec("a"), rec("b"), rec("a", { shownAt: "2026-12-02T00:00:00.000Z" })]
        .map((r) => JSON.stringify(r))
        .join("\n") + "\n",
    );
    const all = readStandingRecords(home);
    expect(all.map((r) => r.id)).toEqual(["a", "b"]);
    expect(all[0]?.shownAt).toBe("2026-12-02T00:00:00.000Z");
  });

  it("should drop records that carry closedAt", () => {
    const all = [rec("a"), rec("b", { closedAt: "2026-12-02T00:00:00.000Z" })];
    expect(activeRecords(all).map((r) => r.id)).toEqual(["a"]);
  });
});
