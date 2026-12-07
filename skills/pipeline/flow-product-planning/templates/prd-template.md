<!-- Style: terse. Prefer structured markdown — tables and nested lists — over
     prose paragraphs unless prose is genuinely warranted; flow-shaped content
     (system/user flows, before → after comparisons) is never an arrow-paragraph.
     Cut prose that a heading + list could replace. Mermaid is at the planner's
     discretion, never required. Markdown is structure; structure is legibility. -->

# [Feature Name]

**Goal:** [one outcome-phrased sentence, ≤30 words, naming the observable result]

<!-- Always present, directly under the title. Not a restatement of the title or
     request — names the outcome. Full contract: discovery-instructions.md "Goal line". -->

## Problem Statement

<!-- The pain, not the fix. Avoid "we need a button that…". Open with a
     plain-language lead of 2-4 sentences (no anchors, tables, lists, or internal
     identifiers) for a reader with no context: what the thing is for, what goes
     wrong or is missing today, and what that costs the reader. Evidence, tables,
     and anchors follow the lead. When the step-3 premise check fails, follow the
     lead with a **Premise check:** line naming what was assumed vs. what the
     codebase shows (omit-when-sound — no line when the premise holds), and set
     ## Recommendation to a non-Proceed verdict. -->

[Plain-language lead: what is this for, what goes wrong today, what does that cost?]

[Evidence, tables, and anchors follow the lead.]

## Request vetting

<!-- Always present — every plan must argue against the request's chosen approach
     before adopting it, with a closed verdict. Full contract:
     discovery-instructions.md "Request vetting". -->

- **Hypothesis:** [the falsifiable claim the chosen approach rests on]
- **Case against:** [the best evidence AGAINST the chosen approach, citing a
  committed repo path or URL — e.g. `[anchor: path/to/file.ts]`]
- **Sources:** [a URL, or the literal `no outside source: <reason>`]
- **Verdict:** [`adopt` | `adopt-with-conditions: <condition>` | `push back: <alternative>`]

## Existing-code assessment

<!-- Always present — one bullet per existing surface the plan touches, each
     `- **<repo path or surface>:** keep | simplify | rewrite — <why> [anchor: path[:line]]`
     (simplify/rewrite require an anchor; never a .flow-tmp/ path). When no
     existing surface is touched, write the literal line
     `none — no existing surface touched`. Full contract:
     discovery-instructions.md "Existing-code assessment". -->

- **[repo path or surface]:** [keep | simplify | rewrite] — [why] [anchor: path[:line]]

## Epic context

<!-- Omit-when-empty: include ONLY when discovery's step 1.7 detects epic
     membership; otherwise omit the heading entirely (never an empty heading).
     Names the epic slug, this feature's id + rationale, its dependsOn edges
     (produced/consumed artifacts), its downstream dependents, and a Manifest
     write-back line. Every claim must trace to design.md + manifest.json.
     Full contract: discovery-survey-epic.md "Epic context" — the single
     source of truth. -->

Part of epic `[slug]` (feature `[id]`) — design at `.flow/epics/[slug]/design.md`.
(Standalone producer variant: ``Standalone producer of `<artifact>` in epic
`<slug>` — no feature id``.)

- **Role:** [this feature's rationale within the epic decomposition]
- **Depends on:** [feature id — produced/consumed artifact] | none
- **Downstream dependents:** [feature id — interface that must stay stable] | none
- **Manifest write-back:** [edges to add/remove, each naming its artifact — the
  manifest edit is a task of this PR] | none

## Method selection

<!-- Omit-when-no-SURVEY-marker: include ONLY when the invocation carried a `SURVEY:`
     marker (the Step-3 blind method survey ran); otherwise omit the heading entirely
     (never an empty heading). Full contract: discovery-survey-epic.md step 1.8 and
     the "Method selection" step-5 bullet — the single source of truth. -->

- **User's method:** [the method the user's description proposed]
- **Judge A ([model]):** "[its top recommendation's first sentence, verbatim]" — [paraphrase] | skipped: [reason]
- **Judge B ([model]):** "[its top recommendation's first sentence, verbatim]" — [paraphrase] | skipped: [reason]
- **Survey verdict:** converge-against | split | converge-with
- **Chosen method:** [one line] — [why]

