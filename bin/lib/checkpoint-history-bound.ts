/**
 * Size bounds for the rendered history: how many saved note bodies print in
 * full, and how the hook-sized brief trims the active-instruction list.
 * Pure — no I/O. Notes stay in the log untouched; only the render is bounded.
 */

export const NOTES_SHOWN_IN_FULL = 3;

export type ActiveItem = { text: string; standing: boolean };

/** Split notes (newest first) into those shown in full and those shown as a heading plus item statuses. */
export function boundNotes<T>(
  notesNewestFirst: T[],
  all: boolean,
): { full: T[]; headed: T[] } {
  if (all) return { full: notesNewestFirst, headed: [] };
  return {
    full: notesNewestFirst.slice(0, NOTES_SHOWN_IN_FULL),
    headed: notesNewestFirst.slice(NOTES_SHOWN_IN_FULL),
  };
}

export function omittedNotesLine(slug: string, count: number): string {
  return `${count} older note bodies omitted — run \`flow-checkpoint ${slug} --history --all\` to include them`;
}

const ACTIVE_HEADING = "## Active instructions\n\n";

export function activeSection(items: ActiveItem[]): string {
  return `${ACTIVE_HEADING}${items.length === 0 ? "none" : items.map((c) => c.text).join("\n")}`;
}

/**
 * The active-instruction section cut to `max` characters by dropping whole
 * one-time items from the tail. A standing item is never dropped and no item
 * is split, so a section of standing items alone may exceed `max`.
 */
export function activeSectionWithin(items: ActiveItem[], max: number): string {
  const kept = [...items];
  while (activeSection(kept).length > max) {
    let last = -1;
    for (let k = kept.length - 1; k >= 0; k--) {
      if (!kept[k].standing) {
        last = k;
        break;
      }
    }
    if (last === -1) break;
    kept.splice(last, 1);
  }
  return activeSection(kept);
}
