/**
 * Deterministic half of the Consolidator-Validator. The agent judges which
 * candidates to drop and why (a small decisions file of closed reason codes);
 * this module builds, validates and atomically writes the full
 * `consolidator-result.json`, so the agent never retypes finding or reviewer
 * text.
 *
 * CLI (wired from `agent-finding-schema.ts`):
 *   --candidates <dir> --out <path> [--slim]
 *   --assemble <dir> --decisions <path> --out <path>
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  collectLensNegativesFromDirSync,
  validateConsolidatorResult,
  type CollectedLensNegatives,
  type ConsolidatorResult,
} from "./agent-finding-schema";
import {
  loadCandidates,
  slimCandidate,
  type Candidate,
  type LensSkip,
} from "./consolidator-candidates";

export { loadCandidates, slimCandidate };
export type { Candidate };

export const DROP_REASONS = [
  "duplicate",
  "low-specificity-praise",
  "out-of-diff",
  "test-fixture",
  "framework-prevents",
  "claim-does-not-hold",
] as const;
export type DropReason = (typeof DROP_REASONS)[number];

export type Decisions = {
  drop: { finding_id: string; reason: DropReason; of?: string }[];
  cross_file_widen?: string;
};

type Check<T> = { ok: true; value: T } | { ok: false; reason: string };
type Scope = { scope: string; delta_files?: string[] } | null;

const WIDEN_MAX = 160;
const CODE_ONLY_REASONS: readonly string[] = ["out-of-diff", "test-fixture"];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function validateDecisions(
  raw: unknown,
  candidates: Candidate[],
): Check<Decisions> {
  if (!isObj(raw)) return { ok: false, reason: "decisions must be an object" };
  for (const k of Object.keys(raw)) {
    if (k !== "drop" && k !== "cross_file_widen") {
      return { ok: false, reason: `unknown decisions key '${k}'` };
    }
  }
  const byId = new Map(candidates.map((c) => [c.finding_id, c]));
  const dropIds = new Set<string>();
  const list = raw.drop === undefined ? [] : raw.drop;
  if (!Array.isArray(list))
    return { ok: false, reason: "'drop' must be an array" };
  const drop: Decisions["drop"] = [];
  for (const [i, d] of list.entries()) {
    if (!isObj(d)) return { ok: false, reason: `drop[${i}] must be an object` };
    for (const k of Object.keys(d)) {
      if (k !== "finding_id" && k !== "reason" && k !== "of") {
        return { ok: false, reason: `drop[${i}]: unknown key '${k}'` };
      }
    }
    const id = d.finding_id;
    const cand = typeof id === "string" ? byId.get(id) : undefined;
    if (typeof id !== "string" || !cand) {
      return {
        ok: false,
        reason: `drop[${i}]: unknown finding_id ${JSON.stringify(id)}`,
      };
    }
    if (dropIds.has(id))
      return { ok: false, reason: `drop[${i}]: ${id} dropped twice` };
    dropIds.add(id);
    const reason = d.reason as DropReason;
    if (!DROP_REASONS.includes(reason)) {
      return {
        ok: false,
        reason: `drop[${i}]: reason must be one of ${DROP_REASONS.join("|")}`,
      };
    }
    if (CODE_ONLY_REASONS.includes(reason) && cand.target === "pr-body") {
      return {
        ok: false,
        reason: `drop[${i}]: ${reason} never applies to a pr-body finding`,
      };
    }
    if (reason === "low-specificity-praise" && cand.label !== "praise") {
      return {
        ok: false,
        reason: `drop[${i}]: low-specificity-praise only applies to a praise finding`,
      };
    }
    if (reason === "duplicate") {
      const target = typeof d.of === "string" ? byId.get(d.of) : undefined;
      if (!target || d.of === id) {
        return {
          ok: false,
          reason: `drop[${i}]: duplicate needs 'of' naming another candidate`,
        };
      }
      if (
        (cand.target === "pr-body") !== (target.target === "pr-body") ||
        (cand.label !== "praise" && target.label === "praise")
      ) {
        return {
          ok: false,
          reason: `drop[${i}]: duplicate must name a finding of the same kind (code vs pr-body, praise vs not)`,
        };
      }
    } else if (d.of !== undefined && d.of !== null) {
      return {
        ok: false,
        reason: `drop[${i}]: 'of' is only valid with duplicate`,
      };
    }
    drop.push({
      finding_id: id,
      reason,
      ...(reason === "duplicate" ? { of: d.of as string } : {}),
    });
  }
  for (const [i, d] of drop.entries()) {
    if (d.of && dropIds.has(d.of)) {
      return {
        ok: false,
        reason: `drop[${i}]: 'of' ${d.of} is itself dropped`,
      };
    }
  }
  const widen = raw.cross_file_widen;
  if (
    widen !== undefined &&
    widen !== null &&
    !(typeof widen === "string" && widen.trim() === "")
  ) {
    if (
      typeof widen !== "string" ||
      widen.length === 0 ||
      widen.length > WIDEN_MAX
    ) {
      return {
        ok: false,
        reason: `cross_file_widen must be a string of 1-${WIDEN_MAX} chars`,
      };
    }
    return { ok: true, value: { drop, cross_file_widen: widen } };
  }
  return { ok: true, value: { drop } };
}

function reasonText(c: Candidate, d: Decisions["drop"][number]): string {
  switch (d.reason) {
    case "duplicate":
      return `duplicate of ${d.of}`;
    case "low-specificity-praise":
      return "low-specificity praise";
    case "out-of-diff":
      return "false-positive: out-of-diff context";
    case "test-fixture":
      return "false-positive: cited line is in test fixture";
    case "framework-prevents":
      return "false-positive: framework already prevents this";
    case "claim-does-not-hold":
      return c.target === "pr-body"
        ? "false-positive: claim does not hold against the PR description"
        : "false-positive: claim does not hold";
  }
}

export function assembleConsolidatorResult(
  candidates: Candidate[],
  decisions: Decisions,
  lens: CollectedLensNegatives,
  lensSkipped: LensSkip[],
  belowThreshold: number,
  scope: Scope,
): ConsolidatorResult {
  const dropById = new Map(decisions.drop.map((d) => [d.finding_id, d]));
  const kept = candidates.filter((c) => !dropById.has(c.finding_id));
  const dropped = candidates
    .filter((c) => dropById.has(c.finding_id))
    .map((c) => ({
      finding_id: c.finding_id,
      original_finding: c as Record<string, unknown>,
      reason: reasonText(c, dropById.get(c.finding_id)!),
    }));
  const result: ConsolidatorResult = {
    consolidated_findings: kept,
    dropped_by_validation: dropped,
    rejected_alternatives: [],
    anti_patterns_found: [],
    summary:
      `Kept ${kept.length} of ${candidates.length} candidate findings; dropped ${dropped.length} by reason code; ` +
      `${belowThreshold} below the confidence threshold. Lens negatives passed through: ` +
      `${lens.lens_rejected_alternatives.length} rejected alternatives, ` +
      `${lens.lens_anti_patterns_found.length} anti-patterns, ` +
      `${lens.lens_negatives_missing.length} lenses missing negatives; ${lensSkipped.length} lenses skipped.`,
    lens_rejected_alternatives: lens.lens_rejected_alternatives,
    lens_anti_patterns_found: lens.lens_anti_patterns_found,
    lens_negatives_missing: lens.lens_negatives_missing,
  };
  if (lensSkipped.length > 0) result.lens_skipped = lensSkipped;
  if (scope?.scope === "delta") {
    const files = new Set(scope.delta_files ?? []);
    const outside = kept.find(
      (c) =>
        c.target !== "pr-body" &&
        typeof c.file === "string" &&
        !files.has(c.file),
    );
    if (outside) {
      result.scope_verdict = {
        widen: true,
        reason: `kept finding ${outside.finding_id} cites ${String(outside.file)} outside the delta files`,
      };
    } else if (decisions.cross_file_widen) {
      result.scope_verdict = {
        widen: true,
        reason: decisions.cross_file_widen,
      };
    }
  }
  return result;
}

function readScope(dir: string): Scope {
  try {
    const p = JSON.parse(readFileSync(`${dir}/review-scope.json`, "utf8"));
    if (!isObj(p) || typeof p.scope !== "string") return null;
    const delta_files = Array.isArray(p.delta_files)
      ? p.delta_files.filter((f): f is string => typeof f === "string")
      : [];
    return { scope: p.scope, delta_files };
  } catch {
    return null;
  }
}

function fail(tag: string, reason: string): number {
  process.stdout.write(JSON.stringify({ ok: false, tag, reason }) + "\n");
  return 1;
}

const USAGE =
  "usage: agent-finding-schema --candidates <dir> --out <path> [--slim] | --assemble <dir> --decisions <path> --out <path>\n";

export async function runConsolidatorCli(
  argv: string[],
): Promise<number | null> {
  if (!argv.includes("--candidates") && !argv.includes("--assemble"))
    return null;
  let values: {
    candidates?: string;
    assemble?: string;
    decisions?: string;
    out?: string;
    slim?: boolean;
  };
  try {
    values = parseArgs({
      args: argv,
      options: {
        candidates: { type: "string" },
        assemble: { type: "string" },
        decisions: { type: "string" },
        out: { type: "string" },
        slim: { type: "boolean" },
      },
      strict: true,
    }).values;
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  const {
    candidates: candDir,
    assemble: asmDir,
    decisions,
    out,
    slim,
  } = values;
  if (
    typeof out !== "string" ||
    (candDir !== undefined) === (asmDir !== undefined)
  ) {
    process.stderr.write(USAGE);
    return 2;
  }
  if (typeof candDir === "string") {
    const loaded = loadCandidates(candDir);
    if (!loaded.ok) return fail(loaded.tag, loaded.reason);
    const useSlim =
      Boolean(slim) || existsSync(`${candDir}/consolidator-safeguards-stopped`);
    const payload: Record<string, unknown> = {
      candidates: useSlim
        ? loaded.candidates.map(slimCandidate)
        : loaded.candidates,
      below_threshold: loaded.belowThreshold,
      lenses: loaded.lensesRead,
      lens_skipped: loaded.lensSkipped,
    };
    if (!useSlim && readScope(candDir)?.scope === "delta") {
      payload.lens_anti_patterns_found = collectLensNegativesFromDirSync(
        candDir,
        loaded.lensesRead,
      ).lens_anti_patterns_found;
    }
    writeFileSync(out, JSON.stringify(payload, null, 2) + "\n");
    process.stdout.write(
      JSON.stringify({ ok: true, count: loaded.candidates.length }) + "\n",
    );
    return 0;
  }
  if (typeof asmDir !== "string" || typeof decisions !== "string") {
    process.stderr.write(USAGE);
    return 2;
  }
  const loaded = loadCandidates(asmDir);
  if (!loaded.ok) return fail(loaded.tag, loaded.reason);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(decisions, "utf8"));
  } catch (e) {
    return fail(
      "consolidator-schema-failure",
      `decisions unreadable: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  const checked = validateDecisions(raw, loaded.candidates);
  if (!checked.ok) return fail("consolidator-schema-failure", checked.reason);
  const result = assembleConsolidatorResult(
    loaded.candidates,
    checked.value,
    collectLensNegativesFromDirSync(asmDir, loaded.lensesRead),
    loaded.lensSkipped,
    loaded.belowThreshold,
    readScope(asmDir),
  );
  const tmp = `${out}.tmp`;
  writeFileSync(tmp, JSON.stringify(result, null, 2) + "\n");
  const valid = validateConsolidatorResult(
    JSON.parse(readFileSync(tmp, "utf8")),
  );
  if (!valid.ok) return fail("consolidator-schema-failure", valid.reason);
  renameSync(tmp, out);
  process.stdout.write(
    JSON.stringify({
      ok: true,
      kept: result.consolidated_findings.length,
      dropped: result.dropped_by_validation.length,
    }) + "\n",
  );
  return 0;
}
