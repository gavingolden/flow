import { describe, expect, it, vi } from "vitest";
import {
  buildFixedStepRows,
  buildGoogleStepRows,
  collectStepWarnings,
} from "./config-models-steps";
import {
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  DEFAULT_TIMEOUT_SEC,
} from "./deliberate-defaults";
import { DELEGATE_MODEL_DEFAULTS } from "./delegate-models";
import { resolveModels } from "../flow-research-run";

const google = (cfg: unknown) => buildGoogleStepRows(() => cfg, cfg);
const row = (cfg: unknown, phase: string) => {
  const r = google(cfg).find((x) => x.phase === phase);
  if (!r) throw new Error(`no row ${phase}`);
  return r;
};

describe("buildGoogleStepRows", () => {
  it("reads a set delegate.models.researchGather as the gather model's source", () => {
    expect(
      row(
        { delegate: { models: { researchGather: "Gemini X" } } },
        "research-gather",
      ),
    ).toMatchObject({
      model: "Gemini X",
      modelSource: "config (delegate.models.researchGather)",
    });
  });

  it("research.model wins over delegate.models.researchGather", () => {
    expect(
      row(
        {
          research: { model: "Direct Model" },
          delegate: { models: { researchGather: "Gemini X" } },
        },
        "research-gather",
      ),
    ).toMatchObject({
      model: "Direct Model",
      modelSource: "config (research.model)",
    });
  });

  it("a refute model equal to gather renders the diversity-guard substitution", () => {
    const r = row(
      { research: { model: "X", refuteModel: "X" } },
      "research-refute",
    );
    expect(r.model).toBe(DELEGATE_MODEL_DEFAULTS.researchRefuteFallback);
    expect(r.modelSource).toContain("diversity guard");
  });

  it("a configured fallback stand-in is attributed to its config key", () => {
    const r = row(
      {
        research: { model: "X", refuteModel: "X" },
        delegate: { models: { researchRefuteFallback: "Fallback Test (Low)" } },
      },
      "research-refute",
    );
    expect(r.model).toBe("Fallback Test (Low)");
    expect(r.modelSource).toContain(
      "config (delegate.models.researchRefuteFallback",
    );
  });

  it("the refute row matches flow-research-run's resolved refute model for every collision shape", () => {
    const d = DELEGATE_MODEL_DEFAULTS;
    const fb = "Fallback Test (Low)";
    const configs: unknown[] = [
      {},
      { research: { model: "X", refuteModel: "X" } },
      {
        research: { model: "X", refuteModel: "X" },
        delegate: { models: { researchRefuteFallback: fb } },
      },
      {
        research: {
          model: d.researchRefuteFallback,
          refuteModel: d.researchRefuteFallback,
        },
      },
      {
        research: { model: fb, refuteModel: fb },
        delegate: { models: { researchRefuteFallback: fb } },
      },
    ];
    for (const cfg of configs) {
      expect(row(cfg, "research-refute").model, JSON.stringify(cfg)).toBe(
        resolveModels(cfg, () => {}).refuteModel,
      );
    }
  });

  it("is silent on stderr and reports an inactive delegation as off", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const rows = google(undefined);
    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    expect(
      rows.find((r) => r.phase === "claude-lenses (delegated)"),
    ).toMatchObject({
      model: "off (Claude sub-agent)",
      limit: "8m",
    });
    expect(rows.find((r) => r.phase === "scout (delegated)")).toMatchObject({
      model: "off (Claude sub-agent)",
      limit: "8m",
    });
  });

  it("a Claude lensReroute override is dropped, as at runtime", () => {
    const r = row(
      { delegate: { models: { lensReroute: "Claude Opus 5.5 (High)" } } },
      "lens-reroute",
    );
    expect(r.model).toBe(DELEGATE_MODEL_DEFAULTS.lensReroute);
    expect(r.modelSource).toMatch(/^built-in/);
  });

  it("gives-up values follow the configured limits", () => {
    expect(row({}, "review-lens (Gemini)").giveUpSec).toBe(1200 + 120 + 300);
    expect(row({}, "intent-guess (Gemini)").giveUpSec).toBe(600 + 300);
    expect(row({}, "plan-review-1").giveUpSec).toBe(900 + 300);
    expect(row({}, "plan-review-2").giveUpSec).toBe(900 + 900 + 300);
    expect(row({}, "blind-survey-1").giveUpSec).toBe(600 + 360 + 300);
    expect(row({}, "lens-reroute").giveUpSec).toBe(480 + 1200 + 100);
    expect(row({}, "research-gather").giveUpSec).toBe(1200 + 300);
  });
});

