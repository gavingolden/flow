/**
 * Mechanical preconditions the epic executive checks BEFORE any model spend.
 * Each failure is named, so a deferral says exactly why the owner is being
 * asked. Pure apart from injectable file probes.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { computeDecisionHash, readPriorHash } from "../flow-plan-review";
import { lintPlan } from "../flow-plan-lint";
import { closedFormPaths } from "./deliberate-prompt";
import {
  fitFailures,
  notEngagedReason,
  type OwnerReason,
  reviewerEngaged,
  reviewQuotes,
  sectionBody,
} from "./exec-review-reasons";
import { commandsByLine } from "./one-way-command";
import { MIN_LENSES_ENGAGED } from "./plan-review-engagement";
import { ANCHOR_RE } from "./value-anchors";

export type PreconditionId =
  | "cross-model-unavailable"
  | "cross-model-not-engaged"
  | "cross-model-stale"
  | "anchor-unresolved"
  | "plan-lint"
  | "needs-user-input"
  | "plan-deviates-from-request"
  | "one-way-action";

export type OneWayHit = {
  pattern: string;
  line: string;
  where: "command" | "prose";
};

export type PreconditionFailure = {
  failed: PreconditionId;
  reason: OwnerReason;
  detail: string;
  quotes: string[];
};

export type PreconditionResult =
  | { ok: true; settle: string[]; oneWayHits: OneWayHit[] }
  | {
      ok: false;
      failures: [PreconditionFailure, ...PreconditionFailure[]];
      settle: string[];
      oneWayHits: OneWayHit[];
    };

/**
 * Actions the executive may never wave through: irreversible, production,
 * shared-resource, or paid. Case-insensitive, and an ambiguous match counts as
 * a match — a false deferral costs the owner one interruption; a false pass
 * can cost a production incident.
 */
export const ONE_WAY_ACTION_PATTERNS: readonly RegExp[] = [
  /\bdb[\s:_-]+(reset|push|drop|seed)\b/i,
  /\bmigrat(e|ion)s?[\s:_-]+reset\b/i,
  /--linked\b/i,
  /\bDROP\s+(TABLE|DATABASE|SCHEMA|INDEX)\b/i,
  /\bTRUNCATE\b/i,
  /\b(npm|bun|yarn|pnpm)\s+publish\b/i,
  /\b(vercel|netlify|fly|wrangler|firebase)\s+(deploy|publish)\b/i,
  /\b(deploy|publish|release)\w*\b.{0,40}\bprod(uction)?\b/i,
  /\bprod(uction)?\b.{0,40}\b(deploy|publish|migrat)\w*/i,
  /\b(usage[- ]counter|quota)s?\b.{0,40}\b(reset|write|update|increment|set|clear)\w*/i,
  /\b(reset|increment|clear)\w*\b.{0,40}\b(usage[- ]counter|quota)s?\b/i,
  /\bshared\b.{0,30}\b(reset|wipe|drop|purge)\w*/i,
  /\b(reset|wipe|drop|purge)\w*\b.{0,30}\bshared\b/i,
  /--record-override\b/i,
  /\bgh\s+pr\s+merge\b/i,
  /\bflow-merge-guard\s+merge\b/i,
  /\bFLOW_LIVE_[A-Z_]+=1\b/,
  /\bflow\s+eval\b/i,
  /\bnpm\s+run\s+eval\b/i,
  /--max-budget-usd\b/i,
];

type Probes = {
  fileExists?: (p: string) => boolean;
  lineCount?: (p: string) => number;
  lint?: (planText: string) => string[];
};

type OqBlock = { checked: boolean; block: string };

