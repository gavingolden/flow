import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDecision } from "./decision-store";
import { activeRecords, readStandingRecords } from "./manager-standing";
import {
  addRecord,
  closeRecord,
  LABEL_MAX_CHARS,
  markShown,
  openEscalation,
  revokeRecord,
} from "./manager-standing-write";

let home: string;
const NOW = new Date("2026-12-01T10:00:00.000Z");
const LATER = new Date("2026-12-01T11:00:00.000Z");

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "mstw-"));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const typed = (id: string, text: string) =>
  fs.appendFileSync(
    path.join(home, "owner-words.jsonl"),
    `${JSON.stringify({ id, ts: NOW.toISOString(), text })}\n`,
  );

describe("addRecord", () => {
  it("should copy the newest owner prompt byte for byte", () => {
    const odd = "  keep\tthe   spacing — é 日本\n\n  and this line  ";
    typed("w1", "older");
    typed("w2", odd);
    const r = addRecord(home, { kind: "standing", label: "spacing" }, NOW);
    expect(r).toMatchObject({ kind: "standing", ownerPromptId: "w2" });
    expect((r as { text: string }).text).toBe(odd);
    expect(readStandingRecords(home)[0]?.text).toBe(odd);
  });

  it("should take the prompt named by --prompt", () => {
    typed("w1", "first words");
    typed("w2", "second words");
    const r = addRecord(
      home,
      { kind: "hold", label: "wait", slug: "alpha", ownerPromptId: "w1" },
      NOW,
    );
    expect(r).toMatchObject({ text: "first words", slug: "alpha" });
  });

  it("should refuse when there is no owner prompt, or the named one is missing", () => {
    expect(addRecord(home, { kind: "standing", label: "x" }, NOW)).toEqual({
      error: "no-owner-prompt",
    });
    typed("w1", "words");
    expect(
      addRecord(
        home,
        { kind: "standing", label: "x", ownerPromptId: "zz" },
        NOW,
      ),
    ).toEqual({ error: "no-owner-prompt" });
  });

  it("should reject, not truncate, a label over the cap", () => {
    typed("w1", "words");
    const ok = "x".repeat(LABEL_MAX_CHARS);
    expect(addRecord(home, { kind: "standing", label: ok }, NOW)).toMatchObject(
      { label: ok },
    );
    expect(addRecord(home, { kind: "standing", label: `${ok}y` }, NOW)).toEqual(
      { error: "label-too-long" },
    );
    expect(readStandingRecords(home)).toHaveLength(1);
  });

  it("should not list a revoked record as active", () => {
    typed("w1", "words");
    const r = addRecord(home, { kind: "standing", label: "x" }, NOW);
    const id = (r as { id: string }).id;
    expect(revokeRecord(home, id, LATER)).toBe(true);
    expect(activeRecords(readStandingRecords(home))).toEqual([]);
    expect(revokeRecord(home, id, LATER)).toBe(false);
  });
});

describe("escalations", () => {
  const args = {
    decisionId: "d-1",
    slug: "alpha",
    pr: 12,
    text: "# Needs you",
  };

  it("should open one record per decision", () => {
    const a = openEscalation(home, args, NOW);
    const b = openEscalation(home, args, LATER);
    expect(b.id).toBe(a.id);
    expect(readStandingRecords(home)).toHaveLength(1);
    expect(a).toMatchObject({ kind: "escalation", pr: 12, decisionId: "d-1" });
  });

  it("should set shownAt once", () => {
    const a = openEscalation(home, args, NOW);
    markShown(home, a.id, NOW);
    markShown(home, a.id, LATER);
    const [r] = readStandingRecords(home);
    expect(r?.shownAt).toBe(NOW.toISOString());
    expect(
      fs
        .readFileSync(path.join(home, "standing.jsonl"), "utf8")
        .trim()
        .split("\n"),
    ).toHaveLength(2);
  });

  it("should close a record out of the active list, once", () => {
    const a = openEscalation(home, args, NOW);
    expect(closeRecord(home, a.id, LATER, "w9")).toBe(true);
    expect(activeRecords(readStandingRecords(home))).toEqual([]);
    expect(readStandingRecords(home)[0]).toMatchObject({
      closedAt: LATER.toISOString(),
      answerPromptId: "w9",
    });
    expect(closeRecord(home, a.id, NOW)).toBe(false);
    expect(closeRecord(home, "nope", NOW)).toBe(false);
  });
});

describe("escalations at one pause", () => {
  const decide = (id: string, stamp: string, slug = "alpha") =>
    createDecision(home, {
      id,
      repo: "flow",
      slug,
      kind: "plan",
      pauseKey: "plan-approval",
      stamp,
      state: "finished",
      createdAt: NOW.toISOString(),
      taskPaths: [],
      evidenceKey: "",
    });
  const at = (id: string, text = "t") => ({
    decisionId: id,
    slug: "alpha",
    pr: 12,
    text,
  });

  it("should keep one record, with its shown mark, for two decisions at one stamp", () => {
    decide("d-1", "plan-pending-review@T1");
    decide("d-2", "plan-pending-review@T1");
    const a = openEscalation(home, at("d-1", "first"), NOW);
    markShown(home, a.id, NOW);
    const b = openEscalation(home, at("d-2", "second"), LATER);
    expect(b.id).toBe(a.id);
    const all = readStandingRecords(home);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      id: a.id,
      text: "second",
      decisionId: "d-2",
      ts: NOW.toISOString(),
      shownAt: NOW.toISOString(),
    });
  });

  it("should refresh the newest of several same-stamp records", () => {
    decide("d-1", "plan-pending-review@T1");
    decide("d-2", "plan-pending-review@T1");
    decide("d-3", "plan-pending-review@T1");
    const old = openEscalation(home, at("d-1"), NOW);
    fs.appendFileSync(
      path.join(home, "standing.jsonl"),
      `${JSON.stringify({ ...old, id: "e-newer", decisionId: "d-2", ts: LATER.toISOString() })}\n`,
    );
    const r = openEscalation(home, at("d-3", "latest"), LATER);
    expect(r).toMatchObject({
      id: "e-newer",
      text: "latest",
      decisionId: "d-3",
    });
  });

  it("should open a new record at a different stamp", () => {
    decide("d-1", "plan-pending-review@T1");
    decide("d-2", "plan-pending-review@T2");
    const a = openEscalation(home, at("d-1"), NOW);
    const b = openEscalation(home, at("d-2"), LATER);
    expect(b.id).not.toBe(a.id);
    expect(readStandingRecords(home)).toHaveLength(2);
  });

  it("should not reuse a closed record at the same stamp", () => {
    decide("d-1", "plan-pending-review@T1");
    decide("d-2", "plan-pending-review@T1");
    const a = openEscalation(home, at("d-1"), NOW);
    closeRecord(home, a.id, NOW);
    const b = openEscalation(home, at("d-2"), LATER);
    expect(b.id).not.toBe(a.id);
  });

  it("should fall back to per-decision dedupe when the decision meta is unreadable", () => {
    const a = openEscalation(home, at("d-1"), NOW);
    const b = openEscalation(home, at("d-2"), LATER);
    const c = openEscalation(home, at("d-1"), LATER);
    expect(b.id).not.toBe(a.id);
    expect(c.id).toBe(a.id);
    expect(readStandingRecords(home)).toHaveLength(2);
  });
});
