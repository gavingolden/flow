/**
 * What Prepare keeps in a decision folder besides the packet: each sibling's
 * plan and the PR body (a snapshot, so the record shows exactly what the call
 * could open), and the `--watch` outcome, a packet built and nothing started.
 */

import * as path from "node:path";
import {
  DECISION_FILES,
  decisionDir,
  siblingPlanPath,
  updateDecisionMeta,
  type DecisionMeta,
} from "./decision-store";
import { writePacket } from "./exec-review-assemble";
import { siblingPlans } from "./exec-review-docs";
import { refuse, type RefusalContext } from "./exec-review-refuse";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { PrepareResult } from "./exec-review-types";
import { appendManagerLog } from "./manager-log";
import type { PipelineState } from "./state";

export function snapshot(
  home: string,
  id: string,
  state: PipelineState,
  deps: ExecReviewDeps,
): void {
  for (const s of siblingPlans(state, deps)) {
    deps.writeFile(siblingPlanPath(home, id, s.slug), s.planText);
  }
  const body =
    state.pr === undefined ? null : deps.fetchPr?.(state.pr, state.worktree);
  if (body) {
    deps.writeFile(
      path.join(decisionDir(home, id), DECISION_FILES.prBody),
      body.body,
    );
  }
}

export function watchOnly(
  home: string,
  meta: DecisionMeta,
  ctx: RefusalContext,
  deps: ExecReviewDeps,
): PrepareResult {
  const built = writePacket(home, meta, deps);
  if (!built.ok) {
    updateDecisionMeta(home, meta.id, { state: "refused" });
    return refuse(ctx, "packet-unavailable", deps, { detail: built.reason });
  }
  updateDecisionMeta(home, meta.id, {
    state: "watched",
    prep: {
      ...(meta.prep as NonNullable<DecisionMeta["prep"]>),
      ...built.prep,
    },
  });
  appendManagerLog(
    {
      ts: deps.now().toISOString(),
      kind: "decision",
      repo: meta.repo,
      slug: meta.slug,
      ...(ctx.epic ? { epic: ctx.epic } : {}),
      decision: {
        decisionId: meta.id,
        kind: meta.kind,
        pauseKey: meta.pauseKey,
        stamp: meta.stamp,
        action: "watched",
        reason: "a watch run: the packet was built and nothing was started",
        packetPath: built.prep.packetPath,
        packetChars: built.prep.packetChars,
        movedOut: built.prep.movedOut,
        verdictReturned: false,
        costUsd: 0,
        debateReply: false,
        conditions: 0,
        errorTypes: [],
        oneWay: meta.prep?.oneWay ?? { words: [], paths: [] },
        overlap: built.prep.overlap,
        newestOwnerPromptId: built.prep.newestOwnerPromptId ?? null,
      },
    },
    { home },
  );
  deps.recordEvent("exec.review", {
    kind: meta.kind,
    action: "watched",
    packet_chars: built.prep.packetChars,
    cost_usd: 0,
    ms: 0,
    verdict_returned: false,
  });
  return {
    state: "watched",
    decisionId: meta.id,
    repo: meta.repo,
    packetPath: built.prep.packetPath,
    packetChars: built.prep.packetChars,
  };
}
