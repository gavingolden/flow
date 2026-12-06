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
  type DecisionMeta,
  type PauseKey,
} from "./decision-store";
import { openLimitEscalation } from "./exec-review-limit-escalation";
import { refusalText } from "./exec-review-skip-text";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { PrepareResult, RefusalId } from "./exec-review-types";
import { appendManagerLog, type DecisionLogPayload } from "./manager-log";
import { prepareMessage, REVIEW_REQUEST_POINT } from "./manager-message";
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
  opts: { screen?: boolean; detail?: string } = {},
): PrepareResult {
  const skipText = refusalText(failed);
  if (ctx.home !== null) {
    if (opts.screen && ctx.pauseKey) {
      writeEscalation(ctx.home, ctx, failed, skipText, opts.detail, deps);
    } else if (failed === "exchange-limit") {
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

/** The one prepared redirect for a plan whose only failed check is that no outside-model review engaged: it asks the pipeline to run the review and pause again. No judge runs and nothing is spent. */
export function reviewRequest(
  ctx: RefusalContext,
  deps: ExecReviewDeps,
): PrepareResult {
  const home = ctx.home;
  if (home === null || ctx.pauseKey === undefined) {
    return refuse(ctx, "not-paused", deps);
  }
  const why = refusalText("cross-model-not-engaged");
  const m = prepareMessage({
    decision: {
      action: "redirect",
      conditions: [],
      points: [REVIEW_REQUEST_POINT],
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
    failedCheck: "cross-model-not-engaged",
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
  failed: RefusalId,
  skipText: string,
  detail: string | undefined,
  deps: ExecReviewDeps,
): void {
  const meta: DecisionMeta = {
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
  };
  createDecision(home, meta);
  const text = [
    `# Needs you: ${ctx.slug} (${ctx.kind}, decision ${ctx.id})`,
    "",
    `**Check that stopped it:** ${failed}`,
    "",
    `**Why:** ${skipText}`,
    ...(detail ? ["", `**Line:** ${detail}`] : []),
    "",
    "**What to do:** fix what is named above, then run the decision again. Nothing was sent to the pipeline and no call was made.",
    "",
  ].join("\n");
  deps.writeFile(
    path.join(decisionDir(home, ctx.id), DECISION_FILES.escalation),
    text,
  );
  const pr = readState(ctx.slug, deps.stateDir)?.pr;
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
