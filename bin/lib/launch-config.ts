/**
 * Tolerant boundary reader for `~/.flow/config.json`'s `launch` table.
 *
 * Structural clone of `models-config.ts`: reads the same
 * `~/.flow/config.json` off `flowConfigPath()` through an injectable
 * `ReadConfigFile` seam (so tests never touch the real file), and collapses
 * anything unreadable / malformed / wrong-typed / out-of-enum to `undefined`.
 * Never throws.
 *
 * The precedence chain is owned by the caller: explicit CLI flag `//`
 * `launch.<key>` config `//` built-in default — resolved once at launch
 * (`feature.ts` / `epic.ts`) onto `PipelineState`, never re-read at
 * point-of-use, so a mid-run config edit cannot change a running pipeline.
 */

import { EFFORT_LEVELS, type EffortLevel, type PipelineState } from "./state";
import { defaultReadConfigFile, type ReadConfigFile } from "./models-config";
import {
  AUTO_COMPACT_EXPECTED,
  parseAutoCompactWindow,
} from "./autocompact-window";
import { LEAN_FEATURES, type LeanFeature } from "./lean-session-settings";

export type { ReadConfigFile } from "./models-config";

export type LaunchDefaults = {
  effort?: EffortLevel;
  autoMerge?: boolean;
  waitForCopilot?: boolean;
  forceResearch?: boolean;
  interviewMode?: "force" | "skip";
  disabledFeatures?: LeanFeature[];
  autoCompactWindow?: string;
};

type LaunchConfigKey = {
  key: keyof LaunchDefaults;
  stateField: keyof PipelineState & string;
  kind: "enum" | "boolean" | "list" | "size";
  values?: readonly string[];
};

export const LAUNCH_CONFIG_KEYS = [
  { key: "effort", stateField: "effort", kind: "enum", values: EFFORT_LEVELS },
  { key: "autoMerge", stateField: "autoMerge", kind: "boolean" },
  { key: "waitForCopilot", stateField: "waitForCopilot", kind: "boolean" },
  { key: "forceResearch", stateField: "forceResearch", kind: "boolean" },
  {
    key: "interviewMode",
    stateField: "interviewMode",
    kind: "enum",
    values: ["force", "skip"],
  },
  {
    key: "disabledFeatures",
    stateField: "disabledFeatures",
    kind: "list",
    values: LEAN_FEATURES,
  },
  { key: "autoCompactWindow", stateField: "autoCompactWindow", kind: "size" },
] as const satisfies readonly LaunchConfigKey[];

type LaunchTableResult =
  | { present: false }
  | { present: true; valid: false }
  | { present: true; valid: true; table: Record<string, unknown> };

/**
 * Distinguishes an absent `launch` key (no warning — mirrors `models-config`
 * treating an absent `models` key as normal) from a present-but-wrong-typed
 * one (null / array / non-object — warns once).
 */
function readLaunchTable(raw: unknown): LaunchTableResult {
  if (typeof raw !== "object" || raw === null) return { present: false };
  const launch = (raw as Record<string, unknown>).launch;
  if (launch === undefined) return { present: false };
  if (typeof launch !== "object" || launch === null || Array.isArray(launch))
    return { present: true, valid: false };
  return {
    present: true,
    valid: true,
    table: launch as Record<string, unknown>,
  };
}

function extractLaunchTable(raw: unknown): Record<string, unknown> | undefined {
  const result = readLaunchTable(raw);
  return result.present && result.valid ? result.table : undefined;
}

function readValue(
  launch: Record<string, unknown>,
  entry: (typeof LAUNCH_CONFIG_KEYS)[number],
): unknown {
  const v = launch[entry.key];
  const values = (entry as LaunchConfigKey).values ?? [];
  switch (entry.kind) {
    case "boolean":
      return typeof v === "boolean" ? v : undefined;
    case "enum":
      return typeof v === "string" && values.includes(v) ? v : undefined;
    case "list":
      return Array.isArray(v)
        ? [
            ...new Set(
              v.filter((x) => typeof x === "string" && values.includes(x)),
            ),
          ]
        : undefined;
    case "size":
      return parseAutoCompactWindow(v);
  }
}