describe("buildGoogleStepRows read-only and wave cap", () => {
  it("a configured plan-review or survey limit writes nothing to stderr", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    google({
      delegate: {
        timeouts: {
          planReview: "25m",
          planReviewSecond: "90m",
          blindSurvey: "soon",
          blindSurveySecond: "12m",
        },
      },
    });
    const wrote = errSpy.mock.calls.length;
    errSpy.mockRestore();
    expect(wrote).toBe(0);
  });

  it("a 60m delegated-lens limit is shown cut to the wave budget", () => {
    const r = row(
      { delegate: { timeouts: { claudeLenses: "60m" } } },
      "claude-lenses (delegated)",
    );
    expect(r.limit).toBe("3430s");
    expect(r.limitSource).toContain("cut to fit the 58-minute wave budget");
  });

  it("a 60m re-run limit is flagged as shrinking under the wave budget", () => {
    const r = row(
      { delegate: { timeouts: { lensReroute: "60m" } } },
      "lens-reroute",
    );
    expect(r.limit).toBe("60m");
    expect(r.limitSource).toContain("58-minute wave budget");
    expect(row({}, "lens-reroute").limitSource).not.toContain("wave budget");
  });

  it("every keyed row names its config key", () => {
    expect(row({}, "plan-review-1").limitKey).toBe(
      "delegate.timeouts.planReview",
    );
    expect(row({}, "research-gather").limitKey).toBe("research.timeout");
    expect(row({}, "scout (delegated)").limitKey).toBeNull();
  });
});

describe("buildFixedStepRows", () => {
  it("an invalid efforts.manager string is attributed to the built-in, not config", () => {
    const r = buildFixedStepRows(() => ({
      efforts: { manager: "bogus" },
    })).find((x) => x.phase === "epic-manager");
    expect(r?.effortSource).toMatch(/^built-in/);
  });

  it("reads the epic manager's model and effort from config", () => {
    const cfg = { models: { manager: "sonnet" }, efforts: { manager: "low" } };
    const r = buildFixedStepRows(() => cfg).find(
      (x) => x.phase === "epic-manager",
    );
    expect(r).toMatchObject({
      model: "sonnet",
      modelSource: "config (models.manager)",
      effort: "low",
      effortSource: "config (efforts.manager)",
    });
    expect(
      buildFixedStepRows(() => undefined).find(
        (x) => x.phase === "epic-manager",
      ),
    ).toMatchObject({ model: "opus", effort: "high", limit: "8m" });
  });

  it("the blind-judge row comes from the shared deliberate defaults", () => {
    expect(
      buildFixedStepRows(() => undefined).find(
        (x) => x.phase === "blind-judge",
      ),
    ).toMatchObject({
      model: DEFAULT_MODEL,
      effort: DEFAULT_EFFORT,
      limit: `${DEFAULT_TIMEOUT_SEC / 60}m`,
    });
  });

  it("every fixed row states why it is fixed", () => {
    for (const r of buildFixedStepRows(() => undefined)) {
      expect(r.reason.length, r.phase).toBeGreaterThan(0);
    }
  });
});

describe("collectStepWarnings", () => {
  it("collects model, timeout and research notices without writing stderr", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const cfg = {
      delegate: {
        timeouts: { reviewLens: "90m", bogus: "1m" },
        models: { nope: "x" },
      },
      research: { timeout: "soon" },
    };
    const w = collectStepWarnings(() => cfg, cfg).join("\n");
    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    expect(w).toContain("delegate.timeouts.reviewLens");
    expect(w).toContain("delegate.timeouts.bogus: unknown key");
    expect(w).toContain("delegate.models.nope: unknown key");
    expect(w).toContain("research.timeout");
  });
});
