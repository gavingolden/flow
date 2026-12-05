import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { EpicManifest } from "./epic-manifest-schema";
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
