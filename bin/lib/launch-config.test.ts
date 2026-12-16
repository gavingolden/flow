import { describe, expect, it } from "vitest";
import { AUTO_COMPACT_EXPECTED } from "./autocompact-window";
import {
  collectLaunchConfigWarnings,
  LAUNCH_CONFIG_KEYS,
  readLaunchDefaults,
  type ReadConfigFile,
} from "./launch-config";

// Inject the config-read seam so the real ~/.flow/config.json is never touched.
// Mirrors models-config.test.ts's `reader` helper.
const reader =
  (raw: unknown): ReadConfigFile =>
  () =>
    raw;

describe("readLaunchDefaults", () => {
  it("reads back each of the seven valid launch keys", () => {
    const cfg = reader({
      launch: {
        effort: "high",
        autoMerge: true,
        waitForCopilot: false,
        forceResearch: true,
        interviewMode: "skip",
        disabledFeatures: ["artifact", "connectors"],
        autoCompactWindow: "600k",
      },
    });
    expect(readLaunchDefaults(cfg)).toEqual({
      effort: "high",
      autoMerge: true,
      waitForCopilot: false,
      forceResearch: true,
      interviewMode: "skip",
      disabledFeatures: ["artifact", "connectors"],
      autoCompactWindow: "600k",
    });
  });

  it("returns {} and no warning when the config file is absent", () => {
    expect(readLaunchDefaults(reader(undefined))).toEqual({});
    expect(collectLaunchConfigWarnings(reader(undefined))).toEqual([]);
  });

  it("returns {} and [] warnings for a malformed/non-object config", () => {
    expect(readLaunchDefaults(reader("nope"))).toEqual({});
    expect(collectLaunchConfigWarnings(reader("nope"))).toEqual([]);
    expect(readLaunchDefaults(reader(42))).toEqual({});
    expect(collectLaunchConfigWarnings(reader(42))).toEqual([]);
  });

  it("collapses a non-object or array `launch` value to {} plus exactly one warning", () => {
    expect(readLaunchDefaults(reader({ launch: "nope" }))).toEqual({});
    expect(
      collectLaunchConfigWarnings(reader({ launch: "nope" })),
    ).toHaveLength(1);

    expect(readLaunchDefaults(reader({ launch: [1, 2] }))).toEqual({});
    expect(
      collectLaunchConfigWarnings(reader({ launch: [1, 2] })),
    ).toHaveLength(1);

    expect(readLaunchDefaults(reader({ launch: null }))).toEqual({});
  });

  it.each(["false", "no", 0, [], null])(
    "rejects truthy-but-not-boolean autoMerge value %j (no truthiness coercion)",
    (value) => {
      const cfg = reader({ launch: { autoMerge: value } });
      expect(readLaunchDefaults(cfg).autoMerge).toBeUndefined();
      if (value !== null) {
        expect(
          collectLaunchConfigWarnings(cfg).some((w) =>
            w.includes("launch.autoMerge"),
          ),
        ).toBe(true);
      }
    },
  );

  it("rejects an out-of-enum effort and accepts a valid one", () => {
    expect(
      readLaunchDefaults(reader({ launch: { effort: "extreme" } })).effort,
    ).toBeUndefined();
    expect(
      collectLaunchConfigWarnings(
        reader({ launch: { effort: "extreme" } }),
      ).some((w) => w.includes("launch.effort")),
    ).toBe(true);
    expect(
      readLaunchDefaults(reader({ launch: { effort: "high" } })).effort,
    ).toBe("high");
  });

  it("rejects an invalid interviewMode and accepts force/skip", () => {
    expect(
      readLaunchDefaults(reader({ launch: { interviewMode: "maybe" } }))
        .interviewMode,
    ).toBeUndefined();
    expect(
      readLaunchDefaults(reader({ launch: { interviewMode: "force" } }))
        .interviewMode,
    ).toBe("force");
    expect(
      readLaunchDefaults(reader({ launch: { interviewMode: "skip" } }))
        .interviewMode,
    ).toBe("skip");
  });

  it("emits a value-aware legacy interview.enabled migration warning for the false case", () => {
    const warnings = collectLaunchConfigWarnings(
      reader({ interview: { enabled: false } }),
    );
    expect(
      warnings.some(
        (w) =>
          w.includes("interview.enabled") &&
          w.includes('"interviewMode": "skip"'),
      ),
    ).toBe(true);
  });

  it("emits a value-aware legacy interview.enabled migration warning for the true case (never tells the user to write 'skip')", () => {
    const warnings = collectLaunchConfigWarnings(
      reader({ interview: { enabled: true } }),
    );
    const w = warnings.find((w) => w.includes("interview.enabled"));
    expect(w).toBeDefined();
    expect(w).not.toContain('"interviewMode": "skip"');
    expect(w).toContain('"interviewMode": "force"');
  });

  it("warns on an unknown launch.<key>, unlike an absent one", () => {
    const warnings = collectLaunchConfigWarnings(
      reader({ launch: { autoMerg: false } }),
    );
    expect(warnings.some((w) => w.includes("launch.autoMerg"))).toBe(true);
  });

  it("calls the injected read exactly once even with all seven keys present", () => {
    let calls = 0;
    const read: ReadConfigFile = () => {
      calls += 1;
      return {
        launch: {
          effort: "high",
          autoMerge: true,
          waitForCopilot: true,
          forceResearch: true,
          interviewMode: "skip",
          disabledFeatures: ["artifact"],
          autoCompactWindow: "1M",
        },
      };
    };
    readLaunchDefaults(read);
    expect(calls).toBe(1);
  });

  it("returns {} rather than propagating when read() throws", () => {
    const read: ReadConfigFile = () => {
      throw new Error("boom");
    };
    expect(readLaunchDefaults(read)).toEqual({});
    expect(collectLaunchConfigWarnings(read)).toEqual([]);
  });

  it("LAUNCH_CONFIG_KEYS has one row per LaunchDefaults key", () => {
    expect(LAUNCH_CONFIG_KEYS.map((e) => e.key).sort()).toEqual(
      [
        "autoCompactWindow",
        "autoMerge",
        "disabledFeatures",
        "effort",
        "forceResearch",
        "interviewMode",
        "waitForCopilot",
      ].sort(),
    );
  });
  describe("disabledFeatures", () => {
    const df = (value: unknown) =>
      readLaunchDefaults(reader({ launch: { disabledFeatures: value } }))
        .disabledFeatures;

    it("leaves disabledFeatures undefined when the key is absent", () => {
      expect(readLaunchDefaults(reader({ launch: {} })).disabledFeatures).toBe(
        undefined,
      );
    });

    it("reads a one-name list and accepts an empty list", () => {
      expect(df(["workflows"])).toEqual(["workflows"]);
      expect(df([])).toEqual([]);
    });

    it("collapses duplicates", () => {
      expect(df(["artifact", "artifact", "connectors"])).toEqual([
        "artifact",
        "connectors",
      ]);
    });

    it("warns by name on a misspelt entry, drops it and keeps the rest", () => {
      const cfg = reader({
        launch: { disabledFeatures: ["artifact", "conectors"] },
      });
      expect(readLaunchDefaults(cfg).disabledFeatures).toEqual(["artifact"]);
      const warnings = collectLaunchConfigWarnings(cfg);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("launch.disabledFeatures");
      expect(warnings[0]).toContain("'conectors'");
    });

    it("refuses a non-list whole, with a warning naming the expected list", () => {
      expect(df("artifact")).toBeUndefined();
      const warnings = collectLaunchConfigWarnings(
        reader({ launch: { disabledFeatures: "artifact" } }),
      );
      expect(warnings.join("\n")).toContain(
        "a list drawn from: artifact, workflows, connectors, syncedSkills",
      );
    });
  });

  describe("autoCompactWindow", () => {
    it("resolves a valid size through the size check", () => {
      expect(
        readLaunchDefaults(reader({ launch: { autoCompactWindow: "600k" } }))
          .autoCompactWindow,
      ).toBe("600k");
      expect(
        readLaunchDefaults(reader({ launch: { autoCompactWindow: 600000 } }))
          .autoCompactWindow,
      ).toBe("600000");
    });

    it.each(["50k", "5000", "big"])(
      "warns with the expected sizes and resolves %s to undefined",
      (value) => {
        const cfg = reader({ launch: { autoCompactWindow: value } });
        expect(readLaunchDefaults(cfg).autoCompactWindow).toBeUndefined();
        const warnings = collectLaunchConfigWarnings(cfg);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain(AUTO_COMPACT_EXPECTED);
        expect(warnings[0]).toContain("ignoring");
      },
    );
  });
});
