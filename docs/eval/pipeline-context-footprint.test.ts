import { describe, expect, it } from "vitest";
import {
  analyzeFootprint,
  compactionsUnder,
  freshStartSaving,
  type Footprint,
} from "./pipeline-context-footprint-parse";
import { firstRequestTools } from "./pipeline-context-footprint-model";
import { analyzeSession } from "./supervisor-skill-payload-parse";

const line = (o: unknown) => JSON.stringify(o);

const usage = (ctx: number, out = 10, create = 0) => ({
  input_tokens: 1,
  cache_creation_input_tokens: create,
  cache_read_input_tokens: ctx - 1 - create,
  output_tokens: out,
});

const assistant = (
  id: string,
  ctx: number,
  content: unknown[],
  stop = "tool_use",
  create = 0,
) =>
  line({
    type: "assistant",
    message: {
      id,
      model: "claude-opus-5-5",
      content,
      stop_reason: stop,
      usage: usage(ctx, 10, create),
    },
  });

const skillCall = (toolId: string, skill: string) => ({
  type: "tool_use",
  id: toolId,
  name: "Skill",
  input: { skill },
});

const skillBody = (name: string) =>
  line({
    type: "user",
    isMeta: true,
    message: {
      content: [
        {
          type: "text",
          text: `Base directory for this skill: /x/${name}\n${"body ".repeat(200)}`,
        },
      ],
    },
  });

// One pipeline: the supervisor skill loads, a review skill loads, the context
// compacts once (restoring two skills), and the session pauses at the end.
const fixture = (): string[] => [
  line({ type: "user", message: { content: "[pipeline-slug: s] go" } }),
  assistant("m1", 60_000, [skillCall("t1", "flow-pipeline")]),
  line({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }],
    },
  }),
  skillBody("flow-pipeline"),
  assistant("m2", 68_000, [skillCall("t2", "flow-pr-review")]),
  skillBody("flow-pr-review"),
  assistant(
    "m3",
    120_000,
    [{ type: "tool_use", id: "t3", name: "Bash", input: {} }],
    "tool_use",
    5_000,
  ),
  line({
    type: "user",
    message: {
      content: [
        { type: "tool_result", tool_use_id: "t3", content: "x".repeat(400) },
      ],
    },
  }),
  assistant("m4", 130_000, [{ type: "text", text: "paused" }], "end_turn"),
  line({
    type: "system",
    subtype: "compact_boundary",
    timestamp: "2026-12-05T00:00:00Z",
    compactMetadata: { preTokens: 367_000, postTokens: 80_000 },
  }),
  line({
    type: "attachment",
    attachment: {
      type: "invoked_skills",
      skills: [
        { name: "flow-pr-review", content: "a".repeat(20_000) },
        { name: "flow-verify", content: "b".repeat(20_000) },
      ],
    },
  }),
  assistant("m5", 170_000, [{ type: "text", text: "back" }], "end_turn"),
];

const sessionOf = (over: Partial<Footprint>): Footprint => ({
  ...(analyzeFootprint(fixture()) as Footprint),
  ...over,
});

