import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CATCH_ALL_REASON,
  GENERAL_REASON_CLASSES,
  NEXT_ACTION_BY_REASON,
  WHY_BY_REASON,
  formatReason,
  nextActionHeadline,
  parseArgs,
  parseReason,
  render,
  renderCleanup,
  run,
  whyForReason,
  type CleanupInput,
} from "./flow-gate-summary";
import { readLastPause } from "./lib/pause-capture";
import { readState, writeState, type PipelineState } from "./lib/state";
import { checkpointBodyPath, checkpointMarkerPath } from "./flow-checkpoint";
import { readHistoryEvents, snapshotDir } from "./lib/checkpoint-history";
import {
  TLDR_MAX_WORDS,
  buildManualAction,
  buildNeedsAttention,
  buildUntracked,
  clampTldr,
  installStaleFrom,
} from "./lib/gate-summary-rows";
import type { UiSignoff } from "./lib/ui-signoff-evidence";

let tmpRoot!: string;
let tmpBase!: string;

// Nested so finalizePhase's default epic latch (dirname(stateDir)/epics) stays
// inside the per-test dir, not the host-shared $TMPDIR/epics.
beforeEach(() => {
  tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "flow-gate-summary-test-"));
  tmpRoot = path.join(tmpBase, "state");
  fs.mkdirSync(tmpRoot);
});

afterEach(() => {
  fs.rmSync(tmpBase, { recursive: true, force: true });
});

// Universal sentinel-line invariant: every non-awaiting-approval status
// renders with the byte-exact sentinel as its final non-empty line.
function finalLine(rendered: string): string {
  return (
    rendered
      .split("\n")
      .filter((l) => l !== "")
      .pop() ?? ""
  );
}

describe("render — merged", () => {
  it("includes STATUS, PR, NEXT ACTION rows and sentinel", () => {
    const out = render({
      status: "merged",
      prUrl: "https://github.com/org/repo/pull/142",
    });
    expect(out).toBe(
      [
        "STATUS: MERGED",
        "PR: https://github.com/org/repo/pull/142",
        "NEXT ACTION: none (post-merge cleanup already ran)",
        "MERGED",
      ].join("\n"),
    );
    expect(finalLine(out)).toBe("MERGED");
  });

  it("embeds the deferred block when non-empty", () => {
    const out = render({
      status: "merged",
      prUrl: "https://example/pr/1",
      deferredBlock:
        "LOCAL FOLLOW-UPS: 1 ran\n\n  RAN     flow install --upgrade  (exit 0)",
    });
    expect(out).toContain("FOLLOW-UPS:");
    expect(out).toContain("  LOCAL FOLLOW-UPS: 1 ran");
    expect(out).toContain("  RAN     flow install --upgrade  (exit 0)");
    expect(finalLine(out)).toBe("MERGED");
  });

  it("strips formatVerdict's 2-space indent and collapses blank lines", () => {
    // Mirrors flow-followups.formatVerdict's note-only output exactly:
    // header row, blank separator, 2-space-indented bullet. The helper
    // is the single source of truth for what's under FOLLOW-UPS:, so
    // the rendered block must be a clean 2-space indent throughout
    // with no whitespace-only lines.
    const out = render({
      status: "merged",
      prUrl: "https://example/pr/1",
      deferredBlock:
        "LOCAL FOLLOW-UPS (deferred — PR not yet merged): 0 ran, 1 noted, 0 failed\n" +
        "\n" +
        "  - [ ]   flow install --upgrade  # new helper landed (auto)",
    });
    const lines = out.split("\n");
    const idx = lines.findIndex((l) => l === "FOLLOW-UPS:");
    expect(idx).toBeGreaterThanOrEqual(0);
    // The two lines following FOLLOW-UPS: must be the header row and
    // the entry bullet, each at a clean 2-space indent (the blank
    // separator between them is collapsed).
    expect(lines[idx + 1]).toBe(
      "  LOCAL FOLLOW-UPS (deferred — PR not yet merged): 0 ran, 1 noted, 0 failed",
    );
    expect(lines[idx + 2]).toBe(
      "  - [ ]   flow install --upgrade  # new helper landed (auto)",
    );
    // No whitespace-only lines and no 4-space-indented lines anywhere
    // in the rendered block.
    for (const ln of lines) {
      expect(ln === "" || ln.trim().length > 0).toBe(true);
      expect(ln.startsWith("    ")).toBe(false);
    }
  });

  it("suppresses FOLLOW-UPS when deferredBlock is empty", () => {
    const out = render({
      status: "merged",
      prUrl: "https://example/pr/1",
      deferredBlock: "",
    });
    expect(out).not.toContain("FOLLOW-UPS");
    expect(finalLine(out)).toBe("MERGED");
  });

  it("suppresses FOLLOW-UPS when deferredBlock is whitespace-only", () => {
    const out = render({
      status: "merged",
      prUrl: "https://example/pr/1",
      deferredBlock: "   \n\n",
    });
    expect(out).not.toContain("FOLLOW-UPS");
  });

  it("suppresses FOLLOW-UPS when deferredBlock is undefined", () => {
    const out = render({
      status: "merged",
      prUrl: "https://example/pr/1",
    });
    expect(out).not.toContain("FOLLOW-UPS");
  });

  it("renders WHY when provided (merged-externally context)", () => {
    const out = render({
      status: "merged",
      prUrl: "https://example/pr/1",
      why: "PR was merged externally mid-flight; supervisor cleaned up worktree",
    });
    expect(out).toContain("WHY: PR was merged externally mid-flight");
  });
});

describe("render — gated", () => {
  it("renders STATUS, PR, WHY, NEXT ACTION, items, sentinel", () => {
    const out = render({
      status: "gated",
      prUrl: "https://github.com/org/repo/pull/142",
      why: "2 unchecked test steps remain",
      validationItems: [
        "Open /portfolio with the seeded user — chart renders",
        "Switch time range to 1y — chart updates",
      ],
    });
    expect(out.split("\n")[0]).toBe("STATUS: GATED");
    expect(finalLine(out)).toBe("GATED: https://github.com/org/repo/pull/142");
    expect(out).toContain("PR: https://github.com/org/repo/pull/142");
    expect(out).toContain("WHY: 2 unchecked test steps remain");
    expect(out).toContain(
      "NEXT ACTION: tick each step once validated, then run: flow-merge-guard merge 142 --slug <slug> (or reply `merge` in the pipeline window)",
    );
    expect(out).toContain(
      "  - Open /portfolio with the seeded user — chart renders",
    );
    expect(out).toContain("  - Switch time range to 1y — chart updates");
  });

  it("renders the real slug in the manual-merge command when provided, <slug> otherwise", () => {
    const withSlug = render({
      status: "gated",
      prUrl: "https://github.com/org/repo/pull/142",
      slug: "csv-export",
    });
    expect(withSlug).toContain(
      "then run: flow-merge-guard merge 142 --slug csv-export (or reply `merge` in the pipeline window)",
    );
    const pmWithSlug = render({
      status: "gated",
      prUrl: "https://github.com/org/repo/pull/142",
      slug: "csv-export",
      lens: "pm",
    });
    expect(pmWithSlug).toContain(
      "NEXT ACTION: tick the items above, then: flow-merge-guard merge 142 --slug csv-export",
    );
    const without = render({
      status: "gated",
      prUrl: "https://github.com/org/repo/pull/142",
    });
    expect(without).toContain("--slug <slug> (or reply");
    const hostile = render({
      status: "gated",
      prUrl: "https://github.com/org/repo/pull/142",
      slug: "x; rm -rf ~",
    });
    expect(hostile).toContain("--slug <slug> (or reply");
    expect(hostile).not.toContain("rm -rf");
  });

  it("no gated text puts a cd, subshell or && before the manual merge command", () => {
    for (const lens of ["pm", "dev"] as const) {
      const out = render({
        status: "gated",
        prUrl: "https://github.com/org/repo/pull/7",
        slug: "s",
        lens,
      });
      expect(out).not.toMatch(/gh pr merge|cd .*&&.*merge/);
    }
  });

  it("renders gated with empty validation items (no-auto-merge opted out)", () => {
    const out = render({
      status: "gated",
      prUrl: "https://example/pr/1",
      why: "auto-merge opted out (--no-auto-merge)",
      validationItems: [],
    });
    // Still has NEXT ACTION referencing the merge command — the
    // helper does not gate on item presence; absence just means no
    // bulleted items appear.
    expect(out).toContain(
      "NEXT ACTION: tick each step once validated, then run: flow-merge-guard merge 1 --slug <slug> (or reply `merge` in the pipeline window)",
    );
    expect(out.split("\n").filter((l) => l.startsWith("  - "))).toEqual([]);
    expect(finalLine(out)).toBe("GATED: https://example/pr/1");
  });

  it("strips pre-bulleted items to avoid double-prefixing", () => {
    const out = render({
      status: "gated",
      prUrl: "https://example/pr/1",
      validationItems: ["- pre-bulleted item", "* asterisk item", "raw item"],
    });
    expect(out).toContain("  - pre-bulleted item");
    expect(out).toContain("  - asterisk item");
    expect(out).toContain("  - raw item");
    // No double-prefix `  - - pre-bulleted` line.
    expect(out).not.toContain("- -");
  });

  it("falls back to <pr> placeholder when prUrl missing", () => {
    const out = render({
      status: "gated",
      why: "no URL given",
    });
    expect(out).toContain(
      "NEXT ACTION: tick each step once validated, then run: flow-merge-guard merge <pr> --slug <slug> (or reply `merge` in the pipeline window)",
    );
    expect(finalLine(out)).toBe("GATED:");
  });

  it("embeds FOLLOW-UPS when non-empty", () => {
    const out = render({
      status: "gated",
      prUrl: "https://example/pr/1",
      validationItems: ["one"],
      deferredBlock:
        "LOCAL FOLLOW-UPS (deferred — PR not yet merged): 0 ran, 1 noted, 0 failed",
    });
    expect(out).toContain("FOLLOW-UPS:");
    expect(out).toContain("  LOCAL FOLLOW-UPS (deferred");
    expect(finalLine(out)).toBe("GATED: https://example/pr/1");
  });
});

describe("render — needs-human WHY row (--why -> per-reason default -> omit)", () => {
  const whyRows = (out: string) =>
    out.split("\n").filter((l) => l.startsWith("WHY:"));

  it("dev + no --why + verify-exhausted prints exactly one default WHY row, never the raw tag", () => {
    const out = render({
      status: "needs-human",
      reason: "verify-exhausted",
      lens: "dev",
    });
    expect(whyRows(out)).toEqual([`WHY: ${WHY_BY_REASON["verify-exhausted"]}`]);
    expect(out).not.toContain("WHY: verify-exhausted");
    expect(finalLine(out)).toBe("NEEDS HUMAN: verify-exhausted");
  });

  it("pm + --why gh auth refused + gh-error shows the site's diagnostic, not the default", () => {
    const out = render({
      status: "needs-human",
      reason: "gh-error",
      why: "gh auth refused",
      lens: "pm",
    });
    expect(whyRows(out)).toEqual(["WHY: gh auth refused"]);
    expect(out).not.toContain(WHY_BY_REASON["gh-error"]);
  });

  it("pm + no --why + verify-exhausted prints exactly one default WHY row", () => {
    const out = render({
      status: "needs-human",
      reason: "verify-exhausted",
      lens: "pm",
    });
    expect(whyRows(out)).toEqual([`WHY: ${WHY_BY_REASON["verify-exhausted"]}`]);
  });

  it("an unknown tag renders the catch-all WHY naming it, in either view, and the sentinel stays last", () => {
    for (const lens of ["dev", "pm"] as const) {
      const out = render({
        status: "needs-human",
        reason: "made-up-tag",
        lens,
      });
      expect(whyRows(out), lens).toEqual([
        `WHY: ${WHY_BY_REASON[CATCH_ALL_REASON]} (made-up-tag)`,
      ]);
      expect(finalLine(out)).toBe("NEEDS HUMAN: unclassified: made-up-tag");
    }
  });

  it("[negative] pm gated/merged/cancelled renders stay why-free", () => {
    for (const status of ["gated", "merged", "cancelled"] as const) {
      const out = render({
        status,
        lens: "pm",
        prUrl: "https://example/pr/1",
        validationItems: ["one"],
      });
      expect(whyRows(out), status).toEqual([]);
    }
  });

  it("dev task-tool-unavailable: pr-review-fix-applier puts the site on WHY and not on NEXT ACTION", () => {
    const out = render({
      status: "needs-human",
      reason: "task-tool-unavailable: pr-review-fix-applier",
      lens: "dev",
    });
    expect(whyRows(out)[0]).toContain("(spawn site: pr-review-fix-applier)");
    const nextAction = out
      .split("\n")
      .find((l) => l.startsWith("NEXT ACTION:"))!;
    expect(nextAction).not.toContain("(spawn site:");
  });
});

describe("NEXT_ACTION_BY_REASON manual merge recipes", () => {
  it.each([
    "merge-failed",
    "merge-resolver-missing-artifact",
    "merge-resolver-spawn-denied",
  ])(
    "%s never points at flow-merge-guard merge (it cannot leave needs-human)",
    (reason) => {
      const text = NEXT_ACTION_BY_REASON[reason]!;
      expect(text).not.toContain("flow-merge-guard merge");
      expect(text).toContain("reply done in the pipeline window");
      expect(text).toContain("merge the PR on GitHub yourself");
      expect(text).not.toContain("gh pr merge");
      expect(text).not.toContain("cd <repo>");
    },
  );
});

