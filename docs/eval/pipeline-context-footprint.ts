#!/usr/bin/env bun
// Re-runnable measurement of a pipeline session's context footprint from local
// Claude Code transcripts: first turn, first pause, growth by source, skill
// loads, the review-skill re-read, compactions and what a trim could save.
//   bun docs/eval/pipeline-context-footprint.ts --since 2026-11-09
// Flags: --since <YYYY-MM-DD> (UTC), --repos <csv> (default flow,econ-data),
// --home <dir> (default $HOME), --fresh-floor <tokens> (default 80000),
// --format md|json (default md).
import { existsSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import { resolveRepo } from "./token-spend-audit";
import {
  analyzeFootprint,
  compactionsUnder,
  firstRequestTools,
  freshStartSaving,
  GROWTH_SOURCES,
  type Footprint,
} from "./pipeline-context-footprint-parse";
import { renderMarkdown } from "./pipeline-context-footprint-render";

export type Summary = ReturnType<typeof summarize>;

const TRIGGER = 367_000;
const SAVINGS = [25_000, 40_000, 60_000, 100_000, 130_000];
const PREMISE_DATE = "2026-12-08";
const MIN_REQUESTS = 20;

const median = (xs: number[]) =>
  xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0;
const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

type Found = { sessions: Footprint[]; helperTools: string[][] };

function collect(root: string, repos: string[], since: number): Found {
  const sessions: Footprint[] = [];
  const helperTools: string[][] = [];
  for (const d of existsSync(root) ? readdirSync(root) : []) {
    let files: string[];
    try {
      files = readdirSync(join(root, d)).filter((f) => f.endsWith(".jsonl"));
    } catch {
      continue;
    }
    for (const f of files) {
      const lines = readFileSync(join(root, d, f), "utf8")
        .split("\n")
        .filter(Boolean);
      const cwd = lines
        .map((l) => /"cwd":"([^"]*)"/.exec(l)?.[1])
        .find(Boolean);
      const ts = lines
        .map((l) => /"timestamp":"([^"]*)"/.exec(l)?.[1])
        .find(Boolean);
      if (since && (!ts || Date.parse(ts) < since)) continue;
      if (!resolveRepo(cwd, repos)) continue;
      const fp = analyzeFootprint(lines);
      if (!fp || fp.requests < MIN_REQUESTS) continue;
      sessions.push(fp);
      const sub = join(root, d, f.replace(/\.jsonl$/, ""), "subagents");
      for (const h of existsSync(sub) ? readdirSync(sub) : [])
        if (h.endsWith(".jsonl"))
          helperTools.push(
            firstRequestTools(
              readFileSync(join(sub, h), "utf8").split("\n").filter(Boolean),
            ),
          );
    }
  }
  return { sessions, helperTools };
}

export function summarize(
  sessions: Footprint[],
  helperTools: string[][],
  freshFloor: number,
) {
  const sum = (pick: (f: Footprint) => Record<string, number>) =>
    Object.fromEntries(
      GROWTH_SOURCES.map((g) => [
        g,
        Math.round(mean(sessions.map((s) => pick(s)[g] ?? 0))) + 0,
      ]),
    );
  const loads = new Map<string, number[]>();
  for (const s of sessions)
    for (const l of s.skillLoads)
      loads.set(l.skill, [...(loads.get(l.skill) ?? []), l.tokens]);
  const review = sessions.filter((s) => s.reviewLoad);
  const compacted = sessions.flatMap((s) => s.compactions);
  const late = compacted.filter(
    (c) => c.at && c.at.slice(0, 10) > PREMISE_DATE,
  );
  const toolKind = (lists: string[][]) => ({
    sessions: lists.length,
    medianTools: median(lists.map((l) => l.length)),
    withArtifact: lists.filter((l) => l.includes("Artifact")).length,
    withWorkflow: lists.filter((l) => l.includes("Workflow")).length,
    withConnector: lists.filter((l) =>
      l.some((t) => t.startsWith("mcp__claude_ai_")),
    ).length,
  });
  return {
    sessions: sessions.length,
    firstTurn: { median: median(sessions.map((s) => s.firstTurnTokens)) },
    firstPause: {
      median: median(
        sessions.flatMap((s) =>
          s.firstPauseTokens ? [s.firstPauseTokens] : [],
        ),
      ),
    },
    growth: {
      toFirstPause: sum((s) => s.growthToFirstPause),
      total: sum((s) => s.growthTotal),
    },
    skillLoads: [...loads].map(([skill, t]) => ({
      skill,
      loads: t.length,
      meanTokens: Math.round(mean(t)),
    })),
    reviewLoad: {
      sessions: review.length,
      contextMedian: median(review.map((s) => s.reviewLoad!.contextTokens)),
      requestsAfterMedian: median(
        review.map((s) => s.reviewLoad!.requestsAfter),
      ),
      skillTokensMedian: median(review.map((s) => s.reviewLoad!.skillTokens)),
      cachedTokensAfterMean: Math.round(
        mean(review.map((s) => s.reviewLoad!.cachedTokensAfter)),
      ),
      ceilingCachedTokensMean: Math.round(
        mean(
          review.map(
            (s) => s.reviewLoad!.skillTokens * s.reviewLoad!.requestsAfter,
          ),
        ),
      ),
      freshFloor,
      modeledFreshStartSavingMean: Math.round(
        mean(review.map((s) => freshStartSaving(s, freshFloor))),
      ),
    },
    compactions: {
      count: compacted.length,
      sessions: sessions.filter((s) => s.compactions.length).length,
      preMedian: median(compacted.map((c) => c.preTokens)),
      reportedPostMedian: median(
        compacted.flatMap((c) =>
          c.reportedPostTokens ? [c.reportedPostTokens] : [],
        ),
      ),
      nextRequestMedian: median(
        compacted.flatMap((c) =>
          c.nextRequestTokens ? [c.nextRequestTokens] : [],
        ),
      ),
      restored: compacted.map((c) => c.restored),
    },
    trim: SAVINGS.map((saved) => ({
      saved,
      stillCompacting: compactionsUnder(sessions, TRIGGER, saved),
    })),
    firstRequestTools: {
      pipelineSession: toolKind(sessions.map((s) => s.firstRequestTools)),
      helperAgent: toolKind(helperTools),
    },
    premiseBroken: late.length > 0,
  };
}

function run(argv: string[]) {
  const flag = (n: string) =>
    argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined;
  const sinceStr = flag("--since");
  const since = sinceStr ? Date.parse(`${sinceStr}T00:00:00Z`) : 0;
  if (sinceStr && Number.isNaN(since))
    throw new Error(`bad --since: ${sinceStr}`);
  const repos = (flag("--repos") ?? "flow,econ-data")
    .split(",")
    .filter(Boolean);
  const floor = Number(flag("--fresh-floor") ?? 80_000);
  const root = join(flag("--home") ?? process.env.HOME!, ".claude", "projects");
  const found = collect(root, repos, since);
  const summary = summarize(found.sessions, found.helperTools, floor);
  console.log(
    flag("--format") === "json"
      ? JSON.stringify(summary, null, 2)
      : renderMarkdown(summary, sinceStr ?? "all", repos),
  );
}

if (import.meta.main) run(process.argv.slice(2));
