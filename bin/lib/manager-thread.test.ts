import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendThread, readThread, threadPath } from "./manager-thread";

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "mthread-"));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe("manager thread", () => {
  it("should append entries and read them back in order", () => {
    appendThread(home, "alpha", "plan-approval", {
      ts: "t1",
      from: "manager",
      decisionId: "d1",
      text: "first",
    });
    appendThread(home, "alpha", "plan-approval", {
      ts: "t2",
      from: "owner",
      text: "second",
    });
    expect(readThread(home, "alpha", "plan-approval")).toEqual([
      { ts: "t1", from: "manager", decisionId: "d1", text: "first" },
      { ts: "t2", from: "owner", text: "second" },
    ]);
    expect(threadPath(home, "alpha", "plan-approval")).toBe(
      path.join(home, "threads", "alpha", "plan-approval.jsonl"),
    );
  });

  it("should read a missing file as an empty thread", () => {
    expect(readThread(home, "alpha", "gate")).toEqual([]);
  });

  it("should keep threads apart by slug and pause key", () => {
    appendThread(home, "alpha", "gate", {
      ts: "t",
      from: "pipeline",
      text: "x",
    });
    expect(readThread(home, "beta", "gate")).toEqual([]);
    expect(readThread(home, "alpha", "plan-approval")).toEqual([]);
  });

  it("should skip a malformed or shapeless line", () => {
    const file = threadPath(home, "alpha", "gate");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `{"ts":"t1","from":"owner","text":"ok"}\n{broken\n{"ts":"t2"}\n`,
    );
    expect(readThread(home, "alpha", "gate")).toEqual([
      { ts: "t1", from: "owner", text: "ok" },
    ]);
  });
});