describe("render — needs-human (per-reason mapping)", () => {
  // Iterate every documented reason in NEXT_ACTION_BY_REASON, asserting
  // the helper picks up the mapped NEXT ACTION text.
  // ci-fix-unpushed is a lookup key, refused as a --reason (see below).
  for (const reason of Object.keys(NEXT_ACTION_BY_REASON).filter(
    (k) => k !== "ci-fix-unpushed",
  )) {
    it(`maps reason '${reason}' to its NEXT_ACTION_BY_REASON entry`, () => {
      const out = render({ status: "needs-human", reason });
      expect(NEXT_ACTION_BY_REASON[reason]).toBeTruthy();
      expect(out).toContain(`NEXT ACTION: ${NEXT_ACTION_BY_REASON[reason]}`);
      expect(finalLine(out)).toBe(`NEEDS HUMAN: ${reason}`);
    });
  }

  it("refuses ci-fix-unpushed as a --reason class", () => {
    expect(parseReason("ci-fix-unpushed")).toEqual({
      cls: CATCH_ALL_REASON,
      detail: "ci-fix-unpushed",
      listed: false,
    });
  });

  it("maps smoketest-needs-creds to a concrete resume instruction + sentinel (Story 7)", () => {
    const out = render({
      status: "needs-human",
      reason: "smoketest-needs-creds",
    });
    expect(out).toContain(
      `NEXT ACTION: ${NEXT_ACTION_BY_REASON["smoketest-needs-creds"]}`,
    );
    expect(out).toContain(".flow/ui-validation.json");
    expect(out).toContain("flow feature resume");
    expect(finalLine(out)).toBe("NEEDS HUMAN: smoketest-needs-creds");
    // The reason tag must stay colon-free so nextActionForReason (which splits
    // on the first ':') resolves the full mapping.
    expect("smoketest-needs-creds".includes(":")).toBe(false);
    // The wording covers both "not found" and "access was refused" (a
    // credential-denial skip, not just an inference miss) and points at the
    // no-values presence check instead of suggesting a value ever be pasted.
    // It also names only what flow controls (never claims to know whether an
    // agent read the file via some other route) and gives the "already
    // present but still refused" branch its own remedy.
    expect(out).toContain("refused");
    expect(out).toContain("flow-ui-login check");
    expect(out).not.toContain("Nothing was read from your .env");
    expect(out).toContain("deny or ask rule");
    expect(out).toContain("Nothing is lost");
    expect(out).toContain("flow feature resume <slug>");
    expect(out).not.toContain("flow doctor");
    expect(out).not.toContain("Auto-mode UI login");
  });

  it("maps merge-refused to a fix-the-cause recipe that replies done and never offers an override", () => {
    const out = render({ status: "needs-human", reason: "merge-refused" });
    expect(out).toContain("Fix what the merge guard named");
    expect(out).toContain("flow feature resume <slug>");
    expect(out).not.toContain("confirm the merge override");
    expect(whyForReason("merge-refused")).toContain("merge guard refused");
    expect(finalLine(out)).toBe("NEEDS HUMAN: merge-refused");
  });

  it("maps merge-permission-denied to the one-reply recipe naming merge #<pr> and flow feature resume", () => {
    const out = render({
      status: "needs-human",
      reason: "merge-permission-denied",
    });
    expect(out).toContain("merge #<pr>");
    expect(out).toContain("flow feature resume <slug>");
    expect(whyForReason("merge-permission-denied")).toContain(
      "permission system refused the merge",
    );
    expect(finalLine(out)).toBe("NEEDS HUMAN: merge-permission-denied");
  });

  it("renders the injected mergeRuleHint under the pause, and no hint line when none is injected", () => {
    const hint =
      "If this pipeline was launched before flow shipped its own merge rule, `flow feature resume <slug>` relaunches it with the rule; replying `merge #<pr>` also finishes it.";
    const withHint = render({
      status: "needs-human",
      reason: "merge-permission-denied",
      mergeRuleHint: hint,
    });
    expect(withHint).toContain(hint);
    expect(finalLine(withHint)).toBe("NEEDS HUMAN: merge-permission-denied");
    expect(
      render({ status: "needs-human", reason: "merge-permission-denied" }),
    ).not.toContain("launched before flow shipped its own merge rule");
    expect(render({ status: "gated", mergeRuleHint: hint })).not.toContain(
      "launched before flow shipped its own merge rule",
    );
  });

  describe("run() derives mergeRuleHint from the user's settings (read-only)", () => {
    function renderViaRun(
      home: string,
      reason: string,
      extra: string[] = [],
    ): string {
      const original = process.stdout.write.bind(process.stdout);
      let captured = "";
      process.stdout.write = ((chunk: unknown) => {
        captured += String(chunk);
        return true;
      }) as typeof process.stdout.write;
      try {
        run(
          [
            "--status",
            "needs-human",
            "--reason",
            reason,
            "--lens",
            "dev",
            "--slug",
            "mrh-test-slug",
            ...extra,
          ],
          { stateDir: tmpRoot, homeDir: home, env: {} },
        );
      } finally {
        process.stdout.write = original;
      }
      return captured;
    }

    function homeWithSettings(body: string | null): string {
      const home = path.join(tmpRoot, "home");
      fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
      if (body !== null) {
        fs.writeFileSync(path.join(home, ".claude", "settings.json"), body);
      }
      return home;
    }

    it("with no personal rules, points at flow feature resume and never says to edit permissions.allow", () => {
      const home = homeWithSettings(null);
      const out = renderViaRun(home, "merge-permission-denied");
      expect(out).toContain("flow feature resume mrh-test-slug");
      expect(out).not.toContain("permissions.allow");
    });

    it("names a merge-covering personal ask entry and the real file", () => {
      const home = homeWithSettings(
        JSON.stringify({
          permissions: { ask: ["Bash(flow-merge-guard *)"] },
        }),
      );
      const out = renderViaRun(home, "merge-permission-denied");
      expect(out).toContain("Bash(flow-merge-guard *)");
      expect(out).toContain(path.join(home, ".claude", "settings.json"));
      expect(out).toContain("makes every unattended merge stop for approval");
      expect(out).not.toContain("permissions.allow");
    });

    it("does not claim every merge prompts for an override-only ask entry", () => {
      const home = homeWithSettings(
        JSON.stringify({
          permissions: { ask: ["Bash(flow-merge-guard * --record-override)"] },
        }),
      );
      const out = renderViaRun(home, "merge-permission-denied");
      expect(out).not.toContain("stop for approval");
      expect(out).toContain("flow feature resume mrh-test-slug");
    });

    it("names classifyAllShell and says relaunching will not help when no ask entry conflicts", () => {
      const home = homeWithSettings(
        JSON.stringify({ autoMode: { classifyAllShell: true } }),
      );
      const out = renderViaRun(home, "merge-permission-denied", [
        "--pr-url",
        "https://github.com/o/r/pull/77",
      ]);
      expect(out).toContain("autoMode.classifyAllShell");
      expect(out).toContain("relaunching will not help");
      expect(out).toContain("merge #77");
      expect(out).not.toContain(
        "launched before flow shipped its own merge rule",
      );
    });

    it("the conflicting-entry line carries the delete remedy and the real PR number", () => {
      const home = homeWithSettings(
        JSON.stringify({
          permissions: { ask: ["Bash(flow-merge-guard *)"] },
        }),
      );
      const out = renderViaRun(home, "merge-permission-denied", [
        "--pr-url",
        "https://github.com/o/r/pull/77",
      ]);
      expect(out).toContain("— delete it");
      expect(out).not.toContain("Narrow");
      expect(out).toContain("merge #77");
    });

    it("falls back to <pr> when no PR URL is given", () => {
      const home = homeWithSettings(null);
      const out = renderViaRun(home, "merge-permission-denied");
      expect(out).toContain("merge #<pr>");
    });

    it("adds no line for any other reason", () => {
      const home = homeWithSettings(null);
      expect(renderViaRun(home, "merge-failed")).not.toContain(
        "launched before flow shipped its own merge rule",
      );
    });
  });

  it("maps merge-resolver-spawn-denied to a manual git-merge recovery recipe", () => {
    const out = render({
      status: "needs-human",
      reason: "merge-resolver-spawn-denied",
    });
    expect(out).toContain("git merge origin/");
    expect(finalLine(out)).toBe("NEEDS HUMAN: merge-resolver-spawn-denied");
    // Pin the recipe's load-bearing negatives — the generic
    // Object.keys(NEXT_ACTION_BY_REASON) loop above only checks the
    // reason renders at all, not that its content stays correct.
    const recipe = NEXT_ACTION_BY_REASON["merge-resolver-spawn-denied"];
    expect(recipe).toContain("do NOT force");
    // The resolve step must visibly interrupt any `&&` chain rather than
    // being buried inside one — a bare `&&`-chained "resolve conflicts"
    // step is easy to blow past without human judgment. The recipe is
    // now a numbered multi-step recipe (see `## Step contract` in
    // pause-output-contract.md); re-express the same safety property
    // against that shape rather than the old ";  then STOP" phrasing:
    // the STOP instruction is its own numbered step line, and no
    // single step line mixes `&&` and `STOP`.
    const stepLines = recipe.split("\n").filter((l) => /^\s*\d+\.\s/.test(l));
    expect(stepLines.some((l) => /\bSTOP\b/.test(l))).toBe(true);
    expect(stepLines.some((l) => /&&/.test(l) && /\bSTOP\b/.test(l))).toBe(
      false,
    );
    // Whole-recipe backstop: no single line — including the header or an
    // indented detail sub-bullet, neither of which `stepLines` above
    // covers — may mix an `&&` chain with the STOP instruction.
    expect(recipe).not.toMatch(/&&[^\n]*\bSTOP\b/i);
    // Ordering is the safety property: STOP must precede the commit step,
    // otherwise conflict markers get committed before the human resolves
    // them.
    const stopIdx = stepLines.findIndex((l) => /\bSTOP\b/.test(l));
    const commitIdx = stepLines.findIndex((l) => /\bgit commit\b/.test(l));
    expect(stopIdx).toBeGreaterThanOrEqual(0);
    expect(commitIdx).toBeGreaterThan(stopIdx);
  });

  it("maps coder-safeguards-stop to its own recipe, not the default", () => {
    const out = render({
      status: "needs-human",
      reason: "coder-safeguards-stop",
    });
    expect(out).not.toContain(
      `NEXT ACTION: ${NEXT_ACTION_BY_REASON[CATCH_ALL_REASON]}`,
    );
    expect(out).toContain("flow-safeguards compact --in-place <file>");
    expect(out).toContain("reply done in the pipeline window");
    expect(finalLine(out)).toBe("NEEDS HUMAN: coder-safeguards-stop");
  });

  it("maps consolidator-safeguards-stop to its own recipe, with the closed-window path", () => {
    const out = render({
      status: "needs-human",
      reason: "consolidator-safeguards-stop",
    });
    expect(out).not.toContain(
      `NEXT ACTION: ${NEXT_ACTION_BY_REASON[CATCH_ALL_REASON]}`,
    );
    expect(out).toContain(
      "Reply done to re-run only the review's combining step",
    );
    expect(out).toContain("A safety stop ended the review's combining step");
    expect(out).not.toContain("twice");
    expect(out).toContain("flow feature resume <slug>");
    expect(finalLine(out)).toBe("NEEDS HUMAN: consolidator-safeguards-stop");
  });

  it("says what done re-runs after consolidator-missing-artifact", () => {
    const out = render({
      status: "needs-human",
      reason: "consolidator-missing-artifact",
    });
    expect(out).toContain(
      "with all reviewer results saved only combining re-runs, else the whole review",
    );
    expect(out).toContain("flow feature resume <slug>");
  });

  it("files an unmapped reason under unclassified with its text as the detail", () => {
    const out = render({ status: "needs-human", reason: "made-up-tag" });
    expect(out).toContain(
      `NEXT ACTION: ${NEXT_ACTION_BY_REASON[CATCH_ALL_REASON]}`,
    );
    expect(out).toContain("(made-up-tag)");
    expect(finalLine(out)).toBe("NEEDS HUMAN: unclassified: made-up-tag");
  });

  it("renders the catch-all with no detail when no reason is provided", () => {
    const out = render({ status: "needs-human" });
    expect(out).toContain(
      `NEXT ACTION: ${NEXT_ACTION_BY_REASON[CATCH_ALL_REASON]}`,
    );
    expect(out).toContain("no detail was given");
    expect(finalLine(out)).toBe("NEEDS HUMAN: unclassified");
  });

  it("[negative] a bare 'unclassified' reason has no detail — the detail is never the class word", () => {
    const out = render({ status: "needs-human", reason: "unclassified" });
    expect(out).not.toContain("(unclassified)");
    expect(out).toContain("no detail was given");
    expect(finalLine(out)).toBe("NEEDS HUMAN: unclassified");
  });

  it("puts the task-tool-unavailable spawn site on the WHY row, never on NEXT ACTION", () => {
    const out = render({
      status: "needs-human",
      reason: "task-tool-unavailable: pr-review-fix-applier",
    });
    // The site is diagnosis, so it rides the WHY default; the NEXT ACTION
    // recipe is the bare mapped headline + steps, and the sentinel still
    // carries the full reason byte-exactly.
    expect(out).toContain(
      `NEXT ACTION: ${NEXT_ACTION_BY_REASON["task-tool-unavailable"]}`,
    );
    expect(out).toContain(
      `WHY: ${WHY_BY_REASON["task-tool-unavailable"]} (spawn site: pr-review-fix-applier)`,
    );
    expect(finalLine(out)).toBe(
      "NEEDS HUMAN: task-tool-unavailable: pr-review-fix-applier",
    );
  });

  it("does not append site context when task-tool-unavailable suffix is empty", () => {
    // Defensive: a malformed reason ("task-tool-unavailable:" with no
    // suffix) falls back to the bare mapping; no parenthesised tail.
    const out = render({
      status: "needs-human",
      reason: "task-tool-unavailable:",
    });
    expect(out).toContain(
      `NEXT ACTION: ${NEXT_ACTION_BY_REASON["task-tool-unavailable"]}`,
    );
    expect(out).not.toContain("(spawn site:");
  });

  it("renders PR URL when provided alongside reason", () => {
    const out = render({
      status: "needs-human",
      reason: "pr-closed-without-merge",
      prUrl: "https://example/pr/9",
    });
    expect(out).toContain("PR: https://example/pr/9");
    expect(out).toContain(
      `NEXT ACTION: ${NEXT_ACTION_BY_REASON["pr-closed-without-merge"]}`,
    );
    expect(finalLine(out)).toBe("NEEDS HUMAN: pr-closed-without-merge");
  });

  it("collapses multiline why into a single row", () => {
    const out = render({
      status: "needs-human",
      reason: "gh-error",
      why: "gh pr view failed\nauth refused\nexit 1",
    });
    const whyLines = out.split("\n").filter((l) => l.startsWith("WHY:"));
    expect(whyLines).toHaveLength(1);
    expect(whyLines[0]).toBe("WHY: gh pr view failed auth refused exit 1");
  });

  it("renders FOLLOW-UPS block before the sentinel", () => {
    const out = render({
      status: "needs-human",
      reason: "merge-failed",
      why: "merge conflict in src/foo.ts",
      deferredBlock:
        "LOCAL FOLLOW-UPS (deferred — PR not yet merged): 0 ran, 1 noted, 0 failed",
    });
    const lines = out.split("\n");
    const deferredIdx = lines.findIndex((l) => l === "FOLLOW-UPS:");
    const sentinelIdx = lines.findIndex(
      (l) => l === "NEEDS HUMAN: merge-failed",
    );
    expect(deferredIdx).toBeGreaterThanOrEqual(0);
    expect(sentinelIdx).toBeGreaterThan(deferredIdx);
  });

  it("renders a multi-action recipe as a numbered step list ending in the sentinel", () => {
    const out = render({
      status: "needs-human",
      reason: "merge-resolver-spawn-denied",
    });
    expect(out).toMatch(/^  1\. /m);
    const lines = out.split("\n").filter((l) => l !== "");
    expect(lines.at(-1)).toBe("NEEDS HUMAN: merge-resolver-spawn-denied");
  });

  it("renders a single-action recipe inline, never padded into a one-item list", () => {
    const out = render({
      status: "needs-human",
      reason: "flow-setup-upgrade-failed",
    });
    expect(out).toMatch(/^NEXT ACTION: Run flow install/m);
    expect(out).not.toMatch(/^  1\. /m);
  });

  it("every multi-line recipe is <non-numbered header> + 2-space-indented, contiguous, >=2-step numbered list", () => {
    // Guards the shape `pushNextAction` depends on (bin/flow-gate-summary.ts
    // ~100-104): the first line is a plain header (never itself numbered —
    // otherwise the header row and the numbered steps below it render with
    // inconsistent indentation), and every subsequent step is a 2-space
    // indented, contiguously-numbered line — never a one-item list (that
    // stays inline per carve-out 1), never a restarted/skipped ordinal.
    for (const [tag, recipe] of Object.entries(NEXT_ACTION_BY_REASON)) {
      if (!recipe.includes("\n")) continue;
      const [header, ...rest] = recipe.split("\n");
      expect(
        /^\s*\d+\.\s/.test(header),
        `${tag}: header must not be numbered`,
      ).toBe(false);
      const steps = rest.filter((l) => !/^\s{3,}- /.test(l));
      expect(
        steps.length,
        `${tag}: a numbered recipe needs >= 2 steps`,
      ).toBeGreaterThanOrEqual(2);
      steps.forEach((line, i) => {
        expect(line, `${tag} step ${i + 1}`).toMatch(
          new RegExp(`^  ${i + 1}\\. \\S`),
        );
      });
    }
  });

  it("keeps the task-tool-unavailable spawn-site suffix off every NEXT ACTION line and on the WHY row", () => {
    const out = render({
      status: "needs-human",
      reason: "task-tool-unavailable: pr-review-fix-applier",
    });
    const lines = out.split("\n");
    const nextActionLine = lines.find((l) => l.startsWith("NEXT ACTION:"))!;
    expect(nextActionLine).not.toContain("(spawn site:");
    const lastStep = lines.filter((l) => l !== "").at(-2)!; // before the sentinel
    expect(lastStep).not.toContain("(spawn site:");
    const whyLine = lines.find((l) => l.startsWith("WHY:"))!;
    expect(whyLine).toContain("(spawn site: pr-review-fix-applier)");
  });

  it("[negative] the spawn-site suffix is absent from whyForReason when the suffix is empty", () => {
    expect(whyForReason("task-tool-unavailable:")).toBe(
      WHY_BY_REASON["task-tool-unavailable"],
    );
    expect(whyForReason("task-tool-unavailable")).not.toContain("spawn site");
  });

  it("[negative] a reason with an embedded line break is collapsed to one line, never a second WHY line", () => {
    expect(whyForReason("task-tool-unavailable: site\ninjected")).toBe(
      `${WHY_BY_REASON["task-tool-unavailable"]} (spawn site: site injected)`,
    );
    expect(whyForReason("ci-hang:\nextra")).toBe(WHY_BY_REASON["ci-hang"]);
    expect(whyForReason("ci-hang\nextra")).not.toMatch(/[\r\n]/);
  });

  it("[negative] an inherited object key as a reason resolves as unclassified, not a prototype member", () => {
    for (const reason of ["constructor", "toString", "__proto__"]) {
      expect(parseReason(reason), reason).toEqual({
        cls: CATCH_ALL_REASON,
        detail: reason,
        listed: false,
      });
      expect(nextActionHeadline(reason), reason).toBe(
        NEXT_ACTION_BY_REASON[CATCH_ALL_REASON].split("\n")[0],
      );
    }
  });

  it("Task 5: every reason naming flow feature resume also tells the user to close the window first, and none uses the bare 'Then run flow feature resume' step", () => {
    for (const [reason, recipe] of Object.entries(NEXT_ACTION_BY_REASON)) {
      expect(recipe, reason).not.toContain("Then run flow feature resume");
      if (recipe.includes("flow feature resume")) {
        expect(
          recipe.includes("close the window first") ||
            recipe.includes("close the pipeline window first"),
          `reason '${reason}' names flow feature resume without a close-first caveat: ${recipe}`,
        ).toBe(true);
      }
    }
  });

  it("Task 5: worktree-create-failed names no worktree to resume — it points at fixing the cause, flow done, and a fresh flow feature create instead", () => {
    const recipe = NEXT_ACTION_BY_REASON["worktree-create-failed"];
    expect(recipe).not.toContain("flow feature resume");
    expect(recipe).toContain("flow done <slug>");
    expect(recipe).toContain('flow feature create "<description>"');
    const out = render({
      status: "needs-human",
      reason: "worktree-create-failed",
    });
    expect(out).toContain(`NEXT ACTION: ${recipe.split("\n")[0]}`);
    expect(finalLine(out)).toBe("NEEDS HUMAN: worktree-create-failed");
  });

  it("wrong-repo renders the relaunch recipe and its default WHY", () => {
    const out = render({ status: "needs-human", reason: "wrong-repo" });
    expect(out).toContain("flow done <slug>");
    expect(out).toContain(WHY_BY_REASON["wrong-repo"]);
    expect(finalLine(out)).toBe("NEEDS HUMAN: wrong-repo");
  });

  it("prompt-contradiction renders the restate recipe", () => {
    const out = render({
      status: "needs-human",
      reason: "prompt-contradiction",
    });
    expect(out).toContain("flow attach <slug>");
    expect(finalLine(out)).toBe("NEEDS HUMAN: prompt-contradiction");
  });
});

