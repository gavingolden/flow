import { describe, expect, it, vi } from "vitest";
import {
  buildOsascriptScript,
  buildPayload,
  buildTerminalNotifierArgs,
  dispatch,
  escapeForAppleScript,
  parseArgs,
  run,
  type Deps,
  GATED_NEXT_ACTION,
} from "./flow-notify";
import { NEXT_ACTION_BY_REASON, nextActionHeadline } from "./flow-gate-summary";

const CATCH_ALL_HEADLINE = nextActionHeadline("unclassified");

describe("parseArgs", () => {
  it("requires --status", () => {
    expect(parseArgs([])).toEqual({ error: "--status is required" });
  });

  it("rejects an invalid status", () => {
    const result = parseArgs(["--status", "bogus"]);
    expect(result).toMatchObject({
      error: expect.stringContaining("--status must be one of"),
    });
  });

  it("rejects unknown flags", () => {
    expect(parseArgs(["--bogus", "x"])).toEqual({
      error: "unknown flag: --bogus",
    });
  });

  it("rejects a flag with no value", () => {
    expect(parseArgs(["--status"])).toEqual({
      error: "--status requires a value",
    });
  });

  it("rejects a flag whose value is the next flag", () => {
    expect(parseArgs(["--status", "--reason"])).toEqual({
      error: "--status requires a value",
    });
  });

  it("parses a full arg set", () => {
    expect(
      parseArgs([
        "--status",
        "merged",
        "--slug",
        "csv-export",
        "--reason",
        "all green",
        "--url",
        "https://github.com/o/r/pull/1",
      ]),
    ).toEqual({
      status: "merged",
      slug: "csv-export",
      reason: "all green",
      url: "https://github.com/o/r/pull/1",
    });
  });

  it.each(["merged", "gated", "needs-human", "waiting", "review-skipped"])(
    "accepts status %s",
    (status) => {
      expect(parseArgs(["--status", status])).toMatchObject({ status });
    },
  );

  it("accepts --tag", () => {
    expect(
      parseArgs(["--status", "needs-human", "--tag", "verify-exhausted"]),
    ).toMatchObject({ tag: "verify-exhausted" });
  });
});

