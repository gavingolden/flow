import { describe, expect, it } from "vitest";
import type { PreconditionId } from "./exec-review-preconditions";
import { SKIP_REASONS } from "../flow-deliberate";
import { refusalText, skipTextFor } from "./exec-review-skip-text";
import type { RefusalId } from "./exec-review-types";

const ALL: PreconditionId[] = [
  "cross-model-unavailable",
  "cross-model-not-engaged",
  "cross-model-stale",
  "anchor-unresolved",
  "plan-lint",
  "needs-user-input",
  "plan-deviates-from-request",
  "one-way-action",
];

describe("skipTextFor", () => {
  it("gives every precondition its own plain-language sentence", () => {
    const texts = ALL.map((id) => skipTextFor("precondition-failed", id));
    expect(new Set(texts).size).toBe(ALL.length);
    for (const t of texts) {
      expect(t).not.toMatch(/precondition-failed|[a-z]+-[a-z]+-[a-z]+/);
      expect(t.length).toBeGreaterThan(20);
    }
    expect(skipTextFor("precondition-failed", "cross-model-stale")).toBe(
      "the outside-model review is older than the current plan",
    );
  });

  it("covers every reason flow-claude-headless forwards", () => {
    const forwarded = [
      "bad-args",
      "claude-not-found",
      "claude-not-logged-in",
      "claude-error",
      "claude-timeout",
      "incomplete-result",
      "headless-depth-exceeded",
    ];
    for (const r of forwarded) {
      expect(SKIP_REASONS).toContain(r);
      expect(skipTextFor(r)).not.toContain(r);
    }
  });

  it("words no-grant scope-neutrally and has no not-epic entry", () => {
    expect(skipTextFor("no-grant")).toBe(
      "you have not granted the executive autonomy over this pipeline",
    );
    expect(skipTextFor("not-epic")).toContain("could not run");
  });

  it("falls back to a readable sentence for an unmapped skip reason", () => {
    expect(skipTextFor("some-new-reason")).toContain("some-new-reason");
    expect(skipTextFor("charter-missing")).not.toBe("charter-missing");
  });
});

describe("refusalText", () => {
  const NEW: RefusalId[] = [
    "not-paused",
    "kind-mismatch",
    "parked",
    "exchange-limit",
    "commitment-limit",
    "budget-reached",
    "charter",
    "repo-name",
    "packet-unavailable",
    "pause-changed",
    "prepare-interrupted",
    "owner-clarification",
    "questions-unreadable",
    "brief-not-blind",
  ];

  it("gives every refusal id, old and new, its own non-empty sentence", () => {
    const all: RefusalId[] = [...ALL, ...NEW];
    const texts = all.map((id) => refusalText(id));
    expect(new Set(texts).size).toBe(all.length);
    for (const t of texts) expect(t.length).toBeGreaterThan(20);
  });

  it("words the exchange limit for first questions as the pipeline's window, other pauses as before", () => {
    expect(refusalText("exchange-limit", "first-questions")).toBe(
      "the manager has given its opinion on as many rounds of this interview as it may, so this round is yours; answer it in the pipeline's window",
    );
    expect(refusalText("exchange-limit", "plan-approval")).toBe(
      refusalText("exchange-limit"),
    );
  });

  it("tells the owner what to type to go on past the commitment limit", () => {
    expect(refusalText("commitment-limit")).toContain("continue");
  });
});