describe("render — awaiting-approval", () => {
  const DEFAULT_APPROVAL_LINE =
    'NEXT ACTION: reply approve (or "approve, then clear" for a fresh context) / redirect <new direction> / cancel';
  const approvalRender = (contextTokens?: number) =>
    render({
      status: "awaiting-approval",
      worktree: "/a",
      planFile: "/a/p.md",
      contextTokens,
    });

  it("recommends approve-then-clear at 356k context tokens", () => {
    const out = approvalRender(356000);
    const line = out.split("\n").find((l) => l.startsWith("NEXT ACTION:"));
    expect(line).toMatch(
      /^NEXT ACTION: reply "approve, then clear" \(recommended/,
    );
    expect(line).toContain("~356k tokens");
    expect(out.split("\n").slice(-2)).toEqual(["  - /a", "  - /a/p.md"]);
  });

  it("keeps the default line below the threshold or when unmeasured", () => {
    expect(approvalRender(120000)).toContain(DEFAULT_APPROVAL_LINE);
    expect(approvalRender(undefined)).toContain(DEFAULT_APPROVAL_LINE);
  });

  it("recommends clearing exactly at the 300k boundary", () => {
    expect(approvalRender(300000)).toContain("(recommended");
    expect(approvalRender(299999)).toContain(DEFAULT_APPROVAL_LINE);
  });

  it("has no sentinel and ends with the two path bullets", () => {
    const out = render({
      status: "awaiting-approval",
      why: "plan ready for review (intent=feature)",
      worktree: "/a",
      planFile: "/a/p.md",
    });
    const lines = out.split("\n");
    expect(lines.slice(-2)).toEqual(["  - /a", "  - /a/p.md"]);
    expect(out).toContain("STATUS: AWAITING APPROVAL");
    expect(out).toContain("WHY: plan ready for review (intent=feature)");
    expect(out).toContain(
      'NEXT ACTION: reply approve (or "approve, then clear" for a fresh context) / redirect <new direction> / cancel',
    );
    // Sentinel-line invariant does NOT apply here — these statuses are
    // pending checkpoints, not terminals. Assert the last char is not
    // trailing punctuation.
    expect(out.endsWith("\n")).toBe(false);
    expect(out.endsWith(".")).toBe(false);
    expect(out.endsWith(":")).toBe(false);
  });

  it("renders without worktree/planFile (degenerate input)", () => {
    const out = render({
      status: "awaiting-approval",
      why: "plan ready",
    });
    expect(out).toContain("STATUS: AWAITING APPROVAL");
    // No bullets, just the header rows.
    expect(out).not.toMatch(/^ {2}- /m);
  });

  it("renders only the worktree bullet when planFile omitted", () => {
    const out = render({
      status: "awaiting-approval",
      worktree: "/x",
    });
    const lines = out.split("\n");
    expect(lines[lines.length - 1]).toBe("  - /x");
  });

  it("--echo-prose prepends the delimited recap block above STATUS", () => {
    const out = render({
      status: "awaiting-approval",
      worktree: "/a",
      planFile: "/a/p.md",
      echoProse: true,
    });
    expect(out.startsWith("<!-- flow-echo-recap:start -->")).toBe(true);
    const startIdx = out.indexOf("<!-- flow-echo-recap:start -->");
    const endIdx = out.indexOf("<!-- flow-echo-recap:end -->");
    const statusIdx = out.indexOf("STATUS: AWAITING APPROVAL");
    expect(startIdx).toBe(0);
    expect(endIdx).toBeGreaterThan(startIdx);
    expect(statusIdx).toBeGreaterThan(endIdx);
    // The plan-file bullet inside the recap carries no trailing
    // punctuation. It's a markdown link (renderEchoRecap's default) —
    // the recap is copied into assistant prose, not a terminal.
    const recapPlan = out
      .split("\n")
      .find((l) => l.startsWith("- Plan file:"))!;
    expect(recapPlan).toBe("- Plan file: [/a/p.md](file:///a/p.md)");
    expect(recapPlan.endsWith(".")).toBe(false);
    expect(recapPlan.endsWith(":")).toBe(false);
    // The original two path bullets still close the block.
    const lines = out.split("\n");
    expect(lines.slice(-2)).toEqual(["  - /a", "  - /a/p.md"]);
  });

  it("--echo-prose without planFile renders the recap with `none`", () => {
    const out = render({
      status: "awaiting-approval",
      worktree: "/x",
      echoProse: true,
    });
    expect(out).toContain("- Plan file: none");
  });
});

describe("render — cancelled", () => {
  it("includes STATUS, WHY, NEXT ACTION, sentinel", () => {
    const out = render({
      status: "cancelled",
      why: "user cancelled at plan-pending-review",
    });
    expect(out).toBe(
      [
        "STATUS: CANCELLED",
        "WHY: user cancelled at plan-pending-review",
        "NEXT ACTION: none",
        "cancelled",
      ].join("\n"),
    );
    expect(finalLine(out)).toBe("cancelled");
  });

  it("lists recorded untracked items so a drop-all reply touches nothing unseen", () => {
    const out = render({
      status: "cancelled",
      untrackedBlock: "- #1 serialize parallel suites",
    });
    expect(out).toContain("UNTRACKED:");
    expect(out).toContain("#1 serialize parallel suites");
  });

  it("renders without WHY when omitted", () => {
    const out = render({ status: "cancelled" });
    expect(out).toBe(
      ["STATUS: CANCELLED", "NEXT ACTION: none", "cancelled"].join("\n"),
    );
    expect(finalLine(out)).toBe("cancelled");
  });
});

describe("gate-summary-rows", () => {
  describe("clampTldr", () => {
    it("passes a ≤35-word sentence through unchanged", () => {
      expect(clampTldr("short and sweet")).toEqual({
        text: "short and sweet",
        truncated: false,
        words: 3,
      });
    });

    it("truncates a 36-word sentence at the word boundary with an ellipsis", () => {
      const words = Array.from(
        { length: TLDR_MAX_WORDS + 1 },
        (_, i) => `w${i + 1}`,
      );
      const result = clampTldr(words.join(" "));
      expect(result.truncated).toBe(true);
      expect(result.words).toBe(TLDR_MAX_WORDS + 1);
      expect(result.text).toBe(words.slice(0, TLDR_MAX_WORDS).join(" ") + "…");
    });

    it("counts exactly 35 words as not truncated", () => {
      const words = Array.from(
        { length: TLDR_MAX_WORDS },
        (_, i) => `w${i + 1}`,
      );
      expect(clampTldr(words.join(" ")).truncated).toBe(false);
    });
  });

  describe("buildNeedsAttention", () => {
    it("is empty when there are no validation items", () => {
      expect(buildNeedsAttention([], "https://x/pull/1")).toEqual([]);
    });

    it("suffixes every item with the PR URL as an arrow click target", () => {
      expect(
        buildNeedsAttention(
          ["SUBJECTIVE: check A", "check B"],
          "https://x/pull/1",
        ),
      ).toEqual([
        "NEEDS ATTENTION:",
        "  - SUBJECTIVE: check A → https://x/pull/1",
        "  - check B → https://x/pull/1",
      ]);
    });
  });

  describe("buildManualAction", () => {
    it("is empty when there is nothing after-merge or whenever", () => {
      expect(buildManualAction([], undefined)).toEqual([]);
    });

    it("a single whenever item collapses onto one line", () => {
      expect(
        buildManualAction(
          [],
          "LOCAL FOLLOW-UPS: 1 ran\n\n  RAN flow install --upgrade",
        ),
      ).toEqual(["MANUAL ACTION:", "  whenever: RAN flow install --upgrade"]);
    });

    it("lists after-merge items with the prefix stripped", () => {
      expect(
        buildManualAction(
          ["After merge: run `flow manage` and read it"],
          undefined,
        ),
      ).toEqual([
        "MANUAL ACTION:",
        "  after merge: run `flow manage` and read it",
      ]);
    });

    it("leads with the install-first line only when stale", () => {
      const item = ["After merge: run `flow manage`"];
      expect(
        buildManualAction(item, undefined, { installStale: true })[1],
      ).toBe(
        "  run flow install --upgrade first — the post-merge install did not refresh",
      );
      expect(
        buildManualAction(item, undefined, { installStale: false }),
      ).toEqual(["MANUAL ACTION:", "  after merge: run `flow manage`"]);
    });

    it("expands to a header + bullets when whenever holds 2+ items", () => {
      expect(
        buildManualAction(
          [],
          "LOCAL FOLLOW-UPS: 2 ran\n\n  RAN flow install --upgrade\n  RAN brew install shellcheck",
        ),
      ).toEqual([
        "MANUAL ACTION:",
        "  whenever:",
        "    - RAN flow install --upgrade",
        "    - RAN brew install shellcheck",
      ]);
    });

    it("is empty when there is a follow-ups block but it holds nothing beyond the header", () => {
      expect(buildManualAction([], "LOCAL FOLLOW-UPS: 0 ran")).toEqual([]);
    });
  });

  describe("buildUntracked", () => {
    it("renders none when the block is empty or absent", () => {
      expect(buildUntracked(undefined)).toEqual(["UNTRACKED: none"]);
      expect(buildUntracked("")).toEqual(["UNTRACKED: none"]);
      expect(buildUntracked("   \n")).toEqual(["UNTRACKED: none"]);
    });

    it("collapses a single item onto the header line", () => {
      expect(
        buildUntracked("  - #1 found a bug (reply: file #1 / drop #1)"),
      ).toEqual(["UNTRACKED: #1 found a bug (reply: file #1 / drop #1)"]);
    });

    it("renders the pre-rendered lines under a header when there is more than one line", () => {
      expect(
        buildUntracked(
          "  - #3 third (reply: file #3 / drop #3)\n  - #2 second (reply: file #2 / drop #2)\n  (+1 more — flow-untracked list)",
        ),
      ).toEqual([
        "UNTRACKED:",
        "  - #3 third (reply: file #3 / drop #3)",
        "  - #2 second (reply: file #2 / drop #2)",
        "  (+1 more — flow-untracked list)",
      ]);
    });
  });
});

describe("render — pm lens", () => {
  it("gated: TLDR first, NEEDS ATTENTION with arrow, MANUAL ACTION, UNTRACKED, counts line, NEXT ACTION last, sentinel last", () => {
    const out = render({
      status: "gated",
      lens: "pm",
      prUrl: "https://github.com/org/repo/pull/640",
      tldr: "Two hand checks remain.",
      validationItems: ["SUBJECTIVE: check A", "SUBJECTIVE: check B"],
      deferredBlock: "LOCAL FOLLOW-UPS: 1 ran\n\n  RAN flow install --upgrade",
      untrackedBlock: "",
      countsLine: "16 findings fixed, none changed behavior",
    });
    const lines = out.split("\n");
    expect(lines[0]).toBe("TLDR: Two hand checks remain.");
    expect(out).not.toContain("WHY:");
    expect(out).toContain("NEEDS ATTENTION:");
    expect(out).toContain(
      "  - SUBJECTIVE: check A → https://github.com/org/repo/pull/640",
    );
    expect(out).toContain("MANUAL ACTION:");
    expect(out).toContain("UNTRACKED: none");
    expect(out).toContain("16 findings fixed, none changed behavior");
    const nextActionIdx = lines.findIndex((l) => l.startsWith("NEXT ACTION:"));
    expect(lines[nextActionIdx]).toBe(
      "NEXT ACTION: tick the items above, then: flow-merge-guard merge 640 --slug <slug> (or reply `merge` in the pipeline window)",
    );
    expect(lines[nextActionIdx + 1]).toBe(
      "GATED: https://github.com/org/repo/pull/640",
    );
    expect(lines[lines.length - 1]).toBe(
      "GATED: https://github.com/org/repo/pull/640",
    );
  });

  it("gated ceiling: 2 validation items + 1 follow-up + 1 untracked item renders in ≤12 lines", () => {
    const out = render({
      status: "gated",
      lens: "pm",
      prUrl: "https://x/pull/1",
      tldr: "Two hand checks remain.",
      validationItems: ["SUBJECTIVE: check A", "SUBJECTIVE: check B"],
      deferredBlock: "LOCAL FOLLOW-UPS: 1 ran\n\n  RAN flow install --upgrade",
      untrackedBlock: "  - #1 found a bug (reply: file #1 / drop #1)",
      countsLine: "3 findings fixed, none changed behavior",
    });
    expect(out.split("\n").length).toBeLessThanOrEqual(12);
  });

  it("merged: TLDR first, untracked/count rows, cleanup collapses, sentinel last", () => {
    const out = render({
      status: "merged",
      lens: "pm",
      prUrl: "https://x/pull/1",
      tldr: "Plan review now runs on flash by default.",
      untrackedBlock: "",
      countsLine: "5 findings fixed, none changed behavior",
      cleanup: {
        kind: "record",
        record: {
          at: "2026-01-01T00:00:00.000Z",
          status: "ok",
          summary: "0 rows",
          ran: true,
        },
      },
    });
    const lines = out.split("\n");
    expect(lines[0]).toBe("TLDR: Plan review now runs on flash by default.");
    expect(out).toContain("UNTRACKED: none");
    expect(out).toContain("5 findings fixed, none changed behavior");
    expect(out).toContain("CLEANUP: reap ok — 0 rows");
    expect(out).not.toContain("(recorded");
    expect(lines[lines.length - 1]).toBe("MERGED");
  });

  it("merged: cleanup UNCLEAN collapses to the one-row pm summary (no timestamp, no re-run bullet)", () => {
    const out = render({
      status: "merged",
      lens: "pm",
      prUrl: "https://x/pull/1",
      untrackedBlock: "",
      cleanup: {
        kind: "record",
        record: {
          at: "2026-01-01T00:00:00.000Z",
          status: "unclean",
          summary: "1 stray process",
          ran: true,
        },
      },
    });
    expect(out).toContain("CLEANUP: REAP UNCLEAN — 1 stray process");
    expect(out).not.toContain("(recorded");
    expect(out).not.toContain("re-run:");
  });

  it("merged: cleanup stale collapses to the one-row pm summary", () => {
    const out = render({
      status: "merged",
      lens: "pm",
      prUrl: "https://x/pull/1",
      untrackedBlock: "",
      cleanup: {
        kind: "stale",
        record: {
          at: "2026-01-01T00:00:00.000Z",
          status: "ok",
          summary: "no live processes",
          ran: true,
        },
      },
    });
    expect(out).toContain(
      "CLEANUP: REAP NOT RECORDED (stale) — this render's reap did not run",
    );
    expect(out).not.toContain("(recorded");
    expect(out).not.toContain("re-run:");
  });

  it("merged: cleanup missing-record collapses to the one-row pm summary", () => {
    const out = render({
      status: "merged",
      lens: "pm",
      prUrl: "https://x/pull/1",
      untrackedBlock: "",
      cleanup: { kind: "missing-record" },
    });
    expect(out).toContain(
      "CLEANUP: REAP NOT RECORDED — the terminal-state reap did not run",
    );
    expect(out).not.toContain("re-run:");
  });

  it("merged: cleanup no-state collapses to the one-row pm summary", () => {
    const out = render({
      status: "merged",
      lens: "pm",
      prUrl: "https://x/pull/1",
      untrackedBlock: "",
      cleanup: { kind: "no-state" },
    });
    expect(out).toContain(
      "CLEANUP: unknown — no pipeline state file for this run",
    );
  });

  it("needs-human: TLDR first, untracked row, NEXT ACTION, sentinel last", () => {
    const out = render({
      status: "needs-human",
      lens: "pm",
      reason: "verify-exhausted",
      tldr: "Verify retries are exhausted.",
      untrackedBlock: "",
    });
    const lines = out.split("\n");
    expect(lines[0]).toBe("TLDR: Verify retries are exhausted.");
    expect(out).toContain("UNTRACKED: none");
    expect(lines[lines.length - 1]).toBe("NEEDS HUMAN: verify-exhausted");
  });

  it("cancelled: TLDR first, sentinel last", () => {
    const out = render({
      status: "cancelled",
      lens: "pm",
      tldr: "The user cancelled at plan review.",
    });
    const lines = out.split("\n");
    expect(lines[0]).toBe("TLDR: The user cancelled at plan review.");
    expect(lines[lines.length - 1]).toBe("cancelled");
  });

  it("awaiting-approval: TLDR is the last line (path bullets stay last otherwise), suppressNone drops the none rows", () => {
    const out = render({
      status: "awaiting-approval",
      lens: "pm",
      echoProse: true,
      tldr: "CI waiting becomes crash-proof.",
      planFile: "/work/.flow-tmp/plan.md",
    });
    expect(out).not.toContain("- PR URL: none");
    expect(out).toContain(
      "- Plan file: [/work/.flow-tmp/plan.md](file:///work/.flow-tmp/plan.md)",
    );
    expect(out).toContain("TLDR: CI waiting becomes crash-proof.");
  });

  it("awaiting-approval: pm lens omits UNTRACKED entirely when there are no carried items", () => {
    const out = render({
      status: "awaiting-approval",
      lens: "pm",
      tldr: "one sentence",
      worktree: "/work",
      planFile: "/work/.flow-tmp/plan.md",
    });
    expect(out).not.toContain("UNTRACKED");
  });

  it("awaiting-approval: pm lens renders UNTRACKED above the path bullets when items are carried over", () => {
    const out = render({
      status: "awaiting-approval",
      lens: "pm",
      tldr: "one sentence",
      worktree: "/work",
      planFile: "/work/.flow-tmp/plan.md",
      untrackedBlock: "  - #1 carried item (reply: file #1 / drop #1)",
    });
    const lines = out.split("\n");
    const untrackedIdx = lines.findIndex((l) => l.startsWith("UNTRACKED"));
    const worktreeIdx = lines.indexOf("  - /work");
    const planIdx = lines.indexOf("  - /work/.flow-tmp/plan.md");
    expect(untrackedIdx).toBeGreaterThan(-1);
    expect(untrackedIdx).toBeLessThan(worktreeIdx);
    // Path bullets stay the trailing content (before the TLDR prepend).
    expect(planIdx).toBe(worktreeIdx + 1);
    expect(out).toContain("#1 carried item");
  });

  it("awaiting-approval: dev lens never renders UNTRACKED, even with items carried over", () => {
    const out = render({
      status: "awaiting-approval",
      lens: "dev",
      worktree: "/work",
      planFile: "/work/.flow-tmp/plan.md",
      untrackedBlock: "  - #1 carried item (reply: file #1 / drop #1)",
    });
    expect(out).not.toContain("UNTRACKED");
  });

  it("a 36-word --tldr truncates at the word boundary rather than failing the render", () => {
    const words = Array.from(
      { length: TLDR_MAX_WORDS + 1 },
      (_, i) => `w${i + 1}`,
    );
    const clamped = clampTldr(words.join(" "));
    const out = render({
      status: "gated",
      lens: "pm",
      prUrl: "https://x/pull/1",
      tldr: clamped.text,
    });
    expect(out.split("\n")[0]).toBe(`TLDR: ${clamped.text}`);
    expect(clamped.text.endsWith("…")).toBe(true);
  });

  it("TLDR renders on every status, including awaiting-approval and cancelled, dev lens too", () => {
    for (const input of [
      { status: "merged" as const, prUrl: "https://x/pull/1" },
      { status: "gated" as const, prUrl: "https://x/pull/1" },
      { status: "needs-human" as const, reason: "verify-exhausted" },
      { status: "cancelled" as const },
      { status: "awaiting-approval" as const },
    ]) {
      const out = render({ ...input, tldr: "one sentence" });
      expect(out.split("\n")[0]).toBe("TLDR: one sentence");
    }
  });

  it("absent --tldr omits the row entirely on every status and lens", () => {
    for (const lens of ["pm", "dev"] as const) {
      const out = render({ status: "gated", lens, prUrl: "https://x/pull/1" });
      expect(out).not.toContain("TLDR:");
    }
  });

  it("dev lens (explicit) reproduces the default (omitted-lens) shape byte-for-byte", () => {
    const inputs = {
      status: "gated" as const,
      prUrl: "https://x/pull/1",
      why: "2 unchecked test steps",
      validationItems: ["one", "two"],
    };
    expect(render({ ...inputs, lens: "dev" })).toBe(render(inputs));
  });
});

describe("universal sentinel invariant", () => {
  const sentinelCases: Array<{
    name: string;
    input: Parameters<typeof render>[0];
    expected: string;
  }> = [
    {
      name: "merged sentinel byte-exact",
      input: { status: "merged", prUrl: "https://example/pr/1" },
      expected: "MERGED",
    },
    {
      name: "gated sentinel includes URL",
      input: {
        status: "gated",
        prUrl: "https://example/pr/1",
        validationItems: ["x"],
      },
      expected: "GATED: https://example/pr/1",
    },
    {
      name: "needs-human sentinel includes reason tag",
      input: { status: "needs-human", reason: "verify-exhausted" },
      expected: "NEEDS HUMAN: verify-exhausted",
    },
    {
      name: "cancelled sentinel is literal",
      input: { status: "cancelled", why: "user cancelled" },
      expected: "cancelled",
    },
  ];
  for (const c of sentinelCases) {
    it(c.name, () => {
      const out = render(c.input);
      expect(finalLine(out)).toBe(c.expected);
      // No trailing whitespace, no trailing newline counted in the
      // assertion: the final character of stdout is the last non-empty
      // line's last char.
      expect(out.endsWith("\n")).toBe(false);
      expect(out.endsWith(" ")).toBe(false);
      expect(out.endsWith("\t")).toBe(false);
    });

    it(`${c.name} — --echo-prose is a strict no-op`, () => {
      const without = render(c.input);
      const withFlag = render({ ...c.input, echoProse: true });
      // --echo-prose fires ONLY on awaiting-approval; the four sentinel
      // statuses are byte-for-byte identical with or without the flag, and
      // their final line is still the exact sentinel.
      expect(withFlag).toBe(without);
      expect(withFlag).not.toContain("flow-echo-recap");
      expect(finalLine(withFlag)).toBe(c.expected);
    });

    it(`${c.name} — --cleanup keeps the sentinel byte-exact final line`, () => {
      const cleanup: CleanupInput = {
        kind: "record",
        record: {
          at: "2026-01-01T00:00:00.000Z",
          status: "ok",
          summary: "no live processes",
          ran: true,
        },
      };
      const withCleanup = render({ ...c.input, cleanup });
      expect(finalLine(withCleanup)).toBe(c.expected);
      expect(withCleanup).toContain("CLEANUP: reap ok");
    });
  }

  it("awaiting-approval — --cleanup is a strict no-op", () => {
    const base = {
      status: "awaiting-approval" as const,
      why: "plan ready for review",
    };
    const without = render(base);
    const cleanup: CleanupInput = {
      kind: "record",
      record: {
        at: "2026-01-01T00:00:00.000Z",
        status: "ok",
        summary: "no live processes",
        ran: true,
      },
    };
    const withCleanup = render({ ...base, cleanup });
    // renderAwaitingApproval never reads inputs.cleanup — mirrors
    // --echo-prose's own no-op discipline on the other four statuses.
    expect(withCleanup).toBe(without);
    expect(withCleanup).not.toContain("CLEANUP");
  });
});

describe("renderCleanup", () => {
  it("pins the ok-record line", () => {
    expect(
      renderCleanup({
        kind: "record",
        record: {
          at: "2026-01-01T00:00:00.000Z",
          status: "ok",
          summary: "no live processes",
          ran: true,
        },
      }),
    ).toEqual([
      "CLEANUP: reap ok — no live processes (recorded 2026-01-01T00:00:00.000Z)",
    ]);
  });

  it("pins the unclean-record line plus its re-run follow-on", () => {
    expect(
      renderCleanup({
        kind: "record",
        record: {
          at: "2026-01-01T00:00:00.000Z",
          status: "unclean",
          summary: "1 still-alive process",
          ran: true,
          problems: ["registry: still-alive=1"],
        },
      }),
    ).toEqual([
      "CLEANUP: REAP UNCLEAN — 1 still-alive process (recorded 2026-01-01T00:00:00.000Z)",
      "  - re-run: flow-browser-teardown --reap --dry-run",
    ]);
  });

  it("pins the missing-record line plus its re-run follow-on", () => {
    expect(renderCleanup({ kind: "missing-record" })).toEqual([
      "CLEANUP: REAP NOT RECORDED — the terminal-state reap did not run; spawned processes may still be alive",
      "  - re-run: flow-browser-teardown --reap --dry-run",
    ]);
  });

  it("pins the stale line plus its re-run follow-on", () => {
    expect(
      renderCleanup({
        kind: "stale",
        record: {
          at: "2025-12-31T00:00:00.000Z",
          status: "ok",
          summary: "no live processes",
          ran: true,
        },
      }),
    ).toEqual([
      "CLEANUP: REAP NOT RECORDED (stale) — this render's reap did not run; the record shown is from an earlier attempt (2025-12-31T00:00:00.000Z)",
      "  - re-run: flow-browser-teardown --reap --dry-run",
    ]);
  });

  it("pins the no-state line with no follow-on", () => {
    expect(renderCleanup({ kind: "no-state" })).toEqual([
      "CLEANUP: unknown — no pipeline state file for this run",
    ]);
  });
});

describe("parseArgs", () => {
  it("accepts the after-merge and needs-install item files", () => {
    const args = parseArgs([
      "--status",
      "gated",
      "--after-merge-items-file",
      "/tmp/am",
      "--needs-install-file",
      "/tmp/ni",
    ]);
    expect(args).toMatchObject({
      afterMergeItemsFile: "/tmp/am",
      needsInstallFile: "/tmp/ni",
    });
  });

  it("accepts every documented flag", () => {
    const args = parseArgs([
      "--status",
      "gated",
      "--pr-url",
      "https://example/pr/1",
      "--why",
      "2 items",
      "--reason",
      "ignored-for-gated",
      "--validation-items-file",
      "/tmp/nonexistent",
      "--deferred-file",
      "/tmp/nonexistent2",
      "--worktree",
      "/w",
      "--plan-file",
      "/w/p.md",
    ]);
    expect("error" in args).toBe(false);
    if ("error" in args) return;
    expect(args.status).toBe("gated");
    expect(args.prUrl).toBe("https://example/pr/1");
    expect(args.why).toBe("2 items");
    expect(args.reason).toBe("ignored-for-gated");
    expect(args.validationItemsFile).toBe("/tmp/nonexistent");
    expect(args.deferredFile).toBe("/tmp/nonexistent2");
    expect(args.worktree).toBe("/w");
    expect(args.planFile).toBe("/w/p.md");
  });

  it("accepts --tldr, --lens, --untracked-file, --counts-line", () => {
    const args = parseArgs([
      "--status",
      "gated",
      "--tldr",
      "one sentence",
      "--lens",
      "pm",
      "--untracked-file",
      "/tmp/untracked.txt",
      "--counts-line",
      "3 findings fixed, 1 deferred",
    ]);
    expect("error" in args).toBe(false);
    if ("error" in args) return;
    expect(args.tldr).toBe("one sentence");
    expect(args.lens).toBe("pm");
    expect(args.untrackedFile).toBe("/tmp/untracked.txt");
    expect(args.countsLine).toBe("3 findings fixed, 1 deferred");
  });

  it("rejects an unknown --status value", () => {
    const r = parseArgs(["--status", "bogus"]);
    expect(r).toHaveProperty("error");
  });

  it("rejects an unknown flag", () => {
    const r = parseArgs(["--status", "merged", "--bogus", "x"]);
    expect(r).toHaveProperty("error");
  });

  it("requires --status", () => {
    const r = parseArgs([]);
    expect(r).toHaveProperty("error");
  });

  it("rejects a flag with no value", () => {
    const r = parseArgs(["--status", "merged", "--pr-url"]);
    expect(r).toHaveProperty("error");
  });

  it("accepts --validation-items-file pointing at a nonexistent path (suppression deferred to render)", () => {
    const r = parseArgs([
      "--status",
      "gated",
      "--validation-items-file",
      "/definitely/does/not/exist",
    ]);
    expect("error" in r).toBe(false);
  });

  it("--cleanup is a boolean flag with no value, same shape as --echo-prose", () => {
    const r = parseArgs(["--status", "merged", "--cleanup"]);
    expect("error" in r).toBe(false);
    if ("error" in r) return;
    expect(r.cleanup).toBe(true);
  });

  it("accepts --slug (space-separated), scoping the terminal-phase write", () => {
    const r = parseArgs(["--status", "merged", "--slug", "some-slug"]);
    expect("error" in r).toBe(false);
    if ("error" in r) return;
    expect(r.slug).toBe("some-slug");
  });
});

describe("run (end-to-end CLI)", () => {
  it("writes a gated block to stdout and returns 0", () => {
    const itemsPath = path.join(tmpRoot, "items.txt");
    fs.writeFileSync(itemsPath, "- one\n- two\n");
    // Capture stdout by hijacking process.stdout.write briefly.
    const original = process.stdout.write.bind(process.stdout);
    let captured = "";
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      const rc = run(
        [
          "--status",
          "gated",
          "--pr-url",
          "https://example/pr/1",
          "--why",
          "2 items remain",
          "--validation-items-file",
          itemsPath,
          "--lens",
          "dev",
          "--slug",
          "gate-write-test-slug",
        ],
        // LOAD-BEARING TEST SAFETY: run() now finalizes phase as a side
        // effect (bin/lib/phase-advance.ts's finalizePhase). Every spec
        // that hits a real --status must thread an explicit stateDir +
        // a scoped --slug, or a bare `npm run test` inside a flow pane
        // (FLOW_SLUG set) would stamp phase: gated onto the developer's
        // live pipeline state file. No seeded state exists for this
        // slug, so the finalize is a harmless no-state no-op.
        { stateDir: tmpRoot },
      );
      expect(rc).toBe(0);
    } finally {
      process.stdout.write = original;
    }
    const lines = captured.split("\n").filter((l) => l !== "");
    expect(lines[0]).toBe("STATUS: GATED");
    expect(lines[lines.length - 1]).toBe("GATED: https://example/pr/1");
    // The resolved --slug reaches the manual-merge command.
    expect(captured).toContain(
      "flow-merge-guard merge 1 --slug gate-write-test-slug",
    );
  });

  it("reads --after-merge-items-file and --needs-install-file into their own rows", () => {
    const am = path.join(tmpRoot, "am.txt");
    const ni = path.join(tmpRoot, "ni.txt");
    const vi_ = path.join(tmpRoot, "vi.txt");
    fs.writeFileSync(am, "- After merge: run `flow manage` window\n");
    fs.writeFileSync(
      ni,
      JSON.stringify([
        { item: "Check `flow-foo` works", name: "flow-foo", kind: "helper" },
      ]),
    );
    fs.writeFileSync(vi_, "- Check `flow-foo` works\n");
    const original = process.stdout.write.bind(process.stdout);
    let captured = "";
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      const rc = run(
        [
          "--status",
          "gated",
          "--pr-url",
          "https://example/pr/1",
          "--lens",
          "pm",
          "--validation-items-file",
          vi_,
          "--after-merge-items-file",
          am,
          "--needs-install-file",
          ni,
          "--slug",
          "gate-files-test-slug",
        ],
        { stateDir: tmpRoot },
      );
      expect(rc).toBe(0);
    } finally {
      process.stdout.write = original;
    }
    expect(captured).toContain(
      "MANUAL ACTION:\n  after merge: run `flow manage`",
    );
    expect(captured).toContain("run `bun bin/flow-foo.ts` in the worktree");
  });

  it("silently suppresses FOLLOW-UPS when deferred file is missing on disk", () => {
    const original = process.stdout.write.bind(process.stdout);
    let captured = "";
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      const rc = run(
        [
          "--status",
          "merged",
          "--pr-url",
          "https://example/pr/1",
          "--deferred-file",
          "/this/path/does/not/exist.txt",
          "--lens",
          "dev",
          "--slug",
          "merged-missing-deferred-slug",
        ],
        // See the LOAD-BEARING TEST SAFETY note above.
        { stateDir: tmpRoot },
      );
      expect(rc).toBe(0);
    } finally {
      process.stdout.write = original;
    }
    expect(captured).not.toContain("FOLLOW-UPS");
    expect(captured.trimEnd().endsWith("MERGED")).toBe(true);
  });

  it("silently suppresses FOLLOW-UPS when deferred file is empty", () => {
    const emptyPath = path.join(tmpRoot, "empty.txt");
    fs.writeFileSync(emptyPath, "");
    const original = process.stdout.write.bind(process.stdout);
    let captured = "";
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      run(
        [
          "--status",
          "merged",
          "--pr-url",
          "https://example/pr/1",
          "--deferred-file",
          emptyPath,
          "--lens",
          "dev",
          "--slug",
          "merged-empty-deferred-slug",
        ],
        { stateDir: tmpRoot },
      );
    } finally {
      process.stdout.write = original;
    }
    expect(captured).not.toContain("FOLLOW-UPS");
  });

  // Symmetry with the two deferred-file suppression tests above:
  // --validation-items-file shares the same readFileOrEmpty +
  // parseValidationItems suppression contract, so a missing-on-disk
  // path and an empty file must both produce zero bulleted items.
  it("silently suppresses validation bullets when validation-items file is missing on disk", () => {
    const original = process.stdout.write.bind(process.stdout);
    let captured = "";
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      const rc = run(
        [
          "--status",
          "gated",
          "--pr-url",
          "https://example/pr/1",
          "--validation-items-file",
          "/this/path/does/not/exist.txt",
          "--lens",
          "dev",
          "--slug",
          "gated-missing-items-slug",
        ],
        { stateDir: tmpRoot },
      );
      expect(rc).toBe(0);
    } finally {
      process.stdout.write = original;
    }
    // No bulleted item lines (matching the "  - " prefix the gated
    // branch uses for validation items).
    const bullets = captured.split("\n").filter((l) => l.startsWith("  - "));
    expect(bullets).toEqual([]);
    expect(captured.trimEnd().endsWith("GATED: https://example/pr/1")).toBe(
      true,
    );
  });

  it("silently suppresses validation bullets when validation-items file is empty", () => {
    const emptyPath = path.join(tmpRoot, "empty-items.txt");
    fs.writeFileSync(emptyPath, "");
    const original = process.stdout.write.bind(process.stdout);
    let captured = "";
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      const rc = run(
        [
          "--status",
          "gated",
          "--pr-url",
          "https://example/pr/1",
          "--validation-items-file",
          emptyPath,
          "--lens",
          "dev",
          "--slug",
          "gated-empty-items-slug",
        ],
        { stateDir: tmpRoot },
      );
      expect(rc).toBe(0);
    } finally {
      process.stdout.write = original;
    }
    const bullets = captured.split("\n").filter((l) => l.startsWith("  - "));
    expect(bullets).toEqual([]);
  });

  it("returns 2 on bad args", () => {
    const original = process.stderr.write.bind(process.stderr);
    let captured = "";
    process.stderr.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stderr.write;
    try {
      const rc = run(["--status", "bogus"]);
      expect(rc).toBe(2);
    } finally {
      process.stderr.write = original;
    }
    expect(captured).toContain("flow-gate-summary:");
    expect(captured).toContain("usage:");
  });

  function captureStdout(fn: () => number): { rc: number; out: string } {
    const original = process.stdout.write.bind(process.stdout);
    let captured = "";
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      const rc = fn();
      return { rc, out: captured };
    } finally {
      process.stdout.write = original;
    }
  }

  function seedState(slug: string, overrides: Partial<PipelineState> = {}) {
    writeState(
      {
        slug,
        phase: "merged",
        repo: "/tmp/repo",
        updatedAt: "2026-01-01T00:00:00.000Z",
        ...overrides,
      },
      tmpRoot,
    );
  }

  it("keeps the sentinel line byte-exact and escape-free in EVERY link mode, for every status", () => {
    const cases: { args: string[]; slug: string; expected: string }[] = [
      {
        args: ["--status", "merged", "--pr-url", "https://example/pr/1"],
        slug: "escape-check-merged",
        expected: "MERGED",
      },
      {
        args: ["--status", "gated", "--pr-url", "https://example/pr/1"],
        slug: "escape-check-gated",
        expected: "GATED: https://example/pr/1",
      },
      {
        args: [
          "--status",
          "needs-human",
          "--pr-url",
          "https://example/pr/1",
          "--reason",
          "some-reason",
        ],
        slug: "escape-check-needs-human",
        expected: "NEEDS HUMAN: unclassified: some-reason",
      },
      {
        args: ["--status", "cancelled"],
        slug: "escape-check-cancelled",
        expected: "cancelled",
      },
    ];
    // Loop BOTH dimensions. Terminal mode alone under-tests the contract:
    // a markdown-mode regression rendering `GATED: [url](url)` carries no
    // escape bytes at all, so an escape-only assertion passes it. Asserting
    // the exact sentinel text is what actually pins "never linkified, in
    // any mode" — `GATED: <url>` being the trap, a sentinel that CONTAINS
    // a URL and so looks linkifiable.
    for (const mode of ["terminal", "markdown", "plain"] as const) {
      for (const { args, slug, expected } of cases) {
        const { rc, out } = captureStdout(() =>
          run([...args, "--link-mode", mode, "--slug", `${slug}-${mode}`], {
            stateDir: tmpRoot,
          }),
        );
        expect(rc).toBe(0);
        const lines = out.split("\n").filter((l) => l !== "");
        const sentinel = lines[lines.length - 1];
        expect(sentinel).not.toContain("\x1b");
        expect(sentinel).toBe(expected);
      }
    }
  });

  it("renders the AWAITING-APPROVAL path bullets as links in a non-plain mode", () => {
    // Regression pin: every other render() call omits linkMode, so under
    // vitest resolveLinkMode() returns "plain" and linkPath() is a no-op on
    // these two lines — 2 of Task 2's 5 call sites, and the exact surface
    // the feature exists for. Reverting them to bare paths, or swapping
    // linkPath->linkUrl, would otherwise keep the whole suite green.
    for (const mode of ["terminal", "markdown"] as const) {
      const { rc, out } = captureStdout(() =>
        run(
          [
            "--status",
            "awaiting-approval",
            "--worktree",
            "/tmp/wt",
            "--plan-file",
            "/tmp/wt/.flow-tmp/plan.md",
            "--link-mode",
            mode,
            "--slug",
            `bullets-${mode}`,
          ],
          { stateDir: tmpRoot },
        ),
      );
      expect(rc).toBe(0);
      const bullets = out.split("\n").filter((l) => l.startsWith("  - "));
      expect(bullets).toHaveLength(2);
      for (const b of bullets) {
        if (mode === "terminal") {
          expect(b).toContain("\x1b]8;;file:///");
        } else {
          expect(b).toContain("](file:///");
        }
      }
      // The visible label stays the raw path verbatim — the module invariant.
      expect(bullets[0]).toContain("/tmp/wt");
      expect(bullets[1]).toContain("/tmp/wt/.flow-tmp/plan.md");
    }
  });

  it("--link-mode terminal wraps the PR row in an OSC 8 hyperlink", () => {
    const { out } = captureStdout(() =>
      run(
        [
          "--status",
          "gated",
          "--pr-url",
          "https://example/pr/1",
          "--link-mode",
          "terminal",
          "--slug",
          "link-mode-terminal-slug",
        ],
        { stateDir: tmpRoot },
      ),
    );
    expect(out).toContain(
      "PR: \x1b]8;;https://example/pr/1\x1b\\https://example/pr/1\x1b]8;;\x1b\\",
    );
    // The sentinel stays bare even though the PR row above it is linkified.
    expect(out.trimEnd().endsWith("GATED: https://example/pr/1")).toBe(true);
  });

  it("--link-mode markdown wraps the PR row as a markdown link", () => {
    const { out } = captureStdout(() =>
      run(
        [
          "--status",
          "merged",
          "--pr-url",
          "https://example/pr/1",
          "--link-mode",
          "markdown",
          "--slug",
          "link-mode-markdown-slug",
        ],
        { stateDir: tmpRoot },
      ),
    );
    expect(out).toContain("PR: [https://example/pr/1](https://example/pr/1)");
  });

  it("--link-mode plain overrides the autodetect and leaves the PR row bare", () => {
    const { out } = captureStdout(() =>
      run(
        [
          "--status",
          "merged",
          "--pr-url",
          "https://example/pr/1",
          "--link-mode",
          "plain",
          "--slug",
          "link-mode-plain-slug",
        ],
        { stateDir: tmpRoot },
      ),
    );
    expect(out).toContain("PR: https://example/pr/1");
    expect(out).not.toContain("\x1b");
  });

  it("rejects an unrecognised --link-mode value with a usage error", () => {
    const original = process.stderr.write.bind(process.stderr);
    let captured = "";
    process.stderr.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stderr.write;
    try {
      const rc = run(["--status", "merged", "--link-mode", "bogus"]);
      expect(rc).toBe(2);
    } finally {
      process.stderr.write = original;
    }
    expect(captured).toContain("--link-mode must be one of");
    expect(captured).toContain("usage:");
  });

  it("awaiting-approval run: measures session context for the NEXT ACTION line", () => {
    const projects = fs.mkdtempSync(path.join(tmpRoot, "projects-"));
    fs.mkdirSync(path.join(projects, "proj"));
    fs.writeFileSync(
      path.join(projects, "proj", "ctx-sess.jsonl"),
      JSON.stringify({
        type: "assistant",
        message: {
          usage: {
            input_tokens: 6000,
            cache_read_input_tokens: 300000,
            cache_creation_input_tokens: 50000,
          },
        },
      }) + "\n",
    );
    const args = ["--status", "awaiting-approval", "--lens", "dev"];
    const measured = captureStdout(() =>
      run(args, {
        env: { CLAUDE_CODE_SESSION_ID: "ctx-sess" },
        projectsRoot: projects,
        stateDir: tmpRoot,
      }),
    );
    expect(measured.rc).toBe(0);
    expect(measured.out).toContain('reply "approve, then clear" (recommended');
    expect(measured.out).toContain("~356k tokens");
    const missing = captureStdout(() =>
      run(args, {
        env: { CLAUDE_CODE_SESSION_ID: "no-such-sess" },
        projectsRoot: projects,
        stateDir: tmpRoot,
      }),
    );
    expect(missing.rc).toBe(0);
    expect(missing.out).toContain(
      'NEXT ACTION: reply approve (or "approve, then clear" for a fresh context)',
    );
  });

  it("omits CLEANUP entirely when --cleanup is not passed, even with a recorded reap", () => {
    seedState("cleanup-flag-off-slug", {
      reap: {
        at: "2026-01-01T00:05:00.000Z",
        status: "ok",
        summary: "no live processes",
        ran: true,
      },
    });
    const { rc, out } = captureStdout(() =>
      run(["--status", "merged", "--lens", "dev"], {
        env: { FLOW_SLUG: "cleanup-flag-off-slug" },
        stateDir: tmpRoot,
      }),
    );
    expect(rc).toBe(0);
    expect(out).not.toContain("CLEANUP");
  });

  it("--cleanup renders a fresh record when reap.at is newer than updatedAt", () => {
    seedState("cleanup-fresh-slug", {
      reap: {
        at: "2026-01-01T00:05:00.000Z",
        status: "ok",
        summary: "no live processes",
        ran: true,
      },
    });
    const { rc, out } = captureStdout(() =>
      run(["--status", "merged", "--cleanup", "--lens", "dev"], {
        env: { FLOW_SLUG: "cleanup-fresh-slug" },
        stateDir: tmpRoot,
      }),
    );
    expect(rc).toBe(0);
    expect(out).toContain("CLEANUP: reap ok — no live processes");
    expect(out).not.toContain("stale");
  });

  it("--cleanup renders the stale line when reap.at predates updatedAt", () => {
    seedState("cleanup-stale-slug", {
      updatedAt: "2026-01-02T00:00:00.000Z",
      reap: {
        at: "2026-01-01T00:00:00.000Z",
        status: "ok",
        summary: "no live processes",
        ran: true,
      },
    });
    const { rc, out } = captureStdout(() =>
      run(["--status", "merged", "--cleanup", "--lens", "dev"], {
        env: { FLOW_SLUG: "cleanup-stale-slug" },
        stateDir: tmpRoot,
      }),
    );
    expect(rc).toBe(0);
    expect(out).toContain("CLEANUP: REAP NOT RECORDED (stale)");
  });

  it("degrades to fresh (never a false stale alarm) when either timestamp is unparseable", () => {
    seedState("cleanup-badtime-slug", {
      updatedAt: "not-a-real-date",
      reap: {
        at: "2026-01-01T00:00:00.000Z",
        status: "ok",
        summary: "no live processes",
        ran: true,
      },
    });
    const { rc, out } = captureStdout(() =>
      run(["--status", "merged", "--cleanup", "--lens", "dev"], {
        env: { FLOW_SLUG: "cleanup-badtime-slug" },
        stateDir: tmpRoot,
      }),
    );
    expect(rc).toBe(0);
    expect(out).toContain("CLEANUP: reap ok");
    expect(out).not.toContain("stale");
  });

  it("--cleanup renders unknown when no state file exists for the resolved slug", () => {
    const { rc, out } = captureStdout(() =>
      run(["--status", "merged", "--cleanup", "--lens", "dev"], {
        env: { FLOW_SLUG: "cleanup-missing-slug" },
        stateDir: tmpRoot,
      }),
    );
    expect(rc).toBe(0);
    expect(out).toContain(
      "CLEANUP: unknown — no pipeline state file for this run",
    );
  });

  it("--cleanup renders REAP NOT RECORDED when state exists but carries no reap field", () => {
    seedState("cleanup-norecord-slug");
    const { rc, out } = captureStdout(() =>
      run(["--status", "merged", "--cleanup", "--lens", "dev"], {
        env: { FLOW_SLUG: "cleanup-norecord-slug" },
        stateDir: tmpRoot,
      }),
    );
    expect(rc).toBe(0);
    expect(out).toContain(
      "CLEANUP: REAP NOT RECORDED — the terminal-state reap did not run",
    );
  });

  it("--lens pm renders the pm shape end-to-end; never touches the real config (injected read)", () => {
    const untrackedPath = path.join(tmpRoot, "untracked.txt");
    fs.writeFileSync(
      untrackedPath,
      "  - #1 found a bug (reply: file #1 / drop #1)\n",
    );
    const { rc, out } = captureStdout(() =>
      run(
        [
          "--status",
          "gated",
          "--pr-url",
          "https://example/pr/1",
          "--tldr",
          "Two hand checks remain.",
          "--lens",
          "pm",
          "--untracked-file",
          untrackedPath,
          "--counts-line",
          "3 findings fixed, 1 deferred",
          "--slug",
          "lens-pm-slug",
        ],
        { read: () => ({ output: { lens: "dev" } }), stateDir: tmpRoot },
      ),
    );
    expect(rc).toBe(0);
    // The explicit --lens flag beats the injected config value.
    expect(out.split("\n")[0]).toBe("TLDR: Two hand checks remain.");
    expect(out).toContain(
      "UNTRACKED: #1 found a bug (reply: file #1 / drop #1)",
    );
    expect(out).toContain("3 findings fixed, 1 deferred");
  });

  it("a 36-word --tldr warns on stderr, truncates, and still exits 0", () => {
    const words = Array.from(
      { length: TLDR_MAX_WORDS + 1 },
      (_, i) => `w${i + 1}`,
    );
    const originalErr = process.stderr.write.bind(process.stderr);
    let stderrCaptured = "";
    process.stderr.write = ((chunk: unknown) => {
      stderrCaptured += String(chunk);
      return true;
    }) as typeof process.stderr.write;
    let stdoutOut = "";
    try {
      const { rc, out } = captureStdout(() =>
        run(
          [
            "--status",
            "gated",
            "--pr-url",
            "https://example/pr/1",
            "--tldr",
            words.join(" "),
            "--lens",
            "dev",
            "--slug",
            "tldr-truncate-slug",
          ],
          { stateDir: tmpRoot },
        ),
      );
      stdoutOut = out;
      expect(rc).toBe(0);
    } finally {
      process.stderr.write = originalErr;
    }
    expect(stderrCaptured).toContain(
      `flow-gate-summary: --tldr truncated to ${TLDR_MAX_WORDS} words (got ${TLDR_MAX_WORDS + 1})`,
    );
    expect(stdoutOut.split("\n")[0].endsWith("…")).toBe(true);
  });

  it("absent --lens falls through to config; with nothing recorded it resolves to pm", () => {
    // run() (the CLI) must resolve to `pm` by default (flag > config >
    // "pm") even though render()'s own default is `dev` for test-pin
    // stability — asserting two pm-only markers (the NEXT ACTION phrasing
    // AND the always-present UNTRACKED row) makes this a real proof of
    // lens divergence, not just a "didn't crash" smoke check.
    const { rc, out } = captureStdout(() =>
      run(
        [
          "--status",
          "gated",
          "--pr-url",
          "https://example/pr/1",
          "--slug",
          "default-lens-slug",
        ],
        { read: () => ({}), stateDir: tmpRoot },
      ),
    );
    expect(rc).toBe(0);
    expect(out).toContain("NEXT ACTION: tick the items above, then:");
    expect(out).toContain("UNTRACKED: none");
    expect(out).not.toContain("NEXT ACTION: validate then run:");
  });

  describe("terminal phase finalize (bin/lib/phase-advance.ts's finalizePhase)", () => {
    it.each(["merged", "gated", "needs-human", "cancelled"] as const)(
      "records phase: %s in state.json after a successful render",
      (status) => {
        const slug = `finalize-${status}-slug`;
        seedState(slug, { phase: "gating" });
        const { rc } = captureStdout(() =>
          run(["--status", status, "--slug", slug], { stateDir: tmpRoot }),
        );
        expect(rc).toBe(0);
        const state = readState(slug, tmpRoot);
        expect(state?.phase).toBe(status);
        expect(state?.phaseLog).toHaveLength(1);
      },
    );

    it("awaiting-approval records nothing (not a terminal status)", () => {
      const slug = "finalize-awaiting-approval-slug";
      seedState(slug, { phase: "gating" });
      const { rc } = captureStdout(() =>
        run(["--status", "awaiting-approval", "--slug", slug], {
          stateDir: tmpRoot,
        }),
      );
      expect(rc).toBe(0);
      expect(readState(slug, tmpRoot)?.phase).toBe("gating");
      expect(readState(slug, tmpRoot)?.phaseLog ?? []).toHaveLength(0);
    });

    it("an injected stdout write failure leaves the state file byte-identical, returns exactly 1, and logs the specific broken-pipe reason (render-before-write safety property)", () => {
      const slug = "finalize-broken-pipe-slug";
      seedState(slug, { phase: "gating" });
      const statePath = path.join(tmpRoot, `${slug}.json`);
      const before = fs.readFileSync(statePath, "utf8");
      const original = process.stdout.write.bind(process.stdout);
      process.stdout.write = (() => {
        throw new Error("EPIPE: broken pipe");
      }) as typeof process.stdout.write;
      const originalStderr = process.stderr.write.bind(process.stderr);
      let stderrCaptured = "";
      process.stderr.write = ((chunk: unknown) => {
        stderrCaptured += String(chunk);
        return true;
      }) as typeof process.stderr.write;
      let rc: number;
      try {
        rc = run(["--status", "merged", "--slug", slug], {
          stateDir: tmpRoot,
        });
      } finally {
        process.stdout.write = original;
        process.stderr.write = originalStderr;
      }
      expect(rc).toBe(1);
      const after = fs.readFileSync(statePath, "utf8");
      expect(after).toBe(before);
      expect(stderrCaptured).toContain(
        "flow-gate-summary: failed writing to stdout (EPIPE: broken pipe); not finalizing phase.",
      );
    });

    it("a matching /pull/<n> --pr-url against a state file with that pr set finalizes the phase (the shape production actually uses)", () => {
      const slug = "finalize-pr-url-match-slug";
      seedState(slug, { phase: "gating", pr: 738 });
      const { rc } = captureStdout(() =>
        run(
          [
            "--status",
            "merged",
            "--slug",
            slug,
            "--pr-url",
            "https://github.com/gavingolden/flow/pull/738",
          ],
          { stateDir: tmpRoot },
        ),
      );
      expect(rc).toBe(0);
      const state = readState(slug, tmpRoot);
      expect(state?.phase).toBe("merged");
      expect(state?.phaseLog).toHaveLength(1);
    });

    it("a re-render on an already-terminal pipeline appends no second phaseLog entry (idempotent)", () => {
      const slug = "finalize-idempotent-slug";
      seedState(slug, {
        phase: "merged",
        phaseLog: [{ phase: "merged", at: "2026-01-01T00:00:00.000Z" }],
      });
      const { rc } = captureStdout(() =>
        run(["--status", "merged", "--slug", slug], { stateDir: tmpRoot }),
      );
      expect(rc).toBe(0);
      expect(readState(slug, tmpRoot)?.phaseLog).toHaveLength(1);
    });

    it("--slug scoping: an explicit --slug wins over an ambient FLOW_SLUG env var", () => {
      const explicitSlug = "finalize-explicit-slug";
      const ambientSlug = "finalize-ambient-slug";
      seedState(explicitSlug, { phase: "gating" });
      seedState(ambientSlug, { phase: "gating" });
      const { rc } = captureStdout(() =>
        run(["--status", "merged", "--slug", explicitSlug], {
          stateDir: tmpRoot,
          env: { FLOW_SLUG: ambientSlug },
        }),
      );
      expect(rc).toBe(0);
      expect(readState(explicitSlug, tmpRoot)?.phase).toBe("merged");
      expect(readState(ambientSlug, tmpRoot)?.phase).toBe("gating");
    });

    it("gated -> merged writes (gated is awaiting-human, not finished)", () => {
      const slug = "finalize-gated-merged-slug";
      seedState(slug, { phase: "gated" });
      const { rc } = captureStdout(() =>
        run(["--status", "merged", "--slug", slug], { stateDir: tmpRoot }),
      );
      expect(rc).toBe(0);
      expect(readState(slug, tmpRoot)?.phase).toBe("merged");
    });

    it("merged -> gated is refused (merged is a finished phase)", () => {
      const slug = "finalize-merged-gated-slug";
      seedState(slug, { phase: "merged" });
      const { rc } = captureStdout(() =>
        run(["--status", "gated", "--slug", slug], { stateDir: tmpRoot }),
      );
      expect(rc).toBe(0);
      expect(readState(slug, tmpRoot)?.phase).toBe("merged");
    });

    it("refuses a mismatched-PR finalize (FLOW_SLUG leak guard)", () => {
      const slug = "finalize-pr-mismatch-slug";
      seedState(slug, { phase: "gating", pr: 42 });
      const { rc } = captureStdout(() =>
        run(
          [
            "--status",
            "merged",
            "--pr-url",
            "https://example/pr/99",
            "--slug",
            slug,
          ],
          { stateDir: tmpRoot },
        ),
      );
      expect(rc).toBe(0);
      expect(readState(slug, tmpRoot)?.phase).toBe("gating");
    });

    it("refuses to finalize and leaves state unchanged when the worktree is on the wrong branch", () => {
      const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "gate-summary-finalize-guard-"),
      );
      const worktree = path.join(root, "wt");
      fs.mkdirSync(worktree);
      spawnSync("git", ["init", "-b", "actual-branch"], { cwd: worktree });
      spawnSync("git", ["config", "user.email", "test@example.com"], {
        cwd: worktree,
      });
      spawnSync("git", ["config", "user.name", "Test"], { cwd: worktree });
      spawnSync("git", ["commit", "--allow-empty", "-m", "initial"], {
        cwd: worktree,
      });
      fs.writeFileSync(
        path.join(worktree, ".flow-branch"),
        "expected-branch\n",
      );
      try {
        const slug = "finalize-branch-mismatch-slug";
        seedState(slug, { phase: "gating", worktree });
        const { rc } = captureStdout(() =>
          run(["--status", "merged", "--slug", slug], { stateDir: tmpRoot }),
        );
        expect(rc).toBe(0);
        expect(readState(slug, tmpRoot)?.phase).toBe("gating");
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  });

  describe("Task 7: a needs-human render arms the terminal checkpoint by construction", () => {
    function captureBoth(fn: () => number): {
      rc: number;
      out: string;
      err: string;
    } {
      const originalOut = process.stdout.write.bind(process.stdout);
      const originalErr = process.stderr.write.bind(process.stderr);
      let out = "";
      let err = "";
      process.stdout.write = ((chunk: unknown) => {
        out += String(chunk);
        return true;
      }) as typeof process.stdout.write;
      process.stderr.write = ((chunk: unknown) => {
        err += String(chunk);
        return true;
      }) as typeof process.stderr.write;
      try {
        const rc = fn();
        return { rc, out, err };
      } finally {
        process.stdout.write = originalOut;
        process.stderr.write = originalErr;
      }
    }

    it("a render advancing from implementing arms the marker, writes a four-line body naming the reason and the paused phase, records freshness at site terminal, prints the checkpointed banner, and leaves the sentinel unchanged", () => {
      const slug = "arm-implementing-slug";
      seedState(slug, {
        phase: "implementing",
        phaseLog: [{ phase: "implementing", at: "2026-01-01T00:00:00.000Z" }],
      });
      const { rc, out, err } = captureBoth(() =>
        run(
          [
            "--status",
            "needs-human",
            "--slug",
            slug,
            "--reason",
            "ci-hang",
            "--why",
            "CI appears stalled",
          ],
          { stateDir: tmpRoot },
        ),
      );
      expect(rc).toBe(0);
      expect(out.trim().split("\n").pop()).toBe("NEEDS HUMAN: ci-hang");
      expect(fs.existsSync(checkpointMarkerPath(slug, tmpRoot))).toBe(true);
      const body = fs.readFileSync(checkpointBodyPath(slug, tmpRoot), "utf8");
      expect(body).toContain("ci-hang");
      expect(body).toContain("Paused at phase: implementing");
      const state = readState(slug, tmpRoot);
      expect(state?.checkpoint?.site).toBe("terminal");
      expect(err).toContain("checkpointed: true — site=terminal");
    });

    it("the checkpoint body's Why: uses the per-reason default when --why is absent", () => {
      const slug = "arm-why-default-slug";
      seedState(slug, {
        phase: "implementing",
        phaseLog: [{ phase: "implementing", at: "2026-01-01T00:00:00.000Z" }],
      });
      const { rc } = captureBoth(() =>
        run(
          [
            "--status",
            "needs-human",
            "--slug",
            slug,
            "--reason",
            "verify-exhausted",
          ],
          { stateDir: tmpRoot },
        ),
      );
      expect(rc).toBe(0);
      const body = fs.readFileSync(checkpointBodyPath(slug, tmpRoot), "utf8");
      expect(body).toContain(`Why: ${WHY_BY_REASON["verify-exhausted"]}`);
      expect(body).not.toContain("Why: verify-exhausted");
    });

    it("--reason carrying embedded newlines is one-lined into the checkpoint body, matching --why's sanitization", () => {
      const slug = "arm-reason-newline-slug";
      seedState(slug, {
        phase: "implementing",
        phaseLog: [{ phase: "implementing", at: "2026-01-01T00:00:00.000Z" }],
      });
      const { rc } = captureBoth(() =>
        run(
          [
            "--status",
            "needs-human",
            "--slug",
            slug,
            "--reason",
            "ci-hang\ninjected-line",
          ],
          { stateDir: tmpRoot },
        ),
      );
      expect(rc).toBe(0);
      const body = fs.readFileSync(checkpointBodyPath(slug, tmpRoot), "utf8");
      expect(body).toContain("(unclassified: ci-hang injected-line)");
      expect(body).not.toContain("ci-hang\ninjected-line");
      // 4 body lines (the catch-all's recipe adds its own step lines) plus the
      // trailing newline — the injected line break adds none.
      const recipeLines = NEXT_ACTION_BY_REASON[CATCH_ALL_REASON].split("\n");
      expect(body.split("\n")).toHaveLength(5 + recipeLines.length - 1);
    });

    it("a throw writing the checkpoint body (arm never reached) still emits a false checkpointed banner to stderr", () => {
      const slug = "arm-throw-slug";
      seedState(slug, {
        phase: "implementing",
        phaseLog: [{ phase: "implementing", at: "2026-01-01T00:00:00.000Z" }],
      });
      // Pre-create the checkpoint directory and strip write permission so
      // `fs.writeFileSync(bodyPath, ...)` throws EACCES for this non-root
      // test process — the concrete failure mode the fix handles, without
      // needing to mock the `fs` module itself (writeFileSync can't be
      // redefined on this ESM binding).
      const bodyPath = checkpointBodyPath(slug, tmpRoot);
      const bodyDir = path.dirname(bodyPath);
      fs.mkdirSync(bodyDir, { recursive: true });
      fs.chmodSync(bodyDir, 0o555);
      try {
        const { rc, err } = captureBoth(() =>
          run(
            ["--status", "needs-human", "--slug", slug, "--reason", "ci-hang"],
            { stateDir: tmpRoot },
          ),
        );
        expect(rc).toBe(0);
        expect(err).toContain("checkpointed: false — arm-failed:");
      } finally {
        fs.chmodSync(bodyDir, 0o755);
      }
    });

    it("a fresh unrecorded body newer than every phaseLog entry is left untouched, and the marker still arms", () => {
      const slug = "arm-fresh-unrecorded-slug";
      seedState(slug, {
        phase: "implementing",
        phaseLog: [{ phase: "implementing", at: "2020-01-01T00:00:00.000Z" }],
      });
      const bodyPath = checkpointBodyPath(slug, tmpRoot);
      fs.mkdirSync(path.dirname(bodyPath), { recursive: true });
      const manualNote = "a hand-authored checkpoint note\n";
      fs.writeFileSync(bodyPath, manualNote);
      // Pin the body's mtime into the future so it is deterministically
      // "newer than every phaseLog entry" — including the needs-human
      // entry this very render's finalizePhase call is about to append,
      // which would otherwise race the body's real write time.
      const future = new Date("2030-01-01T00:00:00.000Z");
      fs.utimesSync(bodyPath, future, future);
      const { rc } = captureBoth(() =>
        run(
          ["--status", "needs-human", "--slug", slug, "--reason", "ci-hang"],
          { stateDir: tmpRoot },
        ),
      );
      expect(rc).toBe(0);
      expect(fs.readFileSync(bodyPath, "utf8")).toBe(manualNote);
      expect(fs.existsSync(checkpointMarkerPath(slug, tmpRoot))).toBe(true);
    });

    it("a re-render at an already-needs-human pipeline arms nothing (finalizePhase reports no advance)", () => {
      const slug = "arm-rerender-slug";
      seedState(slug, {
        phase: "needs-human",
        phaseLog: [{ phase: "needs-human", at: "2026-01-01T00:00:00.000Z" }],
      });
      const { rc } = captureBoth(() =>
        run(
          ["--status", "needs-human", "--slug", slug, "--reason", "ci-hang"],
          { stateDir: tmpRoot },
        ),
      );
      expect(rc).toBe(0);
      expect(fs.existsSync(checkpointMarkerPath(slug, tmpRoot))).toBe(false);
    });

    it("--status gated arms nothing", () => {
      const slug = "arm-gated-slug";
      seedState(slug, { phase: "gating" });
      const { rc } = captureBoth(() =>
        run(["--status", "gated", "--slug", slug], { stateDir: tmpRoot }),
      );
      expect(rc).toBe(0);
      expect(fs.existsSync(checkpointMarkerPath(slug, tmpRoot))).toBe(false);
    });

    it("--status merged arms nothing", () => {
      const slug = "arm-merged-slug";
      seedState(slug, { phase: "gating" });
      const { rc } = captureBoth(() =>
        run(["--status", "merged", "--slug", slug], { stateDir: tmpRoot }),
      );
      expect(rc).toBe(0);
      expect(fs.existsSync(checkpointMarkerPath(slug, tmpRoot))).toBe(false);
    });

    it("no resolvable slug arms nothing and still exits 0", () => {
      const { rc } = captureBoth(() =>
        run(["--status", "needs-human", "--reason", "ci-hang"], {
          stateDir: tmpRoot,
          env: {},
        }),
      );
      expect(rc).toBe(0);
    });
  });

  describe("run.terminal telemetry", () => {
    let telemetryHome: string;
    let telemetryPath: string;

    beforeEach(() => {
      telemetryHome = process.env.HOME as string;
      telemetryPath = path.join(
        telemetryHome,
        ".flow",
        "telemetry",
        "events.jsonl",
      );
      fs.rmSync(path.join(telemetryHome, ".flow", "telemetry"), {
        recursive: true,
        force: true,
      });
    });

    afterEach(() => {
      fs.rmSync(path.join(telemetryHome, ".flow", "telemetry"), {
        recursive: true,
        force: true,
      });
    });

    it.each(["merged", "gated", "needs-human", "cancelled"] as const)(
      "records one run.terminal event with status/reason for status: %s",
      (status) => {
        const slug = `terminal-telemetry-${status}-slug`;
        seedState(slug, { phase: "gating" });
        const { rc } = captureStdout(() =>
          run(["--status", status, "--slug", slug, "--reason", "ci-hang"], {
            stateDir: tmpRoot,
          }),
        );
        expect(rc).toBe(0);
        const lines = fs
          .readFileSync(telemetryPath, "utf8")
          .split("\n")
          .filter((l) => l.length > 0)
          .map((l) => JSON.parse(l));
        const terminals = lines.filter((l) => l.event === "run.terminal");
        expect(terminals).toHaveLength(1);
        expect(terminals[0].attrs.status).toBe(status);
        expect(terminals[0].attrs.reason).toBe("ci-hang");
        expect(terminals[0].attrs.reason_detail).toBeNull();
        // reason_listed is a needs-human-only attribute.
        expect("reason_listed" in terminals[0].attrs).toBe(
          status === "needs-human",
        );
      },
    );

    let terminalCase = 0;
    function terminalAttrs(args: string[]) {
      const slug = `terminal-telemetry-case-${++terminalCase}-slug`;
      seedState(slug, { phase: "gating" });
      const { rc } = captureStdout(() =>
        run([...args, "--slug", slug], { stateDir: tmpRoot }),
      );
      expect(rc).toBe(0);
      const rows = fs
        .readFileSync(telemetryPath, "utf8")
        .split("\n")
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l))
        .filter((l) => l.event === "run.terminal");
      expect(rows).toHaveLength(1);
      return rows[0].attrs as Record<string, unknown>;
    }

    it("splits a listed '<class>: <detail>' reason into reason, reason_detail and reason_listed", () => {
      const attrs = terminalAttrs([
        "--status",
        "needs-human",
        "--reason",
        "permission-denied: git push",
      ]);
      expect(attrs.reason).toBe("permission-denied");
      expect(attrs.reason_detail).toBe("git push");
      expect(attrs.reason_listed).toBe(true);
    });

    it("records an unknown name as unclassified, keeps the text and marks it unlisted", () => {
      const attrs = terminalAttrs([
        "--status",
        "needs-human",
        "--reason",
        "made-up-name",
      ]);
      expect(attrs.reason).toBe("unclassified");
      expect(attrs.reason_detail).toBe("made-up-name");
      expect(attrs.reason_listed).toBe(false);
    });

    it("records a missing reason as unclassified with a null detail, unlisted", () => {
      const attrs = terminalAttrs(["--status", "needs-human"]);
      expect(attrs.reason).toBe("unclassified");
      expect(attrs.reason_detail).toBeNull();
      expect(attrs.reason_listed).toBe(false);
    });

    it("a bare 'unclassified' is listed with a null detail", () => {
      const attrs = terminalAttrs([
        "--status",
        "needs-human",
        "--reason",
        "unclassified",
      ]);
      expect(attrs.reason_detail).toBeNull();
      expect(attrs.reason_listed).toBe(true);
    });

    it("caps reason_detail at 200 characters with an ellipsis", () => {
      const attrs = terminalAttrs([
        "--status",
        "needs-human",
        "--reason",
        `worktree-create-failed: ${"x".repeat(500)}`,
      ]);
      const detail = attrs.reason_detail as string;
      expect(detail).toHaveLength(200);
      expect(detail.endsWith("…")).toBe(true);
    });

    it("keeps a gated reason as given with a null detail", () => {
      const attrs = terminalAttrs([
        "--status",
        "gated",
        "--reason",
        "anything at all",
      ]);
      expect(attrs.reason).toBe("anything at all");
      expect(attrs.reason_detail).toBeNull();
      expect("reason_listed" in attrs).toBe(false);
    });

    it("awaiting-approval records no run.terminal event (not a terminal status)", () => {
      const slug = "terminal-telemetry-awaiting-approval-slug";
      seedState(slug, { phase: "gating" });
      const { rc } = captureStdout(() =>
        run(["--status", "awaiting-approval", "--slug", slug], {
          stateDir: tmpRoot,
        }),
      );
      expect(rc).toBe(0);
      expect(fs.existsSync(telemetryPath)).toBe(false);
    });

    it("an injected stdout write failure (broken pipe) records no run.terminal event", () => {
      const slug = "terminal-telemetry-broken-pipe-slug";
      seedState(slug, { phase: "gating" });
      const original = process.stdout.write.bind(process.stdout);
      process.stdout.write = (() => {
        throw new Error("EPIPE: broken pipe");
      }) as typeof process.stdout.write;
      const originalStderr = process.stderr.write.bind(process.stderr);
      process.stderr.write = (() => true) as typeof process.stderr.write;
      let rc: number;
      try {
        rc = run(["--status", "merged", "--slug", slug], {
          stateDir: tmpRoot,
        });
      } finally {
        process.stdout.write = original;
        process.stderr.write = originalStderr;
      }
      expect(rc).toBe(1);
      expect(fs.existsSync(telemetryPath)).toBe(false);
    });
  });

  describe("run-attribution row", () => {
    function runMerged(slug: string, extra: object) {
      return captureStdout(() =>
        run(["--status", "merged", "--slug", slug], {
          stateDir: tmpRoot,
          ...extra,
        }),
      );
    }

    it("appends exactly one row per terminal render and keeps the sentinel last", () => {
      const slug = "attribution-row-slug";
      seedState(slug, { phase: "gating", pr: 7 });
      const logPath = path.join(tmpRoot, "attr", "run-attribution.jsonl");
      const { rc, out } = runMerged(slug, {
        projectsRoot: path.join(tmpRoot, "no-projects"),
        attributionLogPath: logPath,
      });
      expect(rc).toBe(0);
      expect(out.trimEnd().split("\n").pop()).toBe("MERGED");
      const rows = fs
        .readFileSync(logPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        version: 1,
        slug,
        pr: 7,
        status: "merged",
      });
      expect(typeof rows[0].ts).toBe("string");
    });

    it("leaves the exit code and stdout unchanged when the log path is unwritable", () => {
      const slug = "attribution-unwritable-slug";
      seedState(slug, { phase: "gating" });
      const blocker = path.join(tmpRoot, "blocker");
      fs.writeFileSync(blocker, "x");
      const good = runMerged(slug, {
        projectsRoot: path.join(tmpRoot, "no-projects"),
        attributionLogPath: path.join(tmpRoot, "ok", "log.jsonl"),
      });
      seedState(slug, { phase: "gating" });
      const bad = runMerged(slug, {
        projectsRoot: blocker,
        attributionLogPath: path.join(blocker, "sub", "log.jsonl"),
      });
      expect(bad.rc).toBe(0);
      expect(bad.out).toBe(good.out);
    });

    it("writes no row when the slug has no state file", () => {
      const logPath = path.join(tmpRoot, "attr2", "log.jsonl");
      runMerged("attribution-no-state-slug", { attributionLogPath: logPath });
      expect(fs.existsSync(logPath)).toBe(false);
    });
  });
});

