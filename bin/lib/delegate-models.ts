/**
 * Tolerant per-surface resolver for `~/.flow/config.json`'s `delegate.models`
 * table.
 *
 * NAMESPACE NOTE: `config.models.scout` (see `models-config.ts`) ALREADY
 * EXISTS meaning "the Claude Code model alias for the Step-1b Task
 * subagent" (a `MODEL_ALIASES` value, e.g. "sonnet"). `config.delegate
 * .models.scout` means something else entirely: "delegate scouting to this
 * agy variant instead of spawning the Claude Task subagent" (an agy model
 * id, e.g. "gemini-4-carbon-high"). Same key suffix,
 * opposite meanings, disjoint value grammars — see docs/configuration.md
 * for both rows side by side.
 *
 * Reuses `models-config.ts`'s `ReadConfigFile` / `defaultReadConfigFile`
 * seam (tolerant boundary read, injectable for tests) but deliberately does
 * NOT reuse `readPhaseModel` — that function validates against Claude's
 * `MODEL_ALIASES` enum and would silently drop a well-formed agy variant
 * string like "gemini-4-carbon-high".
 *
 * A value is the vendor id from the first column of `agy models`; a display
 * name also works but breaks on a rename (vendor rename of 2026-12-18).
 *
 * This table is the single source of every agy model default; skills and
 * docs name the step and its config key, never a model
 * (`model-name-literal-lint.test.ts` enforces it). Flip a default here once
 * a recorded run clears a (surface, candidate) pair.
 */

import {
  defaultReadConfigFile,
  REVIEW_LENS_NAMES,
  type ReadConfigFile,
  type ReviewLensName,
} from "./models-config";

export type DelegateSurface =
  | "intentGuess"
  | "reviewLens"
  | "researchGather"
  | "researchRefute"
  | "planReview"
  | "planReviewSecond"
  | "blindSurvey"
  | "blindSurveySecond"
  | "scout"
  | "claudeLenses"
  | "lensReroute"
  | "researchRefuteFallback";

// planReviewSecond corrects the plan's false claim that flow-plan-review.ts
// carries no model constant: it carries two (MODEL + SECOND_MODEL), and the
// second (deep-tier) reviewer needs its own config slot.
export const DELEGATE_MODEL_DEFAULTS: Record<DelegateSurface, string | null> = {
  // Evidence: docs/eval/carbon-4-smoke-2026-11.md (a smoke of time and
  // non-emptiness, n=1 per step) decides Carbon vs Argon per step; prior
  // quality evidence is docs/eval/argon-4-routing-2026-10.md. Carbon Medium
  // where the smoke gate passed. The two steps that failed it kept Argon until
  // `agy models` stopped offering Argon (2026-12-06), so they moved to Carbon
  // on the vendor's withdrawal and the owner's request, not a new measurement
  // (see the 2026-12-06 addendum in the smoke record).
  intentGuess: "gemini-4-carbon-medium",
  researchGather: "gemini-4-carbon-medium",
  blindSurvey: "gemini-4-carbon-medium",
  planReview: "gemini-4-carbon-medium",
  reviewLens: "gemini-4-carbon-high",
  // The Gemini re-run of a Claude review lens the content filter refused.
  lensReroute: "gemini-4-carbon-medium",
  // Structural holds: the adversarial / second voter must be a different
  // vendor from its Gemini counterpart, whatever any bench says.
  researchRefute: "claude-opus-5-5-medium",
  planReviewSecond: "claude-opus-5-5-high",
  blindSurveySecond: "claude-opus-5-5-high",
  // Second refute voter, and the stand-in refuter when researchRefute
  // collides with researchGather; a different vendor from the Gemini gather.
  researchRefuteFallback: "claude-sonnet-5-5-medium",
  // null means "use the Claude Task subagent" rather than delegating
  // scouting to an agy variant; setting it runs flow-agy-scout first.
  scout: null,
  // null means "delegation off": every Claude review lens runs as a Task
  // agent. The opt-in is `delegate.lenses`.
  claudeLenses: null,
};

// The seven real review lenses; intent-guess is a second artifact shape with
// its own consumer and is deliberately not delegatable.
export type DelegatableLens = Exclude<ReviewLensName, "intent-guess">;

export const DELEGATABLE_LENSES: readonly DelegatableLens[] =
  REVIEW_LENS_NAMES.filter((l): l is DelegatableLens => l !== "intent-guess");

