import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { computeDecisionHash } from "../flow-plan-review";
import {
  checkPlanPreconditions,
  evidenceAnchorResolves,
  ONE_WAY_ACTION_PATTERNS,
  type PreconditionId,
} from "./exec-review-preconditions";

const BASE_PLAN = `# PRD

# Title

**Goal:** Do the thing for the owner.

## Request vetting

- **Hypothesis:** h
- **Verdict:** adopt-with-conditions: keep it small

## Open Questions

- [x] Q0 — done
  - **Stakes:** user
- [ ] Q1 — resolved
  - **Stakes:** both
  - **Recommended:** yes [confidence: high] [anchor: bin/lib/state.ts:10]
- [ ] Q2 — system only
  - **Stakes:** system
  - **Recommended:** fine [confidence: medium] [anchor: bin/lib/state.ts:11]

## Recommendation

**Proceed** — go.

# Task breakdown

### Task 1: Thing

- **Description:** does a thing.
- **Contract:**
  - **Files:** edit \`bin/lib/state.ts\`.
- **Acceptance criteria:** \`npx vitest run bin/lib/state.test.ts\`

## Test Steps

- [ ] Run \`npx vitest run bin/lib/state.test.ts\` — passes.
`;

function stamp(plan: string): string {
  return `${plan}\n<!-- flow-plan-review-hash: ${computeDecisionHash(plan)} -->\n`;
}

const RUN_OK = JSON.stringify({
  ran: true,
  reviewers: [
    { model: "Gemini 4 Argon (High)", ran: true, lensesEngaged: 7 },
    { model: "Claude Opus 5.5 (High)", ran: false, skipReason: "agy-error" },
  ],
});

const deps = {
  fileExists: () => true,
  lineCount: () => 1000,
  lint: () => [] as string[],
};

const check = (
  planText: string,
  runRecordText: string | null = RUN_OK,
  d: Parameters<typeof checkPlanPreconditions>[1] = deps,
) => checkPlanPreconditions({ planText, runRecordText, worktree: "/wt" }, d);

const failed = (r: ReturnType<typeof check>): PreconditionId | null =>
  r.ok ? null : r.failures[0].failed;

const reasons = (r: ReturnType<typeof check>): string[] =>
  r.ok ? [] : r.failures.map((f) => f.reason);

