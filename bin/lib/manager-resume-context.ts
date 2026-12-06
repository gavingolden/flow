/**
 * What an orchestrator window is told after a `/clear`: the owner's active
 * standing instructions, holds and open escalations, word for word, each once.
 * They are read from the standing records, never summarised, so the window
 * resumes from what the owner said and not from a model's note about it.
 */

import {
  activeRecords,
  readStandingRecords,
  type StandingRecord,
} from "./manager-standing";

const HEADINGS: Array<[StandingRecord["kind"], string]> = [
  ["standing", "Standing instructions"],
  ["hold", "Holds"],
  ["escalation", "Open escalations"],
];

const INTRO =
  "Your orchestrator state from before the clear (labels are yours, escalations the judge's):";

function block(r: StandingRecord): string {
  const tag = r.kind === "escalation" && r.pr !== undefined ? ` #${r.pr}` : "";
  return `- ${r.label}${tag}\n${r.text}`;
}

function render(records: StandingRecord[], left: number): string {
  const parts = [INTRO];
  for (const [kind, heading] of HEADINGS) {
    const own = records.filter((r) => r.kind === kind);
    if (own.length > 0) parts.push(`${heading}\n${own.map(block).join("\n")}`);
  }
  if (left > 0) {
    parts.push(
      `(${left} older ${left === 1 ? "record" : "records"} left out to fit; see them with flow-manager-ctl standing list)`,
    );
  }
  return parts.join("\n\n");
}

/** Null when nothing is active; over `maxChars`, whole records are dropped oldest first and the count is said. */
export function renderResumeContext(
  home: string,
  maxChars: number,
): string | null {
  const records = activeRecords(readStandingRecords(home)).sort((a, b) =>
    a.ts.localeCompare(b.ts),
  );
  if (records.length === 0) return null;
  for (let drop = 0; drop < records.length; drop++) {
    const text = render(records.slice(drop), drop);
    if (text.length <= maxChars) return text;
  }
  return render([], records.length);
}
