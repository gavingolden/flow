import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PauseKey } from "./decision-store";
import { repoManagerHome } from "./manager-home";
import { appendManagerLog } from "./manager-log";
import { readThread } from "./manager-thread";
import { recordPipelineReply } from "./manager-thread-reply";
import type { PipelineState } from "./state";

let root: string;
let home: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "thread-reply-"));
  home = repoManagerHome("myrepo", root);
  fs.mkdirSync(home, { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const state = (phase = "plan-pending-review"): PipelineState =>
  ({
    slug: "feat",
    phase,
    repo: path.join(root, "myrepo"),
    updatedAt: "2026-10-26T00:00:00.000Z",
  }) as PipelineState;

function send(pauseKey: PauseKey, ts = "2026-10-26T01:00:00.000Z"): void {
  appendManagerLog(
    {
      ts,
      kind: "manager-send",
      repo: "myrepo",
      slug: "feat",
      decisionId: "d-1",
      pauseKey,
    },
    { home },
  );
}

const reply = (message: string | undefined, s = state(), at = "02:00") =>
  recordPipelineReply(
    {
      slug: "feat",
      state: s,
      message,
      now: new Date(`2026-10-26T${at}:00.000Z`),
    },
    { root },
  );
const thread = (key: PauseKey = "plan-approval") =>
  readThread(home, "feat", key);

describe("recordPipelineReply", () => {
  it("gives an open exchange exactly one reply", () => {
    send("plan-approval");
    expect(reply("Done, folded in the change.")).toBe(true);
    expect(thread()).toEqual([
      {
        ts: "2026-10-26T02:00:00.000Z",
        from: "pipeline",
        decisionId: "d-1",
        text: "Done, folded in the change.",
      },
    ]);
  });

  it("appends nothing at a second turn end with no new send", () => {
    send("plan-approval");
    reply("first");
    expect(reply("second", state(), "03:00")).toBe(false);
    expect(thread()).toHaveLength(1);
  });

  it("opens a new exchange for a later send", () => {
    send("plan-approval");
    reply("first");
    send("plan-approval", "2026-10-26T04:00:00.000Z");
    expect(reply("second", state(), "05:00")).toBe(true);
    expect(thread().map((t) => t.text)).toEqual(["first", "second"]);
  });

  it("appends nothing when no message was sent for this pause", () => {
    expect(reply("hello")).toBe(false);
    expect(fs.existsSync(path.join(home, "threads"))).toBe(false);
  });

  it("does not open an exchange at the current pause for a send at an earlier one", () => {
    send("first-questions");
    expect(reply("hello")).toBe(false);
    expect(thread()).toEqual([]);
    expect(thread("first-questions")).toEqual([]);
  });

  it("appends nothing for an empty or missing message", () => {
    send("plan-approval");
    expect(reply(undefined)).toBe(false);
    expect(reply("  \n ")).toBe(false);
    expect(thread()).toEqual([]);
  });

  it("does nothing when the phase is not a pause, or the repo has no orchestrator home", () => {
    send("plan-approval");
    expect(reply("hello", state("implementing"))).toBe(false);
    fs.rmSync(home, { recursive: true });
    expect(reply("hello")).toBe(false);
    expect(fs.existsSync(home)).toBe(false);
  });

  it("never throws, even when the thread cannot be written", () => {
    send("plan-approval");
    fs.writeFileSync(path.join(home, "threads"), "a file, not a folder");
    expect(reply("hello")).toBe(false);
  });
});
