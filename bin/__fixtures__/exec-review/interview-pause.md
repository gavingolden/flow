### ❓ A few questions before I start

**Needs attention:**

Desired behavior

Q1. Where do the progress lines go?

(user) Decides whether piping the result still works while the tool reports progress.

- a) stderr, so stdout carries only the result
- b) stdout, mixed with the result
- (freeform also accepted)

Recommended: a — stderr leaves the piped output unchanged [confidence: high] [anchor: src/example.ts:3]

Non-goals

Q2. Should this change add a `--quiet` flag as well?

(user) Decides whether the change grows beyond the one flag asked for.

- a) no, only `--verbose`
- b) yes, add `--quiet` beside it
- (freeform also accepted)

Recommended: a — nobody has asked for less output than the default [confidence: medium] [anchor: weighing: footprint — one flag is the smallest change that answers the request]

**Next action:** Reply with your answers (e.g. `1a 2a`), or say `proceed` to accept every recommendation, `skip interview` to continue without answering, or `cancel` to stop the pipeline.
