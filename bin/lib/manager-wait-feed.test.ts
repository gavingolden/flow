import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DECISION_FILES, decisionDir } from "./decision-store";
import { collectFeed, type FeedCursor } from "./manager-wait-feed";

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "wait-feed-"));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const logFile = () => path.join(home, "log.jsonl");
const line = JSON.stringify({
  ts: "2026-10-26T00:00:00.000Z",
  kind: "decision",
  repo: "flow",
  slug: "feat",
  decision: { decisionId: "d-1" },
});
const feed = (cursor: FeedCursor | null) =>
  collectFeed({ home, repo: "flow", mode: "drive", slugs: ["feat"], cursor });

describe("the feed's reads of the log", () => {
  it("wakes with outcome owner-line for a decision that left only an owner line", () => {
    fs.writeFileSync(logFile(), "");
    fs.mkdirSync(decisionDir(home, "d-1"), { recursive: true });
    fs.writeFileSync(
      path.join(decisionDir(home, "d-1"), DECISION_FILES.ownerLine),
      "feat: the manager could not form an opinion",
    );
    const start = feed(null).cursor;
    fs.appendFileSync(logFile(), `${line}\n`);

    expect(feed(start).events).toEqual([
      {
        kind: "decision-ready",
        slug: "feat",
        repo: "flow",
        decisionId: "d-1",
        outcome: "owner-line",
      },
    ]);
  });

  it("puts a limit alert's summary text on the limit-reached event", () => {
    fs.writeFileSync(logFile(), "");
    const start = feed(null).cursor;
    fs.appendFileSync(
      logFile(),
      `${JSON.stringify({ ts: "2026-10-26T00:00:00.000Z", kind: "limit-alert", repo: "flow", key: "budget:d", reason: "Today's decision budget is reached." })}\n`,
    );

    expect(feed(start).events).toEqual([
      {
        kind: "limit-reached",
        repo: "flow",
        to: "budget:d",
        text: "Today's decision budget is reached.",
      },
    ]);
  });

  it("holds a half-written line back until its newline arrives, then wakes once", () => {
    fs.writeFileSync(logFile(), "");
    fs.mkdirSync(decisionDir(home, "d-1"), { recursive: true });
    fs.writeFileSync(
      path.join(decisionDir(home, "d-1"), DECISION_FILES.message),
      "text",
    );
    const start = feed(null).cursor;

    fs.appendFileSync(logFile(), line.slice(0, 20));
    const half = feed(start);
    expect(half.events).toEqual([]);
    expect(half.cursor.log).toBe(start.log);

    fs.appendFileSync(logFile(), `${line.slice(20)}\n`);
    const whole = feed(half.cursor);
    expect(whole.events).toHaveLength(1);
    expect(whole.events[0]).toMatchObject({ kind: "decision-ready" });
  });

  it("reads a log that shrank below the cursor as nothing new and resets the cursor to its size", () => {
    fs.writeFileSync(logFile(), `${line}\n${line}\n`);
    const start = feed(null).cursor;
    fs.writeFileSync(logFile(), "x\n");

    const after = feed(start);

    expect(after.events).toEqual([]);
    expect(after.cursor.log).toBe(2);
  });
});
