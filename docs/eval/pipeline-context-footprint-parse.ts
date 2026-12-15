// Pure parsing for docs/eval/pipeline-context-footprint.ts: one pipeline
// transcript in, one Footprint out. No file access, no top-level side effects.
// Sessions are detected with isSupervisorSession and skill loads / compactions
// are counted the way supervisor-skill-payload-parse.ts's analyzeSession counts
// them, so the two scripts report one number for one transcript.
import { isSupervisorSession } from "./supervisor-turns";
import {
  type Compaction,
  type Footprint,
  type GrowthSource,
  ctxOf,
  firstRequestTools,
  size,
  skillBase,
  toolSource,
  zero,
} from "./pipeline-context-footprint-model";

export {
  GROWTH_SOURCES,
  compactionsUnder,
  firstRequestTools,
  freshStartSaving,
} from "./pipeline-context-footprint-model";
export type {
  Compaction,
  Footprint,
  GrowthSource,
} from "./pipeline-context-footprint-model";

type Request = {
  id: string;
  ctx: number;
  /** cache_read_input_tokens of the request. */
  read: number;
  out: number;
  stop: string | null;
  bytes: Partial<Record<GrowthSource, number>>;
  reset: boolean;
  after?: Compaction;
};

const REVIEW_SKILL = "flow-pr-review";

