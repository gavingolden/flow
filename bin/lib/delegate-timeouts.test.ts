import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampDelegateTimeout,
  collectDelegateTimeoutWarnings,
  DELEGATE_TIMEOUT_DEFAULTS,
  DELEGATE_TIMEOUT_CEILING,
  DELEGATE_TIMEOUT_FLOOR,
  describeDelegateTimeout,
  godurToSec,
  isGoDuration,
  resolveDelegateTimeout,
  type DelegateTimeoutSurface,
} from "./delegate-timeouts";
import type { ReadConfigFile } from "./models-config";

// Inject the config-read seam so the real ~/.flow/config.json is never
// touched. Mirrors delegate-models.test.ts's `reader` helper.
const reader =
  (raw: unknown): ReadConfigFile =>
  () =>
    raw;

const ALL_SURFACES = Object.keys(
  DELEGATE_TIMEOUT_DEFAULTS,
) as DelegateTimeoutSurface[];

let stderrSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  stderrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  stderrSpy.mockRestore();
});

describe("isGoDuration", () => {
  it.each(["8m", "5m", "90s", "2m30s", "1.5h", "500ms", "10us", "10µs", "1ns"])(
    "accepts %s",
    (value) => {
      expect(isGoDuration(value)).toBe(true);
    },
  );

  it.each(["", "8", "m", "8mm", "8 m", "eight minutes", "-8m"])(
    "rejects %s",
    (value) => {
      expect(isGoDuration(value)).toBe(false);
    },
  );

  it("accepts trailing/leading whitespace around an otherwise valid duration", () => {
    expect(isGoDuration(" 8m ")).toBe(true);
  });
});

describe("godurToSec", () => {
  it("converts single-unit durations", () => {
    expect(godurToSec("8m")).toBe(480);
    expect(godurToSec("90s")).toBe(90);
    expect(godurToSec("1h")).toBe(3600);
  });

  it("converts compound durations", () => {
    expect(godurToSec("2m30s")).toBe(150);
  });

  it("converts sub-second units", () => {
    expect(godurToSec("500ms")).toBeCloseTo(0.5);
  });

  it("throws on an invalid duration", () => {
    expect(() => godurToSec("eight minutes")).toThrow(/invalid duration/);
    expect(() => godurToSec("")).toThrow(/invalid duration/);
  });
});

