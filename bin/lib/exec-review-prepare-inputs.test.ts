import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listDecisions } from "./decision-store";
import { prepareDecision } from "./exec-review-plan";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";
import { appendManagerLog, readManagerLog } from "./manager-log";
import { parseMessageHead, REVIEW_REQUEST_POINT } from "./manager-message";
import { addRecord, openEscalation } from "./manager-standing-write";
import { appendThread, readThread } from "./manager-thread";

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

  it("sends one combined redirect when another mechanical check fails with it", () => {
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

    expect(r).toMatchObject({ state: "finished", action: "redirect" });
    if (r.state !== "finished") throw new Error("not finished");
    const body = fs.readFileSync(r.messagePath, "utf8");
    expect(body).toContain(REVIEW_REQUEST_POINT);
    expect(body).toContain("a structural miss");
    expect(e.spawns).toHaveLength(0);
  });

  it("escalates the full list when a failure only the owner can settle rides along", () => {
    unengaged();
    e.addPipeline(
      "feat",
      {},
      planWith(["src/feat.ts"], {
        extra:
          "## Open Questions\n\n- [ ] Which name?\n  - **Needs user input:** yes\n\n",
      }),
    );
    unengaged();

    const r = plan();

    expect(r).toMatchObject({
      state: "refused",
      failed: "cross-model-not-engaged",
    });
    const text = escalationOf(r.decisionId);
    expect(text).toContain("The outside review did not count");
    expect(text).toContain("The plan asks you a question");
    expect(text).toContain("Which name?");
    expect(text).toContain("Every other check passed.");
    expect(text).not.toContain("fix what is named above");
  });
});

const escalationOf = (id: string) =>
  fs.readFileSync(
    path.join(e.repoHome, "decisions", id, "escalation.md"),
    "utf8",
  );
const STALE = "0".repeat(64);
const redirectLine = () =>
  readManagerLog({ repo: e.repoName }, e.repoHome)
    .filter((l) => l.kind === "decision")
    .map((l) => l.decision);

describe("a plan whose review is missing or stale", () => {
  it("sends the review redirect for a stale review alone, with no spawn", () => {
    e.addPipeline("feat", {}, planWith(["src/feat.ts"], { hash: STALE }));

    const r = plan();

    expect(r).toMatchObject({ state: "finished", action: "redirect" });
    expect(e.spawns).toHaveLength(0);
    expect(redirectLine()[0]).toMatchObject({
      action: "redirect",
      failedCheck: "cross-model-stale",
      stoppedBy: "screen",
      costUsd: 0,
    });
    const meta = listDecisions(e.repoHome)[0];
    expect(meta.prep?.ownerNote).toBe(
      "Sent back to feat automatically: rerun its outside review.",
    );
  });

  it("sends the review redirect when the review record is missing", () => {
    fs.rmSync(path.join(e.wt, ".flow-tmp", "plan-review.md.run.json"));

    const r = plan();

    expect(r).toMatchObject({ state: "finished", action: "redirect" });
    expect(redirectLine()[0]).toMatchObject({
      failedCheck: "cross-model-unavailable",
    });
  });

  it("names every fix in one redirect and one plain-words owner note for a stale review plus a lint miss", () => {
    e.addPipeline("feat", {}, planWith(["src/feat.ts"], { hash: STALE }));

    const r = prepareDecision(
      { slug: "feat", kind: "plan" },
      e.deps({
        preconditions: {
          fileExists: () => true,
          lineCount: () => 1000,
          lint: () => ["task 1 has no acceptance"],
        },
      }),
    );

    expect(r).toMatchObject({ state: "finished", action: "redirect" });
    if (r.state !== "finished") throw new Error("not finished");
    const body = fs.readFileSync(r.messagePath, "utf8");
    expect(body).toContain(REVIEW_REQUEST_POINT);
    expect(body).toContain("task 1 has no acceptance");
    const note = listDecisions(e.repoHome)[0].prep?.ownerNote ?? "";
    expect(note).toBe(
      "Sent back to feat automatically: rerun its outside review and fix what its plan checker reported.",
    );
    expect(note).not.toMatch(/[/\\]/);
  });

  it("escalates a second mechanical failure before the owner replies, and says it was sent back once", () => {
    e.addPipeline("feat", {}, planWith(["src/feat.ts"], { hash: STALE }));
    expect(plan()).toMatchObject({ state: "finished", action: "redirect" });
    appendThread(e.repoHome, "feat", "plan-approval", {
      ts: "2099-01-01T00:00:00.000Z",
      from: "pipeline",
      text: "re-planned, pausing again",
    });

    const second = plan();

    expect(second).toMatchObject({
      state: "refused",
      failed: "cross-model-stale",
    });
    const text = escalationOf(second.decisionId);
    expect(text).toContain("Already sent back once; it failed again.");
    expect(text.split("\n")[2]).toMatch(/^No default/);
    expect(text).toContain("ok feat");
    expect(text).toContain("skips the outside review");
  });

  it("an owner line that names the pipeline in a question does not re-arm the redirect", () => {
    e.addPipeline("feat", {}, planWith(["src/feat.ts"], { hash: STALE }));
    expect(plan()).toMatchObject({ state: "finished" });
    ownerPrompt("o1", "2099-01-01T00:00:00.000Z", "what is feat doing");

    expect(plan()).toMatchObject({ state: "refused" });
  });

  it("an owner line that answers the pipeline re-arms the redirect", () => {
    e.addPipeline("feat", {}, planWith(["src/feat.ts"], { hash: STALE }));
    expect(plan()).toMatchObject({ state: "finished" });
    ownerPrompt("o1", "2099-01-01T00:00:00.000Z", "feat: carry on");

    expect(plan()).toMatchObject({ state: "finished", action: "redirect" });
  });
});