export function analyzeFootprint(lines: string[]): Footprint | null {
  if (!isSupervisorSession(lines)) return null;
  const all: Request[] = [];
  const byId = new Map<string, Request>();
  const tools = new Map<string, { name: string; path: string }>();
  const loads: { skill: string; req: Request }[] = [];
  const compactions: Compaction[] = [];
  let bytes: Request["bytes"] = {};
  let reset = true;
  let model = "";
  let version = "";
  let awaiting: Compaction | null = null;
  const add = (src: GrowthSource, n: number) => {
    bytes[src] = (bytes[src] ?? 0) + n;
  };
  for (const l of lines) {
    let j: any;
    try {
      j = JSON.parse(l);
    } catch {
      continue;
    }
    version ||= typeof j?.version === "string" ? j.version : "";
    if (!j || j.isSidechain) continue;
    if (j.type === "system" && j.subtype === "compact_boundary") {
      const cm = j.compactMetadata ?? {};
      const c: Compaction = {
        preTokens: cm.preTokens ?? 0,
        reportedPostTokens: cm.postTokens ?? null,
        nextRequestTokens: null,
        restored: [],
        at: j.timestamp ?? null,
      };
      compactions.push(c);
      awaiting = c;
      bytes = {};
      reset = true;
    } else if (j.type === "attachment") {
      const a = j.attachment ?? {};
      if (a.type === "invoked_skills" && awaiting && !awaiting.restored.length)
        awaiting.restored = (a.skills ?? []).map((s: any) => ({
          skill: skillBase(String(s.name)),
          chars: String(s.content ?? "").length,
        }));
      else if (a.type !== "prompt_snapshot") add("harness-notice", size(a));
    } else if (j.type === "user") {
      const c = j.message?.content;
      if (typeof c === "string") add("user-text", c.length);
      for (const b of Array.isArray(c) ? c : []) {
        if (b?.type === "tool_result")
          add(
            toolSource(tools.get(b.tool_use_id)) as GrowthSource,
            size(b.content),
          );
        else if (b?.type === "text")
          add(
            /Base directory for this skill/.test(String(b.text).slice(0, 400))
              ? "skill-body"
              : "user-text",
            String(b.text).length,
          );
        else add("other", size(b));
      }
    } else if (j.type === "assistant" && j.message?.model !== "<synthetic>") {
      const m = j.message ?? {};
      model ||= m.model ?? "";
      const id = String(m.id ?? j.uuid ?? l);
      let req = byId.get(id);
      if (!req) {
        req = { id, ctx: 0, read: 0, out: 0, stop: null, bytes, reset };
        if (awaiting) req.after = awaiting;
        awaiting = null;
        byId.set(id, req);
        all.push(req);
        bytes = {};
        reset = false;
      }
      if (m.usage) {
        const ctx = ctxOf(m.usage);
        if (ctx) req.read = m.usage.cache_read_input_tokens || 0;
        req.ctx = ctx || req.ctx;
        req.out = Math.max(req.out, m.usage.output_tokens ?? 0);
      }
      if (m.stop_reason) req.stop = m.stop_reason;
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b?.type !== "tool_use") continue;
        const path = String(b.input?.file_path ?? "");
        tools.set(b.id, { name: b.name, path });
        if (b.name === "Skill")
          loads.push({ skill: skillBase(String(b.input?.skill)), req });
      }
    }
  }
  // A zero-usage (aborted or errored) entry still consumed the bytes, reset
  // and compaction marker that preceded it; hand them to the next real request.
  const reqs: Request[] = [];
  let carry: Pick<Request, "bytes" | "reset" | "after"> | null = null;
  for (const r of all) {
    if (r.ctx === 0) {
      carry ??= { bytes: {}, reset: false };
      for (const [k, v] of Object.entries(r.bytes))
        carry.bytes[k as GrowthSource] =
          (carry.bytes[k as GrowthSource] ?? 0) + v;
      carry.reset ||= r.reset;
      carry.after ??= r.after;
      continue;
    }
    if (carry) {
      for (const [k, v] of Object.entries(carry.bytes))
        r.bytes[k as GrowthSource] = (r.bytes[k as GrowthSource] ?? 0) + v;
      r.reset ||= carry.reset;
      if (!r.after && carry.after) r.after = carry.after;
      carry = null;
    }
    reqs.push(r);
  }
  if (!reqs.length) return null;
  const next = (r: Request) => reqs[reqs.indexOf(r) + 1];
  for (const c of compactions) {
    const first = reqs.find((r) => r.after === c);
    c.nextRequestTokens = first?.ctx ?? null;
  }
  const attribute = (lo: number, hi: number) => {
    const g = zero();
    for (let k = Math.max(lo, 1); k < hi; k++) {
      const r = reqs[k];
      if (r.reset) continue;
      const delta = r.ctx - reqs[k - 1].ctx;
      const prevOut = Math.min(reqs[k - 1].out, Math.max(delta, 0));
      g["assistant-output"] += prevOut;
      const rest = delta - prevOut;
      const total = Object.values(r.bytes).reduce((a, b) => a + b, 0);
      if (total <= 0) g.other += rest;
      else
        for (const [s, n] of Object.entries(r.bytes))
          g[s as GrowthSource] += (rest * n) / total;
    }
    return g;
  };
  const fp = reqs.findIndex((r) => r.stop === "end_turn");
  let offset = 0;
  let uncompacted = 0;
  for (const r of reqs) {
    if (r.after) offset += Math.max(0, r.after.preTokens - r.ctx);
    uncompacted = Math.max(uncompacted, r.ctx + offset);
  }
  const skillLoads = loads.flatMap(({ skill, req }) => {
    const n = next(req);
    return req.ctx > 0 && n ? [{ skill, tokens: n.ctx - req.ctx }] : [];
  });
  const review = loads.find((x) => x.skill === REVIEW_SKILL && x.req.ctx > 0);
  const at = review ? reqs.indexOf(review.req) : -1;
  return {
    model,
    version,
    requests: reqs.length,
    firstTurnTokens: reqs[0].ctx,
    firstPauseTokens: fp >= 0 ? reqs[fp].ctx + reqs[fp].out : null,
    peakTokens: Math.max(...reqs.map((r) => r.ctx)),
    uncompactedPeakTokens: uncompacted,
    growthToFirstPause: fp >= 0 ? attribute(1, fp + 1) : zero(),
    growthTotal: attribute(1, reqs.length),
    skillLoads,
    reviewLoad:
      review && at >= 0 && reqs[at + 1]
        ? {
            contextTokens: reqs[at].ctx,
            requestsAfter: reqs.length - at - 1,
            skillTokens: reqs[at + 1].ctx - reqs[at].ctx,
            cachedTokensAfter: reqs
              .slice(at + 1)
              .reduce((a, r) => a + r.read, 0),
            contextsAfter: reqs.slice(at + 1).map((r) => r.ctx),
          }
        : null,
    compactions,
    firstRequestTools: firstRequestTools(lines),
  };
}
