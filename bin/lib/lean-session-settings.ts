// Import-free on purpose: bin/lib/paths.ts imports this module, and
// bin/module-load-lint.test.ts fails on a runtime import loop.

/** Each feature name a pipeline can switch off, mapped to the Claude Code
 * settings key that switches it off. */
export const LEAN_FEATURE_SETTINGS = {
  artifact: { enableArtifact: false },
  workflows: { enableWorkflows: false },
  connectors: { disableClaudeAiConnectors: true },
  syncedSkills: { syncClaudeAiSkills: false },
} as const;

export type LeanFeature = keyof typeof LEAN_FEATURE_SETTINGS;

/** Every feature name, in map order; this is the default list. */
export const LEAN_FEATURES: readonly LeanFeature[] = Object.keys(
  LEAN_FEATURE_SETTINGS,
) as LeanFeature[];

/** The merged settings keys for the named features: all four when the
 * argument is omitted, `{}` for an empty list. */
export function leanSessionSettings(
  disabled: readonly LeanFeature[] = LEAN_FEATURES,
): Record<string, boolean> {
  const merged: Record<string, boolean> = {};
  for (const name of disabled) {
    Object.assign(merged, LEAN_FEATURE_SETTINGS[name]);
  }
  return merged;
}

/** Tools a pipeline session calls; the probe reports any that a switch
 * removed. Never a candidate for removal. */
export const FLOW_USED_TOOLS: readonly string[] = [
  "Agent",
  "Task",
  "Bash",
  "Read",
  "Edit",
  "Write",
  "Grep",
  "Glob",
  "Skill",
  "ToolSearch",
  "AskUserQuestion",
  "Monitor",
  "ScheduleWakeup",
  "SendMessage",
  "TaskStop",
  "ListAgents",
  "WebFetch",
  "WebSearch",
];

/** True when the text links a Google Docs or Drive file, which only the
 * `connectors` feature can open. */
export function requestLinksGoogleFile(text: string): boolean {
  return (
    text.includes("docs.google.com/") || text.includes("drive.google.com/")
  );
}
