/**
 * The manager's blind opinion at a first-questions round: parse the judge's
 * reply, compare its picks with the pipeline's kept picks in code, and render
 * the note the pipeline shows the owner. Pure — no I/O.
 */

import type { RoundQuestion } from "./exec-review-blind";
import type { NormalizedDecision } from "./exec-review-envelope";
import { parseStructured } from "./structured-response";

export type OpinionPick = { question: string; pick: string; why: string };
export type Opinion = {
  goal: string;
  picks: OpinionPick[];
  missing: string[];
  rationale: string;
};

export type Comparison = {
  disagree: Array<{
    question: string;
    manager: string;
    pipeline: string;
    why: string;
  }>;
  noPipelinePick: Array<{ question: string; manager: string; why: string }>;
  agree: Array<{ question: string; pick: string }>;
  noOpinion: string[];
  ownerPicks: string[];
};

export const OPINION_WHY =
  "the manager's own opinion for the owner to weigh; it answers nothing and moves nothing";

const LETTER = /^(?:option\s+)?([a-z])\s*(?:[).:]|\s[—–-])?\s*$/i;
const LETTER_THEN_TEXT = /^(?:option\s+)?([a-z])\s*(?:[).:]|\s[—–-])\s+\S/i;

function normalizePick(raw: string): string {
  const t = raw.trim();
  const m = LETTER.exec(t) ?? LETTER_THEN_TEXT.exec(t);
  return m ? m[1].toLowerCase() : t;
}

function questionId(raw: unknown): string | null {
  const m = /^\s*Q?(\d+)\s*$/i.exec(String(raw ?? ""));
  return m ? `Q${m[1]}` : null;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const num = (id: string) => Number(id.slice(1));

export function parseOpinion(
  raw: string,
): { ok: true; opinion: Opinion } | { ok: false; reason: string } {
  const parsed = parseStructured(raw, {
    required: ["decision"],
    properties: { decision: { type: "string" } },
  });
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const o = parsed.value as Record<string, unknown>;
  if (o.decision !== "advise") {
    return {
      ok: false,
      reason: `decision "${oneLine(String(o.decision)).slice(0, 40)}" is not "advise"`,
    };
  }
  for (const key of ["goal", "rationale"] as const) {
    if (typeof o[key] !== "string" || o[key].trim() === "") {
      return { ok: false, reason: `"${key}" must be a non-empty string` };
    }
  }
  if (!Array.isArray(o.picks) || o.picks.length === 0) {
    return { ok: false, reason: `"picks" must list at least one pick` };
  }
  const picks: OpinionPick[] = [];
  for (const p of o.picks as unknown[]) {
    const r = (p ?? {}) as Record<string, unknown>;
    const id = questionId(r.question);
    if (id === null || typeof r.pick !== "string" || r.pick.trim() === "") {
      return { ok: false, reason: `each pick needs a question id and a pick` };
    }
    picks.push({
      question: id,
      pick: normalizePick(oneLine(r.pick)),
      why: typeof r.why === "string" ? oneLine(r.why) : "",
    });
  }
  if (
    o.missing !== undefined &&
    (!Array.isArray(o.missing) || o.missing.some((m) => typeof m !== "string"))
  ) {
    return { ok: false, reason: `"missing" must be an array of strings` };
  }
  return {
    ok: true,
    opinion: {
      goal: oneLine(o.goal as string),
      picks,
      missing: ((o.missing as string[] | undefined) ?? []).map(oneLine),
      rationale: oneLine(o.rationale as string),
    },
  };
}

const samePick = (a: string, b: string) => {
  const n = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\s.,;:!]+/g, " ")
      .trim();
  return n(a) === n(b);
};