describe("flow-gate-summary — UI sign-off evidence (--signoff-file)", () => {
  const ITEMS = [
    "SUBJECTIVE: A at 390 and 1280, dark mode",
    "SUBJECTIVE: B",
    "SUBJECTIVE: C",
    "SUBJECTIVE: D",
  ];
  const signoff: UiSignoff = {
    items: [
      {
        item: ITEMS[0],
        required: ["phone", "desktop", "phone-dark", "desktop-dark"],
        shots: [
          { view: "phone", ref: "https://h.test/a.png" },
          { view: "desktop", ref: "/wt/b.png" },
          { view: "phone-dark", ref: "https://h.test/c.png" },
        ],
        missing: ["desktop-dark"],
        unlabelled: 0,
      },
      {
        item: ITEMS[1],
        required: ["phone", "desktop"],
        shots: [{ view: null, ref: "https://h.test/u.png" }],
        missing: [],
        unlabelled: 1,
      },
      {
        item: ITEMS[2],
        required: ["phone", "desktop"],
        shots: [{ view: "phone", ref: "https://h.test/p.png" }],
        missing: ["desktop"],
        unlabelled: 0,
        partial: "desktop needs login",
      },
      {
        item: ITEMS[3],
        required: ["phone", "desktop"],
        shots: [],
        missing: [],
        unlabelled: 0,
        noScreenshot: "real device only",
      },
    ],
    uiReview: {
      passed: true,
      outcome: "clean",
      judgedSha: "abcdef1234567",
      gatingMajor: 0,
      gatingDefect: 0,
    },
  };
  const base = {
    status: "gated" as const,
    prUrl: "https://x/pull/1",
    validationItems: ITEMS,
    linkMode: "plain" as const,
  };

  it("pm lens: one evidence line directly under each matched item", () => {
    const lines = render({ ...base, lens: "pm", signoff }).split("\n");
    const at = (needle: string): number =>
      lines.findIndex((l) => l.includes(needle));
    expect(lines[at("SUBJECTIVE: A") + 1]).toBe(
      "    shots: phone · desktop · phone-dark — missing: desktop-dark",
    );
    expect(lines[at("SUBJECTIVE: B") + 1]).toBe(
      "    shots: shot — unlabelled: 1 shot",
    );
    expect(lines[at("SUBJECTIVE: C") + 1]).toBe(
      "    shots: phone — missing: desktop — partial: desktop needs login",
    );
    expect(lines[at("SUBJECTIVE: D") + 1]).toBe(
      "    no screenshot: real device only",
    );
    expect(lines).toContain(
      "  UI review: passed, nothing to fix; 0 major, 0 defects open",
    );
  });

  it("dev lens renders the same lines", () => {
    const out = render({ ...base, lens: "dev", signoff });
    expect(out).toContain(
      "    shots: phone · desktop · phone-dark — missing: desktop-dark",
    );
    expect(out).toContain("  UI review: passed, nothing to fix");
  });

  it("omits the UI review line unless passed; unmatched items render as today", () => {
    const failed = {
      ...signoff,
      uiReview: { ...signoff.uiReview, passed: false },
    };
    const out = render({ ...base, lens: "pm", signoff: failed });
    expect(out).not.toContain("UI review:");
    const plain = render({ ...base, lens: "pm" });
    const stray = render({
      ...base,
      lens: "pm",
      signoff: {
        ...signoff,
        items: [{ ...signoff.items[0], item: "other" }],
        uiReview: failed.uiReview,
      },
    });
    expect(stray).toBe(plain);
  });

  it("markdown mode hyperlinks http views and file:// local views", () => {
    const out = render({ ...base, lens: "pm", linkMode: "markdown", signoff });
    expect(out).toContain("[phone](https://h.test/a.png)");
    expect(out).toContain("[desktop](file:///wt/b.png)");
  });

  describe("run()", () => {
    function runGated(extra: string[]): string {
      const original = process.stdout.write.bind(process.stdout);
      let captured = "";
      process.stdout.write = ((chunk: unknown) => {
        captured += String(chunk);
        return true;
      }) as typeof process.stdout.write;
      try {
        const itemsPath = path.join(tmpRoot, "items.txt");
        fs.writeFileSync(itemsPath, ITEMS.join("\n"));
        const rc = run(
          [
            "--status",
            "gated",
            "--pr-url",
            "https://x/pull/1",
            "--validation-items-file",
            itemsPath,
            "--lens",
            "pm",
            "--link-mode",
            "plain",
            "--slug",
            "signoff-slug",
            ...extra,
          ],
          { stateDir: tmpRoot },
        );
        expect(rc).toBe(0);
      } finally {
        process.stdout.write = original;
      }
      return captured;
    }

    it("renders evidence from a valid file; missing/empty/invalid is byte-identical to no flag", () => {
      const good = path.join(tmpRoot, "signoff.json");
      fs.writeFileSync(good, JSON.stringify(signoff));
      const bad = path.join(tmpRoot, "bad.json");
      fs.writeFileSync(bad, "{not json");
      const empty = path.join(tmpRoot, "empty.json");
      fs.writeFileSync(empty, "");
      const none = runGated([]);
      expect(runGated(["--signoff-file", good])).toContain(
        "missing: desktop-dark",
      );
      const verdict = path.join(tmpRoot, "verdict.json");
      fs.writeFileSync(
        verdict,
        JSON.stringify({ decision: "gated", uiSignoff: signoff }),
      );
      const partial = path.join(tmpRoot, "partial.json");
      fs.writeFileSync(
        partial,
        JSON.stringify({
          items: [{ item: ITEMS[0] }],
          uiReview: { passed: true },
        }),
      );
      for (const p of [
        bad,
        empty,
        verdict,
        partial,
        path.join(tmpRoot, "nope.json"),
      ]) {
        expect(runGated(["--signoff-file", p])).toBe(none);
      }
    });
  });

  it("parseArgs accepts --signoff-file", () => {
    const args = parseArgs(["--status", "gated", "--signoff-file", "/s.json"]);
    expect("error" in args).toBe(false);
    if ("error" in args) return;
    expect(args.signoffFile).toBe("/s.json");
  });
});

