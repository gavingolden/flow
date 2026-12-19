/**
 * Finish for a first-questions opinion. A usable opinion on an unchanged round
 * becomes one `note` for the pipeline, with the line the owner reads under it.
 * Every other ending (no result, a malformed one, a round that moved on while
 * the call ran) leaves one owner line in the decision folder and no escalation
 * record: the owner answers in the pipeline's window, and the line reaches
 * them through the wake and the outbox.
 */

import * as path from "node:path";
import {
  DECISION_FILES,
  decisionDir,
  pauseStamp,
  updateDecisionMeta,
  writeOwnerLine,
  type DecisionMeta,
} from "./decision-store";
import { allPicks, blindRound } from "./exec-review-blind";
import { readOptional } from "./exec-review-docs";
import {
  compareOpinion,
  opinionBody,
  OPINION_WHY,
  parseOpinion,
  planOpinionBody,
  type Comparison,
  type Opinion,
} from "./exec-review-opinion";
import {
  logPayload,
  readJudgeRecord,
  type Interpretation,
} from "./exec-review-outcome";
import { screenedDocsUnchanged } from "./exec-review-recheck";
import { resolveExecModel, type ExecReviewDeps } from "./exec-review-shared";
import type { FinishResult } from "./exec-review-types";
import type { NormalizedDecision } from "./exec-review-envelope";
import { claimManagerLogKey } from "./manager-log";
import { prepareNote } from "./manager-message";
import { appendThread, readThread } from "./manager-thread";
import { readState, type PipelineState } from "./state";

const list = (ids: string[]) => ids.join(", ");

/** The line the owner reads once the pipeline has moved on without the opinion. */
function lateLine(
  slug: string,
  opinion: Opinion,
  state: PipelineState | null,
): string {
  const lead = `${slug} moved on before my opinion arrived`;
  const known = state?.interview ? allPicks(state.interview) : [];
  const theirs = new Map(known.map((q) => [q.id, q.pick ?? q.freeformPick]));
  const differs = opinion.picks
    .filter((p) => {
      const t = theirs.get(p.question);
      return t != null && t.toLowerCase() !== p.pick.toLowerCase();
    })
    .map((p) => `${p.question} (${p.pick}, not ${theirs.get(p.question)})`);
  if (differs.length > 0) {
    return `${lead}; I would have disagreed on ${differs.join(", ")} — tell it if you want to revisit`;
  }
  const allAgreed =
    opinion.picks.length > 0 &&
    opinion.picks.every((p) => {
      const t = theirs.get(p.question);
      return t != null && t.toLowerCase() === p.pick.toLowerCase();
    });
  return allAgreed
    ? `${lead}; I agreed with every pick`
    : `${lead}; my picks were ${opinion.picks.map((p) => `${p.question} ${p.pick}`).join(", ")} — tell it if you want to revisit`;
}

const sentLine = (slug: string, c: Comparison) =>
  `Sent ${slug} my opinion on its questions (${
    c.disagree.length > 0
      ? `disagree on ${list(c.disagree.map((d) => d.question))}`
      : c.agree.length > 0 &&
          c.noPipelinePick.length === 0 &&
          c.noOpinion.length === 0
        ? "agree on every pick"
        : `picks on ${list([...c.agree.map((a) => a.question), ...c.noPipelinePick.map((n) => n.question)])}`
  }); you answer in its window: flow attach ${slug}`;

export function writeOpinionOutcome(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): Omit<FinishResult, "started"> {
  const id = meta.id;
  const dir = decisionDir(home, id);
  const state = readState(meta.slug, deps.stateDir);
  const raw = readOptional(deps, path.join(dir, DECISION_FILES.verdict));
  const judge = readJudgeRecord(home, id, deps);
  const parsed = raw === null ? null : parseOpinion(raw);
  const current =
    state !== null &&
    pauseStamp(state) === meta.stamp &&
    screenedDocsUnchanged(meta, state, deps);
  const round = current ? blindRound(state.interview ?? "") : null;
  const ts = deps.now().toISOString();
  const { model, effort } = resolveExecModel(state?.epic?.slug, deps);

  let i: Interpretation;
  let message: { kind: "note"; sha256: string } | undefined;
  let ownerLine: string | undefined;
  let prep = meta.prep;
  let result: FinishResult["action"] = "no-verdict";
  let messagePath: string | undefined;
  if (parsed?.ok && round?.ok) {
    const c = compareOpinion(round.questions, parsed.opinion);
    const m = prepareNote({
      decisionId: id,
      stamp: meta.stamp,
      by: "manager",
      text: opinionBody(parsed.opinion, c),
      why: OPINION_WHY,
    });
    messagePath = path.join(dir, DECISION_FILES.message);
    deps.writeFile(messagePath, m.text);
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
    message = { kind: "note", sha256: m.sha256 };
    result = "note";
    i = {
      action: "note",
      normalized: null,
      reason: parsed.opinion.rationale,
      recommendation: "",
    };
    prep = {
      ...(meta.prep as NonNullable<DecisionMeta["prep"]>),
      ownerNote: sentLine(meta.slug, c),
      lateNote: lateLine(meta.slug, parsed.opinion, state),
    };
  } else if (parsed?.ok && !current) {
    ownerLine = lateLine(meta.slug, parsed.opinion, state);
    i = {
      action: "no-verdict",
      normalized: null,
      reason:
        "the round changed while the opinion was being formed, so it was not sent",
      recommendation: "",
    };
  } else {
    const why = parsed
      ? parsed.ok
        ? "the round's questions could not be read again"
        : `the opinion was malformed: ${parsed.reason}`
      : (judge?.note ??
        (judge?.timedOut
          ? "the call ran out of time before it returned an opinion"
          : "the call ended without returning an opinion"));
    if (current) {
      ownerLine = `${meta.slug}: the manager could not form an opinion (${why}); answer in its window: flow attach ${meta.slug}`;
    }
    i = {
      action: "no-verdict",
      normalized: null,
      reason: why,
      recommendation: "",
    };
  }
  if (ownerLine !== undefined) writeOwnerLine(home, id, ownerLine);

  const logged = claimManagerLogKey(
    meta.slug,
    {
      ts,
      kind: "decision",
      repo: meta.repo,
      slug: meta.slug,
      ...(state?.epic ? { epic: state.epic.slug } : {}),
      key: `decision:${id}`,
      decision: logPayload({
        home,
        meta,
        i,
        judge,
        raw,
        model,
        effort,
        message,
      }),
    },
    { home },
  );
  if (logged) {
    deps.recordEvent("exec.review", {
      kind: meta.kind,
      action: result,
      packet_chars: meta.prep?.packetChars ?? 0,
      cost_usd: judge?.costUsd ?? 0,
      ms: judge?.ms ?? 0,
      verdict_returned: raw !== null,
    });
  }
  const done = {
    action: result,
    ...(messagePath === undefined
      ? {}
      : {
          messagePath,
          messageKind: "note" as const,
          messageSha256: message?.sha256,
        }),
  };
  updateDecisionMeta(home, id, {
    state: "finished",
    ...(prep === meta.prep ? {} : { prep }),
    result: { ...done, opinion: true },
  });
  return { decisionId: id, ...done, already: false };
}

