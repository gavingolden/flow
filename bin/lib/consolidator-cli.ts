/** CLI wiring for the consolidator helper (`--candidates` / `--assemble`). */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  collectLensNegativesFromDirSync,
  validateConsolidatorResult,
} from "./agent-finding-schema";
import {
  assembleConsolidatorResult,
  loadCandidates,
  slimCandidate,
} from "./consolidator-assemble";
import { isObj, validateDecisions, type Scope } from "./consolidator-decisions";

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
      const negatives = collectLensNegativesFromDirSync(
        candDir,
        loaded.lensesRead,
      );
      payload.lens_rejected_alternatives = negatives.lens_rejected_alternatives;
      payload.lens_anti_patterns_found = negatives.lens_anti_patterns_found;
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
