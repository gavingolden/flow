/**
 * Prepare: the first of the three steps behind `flow-exec-review decide`. It
 * refuses before any spend, writes the decision folder and the packet, and
 * starts the detached judge without waiting for it. It never waits for or
 * reads the owner's typing: the packet takes the owner-prompt record as it
 * stands.
 */

import * as path from "node:path";
import {
  createDecision,
  listDecisions,
  pauseKeyForPhase,
  pauseStamp,
  readDecisionMeta,
  transitionDecision,
  type DecisionMeta,
  type PauseKey,
} from "./decision-store";
import { readCharter } from "./exec-charter";
import { judgedDigest, planPath, readOptional } from "./exec-review-docs";
import { reapStale, startPrepared, startQueued } from "./exec-review-finish";
import { existingDecision } from "./exec-review-existing";
import { gateRefusal } from "./exec-review-gates";
import { taskPaths } from "./exec-review-overlap";
import {
  checkPlanPreconditions,
  type PreconditionFailure,
} from "./exec-review-preconditions";
import { MECHANICAL, OWNER_RULING_FIT } from "./exec-review-reasons";
import { canStart } from "./exec-review-queue";
import { dropIfInterrupted, dropIfPauseChanged } from "./exec-review-recheck";
import {
  refuse,
  screenRedirect,
  type RefusalContext,
} from "./exec-review-refuse";
import { makeDecisionId, type ExecReviewDeps } from "./exec-review-shared";
import { refusalText } from "./exec-review-skip-text";
import { snapshot, watchOnly } from "./exec-review-snapshot";
import type { PrepareResult, RefusalId } from "./exec-review-types";
import type { DecisionLogPayload } from "./manager-log";
import { repoManagerHome } from "./manager-home";
import { readOwnerWords } from "./manager-owner-words";
import { readManagerRecord } from "./manager-record";
import { repoNameForPath } from "./manager-scope";
import { readThread } from "./manager-thread";
import { planOneWayPaths } from "./one-way-paths";
import { readState } from "./state";

export function evidenceKey(a: {
  slug: string;
  stamp: string;
  threadLength: number;
  newestOwnerPromptId: string | null;
}): string {
  return [
    a.slug,
    a.stamp,
    a.threadLength,
    a.newestOwnerPromptId ?? "none",
  ].join("|");
}

const ADVICE_FALLBACKS: RefusalId[] = ["budget-reached", "commitment-limit"];

const FITS: Record<"plan" | "interview", PauseKey[]> = {
  plan: ["plan-approval"],
  interview: ["first-questions", "plan-interview"],
};

/** True when a queued match was refused (its preparation died or its pause changed); the queue then gets a pass, since the drop may have been what blocked another decision. */
function dropExisting(
  home: string,
  d: DecisionMeta,
  deps: ExecReviewDeps,
): boolean {
  if (!dropIfInterrupted(home, d, deps) && !dropIfPauseChanged(home, d, deps)) {
    return false;
  }
  if (readDecisionMeta(home, d.id)?.state !== "refused") return false;
  startQueued(home, deps);
  return true;
}