describe("run() — history record", () => {
  const SLUG = "gate-history-slug";
  const PR = "https://github.com/org/repo/pull/7";

  function seed(overrides: Partial<PipelineState> = {}): void {
    writeState(
      {
        slug: SLUG,
        phase: "gating",
        repo: "/tmp/repo",
        pr: 7,
        updatedAt: "2026-01-01T00:00:00.000Z",
        ...overrides,
      },
      tmpRoot,
    );
  }

  function renderStatus(status: string, extra: string[] = []): string {
    let out = "";
    const w = vi.spyOn(process.stdout, "write").mockImplementation((c) => {
      out += String(c);
      return true;
    });
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      run(
        [
          "--status",
          status,
          "--pr-url",
          PR,
          "--slug",
          SLUG,
          "--lens",
          "dev",
          ...extra,
        ],
        { stateDir: tmpRoot },
      );
    } finally {
      w.mockRestore();
      vi.restoreAllMocks();
    }
    return out;
  }

  it("appends one gate event and snapshots the artifacts on a terminal render", () => {
    const wt = path.join(tmpBase, "wt");
    fs.mkdirSync(path.join(wt, ".flow-tmp"), { recursive: true });
    fs.writeFileSync(path.join(wt, ".flow-tmp", "plan.md"), "# plan\n");
    seed({ worktree: wt });

    const out = renderStatus("merged", ["--tldr", "Shipped the thing"]);

    expect(out.trimEnd().split("\n").pop()).toBe("MERGED");
    const events = readHistoryEvents(SLUG, tmpRoot);
    expect(events.map((e) => e.type)).toEqual(["gate", "snapshot"]);
    expect(events[0]).toMatchObject({
      status: "merged",
      tldr: "Shipped the thing",
      prUrl: PR,
    });
    expect(
      fs.existsSync(path.join(snapshotDir(SLUG, tmpRoot), "plan.md")),
    ).toBe(true);
  });

  it("records no event for awaiting-approval", () => {
    seed();
    renderStatus("awaiting-approval");
    expect(readHistoryEvents(SLUG, tmpRoot)).toEqual([]);
  });

  it("does not duplicate the gate event on a re-render that did not advance", () => {
    seed();
    renderStatus("merged");
    renderStatus("merged");
    expect(
      readHistoryEvents(SLUG, tmpRoot).filter((e) => e.type === "gate"),
    ).toHaveLength(1);
  });

  it("logs an unlogged live note before the needs-human render overwrites it", () => {
    seed({ phase: "reviewing" });
    const body = checkpointBodyPath(SLUG, tmpRoot);
    fs.mkdirSync(path.dirname(body), { recursive: true });
    fs.writeFileSync(body, "an unarmed manual note\n");
    // An old mtime pins the unrecorded-body freshness fallback to "stale".
    const old = new Date("2026-01-01T00:00:00Z");
    fs.utimesSync(body, old, old);

    renderStatus("needs-human", ["--reason", "ci-hang"]);

    const notes = readHistoryEvents(SLUG, tmpRoot).filter(
      (e) => e.type === "note",
    );
    expect(notes[0]).toMatchObject({
      site: "unarmed",
      body: "an unarmed manual note\n",
    });
    expect(
      readHistoryEvents(SLUG, tmpRoot).some(
        (e) => e.type === "gate" && e.status === "needs-human",
      ),
    ).toBe(true);
  });
});