describe("checkPlanPreconditions", () => {
  it("passes a clean plan", () => {
    expect(check(stamp(BASE_PLAN))).toEqual({
      ok: true,
      settle: [],
      oneWayHits: [],
    });
  });

  it("cross-model-unavailable: no run record, or an unparseable one", () => {
    expect(failed(check(stamp(BASE_PLAN), null))).toBe(
      "cross-model-unavailable",
    );
    expect(failed(check(stamp(BASE_PLAN), "{nope"))).toBe(
      "cross-model-unavailable",
    );
  });

  it("cross-model-not-engaged: only Claude ran, too few lenses, or nothing ran", () => {
    const rec = (r: object[]) => JSON.stringify({ reviewers: r });
    expect(
      failed(
        check(
          stamp(BASE_PLAN),
          rec([{ model: "Claude Opus", ran: true, lensesEngaged: 7 }]),
        ),
      ),
    ).toBe("cross-model-not-engaged");
    expect(
      failed(
        check(
          stamp(BASE_PLAN),
          rec([{ model: "Gemini", ran: true, lensesEngaged: 1 }]),
        ),
      ),
    ).toBe("cross-model-not-engaged");
    expect(
      failed(check(stamp(BASE_PLAN), rec([{ model: "Gemini", ran: false }]))),
    ).toBe("cross-model-not-engaged");
    expect(failed(check(stamp(BASE_PLAN), "{}"))).toBe(
      "cross-model-not-engaged",
    );
  });

  it("cross-model-stale: a missing marker, or a changed reviewed decision", () => {
    expect(failed(check(BASE_PLAN))).toBe("cross-model-stale");
    const stale = stamp(BASE_PLAN).replace("keep it small", "keep it tiny");
    expect(failed(check(stale))).toBe("cross-model-stale");
  });

  it("review notes under the cut list do not read as stale", () => {
    const layout = (stampLine: string, bullet = "drop the legacy exporter") =>
      BASE_PLAN.replace(
        "# Task breakdown",
        `## Cut list\n\n- ${bullet}\n\n### Cross-model review (AGY)\n\n- notes about scope\n\n${stampLine}\n\n# Task breakdown`,
      );
    const h = computeDecisionHash(layout(""));
    const plan = layout(`<!-- flow-plan-review-hash: ${h} -->`);
    expect(check(plan).ok).toBe(true);
    expect(failed(check(plan.replace("legacy exporter", "old exporter")))).toBe(
      "cross-model-stale",
    );
  });

  it("anchor-unresolved: a missing file, or a line past the end", () => {
    const withAnchor = stamp(`${BASE_PLAN}\n[anchor: bin/lib/state.ts:99]\n`);
    expect(
      failed(check(withAnchor, RUN_OK, { ...deps, fileExists: () => false })),
    ).toBe("anchor-unresolved");
    expect(
      failed(check(withAnchor, RUN_OK, { ...deps, lineCount: () => 50 })),
    ).toBe("anchor-unresolved");
    expect(check(withAnchor).ok).toBe(true);
  });

  it("anchor-unresolved: a path that escapes the worktree", () => {
    const esc = stamp(`${BASE_PLAN}\n[anchor: ../outside/secret.txt]\n`);
    expect(failed(check(esc))).toBe("anchor-unresolved");
  });

  it("plan-lint: any lint miss", () => {
    expect(
      failed(
        check(stamp(BASE_PLAN), RUN_OK, { ...deps, lint: () => ["missing X"] }),
      ),
    ).toBe("plan-lint");
  });

  it("needs-user-input: an unchecked question with the escape", () => {
    const plan = BASE_PLAN.replace(
      "- [ ] Q2 — system only",
      "- [ ] Q2 — owner call\n  - **Needs user input:** pick a name",
    );
    expect(failed(check(stamp(plan)))).toBe("needs-user-input");
  });

  it("needs-user-input does not fire on a CHECKED question", () => {
    const plan = BASE_PLAN.replace(
      "- [x] Q0 — done",
      "- [x] Q0 — done\n  - **Needs user input:** answered",
    );
    expect(check(stamp(plan)).ok).toBe(true);
  });

  it("settle: user or both stakes without a high-confidence recommendation are returned, not failed", () => {
    const weak = BASE_PLAN.replace(
      "yes [confidence: high]",
      "yes [confidence: medium]",
    );
    const r = check(stamp(weak));
    expect(r.ok).toBe(true);
    expect(r.ok && r.settle).toHaveLength(1);
    expect(r.ok && r.settle[0]).toContain("both-stakes question");
    expect(r.ok && r.settle[0]).toContain("Q1");
    const user = BASE_PLAN.replace("**Stakes:** system", "**Stakes:** user");
    const u = check(stamp(user));
    expect(u.ok && u.settle[0]).toContain("user-stakes question");
  });

  it("plan-deviates-from-request: non-Proceed, push back, or an unreadable verdict", () => {
    expect(
      failed(
        check(
          stamp(BASE_PLAN.replace("**Proceed** — go.", "**Revise** — no.")),
        ),
      ),
    ).toBe("plan-deviates-from-request");
    expect(
      failed(
        check(
          stamp(
            BASE_PLAN.replace(
              "adopt-with-conditions: keep it small",
              "push back: do something else",
            ),
          ),
        ),
      ),
    ).toBe("plan-deviates-from-request");
    expect(
      failed(
        check(
          stamp(
            BASE_PLAN.replace("adopt-with-conditions: keep it small", "sure"),
          ),
        ),
      ),
    ).toBe("plan-deviates-from-request");
    expect(
      check(
        stamp(
          BASE_PLAN.replace("adopt-with-conditions: keep it small", "adopt"),
        ),
      ).ok,
    ).toBe(true);
  });

  const COMMAND_FORMS = [
    "supabase db reset",
    "prisma migrate reset",
    "supabase migration up --linked",
    "DROP TABLE users",
    "TRUNCATE users",
    "npm publish",
    "vercel deploy",
    "flow deploy to production",
    "flow prod deploy",
    "flow usage-counter reset",
    "flow reset usage-counter",
    "flow shared reset",
    "flow reset shared",
    "flow-merge-guard --record-override",
    "gh pr merge 5",
    "flow-merge-guard merge 5",
    "env -u FLOW_SLUG FLOW_LIVE_EXEC_REVIEW=1 npx vitest run x",
    "flow eval run",
    "npm run eval",
    "flow-claude-headless --max-budget-usd 9",
  ];

  const withAcceptance = (text: string) =>
    BASE_PLAN.replace(
      "`npx vitest run bin/lib/state.test.ts`\n\n## Test",
      `\`npx vitest run bin/lib/state.test.ts\` ${text}\n\n## Test`,
    );

  it("has one command-form fixture per pattern, in table order", () => {
    expect(COMMAND_FORMS).toHaveLength(ONE_WAY_ACTION_PATTERNS.length);
    COMMAND_FORMS.forEach((text, i) => {
      expect(ONE_WAY_ACTION_PATTERNS[i].test(text), text).toBe(true);
    });
  });

  it.each(COMMAND_FORMS)(
    "one-way-action: `%s` in an acceptance line stops the plan",
    (text) => {
      const plan = withAcceptance(`&& \`${text}\``);
      expect(plan).not.toBe(BASE_PLAN);
      const r = check(stamp(plan));
      expect(failed(r)).toBe("one-way-action");
      expect(r.oneWayHits.some((h) => h.where === "command")).toBe(true);
    },
  );

  it("one-way-action: a fenced shell block in a Contract stops the plan", () => {
    const plan = BASE_PLAN.replace(
      "  - **Files:** edit `bin/lib/state.ts`.",
      "  - **Files:** edit `bin/lib/state.ts`.\n  ```sh\n  npm publish\n  ```",
    );
    expect(plan).not.toBe(BASE_PLAN);
    expect(failed(check(stamp(plan)))).toBe("one-way-action");
  });

  it.each([
    "Execute DROP TABLE users.",
    "deploy to production",
    "run npm publish",
  ])("prose `%s` is a prose hit and stops nothing", (text) => {
    const r = check(stamp(withAcceptance(`then ${text}`)));
    expect(r.ok).toBe(true);
    expect(r.oneWayHits.length).toBeGreaterThan(0);
    expect(r.oneWayHits.every((h) => h.where === "prose")).toBe(true);
  });

  it.each(["change the billing plan", "subscription page", "purchase flow"])(
    "`%s` is no longer a hit",
    (text) => {
      const r = check(stamp(withAcceptance(`then ${text}`)));
      expect(r).toMatchObject({ ok: true, oneWayHits: [] });
    },
  );

  it("one-way-action: in a Contract block or a Test Step", () => {
    const inContract = BASE_PLAN.replace(
      "edit `bin/lib/state.ts`.",
      "edit state; `npm publish`.",
    );
    expect(inContract).not.toBe(BASE_PLAN);
    expect(failed(check(stamp(inContract)))).toBe("one-way-action");
    const inStep = BASE_PLAN.replace("— passes.", "— then `gh pr merge`.");
    expect(failed(check(stamp(inStep)))).toBe("one-way-action");
  });

  it("one-way-action: prose in a task Description is not scanned", () => {
    const desc = BASE_PLAN.replace(
      "does a thing.",
      "never run gh pr merge here.",
    );
    expect(check(stamp(desc)).ok).toBe(true);
  });

  it("keeps a broad one-way pattern table", () => {
    expect(ONE_WAY_ACTION_PATTERNS.length).toBeGreaterThan(10);
  });

  it("one-way-action: indented Test Step sub-bullets and multi-line acceptance", () => {
    const indented = BASE_PLAN.replace(
      "— passes.",
      "— passes.\n  - [ ] `gh pr merge`",
    );
    expect(failed(check(stamp(indented)))).toBe("one-way-action");
  });

  it("anchor-unresolved: absolute out-of-worktree and directory anchors", () => {
    const abs = BASE_PLAN.replace(
      "[anchor: bin/lib/state.ts:10]",
      "[anchor: /etc/hosts.allow:1]",
    );
    expect(abs).not.toBe(BASE_PLAN);
    expect(failed(check(stamp(abs)))).toBe("anchor-unresolved");
    const dir = {
      ...deps,
      lineCount: () => {
        throw new Error("EISDIR");
      },
    };
    expect(failed(check(stamp(BASE_PLAN), RUN_OK, dir))).toBe(
      "anchor-unresolved",
    );
  });
});

