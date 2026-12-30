import { describe, expect, it } from "vitest";
import {
  ENVIRONMENT_SKIP_REASONS,
  classifyDelegateSkip,
} from "./delegate-skip-class";

describe("classifyDelegateSkip", () => {
  it("classifies agy-not-found as environment (S3)", () => {
    expect(classifyDelegateSkip("agy-not-found")).toBe("environment");
  });

  it("classifies gemini-output-unparseable as ran-unusable (S3)", () => {
    expect(classifyDelegateSkip("gemini-output-unparseable")).toBe(
      "ran-unusable",
    );
  });

  it.each(Array.from(ENVIRONMENT_SKIP_REASONS))(
    "classifies every ENVIRONMENT_SKIP_REASONS member as environment: %s",
    (reason) => {
      expect(classifyDelegateSkip(reason)).toBe("environment");
    },
  );

  // The it.each above is self-referential — it iterates the very set
  // classifyDelegateSkip looks up, so it cannot catch a member being
  // silently dropped from ENVIRONMENT_SKIP_REASONS (every remaining
  // assertion would still pass). Pin the independent members the two
  // shipped helpers actually emit plus the pre-covered flow-plan-review
  // vocabulary, by literal value, so a drop is caught here even though
  // most of these members have no other caller today.
  it("pins the exact ENVIRONMENT_SKIP_REASONS membership (catches an accidental drop the it.each above can't)", () => {
    expect(Array.from(ENVIRONMENT_SKIP_REASONS).sort()).toEqual(
      [
        "agy-not-found",
        "agy-diff-shortened",
        "agy-not-authenticated",
        "agy-model-unavailable",
        "agy-schema-rejected",
        "delegate-usage-error",
        "gemini-lens-disabled",
        "gemini-intent-guess-disabled",
        "plan-review-disabled",
        "gemini-config-untrusted",
        "gemini-config-unwritable",
        "gemini-diff-unreadable",
        "gemini-intent-guess-diff-unreadable",
        "gemini-prep-failed",
        "gemini-intent-guess-prep-failed",
        "plan-prep-failed",
        "plan-unreadable",
        "no-decision-analysis",
        "decision-analysis-unchanged",
        "worktree-not-provided",
        "worktree-not-found",
        "spawn-failed",
        "agy-prep-failed",
        "agy-cooldown",
        "gemini-intent-guess-delta-reentry",
        "gemini-not-launched",
        "gemini-helper-missing",
        "scout-delegation-off",
        "scout-input-unreadable",
        "scout-prep-failed",
        "delegation-off",
        "not-in-delegated-set",
        "fable-session-keeps-task",
      ].sort(),
    );
  });

  it.each(["agy-schema-rejected", "delegate-usage-error"])(
    "classifies %s as environment",
    (reason) => {
      expect(classifyDelegateSkip(reason)).toBe("environment");
    },
  );

  it("classifies agy-error as ran-unusable (deliberately excluded from ENVIRONMENT_SKIP_REASONS — it covers a genuinely-dispatched call)", () => {
    // NOTE: agy-error is deliberately excluded from ENVIRONMENT_SKIP_REASONS
    // (the safe direction). It now covers only the non-zero-exit-without-an-
    // auth-signature case, where agy genuinely ran and may have spent quota;
    // the runAgy-spawn-throw case that used to share this reason now emits
    // `spawn-failed`, which IS pre-dispatch and IS in the set above.
    expect(classifyDelegateSkip("agy-error")).toBe("ran-unusable");
  });

  it("classifies spawn-failed as environment (the runAgy spawn threw, so agy never ran and no quota was spent)", () => {
    expect(classifyDelegateSkip("spawn-failed")).toBe("environment");
  });

  it("defaults an unknown/never-seen reason string to ran-unusable", () => {
    expect(classifyDelegateSkip("some-reason-nobody-has-seen-yet")).toBe(
      "ran-unusable",
    );
    expect(classifyDelegateSkip("")).toBe("ran-unusable");
  });

  // Both new self-diagnosing denial/exhaustion skip reasons default to
  // ran-unusable with NO ENVIRONMENT_SKIP_REASONS table entry — the archived
  // failure burned 3,704 output tokens of real quota, and this module's
  // governing rule is "could this have spent quota?", not "did agy exit
  // non-zero?". delegate-skip-class.ts itself is READ-ONLY for this
  // feature: both reasons already default correctly with no code change.
  it("classifies gemini-tools-denied as ran-unusable (real quota was spent on the denied call)", () => {
    expect(classifyDelegateSkip("gemini-tools-denied")).toBe("ran-unusable");
  });

  it("classifies gemini-token-exhausted as ran-unusable (real quota was spent on the exhausted call)", () => {
    expect(classifyDelegateSkip("gemini-token-exhausted")).toBe("ran-unusable");
  });

  it("does not add either new reason to ENVIRONMENT_SKIP_REASONS", () => {
    expect(ENVIRONMENT_SKIP_REASONS.has("gemini-tools-denied")).toBe(false);
    expect(ENVIRONMENT_SKIP_REASONS.has("gemini-token-exhausted")).toBe(false);
  });

  it("still classifies agy-canceled as ran-unusable (never 'tidied' into the environment set)", () => {
    expect(classifyDelegateSkip("agy-canceled")).toBe("ran-unusable");
    expect(ENVIRONMENT_SKIP_REASONS.has("agy-canceled")).toBe(false);
  });
});
