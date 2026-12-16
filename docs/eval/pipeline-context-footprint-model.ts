// Types, classification helpers and the two modeling functions behind
// docs/eval/pipeline-context-footprint-parse.ts (which re-exports them).

export type GrowthSource =
  | "step-doc"
  | "skill-body"
  | "other-reference"
  | "run-artifact"
  | "command-output"
  | "agent-return"
  | "assistant-output"
  | "harness-notice"
  | "user-text"
  | "other";

export const GROWTH_SOURCES: readonly GrowthSource[] = [
  "step-doc",
  "skill-body",
  "other-reference",
  "run-artifact",
  "command-output",
  "agent-return",
  "assistant-output",
  "harness-notice",
  "user-text",
  "other",
];

export type Compaction = {
  preTokens: number;
  reportedPostTokens: number | null;
  nextRequestTokens: number | null;
  restored: { skill: string; chars: number }[];
  /** Timestamp of the compact_boundary line. */
  at: string | null;
};

export type Footprint = {
  model: string;
  version: string;
  requests: number;
  firstTurnTokens: number;
  firstPauseTokens: number | null;
  peakTokens: number;
  /** The peak the context would have reached had no compaction removed tokens. */
  uncompactedPeakTokens: number;
  growthToFirstPause: Record<GrowthSource, number>;
  growthTotal: Record<GrowthSource, number>;
  skillLoads: { skill: string; tokens: number }[];
  reviewLoad: {
    contextTokens: number;
    requestsAfter: number;
    skillTokens: number;
    /** Sum of cache_read_input_tokens over the requests after the load. */
    cachedTokensAfter: number;
    /** Each later request's total input, in order. */
    contextsAfter: number[];
  } | null;
  compactions: Compaction[];
  firstRequestTools: string[];
};

export const skillBase = (s: string) =>
  s.replace(/^(?:plugin:)?[a-z0-9-]+:/, "");

export const ctxOf = (u: any) =>
  (u?.cache_read_input_tokens || 0) +
  (u?.cache_creation_input_tokens || 0) +
  (u?.input_tokens || 0);

export const size = (x: unknown) =>
  x == null ? 0 : typeof x === "string" ? x.length : JSON.stringify(x).length;

export const zero = () =>
  Object.fromEntries(GROWTH_SOURCES.map((g) => [g, 0])) as Record<
    GrowthSource,
    number
  >;

function readSource(path: string): GrowthSource {
  if (path.includes("/flow-pipeline/references/phases/")) return "step-doc";
  if (path.includes("/skills/") || path.includes("/flow-pipeline/references/"))
    return "other-reference";
  if (path.includes("/.flow-tmp/") || path.includes("/.flow/"))
    return "run-artifact";
  return "other";
}

export function toolSource(
  tool: { name: string; path: string } | undefined,
): GrowthSource {
  if (!tool || tool.name === "Skill") return "other";
  if (tool.name === "Read") return readSource(tool.path);
  if (tool.name === "Agent" || tool.name === "Task") return "agent-return";
  return "command-output";
}

/** Tool names carried by the first request, from the first api-request-shape line. */
export function firstRequestTools(lines: string[]): string[] {
  for (const l of lines) {
    if (!l.includes('"api-request-shape"')) continue;
    try {
      const j = JSON.parse(l);
      const shape = typeof j.shape === "string" ? JSON.parse(j.shape) : j.shape;
      return (shape?.tools ?? []).map((t: any) => String(t?.name));
    } catch {
      continue;
    }
  }
  return [];
}

/** Sessions that would still reach `triggerTokens` once `savedTokens` came off every request. */
export function compactionsUnder(
  sessions: Footprint[],
  triggerTokens: number,
  savedTokens = 0,
): number {
  return sessions.filter(
    (s) => s.uncompactedPeakTokens - savedTokens >= triggerTokens,
  ).length;
}

/** Input tokens the requests after the review-skill load would not have carried had the session restarted at `floorTokens` there; 0 without a review load. Per request the removable history is the review-load context capped at that request's own size, so a compaction that already dropped the history is not subtracted again and a request never saves more than it consumed. */
export function freshStartSaving(
  session: Footprint,
  floorTokens: number,
): number {
  const r = session.reviewLoad;
  if (!r) return 0;
  return r.contextsAfter.reduce(
    (sum, ctx) =>
      sum + Math.max(0, Math.min(r.contextTokens, ctx) - floorTokens),
    0,
  );
}
