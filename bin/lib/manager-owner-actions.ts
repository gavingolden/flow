/**
 * The three owner-driven actions of `flow-manager-ctl`: `owner-reply`, `note`
 * and `reverse`. Each prepares one message and logs it; none sends. The text
 * that reaches the pipeline is the owner's line or a standing record's text,
 * copied here by code, never written by the model.
 */

import { pauseStamp, readDecisionMeta } from "./decision-store";
import {
  escalationAnswered,
  names,
  readOwnerWords,
} from "./manager-owner-words";
import type { OpenEscalation } from "./manager-owner-words";
import { splitEscalations } from "./manager-escalations";
import {
  appendManagerLog,
  claimManagerLogKey,
  readManagerLog,
} from "./manager-log";
import {
  prepareNote,
  prepareOwnerMessage,
  type MessageKind,
} from "./manager-message";
import { kindLegal } from "./manager-message-phases";
import {
  fail,
  newDecisionId,
  recordPrepared,
  type ActionDeps,
  type Result,
} from "./manager-owner-prepare";
import { activeRecords, readStandingRecords } from "./manager-standing";
import { readState, type PipelineState } from "./state";

type OwnerKind = "approve" | "redirect" | "answer" | "cancel";

function whatToType(open: OpenEscalation[]): string {
  return open
    .map((e) => {
      const ref = e.pr === undefined ? e.slug : `#${e.pr}`;
      return `- ${e.slug}${e.pr === undefined ? "" : ` (#${e.pr})`}: type "ok ${ref}" to approve it, or name it in your answer`;
    })
    .join("\n");
}

const WHY_NONE: Record<string, string> = {
  question: "your last line was a question, so it answers nothing",
  "no-open": "no escalation is open",
  "names-none-of-several": "your last line names none of the open escalations",
  "names-several":
    "your last line names more than one open escalation (<slugs>), so it is not clear which one it answers; name only one",
  "not-shown-before":
    "your last line was typed before the escalation was shown to you",
};

function stateLegal(state: PipelineState, kind: MessageKind): Result | null {
  return kindLegal(kind, "owner", state.phase)
    ? null
    : fail(
        "kind-not-legal",
        `a ${kind} cannot be sent to ${state.slug} while it is at ${state.phase}`,
      );
}

export function ownerReply(
  home: string,
  a: { kind: OwnerKind },
  deps: ActionDeps,
): Result {
  const line = readOwnerWords(home).at(-1);
  if (line === undefined) {
    return fail("no-owner-line", "there is no line from you on record yet");
  }
  const { live } = splitEscalations(home, deps.stateDir);
  const mine = live.filter((r) => deps.slugInScope(r.slug as string));
  const open: OpenEscalation[] = mine.map((r) => ({
    id: r.id,
    slug: r.slug as string,
    ...(r.pr === undefined ? {} : { pr: r.pr }),
    ...(r.shownAt === undefined ? {} : { shownAt: r.shownAt }),
  }));
  const answered = escalationAnswered(line, open);
  if ("none" in answered) {
    const list = open.length > 0 ? `\nOpen:\n${whatToType(open)}` : "";
    return fail(
      answered.none,
      `nothing was prepared: ${WHY_NONE[answered.none]?.replace("<slugs>", (answered.named ?? []).join(", "))}.${list}`,
    );
  }
  const esc = mine.find((r) => r.id === answered.id) as (typeof mine)[number];
  const slug = esc.slug as string;
  const state = readState(slug, deps.stateDir);
  if (state === null)
    return fail("state-unreadable", `${slug} has no readable state`);
  const illegal = stateLegal(state, a.kind);
  if (illegal) return illegal;
  const logged = readManagerLog({ slug }, home);
  const again = logged.find(
    (e) =>
      e.kind === "decision" &&
      e.decision?.by === "owner" &&
      e.decision.ownerPromptId === line.id &&
      e.decision.action === a.kind,
  );
  if (again?.decision) {
    return { ok: true, decisionId: again.decision.decisionId, slug };
  }
  const decisionId = newDecisionId();
  const origin = logged.find(
    (e) => e.kind === "decision" && e.decision?.decisionId === esc.decisionId,
  )?.decision;
  recordPrepared(home, {
    deps,
    state,
    decisionId,
    prepared: prepareOwnerMessage({
      kind: a.kind,
      decisionId,
      stamp: pauseStamp(state),
      ownerLine: line.text,
      why: `the owner answered the escalation for ${slug}`,
    }),
    by: "owner",
    origin: "owner-reply",
    reason: `the owner chose ${a.kind} on the escalation ${esc.id}`,
    ownerPromptId: line.id,
    oneWay: origin?.oneWay,
  });
  const hits = [
    ...(origin?.oneWay.words.map((w) => `word "${w.pattern}" (${w.where})`) ??
      []),
    ...(origin?.oneWay.paths.map((p) => `path ${p}`) ?? []),
  ];
  for (const hit of hits) {
    appendManagerLog(
      {
        ts: deps.now.toISOString(),
        kind: "one-way-disposition",
        repo: deps.repo,
        slug,
        decisionId: esc.decisionId,
        reason: `${hit}: the owner chose ${a.kind}`,
      },
      { home },
    );
  }
  return { ok: true, decisionId, slug };
}

export function prepareNoteFor(
  home: string,
  a: { slug: string; standingId?: string; promptId?: string },
  deps: ActionDeps,
): Result {
  if ((a.standingId === undefined) === (a.promptId === undefined)) {
    return fail(
      "one-id",
      "give exactly one of --standing <id> or --prompt <id>",
    );
  }
  if (!deps.slugInScope(a.slug)) {
    return fail("out-of-scope", `${a.slug} is not in this window's scope`);
  }
  const state = readState(a.slug, deps.stateDir);
  if (state === null)
    return fail("state-unreadable", `${a.slug} has no readable state`);
  let text: string;
  let ownerPromptId: string;
  let source: string;
  if (a.standingId !== undefined) {
    const rec = activeRecords(readStandingRecords(home)).find(
      (r) =>
        r.id === a.standingId &&
        r.kind !== "escalation" &&
        (r.slug === undefined || r.slug === a.slug),
    );
    if (!rec) {
      return fail(
        "no-record",
        `no active standing record ${a.standingId} applies to ${a.slug}`,
      );
    }
    ({ text, ownerPromptId } = rec);
    source = `standing record ${rec.id}`;
  } else {
    const w = readOwnerWords(home).find((x) => x.id === a.promptId);
    if (!w) return fail("no-prompt", `no owner prompt ${a.promptId} on record`);
    text = w.text;
    ownerPromptId = w.id;
    source = `your line ${w.id}`;
  }
  const decisionId = newDecisionId();
  const by = a.standingId === undefined ? "owner" : "manager";
  recordPrepared(home, {
    deps,
    state,
    decisionId,
    prepared: prepareNote({ decisionId, stamp: pauseStamp(state), by, text }),
    by,
    origin: "note",
    reason: `a note carrying ${source}, copied word for word`,
    ownerPromptId,
  });
  return { ok: true, decisionId, slug: a.slug };
}

export function reverseDecision(
  home: string,
  a: { decisionId: string; kind: "redirect" | "cancel" },
  deps: ActionDeps,
): Result {
  const meta = readDecisionMeta(home, a.decisionId);
  if (meta === null)
    return fail("unknown-decision", `no decision ${a.decisionId}`);
  const slug = meta.slug;
  if (!deps.slugInScope(slug)) {
    return fail("out-of-scope", `${slug} is not in this window's scope`);
  }
  const state = readState(slug, deps.stateDir);
  if (state === null)
    return fail("state-unreadable", `${slug} has no readable state`);
  const line = readOwnerWords(home).at(-1);
  const named =
    line !== undefined &&
    !line.text.includes("?") &&
    (names(line.text, slug) ||
      (state.pr !== undefined && names(line.text, `#${state.pr}`)));
  if (!named || line === undefined) {
    return fail(
      "owner-line-missing",
      `nothing was prepared: your last line must name ${slug}${state.pr === undefined ? "" : ` (or #${state.pr})`} and not be a question`,
    );
  }
  const illegal = stateLegal(state, a.kind);
  if (illegal) return illegal;
  const logged = readManagerLog({ slug }, home);
  if (
    !logged.some(
      (e) =>
        e.kind === "manager-send" &&
        e.decisionId === a.decisionId &&
        e.by === "manager",
    )
  ) {
    return fail(
      "decision-not-sent",
      `decision ${a.decisionId} was never sent by the manager, so there is nothing to reverse`,
    );
  }
  const earlier = logged.find(
    (e) =>
      e.kind === "decision" &&
      e.decision?.by === "owner" &&
      e.decision.origin === "reverse" &&
      e.decision.ownerPromptId === line.id &&
      e.decision.action === a.kind,
  );
  if (earlier?.decision) {
    return { ok: true, decisionId: earlier.decision.decisionId, slug };
  }
  claimManagerLogKey(
    slug,
    {
      ts: deps.now.toISOString(),
      kind: "decision-reversed",
      repo: deps.repo,
      slug,
      decisionId: a.decisionId,
      reason: `the owner reversed it with a ${a.kind}`,
      key: `reverse:${a.decisionId}`,
    },
    { home },
  );
  const decisionId = newDecisionId();
  recordPrepared(home, {
    deps,
    state,
    decisionId,
    prepared: prepareOwnerMessage({
      kind: a.kind,
      decisionId,
      stamp: pauseStamp(state),
      ownerLine: line.text,
      why: `the owner reversed decision ${a.decisionId}`,
    }),
    by: "owner",
    origin: "reverse",
    reason: `the owner reversed decision ${a.decisionId} with a ${a.kind}`,
    ownerPromptId: line.id,
  });
  return { ok: true, decisionId, slug };
}