describe("resolveDelegateTimeout", () => {
  it("resolves the seeded default for every surface when the config file is absent", () => {
    for (const surface of ALL_SURFACES) {
      expect(resolveDelegateTimeout(surface, reader(undefined))).toBe(
        DELEGATE_TIMEOUT_DEFAULTS[surface],
      );
    }
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it("resolves the default silently on malformed/non-object JSON", () => {
    expect(resolveDelegateTimeout("reviewLens", reader("not-an-object"))).toBe(
      DELEGATE_TIMEOUT_DEFAULTS.reviewLens,
    );
    expect(resolveDelegateTimeout("reviewLens", reader(null))).toBe(
      DELEGATE_TIMEOUT_DEFAULTS.reviewLens,
    );
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it("resolves the default when delegate.timeouts key is absent", () => {
    expect(
      resolveDelegateTimeout(
        "intentGuess",
        reader({ delegate: { timeouts: {} } }),
      ),
    ).toBe(DELEGATE_TIMEOUT_DEFAULTS.intentGuess);
    expect(
      resolveDelegateTimeout("intentGuess", reader({ delegate: {} })),
    ).toBe(DELEGATE_TIMEOUT_DEFAULTS.intentGuess);
    expect(resolveDelegateTimeout("intentGuess", reader({}))).toBe(
      DELEGATE_TIMEOUT_DEFAULTS.intentGuess,
    );
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it("resolves each of the eight surfaces to its per-step default", () => {
    expect(DELEGATE_TIMEOUT_DEFAULTS).toEqual({
      reviewLens: "20m",
      intentGuess: "10m",
      planReview: "15m",
      planReviewSecond: "15m",
      blindSurvey: "10m",
      blindSurveySecond: "6m",
      claudeLenses: "8m",
      lensReroute: "20m",
    });
    for (const surface of ALL_SURFACES) {
      const sec = godurToSec(DELEGATE_TIMEOUT_DEFAULTS[surface]);
      expect(sec).toBeGreaterThanOrEqual(godurToSec(DELEGATE_TIMEOUT_FLOOR));
      expect(sec).toBeLessThanOrEqual(godurToSec(DELEGATE_TIMEOUT_CEILING));
    }
  });

  it("an override between the old 9m clamp and the new bound passes through", async () => {
    // Fresh module: the warn-once sets are process singletons.
    vi.resetModules();
    const fresh = await import("./delegate-timeouts");
    expect(
      fresh.resolveDelegateTimeout(
        "intentGuess",
        reader({ delegate: { timeouts: { intentGuess: "15m" } } }),
      ),
    ).toBe("15m");
  });

  it("a present well-typed override under the ceiling wins", () => {
    expect(
      resolveDelegateTimeout(
        "reviewLens",
        reader({ delegate: { timeouts: { reviewLens: "6m" } } }),
      ),
    ).toBe("6m");
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    expect(stderrSpy.mock.calls[0]![0]).toContain("config override active");
  });

  it("a present wrong-typed value (number) warns once and resolves the default", () => {
    expect(
      resolveDelegateTimeout(
        "intentGuess",
        reader({ delegate: { timeouts: { intentGuess: 42 } } }),
      ),
    ).toBe(DELEGATE_TIMEOUT_DEFAULTS.intentGuess);
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    expect(stderrSpy.mock.calls[0]![0]).toContain(
      "delegate.timeouts.intentGuess",
    );
  });

  it("a present invalid-grammar string warns once and resolves the default", () => {
    expect(
      resolveDelegateTimeout(
        "reviewLens",
        reader({ delegate: { timeouts: { reviewLens: "eight minutes" } } }),
      ),
    ).toBe(DELEGATE_TIMEOUT_DEFAULTS.reviewLens);
    expect(stderrSpy).toHaveBeenCalledTimes(1);
  });

  it("passes a 25m override unclamped", () => {
    expect(
      resolveDelegateTimeout(
        "planReview",
        reader({ delegate: { timeouts: { planReview: "25m" } } }),
      ),
    ).toBe("25m");
    expect(stderrSpy.mock.calls[0]![0]).toContain("config override active");
  });

  it("warns and clamps to the 60-minute bound when the override exceeds it", () => {
    expect(
      resolveDelegateTimeout(
        "reviewLens",
        reader({ delegate: { timeouts: { reviewLens: "90m" } } }),
      ),
    ).toBe(DELEGATE_TIMEOUT_CEILING);
    expect(DELEGATE_TIMEOUT_CEILING).toBe("60m");
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    expect(stderrSpy.mock.calls[0]![0]).toContain("sanity bound");
  });

  it("warns and clamps to the 1-minute floor when the override is under it", () => {
    expect(
      resolveDelegateTimeout(
        "blindSurvey",
        reader({ delegate: { timeouts: { blindSurvey: "30s" } } }),
      ),
    ).toBe(DELEGATE_TIMEOUT_FLOOR);
    expect(DELEGATE_TIMEOUT_FLOOR).toBe("1m");
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    expect(stderrSpy.mock.calls[0]![0]).toContain("floor");
  });

  // The remaining specs need a fresh module instance per test: the warn-once sets are
  // module-scoped singletons, so re-using either surface's override/clamp
  // slot across tests above would silently record zero further calls — a
  // false pass, not a real assertion. vi.resetModules() + a fresh dynamic
  // import gives each of these its own singleton, mirroring
  // command-lint.test.ts's isolation pattern.
  it("an override exactly at the ceiling is accepted without a clamp warning", async () => {
    vi.resetModules();
    const fresh = await import("./delegate-timeouts");
    expect(
      fresh.resolveDelegateTimeout(
        "reviewLens",
        reader({
          delegate: { timeouts: { reviewLens: DELEGATE_TIMEOUT_CEILING } },
        }),
      ),
    ).toBe(DELEGATE_TIMEOUT_CEILING);
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    expect(stderrSpy.mock.calls[0]![0]).toContain("config override active");
  });

  it("the override-active notice fires once per surface per process, even across repeated calls", async () => {
    vi.resetModules();
    const fresh = await import("./delegate-timeouts");
    const cfg = reader({ delegate: { timeouts: { intentGuess: "6m" } } });
    fresh.resolveDelegateTimeout("intentGuess", cfg);
    fresh.resolveDelegateTimeout("intentGuess", cfg);
    fresh.resolveDelegateTimeout("intentGuess", cfg);
    const overrideCalls = stderrSpy.mock.calls.filter((c: unknown[]) =>
      String(c[0]).includes("config override active"),
    );
    expect(overrideCalls.length).toBe(1);
  });

  it("the clamp notice fires once per surface per process, even across repeated calls", async () => {
    vi.resetModules();
    const fresh = await import("./delegate-timeouts");
    const cfg = reader({ delegate: { timeouts: { intentGuess: "90m" } } });
    fresh.resolveDelegateTimeout("intentGuess", cfg);
    fresh.resolveDelegateTimeout("intentGuess", cfg);
    const clampCalls = stderrSpy.mock.calls.filter((c: unknown[]) =>
      String(c[0]).includes("sanity bound"),
    );
    expect(clampCalls.length).toBe(1);
  });
});

describe("clampDelegateTimeout", () => {
  it("applies the same floor and ceiling as the config path", async () => {
    vi.resetModules();
    const fresh = await import("./delegate-timeouts");
    expect(fresh.clampDelegateTimeout("30s", "reviewLens")).toBe("1m");
    expect(fresh.clampDelegateTimeout("90m", "planReview")).toBe("60m");
    expect(fresh.clampDelegateTimeout("25m", "intentGuess")).toBe("25m");
    expect(stderrSpy).toHaveBeenCalledTimes(2);
  });

  it("falls back to the default on a malformed flag value", () => {
    expect(clampDelegateTimeout("soon", "lensReroute")).toBe(
      DELEGATE_TIMEOUT_DEFAULTS.lensReroute,
    );
  });
});

describe("describeDelegateTimeout", () => {
  it("reports the built-in default with no warning", () => {
    expect(describeDelegateTimeout("planReview", reader({}))).toEqual({
      value: "15m",
      source: "built-in (15m)",
    });
  });

  it("reports a configured value and its key", () => {
    expect(
      describeDelegateTimeout(
        "planReview",
        reader({ delegate: { timeouts: { planReview: "25m" } } }),
      ),
    ).toEqual({
      value: "25m",
      source: "config (delegate.timeouts.planReview)",
    });
  });

  it("reports a clamped value, where it came from and a warning", () => {
    const d = describeDelegateTimeout(
      "lensReroute",
      reader({ delegate: { timeouts: { lensReroute: "90m" } } }),
    );
    expect(d.value).toBe("60m");
    expect(d.source).toBe(
      "config (delegate.timeouts.lensReroute, clamped from 90m)",
    );
    expect(d.warning).toContain("90m");
  });

  it("falls back to the default with a warning on a non-duration", () => {
    const d = describeDelegateTimeout(
      "blindSurveySecond",
      reader({ delegate: { timeouts: { blindSurveySecond: "soon" } } }),
    );
    expect(d.value).toBe("6m");
    expect(d.source).toBe("built-in (6m)");
    expect(d.warning).toContain("'soon'");
  });

  it("never writes stderr", () => {
    describeDelegateTimeout(
      "reviewLens",
      reader({ delegate: { timeouts: { reviewLens: "soon" } } }),
    );
    describeDelegateTimeout(
      "reviewLens",
      reader({ delegate: { timeouts: { reviewLens: "90m" } } }),
    );
    expect(stderrSpy).not.toHaveBeenCalled();
  });
});

describe("collectDelegateTimeoutWarnings", () => {
  it("is empty for an absent or clean table", () => {
    expect(collectDelegateTimeoutWarnings(reader(undefined))).toEqual([]);
    expect(
      collectDelegateTimeoutWarnings(
        reader({ delegate: { timeouts: { planReview: "25m" } } }),
      ),
    ).toEqual([]);
  });

  it("names an unknown key and an invalid value, without printing", () => {
    const warnings = collectDelegateTimeoutWarnings(
      reader({
        delegate: { timeouts: { planReveiw: "25m", blindSurvey: "soon" } },
      }),
    );
    expect(warnings).toHaveLength(2);
    expect(warnings.join("\n")).toContain("delegate.timeouts.planReveiw");
    expect(warnings.join("\n")).toContain("delegate.timeouts.blindSurvey");
    expect(stderrSpy).not.toHaveBeenCalled();
  });
});