/** What the owner reads when a plan opinion note goes stale unsent: the conditions the owner's approve did not add. */
function planLateLine(slug: string, conditions: string[]): string {
  return conditions.length > 0
    ? `${slug} moved on before my opinion arrived, so if you approved it these conditions were not added: ${conditions.map((c, i) => `C${i + 1} ${c}`).join(", ")} — tell it if you want them`
    : `${slug} moved on before my opinion arrived; I would have approved its plan with no conditions`;
}

/** A plan approve under `manager.planApproval: advise`: the same approve verdict, prepared as a `note` that counts no commitment and carries its conditions for `flow-manager-msg adopt`. */
export function writePlanOpinionOutcome(
  home: string,
  meta: DecisionMeta,
  i: Interpretation & { normalized: NormalizedDecision },
  deps: ExecReviewDeps,
): Omit<FinishResult, "started"> {
  const id = meta.id;
  const dir = decisionDir(home, id);
  const state = readState(meta.slug, deps.stateDir);
  const raw = readOptional(deps, path.join(dir, DECISION_FILES.verdict));
  const judge = readJudgeRecord(home, id, deps);
  const ts = deps.now().toISOString();
  const { model, effort } = resolveExecModel(state?.epic?.slug, deps);
  const m = prepareNote({
    decisionId: id,
    stamp: meta.stamp,
    by: "manager",
    text: planOpinionBody(i.normalized),
    why: OPINION_WHY,
  });
  const messagePath = path.join(dir, DECISION_FILES.message);
  deps.writeFile(messagePath, m.text);
  if (
    meta.pauseKey &&
    !readThread(home, meta.slug, meta.pauseKey).some((t) => t.decisionId === id)
  ) {
    appendThread(home, meta.slug, meta.pauseKey, {
      ts,
      from: "manager",
      decisionId: id,
      text: m.text,
    });
  }
  const logged = claimManagerLogKey(
    meta.slug,
    {
      ts,
      kind: "decision",
      repo: meta.repo,
      slug: meta.slug,
      ...(state?.epic ? { epic: state.epic.slug } : {}),
      key: `decision:${id}`,
      decision: logPayload({
        home,
        meta,
        i: { ...i, action: "note", normalized: null },
        judge,
        raw,
        model,
        effort,
        message: { kind: "note", sha256: m.sha256 },
      }),
    },
    { home },
  );
  if (logged) {
    deps.recordEvent("exec.review", {
      kind: meta.kind,
      action: "note",
      packet_chars: meta.prep?.packetChars ?? 0,
      cost_usd: judge?.costUsd ?? 0,
      ms: judge?.ms ?? 0,
      verdict_returned: true,
    });
  }
  const conditions = i.normalized.conditions;
  const done = {
    action: "note" as const,
    messagePath,
    messageKind: "note" as const,
    messageSha256: m.sha256,
  };
  updateDecisionMeta(home, id, {
    state: "finished",
    prep: {
      ...(meta.prep as NonNullable<DecisionMeta["prep"]>),
      ownerNote: `Sent ${meta.slug} my opinion: I would approve its plan${conditions.length > 0 ? ` with ${conditions.length} condition${conditions.length === 1 ? "" : "s"}` : ""}; you approve in its window: flow attach ${meta.slug}`,
      lateNote: planLateLine(meta.slug, conditions),
    },
    result: {
      ...done,
      opinion: true,
      ...(conditions.length > 0 ? { conditions } : {}),
    },
  });
  return { decisionId: id, ...done, already: false };
}
