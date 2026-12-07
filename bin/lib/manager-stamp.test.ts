import { describe, expect, it } from "vitest";
import { appliedApproveId } from "./manager-stamp";
import type { ManagerLogEntry } from "./manager-log";

const entry = (e: Partial<ManagerLogEntry>): ManagerLogEntry =>
  ({ ts: "t", repo: "r", slug: "s", ...e }) as ManagerLogEntry;

const decided = (id: string, action = "approve", by?: "owner") =>
  entry({
    kind: "decision",
    decision: { decisionId: id, kind: "plan", action, ...(by ? { by } : {}) },
  } as Partial<ManagerLogEntry>);
const sent = (id: string) => entry({ kind: "manager-send", decisionId: id });
const applied = (id: string) =>
  entry({ kind: "message-applied", decisionId: id });
const reversed = (id: string) =>
  entry({ kind: "decision-reversed", decisionId: id });

describe("appliedApproveId", () => {
  it("returns the id of a sent and applied approve", () => {
    const log = [decided("d1"), sent("d1"), applied("d1")];
    expect(appliedApproveId("s", log)).toBe("d1");
  });

  it("counts an owner-decided approve the same way", () => {
    const log = [decided("d1", "approve", "owner"), sent("d1"), applied("d1")];
    expect(appliedApproveId("s", log)).toBe("d1");
  });

  it("is null for a reversed approve", () => {
    const log = [decided("d1"), sent("d1"), applied("d1"), reversed("d1")];
    expect(appliedApproveId("s", log)).toBeNull();
  });

  it("is null for an approve prepared or sent but never applied", () => {
    expect(appliedApproveId("s", [decided("d1")])).toBeNull();
    expect(appliedApproveId("s", [decided("d1"), sent("d1")])).toBeNull();
  });

  it("ignores a redirect and another slug's approve", () => {
    const other = { ...decided("d2"), slug: "x" };
    const log = [decided("d1", "redirect"), sent("d1"), applied("d1"), other];
    expect(appliedApproveId("s", log)).toBeNull();
  });
});