describe("analyzeFootprint", () => {
  it("should report first turn, first pause, skill loads and the review load", () => {
    const fp = analyzeFootprint(fixture())!;

    expect(fp.requests).toBe(5);
    expect(fp.firstTurnTokens).toBe(60_000);
    expect(fp.firstPauseTokens).toBe(130_010);
    expect(fp.skillLoads).toEqual([
      { skill: "flow-pipeline", tokens: 8_000 },
      { skill: "flow-pr-review", tokens: 52_000 },
    ]);
    expect(fp.reviewLoad).toEqual({
      contextTokens: 68_000,
      requestsAfter: 3,
      skillTokens: 52_000,
      cachedTokensAfter: 120_000 - 1 - 5_000 + (130_000 - 1) + (170_000 - 1),
      contextsAfter: [120_000, 130_000, 170_000],
    });
  });

  it("should report a compaction's pre, reported and next-request sizes and its restored skills", () => {
    const fp = analyzeFootprint(fixture())!;

    expect(fp.compactions).toEqual([
      {
        preTokens: 367_000,
        reportedPostTokens: 80_000,
        nextRequestTokens: 170_000,
        restored: [
          { skill: "flow-pr-review", chars: 20_000 },
          { skill: "flow-verify", chars: 20_000 },
        ],
        at: "2026-12-05T00:00:00Z",
      },
    ]);
    expect(fp.uncompactedPeakTokens).toBe(170_000 + (367_000 - 170_000));
  });

  it("should split growth to the first pause across the arrivals before each request", () => {
    const fp = analyzeFootprint(fixture())!;

    expect(fp.growthToFirstPause["skill-body"]).toBeGreaterThan(0);
    expect(fp.growthToFirstPause["command-output"]).toBeGreaterThan(0);
    expect(fp.growthToFirstPause["assistant-output"]).toBe(30);
  });

  it("should agree with analyzeSession on skill loads and compactions", () => {
    const lines = fixture();
    const fp = analyzeFootprint(lines)!;
    const stats = analyzeSession(lines);

    expect(fp.compactions.length).toBe(stats.compactions);
    expect(fp.skillLoads.find((l) => l.skill === "flow-pipeline")?.tokens).toBe(
      stats.loadDeltaTokens[0],
    );
  });

  it("should return null for a transcript that is not a pipeline session", () => {
    const chat = [
      line({ type: "user", message: { content: "hello" } }),
      assistant("c1", 50_000, [{ type: "text", text: "hi" }], "end_turn"),
    ];

    expect(analyzeFootprint(chat)).toBeNull();
  });
});

describe("compactionsUnder and freshStartSaving", () => {
  it("should count sessions that still reach the trigger after a saving", () => {
    const sessions = [
      sessionOf({ uncompactedPeakTokens: 400_000 }),
      sessionOf({ uncompactedPeakTokens: 500_000 }),
      sessionOf({ uncompactedPeakTokens: 360_000 }),
    ];

    expect(compactionsUnder(sessions, 367_000)).toBe(2);
    expect(compactionsUnder(sessions, 367_000, 60_000)).toBe(1);
    expect(compactionsUnder(sessions, 367_000, 200_000)).toBe(0);
  });

  it("should model the saving of a fresh start at the review load", () => {
    const s = sessionOf({
      reviewLoad: {
        contextTokens: 300_000,
        requestsAfter: 70,
        skillTokens: 50_000,
        cachedTokensAfter: 0,
        contextsAfter: Array(70).fill(300_000),
      },
    });

    expect(freshStartSaving(s, 80_000)).toBe(70 * 220_000);
    expect(freshStartSaving(s, 400_000)).toBe(0);
  });

  it("should not subtract history a compaction already removed, nor exceed the input consumed", () => {
    const contextsAfter = [355_000, ...Array(9).fill(150_000)];
    const s = sessionOf({
      reviewLoad: {
        contextTokens: 300_000,
        requestsAfter: 10,
        skillTokens: 50_000,
        cachedTokensAfter: 0,
        contextsAfter,
      },
    });

    const saving = freshStartSaving(s, 80_000);

    expect(saving).toBe(220_000 + 9 * 70_000);
    expect(saving).toBeLessThan(contextsAfter.reduce((a, b) => a + b, 0));
  });

  it("should be 0 for a session that never loaded the review skill", () => {
    expect(freshStartSaving(sessionOf({ reviewLoad: null }), 80_000)).toBe(0);
  });
});

describe("firstRequestTools", () => {
  it("should read tool names from a string-encoded and an object api-request-shape line", () => {
    const str = line({
      type: "api-request-shape",
      shape: JSON.stringify({
        tools: [{ name: "Bash" }, { name: "Artifact" }],
      }),
    });
    const obj = line({
      type: "api-request-shape",
      shape: { tools: [{ name: "Read" }] },
    });
    expect(firstRequestTools([str])).toEqual(["Bash", "Artifact"]);
    expect(firstRequestTools([obj])).toEqual(["Read"]);
  });

  it("should return an empty list when no shape line exists", () => {
    expect(firstRequestTools([line({ type: "user" })])).toEqual([]);
  });
});
