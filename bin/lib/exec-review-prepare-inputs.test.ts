import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listDecisions } from "./decision-store";
import { prepareDecision } from "./exec-review-plan";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";
import { appendManagerLog } from "./manager-log";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const plan = () =>
  prepareDecision({ slug: "feat", kind: "plan", watch: false }, e.deps());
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
