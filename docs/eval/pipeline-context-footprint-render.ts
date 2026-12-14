// Markdown rendering for docs/eval/pipeline-context-footprint.ts.
import { PRICES } from "./token-spend-audit";
import type { Summary } from "./pipeline-context-footprint";

const f = (n: number) => Math.round(n).toLocaleString("en-US");
const table = (heads: string[], rows: (string | number)[][]) =>
  [
    `| ${heads.join(" | ")} |`,
    `|${heads.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");

// Cached re-reads priced at the committed table's cache-read rate ($/MTok).
const READ_ROWS = ["claude-opus-5-5", "claude-fable-5-1"] as const;
const usd = (tokens: number) =>
  READ_ROWS.map((m) => `$${((tokens * PRICES[m][3]) / 1e6).toFixed(2)}`).join(
    " to ",
  );

export function renderMarkdown(
  s: Summary,
  since: string,
  repos: string[],
): string {
  const g = s.growth;
  const growth = Object.keys(g.total).map((k) => [
    k,
    f(g.toFirstPause[k as keyof typeof g.toFirstPause]),
    f(g.total[k as keyof typeof g.total]),
  ]);
  const r = s.reviewLoad;
  const kinds = s.firstRequestTools;
  const out = [
    `Pipeline context footprint: ${s.sessions} sessions with at least 20 requests since ${since}; repos: ${repos.join(", ")}.`,
    "",
    "## Baseline",
    table(
      ["Measure", "Median tokens"],
      [
        ["First turn", f(s.firstTurn.median)],
        ["First pause", f(s.firstPause.median)],
      ],
    ),
    "",
    "## Growth by source (mean tokens per pipeline)",
    table(["Source", "Turn 1 to first pause", "Whole pipeline"], growth),
    "",
    "## Skill loads (context after minus context before)",
    table(
      ["Skill", "Loads", "Mean tokens added"],
      s.skillLoads.map((l) => [l.skill, l.loads, f(l.meanTokens)]),
    ),
    "",
    "## Review skill re-read",
    table(
      ["Measure", "Value"],
      [
        ["Sessions that loaded the review skill", r.sessions],
        ["Median context at the load", f(r.contextMedian)],
        ["Median requests after the load", f(r.requestsAfterMedian)],
        ["Median tokens the skill adds", f(r.skillTokensMedian)],
        [
          "Ceiling: the whole skill re-read on every later request (mean cached tokens)",
          `${f(r.ceilingCachedTokensMean)}, ${usd(r.ceilingCachedTokensMean)} a pipeline`,
        ],
        [
          "Cached tokens re-read after the load (mean)",
          f(r.cachedTokensAfterMean),
        ],
        [
          `Fresh start at the load, floor ${f(r.freshFloor)} (modeled, not measured; mean cached tokens avoided)`,
          `${f(r.modeledFreshStartSavingMean)}, ${usd(r.modeledFreshStartSavingMean)} a pipeline`,
        ],
      ],
    ),
    "",
    "## Compactions",
    table(
      ["Measure", "Value"],
      [
        ["Compactions", s.compactions.count],
        ["Pipelines that compacted", s.compactions.sessions],
        ["Median size before", f(s.compactions.preMedian)],
        [
          "Median size Claude Code reported after",
          f(s.compactions.reportedPostMedian),
        ],
        ["Median size of the next request", f(s.compactions.nextRequestMedian)],
      ],
    ),
    "",
    "## What a trim can and cannot do",
    table(
      ["Tokens saved per pipeline", "Pipelines still compacting"],
      s.trim.map((t) => [f(t.saved), t.stillCompacting]),
    ),
    "",
    "## First-request tool lists",
    table(
      [
        "Session kind",
        "Sessions",
        "Median tools",
        "With Artifact",
        "With Workflow",
        "With claude.ai connector tools",
      ],
      [
        ["pipeline session", kinds.pipelineSession],
        ["helper agent", kinds.helperAgent],
      ].map(([k, v]: any) => [
        k,
        v.sessions,
        v.medianTools,
        v.withArtifact,
        v.withWorkflow,
        v.withConnector,
      ]),
    ),
    "",
    `Dollar figures price cached re-reads at the committed table's cache-read rate: ${READ_ROWS.map((m) => `${m} $${PRICES[m][3]}/MTok`).join(", ")}; the table has no row for Fable 5.2.`,
  ];
  if (s.premiseBroken)
    out.push(
      "",
      "premise broken: a compaction after 2026-12-08 was found, so the window the plan assumed no longer holds.",
    );
  return out.join("\n");
}
