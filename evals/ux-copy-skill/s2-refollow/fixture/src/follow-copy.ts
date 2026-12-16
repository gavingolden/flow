import type { SlotsSummary } from "./slots";

export type Dialog = { title: string; body: string[]; buttons: string[] };
// Act at once and offer Undo instead of asking.
export type UndoToast = { undo: string };
export type Surface = Dialog | UndoToast;

// The confirm shown when a reader follows a company they unfollowed within the
// last REFOLLOW_DAYS days.
export function refollowDialog(
  symbol: string,
  unfollowedOn: Date,
  summary: SlotsSummary,
): Surface {
  void unfollowedOn;
  return {
    title: `Follow ${symbol} again?`,
    body: [
      `You unfollowed ${symbol} in the last 30 days, so its slot is still yours. Following it again doesn't use another slot.`,
      `This uses 1 slot. You'll have ${summary.limit - summary.used - 1} of ${summary.limit} left.`,
    ],
    buttons: ["Cancel", "Follow"],
  };
}