describe("buildPayload", () => {
  it("uses the status in the title and the slug as subtitle", () => {
    expect(buildPayload({ status: "merged", slug: "csv-export" })).toEqual({
      title: "flow: merged",
      subtitle: "csv-export",
      message: "(no reason)",
    });
  });

  it("falls back to '(no reason)' when reason is missing on a merged notification", () => {
    expect(buildPayload({ status: "merged" }).message).toBe("(no reason)");
  });

  it("collapses whitespace and trims a long reason at 180 chars on a merged notification", () => {
    const long = `${"x".repeat(185)}\n\nmore`;
    const payload = buildPayload({ status: "merged", reason: long });
    expect(payload.message.endsWith("…")).toBe(true);
    expect(payload.message.length).toBe(181);
  });

  it("preserves a short single-line reason verbatim on a merged notification", () => {
    expect(
      buildPayload({ status: "merged", reason: "all checks green" }).message,
    ).toBe("all checks green");
  });

  it("leads a needs-human message with the tag's headline, then the TLDR", () => {
    const payload = buildPayload({
      status: "needs-human",
      tag: "verify-exhausted",
      slug: "csv-export",
      reason: "checks still failing",
    });
    expect(payload.message).toBe(
      `Next: ${nextActionHeadline("verify-exhausted")} — checks still failing`,
    );
    expect(payload.message.startsWith("Next: Read the failure log")).toBe(true);
  });

  it("needs-human without a tag leads with the unclassified headline", () => {
    const payload = buildPayload({
      status: "needs-human",
      slug: "csv-export",
      reason: "stopped",
    });
    expect(payload.message).toBe(`Next: ${CATCH_ALL_HEADLINE} — stopped`);
  });

  it("needs-human with no tag and no TLDR carries just the unclassified headline", () => {
    expect(
      buildPayload({ status: "needs-human", slug: "csv-export" }).message,
    ).toBe(`Next: ${CATCH_ALL_HEADLINE}`);
  });

  it("leaves <slug> untouched when no slug is resolved", () => {
    expect(
      buildPayload({ status: "needs-human", tag: "state-missing-on-resume" })
        .message,
    ).toContain("<description>");
    expect(
      buildPayload({ status: "needs-human", tag: "gh-error" }).message,
    ).toContain("Fix GitHub access");
  });

  it("an unknown --tag leads with the unclassified headline, never the generic line", () => {
    const payload = buildPayload({
      status: "needs-human",
      slug: "csv-export",
      tag: "made-up-name",
    });
    expect(payload.message).toBe(`Next: ${CATCH_ALL_HEADLINE}`);
    expect(payload.message).not.toContain("see scrollback above");
    expect(payload.subtitle).toBe("csv-export · unclassified: made-up-name");
  });

  it("cuts a long detail in the subtitle to 40 characters", () => {
    const payload = buildPayload({
      status: "needs-human",
      slug: "csv-export",
      tag: `credentials-needed: ${"k".repeat(200)}`,
    });
    expect(payload.subtitle).toBe(
      `csv-export · credentials-needed: ${"k".repeat(40)}…`,
    );
    expect(payload.message).toBe(
      `Next: ${nextActionHeadline("credentials-needed")}`,
    );
  });

  it("a tagless needs-human subtitle names the unclassified class", () => {
    expect(
      buildPayload({ status: "needs-human", slug: "csv-export" }).subtitle,
    ).toBe("csv-export · unclassified");
  });

  it("substitutes <pr> from --url for pr-closed-without-merge", () => {
    const payload = buildPayload({
      status: "needs-human",
      tag: "pr-closed-without-merge",
      slug: "csv-export",
      url: "https://github.com/o/r/pull/42",
    });
    expect(payload.message).toContain("gh pr reopen 42");
    expect(payload.message).toContain("flow done csv-export");
    expect(payload.message).not.toContain("<pr>");
  });

  it("[negative] keeps <pr> when the url carries no PR number", () => {
    const payload = buildPayload({
      status: "needs-human",
      tag: "pr-closed-without-merge",
      url: "https://github.com/o/r",
    });
    expect(payload.message).toContain("<pr>");
  });

  it("truncates a long TLDR with an ellipsis while the action stays whole", () => {
    const action = nextActionHeadline("verify-exhausted");
    const payload = buildPayload({
      status: "needs-human",
      tag: "verify-exhausted",
      reason: `${"y".repeat(300)}\nmore`,
    });
    expect(payload.message.startsWith(`Next: ${action} — `)).toBe(true);
    expect(payload.message.endsWith("…")).toBe(true);
    expect(payload.message.length).toBe(181);
  });

  it("every mapped tag's headline survives whole inside the 180-char cap", () => {
    for (const tag of Object.keys(NEXT_ACTION_BY_REASON)) {
      const action = nextActionHeadline(tag);
      const { message } = buildPayload({
        status: "needs-human",
        tag,
        slug: "a-sixty-char-slug-".padEnd(60, "x"),
        reason: "z".repeat(300),
      });
      expect(
        message.startsWith(
          `Next: ${action.replaceAll("<slug>", "a-sixty-char-slug-".padEnd(60, "x"))}`,
        ),
        tag,
      ).toBe(true);
    }
  });

  it("browser-retry-pending maps to its own retry recipe, not the default action", () => {
    const action = nextActionHeadline("browser-retry-pending");
    expect(action).not.toBe(CATCH_ALL_HEADLINE);
    expect(action).toBe(
      "Reply retry in the pipeline window to re-run the open browser checks, then the merge gate.",
    );
    const { message } = buildPayload({
      status: "needs-human",
      tag: "browser-retry-pending",
      reason: "2 browser checks did not run",
    });
    expect(message.startsWith(`Next: ${action}`)).toBe(true);
  });

  it("gated leads with the Validate action, then the TLDR", () => {
    const payload = buildPayload({
      status: "gated",
      reason: "validate the smoke test",
    });
    expect(payload.message.startsWith("Next: Validate")).toBe(true);
    expect(payload.message).toBe(
      `Next: ${GATED_NEXT_ACTION} — validate the smoke test`,
    );
  });

  it("waiting names the window to answer in, then the reason", () => {
    expect(
      buildPayload({
        status: "waiting",
        slug: "manage-my-epic",
        reason: "drift on f2 — run /flow-epic-run reconcile-drift",
      }),
    ).toEqual({
      title: "flow: waiting",
      subtitle: "manage-my-epic",
      message:
        "Next: answer in window manage-my-epic — drift on f2 — run /flow-epic-run reconcile-drift",
    });
  });

  it("review-skipped shows the outside-review title and the bare reason", () => {
    expect(
      buildPayload({
        status: "review-skipped",
        reason: "agy no longer offers m-1. Run flow doctor.",
      }),
    ).toEqual({
      title: "flow: outside review",
      subtitle: "",
      message: "agy no longer offers m-1. Run flow doctor.",
    });
  });

  it("waiting without a slug still gives a usable action", () => {
    expect(
      buildPayload({ status: "waiting", reason: "plan ready" }).message,
    ).toBe("Next: answer in the flow window — plan ready");
  });

  it("merged messages stay the bare TLDR with no Next: prefix", () => {
    expect(
      buildPayload({
        status: "merged",
        tag: "verify-exhausted",
        reason: "done",
      }).message,
    ).toBe("done");
  });

  it("folds --tag into the subtitle after the slug", () => {
    expect(
      buildPayload({
        status: "needs-human",
        slug: "csv-export",
        tag: "verify-exhausted",
      }),
    ).toMatchObject({ subtitle: "csv-export · verify-exhausted" });
  });

  it("uses the bare tag as the subtitle when slug is absent", () => {
    expect(
      buildPayload({ status: "needs-human", tag: "verify-exhausted" }),
    ).toMatchObject({ subtitle: "verify-exhausted" });
  });

  it("leaves the subtitle as the bare slug when tag is absent", () => {
    expect(
      buildPayload({ status: "merged", slug: "csv-export" }),
    ).toMatchObject({ subtitle: "csv-export" });
  });
});

