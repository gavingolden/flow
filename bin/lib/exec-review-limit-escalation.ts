/**
 * The one escalation a pipeline gets when it reaches the exchange limit at a
 * pause: both positions in a few lines and a recommendation, taken from the
 * last logged decision for that pause and the pipeline's last reply in the
 * thread. A pipeline that already has one open for this pause gets no second.
 */

import * as path from "node:path";
import {
  createDecision,
  DECISION_FILES,
  decisionDir,
  readDecisionMeta,
} from "./decision-store";
import { headLines, repliesBlock } from "./exec-review-escalation-text";
import type { ExecReviewDeps } from "./exec-review-shared";
import type { RefusalContext } from "./exec-review-refuse";
import { readManagerLog } from "./manager-log";
import { activeRecords, readStandingRecords } from "./manager-standing";
import { openEscalation } from "./manager-standing-write";
import { names, readOwnerWords } from "./manager-owner-words";
import { readThread } from "./manager-thread";
import { readState } from "./state";

const MARKER = "**Check that stopped it:** exchange-limit";
const REPLY_CHARS = 500;

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

export function openLimitEscalation(
  home: string,
  ctx: RefusalContext,
  skipText: string,
  deps: ExecReviewDeps,
): void {
  const pauseKey = ctx.pauseKey;
  if (pauseKey === undefined) return;
  const state = readState(ctx.slug, deps.stateDir);
  const pr = state?.pr;
  const words = readOwnerWords(home);
  const open = activeRecords(readStandingRecords(home)).some((r) => {
    if (
      r.kind !== "escalation" ||
      r.slug !== ctx.slug ||
      !r.text.includes(MARKER) ||
      r.decisionId === undefined
    ) {
      return false;
    }
    const meta = readDecisionMeta(home, r.decisionId);
    if (meta?.pauseKey !== pauseKey || meta.stamp !== ctx.stamp) return false;
    return !words.some(
      (o) =>
        o.ts > r.ts &&
        (names(o.text, ctx.slug) ||
          (pr !== undefined && names(o.text, `#${pr}`))),
    );
  });
  if (open) return;
  const last = readManagerLog({ slug: ctx.slug }, home)
    .filter(
      (e) =>
        e.kind === "decision" &&
        e.decision?.pauseKey === pauseKey &&
        e.decision.action !== "refused" &&
        e.decision.action !== "watched",
    )
    .at(-1)?.decision;
  const reply = readThread(home, ctx.slug, pauseKey)
    .filter((t) => t.from === "pipeline")
    .at(-1)?.text;
  const text = [
    ...headLines({
      slug: ctx.slug,
      kind: ctx.kind,
      id: ctx.id,
      stopped:
        "the manager and the pipeline reached the exchange limit at this pause",
      defaultLine: `No default: only you can rule on ${ctx.kind === "plan" ? "this plan" : "these questions"}`,
    }),
    "",
    MARKER,
    "",
    `**Why:** ${skipText}`,
    "",
    "**Both positions:**",
    `- The manager's last exchange (${last?.action ?? "none logged"}): ${last ? oneLine(last.reason, REPLY_CHARS) : "no decision was logged for this pause"}`,
    `- The pipeline's last reply: ${reply ? oneLine(reply, REPLY_CHARS) : "none in the thread"}`,
    "",
    `**Recommendation:** ${last ? `weigh the manager's ${last.action} against the pipeline's reply, then reply below` : "read the pipeline's last reply, then reply below"}; name the pipeline to the manager to reset the count. Nothing was sent to the pipeline and no call was made.`,
    "",
    ...repliesBlock(ctx.slug, state?.phase ?? ""),
    "",
  ].join("\n");
  if (readDecisionMeta(home, ctx.id) === null) {
    createDecision(home, {
      id: ctx.id,
      repo: ctx.repo,
      slug: ctx.slug,
      kind: ctx.kind,
      pauseKey,
      stamp: ctx.stamp,
      state: "refused",
      createdAt: deps.now().toISOString(),
      taskPaths: ctx.taskPaths ?? [],
      evidenceKey: ctx.evidenceKey ?? "",
    });
  }
  deps.writeFile(
    path.join(decisionDir(home, ctx.id), DECISION_FILES.escalation),
    text,
  );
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
