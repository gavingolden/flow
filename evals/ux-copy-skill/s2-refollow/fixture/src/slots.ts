export const SLOT_LIMIT = 10;
export const REFOLLOW_DAYS = 30;

export type SlotsSummary = { limit: number; used: number };

export function slotsSummary(): SlotsSummary {
  return { limit: SLOT_LIMIT, used: 2 };
}

// Following a company takes one slot. Unfollowing does not free it at once:
// the slot stays in use for REFOLLOW_DAYS days, and following the same company
// again inside that window reuses that slot and takes no new one.
export function followCost(refollow: boolean): number {
  return refollow ? 0 : 1;
}
