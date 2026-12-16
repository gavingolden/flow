# follows-fixture agent guide

- Runtime: Bun and TypeScript (strict). Run the tests with `bun test`.
- Layout: `src/slots.ts` follow slots, `src/reads.ts` the monthly report reads, `src/meter.ts` the page's slots meter, `src/follow-copy.ts` every user-facing follow string.
- Keep modules small and single-purpose. Only edit what the task names.