function openQuestionBlocks(planText: string): OqBlock[] {
  const body = sectionBody(planText, /^## Open Questions\s*$/m);
  if (body === null) return [];
  const starts = [...body.matchAll(/^- \[([ xX])\]/gm)];
  return starts.map((m, i) => {
    const from = m.index ?? 0;
    const rest = body.slice(from + m[0].length);
    const stop = rest.search(/^(?:- |#{1,6} )/m);
    return {
      checked: m[1] !== " ",
      block: m[0] + (stop === -1 ? rest : rest.slice(0, stop)),
    };
  });
}

function checkCrossModel(
  planText: string,
  runRecordText: string | null,
): PreconditionFailure[] {
  if (runRecordText === null) {
    const detail =
      "no plan-review run record — the cross-model review never ran";
    return [
      {
        failed: "cross-model-unavailable",
        reason: "review-missing",
        detail,
        quotes: [detail],
      },
    ];
  }
  let record: unknown;
  try {
    record = JSON.parse(runRecordText);
  } catch {
    const detail = "the plan-review run record is not valid JSON";
    return [
      {
        failed: "cross-model-unavailable",
        reason: "review-record-unreadable",
        detail,
        quotes: [detail],
      },
    ];
  }
  const reviewers = (record as { reviewers?: unknown })?.reviewers;
  const engaged =
    Array.isArray(reviewers) &&
    (reviewers as Array<Record<string, unknown>>).some(reviewerEngaged);
  if (!engaged) {
    const why = (record as { skipReason?: unknown })?.skipReason;
    return [
      {
        failed: "cross-model-not-engaged",
        reason: notEngagedReason(record),
        detail: `no non-Claude reviewer engaged ${MIN_LENSES_ENGAGED}+ lenses${typeof why === "string" ? ` (skipReason: ${why})` : ""}`,
        quotes: reviewQuotes(record),
      },
    ];
  }
  const embedded = readPriorHash(planText);
  if (embedded === null) {
    const detail = "the plan has no flow-plan-review-hash stamp";
    return [
      {
        failed: "cross-model-stale",
        reason: "review-unstamped",
        detail,
        quotes: [detail],
      },
    ];
  }
  if (embedded !== computeDecisionHash(planText)) {
    const detail =
      "the plan changed a reviewed decision since the cross-model review (hash mismatch)";
    return [
      {
        failed: "cross-model-stale",
        reason: "review-stale",
        detail,
        quotes: [detail],
      },
    ];
  }
  return [];
}

function checkAnchors(
  planText: string,
  worktree: string,
  probes: Probes,
): PreconditionFailure[] {
  const exists = probes.fileExists ?? ((p) => fs.existsSync(p));
  const lines =
    probes.lineCount ?? ((p) => fs.readFileSync(p, "utf8").split("\n").length);
  const bad: { quote: string; detail: string }[] = [];
  const seen = new Set<string>();
  const flag = (cite: string, detail: string) => {
    const key = `${cite} ${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    bad.push({ quote: `${cite} — ${detail}`, detail });
  };
  for (const m of planText.matchAll(new RegExp(ANCHOR_RE.source, "g"))) {
    const rel = m[1];
    if (rel.startsWith("~/") || rel === "~") continue;
    const abs = path.resolve(worktree, rel);
    const within = path.relative(worktree, abs);
    if (within.startsWith("..") || path.isAbsolute(within)) {
      flag(m[0], `anchor ${rel} escapes the worktree`);
      continue;
    }
    if (!exists(abs)) {
      flag(m[0], `anchor ${rel} does not exist`);
      continue;
    }
    const cited = /:(\d+(?:,\d+)*)$/.exec(m[0]);
    if (cited) {
      let max: number;
      try {
        max = lines(abs);
      } catch {
        flag(m[0], `anchor ${rel} is not a readable file`);
        continue;
      }
      for (const n of cited[1].split(",").map(Number)) {
        if (n > max) {
          flag(
            m[0],
            `anchor ${rel}:${n} is past the end of the file (${max} lines)`,
          );
        }
      }
    }
  }
  if (bad.length === 0) return [];
  return [
    {
      failed: "anchor-unresolved",
      reason: "bad-citation",
      detail: bad[0].detail,
      quotes: bad.map((b) => b.quote),
    },
  ];
}

function defaultLint(planText: string, worktree: string): string[] {
  let excludedPathsJson: string | undefined;
  try {
    excludedPathsJson = fs.readFileSync(
      path.join(worktree, ".flow-tmp", "excluded-paths.json"),
      "utf8",
    );
  } catch {
    excludedPathsJson = undefined;
  }
  return lintPlan(planText, {
    excludedPathsJson,
    surveyRan: false,
    planMdFile: path.join(worktree, ".flow-tmp", "plan.md"),
  }).misses;
}

function checkOpenQuestions(planText: string): {
  failures: PreconditionFailure[];
  settle: string[];
} {
  const settle: string[] = [];
  const asks: { head: string; block: string }[] = [];
  for (const { checked, block } of openQuestionBlocks(planText)) {
    if (checked) continue;
    const head = block.split("\n", 1)[0].slice(0, 80);
    if (/\*\*Needs user input:\*\*/.test(block)) {
      asks.push({ head, block: block.trimEnd() });
      continue;
    }
    const stakes = /\*\*Stakes:\*\*\s*(user|both)\b/i.exec(block);
    if (stakes) {
      const rec = block.split("\n").find((l) => l.includes("**Recommended:**"));
      if (!rec || !/\[confidence:\s*high\]/i.test(rec)) {
        settle.push(
          `a ${stakes[1].toLowerCase()}-stakes question lacks a high-confidence recommendation: ${head}`,
        );
      }
    }
  }
  if (asks.length === 0) return { failures: [], settle };
  return {
    failures: [
      {
        failed: "needs-user-input",
        reason: "owner-question",
        detail: `unresolved owner question: ${asks[0].head}${asks.length > 1 ? ` (and ${asks.length - 1} more)` : ""}`,
        quotes: asks.map((a) => a.block),
      },
    ],
    settle,
  };
}

function contractAndAcceptanceLines(planText: string): string[] {
  const out: string[] = [];
  const tasks = planText.split(/^# Task breakdown\s*$/m)[1];
  if (tasks) {
    const body = tasks.split(/^# /m)[0];
    let inContract = false;
    for (const line of body.split("\n")) {
      if (/^- \*\*(Contract|Acceptance criteria):\*\*/.test(line))
        inContract = true;
      else if (/^- \*\*/.test(line) || /^#{1,3} /.test(line))
        inContract = false;
      if (inContract) out.push(line);
    }
  }
  const steps = sectionBody(planText, /^## Test Steps\s*$/m);
  if (steps) {
    out.push(...steps.split("\n").filter((l) => /^\s*- \[[ xX]\]/.test(l)));
  }
  return out;
}

export function checkOneWay(planText: string): {
  ok: boolean;
  hits: OneWayHit[];
} {
  const lines = contractAndAcceptanceLines(planText);
  const commands = commandsByLine(lines);
  const hits: OneWayHit[] = [];
  lines.forEach((line, i) => {
    for (const re of ONE_WAY_ACTION_PATTERNS) {
      const where = commands[i].some((c) => re.test(c))
        ? "command"
        : re.test(line)
          ? "prose"
          : null;
      if (where) {
        hits.push({
          pattern: re.source,
          line: line.trim().slice(0, 140),
          where,
        });
      }
    }
  });
  return { ok: !hits.some((h) => h.where === "command"), hits };
}

/**
 * True when at least one path-form evidence anchor the executive cited points
 * at a real repo file (not a directory, not pipeline scratch under
 * `.flow-tmp/`) with the cited lines in range. The envelope's own check is
 * syntax-only; this is the mechanical re-check that keeps a model-claimed
 * approve from clearing the bar on self-report. It shares one path grammar
 * with that syntax gate (`closedFormPaths`).
 */
export function evidenceAnchorResolves(
  evidence: string[],
  worktree: string,
  probes: Probes = {},
  also: string[] = [],
): boolean {
  const exists =
    probes.fileExists ??
    ((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
  const lines =
    probes.lineCount ?? ((p) => fs.readFileSync(p, "utf8").split("\n").length);
  for (const item of evidence) {
    for (const cited of closedFormPaths(item)) {
      const abs = path.resolve(worktree, cited.path);
      const within = path.relative(worktree, abs);
      const inWorktree = !(within.startsWith("..") || path.isAbsolute(within));
      const inAlso = also.some((root) => {
        const rel = path.relative(root, abs);
        return !(rel.startsWith("..") || path.isAbsolute(rel));
      });
      if (!inAlso) {
        if (!inWorktree) continue;
        if (within.split(path.sep)[0] === ".flow-tmp") continue;
      }
      try {
        if (!exists(abs)) continue;
        const last = Math.max(cited.startLine ?? 0, cited.endLine ?? 0);
        if (last > 0 && last > lines(abs)) continue;
      } catch {
        continue;
      }
      return true;
    }
  }
  return false;
}

export function checkPlanPreconditions(
  input: { planText: string; runRecordText: string | null; worktree: string },
  deps: Probes = {},
): PreconditionResult {
  const { planText, runRecordText, worktree } = input;
  const oneWay = checkOneWay(planText);
  const failures: PreconditionFailure[] = [
    ...checkCrossModel(planText, runRecordText),
    ...checkAnchors(planText, worktree, deps),
  ];

  const misses = (deps.lint ?? ((t) => defaultLint(t, worktree)))(planText);
  if (misses.length > 0) {
    failures.push({
      failed: "plan-lint",
      reason: "plan-checker",
      detail: `flow-plan-lint reports ${misses.length} miss(es): ${misses[0].slice(0, 160)}`,
      quotes: misses,
    });
  }

  const questions = checkOpenQuestions(planText);
  failures.push(...questions.failures, ...fitFailures(planText));
  if (!oneWay.ok) {
    const commands = oneWay.hits.filter((h) => h.where === "command");
    const hit = commands[0];
    failures.push({
      failed: "one-way-action",
      reason: "one-way-step",
      detail: `a task contract, acceptance command, or test step runs a one-way action (${hit?.pattern}): ${hit?.line}`,
      quotes: [...new Set(commands.map((h) => h.line))],
    });
  }
  const [first, ...rest] = failures;
  if (first) {
    return {
      ok: false,
      failures: [first, ...rest],
      settle: questions.settle,
      oneWayHits: oneWay.hits,
    };
  }
  return { ok: true, settle: questions.settle, oneWayHits: oneWay.hits };
}
