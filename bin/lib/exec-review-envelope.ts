/**
 * The executive's decision envelope: parse the child's JSON, then normalize it
 * into the action the pipeline actually takes. Pure — no I/O.
 *
 * The model proposes; these rules dispose. An approval stands only at high
 * confidence, on a two-way door, with no one-way action named, an evidence
 * reference that resolves, and every settle item settled as a condition;
 * anything else becomes an escalation (plan, interview) or continues (wave).
 */

import { isClosedFormAnchor } from "./deliberate-prompt";
import { parseStructured } from "./structured-response";

export const PIPELINE_ERROR_TYPES = [
  "mis-gated-step",
  "undeclared-deviation",
  "missing-condition",
  "unevidenced-claim",
  "guessed-answer",
] as const;

export type ExecEnvelope = {
  decision:
    | "approve"
    | "redirect"
    | "answer"
    | "ask"
    | "continue"
    | "reorder"
    | "propose"
    | "escalate";
  doorType: "two-way" | "one-way";
  confidence: "high" | "medium" | "low";
  rationale: string;
  evidence: string[];
  points: string[];
  answer?: string;
  question?: string;
  settled?: Array<{ item: string; how: "condition" | "escalate" }>;
  pipelineErrors?: Array<{
    type: (typeof PIPELINE_ERROR_TYPES)[number];
    detail: string;
    fixClearAndReversible: boolean;
  }>;
  debateReply?: boolean;
  notes: string[];
  recommendation: string;
  undo: string;
  oneWayActions?: string[];
  order?: string[];
  proposal?: {
    kind: "defer" | "cut" | "add" | "goal";
    featureId?: string;
    text: string;
  };
};

const DECISIONS = {
  plan: ["approve", "redirect", "ask", "escalate"],
  interview: ["answer", "ask", "redirect", "escalate"],
  wave: ["continue", "reorder", "propose", "escalate"],
} as const;

type R<T> = { ok: true; value: T } | { ok: false; reason: string };

function str(v: unknown, key: string, required = false): R<string> {
  if (v === undefined || v === null) {
    return required
      ? { ok: false, reason: `"${key}" is required` }
      : { ok: true, value: "" };
  }
  if (typeof v !== "string") {
    return { ok: false, reason: `"${key}" must be a string` };
  }
  if (required && v.trim() === "") {
    return { ok: false, reason: `"${key}" must be non-empty` };
  }
  return { ok: true, value: v };
}

