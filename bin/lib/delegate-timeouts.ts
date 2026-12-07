/**
 * Tolerant per-surface resolver for `~/.flow/config.json`'s
 * `delegate.timeouts` table, mirroring `delegate-models.ts`'s shape.
 *
 * The delegate calls this module sizes run detached (`flow-review-bg start`
 * with a watchdog, `flow-spawn --detach` waiters, or the one 60-minute
 * background call of the delegated-lens wave), so no foreground Bash tool
 * call's 10-minute timeout bounds them. `DELEGATE_TIMEOUT_CEILING` ("60m")
 * is a typo guard for owner-set values, not a tool-call limit: it stops
 * "200m" from holding a pipeline for hours, and `DELEGATE_TIMEOUT_FLOOR`
 * ("1m") stops "30s" from killing every call. Values outside the bounds
 * warn and clamp, never warn-and-pass. The defaults are per step: a default
 * rises above today's value only where a recorded successful call would be
 * cut (docs/eval/carbon-4-smoke-2026-11.md, 2026-12-06 addendum).
 *
 * Reuses `models-config.ts`'s `ReadConfigFile` / `defaultReadConfigFile`
 * seam (tolerant boundary read, injectable for tests) — same precedent as
 * `delegate-models.ts`.
 *
 * `godurToSec` here is the SINGLE owner of Go-duration-string parsing:
 * `bin/flow-plan-review.ts` imports it rather than keeping its own
 * narrower (m/s-only) copy, per the plan's Task 2 correction — a
 * `bin/lib/*` module must never import back from a top-level `bin/*.ts`
 * helper, so the reverse direction was not an option.
 */

import { defaultReadConfigFile, type ReadConfigFile } from "./models-config";

export type DelegateTimeoutSurface =
  | "reviewLens"
  | "intentGuess"
  | "planReview"
  | "planReviewSecond"
  | "blindSurvey"
  | "blindSurveySecond"
  | "claudeLenses"
  | "lensReroute";

export const DELEGATE_TIMEOUT_DEFAULTS: Record<DelegateTimeoutSurface, string> =
  {
    reviewLens: "20m",
    intentGuess: "10m",
    planReview: "15m",
    planReviewSecond: "15m",
    blindSurvey: "10m",
    blindSurveySecond: "6m",
    claudeLenses: "8m",
    lensReroute: "20m",
  };

// The Gemini lens's diff-only retry has no read phase, so it gets a fixed 2 minutes.
export const GEMINI_LENS_RETRY_TIMEOUT = "2m";
export const DELEGATE_TIMEOUT_CEILING = "60m";
export const DELEGATE_TIMEOUT_FLOOR = "1m";

// Go-duration grammar: one or more `<number><unit>` pairs, unit one of
// ns/us/µs/ms/s/m/h (e.g. "3m", "90s", "2m30s", "1.5h"). No unit repeats
// validation beyond the regex itself — callers only ever feed short
// hand-authored strings, not machine-generated durations.
const GO_DURATION = /^(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$/;

export function isGoDuration(value: string): boolean {
  return GO_DURATION.test(value.trim());
}

const UNIT_SECONDS: Record<string, number> = {
  ns: 1e-9,
  us: 1e-6,
  µs: 1e-6,
  ms: 1e-3,
  s: 1,
  m: 60,
  h: 3600,
};

const GO_DURATION_TERM = /(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g;

// Throws on anything that fails `isGoDuration` — this module is the single
// owner of Go-duration parsing (see module docstring); every caller either
// pre-validates with `isGoDuration` or, like `flow-plan-review.ts`'s
// existing call sites, only ever feeds it its own hardcoded constants, so a
// throw here is a programmer error, not a runtime input-validation path.
export function godurToSec(value: string): number {
  const trimmed = value.trim();
  if (!isGoDuration(trimmed)) {
    throw new Error(`invalid duration: "${value}"`);
  }
  let total = 0;
  GO_DURATION_TERM.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = GO_DURATION_TERM.exec(trimmed))) {
    total += parseFloat(match[1]) * UNIT_SECONDS[match[2]]!;
  }
  return total;
}

