/**
 * Pure route planner for delegated review lenses. Decides, per lens, whether
 * it runs on agy or stays a Claude Task agent, and why. Precedence (first
 * match wins): delegation-off > not-in-delegated-set >
 * fable-session-keeps-task > agy-cooldown > agy.
 *
 * Does not import from a top-level bin/*.ts — the caller resolves the Task
 * model for each lens (`taskModelFor`) so this module stays pure.
 */

import { DEADLINE_GRACE_MS, KILL_GRACE_MS } from "./agy-guard";
import { isClaudeModel, type DelegatableLens } from "./delegate-models";

export type LensRoute =
  | { lens: DelegatableLens; route: "agy" }
  | {
      lens: DelegatableLens;
      route: "task";
      reason:
        | "delegation-off"
        | "not-in-delegated-set"
        | "fable-session-keeps-task"
        | "agy-cooldown"
        | "gemini-lens-disabled";
    };

export function planLensRoutes(o: {
  lenses: DelegatableLens[];
  variant: string | null;
  delegated: readonly DelegatableLens[];
  taskModelFor: (l: DelegatableLens) => string | null;
  cooldownLive: boolean;
}): LensRoute[] {
  return o.lenses.map((lens): LensRoute => {
    if (o.variant === null || o.variant.trim() === "") {
      return { lens, route: "task", reason: "delegation-off" };
    }
    if (!o.delegated.includes(lens)) {
      return { lens, route: "task", reason: "not-in-delegated-set" };
    }
    // Fable bug-detection re-found measurably more than Opus
    // (docs/eval/fable-vs-opus-subagents.md); moving it to agy Opus would
    // undo that. An unknown model (null/empty — e.g. a standalone review
    // with no state) is treated as non-Fable.
    const model = o.taskModelFor(lens);
    if (model !== null && model.toLowerCase().includes("fable")) {
      return { lens, route: "task", reason: "fable-session-keeps-task" };
    }
    if (o.cooldownLive) {
      return { lens, route: "task", reason: "agy-cooldown" };
    }
    return { lens, route: "agy" };
  });
}

// The least time worth spending on a Gemini re-run.
export const MIN_REROUTE_MS = 180_000;
const BACKSTOP_MARGIN_MS = 5_000;
const SAFETY_MARGIN_MS = 10_000;
export const REROUTE_SLACK_MS =
  DEADLINE_GRACE_MS + KILL_GRACE_MS + BACKSTOP_MARGIN_MS + SAFETY_MARGIN_MS;

// The helper runs inside one 60-minute background Bash call; ending 2 minutes
// early keeps it from ever being killed mid-envelope.
export const HELPER_BUDGET_CAP_MS = 3_480_000;

export type LensWaveBudget = {
  primaryMs: number;
  rerouteCapMs: number;
  budgetMs: number;
};

/**
 * The wave's time plan from the two configured limits: the budget is both
 * limits plus one slack each (a hung lens, then a re-run), capped so the
 * helper always ends inside its background call. When the cap bites, the
 * primary limit is cut so the re-run keeps room.
 */
export function lensWaveBudget(v: {
  lensSec: number;
  rerouteSec: number;
}): LensWaveBudget {
  const budgetMs = Math.min(
    v.lensSec * 1000 + v.rerouteSec * 1000 + 2 * REROUTE_SLACK_MS,
    HELPER_BUDGET_CAP_MS,
  );
  return {
    primaryMs: Math.min(v.lensSec * 1000, budgetMs - REROUTE_SLACK_MS),
    rerouteCapMs: v.rerouteSec * 1000,
    budgetMs,
  };
}

/** `--timeout` for the re-run, or null when too little of the budget is left. */
export function rerouteTimeout(
  elapsedMs: number,
  b: LensWaveBudget,
): string | null {
  const remaining = b.budgetMs - elapsedMs - REROUTE_SLACK_MS;
  if (remaining < MIN_REROUTE_MS) return null;
  return `${Math.floor(Math.min(remaining, b.rerouteCapMs) / 1000)}s`;
}

// Only a Claude primary re-runs: a Gemini content-filter refusal on a Gemini
// primary would just repeat on the same family.
export function shouldReroute(primaryModel: string, reason: string): boolean {
  return reason === "agy-content-filtered" && isClaudeModel(primaryModel);
}

export function rerouteTask(lens: DelegatableLens): string {
  return `agy-reroute-${lens}`;
}
