export const MONTHLY_READS = 100;

// Only opening a report spends a read. Following a company never does.
export function openReport(readsLeft: number): number {
  return readsLeft - 1;
}