// Fires at most once per surface per process, one set per warning kind —
// same "warn once, not once per call" discipline as delegate-models.ts's
// warnedOverrideSurfaces/warnedTypeSurfaces.
const warnedInvalidSurfaces = new Set<DelegateTimeoutSurface>();
const warnedOverrideSurfaces = new Set<DelegateTimeoutSurface>();
const warnedClampSurfaces = new Set<DelegateTimeoutSurface>();

function extractDelegateTimeoutsKey(raw: unknown, key: string): unknown {
  const timeouts = delegateTimeoutsTable(raw);
  return timeouts === undefined ? undefined : timeouts[key];
}

function delegateTimeoutsTable(
  raw: unknown,
): Record<string, unknown> | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const delegate = (raw as Record<string, unknown>).delegate;
  if (typeof delegate !== "object" || delegate === null) return undefined;
  const timeouts = (delegate as Record<string, unknown>).timeouts;
  if (typeof timeouts !== "object" || timeouts === null) return undefined;
  return timeouts as Record<string, unknown>;
}

export type Bounded = { value: string; clampedFrom?: string; note?: string };

/**
 * The one validate-and-clamp rule shared by the config path and the CLI-flag
 * path: a well-formed duration outside [FLOOR, CEILING] resolves to the
 * nearer bound and carries a note saying so. The caller owns the wording of
 * the warning and whether it is printed.
 */
export function applyBounds(trimmed: string): Bounded {
  const sec = godurToSec(trimmed);
  if (sec > godurToSec(DELEGATE_TIMEOUT_CEILING)) {
    return {
      value: DELEGATE_TIMEOUT_CEILING,
      clampedFrom: trimmed,
      note: `exceeds the ${DELEGATE_TIMEOUT_CEILING} sanity bound; clamping to ${DELEGATE_TIMEOUT_CEILING}.`,
    };
  }
  if (sec < godurToSec(DELEGATE_TIMEOUT_FLOOR)) {
    return {
      value: DELEGATE_TIMEOUT_FLOOR,
      clampedFrom: trimmed,
      note: `is under the ${DELEGATE_TIMEOUT_FLOOR} floor; clamping to ${DELEGATE_TIMEOUT_FLOOR}.`,
    };
  }
  return { value: trimmed };
}

function invalidMessage(
  surface: DelegateTimeoutSurface,
  shown: string,
): string {
  return `delegate.timeouts.${surface}: ${shown} is not a valid Go-duration string; ignoring and using the default.`;
}

/**
 * Resolves the `--print-timeout`-shaped godur string for a given delegate
 * surface: `delegate.timeouts.<surface>` from the given config reader
 * (default `~/.flow/config.json`) when present and a well-formed Go duration,
 * else the seeded default. A value outside `DELEGATE_TIMEOUT_FLOOR` ..
 * `DELEGATE_TIMEOUT_CEILING` is clamped to the nearer bound (warn-and-clamp,
 * never warn-and-pass); a value exactly at a bound is accepted as-is. Never
 * throws — a missing file, malformed JSON, absent key, or non-godur value
 * all collapse to the default (warning on stderr once per surface).
 */
export function resolveDelegateTimeout(
  surface: DelegateTimeoutSurface,
  readConfigFile: ReadConfigFile = defaultReadConfigFile,
): string {
  const defaultValue = DELEGATE_TIMEOUT_DEFAULTS[surface];
  const value = extractDelegateTimeoutsKey(readConfigFile(), surface);

  if (value === undefined) return defaultValue;

  if (typeof value !== "string" || !isGoDuration(value)) {
    if (!warnedInvalidSurfaces.has(surface)) {
      warnedInvalidSurfaces.add(surface);
      console.error(invalidMessage(surface, `'${String(value)}'`));
    }
    return defaultValue;
  }

  const trimmed = value.trim();
  const bounded = applyBounds(trimmed);
  if (bounded.note !== undefined) {
    if (!warnedClampSurfaces.has(surface)) {
      warnedClampSurfaces.add(surface);
      console.error(
        `delegate.timeouts.${surface}: '${trimmed}' ${bounded.note}`,
      );
    }
    return bounded.value;
  }

  if (trimmed !== defaultValue && !warnedOverrideSurfaces.has(surface)) {
    warnedOverrideSurfaces.add(surface);
    console.error(
      `delegate.timeouts.${surface}: config override active -> ${trimmed}`,
    );
  }

  return trimmed;
}

