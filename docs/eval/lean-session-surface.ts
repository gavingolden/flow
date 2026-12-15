// The stream reader and the diff behind docs/eval/lean-session-probe.ts (which
// re-exports them): what one headless session carries, and what a switch removed.
import { initInfo, parseStream } from "../../bin/lib/eval-transcript";
import {
  FLOW_USED_TOOLS,
  LEAN_FEATURES,
  type LeanFeature,
} from "../../bin/lib/lean-session-settings";

export type SessionSurface = {
  firstTurnTokens: number;
  tools: string[];
  mcpServers: string[];
  skills: string[];
};

export type SurfaceDiff = {
  tokensSaved: number;
  removedTools: string[];
  removedMcpServers: string[];
  removedSkills: string[];
  missingRequired: string[];
  unprovenSwitches: LeanFeature[];
  unobservedSwitches: LeanFeature[];
};

const REQUIRED_SERVER = "chrome-devtools";

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

const serverNames = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .map((s) =>
          typeof s === "string"
            ? s
            : s &&
                typeof s === "object" &&
                typeof (s as { name?: unknown }).name === "string"
              ? (s as { name: string }).name
              : "",
        )
        .filter(Boolean)
    : [];

/** Reads one stream-json run: the init event, any later system event that adds
 * tools, servers or skills, and the last assistant request's token total. */
export function sessionSurface(stdout: string): SessionSurface | null {
  const { events } = parseStream(stdout);
  if (
    !initInfo(events).claudeVersion &&
    !events.some((e) => e.type === "system" && e.subtype === "init")
  ) {
    return null;
  }
  const tools = new Set<string>();
  const servers = new Set<string>();
  const skills = new Set<string>();
  let firstTurnTokens = 0;
  for (const e of events) {
    if (e.type === "system") {
      for (const t of strings(e.tools)) tools.add(t);
      for (const s of serverNames(e.mcp_servers)) servers.add(s);
      for (const k of strings(e.skills)) skills.add(k);
    } else if (e.type === "assistant") {
      const usage = (
        e.message as { usage?: Record<string, unknown> } | undefined
      )?.usage;
      if (usage) {
        const n = (k: string) =>
          typeof usage[k] === "number" ? (usage[k] as number) : 0;
        firstTurnTokens =
          n("input_tokens") +
          n("cache_creation_input_tokens") +
          n("cache_read_input_tokens");
      }
    }
  }
  return {
    firstTurnTokens,
    tools: [...tools],
    mcpServers: [...servers],
    skills: [...skills],
  };
}

const TARGETS: Record<LeanFeature, (s: SessionSurface) => boolean> = {
  artifact: (s) => s.tools.some((t) => t.toLowerCase() === "artifact"),
  workflows: (s) => s.tools.some((t) => t.toLowerCase() === "workflow"),
  connectors: (s) => s.mcpServers.some((n) => n.startsWith("claude.ai ")),
  syncedSkills: (s) => s.skills.some((n) => n.startsWith("anthropic-skills:")),
};

const gone = (before: string[], after: string[]) =>
  before.filter((x) => !after.includes(x));

export function diffSurfaces(
  before: SessionSurface,
  after: SessionSurface,
): SurfaceDiff {
  const missingRequired = [
    ...gone(
      before.tools.filter((t) => FLOW_USED_TOOLS.includes(t)),
      after.tools,
    ),
    ...(before.mcpServers.some((n) => n.includes(REQUIRED_SERVER)) &&
    !after.mcpServers.some((n) => n.includes(REQUIRED_SERVER))
      ? [REQUIRED_SERVER]
      : []),
  ];
  const unprovenSwitches: LeanFeature[] = [];
  const unobservedSwitches: LeanFeature[] = [];
  for (const f of LEAN_FEATURES) {
    if (!TARGETS[f](before)) unobservedSwitches.push(f);
    else if (TARGETS[f](after)) unprovenSwitches.push(f);
  }
  return {
    tokensSaved: before.firstTurnTokens - after.firstTurnTokens,
    removedTools: gone(before.tools, after.tools),
    removedMcpServers: gone(before.mcpServers, after.mcpServers),
    removedSkills: gone(before.skills, after.skills),
    missingRequired,
    unprovenSwitches,
    unobservedSwitches,
  };
}

/** Why one headless request cannot count toward a comparison, or null when it completed: a success result envelope, an init event and positive request usage. */
export function requestFault(stdout: string): string | null {
  const { result } = parseStream(stdout);
  if (!result) return "no result envelope";
  if (result.is_error || result.subtype !== "success")
    return `result ${result.subtype}${result.is_error ? " (error)" : ""}`;
  const s = sessionSurface(stdout);
  if (!s) return "no init event";
  return s.firstTurnTokens > 0 ? null : "zero request usage";
}