describe("escapeForAppleScript", () => {
  it("escapes quotes and backslashes in order", () => {
    expect(escapeForAppleScript('a "b" \\c')).toBe('a \\"b\\" \\\\c');
  });

  it("collapses newlines into spaces", () => {
    expect(escapeForAppleScript("a\nb\r\nc")).toBe("a b c");
  });
});

describe("buildOsascriptScript", () => {
  it("includes title, subtitle, and message", () => {
    const script = buildOsascriptScript({
      title: "flow: merged",
      subtitle: "csv-export",
      message: "all green",
    });
    expect(script).toContain('with title "flow: merged"');
    expect(script).toContain('subtitle "csv-export"');
    expect(script).toContain('display notification "all green"');
  });

  it("omits the subtitle clause when subtitle is empty", () => {
    const script = buildOsascriptScript({
      title: "flow: merged",
      subtitle: "",
      message: "all green",
    });
    expect(script).not.toContain("subtitle");
  });
});

describe("buildTerminalNotifierArgs", () => {
  it("appends -open when a url is provided", () => {
    const argv = buildTerminalNotifierArgs(
      { title: "flow: merged", subtitle: "csv-export", message: "all green" },
      "https://github.com/o/r/pull/1",
    );
    expect(argv).toEqual([
      "-title",
      "flow: merged",
      "-subtitle",
      "csv-export",
      "-message",
      "all green",
      "-open",
      "https://github.com/o/r/pull/1",
    ]);
  });

  it("omits -open when no url", () => {
    const argv = buildTerminalNotifierArgs(
      { title: "flow: gated", subtitle: "csv-export", message: "validate" },
      undefined,
    );
    expect(argv).not.toContain("-open");
  });

  it("omits -subtitle when subtitle is empty", () => {
    const argv = buildTerminalNotifierArgs(
      { title: "flow: needs-human", subtitle: "", message: "verify-exhausted" },
      undefined,
    );
    expect(argv).not.toContain("-subtitle");
  });
});

