import { describe, expect, it } from "vitest";
import type { RoundQuestion } from "./exec-review-blind";
import {
  OPINION_WHY,
  compareOpinion,
  opinionBody,
  parseOpinion,
  picksLine,
} from "./exec-review-opinion";
import { parseMessageHead, prepareNote } from "./manager-message";

const q = (id: string, pick: string | null, text = id): RoundQuestion => ({
  id,
  pick,
  freeformPick: null,
  options: [],
  text,
});

const reply = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    decision: "advise",
    goal: "ship the manager opinion",
    rationale: "the request names a blind read",
    picks: [
      { question: "Q1", pick: "a", why: "same" },
      { question: "2", pick: "Option b)", why: "cheaper" },
      { question: "Q3", pick: "use the shared helper", why: "exists" },
    ],
    missing: ["Who owns retries?"],
    ...extra,
  });

describe("parseOpinion", () => {
  it("should normalise decorated picks to a lowercase letter and keep freeform text", () => {
    const r = parseOpinion(reply());
    if (!r.ok) throw new Error(r.reason);
    expect(r.opinion.picks.map((p) => [p.question, p.pick])).toEqual([
      ["Q1", "a"],
      ["Q2", "b"],
      ["Q3", "use the shared helper"],
    ]);
  });

  it.each([
    ["not json", "I think a"],
    ["wrong decision", reply({ decision: "approve" })],
    ["no goal", reply({ goal: " " })],
    ["no rationale", reply({ rationale: "" })],
    ["no picks", reply({ picks: [] })],
  ])("should reject a malformed opinion (%s) with a reason", (_n, raw) => {
    const r = parseOpinion(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
  });
});

describe("compareOpinion", () => {
  const pipeline = [
    q("Q1", "a"),
    q("Q2", "a"),
    q("Q3", "c"),
    q("Q4", null, "Q4. OWNER PICKS — goal"),
    q("Q5", "a"),
  ];

  it("should separate disagreements, agreements and unanswered questions", () => {
    const r = parseOpinion(reply());
    if (!r.ok) throw new Error(r.reason);
    const c = compareOpinion(pipeline, r.opinion);
    expect(c.agree).toEqual([{ question: "Q1", pick: "a" }]);
    expect(c.disagree.map((d) => d.question)).toEqual(["Q2", "Q3"]);
    expect(c.disagree[1]).toMatchObject({
      manager: "use the shared helper",
      pipeline: "c",
    });
    expect(c.noOpinion).toEqual(["Q4", "Q5"]);
    expect(c.ownerPicks).toEqual(["Q4"]);
  });

  it("should compare letters case-insensitively and list a question the pipeline did not pick", () => {
    const c = compareOpinion([q("Q1", "A"), q("Q2", null)], {
      goal: "g",
      rationale: "r",
      missing: [],
      picks: [
        { question: "Q1", pick: "a", why: "" },
        { question: "Q2", pick: "b", why: "x" },
      ],
    });
    expect(c.agree).toHaveLength(1);
    expect(c.noPipelinePick).toEqual([
      { question: "Q2", manager: "b", why: "x" },
    ]);
  });
});

describe("opinionBody and picksLine", () => {
  const r = parseOpinion(reply());
  if (!r.ok) throw new Error(r.reason);
  const c = compareOpinion(
    [q("Q1", "a"), q("Q2", "a"), q("Q3", "c")],
    r.opinion,
  );

  it("should list disagreements before agreements and end with the next action", () => {
    const body = opinionBody(r.opinion, c);
    expect(body.startsWith("### ❓ The manager's view")).toBe(true);
    expect(body.indexOf("Disagrees")).toBeLessThan(body.indexOf("Agrees"));
    expect(body).toContain("The pipeline's picks were hidden");
    expect(body.trimEnd().split("\n").pop()).toMatch(/^\*\*Next action:\*\*/);
  });

  it("should write picks in the compact answer form with freeform text semicolon-delimited", () => {
    expect(picksLine(r.opinion)).toBe(
      "Manager's picks: 1a; 2b; 3: use the shared helper",
    );
    expect(picksLine(r.opinion, ["Q2"])).toContain("2b (type it yourself)");
  });

  it("should prepare a note by the manager whose head parses", () => {
    const m = prepareNote({
      decisionId: "d1",
      stamp: "s1",
      by: "manager",
      text: opinionBody(r.opinion, c),
      why: OPINION_WHY,
    });
    expect(parseMessageHead(m.text)).toMatchObject({
      kind: "note",
      by: "manager",
      decisionId: "d1",
    });
    expect(m.text).toContain(`Why: ${OPINION_WHY}`);
  });
});
