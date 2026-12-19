/**
 * One refusal: a zero-cost `decision` log line and a telemetry event, and, for
 * a check or a screen, an `escalation.md` in a decision folder that names the
 * check, the line and what to do. A refusal never starts a call.
 */

import * as path from "node:path";
import {
  createDecision,
  DECISION_FILES,
  decisionDir,
  readDecisionMeta,
  type DecisionMeta,
  type PauseKey,
} from "./decision-store";
import type { Advice } from "./exec-review-advice-text";
import {
  fixPointList,
  screenEscalationText,
  sentBackLine,
} from "./exec-review-escalation-text";
import { openLimitEscalation } from "./exec-review-limit-escalation";
import type { PreconditionFailure } from "./exec-review-preconditions";
import { refusalText } from "./exec-review-skip-text";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { PrepareResult, RefusalId } from "./exec-review-types";
import { appendManagerLog, type DecisionLogPayload } from "./manager-log";
import { prepareMessage } from "./manager-message";
import { openEscalation } from "./manager-standing-write";
import { appendThread } from "./manager-thread";
import { readState } from "./state";

export type RefusalContext = {
  id: string;
  repo: string;
  slug: string;
  kind: "plan" | "interview";
  stamp: string;
  /** Null when the repo name has no usable home, so nothing can be logged. */
  home: string | null;
  pauseKey?: PauseKey;
  epic?: string;
  oneWay?: DecisionLogPayload["oneWay"];
  taskPaths?: string[];
  evidenceKey?: string;
  /** The judged documents' digest as Prepare screened them. */
  screenedSha?: string;
  newestOwnerPromptId?: string | null;
};

export function refuse(
  ctx: RefusalContext,
  failed: RefusalId,
  deps: ExecReviewDeps,
  opts: {
    screen?: boolean;
    detail?: string;
    failures?: PreconditionFailure[];
    redirectsSent?: number;
    advice?: Advice;
  } = {},
): PrepareResult {
  const skipText = refusalText(failed, ctx.pauseKey);
  if (ctx.home !== null) {
    if (opts.screen && ctx.pauseKey && opts.failures?.length) {
      writeEscalation(
        ctx.home,
        ctx,
        opts.failures,
        opts.redirectsSent ?? 0,
        opts.advice,
        deps,
      );
    } else if (
      failed === "exchange-limit" &&
      ctx.pauseKey !== "first-questions"
    ) {
      openLimitEscalation(ctx.home, ctx, skipText, deps);
    }
    appendScreenLine(ctx, ctx.home, deps, {
      action: "refused",
      reason: opts.detail ? `${skipText} (${opts.detail})` : skipText,
      failedCheck: failed,
      ...(opts.screen ? { stoppedBy: "screen" as const } : {}),
    });
  }
  deps.recordEvent("exec.review", {
    kind: ctx.kind,
    action: "refused",
    packet_chars: 0,
    cost_usd: 0,
    ms: 0,
    verdict_returned: false,
  });
  return {
    state: "refused",
    decisionId: ctx.id,
    repo: ctx.repo,
    failed,
    skipText,
  };
}

/** One zero-cost `decision` line for an outcome no judge produced. */
function appendScreenLine(
  ctx: RefusalContext,
  home: string,
  deps: ExecReviewDeps,
  over: Pick<DecisionLogPayload, "action" | "reason"> &
    Partial<DecisionLogPayload>,
): void {
  appendManagerLog(
    {
      ts: deps.now().toISOString(),
      kind: "decision",
      repo: ctx.repo,
      slug: ctx.slug,
      ...(ctx.epic ? { epic: ctx.epic } : {}),
      decision: {
        decisionId: ctx.id,
        kind: ctx.kind,
        ...(ctx.pauseKey ? { pauseKey: ctx.pauseKey } : {}),
        stamp: ctx.stamp,
        verdictReturned: false,
        costUsd: 0,
        debateReply: false,
        conditions: 0,
        errorTypes: [],
        oneWay: ctx.oneWay ?? { words: [], paths: [] },
        overlap: { siblings: 0, files: 0, dirs: 0 },
        newestOwnerPromptId: null,
        ...over,
      },
    },
    { home },
  );
}

