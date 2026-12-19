import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { EpicManifest } from "./epic-manifest-schema";
import {
  buildDecisionPacket,
  type PacketSection,
} from "./exec-review-decision-packet";
import { buildWavePacket, loadReviewPrompt } from "./exec-review-packet";

const PROMPT = "## Hard rules\n- owner rulings win\n";
const CHARTER = "## Deciding on my behalf\n\n1. goal first\n";

describe("buildWavePacket", () => {
  const manifest: EpicManifest = {
    epicId: "e",
    prompt: "p",
    createdAt: "t",
    features: [
      { id: "f1", title: "One", description: "d", dependsOn: [] },
      { id: "f2", title: "Two", description: "d", dependsOn: ["f1"] },
    ],
  };

  it("carries merged PR text (capped), statuses, and the unstarted ids", () => {
    const p = buildWavePacket({
      prompt: PROMPT,
      charter: CHARTER,
      brief: null,
      designExcerpt: "design",
      manifest,
      statuses: { f1: "merged", f2: "not-started" },
      unstartedIds: ["f2"],
      merged: [
        { featureId: "f1", pr: 12, title: "Did one", body: "b".repeat(5000) },
      ],
      priorDecisions: [],
    });
    expect(p).toContain("kind: wave");
    expect(p).toContain("f2");
    expect(p).toContain("- f1 [merged] One");
    expect(p).toContain("PR 12: Did one");
    expect(p).toContain("PR body truncated at 4000 chars");
    expect(p).toContain("1. goal first");
    expect(p).toContain("(no product brief)");
  });
});

describe("loadReviewPrompt", () => {
  it("reads the shipped prompt with the hard-rule phrases", () => {
    const text = loadReviewPrompt();
    expect(text).toContain("owner rulings win");
    expect(text).toContain("## Hard rules");
  });

  it("reads relative to the flow source, via the injected reader", () => {
    let asked = "";
    const text = loadReviewPrompt((p) => {
      asked = p;
      return "X";
    });
    expect(text).toBe("X");
    expect(asked.endsWith(path.join("references", "executive-review.md"))).toBe(
      true,
    );
  });

  it("throws a named error when the prompt cannot be read", () => {
    expect(() =>
      loadReviewPrompt(() => {
        throw new Error("ENOENT");
      }),
    ).toThrow(/executive-review prompt not found/);
  });

  it("the shipped prompt carries all five hard-rule phrases and the re-judge instruction", () => {
    const text = fs.readFileSync(
      path.resolve(__dirname, "../../references/executive-review.md"),
      "utf8",
    );
    for (const phrase of [
      "never merge",
      "never call `flow-merge-guard --record-override`",
      "never answer a question that authorizes a production action, a shared-database write, a usage-counter change, or a shared-service reset",
      "never `send-keys`",
      "owner rulings win",
      "Re-judge every point the planner marked overridden",
    ]) {
      expect(text, phrase).toContain(phrase);
    }
  });
});

describe("buildDecisionPacket", () => {
  const big = (tag: string, n: number) => `${tag}-${"w".repeat(n)}-END`;
  const input = (
    over: Partial<Parameters<typeof buildDecisionPacket>[0]> = {},
  ) => ({
    kind: "plan" as const,
    prompt: PROMPT,
    charter: CHARTER,
    brief: big("BRIEF", 6000),
    standing: [
      {
        id: "s1",
        kind: "standing" as const,
        label: "L",
        text: big("STAND", 3000),
        ownerPromptId: "p",
        ts: "t",
      },
    ],
    judged: [
      { name: "plan", body: big("PLAN", 100_000) },
      { name: "cross-model-review", body: big("XREV", 100_000) },
    ],
    extracts: [] as PacketSection[],
    thread: [{ ts: "t1", from: "owner" as const, text: big("THREAD", 5000) }],
    ownerPrompts: [
      { id: "o1", ts: "2026-12-01T00:00:01Z", text: big("OWNER", 5000) },
      { id: "o2", ts: "2026-12-01T00:00:09Z", text: "latest" },
    ],
    readablePaths: ["/r/a.md", "/r/b.md"],
    finalExchange: false,
    settle: [],
    opinion: false,
    ...over,
  });

  it("should carry every plan-pause document in full, past the old clips", () => {
    const p = buildDecisionPacket(input());
    for (const tag of ["PLAN", "XREV", "THREAD", "OWNER", "BRIEF", "STAND"]) {
      expect(p.text).toMatch(new RegExp(`${tag}-w+-END`));
    }
    expect(p.text).toContain("1. goal first");
    expect(p.text).not.toContain("truncated");
    expect(p.text).toContain("/r/a.md");
  });

  it("should order the unchanging documents first, then the task section, then the thread and owner prompts", () => {
    const extract: PacketSection = {
      name: "sibling-x",
      body: "x",
      movable: true,
      priority: 3,
    };
    const p = buildDecisionPacket(input({ extracts: [extract] }));
    expect(p.sections.map((s) => s.name)).toEqual([
      "decision-prompt",
      "charter",
      "product-brief",
      "standing-records",
      "judged-plan",
      "judged-cross-model-review",
      "sibling-x",
      "task",
      "thread",
      "owner-prompts",
    ]);
  });

  it("should hold an interview's judged documents in full", () => {
    const p = buildDecisionPacket(
      input({
        kind: "interview",
        judged: [
          { name: "pause-block", body: big("PAUSE", 80_000) },
          { name: "open-questions", body: big("OPENQ", 80_000) },
        ],
      }),
    );
    expect(p.text).toMatch(/PAUSE-w{80000}-END/);
    expect(p.text).toMatch(/OPENQ-w{80000}-END/);
    expect(p.text).toContain("kind: interview");
  });

  it("should report the newest owner prompt id, or null with none", () => {
    expect(buildDecisionPacket(input()).newestOwnerPromptId).toBe("o2");
    expect(
      buildDecisionPacket(input({ ownerPrompts: [] })).newestOwnerPromptId,
    ).toBeNull();
  });

  it("should add the last-exchange notice only when final", () => {
    expect(buildDecisionPacket(input()).text).not.toContain("last exchange");
    expect(buildDecisionPacket(input({ finalExchange: true })).text).toContain(
      "last exchange",
    );
  });

  it("should number the settle items", () => {
    const t = buildDecisionPacket(input({ settle: ["first", "second"] })).text;
    expect(t).toContain("1. first\n2. second");
  });

  it("should move movable sections to files under a small limit and keep the rest inline", () => {
    const extracts: PacketSection[] = [
      { name: "sibling-a", body: "a".repeat(5000), movable: true, priority: 3 },
    ];
    const written: Record<string, string> = {};
    const p = buildDecisionPacket(
      input({
        extracts,
        moveOut: {
          limit: 1000,
          write: (name, body) => {
            written[name] = body;
            return `/d/${name}.md`;
          },
        },
      }),
    );
    const byName = Object.fromEntries(p.sections.map((s) => [s.name, s]));
    expect(byName["sibling-a"]).toMatchObject({
      placement: "file",
      path: "/d/sibling-a.md",
    });
    expect(byName["judged-plan"].placement).toBe("inline");
    expect(byName["thread"].placement).toBe("inline");
    expect(written["sibling-a"]).toHaveLength(5000);
    expect(p.text).not.toContain("a".repeat(5000));
  });
});