describe("a review that cannot run", () => {
  const record = (reviewer: object) =>
    e.put(
      path.join(e.wt, ".flow-tmp", "plan-review.md.run.json"),
      JSON.stringify({ reviewers: [reviewer] }),
    );

  it("escalates and says it cannot run on this machine when the outside model is missing", () => {
    record({ model: "Gemini", ran: false, skipReason: "agy-not-found" });

    const r = plan();

    expect(r).toMatchObject({ state: "refused" });
    expect(e.spawns).toHaveLength(0);
    const text = escalationOf(r.decisionId);
    expect(text).toContain("The outside review cannot run on this machine");
    expect(text.split("\n")[2]).toMatch(/^No default/);
  });

  it("escalates and says it works again after the reset when the quota is spent", () => {
    record({
      model: "Gemini",
      ran: false,
      skipReason: "agy-error",
      stderrTail: "Third-party quota reached. Resets in 2h",
    });

    const r = plan();

    expect(r).toMatchObject({ state: "refused" });
    const text = escalationOf(r.decisionId);
    expect(text).toContain("The outside review cannot run right now");
    expect(text).toContain("after the quota resets");
    expect(text).toContain("> Resets in 2h");
  });
});

describe("a plan with a stale review and a scope change", () => {
  it("escalates with both listed and a default redirect that carries both", () => {
    e.addPipeline(
      "feat",
      {},
      planWith(["src/feat.ts"], {
        hash: STALE,
        rec: "**Reconsider scope** — narrower.",
      }),
    );

    const r = plan();

    expect(r).toMatchObject({ state: "refused" });
    expect(e.spawns).toHaveLength(0);
    const text = escalationOf(r.decisionId);
    const head = text.split("\n").slice(0, 3).join("\n");
    expect(head).toContain("The plan's decisions no longer match its review");
    expect(head).toContain("The plan recommends changing what you asked");
    expect(head).toContain("Suggested default (your call): feat: ");
    expect(head).toContain("cross-model plan review");
    expect(head).toContain("restate the recommendation as Proceed");
    expect(text).toContain("> **Reconsider scope** — narrower.");
  });
});

describe("a plan stopped only by an owner-ruling fit failure", () => {
  const scopePlan = () =>
    e.addPipeline(
      "feat",
      {},
      planWith(["src/feat.ts"], { rec: "**Reconsider scope** — narrower." }),
    );
  const spend = () =>
    appendManagerLog(
      {
        ts: "2026-10-26T00:20:00.000Z",
        kind: "decision",
        repo: e.repoName,
        slug: "other",
        decision: { decisionId: "d-spent", costUsd: 50 } as never,
      },
      { home: e.repoHome },
    );
  const budgetDeps = () =>
    e.deps({ readConfig: () => ({ manager: { dailyBudgetUsd: 1 } }) });

  it("starts the judge as advice only, with the failure kept on the decision", () => {
    scopePlan();

    const r = plan();

    expect(r.state).toBe("started");
    expect(e.spawns).toHaveLength(1);
    expect(
      listDecisions(e.repoHome)[0].prep?.advisory?.failures.map(
        (f) => f.reason,
      ),
    ).toEqual(["fit-scope-change"]);
  });

  it("falls back to the fixed fit text and says the judge could not run when the daily budget is spent", () => {
    scopePlan();
    spend();

    const r = prepareDecision({ slug: "feat", kind: "plan" }, budgetDeps());

    expect(r).toMatchObject({ state: "refused", failed: "budget-reached" });
    expect(e.spawns).toHaveLength(0);
    const text = escalationOf(r.decisionId);
    expect(text).toContain("The judge could not run as advice");
    expect(text).toContain(
      "Nothing was sent to the pipeline and nothing was spent.",
    );
    expect(text).toContain("> **Reconsider scope** — narrower.");
    expect(text).toContain("The plan recommends changing what you asked");
  });

  it("falls back the same way at the commitment limit", () => {
    scopePlan();
    appendManagerLog(
      {
        ts: "2026-10-25T00:00:00.000Z",
        kind: "launch",
        repo: e.repoName,
        slug: "other",
      },
      { home: e.repoHome },
    );

    const r = prepareDecision(
      { slug: "feat", kind: "plan" },
      e.deps({ readConfig: () => ({ manager: { maxCommitments: 1 } }) }),
    );

    expect(r).toMatchObject({ state: "refused", failed: "commitment-limit" });
    expect(escalationOf(r.decisionId)).toContain(
      "The judge could not run as advice",
    );
  });

  it("keeps the plain budget refusal when the screen finds more than a fit failure", () => {
    e.addPipeline(
      "feat",
      {},
      planWith(["src/feat.ts"], {
        rec: "**Reconsider scope** — narrower.",
        hash: STALE,
      }),
    );
    spend();

    const r = prepareDecision({ slug: "feat", kind: "plan" }, budgetDeps());

    expect(r).toMatchObject({ state: "refused", failed: "budget-reached" });
    expect(
      fs.existsSync(
        path.join(e.repoHome, "decisions", r.decisionId, "escalation.md"),
      ),
    ).toBe(false);
  });
});

describe("a plan missing only its recommendation verdict", () => {
  it("takes the free automatic redirect and starts no judge", () => {
    e.addPipeline("feat", {}, planWith(["src/feat.ts"], { rec: "go ahead." }));

    const r = plan();

    expect(r).toMatchObject({ state: "finished", action: "redirect" });
    expect(e.spawns).toHaveLength(0);
    if (r.state !== "finished") throw new Error("not finished");
    expect(fs.readFileSync(r.messagePath, "utf8")).toContain(
      "Add a `## Recommendation` section",
    );
  });
});
