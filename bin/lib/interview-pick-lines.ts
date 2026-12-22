/** The finished chat pick lines for a saved interview round. */

import { openPickLines } from "./exec-review-blind";
import { findAnchor, pickBasis, stripAnchors } from "./pick-basis";

const CONFIDENCE = /\s*\[confidence:([^\]]*)\]/gi;

export function chatPickLine(saved: string): string {
  const bare = stripAnchors(saved);
  const [tag] = bare.matchAll(CONFIDENCE);
  const level = tag?.[1].trim();
  const line = bare
    .replace(CONFIDENCE, "")
    .trim()
    .replace(/^[-*]\s+/, "")
    .replace(/^\*\*Recommended:\*\*/, "Recommended:");
  const ending = [level, findAnchor(saved)?.text].filter(Boolean).join(", ");
  return ending ? `${line} (${ending})` : line;
}

export function renderPickLines(digest: string): {
  text: string;
  notes: string[];
} {
  const lines: string[] = [];
  const notes: string[] = [];
  for (const { id, saved, first, none } of openPickLines(digest)) {
    if (saved === null || first === null) {
      notes.push(
        `pick-lines: ${id} has no Recommended: line; add one with its basis and save again`,
      );
    } else if (
      // First line only, as the triage save check reads it.
      pickBasis(first) !== null ||
      (none && !/\[anchor:/i.test(saved))
    ) {
      lines.push(id, chatPickLine(saved));
    } else {
      notes.push(
        `pick-lines: ${id} has no basis on its Recommended: line; add one and save again`,
      );
    }
  }
  return { text: lines.join("\n"), notes };
}