function strList(v: unknown, key: string): R<string[]> {
  if (v === undefined || v === null) return { ok: true, value: [] };
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
    return { ok: false, reason: `"${key}" must be an array of strings` };
  }
  return { ok: true, value: v as string[] };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parseEnvelope(
  raw: string,
  kind: "plan" | "interview" | "wave",
): { ok: true; envelope: ExecEnvelope } | { ok: false; reason: string } {
  const parsed = parseStructured(raw, {
    required: ["decision"],
    properties: { decision: { type: "string" } },
  });
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const o = parsed.value as Record<string, unknown>;

  const allowed: readonly string[] = DECISIONS[kind];
  if (!allowed.includes(o.decision as string)) {
    return {
      ok: false,
      reason: `decision "${String(o.decision)}" is not valid for a ${kind} review (expected ${allowed.join("|")})`,
    };
  }
  if (o.doorType !== "two-way" && o.doorType !== "one-way") {
    return { ok: false, reason: `"doorType" must be two-way|one-way` };
  }
  if (
    o.confidence !== "high" &&
    o.confidence !== "medium" &&
    o.confidence !== "low"
  ) {
    return { ok: false, reason: `"confidence" must be high|medium|low` };
  }
  const rationale = str(o.rationale, "rationale", true);
  if (!rationale.ok) return rationale;
  const evidence = strList(o.evidence, "evidence");
  if (!evidence.ok) return evidence;
  const notes = strList(o.notes, "notes");
  if (!notes.ok) return notes;
  const recommendation = str(o.recommendation, "recommendation");
  if (!recommendation.ok) return recommendation;
  const undo = str(o.undo, "undo");
  if (!undo.ok) return undo;
  const oneWay = strList(o.oneWayActions, "oneWayActions");
  if (!oneWay.ok) return oneWay;
  const order = strList(o.order, "order");
  if (!order.ok) return order;

  const points = strList(o.points, "points");
  if (!points.ok) return points;
  if (o.decision === "redirect" && points.value.length === 0) {
    return { ok: false, reason: `a redirect needs at least one point` };
  }
  const answer = str(o.answer, "answer", o.decision === "answer");
  if (!answer.ok) return answer;
  const question = str(o.question, "question", o.decision === "ask");
  if (!question.ok) return question;
  if (o.debateReply !== undefined && typeof o.debateReply !== "boolean") {
    return { ok: false, reason: `"debateReply" must be a boolean` };
  }

  let settled: ExecEnvelope["settled"];
  if (o.settled !== undefined && o.settled !== null) {
    if (!Array.isArray(o.settled)) {
      return { ok: false, reason: `"settled" must be an array` };
    }
    settled = [];
    for (const [i, x] of o.settled.entries()) {
      if (
        !isObj(x) ||
        typeof x.item !== "string" ||
        (x.how !== "condition" && x.how !== "escalate")
      ) {
        return {
          ok: false,
          reason: `settled[${i}] needs a string item and how condition|escalate`,
        };
      }
      settled.push({ item: x.item, how: x.how });
    }
  }

  let pipelineErrors: ExecEnvelope["pipelineErrors"];
  if (o.pipelineErrors !== undefined && o.pipelineErrors !== null) {
    if (!Array.isArray(o.pipelineErrors)) {
      return { ok: false, reason: `"pipelineErrors" must be an array` };
    }
    pipelineErrors = [];
    for (const [i, x] of o.pipelineErrors.entries()) {
      if (
        !isObj(x) ||
        !(PIPELINE_ERROR_TYPES as readonly unknown[]).includes(x.type) ||
        typeof x.fixClearAndReversible !== "boolean"
      ) {
        return {
          ok: false,
          reason: `pipelineErrors[${i}] needs a type from ${PIPELINE_ERROR_TYPES.join("|")} and a boolean fixClearAndReversible`,
        };
      }
      pipelineErrors.push({
        type: x.type as (typeof PIPELINE_ERROR_TYPES)[number],
        detail: typeof x.detail === "string" ? x.detail : "",
        fixClearAndReversible: x.fixClearAndReversible,
      });
    }
  }

  let proposal: ExecEnvelope["proposal"];
  if (o.proposal !== undefined && o.proposal !== null) {
    const p = o.proposal;
    if (
      !isObj(p) ||
      !["defer", "cut", "add", "goal"].includes(p.kind as string) ||
      typeof p.text !== "string" ||
      p.text.trim() === ""
    ) {
      return {
        ok: false,
        reason: `"proposal" needs kind defer|cut|add|goal and non-empty text`,
      };
    }
    proposal = {
      kind: p.kind as "defer" | "cut" | "add" | "goal",
      text: p.text,
      ...(typeof p.featureId === "string" ? { featureId: p.featureId } : {}),
    };
  }

  return {
    ok: true,
    envelope: {
      decision: o.decision as ExecEnvelope["decision"],
      doorType: o.doorType,
      confidence: o.confidence,
      rationale: rationale.value,
      evidence: evidence.value,
      points: points.value,
      ...(answer.value ? { answer: answer.value } : {}),
      ...(question.value ? { question: question.value } : {}),
      ...(settled ? { settled } : {}),
      ...(pipelineErrors ? { pipelineErrors } : {}),
      ...(o.debateReply === true ? { debateReply: true } : {}),
      notes: notes.value,
      recommendation: recommendation.value,
      undo: undo.value,
      ...(oneWay.value.length > 0 ? { oneWayActions: oneWay.value } : {}),
      ...(order.value.length > 0 ? { order: order.value } : {}),
      ...(proposal ? { proposal } : {}),
    },
  };
}