/**
 * Applies the same validation + `[FLOOR, CEILING]` clamp that
 * `resolveDelegateTimeout` applies to the config path, but to an explicit
 * `--timeout` CLI flag value. Without this, a hand-passed flag could
 * request an absurd duration (a typo like "200m") and hold the caller for
 * hours past the sanity bound, or a "30s" that kills every call.
 * A malformed value falls back to the surface's seeded default, same as
 * an invalid config value. Never throws.
 */
export function clampDelegateTimeout(
  value: string,
  surface: DelegateTimeoutSurface,
): string {
  if (!isGoDuration(value)) {
    if (!warnedInvalidSurfaces.has(surface)) {
      warnedInvalidSurfaces.add(surface);
      console.error(invalidMessage(surface, `'--timeout ${value}'`));
    }
    return DELEGATE_TIMEOUT_DEFAULTS[surface];
  }

  const trimmed = value.trim();
  const bounded = applyBounds(trimmed);
  if (bounded.note !== undefined && !warnedClampSurfaces.has(surface)) {
    warnedClampSurfaces.add(surface);
    console.error(
      `delegate.timeouts.${surface}: '--timeout ${trimmed}' ${bounded.note}`,
    );
  }
  return bounded.value;
}

/**
 * Read-only description of one surface's limit for `flow config models`:
 * the value the runtime would use, where it came from, and the warning the
 * runtime would print. Pure — never writes stderr and never touches the
 * warn-once sets, so a view can call it freely.
 */
export function describeDelegateTimeout(
  surface: DelegateTimeoutSurface,
  readConfigFile: ReadConfigFile = defaultReadConfigFile,
): { value: string; source: string; warning?: string } {
  const defaultValue = DELEGATE_TIMEOUT_DEFAULTS[surface];
  const builtIn = { value: defaultValue, source: `built-in (${defaultValue})` };
  const value = extractDelegateTimeoutsKey(readConfigFile(), surface);

  if (value === undefined) return builtIn;

  if (typeof value !== "string" || !isGoDuration(value)) {
    return {
      ...builtIn,
      warning: invalidMessage(surface, `'${String(value)}'`),
    };
  }

  const trimmed = value.trim();
  const bounded = applyBounds(trimmed);
  const key = `delegate.timeouts.${surface}`;
  if (bounded.note !== undefined) {
    return {
      value: bounded.value,
      source: `config (${key}, clamped from ${trimmed})`,
      warning: `${key}: '${trimmed}' ${bounded.note}`,
    };
  }
  return { value: trimmed, source: `config (${key})` };
}

/**
 * Every warning the runtime would print for the `delegate.timeouts` table,
 * returned instead of printed: unknown keys, invalid values and clamped
 * values. The allowlist is the keys of `DELEGATE_TIMEOUT_DEFAULTS`.
 */
export function collectDelegateTimeoutWarnings(
  readConfigFile: ReadConfigFile = defaultReadConfigFile,
): string[] {
  const raw = readConfigFile();
  const table = delegateTimeoutsTable(raw);
  if (table === undefined) return [];
  const known = Object.keys(DELEGATE_TIMEOUT_DEFAULTS);
  const warnings: string[] = [];
  for (const key of Object.keys(table)) {
    if (!known.includes(key)) {
      warnings.push(
        `delegate.timeouts.${key}: unknown key; known keys are ${known.join(", ")}.`,
      );
    }
  }
  for (const surface of known as DelegateTimeoutSurface[]) {
    const { warning } = describeDelegateTimeout(surface, () => raw);
    if (warning !== undefined) warnings.push(warning);
  }
  return warnings;
}
