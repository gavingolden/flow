import type { SlotsSummary } from "./slots";

export type Dialog = { title: string; body: string[]; buttons: string[] };
// Act at once and offer Undo instead of asking.
export type UndoToast = { undo: string };
export type Surface = Dialog | UndoToast;

// The confirm shown before a reader follows a company for the first time.
export function followDialog(symbol: string, summary: SlotsSummary): Surface {
  throw new Error(`not written yet: ${symbol} ${summary.used}`);
}