/** The one prepared redirect for a plan whose every failed check is one the pipeline can fix itself (its outside review, citations, plan checker, a missing section): it names every fix, and its decision carries the plain-words line the owner reads. No judge runs and nothing is spent. */
export function screenRedirect(
  ctx: RefusalContext,
  deps: ExecReviewDeps,
  failures: PreconditionFailure[],
): PrepareResult {
  const home = ctx.home;
  if (home === null || ctx.pauseKey === undefined) {
    return refuse(ctx, "not-paused", deps);
  }
  const why = [...new Set(failures.map((f) => refusalText(f.failed)))].join(
    "; ",
  );
  const m = prepareMessage({
    decision: {
      action: "redirect",
      conditions: [],
      points: fixPointList(failures),
      reason: why,
      recommendation: "",
      errorTypes: [],
      debateReply: false,
    },
    decisionId: ctx.id,
    stamp: ctx.stamp,
    by: "manager",
    slug: ctx.slug,
  });
  const messagePath = path.join(
    decisionDir(home, ctx.id),
    DECISION_FILES.message,
  );
  const ts = deps.now().toISOString();
  const newestOwnerPromptId = ctx.newestOwnerPromptId ?? null;
  createDecision(home, {
    id: ctx.id,
    repo: ctx.repo,
    slug: ctx.slug,
    kind: ctx.kind,
    pauseKey: ctx.pauseKey,
    stamp: ctx.stamp,
    state: "finished",
    createdAt: ts,
    taskPaths: ctx.taskPaths ?? [],
    evidenceKey: ctx.evidenceKey ?? "",
    ...(ctx.screenedSha === undefined ? {} : { screenedSha: ctx.screenedSha }),
    prep: {
      settle: [],
      finalExchange: false,
      oneWay: ctx.oneWay ?? { words: [], paths: [] },
      newestOwnerPromptId,
      ownerNote: sentBackLine(ctx.slug, failures),
    },
    result: {
      action: "redirect",
      messagePath,
      messageKind: m.kind,
      messageSha256: m.sha256,
    },
  });
  deps.writeFile(messagePath, m.text);
  appendThread(home, ctx.slug, ctx.pauseKey, {
    ts,
    from: "manager",
    decisionId: ctx.id,
    text: m.text,
  });
  appendScreenLine(ctx, home, deps, {
    action: "redirect",
    reason: why,
    failedCheck: failures[0].failed,
    stoppedBy: "screen",
    messageKind: m.kind,
    messageSha256: m.sha256,
    newestOwnerPromptId,
  });
  deps.recordEvent("exec.review", {
    kind: ctx.kind,
    action: "redirect",
    packet_chars: 0,
    cost_usd: 0,
    ms: 0,
    verdict_returned: false,
  });
  return {
    state: "finished",
    decisionId: ctx.id,
    repo: ctx.repo,
    action: "redirect",
    messagePath,
  };
}

function writeEscalation(
  home: string,
  ctx: RefusalContext,
  failures: PreconditionFailure[],
  redirectsSent: number,
  advice: Advice | undefined,
  deps: ExecReviewDeps,
): void {
  if (readDecisionMeta(home, ctx.id) === null) {
    createDecision(home, {
      id: ctx.id,
      repo: ctx.repo,
      slug: ctx.slug,
      kind: ctx.kind,
      pauseKey: ctx.pauseKey as PauseKey,
      stamp: ctx.stamp,
      state: "refused",
      createdAt: deps.now().toISOString(),
      taskPaths: ctx.taskPaths ?? [],
      evidenceKey: ctx.evidenceKey ?? "",
    });
  }
  const state = readState(ctx.slug, deps.stateDir);
  const text = screenEscalationText({
    slug: ctx.slug,
    kind: ctx.kind,
    id: ctx.id,
    phase: state?.phase ?? "",
    failures,
    redirectsSent,
    ...(advice ? { advice } : {}),
  });
  deps.writeFile(
    path.join(decisionDir(home, ctx.id), DECISION_FILES.escalation),
    text,
  );
  const pr = state?.pr;
  openEscalation(
    home,
    {
      decisionId: ctx.id,
      slug: ctx.slug,
      text,
      ...(pr === undefined ? {} : { pr }),
    },
    deps.now(),
  );
}