describe("checkPlanPreconditions: every failure at once", () => {
  const swap = (plan: string, from: string, to: string) => {
    expect(plan).toContain(from);
    return plan.replace(from, to);
  };
  const lintMiss = { ...deps, lint: () => ["missing X"] };

  it("lists a stale review, a lint miss and a scope change in code order", () => {
    const plan = swap(
      stamp(BASE_PLAN),
      "**Proceed** — go.",
      "**Reconsider scope** — narrower.",
    ).replace("keep it small", "keep it tiny");
    const r = check(plan, RUN_OK, lintMiss);
    expect(reasons(r)).toEqual([
      "review-stale",
      "plan-checker",
      "fit-scope-change",
    ]);
    expect(r.ok || r.failures.map((f) => f.failed)).toEqual([
      "cross-model-stale",
      "plan-lint",
      "plan-deviates-from-request",
    ]);
  });

  it("push back yields fit-push-back alone, whatever the recommendation", () => {
    const plan = swap(
      swap(BASE_PLAN, "**Proceed** — go.", "**Reject — do nothing** — no."),
      "adopt-with-conditions: keep it small",
      "push back: do something else",
    );
    const r = check(stamp(plan));
    expect(reasons(r)).toEqual(["fit-push-back"]);
    const quotes = r.ok ? [] : r.failures[0].quotes;
    expect(quotes.join("\n")).toContain("Reject — do nothing");
    expect(quotes.join("\n")).toContain("Request-vetting verdict: push back");
  });

  it("Reconsider scope with no vetting verdict lists the scope change and the missing part", () => {
    const plan = swap(
      swap(BASE_PLAN, "**Proceed** — go.", "**Reconsider scope** — wider."),
      "adopt-with-conditions: keep it small",
      "sure",
    );
    expect(reasons(check(stamp(plan)))).toEqual([
      "fit-scope-change",
      "fit-missing-section",
    ]);
  });

  it("Defer and any other verdict word are fit-not-build", () => {
    for (const word of ["Defer", "Revise"]) {
      const plan = swap(BASE_PLAN, "**Proceed** — go.", `**${word}** — later.`);
      expect(reasons(check(stamp(plan)))).toEqual(["fit-not-build"]);
    }
  });

  it("a missing recommendation or leading verdict is fit-missing-section", () => {
    const none = swap(BASE_PLAN, "## Recommendation", "## Notes");
    expect(reasons(check(stamp(none)))).toEqual(["fit-missing-section"]);
    const bare = swap(BASE_PLAN, "**Proceed** — go.", "go ahead.");
    expect(reasons(check(stamp(bare)))).toEqual(["fit-missing-section"]);
  });

  it("an unstamped plan gets its own detail", () => {
    const r = check(BASE_PLAN);
    expect(reasons(r)).toEqual(["review-unstamped"]);
    expect(!r.ok && r.failures[0].detail).toBe(
      "the plan has no flow-plan-review-hash stamp",
    );
    expect(!r.ok && r.failures[0].failed).toBe("cross-model-stale");
  });

  it("splits review failures: missing, unreadable and not counted", () => {
    expect(reasons(check(stamp(BASE_PLAN), null))).toEqual(["review-missing"]);
    expect(reasons(check(stamp(BASE_PLAN), "{nope"))).toEqual([
      "review-record-unreadable",
    ]);
    expect(reasons(check(stamp(BASE_PLAN), "{}"))).toEqual([
      "review-not-counted",
    ]);
  });

  it("a quota-limited outside reviewer is review-quota, with its reset text quoted", () => {
    const rec = JSON.stringify({
      reviewers: [
        {
          model: "Gemini 4 Carbon",
          ran: false,
          skipReason: "agy-error",
          stderrTail: "Third-party quota reached. Resets in 3h 20m",
        },
        { model: "claude-opus", ran: true, lensesEngaged: 7 },
      ],
    });
    const r = check(stamp(BASE_PLAN), rec);
    expect(reasons(r)).toEqual(["review-quota"]);
    expect(!r.ok && r.failures[0].quotes).toContain("Resets in 3h 20m");
  });

  it("a quota failure recorded under a Claude fallback entry is review-quota", () => {
    const rec = JSON.stringify({
      reviewers: [
        {
          model: "claude-opus",
          ran: false,
          fallbackFrom: {
            skipReason: "agy-error",
            failureClass: "quota-exhausted",
          },
        },
      ],
    });
    expect(reasons(check(stamp(BASE_PLAN), rec))).toEqual(["review-quota"]);
  });

  it("a skip reason for a missing, signed-out or disabled outside model is review-cannot-run", () => {
    for (const skipReason of [
      "agy-not-found",
      "agy-not-authenticated",
      "agy-model-unavailable",
      "plan-review-disabled",
    ]) {
      const top = JSON.stringify({ skipReason, reviewers: [] });
      expect(reasons(check(stamp(BASE_PLAN), top))).toEqual([
        "review-cannot-run",
      ]);
    }
    const nested = JSON.stringify({
      reviewers: [{ model: "Gemini", ran: false, skipReason: "agy-not-found" }],
    });
    expect(reasons(check(stamp(BASE_PLAN), nested))).toEqual([
      "review-cannot-run",
    ]);
  });

  it("collects every bad citation, lint miss, owner question and one-way line", () => {
    const plan = BASE_PLAN.replace(
      "- [ ] Q2 — system only",
      "- [ ] Q2 — owner call\n  - **Needs user input:** pick a name\n  - **Stakes:** user\n- [ ] Q3 — another\n  - **Needs user input:** pick a color",
    )
      .replace(
        "**Proceed** — go.",
        "**Proceed** — go. [anchor: a/one.ts:5] [anchor: a/two.ts:6]",
      )
      .replace("edit state; ", "")
      .replace(
        "`bin/lib/state.ts`.",
        "`bin/lib/state.ts`; `npm publish` and `gh pr merge 5`.",
      );
    const r = check(stamp(plan), RUN_OK, {
      ...deps,
      fileExists: () => false,
      lint: () => ["miss one", "miss two"],
    });
    expect(reasons(r)).toEqual([
      "bad-citation",
      "plan-checker",
      "owner-question",
      "one-way-step",
    ]);
    const byReason = (reason: string) =>
      (!r.ok && r.failures.find((f) => f.reason === reason)?.quotes) || [];
    expect(byReason("bad-citation").length).toBeGreaterThanOrEqual(2);
    expect(byReason("plan-checker")).toEqual(["miss one", "miss two"]);
    expect(byReason("owner-question")).toHaveLength(2);
    expect(byReason("owner-question")[1]).toContain("pick a color");
    expect(byReason("one-way-step").length).toBeGreaterThanOrEqual(1);
  });
});

