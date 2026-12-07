import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listDecisions } from "./decision-store";
import { prepareDecision } from "./exec-review-plan";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";
import { appendManagerLog, readManagerLog } from "./manager-log";
import { parseMessageHead, REVIEW_REQUEST_POINT } from "./manager-message";
import { addRecord, openEscalation } from "./manager-standing-write";
import { readThread } from "./manager-thread";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const plan = () => prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
const packetOf = (id: string) =>
  fs.readFileSync(path.join(e.repoHome, "decisions", id, "packet.md"), "utf8");
const ownerPrompt = (id: string, ts: string, text: string) => {
  fs.mkdirSync(e.repoHome, { recursive: true });
  fs.appendFileSync(
    path.join(e.repoHome, "owner-words.jsonl"),
    `${JSON.stringify({ id, ts, text })}\n`,
  );
};

describe("the last exchange", () => {
  const send = () =>
    appendManagerLog(
      {
        ts: "2026-10-26T00:10:00.000Z",
        repo: e.repoName,
        slug: "feat",
        kind: "manager-send",
        pauseKey: "plan-approval",
      } as never,
      { home: e.repoHome },
    );

  it.each([
    [0, false],
    [3, false],
    [4, true],
  ])("after %i exchanges marks the call final: %s", (n, final) => {
    for (let i = 0; i < n; i++) send();
    expect(plan().state).toBe("started");
    expect(listDecisions(e.repoHome)[0].prep?.finalExchange).toBe(final);
  });
});

describe("the repo brief", () => {
  it("goes into the packet whole, without the charter section", () => {
    const tail = "TAIL-MARKER-OF-A-LONG-BRIEF";
    e.put(
      path.join(e.wt, ".flow", "product.md"),
      `# Brief\n\n${"word ".repeat(1200)}${tail}\n\n## Deciding on my behalf\n\n1. CHARTER-ONLY-LINE\n`,
    );
    const r = plan();
    const packet = packetOf(r.decisionId);
    expect(packet).toContain(tail);
    expect(packet).not.toContain("CHARTER-ONLY-LINE");
  });
});

describe("sibling plans", () => {
  it("skips a finished pipeline and a pipeline of another repo", () => {
    e.addPipeline("done", { phase: "merged" }, planWith(["src/done.ts"]));
    e.addPipeline(
      "other",
      { phase: "implementing", repo: path.join(e.root, "otherrepo") },
      planWith(["src/other.ts"]),
    );
    e.addPipeline("sib", { phase: "implementing" }, planWith(["src/sib.ts"]));
    const dir = path.join(e.repoHome, "decisions", plan().decisionId);
    expect(fs.readdirSync(path.join(dir, "siblings")).sort()).toEqual([
      "sib.plan.md",
    ]);
  });
});

describe("owner prompts at a second call", () => {
  it("shows only the prompts typed after the last decision at the same pause", () => {
    e.seed({
      id: "plan-old",
      state: "finished",
      createdAt: "2026-10-26T00:20:00.000Z",
    });
    e.seed({
      id: "plan-other",
      slug: "elsewhere",
      state: "finished",
      createdAt: "2026-10-26T00:50:00.000Z",
    });
    ownerPrompt("o1", "2026-10-26T00:10:00.000Z", "BEFORE-THE-LAST-CALL");
    ownerPrompt("o2", "2026-10-26T00:30:00.000Z", "AFTER-THE-LAST-CALL");
    const packet = packetOf(plan().decisionId);
    expect(packet).toContain("AFTER-THE-LAST-CALL");
    expect(packet).not.toContain("BEFORE-THE-LAST-CALL");
  });
});

describe("owner prompts while an earlier decision is still running", () => {
  it("shows a prompt no finished decision has seen, not the none label", () => {
    e.seed({
      id: "plan-done",
      state: "finished",
      createdAt: "2026-10-26T00:10:00.000Z",
    });
    e.seed({
      id: "plan-running",
      state: "running",
      createdAt: "2026-10-26T00:20:00.000Z",
    });
    ownerPrompt("o1", "2026-10-26T00:15:00.000Z", "NOT-SEEN-BY-A-VERDICT");
    const packet = packetOf(plan().decisionId);
    expect(packet).toContain("NOT-SEEN-BY-A-VERDICT");
    expect(packet).not.toContain("(none since the last finished decision)");
  });
});

describe("the standing records in the packet", () => {
  it("carries a standing record and leaves an escalation's text out", () => {
    ownerPrompt("o1", "2026-10-26T00:10:00.000Z", "STANDING-TEXT");
    const added = addRecord(
      e.repoHome,
      { kind: "standing", label: "keep it small", ownerPromptId: "o1" },
      new Date("2026-10-26T00:11:00.000Z"),
    );
    expect("error" in added).toBe(false);
    openEscalation(
      e.repoHome,
      { decisionId: "d-x", slug: "feat", text: "ESCALATION-ONLY-TEXT" },
      new Date("2026-10-26T00:12:00.000Z"),
    );

    const packet = packetOf(plan().decisionId);

    expect(packet).toContain("STANDING-TEXT");
    expect(packet).not.toContain("keep it small");
    expect(packet).not.toContain("ESCALATION-ONLY-TEXT");
  });
});

describe("a plan whose only failed check is that no outside review engaged", () => {
  const unengaged = () =>
    e.put(
      path.join(e.wt, ".flow-tmp", "plan-review.md.run.json"),
      JSON.stringify({
        reviewers: [{ model: "Gemini", ran: true, lensesEngaged: 0 }],
      }),
    );

  it("prepares a redirect that carries the one fixed point, with no judge and no spend", () => {
    unengaged();

    const r = plan();

    expect(r).toMatchObject({ state: "finished", action: "redirect" });
    if (r.state !== "finished") throw new Error("not finished");
    const lines = fs.readFileSync(r.messagePath, "utf8").split("\n");
    expect(parseMessageHead(lines[0])).toMatchObject({
      kind: "redirect",
      decisionId: r.decisionId,
      by: "manager",
    });
    expect(lines[2]).toMatch(/^Undo: /);
    expect(lines.slice(4).join("\n")).toBe(
      `Change these points:\n1. ${REVIEW_REQUEST_POINT}`,
    );
    expect(e.spawns).toHaveLength(0);
    expect(e.calls).toHaveLength(0);
    const line = readManagerLog({ repo: e.repoName }, e.repoHome).find(
      (l) => l.kind === "decision",
    )?.decision;
    expect(line).toMatchObject({
      action: "redirect",
      stoppedBy: "screen",
      failedCheck: "cross-model-not-engaged",
      costUsd: 0,
      messageKind: "redirect",
    });
    expect(readThread(e.repoHome, "feat", "plan-approval")).toHaveLength(1);
  });

  it("is refused as today when another check fails with it", () => {
    unengaged();

    const r = prepareDecision(
      { slug: "feat", kind: "plan" },
      e.deps({
        preconditions: {
          fileExists: () => true,
          lineCount: () => 1000,
          lint: () => ["a structural miss"],
        },
      }),
    );

    expect(r).toMatchObject({
      state: "refused",
      failed: "cross-model-not-engaged",
    });
    expect(e.spawns).toHaveLength(0);
  });
});