describe("after-merge rows", () => {
  const AM = "After merge: run `flow manage` and read the window";
  const gated = (extra: Record<string, unknown> = {}) =>
    render({
      status: "gated",
      lens: "pm",
      prUrl: "https://github.com/org/repo/pull/9",
      validationItems: ["Run `npm run x`"],
      ...extra,
    });

  it("installStaleFrom detects a FAIL install line or a NOT refreshed line only", () => {
    expect(installStaleFrom(undefined)).toBe(false);
    expect(installStaleFrom("  RAN     flow install --upgrade  (exit 0)")).toBe(
      false,
    );
    expect(installStaleFrom("  FAIL    flow install --upgrade  (exit 1)")).toBe(
      true,
    );
    expect(
      installStaleFrom(
        "  RAN     flow install --upgrade  (exit 0)\n            flow: content NOT refreshed (dirty)",
      ),
    ).toBe(true);
  });

  it("gated pm lists the after merge bucket with the GitHub-merge caveat, NEXT ACTION stays short", () => {
    const out = gated({ afterMergeItems: [AM] });
    expect(out).toContain("MANUAL ACTION:\n  after merge: run `flow manage`");
    expect(out).toContain(
      "  if you merge on GitHub instead: run flow install --upgrade, then these",
    );
    expect(out).not.toContain("after-merge checks come back");
  });

  it("gated pm names the runnable command for a needs-install flow verb", () => {
    const out = gated({
      needsInstallItems: [
        { item: "Check `flow manage` opens", name: "manage", kind: "verb" },
      ],
      validationItems: ["Check `flow manage` opens"],
    });
    expect(out).toContain("run `bun bin/flow manage` in the worktree");
  });

  it("gated pm labels needs-install items", () => {
    const out = gated({ needsInstallItems: [{ item: "Run `npm run x`" }] });
    expect(out).toContain(
      "  - Run `npm run x` — needs this branch installed: mark it `After merge:` or run it from the branch → https://github.com/org/repo/pull/9",
    );
  });

  it("gated pm and dev name the new skill, not the existing verb the step quotes", () => {
    const item = "Run `flow status` then invoke /flow-new-thing";
    for (const lens of ["pm", "dev"]) {
      const out = gated({
        lens,
        validationItems: [item],
        needsInstallItems: [{ item, name: "flow-new-thing", kind: "skill" }],
      });
      expect(out).toContain(
        " — needs this branch installed: run `flow feature create --skills-from <worktree>` to load `/flow-new-thing` from this branch, or mark the step `After merge:`",
      );
      expect(out).not.toContain("bun bin/flow status");
    }
  });

  it("a malformed --needs-install-file still renders every item, unlabelled, and names the skip on stderr", () => {
    const ni = path.join(tmpRoot, "ni-bad.txt");
    const vi_ = path.join(tmpRoot, "vi-bad.txt");
    fs.writeFileSync(ni, "- Check `flow-foo` works\n");
    fs.writeFileSync(vi_, "- Check `flow-foo` works\n");
    const origOut = process.stdout.write.bind(process.stdout);
    const origErr = process.stderr.write.bind(process.stderr);
    let out = "";
    let err = "";
    process.stdout.write = ((c: unknown) => {
      out += String(c);
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((c: unknown) => {
      err += String(c);
      return true;
    }) as typeof process.stderr.write;
    try {
      const rc = run(
        [
          "--status",
          "gated",
          "--pr-url",
          "https://example/pr/1",
          "--lens",
          "pm",
          "--validation-items-file",
          vi_,
          "--needs-install-file",
          ni,
          "--slug",
          "gate-badni-test-slug",
        ],
        { stateDir: tmpRoot },
      );
      expect(rc).toBe(0);
    } finally {
      process.stdout.write = origOut;
      process.stderr.write = origErr;
    }
    expect(out).toContain("Check `flow-foo` works");
    expect(out).not.toContain("needs this branch installed");
    expect(err).toContain("--needs-install-file is not a JSON list");
  });

  it("merged pm adds a MANUAL ACTION row, with the stale line only when the install did not refresh", () => {
    const merged = (deferredBlock?: string) =>
      render({
        status: "merged",
        lens: "pm",
        prUrl: "https://github.com/org/repo/pull/9",
        afterMergeItems: [AM],
        deferredBlock,
      });
    expect(merged()).toContain(
      "MANUAL ACTION:\n  after merge: run `flow manage`",
    );
    expect(merged()).not.toContain("did not refresh");
    expect(
      merged(
        "LOCAL FOLLOW-UPS: 1 failed\n\n  FAIL    flow install --upgrade  (exit 1)",
      ),
    ).toContain(
      "  run flow install --upgrade first — the post-merge install did not refresh",
    );
  });

  it("empty after-merge inputs leave the renders unchanged", () => {
    for (const status of ["gated", "merged"] as const) {
      const base = {
        status,
        lens: "pm" as const,
        prUrl: "https://github.com/org/repo/pull/9",
        validationItems: ["one"],
      };
      expect(
        render({ ...base, afterMergeItems: [], needsInstallItems: [] }),
      ).toBe(render(base));
    }
  });
});

describe("close-readiness WINDOW row and exact next steps", () => {
  const item = (id: number, extra = {}) => ({
    id,
    title: `item ${id}`,
    source: "pr-review",
    at: "t",
    ...extra,
  });
  const seedState = (phase: string, untracked: unknown[] = []) =>
    writeState(
      {
        slug: "win-slug",
        phase,
        repo: "/tmp/repo",
        updatedAt: "2026-05-17T00:00:00Z",
        untracked,
      } as PipelineState,
      tmpRoot,
    );
  function capture(args: string[]): string {
    const original = process.stdout.write.bind(process.stdout);
    let captured = "";
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      run([...args, "--slug", "win-slug"], { stateDir: tmpRoot });
    } finally {
      process.stdout.write = original;
    }
    return captured.trimEnd();
  }

  it("clean merged while state is still merging reads safe to close with flow done", () => {
    seedState("merging");
    const out = capture(["--status", "merged", "--lens", "dev"]);
    expect(out).toContain(
      "WINDOW: ✓ safe to close — nothing recorded as open\nNEXT ACTION: flow done win-slug",
    );
    expect(finalLine(out)).toBe("MERGED");
  });

  it("open items render numbered steps whose last is flow done", () => {
    seedState("merging", [item(1), item(2)]);
    const out = capture(["--status", "merged", "--lens", "dev"]);
    expect(out).toContain("WINDOW: ✗ not ready to close — 2 items undecided");
    expect(out).toMatch(
      /NEXT ACTION: .*\n {2}1\. Reply file all.*\n {2}2\. flow done win-slug\nMERGED$/,
    );
  });

  it("cancelled carries the row and steps too", () => {
    seedState("cancelled");
    const out = capture(["--status", "cancelled", "--lens", "dev"]);
    expect(out).toContain("WINDOW: ✓ safe to close");
    expect(out).toContain("NEXT ACTION: flow done win-slug");
    expect(finalLine(out)).toBe("cancelled");
  });

  it("gated and needs-human carry a WINDOW row above their unchanged NEXT ACTION", () => {
    seedState("gating");
    const gated = capture(["--status", "gated", "--lens", "dev"]);
    expect(gated).toMatch(
      /WINDOW: ✗ not ready to close — PR not merged; 0 checks to tick\nNEXT ACTION: tick each step/,
    );
    seedState("implementing");
    const stalled = capture([
      "--status",
      "needs-human",
      "--reason",
      "ci-hang",
      "--lens",
      "dev",
    ]);
    expect(stalled).toMatch(
      /WINDOW: ✗ not ready to close — pipeline stalled[^\n]*\nNEXT ACTION: /,
    );
  });

  it("awaiting-approval has no WINDOW row", () => {
    seedState("planning");
    const out = capture(["--status", "awaiting-approval", "--lens", "dev"]);
    expect(out).not.toContain("WINDOW:");
  });

  it("omits the row and keeps the literal next action when state is unreadable", () => {
    const out = render({ status: "merged" });
    expect(out).not.toContain("WINDOW:");
    expect(out).toContain("NEXT ACTION: none (post-merge cleanup already ran)");
  });

  it("appends a done reply hint to an after-merge line matching an open seeded item", () => {
    seedState("merging", [
      item(1, {
        title: "after merge: run flow ls",
        source: "after-merge",
        kind: "manual",
      }),
    ]);
    const am = path.join(tmpRoot, "am.txt");
    fs.writeFileSync(am, "After merge: run flow ls\n");
    const out = capture([
      "--status",
      "merged",
      "--lens",
      "pm",
      "--after-merge-items-file",
      am,
    ]);
    expect(out).toContain("after merge: run flow ls — reply done #1");
  });

  it("records its own render as the gate-sourced last pause after finalizing", () => {
    seedState("merging", [item(1)]);
    capture(["--status", "merged", "--lens", "pm", "--tldr", "Shipped it."]);
    const rec = readLastPause("win-slug", tmpRoot);
    expect(rec?.source).toBe("gate");
    expect(rec?.phase).toBe("merged");
    expect(rec?.window).toBe("✗ not ready to close — 1 item undecided");
  });
});

describe("parseReason", () => {
  it("resolves '<class>: <detail>' to the class and a one-line detail", () => {
    expect(parseReason("credentials-needed: OPENAI_API_KEY")).toEqual({
      cls: "credentials-needed",
      detail: "OPENAI_API_KEY",
      listed: true,
    });
  });

  it("normalizes case and surrounding whitespace in the class", () => {
    expect(parseReason(" Ci-Hang ")).toEqual({
      cls: "ci-hang",
      detail: null,
      listed: true,
    });
  });

  it("treats a bare 'unclassified' as listed with no detail", () => {
    expect(parseReason("unclassified")).toEqual({
      cls: "unclassified",
      detail: null,
      listed: true,
    });
  });

  it("treats a missing or blank reason as unlisted unclassified with no detail", () => {
    const missing = { cls: "unclassified", detail: null, listed: false };
    expect(parseReason(undefined)).toEqual(missing);
    expect(parseReason("   ")).toEqual(missing);
  });

  it("keeps an unknown name's text, collapsed to one line, as the detail", () => {
    expect(parseReason("made-up-name")).toEqual({
      cls: "unclassified",
      detail: "made-up-name",
      listed: false,
    });
    expect(parseReason("two\nlines: here").detail).toBe("two lines: here");
  });

  it("formats back to '<class>' or '<class>: <detail>'", () => {
    expect(formatReason(parseReason("ci-hang"))).toBe("ci-hang");
    expect(formatReason(parseReason("Ci-Hang: stuck job"))).toBe(
      "ci-hang: stuck job",
    );
    expect(formatReason(parseReason("made-up-name"))).toBe(
      "unclassified: made-up-name",
    );
  });
});

describe("render — general reason classes", () => {
  const catchAllRecipe = NEXT_ACTION_BY_REASON[CATCH_ALL_REASON];

  it.each(GENERAL_REASON_CLASSES.filter((c) => c !== CATCH_ALL_REASON))(
    "'%s' renders its own recipe, never the catch-all's",
    (cls) => {
      const out = render({ status: "needs-human", reason: cls });
      expect(out).toContain(`NEXT ACTION: ${NEXT_ACTION_BY_REASON[cls]}`);
      expect(out).not.toContain(`NEXT ACTION: ${catchAllRecipe}`);
      expect(finalLine(out)).toBe(`NEEDS HUMAN: ${cls}`);
    },
  );

  it("every general class is a listed key with a recipe and a WHY", () => {
    for (const cls of GENERAL_REASON_CLASSES) {
      expect(NEXT_ACTION_BY_REASON[cls], cls).toBeTruthy();
      expect(WHY_BY_REASON[cls], cls).toBeTruthy();
    }
  });

  it("lists the same classes in failure-paths.md's 'Naming the stop' bullets", () => {
    const doc = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "skills/pipeline/flow-pipeline/references/phases/failure-paths.md",
      ),
      "utf8",
    );
    const section = doc.slice(doc.indexOf("**Naming the stop.**"));
    const bullets = [...section.matchAll(/^- `([a-z-]+)` — /gm)].map(
      (m) => m[1],
    );
    expect(bullets).toEqual([...GENERAL_REASON_CLASSES]);
  });

  it("shows a detail that only matches the canned sentence", () => {
    const out = render({
      status: "needs-human",
      reason: "credentials-needed: token",
    });
    expect(out).toMatch(/WHY: .*\(token\)/);
  });

  it("appends the detail to an unrelated --why and keeps the sentinel byte-exact", () => {
    const out = render({
      status: "needs-human",
      reason: "credentials-needed: OPENAI_API_KEY",
      why: "regen step stopped",
    });
    expect(out).toContain("WHY: regen step stopped (OPENAI_API_KEY)");
    expect(finalLine(out)).toBe(
      "NEEDS HUMAN: credentials-needed: OPENAI_API_KEY",
    );
  });

  it("does not repeat a detail the --why already holds (case-insensitive)", () => {
    const out = render({
      status: "needs-human",
      reason: "credentials-needed: OPENAI_API_KEY",
      why: "the openai_api_key was refused",
    });
    expect(out).toContain("WHY: the openai_api_key was refused\n");
    expect(out).not.toContain("(OPENAI_API_KEY)");
  });

  it("shows the detail with the default WHY when no --why is passed", () => {
    const out = render({
      status: "needs-human",
      reason: "permission-denied: git push",
    });
    expect(out).toContain(
      `WHY: ${WHY_BY_REASON["permission-denied"]} (git push)`,
    );
  });

  it("keeps the spawn-site wording on the --why path for task-tool-unavailable", () => {
    const out = render({
      status: "needs-human",
      reason: "task-tool-unavailable: pr-review-fix-applier",
      why: "no Task tool",
    });
    expect(out).toContain(
      "WHY: no Task tool (spawn site: pr-review-fix-applier)",
    );
  });

  it("the catch-all with a detail names it in WHY and never says 'no detail'", () => {
    const out = render({ status: "needs-human", reason: "made-up-name" });
    expect(out).toContain(
      `WHY: ${WHY_BY_REASON[CATCH_ALL_REASON]} (made-up-name)`,
    );
    expect(out).not.toContain("no detail was given");
  });
});

