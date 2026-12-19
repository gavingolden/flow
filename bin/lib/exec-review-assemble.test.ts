import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decisionDir,
  readDecisionMeta,
  updateDecisionMeta,
} from "./decision-store";
import { writePacket } from "./exec-review-assemble";
import {
  FQ_REQUEST,
  firstQuestions,
  makeEnv,
  type Env,
} from "./exec-review-test-deps";
import { appendManagerLog } from "./manager-log";
import { managerFile } from "./manager-home";
import { appendThread } from "./manager-thread";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const dir = () => decisionDir(e.repoHome, "plan-q");
const packet = () => path.join(dir(), "packet.md");
const meta = () => readDecisionMeta(e.repoHome, "plan-q")!;
const thread = (text: string) =>
  appendThread(e.repoHome, "feat", "plan-approval", {
    ts: "2026-10-26T01:00:00.000Z",
    from: "owner",
    text,
  });
/** A logged decision too large for the packet, so the pipeline's decision log is moved out to a file. */
const bigLog = (ch: string) =>
  appendManagerLog(
    {
      ts: "2026-10-26T01:00:00.000Z",
      kind: "manager-send",
      repo: e.repoName,
      slug: "feat",
      reason: ch.repeat(300_000),
    },
    { home: e.repoHome },
  );
const movedFile = () => path.join(dir(), "moved", "decision-log.md");

describe("rebuilding a packet", () => {
  it("leaves an open reader of packet.md holding the whole first build while the path holds the second", () => {
    e.seed({ id: "plan-q" });
    thread("FIRST-BUILD-MARKER");
    expect(writePacket(e.repoHome, meta(), e.deps()).ok).toBe(true);
    const first = fs.readFileSync(packet(), "utf8");
    const fd = fs.openSync(packet(), "r");

    thread("SECOND-BUILD-MARKER");
    expect(writePacket(e.repoHome, meta(), e.deps()).ok).toBe(true);

    const held = fs.readFileSync(fd, "utf8");
    fs.closeSync(fd);
    expect(held).toBe(first);
    expect(held).not.toContain("SECOND-BUILD-MARKER");
    expect(fs.readFileSync(packet(), "utf8")).toContain("SECOND-BUILD-MARKER");
  });

  it("changes nothing under a decision that started between the build and its promotion", () => {
    e.seed({ id: "plan-q" });
    bigLog("a");
    expect(writePacket(e.repoHome, meta(), e.deps()).ok).toBe(true);
    const before = {
      packet: fs.readFileSync(packet(), "utf8"),
      moved: fs.readFileSync(movedFile(), "utf8"),
      meta: fs.readFileSync(path.join(dir(), "meta.json"), "utf8"),
    };
    expect(before.moved).toContain("a");
    bigLog("b");
    thread("LOSER-MARKER");
    const base = e.deps();
    const deps = e.deps({
      writeFile: (p, c) => {
        base.writeFile(p, c);
        if (p.endsWith("packet.md")) {
          updateDecisionMeta(e.repoHome, "plan-q", { state: "running" });
          before.meta = fs.readFileSync(path.join(dir(), "meta.json"), "utf8");
        }
      },
    });

    const r = writePacket(e.repoHome, meta(), deps);

    expect(r).toMatchObject({ ok: false, lost: true });
    expect(fs.readFileSync(packet(), "utf8")).toBe(before.packet);
    expect(fs.readFileSync(movedFile(), "utf8")).toBe(before.moved);
    expect(fs.readFileSync(path.join(dir(), "meta.json"), "utf8")).toBe(
      before.meta,
    );
    expect(
      fs.readdirSync(dir()).filter((n) => n.startsWith(".build-")),
    ).toEqual([]);
  });

  it("points the packet at the moved-out file's final path and records the build in meta.prep", () => {
    e.seed({ id: "plan-q" });
    bigLog("a");

    const r = writePacket(e.repoHome, meta(), e.deps());

    expect(r.ok).toBe(true);
    expect(fs.readFileSync(packet(), "utf8")).toContain(movedFile());
    expect(meta().prep).toMatchObject({
      packetPath: packet(),
      movedOut: 1,
    });
  });

  it("still gives a watched decision its packet", () => {
    e.seed({ id: "plan-q", state: "watched" });

    const r = writePacket(e.repoHome, meta(), e.deps());

    expect(r.ok).toBe(true);
    expect(fs.existsSync(packet())).toBe(true);
  });

  it("records the newest owner prompt of all time, even one older than an earlier decision at the pause", () => {
    e.seed({
      id: "plan-first",
      state: "finished",
      createdAt: "2026-10-26T00:10:00.000Z",
    });
    e.seed({ id: "plan-q", createdAt: "2026-10-26T00:20:00.000Z" });
    fs.mkdirSync(e.repoHome, { recursive: true });
    fs.writeFileSync(
      managerFile("owner-words.jsonl", e.repoHome),
      `${JSON.stringify({ id: "p1", ts: "2026-10-26T00:05:00.000Z", text: "hold on" })}\n`,
    );

    const r = writePacket(e.repoHome, meta(), e.deps());

    expect(r.ok && r.prep.newestOwnerPromptId).toBe("p1");
    expect(fs.readFileSync(packet(), "utf8")).toContain(
      "(none since the last finished decision)",
    );
  });
});