export function compareOpinion(
  pipeline: RoundQuestion[],
  opinion: Opinion,
): Comparison {
  const c: Comparison = {
    disagree: [],
    noPipelinePick: [],
    agree: [],
    noOpinion: [],
    ownerPicks: [],
  };
  const byId = new Map(pipeline.map((q) => [q.id, q]));
  const seen = new Set<string>();
  for (const q of pipeline)
    if (/OWNER PICKS —/.test(q.text)) c.ownerPicks.push(q.id);
  for (const p of [...opinion.picks].sort(
    (a, b) => num(a.question) - num(b.question),
  )) {
    const q = byId.get(p.question);
    if (!q || seen.has(p.question)) continue;
    seen.add(p.question);
    const pipelinePick = q.pick ?? q.freeformPick;
    if (pipelinePick === null) {
      c.noPipelinePick.push({
        question: p.question,
        manager: p.pick,
        why: p.why,
      });
    } else if (samePick(pipelinePick, p.pick)) {
      c.agree.push({ question: p.question, pick: pipelinePick });
    } else {
      c.disagree.push({
        question: p.question,
        manager: p.pick,
        pipeline: pipelinePick,
        why: p.why,
      });
    }
  }
  c.noOpinion = pipeline.filter((q) => !seen.has(q.id)).map((q) => q.id);
  return c;
}

export function picksLine(opinion: Opinion, ownerPicks: string[] = []): string {
  const seen = new Set<string>();
  const parts = [...opinion.picks]
    .sort((a, b) => num(a.question) - num(b.question))
    .filter((p) => !seen.has(p.question) && seen.add(p.question))
    .map((p) => {
      const n = p.question.slice(1);
      const body = /^[a-z]$/.test(p.pick)
        ? `${n}${p.pick}`
        : `${n}: ${p.pick.replace(/;/g, ",")}`;
      return ownerPicks.includes(p.question)
        ? `${body} (type it yourself)`
        : body;
    });
  return `Manager's picks: ${parts.join("; ")}`;
}

export function opinionBody(opinion: Opinion, c: Comparison): string {
  const lines = [
    "### ❓ The manager's view",
    "",
    "**TLDR:** The manager's own picks for this round, made without seeing the pipeline's picks; nothing changes unless you type manager. It saw the same options and letters you see. It is the same kind of model as the pipeline, so treat agreement as weak evidence; disagreement is the signal.",
    `**Goal as the manager reads the request:** ${opinion.goal}`,
  ];
  if (c.disagree.length > 0) {
    lines.push("**Disagrees with the pipeline:**");
    for (const d of c.disagree) {
      lines.push(
        `- ${d.question}: manager ${d.manager}, pipeline ${d.pipeline}${d.why ? ` — ${d.why}` : ""}`,
      );
    }
  }
  if (c.noPipelinePick.length > 0) {
    lines.push("**The pipeline made no pick:**");
    for (const d of c.noPipelinePick) {
      lines.push(
        `- ${d.question}: manager ${d.manager}${d.why ? ` — ${d.why}` : ""}`,
      );
    }
  }
  if (c.agree.length > 0) {
    lines.push(
      `**Agrees:** ${c.agree.map((a) => `${a.question} (${a.pick})`).join(", ")}`,
    );
  }
  if (c.noOpinion.length > 0)
    lines.push(`**No opinion on:** ${c.noOpinion.join(", ")}`);
  if (opinion.missing.length > 0) {
    lines.push("**Questions it thinks are missing:**");
    for (const m of opinion.missing) lines.push(`- ${m}`);
  }
  lines.push(picksLine(opinion, c.ownerPicks));
  const allOwnerPicks =
    opinion.picks.length > 0 &&
    opinion.picks.every((p) => c.ownerPicks.includes(p.question));
  lines.push(
    allOwnerPicks
      ? "**Next action:** This pick stays with you (`manager` will not apply it) — reply with the option letter you want or your own words, as before."
      : "**Next action:** Reply manager to take its picks, 2b manager to set Q2 and take the rest, or answer as before; anything else keeps your own answers and the pipeline's defaults.",
  );
  return lines.join("\n");
}

/** The note a plan approve becomes under `manager.planApproval: advise`: what the manager would approve and on which conditions, never an approval. */
export function planOpinionBody(d: NormalizedDecision): string {
  const lead =
    "Manager's opinion — not the owner's reply. The manager would approve this plan";
  const conditions =
    d.conditions.length > 0
      ? ` with these conditions:\n${d.conditions.map((c, i) => `${i + 1}. ${c}`).join("\n")}`
      : " with no conditions.";
  return [
    `${lead}${conditions}`,
    ...(d.reason.trim() ? [`Its reason: ${oneLine(d.reason)}`] : []),
    "Nothing is approved until the owner types approve in this window; approve adds these conditions, approve without conditions adds none.",
  ].join("\n");
}
