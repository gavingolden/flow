/**
 * Reads the owner's solution pick from a plan's `## Scope Boundary` section
 * and holds the one list of moving-part kinds the interview playbook, the
 * planning instructions and the reviewer brief all quote. Imports nothing
 * from bin/flow-*.ts: both flow-plan-lint.ts and plan-review-prompt.ts
 * depend on it.
 */

import { sliceToNextHeading } from "./plan-runtime-surface";

export type ScopeLabel = "Ceiling" | "Not chosen" | "Plan adds";

export const MOVING_PART_KINDS =
  "a command, helper or agent; a pause or question put to the owner; saved state; a step or phase in a run; a model or paid call; a setting or flag; written rules agents follow, where each new skill, new reference file or new numbered section of rules is its own part and edits to existing rules together are one";

/**
 * Returns the first line inside `## Scope Boundary` (heading to the next
 * `#`/`##` heading) that starts with `<label>:` followed by non-space text,
 * normalized to `<label>: <rest>`. A leading `- `/`* ` and `**` or backticks
 * around the label are accepted. Null when the section or the line is absent.
 */
export function extractScopeLine(
  planText: string,
  label: ScopeLabel,
): string | null {
  const heading = planText.match(/^##\s+Scope Boundary\s*$/im);
  if (!heading) return null;
  const body = sliceToNextHeading(
    planText,
    (heading.index ?? 0) + heading[0].length,
  );
  const pattern = new RegExp(
    `^\\s*(?:[-*]\\s+)?(?:\\*\\*|\`)?${label}:(?:\\*\\*|\`)?\\s*(\\S.*)$`,
  );
  for (const line of body.split("\n")) {
    const m = line.match(pattern);
    if (m) return `${label}: ${m[1].trim()}`;
  }
  return null;
}

/**
 * Advisory: a feature plan needs a pick or a named skip. The one miss fires
 * for a missing `Ceiling:` line or a bare `Ceiling: none`; the line's text is
 * otherwise not read, and nothing about the plan's size is counted.
 */
export function checkSolutionPick(
  planText: string,
  misses: string[],
  opts: { intent?: string },
): void {
  if (opts.intent !== "feature") return;
  const ceiling = extractScopeLine(planText, "Ceiling");
  if (ceiling !== null && (statesPick(ceiling) || isNamedSkip(ceiling))) return;
  misses.push(
    "feature plan has no solution pick and no named skip — '## Scope Boundary' carries no 'Ceiling:' line (a pick, or 'Ceiling: none — <reason>')",
  );
}

/** True when a `Ceiling:` line states a pick: it does not read `Ceiling: none`. */
export function statesPick(ceilingLine: string): boolean {
  return !/^Ceiling:\s*none/i.test(ceilingLine.trim());
}

/** True for `Ceiling: none — <reason>`: a skip the planner could name. */
export function isNamedSkip(ceilingLine: string): boolean {
  return /^(?:Ceiling:\s*)?none\s*[—–-]+\s*\S/i.test(ceilingLine.trim());
}
