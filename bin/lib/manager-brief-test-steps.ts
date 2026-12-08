/**
 * The open Test Steps of a PR body, as the manager's brief carries them: each
 * unticked step with its own instructions and screenshot references, never the
 * captured evidence. Step bounds come from `parseTestStepSpans`, so sub-bullets
 * after a blank line are kept. A nested `- [ ]` under a step is its own step,
 * exactly as the parser reads it.
 */

import { parseTestStepSpans, type StepKind } from "./test-steps-parse";

export type OpenTestStep = {
  kind: StepKind;
  text: string;
  images: { alt: string; ref: string }[];
};

export type TestStepCounts = {
  open: number;
  ticked: number;
  afterMerge: number;
};

const STEP_CHAR_LIMIT = 600;
const EVIDENCE_MARKER = "<!-- flow:evidence -->";

function instructions(raw: string): string {
  const marker = raw.indexOf(EVIDENCE_MARKER);
  const own = marker === -1 ? raw : raw.slice(0, marker);
  const text = own
    .replace(/<details[\s\S]*?(?:<\/details>|$)/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > STEP_CHAR_LIMIT
    ? `${text.slice(0, STEP_CHAR_LIMIT)} (cut)`
    : text;
}

/** Null when the body has no `## Test Steps` heading. */
export function openTestSteps(
  body: string,
): { openTestSteps: OpenTestStep[]; testStepCounts: TestStepCounts } | null {
  const { headingPresent, steps, spans } = parseTestStepSpans(body);
  if (!headingPresent) return null;
  const lines = body.split("\n");
  const open: OpenTestStep[] = [];
  const counts: TestStepCounts = { open: 0, ticked: 0, afterMerge: 0 };
  steps.forEach((step, i) => {
    if (step.checked) {
      counts.ticked++;
      return;
    }
    if (step.kind === "after-merge") {
      counts.afterMerge++;
      return;
    }
    counts.open++;
    const { from, end } = spans[i];
    const raw = from > 0 ? lines.slice(from - 1, end).join("\n") : step.text;
    open.push({
      kind: step.kind,
      text: instructions(raw).replace(/^\s*-\s+\[ \]\s+/, ""),
      images: step.images,
    });
  });
  return { openTestSteps: open, testStepCounts: counts };
}
