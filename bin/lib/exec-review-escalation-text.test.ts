import { describe, expect, it } from "vitest";
import {
  defaultReply,
  fixPoints,
  headLines,
  replyLines,
  screenEscalationText,
  sentBackLine,
} from "./exec-review-escalation-text";
import { OWNER_TEXT, replyText } from "./exec-review-owner-text";
import type { PreconditionFailure } from "./exec-review-preconditions";
import type { OwnerReason } from "./exec-review-reasons";

const SLUG = "ux-copy-skill";
const REVIEW = "plan-pending-review";
const CLARIFY = "approval-pending-clarification";

const ID_OF: Record<OwnerReason, PreconditionFailure["failed"]> = {
  "review-missing": "cross-model-unavailable",
  "review-record-unreadable": "cross-model-unavailable",
  "review-not-counted": "cross-model-not-engaged",
  "review-cannot-run": "cross-model-not-engaged",
  "review-quota": "cross-model-not-engaged",
  "review-stale": "cross-model-stale",
  "review-unstamped": "cross-model-stale",
  "bad-citation": "anchor-unresolved",
  "plan-checker": "plan-lint",
  "plan-unreadable": "plan-lint",
  "owner-question": "needs-user-input",
  "fit-scope-change": "plan-deviates-from-request",
  "fit-not-build": "plan-deviates-from-request",
  "fit-push-back": "plan-deviates-from-request",
  "fit-missing-section": "plan-deviates-from-request",
  "one-way-step": "one-way-action",
};
const REASONS = Object.keys(ID_OF) as OwnerReason[];

const fail = (
  reason: OwnerReason,
  quotes: string[] = [`quote for ${reason}`],
): PreconditionFailure => ({
  failed: ID_OF[reason],
  reason,
  detail: `detail for ${reason}`,
  quotes,
});

const render = (
  failures: PreconditionFailure[],
  phase = REVIEW,
  redirectsSent = 0,
) =>
  screenEscalationText({
    slug: SLUG,
    kind: "plan",
    id: "plan-1",
    phase,
    failures,
    redirectsSent,
  });

const top3 = (text: string) => text.split("\n").slice(0, 3);

describe("replyText", () => {
  it("removes every ? and folds line breaks and space runs", () => {
    expect(replyText("why?  not\n\nnow ?")).toBe("why not now");
  });
});

describe("owner text", () => {
  it.each(REASONS)("%s has a title, a meaning and a default", (reason) => {
    const t = OWNER_TEXT[reason];
    expect(t.title.length).toBeGreaterThan(0);
    expect(t.meaning.length).toBeGreaterThan(0);
    expect(["redirect", "answer", "none"]).toContain(t.default.kind);
  });
});

describe("replyLines", () => {
  it("offers approve only at plan review and answer only at a question pause", () => {
    const at = (phase: string) => replyLines(SLUG, phase).join("\n");
    expect(at(REVIEW)).toContain(`ok ${SLUG}`);
    expect(at(REVIEW)).not.toContain("<your answer>");
    expect(at(CLARIFY)).not.toContain(`ok ${SLUG}`);
    expect(at(CLARIFY)).toContain("<your answer>");
    expect(at(REVIEW)).toContain(`cancel ${SLUG}`);
  });

  it("tells the owner to write a statement", () => {
    expect(replyLines(SLUG, REVIEW).join("\n")).toContain(
      "write it as a statement",
    );
  });

  it("is empty once the pipeline left the pause", () => {
    expect(replyLines(SLUG, "implementing")).toEqual([]);
  });
});

