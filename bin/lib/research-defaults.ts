import {
  DELEGATE_MODEL_DEFAULTS,
  extractDelegateModelsKey,
  sameAgyModel,
} from "./delegate-models";
import { applyBounds, isGoDuration } from "./delegate-timeouts";

// The research limit: gather and fact-check share it (buildManifest applies one
// timeout to both). 20 minutes was the sizing rule's cap
// (docs/eval/argon-latency-probe/README.md), and stays the default (slowest
// recorded gather: 709 s); `research.timeout` is validated to 1m-60m like the
// delegate limits. Stage 0 measured the old High-tier
// gather median at 415 s (docs/eval/argon-latency-probe-2026-10.md), so 3x is
// 21 minutes, over the cap — a limit mismatch, shipped at the cap. A
// capped-search variant was 1.35x faster (median 308 s), below
// the 2x bar, so the gather prompt is unchanged. The 3-minute limit it replaces
// cut a gather that had spent 163 s searching with no answer. Callers no longer hold the
// run inside one 10-minute tool call — they launch it with `flow-spawn
// --detach` and wait on the status file (flow-plan-review-wait --pid) — so the
// limit is not bounded by a tool call.
export const DEFAULT_TIMEOUT = "20m";

// Seconds the supervisor waits past the research limit before giving up.
export const RESEARCH_GIVE_UP_SLACK_SEC = 300;
export const researchGiveUpSec = (limitSec: number): number =>
  limitSec + RESEARCH_GIVE_UP_SLACK_SEC;

// Model and limit resolution for research lives here, not in
// bin/flow-research-run.ts, so `flow config models` (a bin/lib view) shows the
// runtime's own answer instead of a hand-mirrored copy.

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

// Tolerant read of `.research` from a parsed config; any non-object yields {}.
export function readResearchObject(config: unknown): Record<string, unknown> {
  if (typeof config !== "object" || config === null) return {};
  const research = (config as Record<string, unknown>).research;
  if (typeof research !== "object" || research === null) return {};
  return research as Record<string, unknown>;
}

/**
 * The validated `research.timeout`: a Go duration clamped to the same 1m-60m
 * bounds as `delegate.timeouts.*`. Anything absent is the default; a present
 * non-duration is the default plus a warning. Pure, never writes stderr.
 */
export function describeResearchTimeout(config: unknown): {
  value: string;
  source: string;
  warning?: string;
} {
  const builtIn = {
    value: DEFAULT_TIMEOUT,
    source: `built-in (${DEFAULT_TIMEOUT})`,
  };
  const v = readResearchObject(config).timeout;
  if (v === undefined) return builtIn;
  if (typeof v !== "string" || !isGoDuration(v)) {
    return {
      ...builtIn,
      warning: `research.timeout: '${String(v)}' is not a valid Go-duration string; ignoring and using the default.`,
    };
  }
  const trimmed = v.trim();
  const bounded = applyBounds(trimmed);
  if (bounded.note !== undefined) {
    return {
      value: bounded.value,
      source: `config (research.timeout, clamped from ${trimmed})`,
      warning: `research.timeout: '${trimmed}' ${bounded.note}`,
    };
  }
  return { value: trimmed, source: "config (research.timeout)" };
}

export function resolveTimeout(
  config: unknown,
  warn: (line: string) => void = console.error,
): string {
  const { value, warning } = describeResearchTimeout(config);
  if (warning !== undefined) warn(`flow-research-run: ${warning}`);
  return value;
}

export type ResearchModelRow = { model: string; source: string };

// Resolve the gather/refute/refute-fallback models (and where each came from)
// from ONE injected config. Precedence per model: legacy `research.model` /
// `research.refuteModel`, then `delegate.models.<surface>`, then the
// DELEGATE_MODEL_DEFAULTS table. Reads the config through
// extractDelegateModelsKey, never resolveDelegateModel, whose override notice
// would pollute stderr and which reads the global file instead of the
// injected config.
//
// Diversity guard: a refute equal to gather takes the fallback; when the
// fallback also equals gather, the refute default is used, so the refute
// pass never runs on the same model as gather.
export function describeResearchModels(
  config: unknown,
  warn: (line: string) => void = () => {},
): {
  gather: ResearchModelRow;
  refute: ResearchModelRow;
  refuteFallback: ResearchModelRow;
} {
  const research = readResearchObject(config);
  const pick = (
    legacyKey: "model" | "refuteModel" | null,
    surface: "researchGather" | "researchRefute" | "researchRefuteFallback",
  ): ResearchModelRow => {
    const legacy = legacyKey === null ? undefined : research[legacyKey];
    const twin = extractDelegateModelsKey(config, surface);
    const present = (v: unknown) => v !== undefined && v !== null;
    if (legacyKey !== null && present(legacy) && !nonEmpty(legacy)) {
      warn(
        `flow-research-run: research.${legacyKey} is present but not a string; ignoring it`,
      );
    }
    if (present(twin) && !nonEmpty(twin)) {
      warn(
        `flow-research-run: delegate.models.${surface} is present but not a string; ignoring it`,
      );
    }
    if (nonEmpty(legacy)) {
      if (nonEmpty(twin)) {
        warn(
          `flow-research-run: research.${legacyKey} and delegate.models.${surface} are both set; research.${legacyKey} wins.`,
        );
      }
      return { model: legacy, source: `config (research.${legacyKey})` };
    }
    if (nonEmpty(twin)) {
      return { model: twin, source: `config (delegate.models.${surface})` };
    }
    const builtIn = DELEGATE_MODEL_DEFAULTS[surface] as string;
    return { model: builtIn, source: `built-in (${builtIn})` };
  };
  const gather = pick("model", "researchGather");
  let refute = pick("refuteModel", "researchRefute");
  const refuteFallback = pick(null, "researchRefuteFallback");
  if (sameAgyModel(refute.model, gather.model)) {
    const swapped = !sameAgyModel(refuteFallback.model, gather.model)
      ? refuteFallback
      : (() => {
          const d = DELEGATE_MODEL_DEFAULTS.researchRefute as string;
          return { model: d, source: `built-in (${d})` };
        })();
    refute = {
      model: swapped.model,
      source: `${swapped.source}; diversity guard, the refute model matched gather`,
    };
    warn(
      `flow-research-run: the refute model matched the gather model; using ${refute.model} for the refute pass.`,
    );
  }
  return { gather, refute, refuteFallback };
}

export function resolveModels(
  config: unknown,
  warn: (line: string) => void = console.error,
): {
  gatherModel: string;
  refuteModel: string;
  refuteFallbackModel: string;
} {
  const r = describeResearchModels(config, warn);
  return {
    gatherModel: r.gather.model,
    refuteModel: r.refute.model,
    refuteFallbackModel: r.refuteFallback.model,
  };
}
