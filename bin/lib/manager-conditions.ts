/**
 * An approve's numbered conditions, appended to the plan under one fixed
 * top-level heading. The plan review hashes four inputs, each read up to the
 * next `#` or `##` line, so a new `#` section after them changes nothing it
 * hashes; every condition is one list line that cannot itself start a heading.
 */

export const CONDITIONS_HEADING = "# Approval conditions";

const HEADING = /^# Approval conditions\s*$/;
const NEXT_SECTION = /^#{1,2} /;
const ENTRY = /^- \*\*C(\d+)\*\* \(([^)\s]+)\): /;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function appendConditions(
  planText: string,
  conditions: string[],
  decisionId: string,
): { text: string; ids: string[] } {
  const lines = planText.split("\n");
  const start = lines.findIndex((l) => HEADING.test(l));
  let end = lines.length;
  for (let i = start + 1; start >= 0 && i < lines.length; i++) {
    if (NEXT_SECTION.test(lines[i])) {
      end = i;
      break;
    }
  }
  const existing = (
    start < 0 ? [] : lines.slice(start + 1, end).map((l) => ENTRY.exec(l))
  ).filter((m): m is RegExpExecArray => m !== null);
  const mine = existing.filter((m) => m[2] === decisionId);
  if (mine.length > 0) {
    return { text: planText, ids: mine.map((m) => `C${m[1]}`) };
  }
  const texts = conditions.map(oneLine).filter((c) => c !== "");
  if (texts.length === 0) return { text: planText, ids: [] };

  const first = Math.max(0, ...existing.map((m) => Number(m[1]))) + 1;
  const ids = texts.map((_, i) => `C${first + i}`);
  const added = texts.map((t, i) => `- **${ids[i]}** (${decisionId}): ${t}`);
  if (start < 0) {
    const body = planText.replace(/\s+$/, "");
    return {
      text: `${body}${body === "" ? "" : "\n\n"}${CONDITIONS_HEADING}\n\n${added.join("\n")}\n`,
      ids,
    };
  }
  let at = end;
  while (at > start + 1 && lines[at - 1].trim() === "") at--;
  const rest = lines.slice(at);
  return {
    text: [...lines.slice(0, at), ...added, ...rest].join("\n"),
    ids,
  };
}

/** The plan without its approval-conditions section, trailing blank lines trimmed, so a digest of the judged plan ignores what an approve appends. */
export function withoutConditions(planText: string): string {
  const lines = planText.split("\n");
  const start = lines.findIndex((l) => HEADING.test(l));
  if (start < 0) return planText.replace(/\s+$/, "");
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (NEXT_SECTION.test(lines[i])) {
      end = i;
      break;
    }
  }
  return [...lines.slice(0, start), ...lines.slice(end)]
    .join("\n")
    .replace(/\s+$/, "");
}