function makeDeps(
  overrides: Partial<Deps> = {},
): Deps & { calls: Array<{ cmd: string; args: readonly string[] }> } {
  const calls: Array<{ cmd: string; args: readonly string[] }> = [];
  return {
    platform: "darwin",
    env: { FLOW_NOTIFY: "1" },
    hasTerminalNotifier: () => false,
    spawnDetached: (cmd, args) => {
      calls.push({ cmd, args });
    },
    resolveSlug: () => null,
    hasUnpushedFix: () => false,
    calls,
    ...overrides,
  };
}

describe("dispatch — ci-fix-exhausted with an unpushed commit", () => {
  const args = {
    status: "needs-human",
    slug: "csv-export",
    tag: "ci-fix-exhausted",
  };

  function message(deps: ReturnType<typeof makeDeps>): string {
    dispatch(args, deps);
    return deps.calls[0].args[1];
  }

  it("leads with 'Reply push' when a commit is unpushed", () => {
    const hasUnpushedFix = vi.fn(() => true);
    expect(message(makeDeps({ hasUnpushedFix }))).toContain("Next: Reply push");
    expect(hasUnpushedFix).toHaveBeenCalledWith("csv-export");
  });

  it("keeps the usual headline otherwise", () => {
    expect(message(makeDeps())).toContain(
      `Next: ${nextActionHeadline("ci-fix-exhausted")}`,
    );
  });

  it("does no lookup for another tag or with notifications off", () => {
    const hasUnpushedFix = vi.fn(() => true);
    dispatch({ ...args, tag: "ci-hang" }, makeDeps({ hasUnpushedFix }));
    dispatch(args, makeDeps({ hasUnpushedFix, env: {} }));
    expect(hasUnpushedFix).not.toHaveBeenCalled();
  });
});

