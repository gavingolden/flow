/**
 * Reads the documents a decision judges, whole, and the plans of the other
 * pipelines in the same repo. Nothing is clipped or summarised here.
 */

import { createHash } from "node:crypto";
import * as path from "node:path";
import { pauseKeyForPhase } from "./decision-store";
import { stripCharterSection } from "./exec-charter";
import { blindRound, roundFingerprint } from "./exec-review-blind";
import type { ExecReviewDeps } from "./exec-review-shared";
import { withoutConditions } from "./manager-conditions";
import { repoNameForPath } from "./manager-scope";
import { readLastPause, type PauseSlots } from "./pause-capture";
import {
  FINISHED_PHASE_SET,
  listStates,
  requestFilePath,
  type PipelineState,
} from "./state";

export function readOptional(
  deps: Pick<ExecReviewDeps, "readFile">,
  p: string,
): string | null {
  try {
    return deps.readFile(p);
  } catch {
    return null;
  }
}

/** Where a decision's call runs and reads: the pipeline's working copy, or its repo checkout before it has one. */
export function judgeRoot(state: PipelineState): string {
  return state.worktree || state.repo;
}

export function planPath(worktree: string): string {
  return path.join(worktree, ".flow-tmp", "plan.md");
}

/** The repo's own brief, read whole (no cut, never the user-level one), without the charter section. */
export function repoBrief(
  state: PipelineState,
  deps: Pick<ExecReviewDeps, "readFile">,
): string | null {
  for (const root of [state.worktree, state.repo]) {
    if (!root) continue;
    const text = readOptional(deps, path.join(root, ".flow", "product.md"));
    if (text !== null) return stripCharterSection(text);
  }
  return null;
}

export function openQuestions(planText: string): string | null {
  const m = /^## Open Questions[ \t]*$/m.exec(planText);
  if (!m) return null;
  const rest = planText.slice(m.index + m[0].length);
  const next = /^#{1,2} /m.exec(rest);
  return `${m[0]}${next ? rest.slice(0, next.index) : rest}`.trim();
}

const SLOT_LABELS: Array<[keyof PauseSlots, string]> = [
  ["tldr", "TLDR"],
  ["unsolved", "Unsolved"],
  ["needsAttention", "Needs attention"],
  ["manualAction", "Manual action"],
  ["untracked", "Untracked"],
  ["nextAction", "Next action"],
];

export function renderPause(slots: PauseSlots): string {
  return SLOT_LABELS.flatMap(([key, label]) =>
    typeof slots[key] === "string" ? [`**${label}:** ${slots[key]}`] : [],
  ).join("\n\n");
}

const isFirstQuestions = (kind: "plan" | "interview", state: PipelineState) =>
  kind === "interview" && pauseKeyForPhase(state.phase) === "first-questions";

/** The owner's request as the pipeline saved it; null when missing or empty. */
export function readRequest(
  state: PipelineState,
  deps: Pick<ExecReviewDeps, "readFile" | "stateDir">,
): string | null {
  const text = readOptional(deps, requestFilePath(state.slug, deps.stateDir));
  return text === null || text.trim() === "" ? null : text;
}

/** The documents the call judges: the whole plan and its review, or the whole interview round. */
export function judgedDocuments(
  kind: "plan" | "interview",
  state: PipelineState,
  deps: Pick<ExecReviewDeps, "readFile" | "stateDir">,
): Array<{ name: string; body: string }> {
  if (isFirstQuestions(kind, state)) {
    const round = blindRound(state.interview ?? "");
    return [
      {
        name: "request",
        body:
          readRequest(state, deps) ??
          "(the original request could not be read)",
      },
      {
        name: "questions",
        body: round.ok
          ? round.text
          : "(the round's questions could not be read)",
      },
    ];
  }
  const worktree = state.worktree ?? "";
  const plan = readOptional(deps, planPath(worktree));
  if (kind === "plan") {
    const review = readOptional(
      deps,
      path.join(worktree, ".flow-tmp", "plan-review.md"),
    );
    return [
      { name: "plan", body: plan ?? "(the plan could not be read)" },
      { name: "cross-model-review", body: review ?? "(no cross-model review)" },
    ];
  }
  const docs: Array<{ name: string; body: string }> = [];
  if (state.interview) docs.push({ name: "interview", body: state.interview });
  const pause = readLastPause(state.slug, deps.stateDir);
  if (pause) docs.push({ name: "last-pause", body: renderPause(pause) });
  const questions = readOptional(
    deps,
    path.join(worktree, ".flow-tmp", "interview-questions.md"),
  );
  if (questions !== null)
    docs.push({ name: "interview-questions", body: questions });
  const open = plan === null ? null : openQuestions(plan);
  if (open !== null) docs.push({ name: "plan-open-questions", body: open });
  return docs.length > 0
    ? docs
    : [{ name: "interview", body: "(no interview record was found)" }];
}

/** A sha256 over the judged documents' names and bodies, in order; for first questions, over the request and the round's fingerprint, so a cosmetic re-save of the round changes nothing. */
export function judgedDigest(
  kind: "plan" | "interview",
  state: PipelineState,
  deps: Pick<ExecReviewDeps, "readFile" | "stateDir">,
): string {
  if (isFirstQuestions(kind, state)) {
    const round = blindRound(state.interview ?? "");
    return createHash("sha256")
      .update(
        JSON.stringify([
          readRequest(state, deps),
          round.ok
            ? roundFingerprint(round.questions)
            : (state.interview ?? ""),
        ]),
      )
      .digest("hex");
  }
  return createHash("sha256")
    .update(
      JSON.stringify(
        judgedDocuments(kind, state, deps).map((d) =>
          d.name === "plan" ? { ...d, body: withoutConditions(d.body) } : d,
        ),
      ),
    )
    .digest("hex");
}

/** The other unfinished pipelines of this repo whose worktree holds a plan. */
export function siblingPlans(
  me: PipelineState,
  deps: Pick<ExecReviewDeps, "readFile" | "stateDir">,
): Array<{ slug: string; planText: string; pr?: number; worktree: string }> {
  const repo = repoNameForPath(me.repo);
  const out: Array<{
    slug: string;
    planText: string;
    pr?: number;
    worktree: string;
  }> = [];
  for (const s of listStates(deps.stateDir)) {
    if (s.slug === me.slug || FINISHED_PHASE_SET.has(s.phase) || !s.worktree)
      continue;
    if (repoNameForPath(s.repo) !== repo) continue;
    const planText = readOptional(deps, planPath(s.worktree));
    if (planText === null) continue;
    out.push({ slug: s.slug, planText, pr: s.pr, worktree: s.worktree });
  }
  return out;
}
