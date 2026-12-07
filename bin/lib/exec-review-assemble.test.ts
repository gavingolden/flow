import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decisionDir,
  readDecisionMeta,
  updateDecisionMeta,
} from "./decision-store";
import { writePacket } from "./exec-review-assemble";
import { makeEnv, type Env } from "./exec-review-test-deps";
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
