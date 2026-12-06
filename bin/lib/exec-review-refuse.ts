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
import { refusalText } from "./exec-review-skip-text";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { PrepareResult, RefusalId } from "./exec-review-types";
import { appendManagerLog, type DecisionLogPayload } from "./manager-log";
import { openEscalation } from "./manager-standing-write";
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
    }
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
          action: "refused",
          reason: opts.detail ? `${skipText} (${opts.detail})` : skipText,
          failedCheck: failed,
          ...(opts.screen ? { stoppedBy: "screen" as const } : {}),
          verdictReturned: false,
          costUsd: 0,
          debateReply: false,
          conditions: 0,
          errorTypes: [],
          oneWay: ctx.oneWay ?? { words: [], paths: [] },
          overlap: { siblings: 0, files: 0, dirs: 0 },
          newestOwnerPromptId: null,
        },
      },
      { home: ctx.home },
    );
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