function mayAct(env: ExecEnvelope): boolean {
  return (
    env.confidence === "high" &&
    env.doorType === "two-way" &&
    (env.oneWayActions ?? []).length === 0 &&
    env.evidence.some(isClosedFormAnchor)
  );
}

export type NormalizedDecision = {
  action: "approve" | "redirect" | "answer" | "ask" | "escalate";
  conditions: string[];
  points: string[];
  text?: string;
  reason: string;
  recommendation: string;
  demotedFrom?: "approve" | "ask";
  errorTypes: string[];
  debateReply: boolean;
};

export function normalizeDecision(
  env: ExecEnvelope,
  ctx: {
    kind: "plan" | "interview";
    settle: string[];
    finalExchange: boolean;
    anchorResolves: (evidence: string[]) => boolean;
  },
): NormalizedDecision {
  const errors = env.pipelineErrors ?? [];
  const out: NormalizedDecision = {
    action: env.decision as NormalizedDecision["action"],
    conditions: [],
    points: env.points,
    reason: env.rationale,
    recommendation: env.recommendation,
    errorTypes: errors.map((e) => e.type),
    debateReply: env.debateReply === true,
  };
  if (env.decision === "answer") out.text = env.answer;
  if (env.decision === "ask") out.text = env.question;

  if (errors.some((e) => !e.fixClearAndReversible)) {
    return { ...out, action: "escalate" };
  }
  if (env.decision === "approve") {
    const conditioned = new Set(
      (env.settled ?? [])
        .filter((s) => s.how === "condition")
        .map((s) => s.item.trim()),
    );
    const standing =
      env.confidence === "high" &&
      env.doorType === "two-way" &&
      (env.oneWayActions ?? []).length === 0 &&
      ctx.anchorResolves(env.evidence) &&
      ctx.settle.every((item) => conditioned.has(item.trim())) &&
      (ctx.settle.length === 0 || env.points.length > 0);
    if (!standing)
      return { ...out, action: "escalate", demotedFrom: "approve" };
    return { ...out, conditions: env.points, points: [] };
  }
  if (env.decision === "ask" && ctx.finalExchange) {
    return { ...out, action: "escalate", demotedFrom: "ask" };
  }
  return out;
}

export function normalizeWave(
  env: ExecEnvelope,
  ctx: { unstartedIds: string[] },
): {
  action: "continue" | "reorder" | "propose" | "escalate";
  order?: string[];
  notes: string[];
  demotions: string[];
} {
  const notes = [...env.notes];
  const demotions: string[] = [];
  switch (env.decision) {
    case "reorder": {
      if (!mayAct(env)) {
        demotions.push("reorder: not high-confidence two-way with evidence");
        if (env.order)
          notes.push(`proposed order (not applied): ${env.order.join(", ")}`);
        return { action: "continue", notes, demotions };
      }
      const order = env.order ?? [];
      const a = [...order].sort();
      const b = [...ctx.unstartedIds].sort();
      const permutation =
        a.length === b.length && a.every((id, i) => id === b[i]);
      if (!permutation) {
        demotions.push(
          "reorder: order is not a permutation of the unstarted features",
        );
        return { action: "escalate", notes, demotions };
      }
      return { action: "reorder", order, notes, demotions };
    }
    case "propose":
      if (!env.proposal) {
        demotions.push("propose: no proposal given");
        return { action: "escalate", notes, demotions };
      }
      return { action: "propose", notes, demotions };
    case "escalate":
      return { action: "escalate", notes, demotions };
    default:
      return { action: "continue", notes, demotions };
  }
}
