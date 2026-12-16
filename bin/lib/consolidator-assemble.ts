/**
 * Deterministic half of the Consolidator-Validator. The agent judges which
 * candidates to drop and why (a small decisions file of closed reason codes);
 * this module builds, validates and atomically writes the full
 * `consolidator-result.json`, so the agent never retypes finding or reviewer
 * text.
 *
 * The CLI lives in `consolidator-cli.ts`; decisions validation in
 * `consolidator-decisions.ts`.
 */

import type {
  CollectedLensNegatives,
  ConsolidatorResult,
} from "./agent-finding-schema";
import {
  loadCandidates,
  slimCandidate,
  type Candidate,
  type LensSkip,
} from "./consolidator-candidates";
import {
  validateDecisions,
  reasonText,
  DROP_REASONS,
  type Scope,
  type Decisions,
  type DropReason,
} from "./consolidator-decisions";

export { loadCandidates, slimCandidate, validateDecisions, DROP_REASONS };
export type { Candidate, Decisions, DropReason };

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
