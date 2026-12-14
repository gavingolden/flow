import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatEffortCell, runConfigModelsCli } from "./config-models";
import type { ResolvedRow } from "./model-routing-table";
import type { ReadConfigFile } from "./models-config";
import type { PipelineState } from "./state";

// Config-read seam (mirrors models-config.test.ts): feed a fixture models table
// so the real ~/.flow/config.json is never touched.
const reader =
  (raw: unknown): ReadConfigFile =>
  () =>
    raw;

const st = (partial: Partial<PipelineState>): PipelineState =>
  ({
    slug: "s",
    phase: "planning",
    repo: "/r",
    updatedAt: "",
    ...partial,
  }) as PipelineState;

const claudeRows = (rows: { kind: string }[]) =>
  rows.filter((r) => r.kind === "claude") as (ResolvedRow & { kind: string })[];

describe("runConfigModelsCli", () => {
  let logSpy!: ReturnType<typeof vi.spyOn>;
  let errSpy!: ReturnType<typeof vi.spyOn>;
  let out: string[];
  let err: string[];

  beforeEach(() => {
    // Hermetic: the host's real Claude Code build / effort env must not leak.
    for (const name of [
      "CLAUDE_CODE_EFFORT_LEVEL",
      "AI_AGENT",
      "CLAUDE_CODE_EXECPATH",
    ]) {
      vi.stubEnv(name, "");
    }
    out = [];
    err = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => {
      out.push(String(m ?? ""));
    });
    errSpy = vi.spyOn(console, "error").mockImplementation((m?: unknown) => {
      err.push(String(m ?? ""));
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    logSpy.mockRestore();
    errSpy.mockRestore();
  });

  // Story 1 — a row per site, default model/source for a fixture config.
  it("prints one row per spawn site with MODEL/SOURCE/EFFORT columns", () => {
    const code = runConfigModelsCli([], {
      read: reader({ models: { review: "opus" } }),
    });
    expect(code).toBe(0);
    const table = out.join("\n");
    expect(table).toMatch(/PHASE\s+MODEL\s+SOURCE\s+EFFORT/);
    for (const phase of [
      "session",
      "planning",
      "scout",
      "coder",
      "review",
      "review-lens:bug-detection",
      "review-lens:security",
      "review-lens:pattern-consistency",
      "review-lens:performance",
      "review-lens:supply-chain",
      "review-lens:test-coverage",
      "review-lens:product",
      "review-lens:intent-guess",
      "fix-applier",
      "ui-driver",
      "consolidator",
      "merge-resolver",
    ]) {
      expect(table).toContain(phase);
    }
    // built-in model fallback is visible; with no session effort known the
    // fix-applier's capped built-in reads `≤ medium`.
    expect(table).toContain("built-in (sonnet)");
    expect(table).toMatch(
      /fix-applier\s+sonnet\s+built-in \(sonnet\)\s+≤ medium · built-in/,
    );
    // the fixture config value resolves
    expect(table).toMatch(/review\s+opus\s+config \(models\.review\)/);
  });

  it("prints the resolved session effort with its source on a line above the table", () => {
    const code = runConfigModelsCli([], {
      read: reader({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const table = out.join("\n");
    expect(table).toMatch(/^effort: high — config \(launch\.effort\)/m);
    for (const line of out) {
      if (/^effort:/.test(line)) continue;
      expect(line).not.toMatch(/PHASE\s+MODEL\s+SOURCE\s+EFFORT/);
      break;
    }
  });

  it("every sub-agent EFFORT cell without a built-in or configured effort reads `= session`", () => {
    const code = runConfigModelsCli([], {
      read: reader({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    const table = out.join("\n");
    expect(table).toMatch(/session\s+.*\s+high$/m);
    for (const phase of [
      "planning",
      "scout",
      "coder",
      "review",
      "consolidator",
      "merge-resolver",
    ]) {
      const line = out.find((l) => l.trimStart().startsWith(phase + " "));
      expect(line, `no row for ${phase}`).toBeDefined();
      expect(line).toMatch(/=\s*session\s*$/);
    }
    // The cheap-model fan-outs and the product reviewer carry a medium
    // built-in, capped at the session for the first two.
    for (const phase of ["fix-applier", "ui-driver"]) {
      const line = out.find((l) => l.trimStart().startsWith(phase + " "));
      expect(line).toMatch(/\s{2,}medium · built-in\s*$/);
      expect(line).not.toContain("≤");
    }
  });

  it("renders configured efforts with a `· config` cell and lens config on its own row", () => {
    const code = runConfigModelsCli([], {
      read: reader({
        launch: { effort: "high" },
        efforts: { coder: "xhigh", reviewLenses: { product: "max" } },
      }),
    });
    expect(code).toBe(0);
    const coder = out.find((l) => l.trimStart().startsWith("coder "));
    expect(coder).toMatch(/xhigh · config\s*$/);
    const product = out.find((l) =>
      l.trimStart().startsWith("review-lens:product "),
    );
    expect(product).toMatch(/max · config\s*$/);
  });

  it("formatEffortCell: capped built-in reads `≤ level` only while the session effort is unknown", () => {
    const capped = {
      phase: "fix-applier",
      effort: "medium",
      effortSource: "built-in (fix-applier, ≤ session)",
    } as ResolvedRow;
    expect(formatEffortCell(capped, false)).toBe("≤ medium · built-in");
    expect(formatEffortCell(capped, true)).toBe("medium · built-in");
    const uncapped = {
      phase: "review-lens:product",
      effort: "medium",
      effortSource: "built-in (review-lens:product)",
    } as ResolvedRow;
    expect(formatEffortCell(uncapped, false)).toBe("medium · built-in");
  });

  it("CLAUDE_CODE_EFFORT_LEVEL overrides every row and prints a banner", () => {
    const code = runConfigModelsCli(["--json"], {
      read: reader({ efforts: { coder: "low" } }),
      env: { CLAUDE_CODE_EFFORT_LEVEL: "max" },
    });
    expect(code).toBe(0);
    for (const r of claudeRows(JSON.parse(out[0]))) {
      expect(r.effort).toBe("max");
      expect(r.effortSource).toBe("env (CLAUDE_CODE_EFFORT_LEVEL)");
    }
    out.length = 0;
    runConfigModelsCli([], {
      read: reader(undefined),
      env: { CLAUDE_CODE_EFFORT_LEVEL: "max" },
    });
    const text = out.join("\n");
    expect(text).toContain(
      "CLAUDE_CODE_EFFORT_LEVEL=max overrides the effort of every sub-agent",
    );
    expect(text).toMatch(
      /fix-applier\s+sonnet\s+built-in \(sonnet\)\s+max · env/,
    );
  });

  it("ignores an invalid CLAUDE_CODE_EFFORT_LEVEL: no env source on any row, no banner", () => {
    runConfigModelsCli(["--json"], {
      read: reader(undefined),
      env: { CLAUDE_CODE_EFFORT_LEVEL: "bogus" },
    });
    for (const r of claudeRows(JSON.parse(out[0]))) {
      expect(r.effortSource).not.toContain("env (CLAUDE_CODE_EFFORT_LEVEL)");
    }
    out.length = 0;
    runConfigModelsCli([], {
      read: reader(undefined),
      env: { CLAUDE_CODE_EFFORT_LEVEL: "bogus" },
    });
    expect(out.join("\n")).not.toContain("overrides the effort of every");
  });

  it("prints a banner when the running build predates per-spawn effort, and none otherwise", () => {
    runConfigModelsCli([], {
      read: reader(undefined),
      env: { AI_AGENT: "claude-code_2-1-291_agent" },
    });
    expect(out.join("\n")).toContain(
      "Your Claude Code is older than 2.1.292, so efforts.* settings below are ignored",
    );
    out.length = 0;
    runConfigModelsCli([], {
      read: reader(undefined),
      env: { AI_AGENT: "claude-code_2-1-303_agent" },
    });
    expect(out.join("\n")).not.toContain("older than 2.1.292");
    expect(out.join("\n")).not.toContain("Can't tell which Claude Code");
  });

  it("prints a note when the build is undetectable (plain terminal) instead of staying silent", () => {
    runConfigModelsCli([], { read: reader(undefined), env: {} });
    const text = out.join("\n");
    expect(text).toContain("Can't tell which Claude Code version");
    expect(text).toContain("needs 2.1.292+");
    expect(text).not.toContain("older than 2.1.292");
  });

  it("--slug renders the frozen run effort with source `this run (fixed at launch)`, ignoring a differing launch.effort in config", () => {
    const code = runConfigModelsCli(["--slug", "feat"], {
      // A live launch.effort of "low" must never leak in once a state
      // resolved this pipeline's effort to "high" — config is out of the
      // chain the moment --slug resolves a state (config-launch.ts's rule).
      read: reader({ launch: { effort: "low" } }),
      loadState: () => st({ effort: "high" }),
    });
    expect(code).toBe(0);
    const table = out.join("\n");
    expect(table).toMatch(/^effort: high — this run \(fixed at launch\)/m);
  });

  it("with no state and no launch.effort configured, the session effort says flow did not set it", () => {
    const code = runConfigModelsCli([], { read: reader(undefined) });
    expect(code).toBe(0);
    const table = out.join("\n");
    expect(table).toContain(
      "effort: (none) — not set by flow — Claude Code's own setting applies (your saved /effort level for the model, or the model default)",
    );
    expect(table).not.toMatch(/^effort:.*built-in/m);
  });

  it("the table still has exactly four columns", () => {
    const code = runConfigModelsCli([], { read: reader(undefined) });
    expect(code).toBe(0);
    const headerLine = out.find((l) =>
      /PHASE\s+MODEL\s+SOURCE\s+EFFORT/.test(l),
    );
    expect(headerLine).toBeDefined();
    const cols = headerLine!.trim().split(/\s{2,}/);
    expect(cols).toEqual(["PHASE", "MODEL", "SOURCE", "EFFORT"]);
  });

  it("the footer explains per-spawn effort and no longer claims the Task tool lacks the argument", () => {
    const code = runConfigModelsCli([], { read: reader(undefined) });
    expect(code).toBe(0);
    const table = out.join("\n");
    expect(table).toContain(
      "MODEL and EFFORT both resolve at each spawn; set a row's effort with efforts.<key> (same key as models.*) — needs Claude Code 2.1.292+",
    );
    expect(table).not.toContain("no per-spawn effort argument");
  });

  // Story 1b — review-lens rows: default inherited, an explicit
  // config.models.reviewLenses.<lens> override, and the fable-session cap.
  it("renders the eight review-lens rows with their resolved model + source", () => {
    const code = runConfigModelsCli([], {
      read: reader({
        models: { reviewLenses: { "bug-detection": "haiku" } },
      }),
    });
    expect(code).toBe(0);
    const table = out.join("\n");
    // an explicit models.reviewLenses.<lens> value names that layer as source
    expect(table).toMatch(
      /review-lens:bug-detection\s+haiku\s+config \(models\.reviewLenses\.bug-detection\)/,
    );
    // An unconfigured lens with no session state falls through to the session
    // model. MODEL deliberately reads `inherited`, NOT the EFFORT column's
    // `= session`: a model is resolved per spawn and can be overridden per
    // row, while effort is fixed at launch and no row can vary it. Keeping
    // the two words distinct is what preserves that spawn-time/launch-time
    // distinction in the table itself.
    expect(table).toMatch(/review-lens:security\s+inherited\s+inherited/);
  });

  it("a capped review-lens row's SOURCE names the cap", () => {
    const code = runConfigModelsCli(["--slug", "feat"], {
      read: reader(undefined),
      loadState: () => st({ model: "fable" }),
    });
    expect(code).toBe(0);
    const table = out.join("\n");
    expect(table).toMatch(/review-lens:security\s+opus\s+capped/);
    expect(table).toMatch(/review-lens:bug-detection\s+inherited\s+inherited/);
  });

  // Story 2 — a per-pipeline override landed.
  it("--slug overlays a per-phase state override with its state (--model-planning) source", () => {
    const code = runConfigModelsCli(["--slug", "feat"], {
      read: reader(undefined),
      loadState: () => st({ modelPlanning: "fable" }),
    });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(
      /planning\s+fable\s+state \(--model-planning\)/,
    );
  });

  it("--json names every Google-plan and fixed step exactly once, grouped by kind", () => {
    runConfigModelsCli(["--json"], { read: reader(undefined) });
    const parsed = JSON.parse(out[0]) as { kind: string; phase: string }[];
    const names = (k: string) =>
      parsed.filter((r) => r.kind === k).map((r) => r.phase);
    expect(names("google")).toEqual([
      "review-lens (Gemini)",
      "intent-guess (Gemini)",
      "lens-reroute",
      "research-gather",
      "research-refute",
      "research-refute-fallback",
      "plan-review-1",
      "plan-review-2",
      "blind-survey-1",
      "blind-survey-2",
      "claude-lenses (delegated)",
      "scout (delegated)",
    ]);
    expect(names("fixed")).toEqual([
      "blind-judge",
      "ui-design-critic",
      "explanation-judge",
      "plan-review-fallback",
      "epic-manager",
      "gemini-lens retry",
    ]);
    const all = parsed.map((r) => `${r.kind}:${r.phase}`);
    expect(new Set(all).size).toBe(all.length);
  });

  it("--json: every row, of every kind, carries the shared core fields", () => {
    runConfigModelsCli(["--json"], { read: reader(undefined) });
    const parsed = JSON.parse(out[0]) as Record<string, unknown>[];
    for (const r of parsed) {
      for (const f of [
        "kind",
        "phase",
        "model",
        "source",
        "effort",
        "limit",
        "giveUp",
      ]) {
        expect(r, `${r.kind}:${r.phase} lacks ${f}`).toHaveProperty(f);
      }
    }
    const googleKeyed = parsed.filter(
      (r) => r.kind === "google" && r.limitKey !== null,
    );
    expect(googleKeyed.length).toBeGreaterThan(0);
    for (const r of googleKeyed) {
      expect(r.limitKey, String(r.phase)).toMatch(
        /^(delegate\.timeouts\.\w+|research\.timeout)$/,
      );
    }
    const get = (p: string) => parsed.find((r) => r.phase === p);
    expect(get("plan-review-1")).toMatchObject({
      limitKey: "delegate.timeouts.planReview",
      giveUp: "20m",
    });
    expect(get("planning")).toMatchObject({ limit: "none", giveUp: "none" });
  });

  it("a configured limit shows its value and config source in the Google row", () => {
    runConfigModelsCli(["--json"], {
      read: reader({ delegate: { timeouts: { planReview: "25m" } } }),
    });
    const row = JSON.parse(out[0]).find(
      (r: { phase: string }) => r.phase === "plan-review-1",
    );
    expect(row).toMatchObject({
      kind: "google",
      limit: "25m",
      limitSource: "config (delegate.timeouts.planReview)",
      giveUpSec: 1500 + 300,
    });
  });

  it("an inactive delegation reads off, and the default Carbon review lens is a built-in", () => {
    runConfigModelsCli(["--json"], { read: reader(undefined) });
    const rows = JSON.parse(out[0]);
    const get = (p: string) =>
      rows.find((r: { phase: string }) => r.phase === p);
    expect(get("claude-lenses (delegated)").model).toBe(
      "off (Claude sub-agent)",
    );
    expect(get("scout (delegated)")).toMatchObject({
      limit: "8m",
      limitSource: expect.stringContaining("fixed"),
    });
    expect(get("review-lens (Gemini)")).toMatchObject({
      model: "Gemini 4 Carbon (High)",
      limit: "20m",
    });
  });

  it("config warnings go to stderr in --json and below the tables otherwise", () => {
    const read = reader({ delegate: { timeouts: { reviewLens: "90m" } } });
    runConfigModelsCli(["--json"], { read });
    expect(err.join("\n")).toContain("delegate.timeouts.reviewLens");
    expect(JSON.parse(out[0])).toBeInstanceOf(Array);
    out.length = 0;
    err.length = 0;
    runConfigModelsCli([], { read });
    expect(out.join("\n")).toMatch(/warning: delegate\.timeouts\.reviewLens/);
    expect(err).toEqual([]);
  });

  // Story 4 — machine-readable output.
  it("--json emits a parseable array of {phase,model,source,effort,effortSource}", () => {
    const code = runConfigModelsCli(["--json"], { read: reader(undefined) });
    expect(code).toBe(0);
    // exactly one stdout line, no footer/color/session-effort line
    expect(out.length).toBe(1);
    const parsed = JSON.parse(out[0]);
    expect(Array.isArray(parsed)).toBe(true);
    // 9 original spawn sites (incl. product-critic) + 8 review-lens rows (bug-detection, security,
    // pattern-consistency, performance, supply-chain, test-coverage,
    // product, intent-guess) + the config-only `ui-driver` row
    const claude = claudeRows(parsed);
    expect(claude.length).toBe(18);
    for (const r of claude) {
      expect(r.kind).toBe("claude");
      expect(r).toHaveProperty("phase");
      expect(r).toHaveProperty("model");
      expect(r).toHaveProperty("source");
      expect(r).toHaveProperty("effort");
      expect(r).toHaveProperty("effortSource");
    }
    const fixApplier = parsed.find(
      (r: { phase: string }) => r.phase === "fix-applier",
    );
    expect(fixApplier).toMatchObject({
      model: "sonnet",
      source: "built-in (sonnet)",
      effort: "medium",
      effortSource: "built-in (fix-applier, ≤ session)",
    });
    const product = parsed.find(
      (r: { phase: string }) => r.phase === "review-lens:product",
    );
    expect(product).toMatchObject({
      model: "opus",
      source: "built-in (opus)",
      effort: "medium",
      effortSource: "built-in (review-lens:product)",
    });
    const session = parsed.find(
      (r: { phase: string }) => r.phase === "session",
    );
    expect(session).toMatchObject({
      effort: "(none)",
      effortSource:
        "not set by flow — Claude Code's own setting applies (your saved /effort level for the model, or the model default)",
    });
  });

  // Story 6 — discoverability.
  it("--help prints the config help and exits 0 without reading state/config", () => {
    const code = runConfigModelsCli(["--help"], {
      read: () => {
        throw new Error("must not read config on --help");
      },
    });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/flow config/);
  });

  // Story 7 — an explicit bad --slug fails loudly.
  it("--slug for a missing pipeline exits non-zero, names the slug, prints no table", () => {
    const code = runConfigModelsCli(["--slug", "ghost"], {
      read: reader(undefined),
      loadState: () => null,
    });
    expect(code).not.toBe(0);
    expect(err.join("\n")).toContain("no feature pipeline 'ghost'");
    expect(out).toEqual([]);
  });

  it("rejects an unknown option with exit 2", () => {
    const code = runConfigModelsCli(["--bogus"], { read: reader(undefined) });
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("unknown option '--bogus'");
  });

  it("rejects --slug without a value with exit 2", () => {
    const code = runConfigModelsCli(["--slug"], { read: reader(undefined) });
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("--slug requires a value");
  });
});