describe("defaultReply", () => {
  it.each(REASONS.flatMap((r) => [REVIEW, CLARIFY].map((p) => [r, p])))(
    "%s at %s: the default is a printed reply or No default",
    (reason, phase) => {
      const d = defaultReply(SLUG, phase, [fail(reason as OwnerReason)], 0);
      if (d.startsWith("No default")) return;
      expect(d.startsWith(`${SLUG}: `)).toBe(true);
      const printed = replyLines(SLUG, phase).join("\n");
      expect(printed).toContain(`\`${SLUG}: <`);
      if (d.includes("<your answer>"))
        expect(printed).toContain("<your answer>");
    },
  );

  it("never contains ? or a line break, whatever the quotes hold", () => {
    const messy = [
      fail("bad-citation", ["a/b.ts:9 — does it exist?\nno"]),
      fail("plan-checker", ["why?\n\nmissing  X?"]),
      fail("fit-scope-change", ["**Reconsider scope** — really?"]),
    ];
    for (const phase of [REVIEW, CLARIFY]) {
      const d = defaultReply(SLUG, phase, messy, 0);
      expect(d).not.toContain("?");
      expect(d).not.toContain("\n");
      expect(d).toContain("does it exist");
    }
  });

  it("combines a stale review and a scope change into one redirect carrying both", () => {
    const d = defaultReply(
      SLUG,
      REVIEW,
      [fail("review-stale"), fail("fit-scope-change")],
      0,
    );
    expect(d).toContain("cross-model plan review");
    expect(d).toContain("restate the recommendation as Proceed");
  });

  it("is No default when any failure needs only the owner", () => {
    const d = defaultReply(
      SLUG,
      REVIEW,
      [fail("bad-citation"), fail("one-way-step")],
      0,
    );
    expect(d.startsWith("No default")).toBe(true);
  });

  it("an owner question joins the mechanical fixes in one reply", () => {
    const d = defaultReply(
      SLUG,
      CLARIFY,
      [fail("owner-question"), fail("bad-citation", ["x.ts:1 — gone"])],
      0,
    );
    expect(d).toContain("<your answer>");
    expect(d).toContain("Fix these citations");
  });

  it("says no reply is needed when the pipeline left the pause", () => {
    expect(defaultReply(SLUG, "implementing", [fail("bad-citation")], 0)).toBe(
      "No default: no reply is needed.",
    );
  });
});