export function prepareDecision(
  input: { slug: string; kind: "plan" | "interview" },
  deps: ExecReviewDeps,
): PrepareResult {
  const id = makeDecisionId(input.kind, deps);
  const state = readState(input.slug, deps.stateDir);
  const ctx: RefusalContext = {
    id,
    repo: state ? repoNameForPath(state.repo) : "unknown",
    slug: input.slug,
    kind: input.kind,
    stamp: state ? pauseStamp(state) : "none",
    home: null,
    ...(state?.epic ? { epic: state.epic.slug } : {}),
  };
  if (!state?.worktree) return refuse(ctx, "not-paused", deps);
  let home: string;
  try {
    home = repoManagerHome(ctx.repo, deps.managerHome);
  } catch {
    return refuse(ctx, "repo-name", deps);
  }
  ctx.home = home;
  const watch = readManagerRecord(home)?.mode === "watch";
  reapStale(home, deps);
  const pauseKey = pauseKeyForPhase(state.phase);
  if (pauseKey === null) return refuse(ctx, "not-paused", deps);
  ctx.pauseKey = pauseKey;
  if (!FITS[input.kind].includes(pauseKey)) {
    return refuse(ctx, "kind-mismatch", deps);
  }

  const owner = readOwnerWords(home);
  const newest = owner.reduce<(typeof owner)[number] | null>(
    (best, o) => (best === null || o.ts >= best.ts ? o : best),
    null,
  );
  const key = evidenceKey({
    slug: input.slug,
    stamp: ctx.stamp,
    threadLength: readThread(home, input.slug, pauseKey).length,
    newestOwnerPromptId: newest?.id ?? null,
  });
  let existing = existingDecision({
    home,
    state,
    kind: input.kind,
    pauseKey,
    stamp: ctx.stamp,
    evidenceKey: key,
    newestOwnerPromptId: newest?.id ?? null,
    watch,
    deps,
  });
  if (existing?.state === "queued" && dropExisting(home, existing, deps)) {
    existing = undefined;
  }
  if (existing) {
    return { state: "existing", decisionId: existing.id, repo: ctx.repo };
  }

  const gate = gateRefusal({
    home,
    repo: ctx.repo,
    state,
    pauseKey,
    stamp: ctx.stamp,
    deps,
  });
  const blocked = gate.failed;
  if (blocked !== null && !ADVICE_FALLBACKS.includes(blocked)) {
    return refuse(ctx, blocked, deps);
  }
  if (
    blocked === null &&
    !readCharter({ homeDir: deps.homeDir, readFile: deps.readFile }).found
  ) {
    return refuse(ctx, "charter", deps);
  }

  const worktree = state.worktree;
  const screenedSha = judgedDigest(input.kind, state, deps);
  const planText = readOptional(deps, planPath(worktree));
  ctx.taskPaths = planText === null ? [] : taskPaths(planText);
  ctx.evidenceKey = key;
  ctx.screenedSha = screenedSha;
  ctx.newestOwnerPromptId = newest?.id ?? null;
  let settle: string[] = [];
  let oneWay: DecisionLogPayload["oneWay"] = { words: [], paths: [] };
  let advisory: PreconditionFailure[] | undefined;
  if (input.kind === "plan") {
    let failures: PreconditionFailure[] = [];
    if (planText === null) {
      failures = [
        {
          failed: "plan-lint",
          reason: "plan-unreadable",
          detail: "the plan file could not be read",
          quotes: [planPath(worktree)],
        },
      ];
    } else {
      const pre = checkPlanPreconditions(
        {
          planText,
          runRecordText: readOptional(
            deps,
            path.join(worktree, ".flow-tmp", "plan-review.md.run.json"),
          ),
          worktree,
        },
        deps.preconditions,
      );
      oneWay = {
        words: pre.oneWayHits,
        paths: planOneWayPaths(ctx.taskPaths),
      };
      ctx.oneWay = oneWay;
      if (pre.ok) settle = pre.settle;
      else failures = pre.failures;
    }
    if (failures.length > 0) {
      const redirectsSent = gate.screenRedirects;
      const ruling = failures.every((f) => OWNER_RULING_FIT.has(f.reason));
      if (blocked !== null) {
        if (!ruling || watch) return refuse(ctx, blocked, deps);
        return refuse(ctx, blocked, deps, {
          screen: true,
          detail: failures[0].detail,
          failures,
          redirectsSent,
          advice: { ran: false, why: refusalText(blocked), spent: false },
        });
      }
      if (
        !watch &&
        redirectsSent === 0 &&
        failures.every((f) => MECHANICAL.has(f.reason))
      ) {
        return screenRedirect(ctx, deps, failures);
      }
      if (watch || !ruling) {
        return refuse(ctx, failures[0].failed, deps, {
          screen: true,
          detail: failures[0].detail,
          failures,
          redirectsSent,
        });
      }
      advisory = failures;
    }
  }
  if (blocked !== null) return refuse(ctx, blocked, deps);

  const meta: DecisionMeta = {
    id,
    repo: ctx.repo,
    slug: input.slug,
    kind: input.kind,
    pauseKey,
    stamp: ctx.stamp,
    state: watch ? "watched" : "queued",
    createdAt: deps.now().toISOString(),
    taskPaths: ctx.taskPaths,
    evidenceKey: key,
    preparePid: process.pid,
    screenedSha,
    prep: {
      settle,
      finalExchange: gate.finalExchange,
      oneWay,
      ...(advisory ? { advisory: { failures: advisory } } : {}),
    },
  };
  createDecision(home, meta);
  snapshot(home, id, state, deps);
  const snapshotAt = deps.now().toISOString();
  if (!transitionDecision(home, id, ["queued", "watched"], { snapshotAt })) {
    const failed = "prepare-interrupted";
    const skipText = refusalText(failed);
    return {
      state: "refused",
      decisionId: id,
      repo: ctx.repo,
      failed,
      skipText,
    };
  }

  if (watch) return watchOnly(home, meta, ctx, deps);
  const start = canStart(meta, listDecisions(home), deps.pidAlive);
  if (!start.ok) {
    return {
      state: "queued",
      decisionId: id,
      repo: ctx.repo,
      blockedBy: start.blockedBy,
    };
  }
  return startPrepared(home, id, deps);
}