function expectedText(entry: (typeof LAUNCH_CONFIG_KEYS)[number]): string {
  const values = ((entry as LaunchConfigKey).values ?? []).join(", ");
  switch (entry.kind) {
    case "boolean":
      return "a boolean";
    case "enum":
      return `one of: ${values}`;
    case "list":
      return `a list drawn from: ${values}`;
    case "size":
      return AUTO_COMPACT_EXPECTED;
  }
}

/**
 * Resolved `launch.<key>` defaults, one per `LAUNCH_CONFIG_KEYS` row. Calls
 * `read()` exactly once and walks the key list in memory — never re-reads
 * the config file per key (the ~10x-reread foot-gun `config-models.ts`
 * already learned from).
 */
export function readLaunchDefaults(
  read: ReadConfigFile = defaultReadConfigFile,
): LaunchDefaults {
  let raw: unknown;
  try {
    raw = read();
  } catch {
    return {};
  }
  const launch = extractLaunchTable(raw);
  if (launch === undefined) return {};
  const result: LaunchDefaults = {};
  for (const entry of LAUNCH_CONFIG_KEYS) {
    const value = readValue(launch, entry);
    if (value !== undefined) {
      (result as Record<string, unknown>)[entry.key] = value;
    }
  }
  return result;
}

/**
 * Best-effort, non-fatal warnings for any `launch.<key>` that is present but
 * not validly typed/enum-membered, plus the legacy `interview.enabled`
 * migration warning. Never throws; an unreadable or malformed config yields
 * an empty list.
 */
export function collectLaunchConfigWarnings(
  read: ReadConfigFile = defaultReadConfigFile,
): string[] {
  let raw: unknown;
  try {
    raw = read();
  } catch {
    return [];
  }
  const warnings: string[] = [];
  if (
    typeof raw === "object" &&
    raw !== null &&
    typeof (raw as Record<string, unknown>).interview === "object" &&
    (raw as Record<string, unknown>).interview !== null &&
    "enabled" in
      ((raw as Record<string, unknown>).interview as Record<string, unknown>)
  ) {
    const oldValue = (
      (raw as Record<string, unknown>).interview as Record<string, unknown>
    ).enabled;
    // Value-aware: the fixed-string version of this warning told every
    // carrier of the old key to write "skip", which inverts the setting for
    // anyone who had `interview.enabled: true`.
    warnings.push(
      oldValue === false
        ? 'interview.enabled is no longer read — this launch ignored it. Replace it in ~/.flow/config.json with "launch": { "interviewMode": "skip" }.'
        : 'interview.enabled is no longer read — this launch ignored it. Delete it from ~/.flow/config.json, or set "launch": { "interviewMode": "force" } to always run the intent interview.',
    );
  }
  const launchResult = readLaunchTable(raw);
  if (!launchResult.present) return warnings;
  if (!launchResult.valid) {
    warnings.push(
      "launch: expected an object mapping setting name to value; ignoring.",
    );
    return warnings;
  }
  const launch = launchResult.table;
  const known = new Set<string>(LAUNCH_CONFIG_KEYS.map((e) => e.key));
  for (const entry of LAUNCH_CONFIG_KEYS) {
    const rawValue = launch[entry.key];
    if (rawValue === undefined) continue;
    if (readValue(launch, entry) === undefined) {
      warnings.push(
        `launch.${entry.key}: '${String(rawValue)}' is not valid (expected ${expectedText(entry)}); ignoring.`,
      );
    } else if (entry.kind === "list" && Array.isArray(rawValue)) {
      const accepted = (entry as LaunchConfigKey).values ?? [];
      for (const item of rawValue) {
        if (typeof item === "string" && accepted.includes(item)) continue;
        warnings.push(
          `launch.${entry.key}: '${String(item)}' is not valid (expected ${expectedText(entry)}); dropping it and keeping the rest.`,
        );
      }
    }
  }
  // A typo'd key (`launch.autoMerg`) is otherwise silently ignored — no
  // warning, no effect — unlike `models.<key>`, which warns by name on any
  // unrecognised key.
  for (const key of Object.keys(launch)) {
    if (!known.has(key)) {
      warnings.push(
        `launch.${key}: unknown launch setting (expected one of: ${[...known].join(", ")}); ignoring.`,
      );
    }
  }
  return warnings;
}
