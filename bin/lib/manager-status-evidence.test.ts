import { describe, expect, it } from "vitest";
import { reservedSpendUsd } from "./manager-limits";
import type { PauseEvidence } from "./manager-pause-holder";
import { renderManagerStatus } from "./manager-status";
import type { PipelineState } from "./state";

// The four rows the owner audited in the manager's first run (2026-12-14 to 12-16).
const NOW = new Date("2026-12-16T22:44:00.000Z");
const hoursAgo = (h: number) =>
  new Date(NOW.getTime() - h * 3_600_000).toISOString();
const extra = {
  mode: "drive" as const,
  limits: {
    atExchangeLimit: [],
    commitments: 3,
    commitmentCap: 30,
    spentUsd: 5,
    budgetUsd: 300,
  },
  reversals: 0,
};
const pause = (slug: string, phase: string, hours: number): PipelineState => ({
  slug,
  phase,
  repo: "/r/flow",
  updatedAt: hoursAgo(hours),
  phaseLog: [{ phase, at: hoursAgo(hours) }],
});
const escalated = (id: string): PauseEvidence => ({
  decisions: [],
  liveEscalation: { id, ts: hoursAgo(26.9) },
});

const head = (out: string) =>
  out.split("\n").find((l) => l.startsWith("Live pipelines:"))!;
const row = (out: string, slug: string) =>
  out.split("\n").find((l) => l.startsWith(`| ${slug} |`))!;
const counts = (line: string) =>
  [...line.matchAll(/(\d+) (?:need you|awaiting|with the pipeline)/g)].map(
    (m) => Number(m[1]),
  );
const sumsToRows = (out: string, owned: number) =>
  expect(counts(head(out)).reduce((a, b) => a + b, 0)).toBe(owned);

describe("the audited rows read as the owner's", () => {
  it("shows an escalated plan as the owner's with its escalation, and flags it after a day", () => {
    const out = renderManagerStatus(
      [pause("ux-copy-skill", "plan-pending-review", 27)],
      NOW,
      { ...extra, evidence: { "ux-copy-skill": escalated("e-7065c5") } },
    );
    expect(row(out, "ux-copy-skill")).toContain(
      "manager escalated (e-7065c5) — answer in window ux-copy-skill — waiting 1d on you",
    );
    expect(head(out)).toBe(
      "Live pipelines: 1 · 1 need you · 0 awaiting the manager's decision · 0 with the pipeline (answer sent)",
    );
    sumsToRows(out, 1);
  });

  it("shows a triage interview with no records as the owner's phase reason, flagged only from 24 h", () => {
    const at = (h: number) =>
      renderManagerStatus(
        [pause("solution-options-interview", "triage-pending-interview", h)],
        NOW,
        extra,
      );
    const early = row(at(18), "solution-options-interview");
    expect(early).toContain("triage interview is waiting for your answers");
    expect(early).not.toContain("on you");
    expect(head(at(18))).toContain("1 need you · 0 awaiting");
    expect(row(at(24), "solution-options-interview")).toContain(
      "— waiting 1d on you",
    );
    sumsToRows(at(18), 1);
  });

  it("counts both rows of the 22:44 snapshot under need-you", () => {
    const out = renderManagerStatus(
      [
        pause("ux-copy-skill", "plan-pending-review", 0.5),
        pause("solution-options-interview", "triage-pending-interview", 18),
      ],
      NOW,
      { ...extra, evidence: { "ux-copy-skill": escalated("e-913c7a") } },
    );
    expect(head(out)).toBe(
      "Live pipelines: 2 · 2 need you · 0 awaiting the manager's decision · 0 with the pipeline (answer sent)",
    );
    expect(row(out, "ux-copy-skill")).toContain(
      "manager escalated (e-913c7a) — answer in window ux-copy-skill",
    );
    sumsToRows(out, 2);
  });

  it("shows a refused triage interview with no records as the owner's phase reason", () => {
    const out = renderManagerStatus(
      [pause("safeguards-consolidator-stop", "triage-pending-interview", 3)],
      NOW,
      extra,
    );
    const r = row(out, "safeguards-consolidator-stop");
    expect(r).toContain("triage interview is waiting for your answers");
    expect(r).not.toContain("the manager is deciding");
    expect(head(out)).toContain("1 need you · 0 awaiting");
    sumsToRows(out, 1);
  });
});

describe("a queued judgment the budget reservation blocks", () => {
  const queued: PauseEvidence = {
    decisions: [
      {
        id: "d1",
        state: "queued",
        createdAt: hoursAgo(0.1),
        hasMessage: false,
      },
    ],
  };
  const at = (spentUsd: number) =>
    row(
      renderManagerStatus([pause("p", "plan-pending-review", 0.5)], NOW, {
        ...extra,
        limits: { ...extra.limits, spentUsd },
        evidence: { p: queued },
      }),
      "p",
    );

  it("should read the owner's once logged spend plus one reserved call exceeds the budget, though spend is under it", () => {
    const edge = extra.limits.budgetUsd - reservedSpendUsd(1);
    expect(at(edge)).toContain("the manager is deciding");
    expect(at(edge + 0.01)).toContain("daily budget reached");
  });
});
