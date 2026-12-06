/**
 * The three decision subcommands of `flow-exec-review`: `decide` (Prepare),
 * `judge` (the detached body) and `finish`. Each returns one JSON value for
 * every handled outcome, a refusal included; only a malformed command line is
 * a usage error. `decide` accepts no context file and no free text.
 */

import { readDecisionMeta } from "./decision-store";
import { finishDecision } from "./exec-review-finish";
import { runJudge } from "./exec-review-judge";
import { prepareDecision } from "./exec-review-plan";
import type { ExecReviewDeps } from "./exec-review-shared";
import { repoManagerHome } from "./manager-home";

export type CommandOutcome = { json: unknown } | { usage: string };

export const DECISION_SUBCOMMANDS = ["decide", "judge", "finish"] as const;

function flagsOf(
  args: string[],
  valued: string[],
  bare: string[] = [],
): { flags: Record<string, string>; bare: Set<string> } | { error: string } {
  const flags: Record<string, string> = {};
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) return { error: `unexpected argument: ${a}` };
    const name = a.slice(2);
    if (bare.includes(name)) {
      seen.add(name);
      continue;
    }
    if (!valued.includes(name)) return { error: `unknown flag: ${a}` };
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      return { error: `--${name} requires a value` };
    }
    flags[name] = next;
    i++;
  }
  return { flags, bare: seen };
}

function lookup(repo: string, id: string, deps: ExecReviewDeps) {
  let home: string;
  try {
    home = repoManagerHome(repo, deps.managerHome);
  } catch {
    return { error: { ok: false, reason: "repo-name", repo } } as const;
  }
  let meta = null;
  try {
    meta = readDecisionMeta(home, id);
  } catch {
    meta = null;
  }
  if (meta === null) {
    return {
      error: { ok: false, reason: "unknown-decision", repo, decisionId: id },
    } as const;
  }
  return { home, meta } as const;
}

export function runDecisionCommand(
  sub: (typeof DECISION_SUBCOMMANDS)[number],
  args: string[],
  deps: ExecReviewDeps,
): CommandOutcome {
  if (sub === "decide") {
    const p = flagsOf(args, ["kind", "slug"], ["watch"]);
    if ("error" in p) return { usage: p.error };
    const { kind, slug } = p.flags;
    if (kind !== "plan" && kind !== "interview") {
      return { usage: "decide requires --kind plan|interview" };
    }
    if (!slug) return { usage: "decide requires --slug" };
    return {
      json: prepareDecision({ slug, kind, watch: p.bare.has("watch") }, deps),
    };
  }
  const p = flagsOf(args, ["repo", "decision"]);
  if ("error" in p) return { usage: p.error };
  const { repo, decision } = p.flags;
  if (!repo || !decision)
    return { usage: `${sub} requires --repo and --decision` };
  const found = lookup(repo, decision, deps);
  if ("error" in found) return { json: found.error };
  if (sub === "finish") {
    return { json: finishDecision({ repo, decisionId: decision }, deps) };
  }
  runJudge(found.home, decision, deps);
  return { json: { ok: true, decisionId: decision, repo } };
}