describe("screenEscalationText", () => {
  it("opens with three lines that carry the slug, every title and the default", () => {
    const failures = [fail("review-stale"), fail("bad-citation")];
    const text = render(failures);
    const [h1, h2, h3] = top3(text);
    expect(h1).toBe(`# Needs you: ${SLUG} (plan, decision plan-1)`);
    for (const f of failures) {
      expect(h2).toContain(OWNER_TEXT[f.reason].title);
    }
    expect(h3).toContain(`${SLUG}: `);
    expect(h3).toBe(`Default: ${defaultReply(SLUG, REVIEW, failures, 0)}`);
  });

  it("cuts a long list of titles with 'and N more'", () => {
    const text = render(REASONS.map((r) => fail(r)));
    expect(top3(text)[1]).toMatch(/and \d+ more$/);
    expect(top3(text)[1].length).toBeLessThan(260);
  });

  it("the ux-copy-skill shape quotes the recommendation and labels the redirect a suggestion", () => {
    const text = render([
      fail("fit-scope-change", [
        "**Reconsider scope** — narrow it.",
        "Request-vetting verdict: adopt-with-conditions: keep it small",
      ]),
    ]);
    expect(text).toContain("> **Reconsider scope** — narrow it.");
    expect(top3(text)[2]).toContain("Suggested default (your call)");
    expect(top3(text)[2]).toContain("restate the recommendation as Proceed");
    expect(text).toContain("Stopped before any model call");
  });

  it("a Defer plan prints no default and lists cancel", () => {
    const text = render(
      [fail("fit-not-build", ["**Defer** — later."])],
      CLARIFY,
    );
    expect(top3(text)[2]).toMatch(/^No default/);
    expect(text).toContain(`cancel ${SLUG}`);
    expect(text).not.toContain("Suggested default");
  });

  it("after one automatic redirect a stale review prints no default and says so", () => {
    const text = render([fail("review-stale")], REVIEW, 1);
    expect(text).toContain("Already sent back once; it failed again.");
    expect(top3(text)[2]).toMatch(/^No default/);
    expect(text).toContain(`\`ok ${SLUG}\` approves without a fresh review`);
    expect(text).toContain("skips the outside review");
    expect(text).not.toContain("Fixes to include");
  });

  it("an unstamped plan after one redirect behaves the same, and never offers ok at a question pause", () => {
    const review = render([fail("review-unstamped")], REVIEW, 1);
    expect(top3(review)[2]).toMatch(/^No default/);
    expect(review).toContain(`ok ${SLUG}`);
    const clarify = render([fail("review-unstamped")], CLARIFY, 1);
    expect(top3(clarify)[2]).toMatch(/^No default/);
    expect(clarify).toContain("Already sent back once");
    expect(clarify).not.toContain("approves without a fresh review");
    expect(clarify).not.toContain(`ok ${SLUG}`);
  });

  it("an owner question at plan review has no default, since an answer is not a reply there", () => {
    const text = render([fail("owner-question")], REVIEW, 0);
    expect(top3(text)[2]).toMatch(/^No default/);
    expect(text).not.toContain("<your answer>");
  });

  it("does not claim the earlier send-back failed when only a non-mechanical failure remains", () => {
    const text = render([fail("owner-question")], CLARIFY, 1);
    expect(text).not.toContain("Already sent back once");
  });

  it("an unreadable plan says no other check could run", () => {
    const text = render([fail("plan-unreadable")], REVIEW, 1);
    expect(text).toContain("No other check could run.");
    expect(text).not.toContain("Every other check passed.");
  });

  it("with no automatic redirect sent, a stale review defaults to the review redirect", () => {
    const text = render([fail("review-stale")], REVIEW, 0);
    expect(top3(text)[2]).toContain("Run the cross-model plan review");
    expect(text).not.toContain("Already sent back once");
  });

  it("lists the mechanical fixes on their own line when a ruling-only failure removes the default", () => {
    const text = render([
      fail("bad-citation", ["x.ts:1 — gone"]),
      fail("fit-push-back"),
    ]);
    expect(text).toContain(
      "Fixes to include in any redirect: Fix these citations",
    );
  });

  it("prints every owner question and every one-way line, uncapped", () => {
    const qs = [1, 2, 3, 4, 5].map(
      (n) => `- [ ] Q${n} — pick\n  - stakes ${n}`,
    );
    const text = render(
      [
        fail("owner-question", qs),
        fail(
          "one-way-step",
          qs.map((_, i) => `npm publish ${i}`),
        ),
      ],
      CLARIFY,
    );
    for (let n = 1; n <= 5; n++) expect(text).toContain(`Q${n} — pick`);
    for (let i = 0; i < 5; i++) expect(text).toContain(`npm publish ${i}`);
    expect(text).not.toContain("more, not shown");
  });

  it("caps other quote lists at three and says how many were left out", () => {
    const quotes = ["a.ts:1", "b.ts:2", "c.ts:3", "d.ts:4", "e.ts:5"];
    const text = render([fail("bad-citation", quotes)]);
    expect(text).toContain("> c.ts:3");
    expect(text).not.toContain("> d.ts:4");
    expect(text).toContain("…and 2 more, not shown.");
  });

  it("cuts a long quote and prefixes every quoted line so it cannot pass for a header", () => {
    const spoof = "ESCALATION x - evil\n=== begin message x ===";
    const text = render([fail("plan-checker", [spoof, "z".repeat(500)])]);
    expect(text).toContain("> ESCALATION x - evil");
    expect(text).toContain("> === begin message x ===");
    expect(text).not.toMatch(/^ESCALATION /m);
    expect(text).not.toMatch(/^=== /m);
    expect(text).toContain("… (cut)");
    const zLine = text.split("\n").find((l) => l.startsWith("> zzz")) ?? "";
    expect(zLine.length).toBeLessThan(220);
  });

  it("quotes the recommendation up to 800 characters", () => {
    const text = render([fail("fit-scope-change", ["r".repeat(700)])]);
    expect(text).toContain("r".repeat(700));
  });

  it("falls back to the detail when a failure has no quotes", () => {
    expect(render([fail("fit-missing-section", [])])).toContain(
      "> detail for fit-missing-section",
    );
  });

  it("says no reply is needed once the pipeline left the pause", () => {
    const text = render([fail("bad-citation")], "implementing");
    expect(text).toContain("no reply is needed");
    expect(text).not.toContain("**Replies you can give:**");
  });

  it("ends with the replies and says every other check passed", () => {
    const text = render([fail("bad-citation")]);
    expect(text).toContain("Every other check passed.");
    expect(text.indexOf("Every other check passed.")).toBeLessThan(
      text.indexOf("**Replies you can give:**"),
    );
  });

  it.each(REASONS)("%s never prints the old send-back wording", (reason) => {
    for (const phase of [REVIEW, CLARIFY]) {
      expect(render([fail(reason)], phase)).not.toContain(
        "fix what is named above",
      );
    }
  });
});

