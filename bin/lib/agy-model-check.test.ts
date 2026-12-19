import { describe, expect, it } from "vitest";
import { DELEGATE_MODEL_DEFAULTS } from "./delegate-models";
import {
  configuredAgyModels,
  missingAgyModels,
  parseAgyModelNames,
  surfaceLabel,
} from "./agy-model-check";

const LIVE =
  "Fetching available models...\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\ngemini-4-argon-high\tGemini 4 Argon (High)\n";

describe("configuredAgyModels", () => {
  it("lists every non-null default surface when config is empty", () => {
    const got = configuredAgyModels({});
    const expected = Object.entries(DELEGATE_MODEL_DEFAULTS).filter(
      ([, v]) => v !== null,
    );
    expect(got).toHaveLength(expected.length);
    for (const [surface, model] of expected) {
      expect(got).toContainEqual({ surface, model });
    }
    // scout's and claudeLenses' defaults are null, so they only appear once
    // a config override names a variant.
    expect(got.map((c) => c.surface)).not.toContain("scout");
  });

  it("replaces a default with the config override", () => {
    const got = configuredAgyModels({
      delegate: { models: { researchRefute: "Some Model (High)" } },
    });
    expect(got).toContainEqual({
      surface: "researchRefute",
      model: "Some Model (High)",
    });
    expect(got).not.toContainEqual({
      surface: "researchRefute",
      model: DELEGATE_MODEL_DEFAULTS.researchRefute,
    });
  });

  it("checks a claudeLenses override with a plain-language label", () => {
    const got = configuredAgyModels({
      delegate: { models: { claudeLenses: "Claude Opus 5.5 (High)" } },
    });
    expect(got).toContainEqual({
      surface: "claudeLenses",
      model: "Claude Opus 5.5 (High)",
    });
    expect(surfaceLabel("claudeLenses")).toBe(
      "the delegated Claude review lenses",
    );
  });

  it("checks the default, not a Claude lensReroute override the runtime ignores", () => {
    const got = configuredAgyModels({
      delegate: { models: { lensReroute: "Claude Opus 5.5 (High)" } },
    });
    expect(got).toContainEqual({
      surface: "lensReroute",
      model: DELEGATE_MODEL_DEFAULTS.lensReroute,
    });
    expect(
      got.filter((c) => c.surface === "lensReroute").map((c) => c.model),
    ).toEqual([DELEGATE_MODEL_DEFAULTS.lensReroute]);
    expect(surfaceLabel("lensReroute")).toBe(
      "the Gemini re-run of a refused review",
    );
    expect(surfaceLabel("researchRefuteFallback")).toBe(
      "the research fact-check fallback",
    );
  });

  it("checks a scout override (flow-agy-scout now consumes the slot)", () => {
    const got = configuredAgyModels({
      delegate: { models: { scout: "Scout M" } },
    });
    expect(got).toContainEqual({ surface: "scout", model: "Scout M" });
    expect(surfaceLabel("scout")).toBe("the delegated implementation scout");
  });

  it("falls back to defaults for malformed or non-object config", () => {
    const base = configuredAgyModels({});
    expect(configuredAgyModels(undefined)).toEqual(base);
    expect(configuredAgyModels("junk")).toEqual(base);
    expect(configuredAgyModels({ delegate: { models: 7 } })).toEqual(base);
    expect(
      configuredAgyModels({ delegate: { models: { reviewLens: "  " } } }),
    ).toEqual(base);
  });

  it("reports research.model / research.refuteModel INSTEAD of the defaults they shadow", () => {
    const got = configuredAgyModels({
      research: { model: "G Model", refuteModel: "R Model", maxCalls: 3 },
      delegate: { models: { researchGather: "Shadowed G", scout: "Scout M" } },
    });
    expect(got).toContainEqual({ surface: "research.model", model: "G Model" });
    expect(got).toContainEqual({
      surface: "research.refuteModel",
      model: "R Model",
    });
    const surfaces = got.map((c) => c.surface);
    expect(surfaces).not.toContain("researchGather");
    expect(surfaces).not.toContain("researchRefute");
    expect(surfaces).toContain("scout");
    expect(got.map((c) => c.model)).not.toContain("Shadowed G");
  });

  it("shadows only the surface whose research override is set", () => {
    const got = configuredAgyModels({ research: { refuteModel: "R Model" } });
    const surfaces = got.map((c) => c.surface);
    expect(surfaces).toContain("researchGather");
    expect(surfaces).not.toContain("researchRefute");
  });
});

describe("parseAgyModelNames", () => {
  it("parses both the id and the display name from the live tab-separated format", () => {
    expect(parseAgyModelNames(LIVE)).toEqual(
      new Set([
        "claude-opus-5-5-high",
        "Claude Opus 5.5 (High)",
        "gemini-4-argon-high",
        "Gemini 4 Argon (High)",
      ]),
    );
  });

  it("ignores the progress header and non-row lines", () => {
    expect(parseAgyModelNames("Fetching available models...\n").size).toBe(0);
  });
});

describe("missingAgyModels", () => {
  it("returns only the configured models agy does not list", () => {
    const configured = [
      { surface: "a", model: "Claude Opus 5.5 (High)" },
      { surface: "b", model: "Claude Opus 4.6 (Thinking)" },
    ];
    expect(missingAgyModels(configured, parseAgyModelNames(LIVE))).toEqual([
      { surface: "b", model: "Claude Opus 4.6 (Thinking)" },
    ]);
  });
});

describe("the vendor's 2026-12-18 display-name rename", () => {
  const tiers = ["low", "medium", "high"] as const;
  const cap = (t: string) => t[0]!.toUpperCase() + t.slice(1);
  const listing = (name: (family: string, tier: string) => string) =>
    "Fetching available models...\n" +
    [
      ...tiers.map((t) => `gemini-4-carbon-${t}\t${name("Gemini Carbon", t)}`),
      ...tiers.map((t) => `gemini-4-neon-${t}\t${name("Gemini Neon", t)}`),
      ...tiers.map(
        (t) => `claude-opus-5-5-${t}\t${name("Claude Opus 5.5", t)}`,
      ),
      ...tiers.map(
        (t) => `claude-sonnet-5-5-${t}\t${name("Claude Sonnet 5.5", t)}`,
      ),
    ].join("\n") +
    "\n";
  const today = listing((family, t) => `${family} (${cap(t)})`);

  it("finds every built-in default in today's listing", () => {
    expect(
      missingAgyModels(configuredAgyModels({}), parseAgyModelNames(today)),
    ).toEqual([]);
  });

  it("still finds every default when the display names change but the ids stay", () => {
    const renamed = listing((family, t) => `Renamed ${family} ${t}`);
    expect(
      missingAgyModels(configuredAgyModels({}), parseAgyModelNames(renamed)),
    ).toEqual([]);
  });

  it("reports an override written as the old display name", () => {
    const missing = missingAgyModels(
      configuredAgyModels({
        delegate: { models: { reviewLens: "Gemini 4 Carbon (High)" } },
      }),
      parseAgyModelNames(today),
    );
    expect(missing).toEqual([
      { surface: "reviewLens", model: "Gemini 4 Carbon (High)" },
    ]);
  });
});

describe("surfaceLabel", () => {
  it("names every configured surface in plain words", () => {
    for (const { surface } of configuredAgyModels({
      research: { model: "G", refuteModel: "R" },
    })) {
      expect(surfaceLabel(surface), surface).not.toBe(surface);
    }
  });
});