// The lenses whose recorded recall check cleared — none as of 2026-10-06
// (docs/eval/agy-delegation-recall-2026-10.json; delegate-models.test.ts
// pins this list to the record). A user opts lenses in through
// `delegate.lenses`.
export const DEFAULT_DELEGATED_LENSES: readonly DelegatableLens[] = [];

// Models `agy models` stopped offering (checked 2026-12-06). No default above
// may name one; delegate-models.test.ts asserts it. The GPT-OSS entry is still
// a display name: its vendor id was never recorded here and agy no longer
// lists it, so none is guessed.
export const WITHDRAWN_MODELS: readonly string[] = [
  "gemini-4-argon-high",
  "gemini-4-argon-medium",
  "GPT-OSS 120B (Medium)",
];

// The delegated scout's agy budget stays fixed, not configurable: the scout
// runs inside one foreground 10-minute Bash tool call, so a limit above about
// 9m would be killed by the tool, not by agy. The configurable limits (the
// delegated lenses included) are in delegate-timeouts.ts.
export const DELEGATED_SCOUT_TIMEOUT = "8m";

// Fires at most once per surface per process. Without this, a maintainer
// who pinned a surface months ago via config would keep silently overriding
// a later PR's code-default flip with no visible signal in the logs.
const warnedOverrideSurfaces = new Set<DelegateSurface>();
const warnedTypeSurfaces = new Set<DelegateSurface>();
const warnedClaudeReroute = new Set<DelegateSurface>();

export function extractDelegateModelsKey(raw: unknown, key: string): unknown {
  if (typeof raw !== "object" || raw === null) return undefined;
  const delegate = (raw as Record<string, unknown>).delegate;
  if (typeof delegate !== "object" || delegate === null) return undefined;
  const models = (delegate as Record<string, unknown>).models;
  if (typeof models !== "object" || models === null) return undefined;
  return (models as Record<string, unknown>)[key];
}

/**
 * Resolves the agy variant string (or `null` for the scout / claudeLenses
 * surfaces, meaning "use the Claude Task agent") for a given delegate
 * surface: `delegate.models.<surface>` from the given config reader
 * (default `~/.flow/config.json`) when present and well-typed, else the seeded default. Never throws — a missing
 * file, malformed JSON, absent key, or wrong-typed value all collapse to the
 * default (the last case also warns on stderr once).
 */
export function resolveDelegateModel(
  surface: DelegateSurface,
  readConfigFile: ReadConfigFile = defaultReadConfigFile,
): string | null {
  const defaultValue = DELEGATE_MODEL_DEFAULTS[surface];
  const raw = readConfigFile();
  const value = extractDelegateModelsKey(raw, surface);

  if (value === undefined) return defaultValue;

  if (typeof value !== "string" || value.trim() === "") {
    if (!warnedTypeSurfaces.has(surface)) {
      warnedTypeSurfaces.add(surface);
      console.error(
        `delegate.models.${surface}: '${String(value)}' is not a valid ` +
          `model string; ignoring and using the default.`,
      );
    }
    return defaultValue;
  }

  if (isIgnoredOverride(surface, value)) {
    if (!warnedClaudeReroute.has(surface)) {
      warnedClaudeReroute.add(surface);
      console.error(
        `delegate.models.lensReroute: '${value}' is a Claude model, but the ` +
          `re-run exists because Claude refused the lens; ignoring and ` +
          `using the default.`,
      );
    }
    return defaultValue;
  }

  if (value !== defaultValue && !warnedOverrideSurfaces.has(surface)) {
    warnedOverrideSurfaces.add(surface);
    console.error(
      `delegate.models.${surface}: config override active -> ${value}`,
    );
  }

  return value;
}

/**
 * Read-only description of one surface's model for `flow config models`: the
 * value the runtime would use (`null` = delegation off) and where it came
 * from. Mirrors `resolveDelegateModel`'s precedence without its stderr notices
 * or its process-global warn-once sets, so a view can call it freely.
 */
export function describeDelegateModel(
  surface: DelegateSurface,
  readConfigFile: ReadConfigFile = defaultReadConfigFile,
): { value: string | null; source: string } {
  const builtIn = DELEGATE_MODEL_DEFAULTS[surface];
  const value = extractDelegateModelsKey(readConfigFile(), surface);
  if (
    typeof value === "string" &&
    value.trim() !== "" &&
    !isIgnoredOverride(surface, value)
  ) {
    return { value, source: `config (delegate.models.${surface})` };
  }
  return { value: builtIn, source: `built-in (${builtIn ?? "off"})` };
}