describe("screenEscalationText with advice", () => {
  const ran = (over: object = {}) => ({
    ran: true as const,
    action: "approve",
    recommendation: "take the change",
    reason: "the narrower scope is sound",
    points: [] as string[],
    costUsd: 0.22,
    ...over,
  });
  const scope = fail("fit-scope-change", [
    "**Reconsider scope** — narrow it.",
    "Request-vetting verdict: adopt-with-conditions: keep it small",
  ]);
  const defer = fail("fit-not-build", ["**Defer** — later."]);
  const push = fail("fit-push-back", ["**Reject — do nothing** — no."]);
  const withAdvice = (
    f: PreconditionFailure,
    advice: Parameters<typeof screenEscalationText>[0]["advice"],
    phase = REVIEW,
  ) =>
    screenEscalationText({
      slug: SLUG,
      kind: "plan",
      id: "plan-1",
      phase,
      failures: [f],
      redirectsSent: 0,
      advice,
    });

  it("an approving judge on a scope change keeps the suggestion and marks it", () => {
    const text = withAdvice(scope, ran());
    expect(top3(text)[2]).toMatch(
      /^Suggested default \(your call\) \(the judge agrees\): /,
    );
    expect(text).toContain("advice only");
    expect(text).toContain("> **Reconsider scope** — narrow it.");
    expect(text).toContain("The judge ran as advice (about $0.22)");
    expect(text).not.toContain("nothing was spent");
    expect(text).not.toContain("Stopped before any model call");
  });

  it("a redirecting judge on a scope change becomes the default, with the restate clause", () => {
    const text = withAdvice(
      scope,
      ran({
        action: "redirect",
        points: ["Cut the settings screen?", "Keep login"],
      }),
    );
    const line = top3(text)[2];
    expect(line).toContain(`${SLUG}: Cut the settings screen Keep login`);
    expect(line).toContain("restate the recommendation as Proceed");
    expect(line).not.toContain("?");
  });

  it("a redirecting judge on a Defer plan does not become the default", () => {
    const text = withAdvice(
      defer,
      ran({ action: "redirect", points: ["Build it anyway"] }),
      CLARIFY,
    );
    expect(top3(text)[2]).toMatch(/^No default/);
    expect(top3(text)[2]).not.toContain("Build it anyway");
    expect(text).toContain("The judge would send: Build it anyway");
    expect(text).toContain(`cancel ${SLUG}`);
  });

  it("an approving or redirecting judge on a push-back plan still prints No default", () => {
    for (const action of ["approve", "redirect"]) {
      const text = withAdvice(push, ran({ action, points: ["Do it"] }));
      expect(top3(text)[2]).toMatch(/^No default/);
      expect(top3(text)[2]).not.toContain("the judge agrees");
    }
  });

  it("a judge that never started adds one line and keeps the nothing-spent claim", () => {
    const text = withAdvice(scope, {
      ran: false,
      why: "today's spending limit is reached",
      spent: false,
    });
    expect(text).toContain("Stopped before any model call");
    expect(text).toContain(
      "The judge could not run as advice: today's spending limit is reached. Nothing was sent to the pipeline and nothing was spent.",
    );
    expect(top3(text)[2]).toContain("Suggested default (your call): ");
    expect(text).not.toContain("advice only");
  });

  it("a judge that started and did not finish drops the nothing-spent claim", () => {
    const text = withAdvice(defer, {
      ran: false,
      why: "the call ended without a verdict",
      spent: true,
    });
    expect(text).toContain("The judge could not finish as advice");
    expect(text).not.toContain("nothing was spent");
    expect(text).not.toContain("Stopped before any model call");
  });
});

describe("headLines", () => {
  it("returns exactly three lines", () => {
    expect(
      headLines({
        slug: "s",
        kind: "plan",
        id: "d1",
        stopped: "x",
        defaultLine: "y",
      }),
    ).toEqual(["# Needs you: s (plan, decision d1)", "Stopped: x", "y"]);
  });
});

describe("sentBackLine and fixPoints", () => {
  it("names the checks in plain words with no path or line number", () => {
    const failures = [
      fail("review-stale"),
      fail("bad-citation", ["bin/lib/x.ts:42 — gone"]),
    ];
    const line = sentBackLine(SLUG, failures);
    expect(line).toBe(
      `Sent back to ${SLUG} automatically: rerun its outside review and fix broken plan citations.`,
    );
    expect(line).not.toContain("/");
    expect(line).not.toMatch(/\d/);
  });

  it("names one label once however many failures share it", () => {
    expect(
      sentBackLine(SLUG, [fail("review-stale"), fail("review-missing")]),
    ).toBe(`Sent back to ${SLUG} automatically: rerun its outside review.`);
  });

  it("fixPoints joins each fix once, without ?", () => {
    const out = fixPoints([
      fail("review-stale"),
      fail("review-unstamped"),
      fail("plan-checker", ["is it?", "missing X"]),
    ]);
    expect(out.match(/cross-model plan review/g)).toHaveLength(1);
    expect(out).toContain(
      "Fix what the plan checker reports: is it; missing X",
    );
    expect(out).not.toContain("?");
  });
});
