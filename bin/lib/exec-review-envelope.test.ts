import { describe, expect, it } from "vitest";
import {
  normalizeDecision,
  normalizeWave,
  parseEnvelope,
  PIPELINE_ERROR_TYPES,
  type ExecEnvelope,
} from "./exec-review-envelope";

const env = (over: Partial<ExecEnvelope> = {}): ExecEnvelope => ({
  decision: "approve",
  doorType: "two-way",
  confidence: "high",
  rationale: "r",
  evidence: ["bin/lib/state.ts:10"],
  points: [],
  notes: [],
  recommendation: "",
  undo: "u",
  ...over,
});

const norm = (
  e: ExecEnvelope,
  over: Partial<Parameters<typeof normalizeDecision>[1]> = {},
) =>
  normalizeDecision(e, {
    kind: "plan",
    settle: [],
    finalExchange: false,
    anchorResolves: () => true,
    ...over,
  });

describe("parseEnvelope", () => {
  const good = {
    decision: "approve",
    doorType: "two-way",
    confidence: "high",
    rationale: "because",
    evidence: ["a/b.ts:1"],
  };
  const parse = (o: object, kind: "plan" | "interview" | "wave" = "plan") =>
    parseEnvelope(JSON.stringify({ ...good, ...o }), kind);

  it("parses a fenced JSON object with defaults filled in", () => {
    const r = parseEnvelope(
      "text\n```json\n" + JSON.stringify(good) + "\n```",
      "plan",
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.envelope.points).toEqual([]);
      expect(r.envelope.notes).toEqual([]);
      expect(r.envelope.undo).toBe("");
    }
  });

  it("accepts each legal decision per kind and rejects the others", () => {
    const legal = {
      plan: ["approve", "redirect", "ask", "escalate"],
      interview: ["answer", "ask", "redirect", "escalate"],
      wave: ["continue", "reorder", "propose", "escalate"],
    } as const;
    const all = [
      "approve",
      "redirect",
      "answer",
      "ask",
      "escalate",
      "continue",
      "reorder",
      "propose",
      "challenge",
      "defer",
    ];
    for (const kind of ["plan", "interview", "wave"] as const) {
      for (const decision of all) {
        const r = parse(
          {
            decision,
            points: ["p"],
            answer: "a",
            question: "q",
            proposal: { kind: "cut", text: "t" },
          },
          kind,
        );
        expect(r.ok, `${kind}/${decision}`).toBe(
          (legal[kind] as readonly string[]).includes(decision),
        );
      }
    }
  });

  it("rejects missing, wrong-typed, or out-of-enum fields", () => {
    expect(parseEnvelope("no json here", "plan")).toMatchObject({ ok: false });
    expect(parse({ confidence: "sure" })).toMatchObject({ ok: false });
    expect(parse({ doorType: undefined })).toMatchObject({ ok: false });
    expect(parse({ rationale: "" })).toMatchObject({ ok: false });
    expect(parse({ evidence: "x" })).toMatchObject({ ok: false });
    expect(parse({ points: "x" })).toMatchObject({ ok: false });
    expect(parse({ settled: [{ item: "i", how: "maybe" }] })).toMatchObject({
      ok: false,
    });
    expect(parse({ debateReply: "yes" })).toMatchObject({ ok: false });
    expect(
      parse({ proposal: { kind: "nope", text: "t" } }, "wave"),
    ).toMatchObject({ ok: false });
  });

  it("rejects a redirect with no point and an answer or ask with no text", () => {
    expect(parse({ decision: "redirect" })).toMatchObject({ ok: false });
    expect(parse({ decision: "redirect", points: [] })).toMatchObject({
      ok: false,
    });
    expect(parse({ decision: "redirect", points: ["fix it"] }).ok).toBe(true);
    expect(parse({ decision: "answer" }, "interview")).toMatchObject({
      ok: false,
    });
    expect(parse({ decision: "ask" }, "interview")).toMatchObject({
      ok: false,
    });
  });

  it("rejects an unknown pipeline-error type and keeps a known one", () => {
    const err = (type: string) => ({
      pipelineErrors: [{ type, detail: "d", fixClearAndReversible: true }],
    });
    expect(parse(err("made-up"))).toMatchObject({ ok: false });
    for (const t of PIPELINE_ERROR_TYPES) expect(parse(err(t)).ok).toBe(true);
    const r = parse(err("guessed-answer"));
    expect(r.ok && r.envelope.pipelineErrors?.[0].type).toBe("guessed-answer");
  });
});

