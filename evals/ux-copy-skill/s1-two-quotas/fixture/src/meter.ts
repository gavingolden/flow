import type { SlotsSummary } from "./slots";

// The persistent meter on the follows page.
export function slotsMeterLabel(summary: SlotsSummary): string {
  return `${summary.used} of ${summary.limit} slots used`;
}
