import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  findSessionTranscript,
  readContextTokens,
  sessionContextTokens,
} from "./session-context";

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "session-context-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function assistant(
  usage: Record<string, number> | undefined,
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    type: "assistant",
    message: { id: "m1", ...(usage ? { usage } : {}) },
    ...extra,
  });
}

function writeTranscript(lines: string[], project = "proj-a", id = "sess-1") {
  const dir = path.join(root, project);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

const USAGE = {
  input_tokens: 6000,
  cache_read_input_tokens: 300000,
  cache_creation_input_tokens: 50000,
};

describe("findSessionTranscript", () => {
  it("finds the transcript in whichever project dir holds it", () => {
    fs.mkdirSync(path.join(root, "proj-empty"));
    const file = writeTranscript([assistant(USAGE)], "proj-b", "sess-1");
    expect(findSessionTranscript("sess-1", root)).toBe(file);
  });

  it("returns null when no project dir has the session", () => {
    writeTranscript([assistant(USAGE)], "proj-a", "other");
    expect(findSessionTranscript("sess-1", root)).toBeNull();
    expect(findSessionTranscript("sess-1", path.join(root, "nope"))).toBeNull();
  });

  it("rejects ids that could escape the projects root", () => {
    expect(findSessionTranscript("../x", root)).toBeNull();
    expect(findSessionTranscript("", root)).toBeNull();
  });
});

describe("readContextTokens", () => {
  it("sums input, cache-read and cache-creation tokens", () => {
    const file = writeTranscript([assistant(USAGE)]);
    expect(readContextTokens(file)).toBe(356000);
  });

  it("treats missing usage counters as 0", () => {
    const file = writeTranscript([assistant({ input_tokens: 10 })]);
    expect(readContextTokens(file)).toBe(10);
  });

  it("skips sidechain assistant lines", () => {
    const file = writeTranscript([
      assistant(USAGE),
      assistant({ input_tokens: 1 }, { isSidechain: true }),
    ]);
    expect(readContextTokens(file)).toBe(356000);
  });

  it("uses the newest of several lines sharing one message id", () => {
    const file = writeTranscript([
      assistant({ input_tokens: 5 }),
      assistant(USAGE),
      assistant(USAGE),
    ]);
    expect(readContextTokens(file)).toBe(356000);
  });

  it("returns null for a transcript without usage", () => {
    const file = writeTranscript([
      JSON.stringify({ type: "user", message: { content: "hi" } }),
      assistant(undefined),
    ]);
    expect(readContextTokens(file)).toBeNull();
  });

  it("returns null when the tail holds only user and sidechain lines", () => {
    const file = writeTranscript([
      assistant(USAGE),
      JSON.stringify({ type: "user", message: { content: "x".repeat(2000) } }),
      assistant({ input_tokens: 1 }, { isSidechain: true }),
    ]);
    expect(readContextTokens(file, 1500)).toBeNull();
  });

  it("tolerates a truncated first line in a small tail read", () => {
    const file = writeTranscript([
      assistant({ input_tokens: 1 }, { pad: "y".repeat(4000) }),
      assistant(USAGE),
    ]);
    expect(readContextTokens(file, 600)).toBe(356000);
  });

  it("skips malformed lines", () => {
    const file = writeTranscript([assistant(USAGE), "{not json", ""]);
    expect(readContextTokens(file)).toBe(356000);
  });

  it("returns null for an unreadable file", () => {
    expect(readContextTokens(path.join(root, "missing.jsonl"))).toBeNull();
  });
});

describe("sessionContextTokens", () => {
  it("is null without CLAUDE_CODE_SESSION_ID", () => {
    writeTranscript([assistant(USAGE)]);
    expect(sessionContextTokens({}, root)).toBeNull();
  });

  it("measures the session named by CLAUDE_CODE_SESSION_ID", () => {
    writeTranscript([assistant(USAGE)]);
    expect(
      sessionContextTokens({ CLAUDE_CODE_SESSION_ID: "sess-1" }, root),
    ).toBe(356000);
  });

  it("is null when the transcript is missing", () => {
    expect(
      sessionContextTokens({ CLAUDE_CODE_SESSION_ID: "sess-1" }, root),
    ).toBeNull();
  });
});