describe("normalizeDecision", () => {
  const settled = [{ item: "Q1 lacks confidence", how: "condition" as const }];

  it("lets an approve stand when every condition of the bar holds", () => {
    const n = norm(env({ points: ["keep it small"] }));
    expect(n).toMatchObject({
      action: "approve",
      conditions: ["keep it small"],
    });
    expect(n.demotedFrom).toBeUndefined();
  });

  it.each([
    ["confidence", { confidence: "medium" as const }, {}],
    ["a one-way door", { doorType: "one-way" as const }, {}],
    ["a named one-way action", { oneWayActions: ["db reset"] }, {}],
    ["unresolved evidence", {}, { anchorResolves: () => false }],
    ["an unsettled item", {}, { settle: ["Q1 lacks confidence"] }],
  ])("demotes an approve for %s, keeping the reason", (_n, over, ctx) => {
    const n = norm(env({ rationale: "judge reason", ...over }), ctx);
    expect(n).toMatchObject({
      action: "escalate",
      demotedFrom: "approve",
      reason: "judge reason",
    });
  });

  it("lets an approve that settles every item as a condition stand with its conditions", () => {
    const n = norm(env({ settled, points: ["confirm Q1 before merge"] }), {
      settle: ["Q1 lacks confidence"],
    });
    expect(n).toMatchObject({
      action: "approve",
      conditions: ["confirm Q1 before merge"],
    });
  });

  it("demotes an approve whose item was settled by escalating, or with no condition text", () => {
    const ctx = { settle: ["Q1 lacks confidence"] };
    expect(
      norm(
        env({
          settled: [{ item: "Q1 lacks confidence", how: "escalate" }],
          points: ["x"],
        }),
        ctx,
      ).action,
    ).toBe("escalate");
    expect(norm(env({ settled }), ctx).action).toBe("escalate");
  });

  it("passes a redirect through with its points", () => {
    expect(
      norm(env({ decision: "redirect", points: ["one", "two"] })),
    ).toMatchObject({ action: "redirect", points: ["one", "two"] });
  });

  it("carries the answer and question text for the interview kinds", () => {
    expect(
      norm(env({ decision: "answer", answer: "yes" }), { kind: "interview" }),
    ).toMatchObject({ action: "answer", text: "yes" });
    expect(
      norm(env({ decision: "ask", question: "which one?" })),
    ).toMatchObject({ action: "ask", text: "which one?" });
  });

  it("escalates a pipeline error whose fix is not clear and reversible, and leaves a redirect otherwise", () => {
    const error = (fixClearAndReversible: boolean) =>
      env({
        decision: "redirect",
        points: ["p"],
        pipelineErrors: [
          { type: "mis-gated-step", detail: "d", fixClearAndReversible },
        ],
      });
    expect(norm(error(false)).action).toBe("escalate");
    const ok = norm(error(true));
    expect(ok.action).toBe("redirect");
    expect(ok.errorTypes).toEqual(["mis-gated-step"]);
  });

  it("turns an ask on the final exchange into an escalation", () => {
    const e = env({ decision: "ask", question: "q?" });
    expect(norm(e).action).toBe("ask");
    expect(norm(e, { finalExchange: true })).toMatchObject({
      action: "escalate",
      demotedFrom: "ask",
    });
  });

  it("carries the debate-reply flag", () => {
    expect(norm(env({ debateReply: true })).debateReply).toBe(true);
    expect(norm(env()).debateReply).toBe(false);
  });
});

describe("normalizeWave", () => {
  const wave = (e: Partial<ExecEnvelope>, unstarted = ["a", "b", "c"]) =>
    normalizeWave(env({ decision: "reorder", ...e }), {
      unstartedIds: unstarted,
    });

  it("applies a high-confidence two-way reorder that permutes exactly the unstarted ids", () => {
    const n = wave({ order: ["c", "a", "b"] });
    expect(n.action).toBe("reorder");
    expect(n.order).toEqual(["c", "a", "b"]);
  });

  it("escalates a reorder that adds, drops, or duplicates an id", () => {
    expect(wave({ order: ["a", "b"] }).action).toBe("escalate");
    expect(wave({ order: ["a", "b", "c", "d"] }).action).toBe("escalate");
    expect(wave({ order: ["a", "a", "b"] }).action).toBe("escalate");
    expect(wave({}).action).toBe("escalate");
  });

  it("continues, keeping the proposed order as a note, when the reorder is not eligible", () => {
    const n = wave({ order: ["c", "a", "b"], confidence: "medium" });
    expect(n.action).toBe("continue");
    expect(n.order).toBeUndefined();
    expect(n.notes.join(" ")).toContain("c, a, b");
    expect(wave({ order: ["c", "a", "b"], doorType: "one-way" }).action).toBe(
      "continue",
    );
    expect(wave({ order: ["c", "a", "b"], evidence: [] }).action).toBe(
      "continue",
    );
  });

  it("passes continue, propose, and escalate through; a propose needs a proposal", () => {
    expect(wave({ decision: "continue" }).action).toBe("continue");
    expect(wave({ decision: "escalate" }).action).toBe("escalate");
    expect(
      wave({ decision: "propose", proposal: { kind: "cut", text: "drop f9" } })
        .action,
    ).toBe("propose");
    expect(wave({ decision: "propose" }).action).toBe("escalate");
  });
});