describe("evidenceAnchorResolves", () => {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "evid-"));
  fs.mkdirSync(path.join(wt, "bin"));
  fs.mkdirSync(path.join(wt, "src.d"));
  fs.mkdirSync(path.join(wt, ".flow-tmp"));
  fs.writeFileSync(path.join(wt, "bin", "flow"), "a\nb\nc\n");
  fs.writeFileSync(path.join(wt, "bin", "x.ts"), "a\nb\nc\n");
  fs.writeFileSync(path.join(wt, ".flow-tmp", "plan.md"), "a\nb\n");
  const ok = (e: string[]) => evidenceAnchorResolves(e, wt);

  it("defers on an owner quote alone", () => {
    expect(ok(['user: "ship it"'])).toBe(false);
  });

  it("rejects paths outside the worktree", () => {
    expect(ok(["../x.ts:1"])).toBe(false);
    expect(ok(["/etc/hosts.txt:1"])).toBe(false);
  });

  it("rejects pipeline scratch under .flow-tmp", () => {
    expect(ok([".flow-tmp/plan.md:1"])).toBe(false);
  });

  it("rejects a directory anchor", () => {
    expect(ok(["src.d"])).toBe(false);
    expect(ok(["bin/"])).toBe(false);
  });

  it("resolves an extensionless real file", () => {
    expect(ok(["bin/flow:1"])).toBe(true);
  });

  it("resolves a backticked comma list and adjacent: forms", () => {
    expect(ok(["`nope/a.ts:1`, `bin/x.ts:2`"])).toBe(true);
    expect(ok(["adjacent: `bin/x.ts:2`"])).toBe(true);
  });

  it("rejects a line past the end of the file", () => {
    expect(ok(["bin/x.ts:99"])).toBe(false);
  });

  it("resolves a path under an also directory or file, and still rejects one outside both", () => {
    const extra = fs.mkdtempSync(path.join(os.tmpdir(), "also-"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
    fs.writeFileSync(path.join(extra, "plan.md"), "a\nb\n");
    fs.writeFileSync(path.join(outside, "plan.md"), "a\nb\n");
    const one = path.join(outside, "one.md");
    fs.writeFileSync(one, "a\n");
    const at = (e: string[], also: string[]) =>
      evidenceAnchorResolves(e, wt, {}, also);
    expect(at([`${extra}/plan.md:2`], [extra])).toBe(true);
    expect(at([`${extra}/plan.md:2`], [])).toBe(false);
    expect(at([`${outside}/plan.md:1`], [extra])).toBe(false);
    expect(at([`${one}:1`], [one])).toBe(true);
    expect(at([`${extra}/plan.md:9`], [extra])).toBe(false);
  });
});
