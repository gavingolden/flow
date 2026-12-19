/**
 * The effects of finishing one landed decision: the prepared message or the
 * escalation file, the one `decision` log line, the thread entry, the
 * telemetry event, and the `finished` mark. Reads only `verdict.json` and
 * `judge.json`; nothing here knows who wrote the verdict file.
 */

import * as path from "node:path";
import {
  DECISION_FILES,
  decisionDir,
  updateDecisionMeta,
  type DecisionMeta,
} from "./decision-store";
import { readCharter } from "./exec-charter";
import { planPath, readOptional } from "./exec-review-docs";
import {
  writeOpinionOutcome,
  writePlanOpinionOutcome,
} from "./exec-review-opinion-outcome";
import {
  anchorCheck,
  escalationText,
  interpretVerdict,
  logPayload,
  readJudgeRecord,
  type Interpretation,
  type JudgeRecord,
} from "./exec-review-outcome";
import type { Advice } from "./exec-review-advice-text";
import { screenEscalationText } from "./exec-review-escalation-text";
import { screenedDocsUnchanged } from "./exec-review-recheck";
import { readManagerConfig } from "./manager-config";
import { resolveExecModel, type ExecReviewDeps } from "./exec-review-shared";
import type { FinishResult } from "./exec-review-types";
import { claimManagerLogKey } from "./manager-log";
import { prepareMessage, type MessageKind } from "./manager-message";
import { openEscalation } from "./manager-standing-write";
import { appendThread, readThread } from "./manager-thread";
import { readState } from "./state";

type Core = Omit<FinishResult, "decisionId" | "started" | "already">;

const MESSAGE_ACTIONS = ["approve", "redirect", "answer", "ask"];

const CHANGED_WHILE_JUDGING: Interpretation = {
  action: "escalate",
  normalized: null,
  reason:
    "the plan or the questions changed while the judge was working, so its verdict was not acted on",
  recommendation: "read the current version and decide yourself",
};

/** What the judge said as advice, or why it said nothing. */
function adviceFor(i: Interpretation, judge: JudgeRecord | null): Advice {
  if (i.normalized === null) {
    return { ran: false, why: i.reason, spent: judge?.costUsd !== 0 };
  }
  return {
    ran: true,
    action: i.action,
    recommendation: i.recommendation,
    reason: i.reason,
    points: i.normalized.points,
    costUsd: judge?.costUsd ?? 0,
  };
}

export function writeOutcome(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): Omit<FinishResult, "started"> {
  if (meta.prep?.opinion !== undefined) {
    return writeOpinionOutcome(home, meta, deps);
  }
  const id = meta.id;
  const dir = decisionDir(home, id);
  const state = readState(meta.slug, deps.stateDir);
  const worktree = state?.worktree ?? "";
  const raw = readOptional(deps, path.join(dir, DECISION_FILES.verdict));
  const judge = readJudgeRecord(home, id, deps);
  const also = [
    dir,
    planPath(worktree),
    readCharter({ homeDir: deps.homeDir, readFile: deps.readFile }).path,
    path.join(worktree, ".flow", "product.md"),
  ];
  const verdict = interpretVerdict(
    meta,
    raw,
    judge,
    anchorCheck(worktree, also, deps),
  );
  const i =
    verdict.normalized !== null &&
    MESSAGE_ACTIONS.includes(verdict.action) &&
    !screenedDocsUnchanged(meta, state, deps)
      ? CHANGED_WHILE_JUDGING
      : verdict;
  if (
    meta.kind === "plan" &&
    !meta.prep?.advisory &&
    i.action === "approve" &&
    i.normalized !== null &&
    readManagerConfig(deps.readConfig).planApproval === "advise"
  ) {
    return writePlanOpinionOutcome(
      home,
      meta,
      { ...i, normalized: i.normalized },
      deps,
    );
  }
  const { model, effort } = resolveExecModel(state?.epic?.slug, deps);
  const ts = deps.now().toISOString();
  let message: { kind: MessageKind; sha256: string } | undefined;
  const advisory = meta.prep?.advisory;
  const result: Core = { action: advisory ? "escalate" : i.action };
  if (!advisory && i.normalized && MESSAGE_ACTIONS.includes(i.action)) {
    const m = prepareMessage({
      decision: i.normalized,
      decisionId: id,
      stamp: meta.stamp,
      by: "manager",
      slug: meta.slug,
    });
    result.messagePath = path.join(dir, DECISION_FILES.message);
    deps.writeFile(result.messagePath, m.text);
    if (
      meta.pauseKey &&
      !readThread(home, meta.slug, meta.pauseKey).some(
        (t) => t.decisionId === id,
      )
    ) {
      appendThread(home, meta.slug, meta.pauseKey, {
        ts,
        from: "manager",
        decisionId: id,
        text: m.text,
      });
    }
    result.messageKind = m.kind;
    result.messageSha256 = m.sha256;
    message = { kind: m.kind, sha256: m.sha256 };
  } else {
    result.escalationPath = path.join(dir, DECISION_FILES.escalation);
    const text = advisory
      ? screenEscalationText({
          slug: meta.slug,
          kind: meta.kind,
          id,
          phase: state?.phase ?? "",
          failures: advisory.failures,
          redirectsSent: 0,
          advice: adviceFor(i, judge),
        })
      : escalationText(meta, i, state?.phase ?? "");
    deps.writeFile(result.escalationPath, text);
    openEscalation(
      home,
      {
        decisionId: id,
        slug: meta.slug,
        text,
        ...(state?.pr === undefined ? {} : { pr: state.pr }),
      },
      deps.now(),
    );
  }
  const base = logPayload({
    home,
    meta,
    i: advisory ? { ...i, action: "escalate" } : i,
    judge,
    raw,
    model,
    effort,
    message,
  });
  const payload = advisory
    ? {
        ...base,
        stoppedBy: "screen" as const,
        failedCheck: advisory.failures[0].failed,
      }
    : base;
  const logged = claimManagerLogKey(
    meta.slug,
    {
      ts,
      kind: "decision",
      repo: meta.repo,
      slug: meta.slug,
      ...(state?.epic ? { epic: state.epic.slug } : {}),
      key: `decision:${id}`,
      decision: payload,
    },
    { home },
  );
  if (logged) {
    deps.recordEvent("exec.review", {
      kind: meta.kind,
      action: result.action,
      packet_chars: meta.prep?.packetChars ?? 0,
      cost_usd: judge?.costUsd ?? 0,
      ms: judge?.ms ?? 0,
      verdict_returned: payload.verdictReturned,
    });
  }
  const conditions = message && i.normalized ? i.normalized.conditions : [];
  updateDecisionMeta(home, id, {
    state: "finished",
    result: { ...result, ...(conditions.length > 0 ? { conditions } : {}) },
  });
  return { decisionId: id, ...result, already: false };
}
