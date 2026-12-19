import * as fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DELEGATED_LENSES,
  DELEGATABLE_LENSES,
  DELEGATE_MODEL_DEFAULTS,
  DELEGATED_SCOUT_TIMEOUT,
  sameAgyModel,
  WITHDRAWN_MODELS,
  collectDelegateModelWarnings,
  resolveDelegateModel,
  resolveDelegatedLenses,
  type DelegateSurface,
} from "./delegate-models";
import { DELEGATE_TIMEOUT_DEFAULTS } from "./delegate-timeouts";
import type { ReadConfigFile } from "./models-config";

// Inject the config-read seam so the real ~/.flow/config.json is never
// touched. Mirrors models-config.test.ts's `reader` helper.
const reader =
  (raw: unknown): ReadConfigFile =>
  () =>
    raw;

const ALL_SURFACES = Object.keys(DELEGATE_MODEL_DEFAULTS) as DelegateSurface[];

let stderrSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  stderrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  stderrSpy.mockRestore();
});

describe("resolveDelegateModel", () => {
  it("resolves the seeded default for every surface when the config file is absent", () => {
    for (const surface of ALL_SURFACES) {
      expect(resolveDelegateModel(surface, reader(undefined))).toBe(
        DELEGATE_MODEL_DEFAULTS[surface],
      );
    }
  });

  it("resolves the default silently on malformed/non-object JSON", () => {
    expect(resolveDelegateModel("intentGuess", reader("not-an-object"))).toBe(
      DELEGATE_MODEL_DEFAULTS.intentGuess,
    );
    expect(resolveDelegateModel("intentGuess", reader(null))).toBe(
      DELEGATE_MODEL_DEFAULTS.intentGuess,
    );
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it("resolves the default when delegate.models key is absent", () => {
    expect(
      resolveDelegateModel("reviewLens", reader({ delegate: { models: {} } })),
    ).toBe(DELEGATE_MODEL_DEFAULTS.reviewLens);
    expect(resolveDelegateModel("reviewLens", reader({ delegate: {} }))).toBe(
      DELEGATE_MODEL_DEFAULTS.reviewLens,
    );
    expect(resolveDelegateModel("reviewLens", reader({}))).toBe(
      DELEGATE_MODEL_DEFAULTS.reviewLens,
    );
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it("a present well-typed override wins", () => {
    expect(
      resolveDelegateModel(
        "planReview",
        reader({
          delegate: { models: { planReview: "GPT-OSS 120B (Medium)" } },
        }),
      ),
    ).toBe("GPT-OSS 120B (Medium)");
  });

  it("a present wrong-typed value (number) warns on stderr and resolves the default", () => {
    expect(
      resolveDelegateModel(
        "researchGather",
        reader({ delegate: { models: { researchGather: 42 } } }),
      ),
    ).toBe(DELEGATE_MODEL_DEFAULTS.researchGather);
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    expect(stderrSpy.mock.calls[0]![0]).toContain(
      "delegate.models.researchGather",
    );
  });

  it("a present wrong-typed value (object) warns on stderr and resolves the default", () => {
    // A distinct surface from the number-typed case above: the once-per-
    // process warn dedup (see the next test) means re-using "researchGather"
    // here would silently record zero further calls, not re-prove the warn
    // path — that would be a false pass, not a real assertion.
    expect(
      resolveDelegateModel(
        "researchRefute",
        reader({ delegate: { models: { researchRefute: {} } } }),
      ),
    ).toBe(DELEGATE_MODEL_DEFAULTS.researchRefute);
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    expect(stderrSpy.mock.calls[0]![0]).toContain(
      "delegate.models.researchRefute",
    );
  });

  it("the override-active notice fires once per surface per process, even across repeated calls", () => {
    const cfg = reader({
      delegate: { models: { reviewLens: "GPT-OSS 120B (Medium)" } },
    });
    resolveDelegateModel("reviewLens", cfg);
    resolveDelegateModel("reviewLens", cfg);
    resolveDelegateModel("reviewLens", cfg);
    const overrideCalls = stderrSpy.mock.calls.filter((c: unknown[]) =>
      String(c[0]).includes("config override active"),
    );
    expect(overrideCalls.length).toBe(1);
  });

  it("scout's default is null, and a config override makes it non-null", () => {
    expect(DELEGATE_MODEL_DEFAULTS.scout).toBeNull();
    expect(resolveDelegateModel("scout", reader(undefined))).toBeNull();
    expect(
      resolveDelegateModel(
        "scout",
        reader({ delegate: { models: { scout: "Gemini 3.1 Pro (High)" } } }),
      ),
    ).toBe("Gemini 3.1 Pro (High)");
  });

  it("every consumer routes through resolveDelegateModel with its own surface key", () => {
    const intentGuessSrc = fs.readFileSync(
      new URL("../flow-gemini-intent-guess.ts", import.meta.url),
      "utf8",
    );
    expect(intentGuessSrc).toContain('resolveDelegateModel("intentGuess"');

    const lensSrc = fs.readFileSync(
      new URL("../flow-gemini-lens.ts", import.meta.url),
      "utf8",
    );
    expect(lensSrc).toContain('resolveDelegateModel("reviewLens"');

    const agyLensesSrc = fs.readFileSync(
      new URL("../flow-agy-lenses.ts", import.meta.url),
      "utf8",
    );
    expect(agyLensesSrc).toContain('resolveDelegateModel("claudeLenses"');
    expect(agyLensesSrc).toContain('resolveDelegateModel("lensReroute"');

    const agyScoutSrc = fs.readFileSync(
      new URL("../flow-agy-scout.ts", import.meta.url),
      "utf8",
    );
    expect(agyScoutSrc).toContain('resolveDelegateModel("scout"');

    const researchRunSrc = fs.readFileSync(
      new URL("./research-defaults.ts", import.meta.url),
      "utf8",
    );
    expect(researchRunSrc).toContain("DELEGATE_MODEL_DEFAULTS[surface]");
    expect(researchRunSrc).toContain('"researchRefuteFallback"');

    const planReviewSrc = fs.readFileSync(
      new URL("../flow-plan-review.ts", import.meta.url),
      "utf8",
    );
    expect(planReviewSrc).toContain(
      'resolveDelegateModel("planReview", configReader)',
    );
    expect(planReviewSrc).toContain('"planReviewSecond",\n    configReader');

    const blindSurveySrc = fs.readFileSync(
      new URL("../flow-blind-survey.ts", import.meta.url),
      "utf8",
    );
    expect(blindSurveySrc).toContain(
      'resolveDelegateModel("blindSurvey", deps.readConfig)',
    );
    expect(blindSurveySrc).toContain(
      '"blindSurveySecond",\n    deps.readConfig',
    );
  });

  it("planReview/planReviewSecond stay on DIFFERENT vendor families, with no runtime guard to fall back on", () => {
    // Verified asymmetry (2026-09-05): flow-research-run.ts and
    // flow-blind-survey.ts each carry a runtime equality guard for their
    // pairs (see the two distinctness tests above), but flow-plan-review.ts
    // resolves MODEL and SECOND_MODEL and never compares them at runtime —
    // planReview/planReviewSecond is the one adversarial pair with NO
    // runtime protection, so this static default-level guard is the only
    // thing standing between it and a same-family collapse.
    const planFamily = DELEGATE_MODEL_DEFAULTS.planReview!.split(/[\s-]/)[0];
    const secondFamily =
      DELEGATE_MODEL_DEFAULTS.planReviewSecond!.split(/[\s-]/)[0];
    expect(planFamily).toBe("gemini");
    expect(secondFamily).toBe("claude");
    expect(planFamily).not.toBe(secondFamily);
  });

  it("every non-null default is an agy model id (lowercase, ends in a tier)", () => {
    // Ids survived the vendor's 2026-12-18 rename of display names; the
    // form is pinned so a display name does not creep back in.
    for (const surface of ALL_SURFACES) {
      const value = DELEGATE_MODEL_DEFAULTS[surface];
      if (value === null) continue;
      expect(value).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*-(low|medium|high|xhigh)$/);
    }
  });

  it("gather/refute defaults stay distinct (flow-research-run diversity guard would silently downgrade an equal pair)", () => {
    expect(DELEGATE_MODEL_DEFAULTS.researchGather).not.toBe(
      DELEGATE_MODEL_DEFAULTS.researchRefute,
    );
  });

  it("blind-survey defaults stay distinct (flow-blind-survey diversity guard would silently downgrade an equal pair)", () => {
    expect(DELEGATE_MODEL_DEFAULTS.blindSurvey).not.toBe(
      DELEGATE_MODEL_DEFAULTS.blindSurveySecond,
    );
  });

  it("adversarial pairs stay on DIFFERENT product-line prefixes, not merely different strings", () => {
    // The two distinctness guards above test string inequality. The runtime
    // guards (resolveModels, flow-blind-survey) treat an id and a display name
    // of one model as equal via sameAgyModel, but still allow two different
    // models from the same product line. That is too weak for the property
    // those pairs actually exist to hold: gather-vs-refute and survey-vs-second are ADVERSARIAL, so two
    // different models from the SAME product line (e.g. "Gemini 3.1 Pro
    // (High)" refuting "Gemini 3.8 Flash (High)") would pass both string
    // checks while collapsing the cross-line tension into intra-line
    // confirmation, with nothing warning. Scope is defaults only; a config
    // override stays deliberately unguarded (a configured pair can collide;
    // flow-research-run's runtime guard substitutes the fallback). NOTE: `family()` here
    // derives a product-line PREFIX (first token of the id, e.g. "claude" /
    // "gemini"), not a vendor: "claude-opus" and "claude-sonnet" both reduce to
    // "claude" and would NOT be caught by this guard; that's a
    // known narrower-than-the-name gap, not a bug in this assertion.
    const family = (value: string) => value.split(/[\s-]/)[0]!;
    for (const [a, b] of [
      ["researchGather", "researchRefute"],
      ["blindSurvey", "blindSurveySecond"],
    ] as const) {
      const va = DELEGATE_MODEL_DEFAULTS[a];
      const vb = DELEGATE_MODEL_DEFAULTS[b];
      expect(va).not.toBeNull();
      expect(vb).not.toBeNull();
      const famA = family(va as string);
      const famB = family(vb as string);
      expect(famA.length).toBeGreaterThan(0);
      expect(famB.length).toBeGreaterThan(0);
      expect(famA).not.toBe(famB);
    }
  });

  it("docs/configuration.md's delegate-models table cannot drift from the code defaults", () => {
    // PR #644 shipped a code flip whose docs/configuration.md "default today"
    // row went stale, and only a human reviewer caught it. This makes that
    // class of drift mechanical for this file (the prose copies in the
    // research docs are covered by bin/model-name-literal-lint.test.ts). Reads the doc module-relative, the same way
    // the consumer-routing test above does (NOT cwd-relative — a cwd-relative
    // read here would ENOENT under any invocation whose cwd isn't the repo
    // root, e.g. a single-file vitest run from an editor).
    const doc = fs
      .readFileSync(
        new URL("../../docs/configuration.md", import.meta.url),
        "utf8",
      )
      .split("\n");
    // Anchor the search to the "## Delegate models" table specifically: the
    // doc also has a "## Delegate timeouts" table AND a namespace-distinct
    // `models.scout` row under "## Per-phase models" that both match a bare
    // `` `scout` `` substring search, so scanning the whole document would
    // silently pick the wrong row the moment `scout`'s default flips non-null.
    const tableStart = doc.findIndex((line) =>
      line.startsWith("## Delegate models"),
    );
    expect(
      tableStart,
      "docs/configuration.md is missing the Delegate models heading",
    ).toBeGreaterThanOrEqual(0);
    const nextHeadingOffset = doc
      .slice(tableStart + 1)
      .findIndex((line) => line.startsWith("## "));
    const tableEnd =
      nextHeadingOffset === -1
        ? doc.length
        : tableStart + 1 + nextHeadingOffset;
    const tableLines = doc.slice(tableStart, tableEnd);
    for (const surface of ALL_SURFACES) {
      const value = DELEGATE_MODEL_DEFAULTS[surface];
      if (value === null) continue;
      const row = tableLines.find(
        (line) =>
          line.trimStart().startsWith("|") && line.includes(`\`${surface}\``),
      );
      expect(
        row,
        `no docs/configuration.md Delegate models table row for ${surface}`,
      ).toBeDefined();
      expect(row, `stale doc row for ${surface}: expected ${value}`).toContain(
        value,
      );
    }
  });

  it("each step's default follows its verdict in the Carbon smoke record", () => {
    const record = JSON.parse(
      fs.readFileSync(
        new URL("../../docs/eval/carbon-4-smoke-2026-11.json", import.meta.url),
        "utf8",
      ),
    ) as { verdicts: Record<string, string> };
    // reviewLens and lensReroute failed the smoke and kept Argon until
    // `agy models` stopped offering it; the 2026-12-06 addendum moved them to
    // Carbon on that withdrawal, so the verdict no longer decides them.
    const withdrawnDefaultSteps: string[] = ["reviewLens", "lensReroute"];
    for (const surface of [
      "intentGuess",
      "researchGather",
      "blindSurvey",
      "planReview",
      "reviewLens",
      "lensReroute",
    ] as const) {
      const verdict = record.verdicts[surface];
      expect(verdict, `no smoke verdict for ${surface}`).toBeDefined();
      if (withdrawnDefaultSteps.includes(surface)) continue;
      if (verdict.startsWith("pass")) {
        expect(DELEGATE_MODEL_DEFAULTS[surface]).toBe("gemini-4-carbon-medium");
      }
    }
  });

  it("no default names a model agy no longer offers", () => {
    for (const surface of ALL_SURFACES) {
      const value = DELEGATE_MODEL_DEFAULTS[surface];
      if (value === null) continue;
      for (const withdrawn of WITHDRAWN_MODELS) {
        expect(sameVersionedModel(value, withdrawn)).toBe(false);
      }
    }
    expect(DELEGATE_MODEL_DEFAULTS.reviewLens).toBe("gemini-4-carbon-high");
    expect(DELEGATE_MODEL_DEFAULTS.lensReroute).toBe("gemini-4-carbon-medium");
  });
});

// sameAgyModel ignores every version number; the withdrawn-model check must
// not confuse a future generation with a withdrawn one, yet still match an id
// with the old display name (which carries no version) of the same version.
const slug = (v: string): string =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const hasVersion = (v: string): boolean =>
  slug(v)
    .split("-")
    .some((seg) => /^\d+$/.test(seg));
function sameVersionedModel(a: string, b: string): boolean {
  return hasVersion(a) && hasVersion(b)
    ? slug(a) === slug(b)
    : sameAgyModel(a, b);
}

describe("withdrawn-model comparison", () => {
  it("does not confuse a future generation with a withdrawn model", () => {
    expect(
      sameVersionedModel("gemini-5-argon-high", "gemini-4-argon-high"),
    ).toBe(false);
  });

  it("still matches an id and the old display name of the same version", () => {
    expect(
      sameVersionedModel("Gemini Argon (High)", "gemini-4-argon-high"),
    ).toBe(true);
    expect(
      sameVersionedModel("gemini-4-argon-high", "gemini-4-argon-high"),
    ).toBe(true);
  });
});

describe("sameAgyModel", () => {
  it("treats one model written as an id or a display name as equal", () => {
    expect(sameAgyModel("Gemini 4 Carbon (High)", "Gemini Carbon (High)")).toBe(
      true,
    );
    expect(sameAgyModel("Gemini Carbon (High)", "gemini-4-carbon-high")).toBe(
      true,
    );
    expect(sameAgyModel("Gemini 4 Carbon (High)", "gemini-4-carbon-high")).toBe(
      true,
    );
    expect(sameAgyModel("Claude Opus 5.5 (High)", "claude-opus-5-5-high")).toBe(
      true,
    );
  });

  it("ignores every version number, by design", () => {
    expect(sameAgyModel("claude-opus-5-5-high", "claude-opus-4-7-high")).toBe(
      true,
    );
  });

  it("keeps different tiers, product lines and families apart", () => {
    expect(sameAgyModel("gemini-4-carbon-high", "gemini-4-carbon-medium")).toBe(
      false,
    );
    expect(sameAgyModel("claude-opus-5-5-high", "claude-sonnet-5-5-high")).toBe(
      false,
    );
    expect(sameAgyModel("gemini-4-carbon-high", "gemini-4-neon-high")).toBe(
      false,
    );
  });
});

describe("collectDelegateModelWarnings", () => {
  it("is empty for an absent or clean table", () => {
    expect(collectDelegateModelWarnings(reader(undefined))).toEqual([]);
    expect(
      collectDelegateModelWarnings(
        reader({ delegate: { models: { planReview: "Gemini 4 Test (Low)" } } }),
      ),
    ).toEqual([]);
  });

  it("names an unknown key and a non-string value without printing", () => {
    const warnings = collectDelegateModelWarnings(
      reader({
        delegate: { models: { planReveiw: "x", blindSurvey: 5 } },
      }),
    );
    expect(warnings).toHaveLength(2);
    expect(warnings.join("\n")).toContain("delegate.models.planReveiw");
    expect(warnings.join("\n")).toContain("delegate.models.blindSurvey");
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it("warns that a Claude lensReroute override is ignored, as the runtime does", () => {
    const warnings = collectDelegateModelWarnings(
      reader({
        delegate: { models: { lensReroute: "Claude Opus 5.5 (High)" } },
      }),
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("delegate.models.lensReroute");
    expect(warnings[0]).toContain("ignoring");
  });
});

describe("lensReroute surface", () => {
  it("resolves a Gemini override", () => {
    expect(
      resolveDelegateModel(
        "lensReroute",
        reader({
          delegate: { models: { lensReroute: "Gemini 4 Test (Low)" } },
        }),
      ),
    ).toBe("Gemini 4 Test (Low)");
  });

  it("ignores a Claude override with one warning and returns the default", () => {
    const cfg = reader({
      delegate: { models: { lensReroute: "Claude Opus 5.5 (High)" } },
    });
    expect(resolveDelegateModel("lensReroute", cfg)).toBe(
      DELEGATE_MODEL_DEFAULTS.lensReroute,
    );
    expect(resolveDelegateModel("lensReroute", cfg)).toBe(
      DELEGATE_MODEL_DEFAULTS.lensReroute,
    );
    const warnings = stderrSpy.mock.calls.filter((c: unknown[]) =>
      String(c[0]).includes("delegate.models.lensReroute"),
    );
    expect(warnings).toHaveLength(1);
  });
});

describe("claudeLenses surface", () => {
  it("defaults to null (delegation off) until a recall check records a clear", () => {
    expect(DELEGATE_MODEL_DEFAULTS.claudeLenses).toBeNull();
    expect(resolveDelegateModel("claudeLenses", reader(undefined))).toBeNull();
  });

  it("resolves a configured agy variant", () => {
    expect(
      resolveDelegateModel(
        "claudeLenses",
        reader({
          delegate: { models: { claudeLenses: "Claude Opus 5.5 (High)" } },
        }),
      ),
    ).toBe("Claude Opus 5.5 (High)");
  });

  it("keeps the delegated lens default and the fixed scout budget at 8m", () => {
    expect(DELEGATE_TIMEOUT_DEFAULTS.claudeLenses).toBe("8m");
    expect(DELEGATED_SCOUT_TIMEOUT).toBe("8m");
  });
});

describe("resolveDelegatedLenses", () => {
  const cfg = (lenses: unknown) => reader({ delegate: { lenses } });

  it("defaults to the empty set when config is absent", () => {
    expect(DEFAULT_DELEGATED_LENSES).toEqual([]);
    expect(resolveDelegatedLenses(reader(undefined))).toEqual([]);
    expect(resolveDelegatedLenses(reader({ delegate: {} }))).toEqual([]);
  });

  it("lists exactly the seven real lenses as delegatable", () => {
    expect(DELEGATABLE_LENSES).toHaveLength(7);
    expect(DELEGATABLE_LENSES).not.toContain("intent-guess");
  });

  it("returns a valid configured list", () => {
    expect(
      resolveDelegatedLenses(cfg(["bug-detection", "test-coverage"])),
    ).toEqual(["bug-detection", "test-coverage"]);
  });

  it("drops unknown entries (including intent-guess) with a warning", () => {
    const out = resolveDelegatedLenses(
      cfg(["security", "intent-guess", "not-a-lens-xyz", 7]),
    );
    expect(out).toEqual(["security"]);
    const messages = stderrSpy.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(messages.some((m: string) => m.includes("intent-guess"))).toBe(true);
    expect(messages.some((m: string) => m.includes("not-a-lens-xyz"))).toBe(
      true,
    );
  });

  it("de-duplicates repeated entries", () => {
    expect(resolveDelegatedLenses(cfg(["security", "security"]))).toEqual([
      "security",
    ]);
  });

  it("returns the default for a wrong-typed value", () => {
    expect(resolveDelegatedLenses(cfg("security"))).toEqual([]);
    expect(resolveDelegatedLenses(cfg({ a: 1 }))).toEqual([]);
  });
});

describe("delegation defaults match the recorded recall verdicts", () => {
  const record = JSON.parse(
    fs.readFileSync("docs/eval/agy-delegation-recall-2026-10.json", "utf8"),
  ) as {
    lenses: Record<string, { verdict: string }>;
    scout: { verdict: string } | null;
  };

  it("delegates by default exactly the lenses whose verdict is delegate", () => {
    const cleared = Object.entries(record.lenses)
      .filter(([, v]) => v.verdict === "delegate")
      .map(([l]) => l)
      .sort();
    expect([...DEFAULT_DELEGATED_LENSES].sort()).toEqual(cleared);
    expect(DELEGATE_MODEL_DEFAULTS.claudeLenses !== null).toBe(
      cleared.length > 0,
    );
  });

  it("sets the scout default iff the scout verdict is delegate", () => {
    expect(DELEGATE_MODEL_DEFAULTS.scout !== null).toBe(
      record.scout?.verdict === "delegate",
    );
  });
});
