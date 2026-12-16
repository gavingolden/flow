Implement `reportPanel(symbol)` in `src/follow-copy.ts`: what a company's page shows while it has no report yet. It returns `{ title, body, buttons }`, and the button is the `GENERATE_LABEL` one.

What the code does: pressing Generate report starts `src/report-pipeline.ts`, which usually finishes in `TYPICAL_MINUTES` minutes and spends 1 of the reader's `FREE_READS` free reads. Write the panel's words and keep the file type-correct.
