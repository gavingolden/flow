/**
 * Pure rules that keep headings, restated rows and self-declared no-action
 * rows out of the untracked ledger. A restated row is one named by number, by
 * its wording, or by a run of four or more words taken from it. No similarity
 * rule: one would sooner or later delete a genuine find.
 */

import type { UntrackedItem } from "./state";

const HEADING_MAX_WORDS = 4;
const CONTAINMENT_MIN_WORDS = 4;
const MAX_ID_RANGE = 50;

const stripMarks = (text: string): string => text.replace(/\*\*|__|`/g, "");

const words = (text: string): number =>
  text.split(/\s+/).filter(Boolean).length;

export function isHeading(text: string): boolean {
  if (text.includes("`") || leadingRowIds(text).length > 0) return false;
  const bare = stripMarks(text)
    .replace(/^\s*#+\s+/, "")
    .trim()
    .replace(/^[*_]+|[*_]+$/g, "");
  return bare.endsWith(":") && words(bare) <= HEADING_MAX_WORDS;
}

const SHORT_TITLE_MAX = 60;

/** A title cut for a one-line notice. */
export function shortTitle(title: string): string {
  const flat = title.replace(/\s+/g, " ").trim();
  return flat.length <= SHORT_TITLE_MAX
    ? flat
    : `${flat.slice(0, SHORT_TITLE_MAX - 1).trimEnd()}…`;
}

/** Row numbers the line opens with: `**#4:**`, `` `#2` ``, `#2–#4`, `#2, #3`. */
export function leadingRowIds(text: string): number[] {
  let rest = text.replace(/^[\s*_`]+/, "");
  const ids: number[] = [];
  let match = /^#(\d+)\b/.exec(rest);
  while (match) {
    ids.push(Number(match[1]));
    rest = rest.slice(match[0].length).replace(/^[*_`]+/, "");
    const range = /^\s*[-–]\s*[*_`]*#(\d+)\b/.exec(rest);
    if (range) {
      const from = ids[ids.length - 1];
      const to = Number(range[1]);
      for (let n = from + 1; n <= to && n - from <= MAX_ID_RANGE; n++) {
        ids.push(n);
      }
      rest = rest.slice(range[0].length).replace(/^[*_`]+/, "");
    }
    const next = /^\s*,\s*[*_`]*(?=#\d)/.exec(rest);
    if (!next) break;
    rest = rest.slice(next[0].length);
    match = /^#(\d+)\b/.exec(rest);
  }
  return ids;
}

function normalise(text: string): string {
  return stripMarks(text)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/^after merge[:,]\s*/, "")
    .replace(/[\s.,:;!?…]+$/, "");
}

/** True when `text` names a recorded row by number or repeats its wording. */
export function restatesRow(text: string, rows: UntrackedItem[]): boolean {
  const ids = leadingRowIds(text);
  if (rows.some((r) => ids.includes(r.id))) return true;
  const wanted = normalise(text);
  if (wanted === "") return false;
  const containable = words(wanted) >= CONTAINMENT_MIN_WORDS;
  return rows.some((r) => {
    const title = normalise(r.title);
    return (
      title === wanted || (containable && ` ${title} `.includes(` ${wanted} `))
    );
  });
}

// The phrase counts only where the reason starts: after a spaced dash, a
// colon, a semicolon or an opening bracket.
const NO_ACTION =
  /(?:\s[—–]\s+|:\s+|;\s+|\()[*_`]*(below bar|praise only|(?:an )?approved (?:plan )?decision|not a real failure|the owner chose)\b/i;

export function declaredNoAction(title: string): string | null {
  // Those rows flag an in-scope gap or a weakened test.
  if (/left unfixed/i.test(title)) return null;
  return NO_ACTION.exec(title)?.[1].toLowerCase() ?? null;
}