describe("a first-questions packet", () => {
  const seedFirst = (id: string) => {
    firstQuestions(e, {
      interview: [
        "Q1. Which store? still-open",
        "  a) sqlite — adds: 1 file; removes: nothing",
        "  b) json files, as c) names",
        "  c) a database server",
        "  d) b's parts plus a",
        "  Recommended: a — fewer files [confidence: high]",
        "  Flips if: the data is hand-edited.",
      ].join("\n"),
    });
    return e.seed({
      id,
      kind: "interview",
      pauseKey: "first-questions",
      stamp: "triage-pending-interview@2026-10-26T00:00:00.000Z",
      prep: {
        settle: [],
        finalExchange: false,
        oneWay: { words: [], paths: [] },
        opinion: { fingerprint: "f" },
      },
    });
  };
  const build = (id: string) => {
    const m = seedFirst(id);
    expect(writePacket(e.repoHome, m, e.deps()).ok).toBe(true);
    return fs.readFileSync(
      path.join(decisionDir(e.repoHome, id), "packet.md"),
      "utf8",
    );
  };
  const optionLines = (text: string) =>
    text.split("\n").filter((l) => /^\s*[a-d]\) /.test(l));

  it("holds the request before the questions, the opinion task line, no pick and no thread", () => {
    appendThread(e.repoHome, "feat", "first-questions", {
      ts: "2026-10-26T01:00:00.000Z",
      from: "pipeline",
      text: "PIPELINE-REPLY Recommended: a",
    });
    const text = build("int-1");
    expect(text.indexOf(FQ_REQUEST)).toBeGreaterThan(-1);
    expect(text.indexOf(FQ_REQUEST)).toBeLessThan(text.indexOf("Which store?"));
    expect(text).toContain(
      "opinion only: nothing you return is sent as an answer",
    );
    expect(text).not.toContain("Recommended:");
    expect(text).not.toContain("Flips if:");
    expect(text).not.toContain("PIPELINE-REPLY");
    expect(text).toContain("(hidden for a first-questions opinion)");
  });

  it("lists the repo checkout and the decision folder as readable, not the state dir", () => {
    const text = build("int-2");
    expect(text).toContain(`- ${path.join(e.root, e.repoName)}`);
    expect(text).not.toContain(e.stateDir);
  });

  it("keeps each option's letter and text, in an order fixed by the decision id", () => {
    const a = optionLines(build("int-3"));
    const m = readDecisionMeta(e.repoHome, "int-3")!;
    expect(writePacket(e.repoHome, m, e.deps()).ok).toBe(true);
    const again = optionLines(
      fs.readFileSync(
        path.join(decisionDir(e.repoHome, "int-3"), "packet.md"),
        "utf8",
      ),
    );
    expect(again).toEqual(a);
    expect([...a].sort()).toEqual(
      [
        "  a) sqlite — adds: 1 file; removes: nothing",
        "  b) json files, as c) names",
        "  c) a database server",
        "  d) b's parts plus a",
      ].sort(),
    );
    const orders = new Set(
      ["x1", "x2", "x3", "x4", "x5", "x6"].map((id) =>
        optionLines(build(id)).join("|"),
      ),
    );
    expect(orders.size).toBeGreaterThan(1);
  });
});