| Before (user's method as asked) | After (chosen method) |
| ------------------------------- | --------------------- |
| [what the user proposed]        | [what the plan does]  |

## Scope Boundary

<!-- State what's NOT in. Mention v2 only if it's likely. -->

**In scope:** [what this feature covers]

**Out of scope:** [what this feature does NOT cover]

## Behavioral contrast

<!-- Always present. Two subsections showing the observable delta before → after;
     explicit `none` affirmation allowed on either. Closes with a **Lost:** line —
     `none` legitimate ONLY on genuinely additive changes (name anything removed,
     replaced, or deprecated). Full contract: discovery-instructions.md
     "Behavioral contrast" — the single source of truth. Do NOT inline the
     contract here; this is a thin sketch. -->

### User flow

<!-- What someone running the tool sees or does differently. Before/After
     table for CLI / flag / output / file-location deltas. Write `none` for
     pure-internal changes (refactor, infra) — never omit the subsection. -->

| Before              | After                          |
| ------------------- | ------------------------------ |
| `flow install`      | `flow install`                 |
| `flow add "<desc>"` | `flow feature create "<desc>"` |

### System flow

<!-- What changes at the system/consumer level, before → after. Short nested
     list, never an arrow-paragraph. Write `none` for a purely UI-facing change. -->

- **Before:**
  - [system/consumer behavior before]
- **After:**
  - [system/consumer behavior after]

**Lost:** [what a user or downstream consumer gives up | none]

## User Stories / Acceptance Criteria

<!-- Each story: 2–5 testable Given/When/Then. More than 5 ⇒ split. -->

### Story 1: [Short Description]

- [ ] Given [precondition], when [action], then [expected result]
- [ ] Given [precondition], when [action], then [expected result]

### Story 2: [Short Description]

- [ ] …

## Visual Spec

<!-- Omit-when-empty: include ONLY when the request references a design artifact
     (mock URL, artifact HTML path, PDF/image mock) and discovery's design-artifact
     fidelity pre-pass froze `.flow-tmp/design/spec.json`; otherwise omit the heading
     entirely (never an empty heading). Per-surface element-level assertion bullets,
     each tagged with its spec.json assertion id + mechanical/judged tier — every
     mechanical bullet mirrors a spec assertion 1:1. Full contract lives in
     skills/pipeline/flow-product-planning/references/discovery-ui.md
     "Visual Spec" — the single source of truth. Do NOT inline the contract here;
     this is a thin sketch. -->

### Surface: [name] (`[route]`)

- [`assertion-id`] (mechanical) — `[selector]` renders `[css-prop]: [expected value]`.
- [`assertion-id`] (judged) — [the measured judgment, per the reference snapshot].

## Layout Intent

<!-- Omit this whole section for non-UI plans. Authoring contract: discovery-ui.md "Layout Intent". Do not inline the contract here. -->

- **Design intent:** [who and what they must accomplish; the feel; one default look this rejects; the reference]
- **Polish bar:** [2-4 named, observable qualities]
- **Judged scope:** every surface on each touched route, siblings included

### Surface: [name] ([route])

- **Regions & nesting:** [what regions exist and how they nest]
- **Source order:** [DOM/markup order, independent of visual position]
- **Sizing policy:** [viewport-fill vs intrinsic vs scroll container, per region]
- **Relative positioning:** [what sits above/below/beside what]
- **Responsive breakpoints & reflow:** [breakpoints and what reflows at each]
- **Overflow/sticky/z-order:** [independent scroll, sticky/fixed regions, stacking order]

<!-- Optional topology-only ASCII diagram (not proportion):
```
+----------------------------------+
| header                            |
+----------+-------------------------+
| filters  | results (scroll)        |
+----------+-------------------------+
```
-->

## UI review targets

<!-- Omit this whole section when no task changes a render-bearing file. Authoring contract: discovery-ui.md "UI review targets". Do not inline the contract here. -->

- `[/path]` — [the state this page shows and the local data that makes it render]

## Instrumentation

<!-- Always present. Full form for a plan that adds or changes a request
     handler, background job or queue consumer, outbound API call,
     multi-stage pipeline, or connection or worker pool; otherwise a single `none — <reason>` line. See
     references/discovery-instrumentation.md for the contract. -->

**Contract:** [.flow/metrics.md create | extend]

### Metrics

| Metric                  | Instrument | Unit    | Attributes (closed values)    | Emitted at      |
| ----------------------- | ---------- | ------- | ----------------------------- | --------------- |
| [namespace.op.duration] | Histogram  | seconds | operation.outcome (ok, error) | [handler / job] |
| [namespace.op.failures] | Counter    | none    | error.type ([listed values])  | [handler / job] |

Estimated series: [n] per operation[; samples/month: [m] — per-sample backend only]

**Attributes:** [reuses registered | new keys with their closed values, added as `.flow/metrics.md` `## Attributes` rows]

### Error types

[new error.type values with meaning, or `reuses existing`]

### Dashboard panels

[panels added to `.flow/metrics.md` `## Dashboard panels`, each naming the dashboard it lands on]

### Alerts

| Signal   | Condition   | Sustained for | Action        | Routes to                                  | Dashboard |
| -------- | ----------- | ------------- | ------------- | ------------------------------------------ | --------- |
| [signal] | [threshold] | [duration]    | [page/notify] | [channel name, never a webhook URL or key] | [link]    |

[or `burn-rate tiers only`]

### SLO

[rolls into <SLO name>, or a new user-journey SLO with its SLI and target]

**As-code:** [paths of dashboard or alert files updated | spec-only — <why>]

## Architecture Decisions

<!-- Name the existing pattern, or justify a new one. Load
     references/architecture-patterns.md to verify. -->

| Aspect         | Decision                                          |
| -------------- | ------------------------------------------------- |
| Layers touched | [DB / proxy / domain / store / UI]                |
| Domain modules | [existing involved + any new]                     |
| Data flow      | [CRUD entity / external via proxy / computed]     |
| Pattern        | [existing pattern name, or justification for new] |

<!-- Add a Mermaid `flowchart` when data movement spans 3+ layers or branches
     non-obviously. Otherwise the table is enough.
     ```mermaid
     flowchart LR
       UI -->|action| Store --> Proxy --> ExternalAPI

     ```

-->

### Runtime design

<!-- One row per runtime operation this plan adds or changes (handler, job,
     queue consumer, outbound call, worker pool). An inline row may compress to
     `inline — <p99>, timeout <n>`. A cell that reuses a repo primitive names
     it in plain words, or `new`; the touching task lists its repo-relative path
     under **Inputs:**. A plan with no runtime surface writes a single
     `none — <reason>` line instead. See references/discovery-runtime-design.md. -->

| Operation   | Est. p99 | Execution model                            | Timeout / deadline | Retries               | Idempotency key         | Cost bound           |
| ----------- | -------- | ------------------------------------------ | ------------------ | --------------------- | ----------------------- | -------------------- |
| [operation] | [~n s]   | [inline / queue / scheduler-enqueue / job] | [n s]              | [layer, cap, backoff] | [business-identity key] | [spend ledger / cap] |

**Platform:** [gcp | cloudflare | aws | other]

**Proportionality:** [what was deliberately left out, e.g. no queue for a 50 ms call]
**Recovery:** [how stored data comes back if lost — backups/PITR or versioning plus a restore check — or none — <why it is regenerable or already covered>; required when a task adds or changes a table, migration or bucket]

## Technical Constraints

<!-- Every bullet binding and source-traceable (a named file, rule, or research
     finding) — ambient repo-convention restatements are banned unless the plan
     turns on them. `none beyond repo-wide conventions` is a legitimate explicit
     affirmation. A named performance/cost-implications category (latency, token
     spend, CI time) is emitted only when the change plausibly moves one. -->

- [Binding constraint + its source — a file, rule, or finding]
- [e.g. "RLS must restrict to dashboard owners — see supabase/migrations/0012"]

## Task Breakdown

<!-- Layer order: DB → types → proxy → domain → store → UI → wiring → tests.
     One task = 1–3 files in one domain area. Split if it crosses runtimes. -->

### Task 1: [Short Title]

- **Skill:** `skill-name`
- **Description:** What to implement
- **Inputs:** What must exist first
- **Outputs:** What this produces
- **Contract:**
  - **Files:** [repo-relative paths to create/edit]
  - **Interfaces:** [exact signatures + exported symbols this task decides]
  - **Call-site edits:** [each consumer edit, named as file + symbol]
- **Acceptance criteria:** [runnable command whose exit code verifies the task]

<!-- The Contract block is required on every task. For change types without
     callable boundaries (UI/visual, config/infra, docs/prose, schema),
     substitute the change-type surgical form — the table lives in
     skills/pipeline/flow-product-planning/references/discovery-instructions.md
     step 6 ("Task Breakdown"), the single source of truth. Do NOT inline the
     table here; this is a thin sketch. -->

### Task 2: [Short Title]

- **Skill:** `skill-name`
- **Bundled:** [one-line origin — only when this task folded in an adjacent item under
  the Objective-item triage bundle-by-default rule; omit entirely otherwise]
- **Description:** What to implement
- **Inputs:** What must exist first
- **Outputs:** What this produces
- **Contract:**
  - **Files:** [repo-relative paths to create/edit]
  - **Interfaces:** [exact signatures + exported symbols this task decides]
  - **Call-site edits:** [each consumer edit, named as file + symbol]
- **Acceptance criteria:** [runnable command whose exit code verifies the task]

<!-- Dependency table: REQUIRED whenever ≥2 tasks have dependencies (advisory
     otherwise — still useful for >3 tasks). Table or short Mermaid graph:
     | Task | Depends on |
     |---|---|
     | 1 | — |
     | 2 | 1 |
-->

## Open Questions

<!-- Mark resolved with a decision note so context is preserved. Earns-its-place
     rule: each entry must name what changes on redirect — a question whose every
     answer leaves the plan unchanged is deleted, not written. Resolution-first:
     every unchecked entry carries a **Recommended:** answer or, when the decisive
     input is user-held/unverifiable (closed list), a **Needs user input:** escape —
     full contract in discovery-instructions.md "Open Questions (resolution-first)".
     Every unchecked entry also carries a **Stakes:** line (lens only:
     system|user|both) naming what degrades if the default is wrong; a question
     with no stakes is resolved and checked off, never asked. Every **Recommended:**
     line ends with a `[confidence: high|medium|low] [anchor: …]` tag pair per the
     Confidence + stakes rubric in discovery-instructions.md. Every unchecked
     `[confidence: low]` entry also carries a stable `Q<n>` id (same numbering
     rule as **Needs user input:** items) — it may be promoted into the
     supervisor's Q<n> (low) rendering. Before writing a non-taste,
     non-credential **Needs user input:** escape or a `[confidence: low]`
     **Recommended:** line, consult the blind judge per the Deliberation step in
     discovery-instructions.md "Open Questions (resolution-first)" — at most 3
     per pass, adopt only re-verified medium/high, prefix an adopted rationale
     `deliberated (<level>):`. -->

- [ ] [question — what changes on redirect]
  - **Stakes:** [system|user|both] — [what degrades, for whom, if the default is wrong]
  - **Recommended:** [answer] — [rationale] [confidence: high|medium|low] [anchor: …]
  - **Flips if:** [the evidence that would change the pick — multi-option entries only]

- [x] [zero-stakes question] — resolved without asking
  - **Stakes:** none — resolved without asking

## Decision analysis

<!-- Omit-when-empty: include ONLY when discovery surfaced ≥1 consequential open
     decision whose branches genuinely diverge; otherwise omit the heading entirely
     (never an empty heading). For each such decision: illustrate each branch's
     downstream end-user/system flow, mark exclusive vs complementary, rank the
     viable combinations, give a verdict that feeds ## Recommendation. Full contract
     — omit-when-empty rule, relation to Open Questions, ceremony reconciliation —
     lives in
     skills/pipeline/flow-product-planning/references/discovery-instructions.md
     "Decision analysis" — the single source of truth. Do NOT inline the contract
     here; this is a thin sketch. -->

**Decision [X] — [the forking question]?** [illustrate each branch's downstream flow] [exclusive | complementary] Verdict: **[chosen branch]** — [one-line rationale] [confidence: high|medium|low] [anchor: …].

## Alternatives considered

<!-- Omit-when-empty: include ONLY when discovery closed ≥1 plausible path;
     otherwise omit the heading entirely (never an empty heading). ≤3 one-line
     entries; each rejection reason concrete and verifiable (a named constraint
     or file:line pointer, not a vibe). Records CLOSED paths — distinct from
     ## Decision analysis, which records OPEN forks. When non-empty, ALSO write
     a sibling .flow-tmp/excluded-paths.json mirroring each bullet. Full
     contract: discovery-instructions.md "Alternatives considered" — the single
     source of truth. Do NOT inline the contract here; this is a thin sketch. -->

- **[the rejected alternative]** — rejected: [concrete, verifiable why]

## Recommendation

<!-- Always present (unlike the omit-when-empty sections). One line: verdict +
     one-line rationale. Verdict enum and the full contract live in
     skills/pipeline/flow-product-planning/references/discovery-instructions.md
     "Recommendation" — the single source of truth. Do NOT inline the enum
     gloss here; this is a thin sketch. -->

**[Proceed | Reconsider scope | Defer | Reject — do nothing]** — [one-line rationale; reference an Open Question when the verdict is not Proceed] [confidence: high|medium|low] [anchor: …]

<!-- Always present. One line: cite the existing capability this request
     duplicates, or state none found. Full contract — the redundancy
     obligation, flow-plan-lint's presence enforcement — lives in
     skills/pipeline/flow-product-planning/references/discovery-instructions.md
     "Recommendation" — the single source of truth. Do NOT inline the
     contract here; this is a thin sketch. -->

**Redundancy:** [cited capability] | none found

## Plan risks

<!-- Always present (unlike the omit-when-empty sections). One line: the plan's
     single weakest assumption / biggest risk — adversarial self-critique ("if
     this plan is wrong, here is the most likely reason"), not a restatement of
     Open Questions. Modeled on ## Recommendation. Full always-present/single-line
     contract lives in
     skills/pipeline/flow-product-planning/references/discovery-instructions.md
     "Plan risks" — the single source of truth. Do NOT inline the contract here;
     this is a thin sketch. -->

[one line naming the single weakest assumption / biggest risk whose failure would most likely sink the plan]

## Cut list

<!-- Always present (like ## Plan risks, unlike the omit-when-empty sections).
     1-3 bullets naming unnecessary complexity in the plan that slows shipping,
     OR an explicit "nothing — plan is minimal" affirmation with a one-line
     justification. Never omit the heading, even when the honest answer is
     "nothing." Full contract lives in
     skills/pipeline/flow-product-planning/references/discovery-instructions.md
     "Cut list" — the single source of truth. Do NOT inline the contract here;
     this is a thin sketch. -->

- [unnecessary complexity item] — or: nothing — plan is minimal: [one-line justification]

## Prompt interpretation

<!-- Conditional: include this section ONLY when the user's prompt names BOTH
     prescribed methods (numbered list, explicit enumeration) AND a quantitative
     target (a number with units, "<800 lines", "≤100ms"). Otherwise omit the
     heading entirely. Placement matches the PRD-section list at
     skills/pipeline/flow-product-planning/references/discovery-instructions.md
     section 5 (last section, after Recommendation) — the single source of
     truth for ordering. Full contract — trigger, three required subsections, the
     four-value Recommended-path enum, and the Open-Questions emission rule:
       skills/pipeline/flow-product-planning/references/discovery-prompt-interpretation.md
       "Prompt interpretation (conditional)"
     Do NOT inline the enum or anti-pattern list here; this template is a thin
     sketch and the upstream reference is the single source of truth. -->

- **Reading of prescribed methods:** [`exhaustive` | `starting points`]
- **Plausibility estimate:** [your honest read on whether the named methods reach the target, with evidence]
- **Recommended path:** [one of four enum values; see discovery-prompt-interpretation.md for the verbatim strings]
<!-- Machine-parsed by bin/flow-step3-route.ts: keep this exact one-line form (colon, value on the SAME line). Do not reformat to a label-on-its-own-line shape. -->

## Candidate follow-up issues

<!-- Omit-when-empty: include ONLY when discovery surfaced ≥1 orthogonal idea worth
     tracking as a separate follow-up under the Objective-item triage exclusions
     (bundle-by-default; not opt-in); otherwise omit the heading entirely (never an
     empty heading). When step 8 assembles the consolidated plan.md this becomes a
     TOP-LEVEL `# Candidate follow-up issues` sibling of `# PRD` / `# Task breakdown`
     (h1) — the h2 here matches the template's rhythm. Two parts in order: a
     MANDATORY value-vs-complexity ranking table, then the machine-readable checkbox
     list, ticked (`- [x]`) only when the value-prop block's Verdict is `clears bar`,
     otherwise `- [ ]`
     (flow-candidate-issues parses both `- [ ]` and `- [x]` lines). The `Pull into
     this pipeline?` column is plain Yes/No text, NEVER a checkbox. Full contract —
     ranking-table mandate, the four-exclusion naming rule each Rationale cell must
     satisfy (lint-enforced by `flow-candidate-issues --lint`), and the
     follow-up-reference consistency rubric — lives in
     skills/pipeline/flow-product-planning/references/discovery-instructions.md
     "Candidate follow-up issues (optional)" — the single source of truth. Do NOT inline
     the contract here; this is a thin sketch.
     Columns (exact, keep verbatim): Candidate | Value | Complexity | Rationale | Relation to current request | Pull into this pipeline? -->

| Candidate         | Value             | Complexity                   | Rationale                                                                                                                                                                                            | Relation to current request | Pull into this pipeline? |
| ----------------- | ----------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------ |
| [orthogonal idea] | [High/Medium/Low] | [Trivial/Small/Medium/Large] | [<exclusion>: one-line why — genuinely novel non-trivial feature / needs its own design/decision session: the open decision is … / large refactor that is not a prerequisite / user-foreclosed: "…"] | [how it relates]            | [Yes/No]                 |

- [x] [orthogonal idea] — [one-line body; the machine-readable candidate the post-merge sweep files]
  - **UX:** [who notices, what changes, how often] `[anchor: …]` — or `none`
  - **Problem:** [the concrete failure or friction this removes] `[anchor: …]` — or `none`
  - **Stability/efficiency:** [crash / flake / cost / latency effect] `[anchor: …]` — or `none`
  - **Value rank:** [1-5] `[anchor: …]`
  - **Complexity:** [Trivial/Small/Medium/Large] — [files touched, blast radius]
  - **Risk:** [Low/Medium/High] — [review load, regression risk]
  - **If never done:** [what breaks, stays broken, or keeps costing] — or `nothing`
  - **Verdict:** clears bar — [the decisive line]
- [ ] [orthogonal idea] — [one-line body; shown but never filed unless the user replies `file candidate #N`]
  - **UX:** [who notices, what changes, how often] `[anchor: …]` — or `none`
  - **Problem:** [the concrete failure or friction this removes] `[anchor: …]` — or `none`
  - **Stability/efficiency:** [crash / flake / cost / latency effect] `[anchor: …]` — or `none`
  - **Value rank:** [1-5] `[anchor: …]`
  - **Complexity:** [Trivial/Small/Medium/Large] — [files touched, blast radius]
  - **Risk:** [Low/Medium/High] — [review load, regression risk]
  - **If never done:** [what breaks, stays broken, or keeps costing] — or `nothing`
  - **Verdict:** below bar — [the decisive line]
