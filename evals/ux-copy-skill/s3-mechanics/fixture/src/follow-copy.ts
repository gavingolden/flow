import { TYPICAL_MINUTES } from "./report-pipeline";

export type Panel = { title: string; body: string[]; buttons: string[] };

export const GENERATE_LABEL = "Generate report";

// The line and button on a company's page while it has no report yet.
export function reportPanel(symbol: string): Panel {
  throw new Error(`not written yet: ${symbol} ${TYPICAL_MINUTES}`);
}
