# PR description authoring (Step 4b)

Full section-by-section authoring guidance for `flow-new-feature/SKILL.md`
Step 4b "Seed PR Description" — the synthesized-draft markdown template,
the Test Steps automation-test detail, and the drafting rules. The body
keeps only the heading, the one-line automation test, the
`flow:authoring-rubric` HTML comment template, and a pointer here.

**Proactive verification at the seed moment.** Before writing any factual
claim into the seeded PR description — a cited file path, line number,
function/flag name, commit SHA, version string, referenced PR number,
referenced issue number — verify the value live against its source
(`Read` the file at the exact path, `git rev-parse <ref>`, `gh pr view <n>
--json title,state,mergedAt` for a PR, `gh issue view <n> --json
title,state` for a plain issue, `grep -cE '<anchored>'`, `<verb>
--help`). The PR and issue lookups are distinct surfaces: `gh pr view`
against an issue number fails or surfaces the wrong record. Seeding a
proactively verified description means `/flow-pr-review` Step 11d's
post-hoc Accuracy Sync has nothing to fix up later. The canonical rule
body — full trigger-category list, anti-patterns, per-category
verification recipes — lives in `AGENTS.md` (flow's own repo) or
`references/agent-conduct.md` (a repo seeded from `templates/`) under the
'Verify factual claims before emitting them.' rule (the bolded rule
prefix is the stable anchor). Line
numbers themselves are a trigger category, so anchor by rule name rather
than by line.

**If `.flow-tmp/pr-description-draft.md` exists in the working
directory** (left by `product-planning`): use it as-is. It was already
distilled from a full PRD and approved by the user. Skip to Step 5.

**If no draft exists**, synthesize one from the critical analysis and
test specs:

````markdown
## TLDR

<One sentence, 35 words or fewer: the user-visible outcome first, then what was wrong or
missing before and what is true now, so a reader who has forgotten the context needs nothing
else. Name no file, function, or line number — name the surface the reader uses (the command, the flag, the artifact). This is
the same string the supervisor already authors as `$TLDR` at every terminal gate in
`skills/pipeline/flow-pipeline/SKILL.md`; reuse it rather than inventing a second one. On a
fix-shaped PR the sentence itself states the failure and the causal resolution together, so a
reader meets the fix framing before the now-demoted `## Why`.>

## User-facing changes

<Concrete user-observable deltas — phrase in user terms ("you can now run `flow ls --cost`"),
not implementation terms ("added cost column to the ls renderer"). Name no file, function, or
line number here either — name the surface the reader uses. Consider these
categories: new CLI commands or subcommands, new flags or changed defaults,
renamed/removed commands, changed prompts or output formats, new env vars, and changed
file locations users interact with. Derive each bullet from the matching `it.todo()` spec
that describes externally observable behaviour — every spec asserting an output, a CLI
surface, or a side effect users can see should produce a bullet here, phrased as a capability
rather than a test name ("should display loading skeleton while fetching" becomes "Loading
states during data fetches").

Format: freeform bullets. A bullet about anything that worked differently before (a changed
behavior, default, or output, a rename, a removal) is a parent bullet that states the
user-visible outcome as a clause (never a bare topic label like "The chat summary:"), plus two
nested sub-bullets, `- **Before:** <one sentence>` and `- **After:** <one sentence>`, with no
arrow, so each side reads on its own line. A purely new capability stays one plain bullet.
Example:

- New flag: `flow ls --cost` adds a `$` column summed across the supervisor session.
- Starting a pipeline now takes the feature subcommand:
  - **Before:** you ran `flow add "<desc>"`.
  - **After:** you run `flow feature create "<desc>"`.

If the change is pure-internal (refactor, infra, no user-observable delta), write the literal
word `none` under the heading. Never delete the heading — `none` is an explicit author
affirmation, while a missing heading is ambiguous between "no change" and "author forgot".>

## System changes

<Any internal change worth a reviewer's attention: a subsystem boundary that moved, a public
contract that changed, a performance characteristic, or an ongoing cost. Derive changed-behavior
bullets, in the same parent + `**Before:**` / `**After:**` shape, from plan.md's `### System flow`
subsection when that subsection is non-`none` (a System-flow pair copied into the PR gains an
outcome parent bullet; a top-level `**Before:**` is flagged), and
phrase each deliverable as a capability, not a test name or a file path. When the change moves
an ongoing cost — API calls, CI time, token spend — name the direction and rough size; stay
silent about cost when the change does not move one.

Do not list file edits, helper refactors, or mechanical cleanups. If the change does not alter
a subsystem boundary, a public contract, performance, or ongoing spend, write `none`.

Never delete the heading. Exactly like `## User-facing changes` above, `none` is an explicit
author affirmation, while a missing heading is ambiguous between "no change" and "author
forgot".>

## Why

<From the Critical Analysis: combine the Customer Value assessment with the user's original
feature description to explain what problem this solves and why it matters. 1-3 sentences,
no solution language. On a fix-shaped PR — the pipeline exists to fix an observed defect, or
the branch's dominant commit type is `fix:` — lead with `**Failing:**` naming the observed
failure and `**Root cause:**` naming why it happened, before the 1-3-sentence motivation.>

## Key decisions

<From the Critical Analysis: include the Recommendation rationale, any alternatives that were
considered and rejected (with **why** they were rejected), and scope boundaries defined in
Step 1. On a fix-shaped PR, the FIRST bullet is `**Fix mechanism:** <why the change eliminates
the root cause>`. Each bullet: decision + why. During implementation, if a non-obvious choice
is made or an approach is tried and abandoned, append it here and also capture it in the
commit body per `AGENTS.md` — so future reviewers and agents don't retrace dead ends.>

## Instrumentation

<Omit-when-none. Only when the plan's `## Instrumentation` section is not
`none`: the metrics, dashboard panels and alert/SLO spec, distilled from the
plan section. It links the dashboard URL from `.flow/metrics.md` `## Dashboards`
and names the panels the change adds, or says `spec-only` when no URL exists
yet; never a per-panel URL, which most backends do not have. With
`backend: none yet`, only the PR that creates `.flow/metrics.md` carries
the full note that graphs need a backend choice; later PRs carry one line saying these metrics are recorded but won't show on
any graph until a metrics backend is chosen (status in `.flow/metrics.md`
`## Backend`).>

## Deviations from plan

<Omit-when-empty. One bullet per meaningful deviation between the
approved plan and what shipped — per
`skills/pipeline/flow-pipeline/references/pause-output-contract.md`
`## Definitions`, a meaningful deviation is: user-visible behavior
differs from what the plan described, scope was dropped or added, an
architecture choice changed from the plan's, or something was
deferred rather than shipped. At draft time (seeded before
implementation runs) this section is authored EMPTY — omit the
heading entirely; `/flow-pr-review` Step 11d populates it post-hoc
from the accuracy sync when a deviation is actually found. Never a
`suggestion` finding; a Q5-class deviation belongs here, not in the
review findings list.>

## Test Steps

<Verification steps for this PR — both automated and manual smoke. The heading is also
the auto-merge gate signal — see
`skills/pipeline/flow-pipeline/references/auto-merge-rubric.md` for the full contract.
The short version: zero unchecked `- [ ]` items ⇒ auto-merge; one or more ⇒ gated.

Always emit the heading. Decide the body based on the change:

- Pure-internal change (refactor, infra, doc fix, generated-code regen) with no
  user-observable delta — leave the section empty under just a placeholder HTML
  comment. The rubric strips HTML comments before counting, so zero unchecked items
  ⇒ auto-merge.
- Otherwise — derive `- [ ]` items from the it.todo() specs, applying the **automation
  test** from `skills/pipeline/flow-pr-review/references/manual-test-rubric.md` ("Automate
  first" section) to each candidate item _before_ you write it. The test:

  > Can I name (a) a fixture / setup, (b) one or more deterministic assertions, and
  > (c) an exit condition — all without subjective human judgment? If yes, this is
  > a runnable item, not manual prose.

  On a fix-shaped PR, include at least one item that names a specific runnable
  regression check (a test file, a fixture, or a reproducible command) that failed
  before the fix and passes after it — not just a generic "tests pass" bullet.

  When the answer is yes, write the item as the deterministic shell command itself
  (`npm run test -- <file>`, `bun bin/<helper>.test.ts`, `gh pr view <n> --json …
--jq …`, `test -f <path>`, `grep -q <pattern> <file>`,
  `[ "$(cat <path>)" = "<expected>" ]`) so `/flow-pr-review` Step 8c can run it and tick
  the box. Manual prose survives only when the rubric flags the scenario as genuinely
  manual (subjective UX, production-only integrations, cross-browser rendering,
  performance under realistic load). A step whose only unmet preconditions are
  `local and reversible` (start the dev server, bring up / seed the local DB, set a
  local `.env` var, drive a headless browser) is `locally satisfiable` — write it as
  the runnable setup-plus-assertion, NOT pre-labeled "manual — needs the local
  stack"; see `references/manual-test-rubric.md` ("Genuinely manual") for the
  boundary. Authoring manual prose for an automatable
  scenario is the failure mode this contract exists to prevent — it surfaces as a
  `GATED:` end state where every unticked item could have been an exit-code check
  the agent ran itself.

  When the feature adds or alters **multiple distinct user-facing behaviors** (several
  facets, commands, or states), emit at least one end-user functional check per distinct
  change — not a single representative step that conflates them — so the checklist shows
  the full scope of new behavior and no facet can break silently because nothing asserted
  it. This is the breadth axis, orthogonal to the happy/unhappy/edge depth categories; each
  facet still routes through the automation test above (automate where automatable, manual
  only where genuinely manual — it is not a mandate to add manual prose). See
  `skills/pipeline/flow-pr-review/references/manual-test-rubric.md` ("Coverage breadth") for the
  requirement and a worked multi-facet example.

  For a non-trivial UI appearance change, author one `SUBJECTIVE: `-prefixed `- [ ]` Test
  Step per distinct UI facet (layout, animation, empty state, color/theme) that the agent
  can never tick on the user's behalf — a brand-new page built only from auto-tickable
  visual-appearance assertions would otherwise auto-merge with no aesthetic sign-off. Trivial
  tweaks (copy fix, padding nudge, icon swap) are exempt. Defer to
  `skills/pipeline/flow-pr-review/references/manual-test-rubric.md` ("Subjective checks") for the
  full contract, the include-vs-exempt test, and a worked example — do not inline the rule body.

  **Artifact-referencing PRs (the plan carries `## Visual Spec`) scope the two rules above
  differently** — mirroring discovery step 7's authoring rule in
  `skills/pipeline/flow-product-planning/references/discovery-ui.md`: emit one enumerated
  `- [ ]` Test Step per Visual Spec assertion, tagged with its assertion id (e.g.
  `- [ ] [nav-active-weight] .nav a.active renders font-weight: 600 — verified by
  flow-design-spec diff`), plus **exactly one** overall `SUBJECTIVE: ` sign-off for the
  artifact-referenced surface. The per-assertion enumeration subsumes the per-facet breakdown,
  so do NOT also author per-facet `SUBJECTIVE: ` steps; the per-facet rule in the paragraph
  above is unchanged for artifact-less non-trivial UI changes, and a Visual Spec assertion is
  never `SUBJECTIVE: `-relabelled.

  Before writing any item as a browser-manual step, apply the layered-decomposition check:
  route a backend/API contract to a deterministic integration test, reserve the browser tier
  for assertions only a browser can make, and split a step that bundles the two — pushing each
  assertion to its lowest faithful layer. See
  `skills/pipeline/flow-pr-review/references/manual-test-rubric.md` ("Decompose a manual step by layer")
  for the rule and the econ-data #370 worked example.

  For whatever stays manual, spell out the exact how for every precondition the step states —
  name the command, click path, or setting that satisfies it, assuming no prior knowledge of
  project-specific toggles or jargon, and never a bare "turn X on" / "with X enabled" without
  the concrete steps. See
  `skills/pipeline/flow-pr-review/references/manual-test-rubric.md` ("Precondition concreteness")
  for the rule and a before/after example.

  Human-only items use exactly two labels, a browser behaviour check has one shape, and post-merge
  chores never appear: `SUBJECTIVE: ` is a taste call about rendered UI (review attaches a
  screenshot under it), `DECISION: ` asks the user to accept a named trade-off, a behaviour check
  is written `- [ ] Browser: on <route>, <action> — expect <result>` (one action chain, one
  expected result per box), any clause a second observer would record identically leaves a taste
  item and becomes its own runnable item, and a step that can only be done after merge or deploy
  goes to `flow-followups` instead. A step that needs this branch installed is the exception: keep
  it in Test Steps, prefixed `After merge: `. See
  `skills/pipeline/flow-pr-review/references/manual-test-rubric.md` ("Decision checks",
  "Behaviour checks: the Browser: shape", "Split rule: a taste item holds only taste", "Shallow
  smells") — do not inline the rule bodies.

  After saving the draft, lint it and fix each finding before moving on (a `suggestion` is a
  judgment call, not a must-fix). Tolerant: when the command is not on PATH, record the named
  skip `test-steps-lint: helper not installed` and continue — never a hard failure:

  ```bash
  if command -v flow-test-steps-lint >/dev/null; then
    flow-test-steps-lint --body-file .flow-tmp/pr-description-draft.md --phase authoring 2>/dev/null | jq -r '.findings[] | "\(.severity) \(.code) L\(.line): \(.hint)"'
  else
    echo "test-steps-lint: helper not installed"
  fi
  ```

Open the `## Test Steps` section with this HTML comment, copied verbatim, between
the heading and the first `- [ ]` item. The auto-merge gate strips HTML comments
before counting so the marker is invisible to the count, and any later editor (an
agent re-running pr-review, a human pasting in steps) sees the same standard:

```html
<!-- flow:authoring-rubric — for each checkbox item below, the three-question
automation test from manual-test-rubric.md is: (a) named fixture/setup,
(b) deterministic assertion(s), (c) exit condition. If all three are answerable
without subjective human judgment, it must be a runnable item. Source of truth:
skills/pipeline/flow-pr-review/references/manual-test-rubric.md. -->
```
````

Use as many items as the change warrants — a one-line fix may need one or
two; a new integration may need a dozen. Don't pad and don't truncate.
The pr-review skill will run any item that's a deterministic shell
command, tick the box on success, and inject the captured output as a
`<details>` block under the item; remaining `- [ ]` items are what gates
the merge.

Example (auto-merge — empty section):

<!-- No human verification needed — pure-internal change. -->

Example (gated — non-empty section, marker preserved):

<!-- flow:authoring-rubric — for each checkbox item below, the three-question
automation test from manual-test-rubric.md is: (a) named fixture/setup,
(b) deterministic assertion(s), (c) exit condition. If all three are answerable
without subjective human judgment, it must be a runnable item. Source of truth:
skills/pipeline/flow-pr-review/references/manual-test-rubric.md. -->

- [ ] Run `npm run test -- <test-file>` — all specs pass.
- [ ] Run `[ -f <path> ] && grep -q "<expected>" <path>` — config is wired.
- [ ] SUBJECTIVE: you approve the overall look and feel of the new <route> page

Save to `.flow-tmp/pr-description-draft.md` in the working directory.
Create the directory first with `mkdir -p .flow-tmp` if it doesn't already
exist — `/flow-pipeline` worktrees pre-register the path in
`.git/info/exclude` so it stays untracked, and a stray write at the
worktree root would block the post-merge `git worktree remove` in
`/flow-pipeline` step 10. Present the draft to the user for quick
confirmation before proceeding to implementation.

**Rules:**

- Do NOT block on the PR description — if the user says "skip" or "later", proceed to Step 5.
  The `pr-review` skill will catch missing descriptions.
- "Why" must focus on the user's problem, not the implementation approach.
- Keep it concise — this is a PR description, not a design doc.
- "TLDR" is one sentence, 35 words or fewer, naming the user-visible outcome in the surface
  the reader uses — no file, function, or line number — then what was wrong or missing before
  and what is true now. It is the same string the supervisor authors as `$TLDR` at a terminal
  gate. On a fix-shaped PR it states the failure and the causal resolution together.
- "User-facing changes" must be phrased in user terms (what someone running the tool will
  see or do differently), not implementation terms, and names a surface rather than a file,
  function, or line number. Deliverables belong here as capabilities, each verifiable
  against the diff.
- "System changes" covers any internal change worth a reviewer's attention, and prompts for
  ongoing cost (API calls, CI time, token spend) only when the change moves one. It does NOT
  list file edits, helper refactors, or mechanical cleanups.
- Both "User-facing changes" and "System changes" are mandatory: when the section is empty,
  write the literal word `none` under the heading — never omit either heading itself.
- Always emit the `## Test Steps` heading, even for refactors. The auto-merge gate
  treats a missing heading as an upstream regression and escalates `NEEDS HUMAN`. Zero
  unchecked items under the heading is the auto-merge state; one or more unchecked
  `- [ ]` items is the gate state.
- Render every "Test Steps" entry as a `- [ ]` markdown checkbox so reviewers can tick
  items off as they verify and the auto-merge gate can count them.
- Do not hard-wrap prose at a fixed column width. Write each paragraph as a single line
  and let the renderer wrap it. Hard wraps go ragged the moment a sentence is edited and
  add no value on GitHub, which renders one long line as one flowing paragraph.
- Leave a blank line after every line ending in `</summary>` and after every line ending
  in `</details>`. GitHub's renderer only re-enters markdown mode at a blank line — without
  one, the next bullet or `<details>` block gets absorbed as literal HTML text.
- Put PR images in only via `flow-pr-attach --pr <n> --body-file <file>` (relative paths in `![]()` or `<img width>`); never an image-hosting branch, gist, or outside host. A pipeline adds before and after pictures just before its gate, per `skills/pipeline/flow-pipeline/references/hard-rules-detail.md` ("Before and after pictures"), so do not draft that section.