describe("run — ci-fix-exhausted with an unpushed commit", () => {
  const SLUG = "unpushed-fix";

  function git(cwd: string, ...args: string[]): void {
    const r = spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { cwd, encoding: "utf8" },
    );
    expect(r.status, r.stderr).toBe(0);
  }

  function makeRepo(): string {
    const remote = path.join(tmpBase, "remote.git");
    const repo = path.join(tmpBase, "repo");
    fs.mkdirSync(remote);
    fs.mkdirSync(repo);
    git(remote, "init", "--bare");
    git(repo, "init");
    git(repo, "checkout", "-b", "feature");
    git(repo, "commit", "--allow-empty", "-m", "one");
    git(repo, "remote", "add", "origin", remote);
    return repo;
  }

  function stop(worktree: string, reason: string, extra: string[] = []) {
    writeState(
      {
        slug: SLUG,
        phase: "ci-wait",
        repo: "/tmp/repo",
        worktree,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      tmpRoot,
    );
    let out = "";
    const write = vi.spyOn(process.stdout, "write").mockImplementation((c) => {
      out += String(c);
      return true;
    });
    const err = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    try {
      run(
        [
          "--status",
          "needs-human",
          "--reason",
          reason,
          "--slug",
          SLUG,
          ...extra,
        ],
        { stateDir: tmpRoot, env: {} },
      );
    } finally {
      write.mockRestore();
      err.mockRestore();
    }
    return out;
  }

  it("says to reply push, keeps --why, and saves the same text", () => {
    const repo = makeRepo();
    git(repo, "push", "origin", "feature");
    git(repo, "commit", "--allow-empty", "-m", "two");
    const out = stop(repo, "ci-fix-exhausted", ["--why", "lint still red"]);
    const why = `${WHY_BY_REASON["ci-fix-unpushed"]} lint still red`;
    expect(out).toContain(`WHY: ${why}`);
    expect(out).toContain("NEXT ACTION: Reply push");
    expect(finalLine(out)).toBe("NEEDS HUMAN: ci-fix-exhausted");
    const note = fs.readFileSync(checkpointBodyPath(SLUG, tmpRoot), "utf8");
    expect(note).toContain(`Why: ${why}`);
    expect(note).toContain("Next action: Reply push");
  });

  it.each(["pushed", "no remote branch", "missing worktree"])(
    "keeps the usual recipe: %s",
    (kind) => {
      const repo = makeRepo();
      if (kind === "pushed") git(repo, "push", "origin", "feature");
      const worktree =
        kind === "missing worktree" ? path.join(tmpBase, "gone") : repo;
      const out = stop(worktree, "ci-fix-exhausted");
      expect(out).toContain(`WHY: ${WHY_BY_REASON["ci-fix-exhausted"]}`);
      expect(out).toContain(
        `NEXT ACTION: ${NEXT_ACTION_BY_REASON["ci-fix-exhausted"]}`,
      );
    },
  );

  it("leaves another reason alone", () => {
    const repo = makeRepo();
    git(repo, "push", "origin", "feature");
    git(repo, "commit", "--allow-empty", "-m", "two");
    const out = stop(repo, "ci-hang");
    expect(out).toContain(`NEXT ACTION: ${NEXT_ACTION_BY_REASON["ci-hang"]}`);
    expect(out).toContain(`WHY: ${WHY_BY_REASON["ci-hang"]}`);
  });
});