/**
 * Every warning the runtime would print for the `delegate.models` table,
 * returned instead of printed: an unknown key (a typo that would otherwise be
 * silently ignored) or a value that is not a model string. The allowlist is
 * the keys of `DELEGATE_MODEL_DEFAULTS`.
 */
export function collectDelegateModelWarnings(
  readConfigFile: ReadConfigFile = defaultReadConfigFile,
): string[] {
  const raw = readConfigFile();
  const delegate =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>).delegate
      : undefined;
  const models =
    typeof delegate === "object" && delegate !== null
      ? (delegate as Record<string, unknown>).models
      : undefined;
  if (typeof models !== "object" || models === null) return [];
  const known = Object.keys(DELEGATE_MODEL_DEFAULTS);
  const warnings: string[] = [];
  for (const [key, value] of Object.entries(models)) {
    if (!known.includes(key)) {
      warnings.push(
        `delegate.models.${key}: unknown key; known keys are ${known.join(", ")}.`,
      );
    } else if (typeof value !== "string" || value.trim() === "") {
      warnings.push(
        `delegate.models.${key}: '${String(value)}' is not a valid model string; ignoring and using the default.`,
      );
    } else if (isIgnoredOverride(key as DelegateSurface, value)) {
      warnings.push(
        `delegate.models.${key}: '${value}' is a Claude model, but the re-run exists because Claude refused the lens; ignoring and using the default.`,
      );
    }
  }
  return warnings;
}

let warnedLensesType = false;
const warnedLensNames = new Set<string>();

/**
 * Resolves the set of review lenses to delegate to agy: `delegate.lenses`
 * from `~/.flow/config.json` (an array of known lens names) else
 * DEFAULT_DELEGATED_LENSES. Unknown entries (including `intent-guess`) warn
 * once and drop; a wrong-typed value warns once and returns the default.
 * Never throws.
 */
export function resolveDelegatedLenses(
  readConfigFile: ReadConfigFile = defaultReadConfigFile,
): DelegatableLens[] {
  const raw = readConfigFile();
  const delegate =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>).delegate
      : undefined;
  const value =
    typeof delegate === "object" && delegate !== null
      ? (delegate as Record<string, unknown>).lenses
      : undefined;

  if (value === undefined) return [...DEFAULT_DELEGATED_LENSES];

  if (!Array.isArray(value)) {
    if (!warnedLensesType) {
      warnedLensesType = true;
      console.error(
        `delegate.lenses: '${String(value)}' is not an array of lens names; ` +
          `ignoring and using the default.`,
      );
    }
    return [...DEFAULT_DELEGATED_LENSES];
  }

  const out: DelegatableLens[] = [];
  for (const entry of value) {
    const known = DELEGATABLE_LENSES.find((l) => l === entry);
    if (known === undefined) {
      const key = String(entry);
      if (!warnedLensNames.has(key)) {
        warnedLensNames.add(key);
        console.error(
          `delegate.lenses: '${key}' is not a delegatable review lens ` +
            `(${DELEGATABLE_LENSES.join(", ")}); ignoring it.`,
        );
      }
      continue;
    }
    if (!out.includes(known)) out.push(known);
  }
  return out;
}

// Every version number is ignored, not just the "4" the vendor dropped from
// display names but kept in ids: `claude-opus-5-5-high` equals
// `claude-opus-4-7-high`, and `gemini-4-carbon-medium` equals a future
// `gemini-5-carbon-medium`. That is fine for the two swap-in guards (a false
// match only swaps in a pinned stand-in) and wrong for anything that must
// tell versions apart; compare those ids exactly.
export function sameAgyModel(a: string, b: string): boolean {
  const norm = (v: string): string =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .split("-")
      .filter((seg) => !/^\d+$/.test(seg))
      .join("-");
  return norm(a) === norm(b);
}

/** True for a Claude-family agy variant; the one rule both the lens schema and the refusal re-run key off. */
export function isClaudeModel(model: string): boolean {
  return /claude/i.test(model);
}

/** A configured override the runtime drops: a Claude re-run model would just be refused again. */
export function isIgnoredOverride(
  surface: DelegateSurface,
  value: string,
): boolean {
  return surface === "lensReroute" && isClaudeModel(value);
}