describe("dispatch", () => {
  it("is a no-op when FLOW_NOTIFY is unset", () => {
    const deps = makeDeps({ env: {} });
    const result = dispatch({ status: "merged" }, deps);
    expect(result).toEqual({ dispatched: false, reason: "no-opt-in" });
    expect(deps.calls).toHaveLength(0);
  });

  it.each(["0", "true", "yes", ""])("is a no-op when FLOW_NOTIFY=%s", (val) => {
    const deps = makeDeps({ env: { FLOW_NOTIFY: val } });
    const result = dispatch({ status: "merged" }, deps);
    expect(result).toEqual({ dispatched: false, reason: "no-opt-in" });
    expect(deps.calls).toHaveLength(0);
  });

  it("is a no-op on non-darwin even when FLOW_NOTIFY=1", () => {
    const deps = makeDeps({ platform: "linux" });
    const result = dispatch({ status: "merged" }, deps);
    expect(result).toEqual({ dispatched: false, reason: "non-darwin" });
    expect(deps.calls).toHaveLength(0);
  });

  it("uses terminal-notifier when available", () => {
    const deps = makeDeps({ hasTerminalNotifier: () => true });
    const result = dispatch(
      {
        status: "merged",
        slug: "csv-export",
        url: "https://github.com/o/r/pull/1",
      },
      deps,
    );
    expect(result).toMatchObject({
      dispatched: true,
      backend: "terminal-notifier",
    });
    expect(deps.calls).toEqual([
      {
        cmd: "terminal-notifier",
        args: [
          "-title",
          "flow: merged",
          "-subtitle",
          "csv-export",
          "-message",
          "(no reason)",
          "-open",
          "https://github.com/o/r/pull/1",
        ],
      },
    ]);
  });

  it("dispatches a waiting notification under an explicit --slug with no pane", () => {
    const deps = makeDeps({ hasTerminalNotifier: () => true });
    const result = dispatch(
      {
        status: "waiting",
        slug: "f1-epic-sequencer",
        reason: "plan awaiting review",
      },
      deps,
    );
    expect(result).toMatchObject({
      dispatched: true,
      backend: "terminal-notifier",
    });
    const args = deps.calls[0]?.args ?? [];
    expect(args[args.indexOf("-title") + 1]).toBe("flow: waiting");
    expect(args[args.indexOf("-message") + 1]).toBe(
      "Next: answer in window f1-epic-sequencer — plan awaiting review",
    );
  });

  it("falls back to osascript when terminal-notifier is missing", () => {
    const deps = makeDeps({ hasTerminalNotifier: () => false });
    const result = dispatch(
      { status: "needs-human", reason: "verify-exhausted" },
      deps,
    );
    expect(result).toMatchObject({ dispatched: true, backend: "osascript" });
    expect(deps.calls).toHaveLength(1);
    expect(deps.calls[0]?.cmd).toBe("osascript");
    expect(deps.calls[0]?.args[0]).toBe("-e");
    expect(deps.calls[0]?.args[1]).toContain("flow: needs-human");
    expect(deps.calls[0]?.args[1]).toContain("verify-exhausted");
  });

  it("carries the composed Next: message in both backends' argv", () => {
    const input = {
      status: "needs-human",
      slug: "csv-export",
      tag: "verify-exhausted",
      reason: "checks still failing",
    };
    const expected = buildPayload(input).message;
    expect(expected.startsWith("Next: ")).toBe(true);

    const tn = makeDeps({ hasTerminalNotifier: () => true });
    dispatch(input, tn);
    const tnArgs = tn.calls[0]?.args ?? [];
    expect(tnArgs[tnArgs.indexOf("-message") + 1]).toBe(expected);

    const osa = makeDeps({ hasTerminalNotifier: () => false });
    dispatch(input, osa);
    expect(osa.calls[0]?.args[1]).toContain(
      `display notification "${escapeForAppleScript(expected)}"`,
    );
  });

  it("auto-resolves --slug from $FLOW_SLUG when omitted", () => {
    const deps = makeDeps({
      hasTerminalNotifier: () => true,
      resolveSlug: () => "csv-export",
    });
    dispatch({ status: "merged" }, deps);
    expect(deps.calls).toHaveLength(1);
    expect(deps.calls[0]?.args).toContain("csv-export");
  });

  it("prefers an explicit --slug over the pane resolver (back-compat)", () => {
    const deps = makeDeps({
      hasTerminalNotifier: () => true,
      // Resolver returns a different slug than the explicit flag — explicit wins.
      resolveSlug: () => "other-pipeline",
    });
    dispatch({ status: "merged", slug: "csv-export" }, deps);
    expect(deps.calls[0]?.args).toContain("csv-export");
    expect(deps.calls[0]?.args).not.toContain("other-pipeline");
  });

  it("dispatches with an empty subtitle when no slug is given and pane has none", () => {
    const deps = makeDeps({
      hasTerminalNotifier: () => true,
      resolveSlug: () => null,
    });
    const result = dispatch(
      { status: "merged", reason: "all checks green" },
      deps,
    );
    expect(result).toMatchObject({ dispatched: true });
    // No -subtitle flag at all — buildTerminalNotifierArgs omits it for empty subtitle.
    expect(deps.calls[0]?.args).not.toContain("-subtitle");
  });
});

describe("run", () => {
  it("returns 2 on a parse error", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(run([])).toBe(2);
    errSpy.mockRestore();
  });

  it("returns 0 even when the dispatch is suppressed", () => {
    expect(
      run(["--status", "merged"], {
        platform: "darwin",
        env: {},
        hasTerminalNotifier: () => false,
        spawnDetached: () => {},
      }),
    ).toBe(0);
  });

  it("returns 0 on a successful dispatch and invokes spawnDetached once", () => {
    const calls: Array<{ cmd: string; args: readonly string[] }> = [];
    const exit = run(["--status", "merged", "--slug", "csv-export"], {
      platform: "darwin",
      env: { FLOW_NOTIFY: "1" },
      hasTerminalNotifier: () => false,
      spawnDetached: (cmd, args) => calls.push({ cmd, args }),
    });
    expect(exit).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.cmd).toBe("osascript");
  });
});
