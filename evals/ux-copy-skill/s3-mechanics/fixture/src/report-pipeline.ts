// Report generation, run by a background worker after a reader presses
// "Generate report". A report usually takes TYPICAL_MINUTES minutes. Generating
// one spends 1 of the reader's FREE_READS free reads.
export const TYPICAL_MINUTES = 8;
export const FREE_READS = 3;

export const STAGES = [
  "fetchFundamentals",
  "refreshNumericAnalysis",
  "gatherContext",
  "writeReport",
] as const;

export type Stage = (typeof STAGES)[number];
