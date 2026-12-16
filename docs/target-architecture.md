# Target architecture — flow as a modular, plugin-_style_ product

> **"Plugin" is conceptual, not Claude-plugin.** Throughout this document,
> "plugin" means a modular, plugin-_style_ architecture — clean module
> boundaries, install-time selection, graceful absence — **not** a commitment
> to Claude Code plugins. Claude-plugin / marketplace packaging is one of
> **three** candidate distribution end-states evaluated in Phase 6, no longer
> the assumed terminus. This document is named `target-architecture.md` (not
> the earlier PRD draft name `plugin-architecture.md`) precisely so the seam
> artifact does not bake in an unratified end-state.

This is the single source of truth for flow's modular redesign. It states the
ideal flow (design-blind), the gaps between that ideal and flow today (with
file evidence), the v1 module map (every artifact assigned to exactly one
module), and the six-phase roadmap. It is the seam artifact every later phase
of the `major-refactor-flow-modular-plugin` epic consumes: `## Module map`
becomes the `bin/lib/modules.ts` registry table; the per-phase `## Roadmap`
entries are the consumed edge for each phase-opening node.

It carries forward the ratified content of the epic's Phase-1 PRD — reused, not
re-derived — with four review-redirect deltas applied (2026-07-05):

1. **Plugins de-assumed** — Claude plugins are one candidate distribution
   end-state (Phase 6), not the terminus.
2. **tmux flipped to plain-default** — plain shell is the default launcher;
   tmux is an install-Q&A opt-in (default-off).
3. **Standalone skills home added** — flow skills move to a dedicated
   `~/.flow/claude-home/.claude/skills/` exposed only to flow-launched
   sessions, so plain `claude` sessions carry zero flow skills.
4. **`flow-` rename + testing split recorded** — every skill directory gets a
   `flow-`-prefixed target name; the Svelte-specific `testing` skill splits
   into a framework-agnostic core testing skill plus `flow-testing-svelte`.

---

## Current state

The redesign from a Node orchestrator to a plain-shell-default pipeline
supervisor (tmux is now an opt-in launcher) is complete: `src/`, the
per-repo `flow install`, and the orchestrator-only skills (`flow-add`,
`flow-approve`, `flow-revise`, `flow-watch`, `flow-status`) are deleted,
and the wrapper has no passthrough fallback.

### What flow is _not_

- The supervisor does not re-implement Claude Code skills in its own
  process. It hosts a skill library at `skills/` distributed via
  `flow install`; `bin/flow` only routes verbs to helper scripts and the
  launcher (plain shell by default, tmux when opted into).
- It is not a full SDLC tool. It hosts no web UI, Slack posts, Jira
  tickets, or permission management.
- It is not a long-running daemon. The two exceptions are `flow epic manage <slug>`: a foreground process the owner starts in its own tmux window and stops with Ctrl-C or by closing the window — never detached, never launchd, and making no model calls — and `flow manage`: one tmux window per repo running a long-lived Claude session over that repo's pipelines, woken only by `flow-manager-wait`, a session-bound background command that polls state files with no model calls and exits to wake it, so it lives and dies with the session (never detached, never launchd). Each other `flow` invocation does one thing
  and exits. Per-pipeline state persists in `~/.flow/state/<slug>.json`
  plus the worktree plus the PR; under the tmux launcher, the window's
  scrollback is a convenience for re-attaching, not the persistence
  store.

---

## Ideal flow

The target is a **professional, modular product**: a user installs only what
their stack needs, flow contributes zero context to sessions that have nothing
to do with flow, recurring work is routed through named and auditable agents,
and the distribution mechanism is chosen on evidence. Five properties define
the ideal, each stated design-blind (what must be true, not how today's code
happens to do it).

### 1. Modular install — you install only what your stack needs

`flow install` links a **selected set of modules**, not all artifacts
unconditionally. `core` is mandatory; every stack and integration module is
opt-in. A first interactive install asks once per optional module and persists
the answer to `~/.flow/config.json`; a non-TTY install defaults to core with a
one-line notice naming how to widen the selection; `--upgrade` never re-asks.
Selection is expressible non-interactively (`--modules <csv>` / `--all` /
`--core-only`). Deselecting a module prunes its previously-linked artifacts.
When a pipeline step needs a module the user did not select (or a repo that
does not use it), the step **skips gracefully with a named notice** rather than
failing mid-pipeline — the same graceful-skip discipline flow already applies
when `agy` is absent, generalized to every module boundary, plus a
doctor-style summary of what is off and why.

### 2. File-based runtime state — plain shell is the default launcher

Pipeline state is fully file-based and launcher-agnostic. The **default runtime
is a plain shell**: `flow feature create` launches a pipeline in a plain
terminal with no tmux prerequisite. tmux is a first-class **opt-in** selected
at install Q&A (default-off) and becomes the default launcher only for users
who chose it; power users who run many parallel pipelines and want
walk-away/attach keep the full tmux experience. Launcher precedence is
`--tmux` / `--no-tmux` flag > recorded config > default-plain.

Because state is file-based, **liveness and collision detection are a
crash-safe file signal** — a PID plus the process's start-time recorded in
`~/.flow/state/<slug>.json`, consulted identically by `flow ls`, `flow done`,
and collision checks under **every** launcher. Process-start-time is what makes
it crash-safe: a bare PID heartbeat goes stale and a recycled PID reads as a
false-positive "alive"; pinning the start-time distinguishes the original
process from an unrelated later one that inherited the number. Window existence
is at most a tmux-mode nicety, never the source of truth. Session identity
(the pipeline slug every helper and the supervisor resolve) is threaded to
both launcher backends via `FLOW_SLUG`, set in the launch env — the sole
carrier since the f4 migration (`bin/lib/session-identity.ts`'s
`resolveSlugAmbient`) — and the turn-end Stop guard covers the plain
backend, not just its existing outside-tmux no-op.

### 3. Three-tier progressive disclosure with session-scoped skill exposure

flow's context cost is disclosed in three tiers, and the outermost tier is
**session-scoped**:

- **Tier 0 — plain `claude` sessions pay zero.** A user running plain `claude`
  on a machine with flow installed contributes **zero** flow skills to the
  session's routing table. Flow skills live in a standalone home
  (`~/.flow/claude-home/.claude/skills/`) exposed only to flow-launched
  sessions via `--add-dir`; the `flow` launcher verb runs
  `claude --add-dir ~/.flow/claude-home`, and pipeline seed sessions get the
  same wiring. The home is nested one level under `~/.flow` (not `~/.flow`
  directly) so the `--add-dir` grant excludes `config.json`, `state/`, and
  `research-cache/` from the session's workspace reach.
- **Tier 1 — installed skills.** Within a flow session, only the modules the
  user installed contribute skill frontmatter; never-selected modules are not
  installed at all, so they cannot tax any session.
- **Tier 2 — on-demand bodies.** Claude Code's native mechanism: a skill's
  ~100-token frontmatter is the routing entry; the full SKILL.md body loads
  only when the skill is invoked. flow conforms per-skill today; the redesign
  fixes the tiers _above_ this one (which sessions and which modules pay the
  frontmatter tax at all).

### 4. Named custom agents with pinned, declarative model routing

Every recurring pipeline fan-out is a **named `agents/*.md` custom-agent
definition** with declarative routing, not an inline anonymous spawn prompt
with model/effort pins buried in prose. The frontmatter policy follows the
verified Claude Code routing semantics (live Agent tool schema +
code.claude.com/docs/en/sub-agents, 2026-07-05):

- **Only three agents carry `effort`, all `medium`: the product review lens,
  the fix-applier and the UI driver.** There it is a fallback; every other role
  omits `effort` and inherits the session effort. The Task/Agent tool takes a
  per-invocation `effort` parameter on Claude Code 2.1.292+ (it overrides the
  frontmatter value and is itself overridden by `CLAUDE_CODE_EFFORT_LEVEL`), so
  each spawn site resolves it through `flow-spawn-effort` and the frontmatter
  value only applies on older builds or when a site omits the argument.
- **Frontmatter `model` is omitted wherever a spawn site threads a per-spawn
  `model:`** from flow's per-phase config, because per-invocation `model`
  always beats frontmatter in the resolution order (`CLAUDE_CODE_SUBAGENT_MODEL`
  env, then a per-invocation `model` param, then frontmatter `model`, then the
  session model). Promotion therefore costs **zero** model tunability. A fixed
  cost pin that is not config-threaded lives in frontmatter.

The one legitimate cost is an install dependency — each custom agent needs its
`~/.flow/claude-home/.claude/skills/flow-module-<owner>/agents/<name>.md`
symlinked (D-A below reverses; agents moved off the flat global
`~/.claude/agents/`) — so every promoted spawn site keeps a single
`[ -f <that path> ] || general-purpose` fallback guard, and the
fallback **emits a named notice** when it fires (a silent swap to
`general-purpose` discards a tool-restricted role's allowlist containment, a
prompt-injection concern).

### 5. Problem-first planning artifacts

Planning artifacts lead with the **problem**, not a feature spec: a PRD's
Problem Statement anchors on the user's ultimate goal (laddered up from the
surface request), surfaces prompt-vs-target tensions and binary-framing
middle grounds in the sections downstream consumers read, and records
consequential decisions in an ADR-shaped decision analysis that a cross-model
reviewer can pressure-test before the plan gate. This property is **already
aligned** in flow today; it is stated here so the ideal is complete and so the
Phase-5 context audit measures planning-artifact transit as part of per-phase
attribution.

### Distribution is deliberately left open

The ideal does **not** name a distribution mechanism. Module boundaries are
drawn so they _can_ become plugin boundaries if the Phase-6 evaluation picks
plugins — but the winner among (a) Claude plugins / marketplace, (b) launcher +
standalone-dir distribution, (c) module-filtered symlinks is chosen on
evidence in Phase 6, and the module layer, standalone home, and graceful
degradation all deliver value regardless of which wins.

The verdict is now recorded: see
[ADR — distribution end-state verdict (p6-distribution-eval)](#adr--distribution-end-state-verdict-p6-distribution-eval)
at the end of the Phase 6 section below.

A second evidence-backed ADR from the follow-on epic lives beside its spike: [ADR — workflow-port go/no-go verdict (f5-workflow-spike)](workflow-spike/adr.md) records the go/no-go for porting pipeline steps 5–10 to a dynamic-workflow script.

---

## Gap analysis

Ideal vs. flow today, with file evidence. Each row names the concrete residual
and the phase that closes it. The four axes the prior PRD marked
"aligned" / "largely aligned" get their residuals elaborated below the table
(per the redirect), because "aligned" is not "nothing left to do".

| Axis                      | Ideal                                                            | Today                                                                           | Evidence                                                                                                                                                                                                                            | Closed by                                                          |
| ------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **Install granularity**   | selected modules; core mandatory; opt-in stacks                  | `flow install` symlinks all skills, agents, helpers, validators unconditionally | `discoverAll` links everything; no module boundary or selection flag                                                                                                                                                                | Phase 1 (`p1-module-registry-install`)                             |
| **Module absence**        | graceful named skip                                              | a deselected/absent module is a latent mid-pipeline failure                     | no absence contract beyond the ad-hoc agy graceful-skip                                                                                                                                                                             | Phase 2 (`p2-conditional-degradation`)                             |
| **Launcher**              | plain shell default; tmux opt-in                                 | tmux is a hard prerequisite for every pipeline                                  | `flow feature create` opens a tmux window unconditionally                                                                                                                                                                           | Phase 3 (`p3-launcher-backend`, `p3-plain-mode-docs`)              |
| **Liveness signal**       | crash-safe PID + start-time, canonical for every launcher        | window existence is the liveness/collision source of truth                      | `windowExists` in `bin/lib/feature.ts` and `bin/lib/done.ts`                                                                                                                                                                        | Phase 3 (`p3-file-liveness`)                                       |
| **Session-scoped skills** | plain `claude` pays zero flow skills                             | every installed skill's frontmatter taxes **every** session on the machine      | skills linked into global `~/.claude/skills/`                                                                                                                                                                                       | Phase 2 (`p2-standalone-skills-home`) + Phase 1 (module selection) |
| **Agent topology**        | recurring fan-outs are named `agents/*.md` with declarative pins | closed: 14 named definitions across review + pipeline surfaces                  | `p4-pipeline-agents` promoted flow-scout/flow-discovery/flow-merge-resolver/flow-edit-applier beside `p4-review-agents`'s 7 roles (6 `flow-review-<lens>` + `flow-consolidator`) and the product lens's single `effort: medium` pin | Phase 4 (`p4-pipeline-agents`)                                     |
| **Skill naming**          | every skill `flow-`-prefixed; provenance clear in mixed sessions | unprefixed dir names (`verify`, `testing`, `coder`) invite collisions           | dir name = command name; no `flow-` prefix on most skills                                                                                                                                                                           | Phase 2 (`p2-flow-prefix-rename`)                                  |
| **Distribution**          | evidence-chosen among 3 candidates                               | no distribution story beyond global symlinks                                    | `flow install` symlink/manifest machinery only                                                                                                                                                                                      | Phase 6 (`p6-distribution-eval`, `p6-distribution-impl`)           |

### Elaborated residuals for the "aligned" / "largely aligned" axes

- **Pipeline mechanics, PRD shape, review gate — "already aligned":** no
  residual structural shortcoming identified; no epic node re-touches this
  surface. (The Phase-5 audit still measures planning-artifact context transit
  as part of per-phase attribution; if that surfaces a residual, it routes to
  `p5-context-diet`.)
- **Sub-agent isolation — "largely aligned":** the supervisor keeps most
  diff-bearing work out of its own context by routing edits to `/flow-coder` and the
  eight Task-tool exemptions. Two residuals remain: (a) small in-process
  supervisor edits **below the `/flow-coder` routing threshold** still land their
  diffs and tool_results in the supervisor's context, and (b) that threshold is
  prose-judged (≤1 file, ≤30 LOC, every file named), not mechanically enforced.
  → **Phase 5**: `p5-token-audit` measures the in-process edit-size
  distribution; `p5-context-diet` tightens the threshold or adopts a
  hook-enforced mechanical edit cap if the data supports it. **Edit-routing
  verdict (p5-context-diet):** measured, not tightened — see the Phase 5
  roadmap node below and `docs/context-economy-audit.md` "In-process
  edit-size distribution" for the full numbers and rationale.
- **Model routing — "largely aligned":** flow threads per-phase `model:`
  correctly, and the **review surface is now closed**: `p4-review-agents`
  promoted 7 more roles to named `agents/*.md` definitions (the six
  `flow-review-<lens>` lenses, and `flow-consolidator`) beside `flow-verify` /
  `flow-fix-applier`. The **pipeline surface is now closed too**:
  `p4-pipeline-agents` promoted the scout, discovery, merge-resolver, and
  edit-applier to named `agents/*.md` definitions under the frontmatter
  policy in Ideal-flow §4, so their model/effort pins are declarative
  rather than living in prose.
- **Skill loading — "aligned" per-skill only:** Claude Code's
  frontmatter-routing / body-on-demand mechanism is sound and flow conforms
  per-skill. The residual is a _tier above_ the per-skill mechanism: every
  **installed** skill's frontmatter taxes **every** session on the machine —
  ~20 skills × ~100 tokens in every plain `claude` session, flow-relevant or
  not, and stack skills tax non-stack work. → closed on three fronts:
  `p2-standalone-skills-home` (plain sessions drop to zero flow skills),
  `p1-module-registry-install` (never-relevant modules aren't installed at
  all), and `p2-per-repo-activation-eval` (per-repo granularity for
  multi-stack machines).

---

## Module map

Every current `skills/*/` skill, every `agents/*.md`, and every PATH-bound
helper and validator is assigned to **exactly one** v1 module (no orphan, no
double assignment). This map is the edge artifact `p1-module-registry-install`
encodes as the `bin/lib/modules.ts` registry table; its completeness lint
asserts exactly this one-artifact-one-module partition.

Rows record the **current** directory name and the **target `flow-`-prefixed**
name that `p2-flow-prefix-rename` will apply. Already-prefixed names
(`flow-pipeline`, `flow-research`) are unchanged. The `flow-verify` / `flow-`
skill names coexist with the same-named agent definitions in separate
namespaces (skill vs `agents/`); the exact naming is finalized at that node's
planning.

### `core` (mandatory)

The pipeline supervisor, every skill it loads in-process, the worktree/PR/state
machinery, the review lenses that need no external service, the wrapper, and
the PATH-bound schema validators. Always installed.

**Skills**

| Current dir                                     | Target name             | Role                                                                       |
| ----------------------------------------------- | ----------------------- | -------------------------------------------------------------------------- |
| `skills/pipeline/flow-pipeline`                 | `flow-pipeline`         | pipeline supervisor                                                        |
| `skills/pipeline/flow-product-planning`         | `flow-product-planning` | PRD + discovery                                                            |
| `skills/pipeline/flow-new-feature`              | `flow-new-feature`      | feature implement + scout                                                  |
| `skills/pipeline/flow-verify`                   | `flow-verify`           | pre-commit verify loop                                                     |
| `skills/pipeline/flow-pr-review`                | `flow-pr-review`        | multi-agent review + fixes                                                 |
| `skills/pipeline/flow-coder`                    | `flow-coder`            | isolated edit-applier                                                      |
| `skills/pipeline/flow-epic-create`              | `flow-epic-create`      | epic-designer supervisor                                                   |
| `skills/pipeline/flow-epic-run`                 | `flow-epic-run`         | epic-orchestrator supervisor                                               |
| `skills/universal/flow-add-worktree`            | `flow-add-worktree`     | worktree scaffold                                                          |
| `skills/universal/flow-remove-worktree`         | `flow-remove-worktree`  | worktree teardown                                                          |
| `skills/universal/flow-refactoring`             | `flow-refactoring`      | behavior-preserving cleanup                                                |
| `skills/universal/flow-checkpoint`              | `flow-checkpoint`       | conversational-state flush                                                 |
| `skills/universal/flow-ui-ux`                   | `flow-ui-ux`            | stack-agnostic UI/UX judgment                                              |
| `skills/universal/flow-metrics`                 | `flow-metrics`          | custom metrics, dashboards, alerts and SLOs                                |
| `skills/universal/flow-system-design`           | `flow-system-design`    | execution model, timeouts, retries, idempotency and cost bounds            |
| `skills/universal/flow-ux-copy`                 | `flow-ux-copy`          | product copy: dialogs, buttons, quota, empty, error and waiting lines      |
| `skills/universal/flow-skill-creator`           | `flow-skill-creator`    | authoring new skills                                                       |
| `skills/universal/flow-backlog-triage`          | `flow-backlog-triage`   | GitHub issue + notes backlog triage                                        |
| `skills/universal/flow-file-issue`              | `flow-file-issue`       | hand-file a GitHub issue against the value-prop rubric                     |
| `skills/universal/flow-testing` (generic split) | `flow-testing`          | framework-agnostic testing skill (the generic half of the `testing` split) |

> **`testing` split is a Phase-2 materialization — the Phase-1 registry
> assigns the pre-split dir wholly to `core`.** The single current
> `skills/universal/flow-testing` directory appears in two rows above — `core`
> (`flow-testing`) and `stack-svelte` (`flow-testing-svelte`) — because those
> rows describe the **post-split** target the `p2-flow-prefix-rename` sweep
> produces (D11). Until that sweep lands, the one dir cannot map to two
> modules, so **at Phase 1 the completeness lint (which scopes to current
> `skills/*/` dirs) assigns the whole `skills/universal/flow-testing` dir to
> `core`**; the `stack-svelte` `flow-testing-svelte` row activates only once
> the split materializes in Phase 2. This keeps the one-artifact-one-module
> partition true at every phase: exactly one owner pre-split (`core`), exactly
> one owner for each half post-split.

**Agents**

| Current                                     | Role                               | Frontmatter pin                                    |
| ------------------------------------------- | ---------------------------------- | -------------------------------------------------- |
| `agents/flow-fix-applier.md`                | pr-review fix-applier              | `tools:` allowlist, `effort: medium`               |
| `agents/flow-review-bug-detection.md`       | pr-review lens                     | `tools: Read, Grep, Glob, Write`                   |
| `agents/flow-review-security.md`            | pr-review lens                     | `tools: Read, Grep, Glob, Write`                   |
| `agents/flow-review-pattern-consistency.md` | pr-review lens                     | `tools: Read, Grep, Glob, Write`                   |
| `agents/flow-review-performance.md`         | pr-review lens                     | `tools: Read, Grep, Glob, Write`                   |
| `agents/flow-review-supply-chain.md`        | pr-review lens                     | `tools: Read, Grep, Glob, Write`                   |
| `agents/flow-review-test-coverage.md`       | pr-review lens                     | `tools: Read, Grep, Glob, Write`                   |
| `agents/flow-consolidator.md`               | pr-review consolidator-validator   | `tools:` allowlist                                 |
| `agents/flow-review-intent-guess.md`        | pr-review cross-model intent guess | `tools: Read, Grep, Glob, Write`                   |
| `agents/flow-scout.md`                      | new-feature scout                  | `tools:` allowlist                                 |
| `agents/flow-discovery.md`                  | product-planning discovery         | no `tools:` (inherits all)                         |
| `agents/flow-merge-resolver.md`             | pipeline merge-conflict resolver   | `tools:` allowlist                                 |
| `agents/flow-edit-applier.md`               | coder edit-applier                 | `tools:` allowlist                                 |
| `agents/flow-backlog-verifier.md`           | backlog-triage Phase-1 verifier    | `tools: Bash, Read, Grep, Glob`                    |
| `agents/flow-ui-driver.md`                  | pr-review / verify UI driver       | `tools:` allowlist, `effort: medium`               |
| `agents/flow-review-product.md`             | pr-review product lens             | `tools: Read, Grep, Glob, Write`, `effort: medium` |

Phase 4 is complete: the scout, discovery, merge-resolver, and
edit-applier fan-outs are now promoted `agents/*.md` definitions —
mirroring the six review lenses and the consolidator
above — each resolved via the `[ -f
~/.flow/claude-home/.claude/skills/flow-module-core/agents/<name>.md ] ||
general-purpose` fallback guard (post-D-A-reversal; all 14 are
core-owned today).

**PATH-bound helpers** (all core — the pipeline machinery)

`flow` (wrapper), `flow-new-worktree`, `flow-remove-worktree`,
`flow-state-update`, `flow-rename-window`, `flow-open-pr`, `flow-pre-commit`,
`flow-gate-decide`, `flow-gate-summary`, `flow-merge-guard`,
`flow-pipeline-summary`, `flow-resume-decide`, `flow-stop-guard`,
`flow-classify-step`, `flow-step3-route`, `flow-candidate-issues`,
`flow-create-issue`, `flow-followups`, `flow-foreclosed-paths`,
`flow-untracked`, `flow-notify`, `flow-checkpoint`, `flow-ci-check`, `flow-ci-wait`, `flow-fetch-pr-review`,
`flow-reply-pr-comments`, `flow-fetch-intent-comments`, `flow-post-findings`,
`flow-annotate-pr`, `flow-pr-diff`, `flow-pr-agent-lens`,
`flow-pr-static-analysis`, `flow-inject-evidence`, `flow-ui-validate`,
`flow-md-validate`, `flow-release`, `flow-seed-ingested-hook`,
`flow-session-start-hook`, `flow-epic-dag`, `flow-epic-resume-decide`,
`flow-epic-escalate`, `flow-epic-judge-context`.

**PATH-bound validators** (all core)

`flow-pr-review-result-schema` (`bin/lib/pr-review-result-schema.ts`),
`flow-agent-finding-schema` (`bin/lib/agent-finding-schema.ts`),
`flow-fix-applier-schema` (`bin/lib/fix-applier-schema.ts`).

> Internal-import schemas (`bin/lib/coder-schema.ts`,
> `bin/lib/epic-judgment-schema.ts`, `bin/lib/epic-manifest-schema.ts`,
> `bin/lib/ui-validation-schema.ts`) are **not** PATH-bound standalone
> artifacts — they ship as imports of their consuming core helper, so they are
> not independent registry rows. The registry lint scopes to `skills/*/`,
> `agents/*.md`, and PATH-bound helpers/validators.

### `stack-svelte`

| Current dir                                    | Target name           | Role                                                                            |
| ---------------------------------------------- | --------------------- | ------------------------------------------------------------------------------- |
| `skills/stacks/flow-svelte`                    | `flow-svelte`         | Svelte 5 / SvelteKit authoring + review                                         |
| `skills/universal/flow-testing` (svelte split) | `flow-testing-svelte` | Svelte/vitest/testing-library specifics (the stack half of the `testing` split) |

### `stack-tailwind-shadcn`

| Current dir                          | Target name            | Role                           |
| ------------------------------------ | ---------------------- | ------------------------------ |
| `skills/stacks/flow-tailwind-shadcn` | `flow-tailwind-shadcn` | Tailwind v4 / shadcn-svelte UI |

### `stack-supabase`

| Current dir                           | Target name             | Role                              |
| ------------------------------------- | ----------------------- | --------------------------------- |
| `skills/stacks/flow-supabase-project` | `flow-supabase-project` | project-specific Supabase adapter |

### `stack-cloudflare-pages`

| Current dir                           | Target name             | Role                                |
| ------------------------------------- | ----------------------- | ----------------------------------- |
| `skills/stacks/flow-cloudflare-pages` | `flow-cloudflare-pages` | Cloudflare Pages deploy conventions |

### `copilot`

The GitHub Copilot bot-review integration. No skill; one helper. When
deselected, the pipeline's Copilot request/wait path skips with a named notice
(Phase 2 degradation).

| Helper                 | Role                                                |
| ---------------------- | --------------------------------------------------- |
| `flow-request-copilot` | Copilot reviewer-request decision + glob classifier |

### `research`

The Google-AI-Ultra (`agy`) delegation engine, the research helpers built on
it, the agy-dependent cross-model reviewers, and the blind method survey's
two judges. Everything here requires
`agy`; when the module is deselected (or `agy` is absent) each path skips
gracefully — the existing agy graceful-skip generalized.

| Skill / helper                                     | Role                                                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `skills/universal/flow-research` → `flow-research` | deep multi-source fact-checked research                                                                  |
| `flow-delegate`                                    | agy delegation primitive                                                                                 |
| `flow-delegate-fanout`                             | multi-prompt agy fan-out (powers `flow-research`)                                                        |
| `flow-research-run`                                | forced-research gather+refute run                                                                        |
| `flow-research-note`                               | research skip-note backstop                                                                              |
| `flow-research-cache`                              | host-wide research-synthesis cache                                                                       |
| `flow-plan-review`                                 | cross-model (AGY) plan-decision review                                                                   |
| `flow-plan-review-wait`                            | dumb bounded waiter for the async plan review                                                            |
| `flow-gemini-lens`                                 | cross-model (AGY / Gemini) PR-review lens                                                                |
| `flow-blind-survey`                                | two model-pinned blind judges over a goal-only brief; `{ran, skipReason, surveyPath, judges[]}` envelope |

> `flow-plan-review`, `flow-plan-review-wait`, and `flow-gemini-lens` are
> agy-dependent cross-model reviewers, so they live with the agy stack in
> `research` rather than in `core`; the `core` pipeline consumes them
> behind the `review.gemini` opt-in and degrades gracefully when
> `research` is absent. `flow-blind-survey` is the fourth agy-dependent
> helper in this row — it lives here too, but the `core` pipeline gates
> it on a non-empty `state.interview` (the step-1 intent interview's
> persisted digest), not on `review.gemini`.

---

## Roadmap

Six phases. **Phases are labels, not sequencing** — the epic DAG is the truth;
independent strands land in parallel. Entry/exit criteria below are the
consumed edge each phase-opening node reads from this doc.

### Phase 1 — module layer

- **Entry:** this document exists and its `## Module map` partitions every
  artifact into exactly one module.
- **Nodes:** `p1-design-doc` (this doc, the root); `p1-module-registry-install`
  (a typed, pure-data `bin/lib/modules.ts` registry + selection-aware
  `flow install` with `--modules`/`--all`/`--core-only`, TTY Q&A persisted to
  `~/.flow/config.json`, `--upgrade` no-re-ask, prune via the existing
  manifest).
- **Exit:** `flow install --all` produces a symlink set **byte-identical** to
  today's unconditional install (zero regression for the existing user); the
  registry completeness lint (no orphan, no double assignment) is green.

### Phase 2 — conditionality, session scoping, skill surface

- **Entry:** the module registry + selection contract from Phase 1.
- **Nodes:** `p2-conditional-degradation` (named skip-notices on every
  module-dependent path + a doctor-style summary); `p2-standalone-skills-home`
  (`~/.flow/claude-home/.claude/skills/` link target + the bare `flow` launcher
  verb via `--add-dir`, plain sessions flow-free); `p2-flow-prefix-rename`
  (every skill dir → its `flow-` target name from the map, full cross-reference
  sweep, the `testing` split); `p2-per-repo-activation-eval` (per-repo module
  granularity on top of the launcher — may resolve docs-only).
- **Exit:** plain `claude` contributes zero flow skills; a `flow`-launched
  session loads the installed skills from the standalone home; zero stale
  old-name references in shipped artifacts; the module-absence contract holds
  end-to-end. Phase 2 intentionally breaks Phase 1's byte-identical guarantee
  (it retargets link locations and renames dirs) under its own gated criteria.

#### Investigation record: agents/hooks under `--add-dir` (p2-standalone-skills-home, 2026-07-14)

Web-grounded, cross-model-verified research (fetched 2026-07-14) resolved the
epic's open question about what a `--add-dir <dir>` grant actually loads:

- **Subagents in `<dir>/.claude/agents/` DO load** — now officially documented.
  See Claude Code docs on additional directories
  (code.claude.com/docs/en/permissions#additional-directories-grant-file-access-not-configuration,
  the "Subagents in `.claude/agents/` — Yes" row) and subagent scope
  (code.claude.com/docs/en/sub-agents#choose-the-subagent-scope). This
  supersedes the epic design's "agents under `--add-dir` are undocumented"
  premise.
- **Hooks do NOT load from an added directory**, nor do slash commands or
  output styles. `settings.json` loading from `--add-dir` is limited to
  `enabledPlugins` / `extraKnownMarketplaces`; hooks load only from the cwd
  `.claude/`, `~/.claude/settings.json`, and managed settings (same
  permissions-page section).

**Decision for this node (D-A), REVERSED:** agents originally stayed global
at `~/.claude/agents/` at this node — moving flow's two agent definitions
would have staled the `[ -f ~/.claude/agents/<name>.md ]` fallback guards in
`flow-pipeline`/`pr-review` for marginal gain at the time, with the
wholesale move deferred to a later PR once `claude plugin details` was
verified to report agents by bare name under a plugin root the same way it
reports skills (the `agent-invocation-name` probe, `bin/flow-plugin-probe.ts`).
That probe came back `confirmed`, so the move landed: all 16 agent
definitions now live nested inside their owning module's plugin root —
`~/.flow/claude-home/.claude/skills/flow-module-<id>/agents/<name>.md` — and
every guard pattern above (`p4-pipeline-agents`'s and `p4-review-agents`'s
alike) probes that path, not the old global one. **Hooks stay global
permanently** (the Stop / SessionStart hooks cannot load from an added dir,
so `~/.claude/settings.json` is the only option regardless of phase) — that
half of D-A is unaffected by the reversal.

### Phase 3 — plain-default runtime (tmux opt-in)

- **Entry:** the Roadmap's Phase-3 spec — a crash-safe liveness signal (PID +
  process-start-time, per the AGY pre-mortem that bare heartbeats go stale and
  recycled PIDs read as false-alive) and a launcher-backend interface with
  plain as the default.
- **Nodes:** `p3-file-liveness` (liveness fields in `~/.flow/state/<slug>.json`
  - an alive/dead/stale helper consulted by `flow ls`/`done`/collision under
    every launcher; `windowExists` demoted to a tmux-mode nicety);
    `p3-launcher-backend` (plain-terminal default + tmux opt-in implementations,
    precedence `--tmux`/`--no-tmux` > config > default-plain, the install-Q&A
    **default-off** tmux question — shipped **with** this node, since asking
    before the backend exists would record a preference nothing honors — plus
    slug propagation for the plain backend and `flow-stop-guard` plain-mode
    coverage); `p3-plain-mode-docs` (README/AGENTS.md lead with plain shell; tmux
    documented as the opt-in power option).
- **Exit:** a pipeline launched with no tmux opt-in in effect runs in a plain
  shell; `flow ls`/`done`/collision report correctly under both launchers via
  the file liveness signal; opt-in tmux stays byte-compatible with today.

### Phase 4 — custom-agent consolidation

- **Entry:** the Roadmap's Phase-4 **consolidation map** — which recurring
  fan-out promotes to which named agent, and its model/effort pin per the
  Ideal-flow §4 frontmatter policy (only the product review lens pins `effort`;
  every other role inherits; frontmatter `model` omitted wherever a per-spawn `model:` is
  config-threaded).
- **Nodes:** `p4-review-agents` (`agents/*.md` for the six review lenses and
  the consolidator-validator); `p4-pipeline-agents` (`agents/*.md`
  for scout, discovery — feature + epic modes, the merge-conflict resolver,
  and the `/flow-coder` edit-applier — the edit-applier is **promoted**: a
  user decision at the plan checkpoint reversed the "evaluated, not
  pre-committed" deferral this bullet previously named, on
  set-completeness grounds — the highest-frequency code-editing fan-out
  should not be the lone unauditable role. The `/flow-epic-run` judgment
  agent **no longer exists**: `/flow-epic-run` is a zero-fan-out playbook
  (see `.claude/rules/flow-supervisor-contracts.md` `## Don'ts`), so there is no judgment-agent spawn site
  left to promote).
- **Exit:** every promoted role is a named definition; every promoted spawn
  site keeps the `[ -f
~/.flow/claude-home/.claude/skills/flow-module-core/agents/<name>.md ] ||
general-purpose` fallback guard (post-D-A-reversal path; emitting a named
  notice on fallback); artifact contracts unchanged; the eight-exemption set
  renamed in place, never widened.

### Phase 5 — context economy (measure, then tighten)

- **Entry:** the Roadmap's Phase-5 measurement plan (what to measure, exit
  criteria).
- **Nodes:** `p5-token-audit` (a transcript-analysis helper tested on a
  fixture, attributing spend per phase and tool-call class, plus a
  real-pipeline baseline `docs/context-economy-audit.md` — including the
  in-process edit-size distribution and the measured frontmatter cost of
  installed skills); `p5-context-diet` (AGENTS.md diet toward the ~200-line
  guidance, further lean-body/lazy-reference SKILL.md splits, edit-threshold
  tightening or a mechanical edit-cap guard if the data supports it,
  re-measured before/after delta). **Edit-routing verdict:** in-process
  edits measured at 14.4% of classed payload (36 calls; median 8, p90 63,
  p99/max 100 LOC) — a real but secondary spend whose tail shows an
  enforcement gap, not a mis-set value; per the audit's single-transcript
  caveat (`docs/context-economy-audit.md` "In-process edit-size
  distribution") the threshold value stays and the mechanical edit-cap
  guard (AGY D4 alternative) is deferred pending #443's cross-pipeline
  aggregation.
- **Exit:** a measured per-phase token baseline and a before/after delta for
  each diet change, recorded in a committed report; structural lints stay
  green.

### Phase 6 — distribution end-state (evaluate, then implement the winner)

- **Entry:** the shipped launcher + standalone home (candidate b's operating
  evidence) and the module-absence contract any per-repo/per-selection
  mechanism relies on.
- **Nodes:** `p6-distribution-eval` (an evidence-backed ADR addendum to this
  doc choosing among **(a)** Claude plugins / marketplace packaging,
  **(b)** launcher + standalone-dir distribution, **(c)** module-filtered
  symlinks — optionally spiking a throwaway one-module plugin package for
  evidence — plus the contracted scope for the implementation node);
  `p6-distribution-impl` (the winning mechanism end-to-end; expected to be
  re-decomposed against the verdict before execution).
- **Exit:** a recorded evidence-backed distribution verdict, and the winning
  mechanism delivered. `p6-distribution-impl` is the **first sanctioned break**
  of Phase 1's `--all` byte-parity guarantee, per the plugins-de-assumed
  redirect: the mechanism is chosen on evidence, not assumed. The eval half
  is **delivered** by the ADR below (`p6-distribution-eval`); the
  implementation half (`p6-distribution-impl`) remains outstanding.

#### ADR — distribution end-state verdict (p6-distribution-eval)

**Context.** The Phase-6 evaluation was due because the impl node was
unplannable without a chosen mechanism, and it carried the biggest
rework risk in the roadmap — three genuinely different distribution
shapes (plugins/marketplace, launcher + standalone-home, filtered
symlinks) with materially different supply-chain and per-repo-enablement
properties. The evidence base: first-party Claude Code docs fetched
2026-07-19 (`plugins-reference`, `plugin-marketplaces`), the CHANGELOG
version-anchored against the local Claude Code build (**2.1.215**, also
the latest CHANGELOG entry — current-version evidence, not stale), and a
throwaway spike packaging flow's `stack-svelte` module as a plugin with a
live in-session `PATH` observation. Nothing from the spike was committed.
The sibling `p2-per-repo-activation-eval` verdict (2026-07-20) resolves
the input this ADR originally carried as pending: **per-user module
selection with a never-install-all default is a hard requirement**, while
**per-repo/per-project enablement is deferred** with recorded re-trigger
thresholds. Rationale lives in that eval's forthcoming "Per-repo module
granularity — evaluation (D3)" addendum in this document — the two
sections cross-reference rather than duplicate each other. See Contracted
scope items 4–5 below.

Two evidence surprises moved the candidate space since the epic was
designed: **skills-directory plugins** — any folder under
`~/.claude/skills/` or `<cwd>/.claude/skills/` with
`.claude-plugin/plugin.json` loads as `<name>@skills-dir` **in place, with
no marketplace and no cache copy** (verified,
code.claude.com/docs/en/plugins-reference §Skills-directory plugins,
fetched 2026-07-19) — and **npm as a native plugin source**
(`source: "npm"`, verified, `plugin-marketplaces` §npm packages, fetched
2026-07-19), meaning the "npm/Bun global package" alternative partially
exists inside the plugin ecosystem already.

The single most contested claim — whether plugins can manage PATH
binaries at all — was spiked directly: a synthetic `bin/flow-spike-probe`
inside a marketplace-installed plugin. `echo "$PATH"` inside the live
session **confirmed** the plugin's cached `bin/` directory on `PATH`
(first-party observed, not just documented; also VERIFIED against docs
and CHANGELOG **v2.1.91**). Net verdict: the epic's "plugins cannot
manage PATH binaries" premise is **refuted for the Bash-tool surface**
and **stands for the user-shell surface** (the `flow` CLI itself, shell
completions — no plugin mechanism claims either). One residue was not
directly probed: bare-name invocation of a plugin binary in a **fresh**
session (spawning a fresh `claude` session was out of contract for the
spike) — mechanically implied by the live `PATH` observation but
unverified; recorded as an open assumption below, not asserted as fact.

| Criterion                                           | (a) plugins/marketplace                                                                                                                                                                          | (b) launcher + standalone-home                                                                              | (c) filtered symlinks                                                    |
| --------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------- |
| Supply-chain/security surface                       | Trust-the-git-repo; no signing/checksums anywhere in the marketplace doc (verified); sha-pinning available but opt-in                                                                            | Local trust boundary only — no third-party registry; risk is the existing git-clone-and-symlink surface     | Same local trust boundary as (b); no registry                            |
| Cost/migration effort                               | Moving spec (breaking changes through 2.1.207, no `specVersion`); cache-copy isolation breaks flow's `bin/lib/*` shared imports across 50 helpers without per-plugin vendoring                   | Already shipped (Phase 2, D10) — zero incremental migration for the backbone                                | Moderate — new filtering logic, no packaging format change               |
| Per-repo enablement                                 | Native `enabledPlugins` per settings scope (user/project/local/managed), `defaultEnabled: false` opt-in (v2.1.154+)                                                                              | None today — evaluated and deferred by `p2-per-repo-activation-eval` (re-trigger thresholds recorded there) | Achievable via symlink selection, but bespoke (no first-party primitive) |
| Update/rollback story                               | Marketplace `ref`/`sha`/`version` pinning; independent per-source                                                                                                                                | `git checkout` + `flow install --upgrade` re-materialization; single version store                          | Same as (b)                                                              |
| Update atomicity / version-skew                     | Marketplace `autoUpdate` can advance the plugin surface independent of the shell-installed `flow` CLI — a split-state risk the epic's pre-mortem named explicitly                                | Single checkout drives both surfaces together — no skew possible                                            | Same as (b)                                                              |
| Helper-binary (Bash-tool) + user-shell CLI coverage | Bash-tool: plugin `bin/` reaches it (confirmed by the spike's live PATH observation above). User-shell (`flow` CLI, completions): **not covered by any plugin mechanism** (verified by omission) | Both surfaces covered today via `~/.local/bin` symlinks + launcher                                          | Both surfaces covered, same mechanism as (b)                             |
| Ecosystem stability                                 | Young and moving (`bin/` shipped 2.1.91; reserved-name expansion 2.1.205; a project-settings read path removed at 2.1.207)                                                                       | Stable — flow-owned, no external spec dependency                                                            | Stable — flow-owned                                                      |
| Degradation-contract (D4) reuse                     | Would need a new skip-notice path for plugin-load failures                                                                                                                                       | Reuses D4 as-is (already the launcher's mechanism)                                                          | Reuses D4 as-is                                                          |

**Decision.** Winner: **(b) launcher + standalone-home distribution
remains the backbone** — the git-clone canonical checkout, `flow install`
symlinks, and the `flow` launcher (design.md D10) stay the mechanism for
both the Bash-tool and user-shell surfaces, keeping the local trust
boundary with no third-party registry. The hybrid named in the plan's
middle-ground check is **adopted by name**, in its **skills-directory-plugin
form**: `p6-distribution-impl` will materialize selected modules as
skills-dir plugins (`.claude-plugin/plugin.json` per module, discovered
in place under a skills directory — no marketplace, no cache copy) to
gain auto-namespacing, plugin `bin/` `PATH` coverage for session
helpers, and the `plugin details` token-cost inventory the symlink
install has no equivalent of. Native per-repo enablement
(`enabledPlugins`) comes along as a **bonus property** — the p2 verdict
deferred it, so it is not part of this decision's rationale (see
Contracted scope item 5).

**Rejected by name:**

- **Pure (a) marketplace/registry distribution** — the moving spec, the
  registry trust surface (no signing/checksums), cache-copy isolation
  breaking `bin/lib/*` shared imports across 50 helpers, and the
  unclosed user-shell gap together make it non-viable as the sole
  mechanism.
- **npm/Bun global package** — exists natively as a plugin source
  (the npm plugin source verified above) but adds npm-registry
  supply-chain surface and an update-provenance split for zero reach
  benefit while flow has no external users.
- **Bare (c) status-quo-hardened symlinks** — forfeits the
  collision-proof namespacing the epic values (D3/D11), plugin `bin/`
  session-helper coverage, and the token-cost inventory, for no
  offsetting gain now that skills-dir plugins deliver them without a
  registry. (Per-repo enablement is deliberately not part of this
  rejection's rationale — the p2 verdict deferred it.)

**Consequences.**

- Three named assumptions are **unverified** and `p6-distribution-impl`
  MUST settle them empirically before committing, with a fallback ladder
  if refuted: (i) symlinked module directories are discovered as
  skills-dir plugins the same way a plain directory is — if refuted,
  fall back to **copying** the module directory in place under the
  skills directory (plain directories are the verified-working
  skills-dir case above) rather than a marketplace install, so the
  fallback stays inside the same local trust boundary with no cache
  copy, no per-plugin vendoring, and no second version store —
  `flow install --upgrade` already re-materializes it; (ii) `bin/`
  `PATH` injection applies to `@skills-dir` plugins
  the same way it was observed for marketplace-cache plugins (the spike
  only probed the cache path) — if refuted, modules stay
  symlink-materialized for helper coverage and the packaging layer is
  revisited without touching the (b) backbone; (iii) per-repo
  enable/disable semantics work identically for `@skills-dir` names as
  for marketplace-installed names — if refuted, per-repo enablement
  degrades to the existing symlink-selection mechanism.
- **Install-policy commitment (hard, from the p2 verdict):** per-user
  module selection with a never-install-all default — the core module
  mandatory, every other module per-module opt-in, `--all` strictly
  opt-in. The distribution switchover must preserve this; regressing to
  install-everything at any layer is out of contract.
- **Update atomicity.** The git checkout is the single version store, so
  the session surface and the CLI update together — no marketplace
  `autoUpdate` skew is possible. Rollback is `git checkout <earlier ref>`
  followed by `flow install --upgrade`.
- This verdict authorizes the **sanctioned first break** of Phase 1's
  `--all` byte-parity guarantee (see Phase-6 Exit above).
- The degradation contract (D4, named skip-notices) and the
  standalone-home `--add-dir` scoping (D10) are both preserved
  unchanged.
- The marketplace exit stays open: `plugin.json` tolerates unrecognized
  top-level fields (verified), so a `marketplace.json` could be layered
  on later without re-architecting the skills-dir-plugin packaging.
- **Drift risk:** the `bin/` `PATH` mechanism is young (shipped 2.1.91,
  under a year old at eval time) — if `p6-distribution-impl` routes
  helpers through it, the scope below includes a cheap drift-detection
  check since a future release could change the mechanism with no CI
  signal.
- **Probe verdicts (`bin/flow-plugin-probe.ts`, run live against Claude
  Code 2.1.223):**

  | probe id                  | verdict                              | evidence                                                                                                                                                                                                                                                       | fallback rung (if not confirmed)                                                                                          |
  | ------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
  | `add-dir-discovery`       | confirmed, with a caveat (see below) | a plugin root materialized under `<HOME>/.claude/skills/` — the global default skills directory for that sandboxed `HOME`, **not** flow's D10 `--add-dir` home — is discovered by `claude plugin list --json` as `flow-module-core@skills-dir`, `enabled:true` | copy the module directory in place under the skills directory                                                             |
  | `symlink-materialization` | confirmed                            | `ensurePluginRoot`'s actual materialization shape (a real root directory with symlinked `bin/` entries) passes `claude plugin validate --strict`, tolerating only the claude.ai publish-only `bin/` warning                                                    | route helpers through `~/.local/bin` PATH symlinks only                                                                   |
  | `bin-path-injection`      | confirmed                            | `claude --plugin-dir <path> --plugin-dir <path> --version` accepts repeated `--plugin-dir` and exits 0; intra-session PATH propagation itself is not observable via a one-shot non-interactive probe                                                           | modules stay symlink-materialized for helper coverage; the packaging layer is revisited without touching the (b) backbone |
  | `enabled-plugins`         | confirmed                            | `claude plugin disable flow-module-core@skills-dir --scope project` writes `{"enabledPlugins":{"flow-module-core@skills-dir":false}}` to `.claude/settings.json`                                                                                               | per-repo enablement degrades to the existing symlink-selection mechanism                                                  |
  | `skill-invocation-name`   | confirmed                            | `claude plugin details` reports a skill nested under a plugin root's `skills/` by its BARE directory name, not a plugin-qualified name — settles the naming convention for the deferred skill-move follow-up                                                   | ship the deferred skill move without a verified naming answer; re-probe first                                             |
  | `agent-invocation-name`   | confirmed                            | `claude plugin details` reports an agent nested under a plugin root's `agents/` by its BARE file basename under an `Agents (1)` count, with no manifest `agents` key declared — settles the naming convention for the agent-move (Task 4)                      | ship the agent move without a verified naming answer; keep agents global at `~/.claude/agents/` and re-probe first        |

  **Caveat on `add-dir-discovery`, carried forward from the PR body so this
  table doesn't overstate the evidence:** the probe confirmed discovery
  under the _global_ `~/.claude/skills/` of a sandboxed `$HOME` — it never
  tested discovery under flow's D10 `--add-dir` home, which is the question
  this ADR originally posed and `claude plugin list` accepts no
  `--add-dir`/`--plugin-dir` flag to settle from a non-interactive probe.
  This is exactly why the launcher passes `--plugin-dir <root>` explicitly
  rather than relying on `--add-dir` discovery: the assumption is
  **designed out**, not merely probed. `bin-path-injection` carries a
  narrower caveat of its own: intra-session `PATH` propagation is not
  observable from a one-shot non-interactive probe, which doesn't gate
  anything since the launcher's own `PATH` prefix is the load-bearing
  mechanism.

  All six confirmed on the locally installed build, subject to the two
  caveats above; none is currently operating on a fallback rung. Re-run
  `bun bin/flow-plugin-probe.ts --json` after any Claude Code upgrade —
  `bin/flow-plugin-contract-lint.ts` is the sibling harness for the same
  drift risk, but it is a LOCAL signal, not a CI one: CI installs no
  `claude`, so its real-CLI cases skip on every CI run, and the only place
  it can actually turn red is a maintainer's local `npm run test` /
  `flow-pre-commit` (`bin/flow-plugin-contract-lint.test.ts`). Verified on
  Claude Code 2.1.239, `claude plugin validate` reads component
  directories without following symlinks, so strict coverage is obtained
  against a `cp -RL`-dereferenced twin of each root while the shipped
  symlinked shape is asserted non-strict; every failure the harness
  records is phase-tagged so each spec asserts only its own phase. Since
  Claude Code 2.1.337 strict also warns that claude.ai refuses plugins
  with files in `bin/`; the harness
  (`bin/lib/plugin-validate-report.ts`) tolerates exactly that warning via
  the `--json` report while every other strict finding still fails.

- **Sanctioned break, restated precisely:** the `--all` install's SYMLINK
  set (skills/agents/helpers/validators/completions/wrapper) is still
  byte-parity-by-construction with the pre-module-registry install; the
  per-module plugin roots `discoverAll`/`discoverSelected` append on top are
  strictly ADDITIVE, and are the sanctioned first break named above — not a
  change to the symlink set itself.
- **Contract corrections made against the ratified plan, each with its
  verified evidence:**
  1. `author: { name: "flow" }` is REQUIRED, not the plan's
     scaffolder-byte-identical no-`author` field set — verified live on
     2.1.223: the scaffolder's own output fails a strict validation pass
     with `author: No author information provided` (strict mode treats
     warnings as errors), and adding the recognized `author` field passes
     cleanly without weakening the drift lint the way an unrecognized field
     would.
  2. The root prefix is `flow-module-<id>`, not the plan's `flow-<id>` —
     `flow-research` under that scheme collides with the real
     `flow-research` skill directory (`skills/universal/flow-research`)
     already living in the same skills-home namespace; guarded by a
     regression test in `bin/lib/plugin-manifest.test.ts`.
  3. `flow-plugin-probe.ts` and `flow-plugin-contract-lint.ts` are both
     maintainer-only via `sources.ts`'s `MAINTAINER_ONLY` set (never
     symlinked onto a user's PATH) — omitting them would both red
     `bin/lib/modules.test.ts`'s exact-partition assertion and ship a
     user-facing PATH helper both cross-model reviewers objected to.
  4. Hard timeouts on every `claude` subprocess invocation are implemented
     IN-PROCESS (`node:child_process.spawn` + a manual timer that kills the
     child — not `Bun.spawn`, so the harness also runs correctly inside
     `npm run test`'s Node-hosted vitest process), never by shelling out to
     `timeout`/`gtimeout` — verified absent on PATH on macOS, the primary
     dev platform, so a `timeout`-based implementation would be a silent
     no-op exactly where it's needed.

##### Contracted scope: p6-distribution-impl

1. Settle the three unverified assumptions above first, as spike-grade
   probes recorded in the impl PR (not re-litigated as a planning
   exercise).
2. Extend `flow install` to emit `.claude-plugin/plugin.json` per
   module and materialize selected modules as skills-dir plugins —
   this is the sanctioned `--all` byte-parity break.
3. Route session helpers through plugin `bin/` where assumption (ii) is
   confirmed, retaining `~/.local/bin` PATH symlinks for user-shell
   surfaces (`flow` CLI, completions) and as the degradation fallback
   when it is refuted.
4. Preserve per-user module selection with a never-install-all default
   across the plugin materialization path (core mandatory; per-module
   opt-in; `--all` strictly opt-in) — the hard half of the
   `p2-per-repo-activation-eval` verdict.
5. Per-repo/per-project enablement is **deferred, not required** (the
   other half of that verdict; re-trigger thresholds recorded in its D3
   addendum in this document). If `@skills-dir` plugins honor
   per-project `enabledPlugins` natively (assumption iii), document it
   as a bonus property — it is not an acceptance criterion.
6. Document the update/rollback story: git-checkout-as-version-store,
   idempotent `flow install --upgrade` re-materialization.

Non-goals for `p6-distribution-impl`: marketplace hosting, npm
publishing, signing machinery.

---

## Per-repo module granularity — evaluation (D3)

### Context

flow is distributed to users on heterogeneous stacks, and the skill catalog
keeps growing. The governing question this decision answers is therefore
**which skills a given user, on a given repo, GETS** — install-everything is
never the default — not how much frontmatter a maintainer happens to carry.
The measured maintainer tax below is evidence for the "is this worth a
mechanism" question, not the driver of it.

The **default-install policy is a standing commitment**, already enforced in
code and reconfirmed here rather than re-decided: `flow install` never
installs every module by default. Module selection resolves in this
order — an explicit `--modules <csv>` (or `--all`, or `--core-only` sugar for
`--modules core`) flag wins; failing that, a previously recorded selection is
reused; failing that, a populated install manifest preserves the existing
install's breadth when nothing is recorded (gh#435); failing that, an
interactive TTY prompts once per optional module; failing that
(non-interactive, nothing recorded, no manifest), the install defaults to
**core-only**. `--all` is strictly opt-in — it is never inferred. Verified
against the resolver and its flag-parsing/module-config plumbing:
`bin/lib/setup.ts` (the resolution order and the non-TTY core-only default),
`bin/lib/setup-args.ts` (`--modules` / `--all` / `--core-only`, mutually
exclusive), and `bin/lib/modules-config.ts` (the five-tier resolution:
explicit flag → recorded selection → manifest-derived breadth of an
existing install (gh#435) → TTY per-module Q&A → non-TTY core-only).

The premise this node evaluates against: the interactive launcher loads
**every selected module's skills in one shot**, unconditionally.
`bin/lib/launch.ts`'s `buildInteractiveLaunchArgv()` returns
`["claude", "--add-dir", flowClaudeHome()]` with no per-repo filtering — a
`flow` session on a multi-stack machine sees every installed module's
frontmatter regardless of which repo it was launched from. D10's standalone
skills home (`p2-standalone-skills-home`) already banked the machine-wide
win this could be confused for: a plain `claude` session (no `--add-dir`)
carries zero flow skills. What remains open is only the **narrower**
question — whether a `flow`-launched session on repo A should also avoid
paying for modules only repo B needs.

**Measured figure.** The five current stack skills' frontmatter, by
per-skill byte count (no system tokenizer available in this evaluation):
`flow-svelte` 308, `flow-testing-svelte` 479, `flow-tailwind-shadcn` 343,
`flow-supabase-project` 340, `flow-cloudflare-pages` 374 — **total 1,844
bytes ≈ 461 tokens** (chars/4, floor division, per the reproduction script
below — the per-skill bytes are the values the script prints and sum
exactly to the total; the token figure is the single chars/4 conversion of
that total, not a sum of per-skill token estimates). That is roughly 18% of
flow's 21-skill routing table (≈2,481 tokens) and roughly 0.23% of a 200K
context, and it is prompt-cached (paid once per session, not per turn).
Reproduction (run from a `flow` skills home):

```sh
total=0
for s in flow-svelte flow-testing-svelte flow-tailwind-shadcn \
         flow-supabase-project flow-cloudflare-pages; do
  f=~/.flow/claude-home/.claude/skills/$s/SKILL.md
  n=$(awk 'BEGIN{c=0} /^---$/{c++; if(c==2){exit}} c<2{print}' "$f" | wc -c)
  echo "$s: $n bytes"
  total=$((total + n))
done
echo "total bytes: $total"
echo "approx tokens (chars/4): $((total / 4))"
```

The chars/4 heuristic is approximate by construction — re-run the one-liner
rather than trusting the cited figure to stay exact as skill frontmatter
drifts; the figure here is a falsifiable snapshot, not a guarantee.

### Decision

**No per-repo activation mechanism ships now.** Three candidate mechanisms
were assessed against the measured tax:

| Mechanism                                                                                                    | Verdict                    | Why                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repo-local `.claude/skills/` subset linking                                                                  | **REJECT**                 | Loaded by **every** `claude` session in that repo, including plain `claude` — this re-pollutes exactly what D10 (`p2-standalone-skills-home`) fixed — and it pollutes the consumer repo's own git tree.                                                   |
| Per-repo activation file (`.flow/modules.json`) consumed by the launcher, which builds a filtered mirror dir | **Least-bad, not shipped** | Avoids both defects above, but is not worth 461 tokens of static, prompt-cached weight. Concrete rot risk: the filtered mirror must be rebuilt/invalidated on every `flow install --upgrade`, or the repo silently diverges from the canonical selection. |
| Per-repo standalone homes (one `~/.flow/<repo>/claude-home` per repo)                                        | **REJECT**                 | N homes to keep updated defeats the single-home simplicity D10 just bought.                                                                                                                                                                               |

A fourth shape was scoped but not built, for future reference if a mechanism
ever does ship: **A3 — auto-inferred filtering.** The launcher detects stack
markers (`go.mod`, `package.json`, `Cargo.toml`, …) in the repo it's launched
from and filters modules without requiring an activation file at all. No
such heuristic exists today; this is the **preferred shape** over the
activation-file mirror IF a mechanism is ever built, since it needs no
consumer-repo file and no explicit per-repo bookkeeping.

**B4 forward check (re-verify before building anything):** re-check whether
the Claude CLI has gained a **native** per-session skill blocklist/filter
before building any filesystem-level mechanism. None was documented as of
2026-07-05 per the epic design's D10 investigation
(`.flow/epics/major-refactor-flow-modular-plugin/design.md`); a native
mechanism would make every option above moot.

### Consequences

- **The tax persists on two axes**, not one: (a) negligible **static token
  weight** (461 tokens, prompt-cached — the axis measured above), and (b) an
  **unobserved-but-real mis-invocation risk** — every stack skill's
  `SKIP when:` frontmatter clause is a brittle negative constraint the router must
  get right, and a wrong call in a non-stack repo is a correctness cost the
  token count doesn't capture. This second axis could justify acting before
  the token figure alone crosses any threshold.
- **Split Phase-6 requirement.** `p6-distribution-impl`'s per-user
  never-install-all default is **HARD** — the distribution winner MUST
  provide per-user module selection with a never-install-all default, no
  matter which mechanism (a/b/c) wins. Per-repo/per-project enablement stays
  **DEFERRED (advisory)** per this verdict: if the Phase-6 winner provides it
  natively (as the Claude plugin marketplace's per-project `enabledPlugins`
  does), that is a welcome free outcome, not an acceptance-criterion-grade
  requirement; if launcher + standalone-dir wins instead, add the
  activation-file (or A3) filter only if the Phase-5 audit shows the tax has
  grown or mis-invocation has actually been observed, and only after running
  the B4 check above.
- **Re-trigger threshold.** Re-evaluate this decision if any of: stack-skill
  frontmatter in a single `flow` session exceeds ~1,500 tokens (today: 461);
  the stack + integration module count exceeds ~8 (today: 4 stack +
  2 integration = 6); or a stack skill is observed mis-invoking in a
  non-stack repo.

---

_Prior art: this document carries forward the ratified Phase-1 PRD and the
epic design (`.flow/epics/major-refactor-flow-modular-plugin/design.md`,
decisions D1–D11), reused not re-derived, with the four review-redirect deltas
applied. The Phase-1 feature-grain task breakdown for
`p1-module-registry-install` lives in §7 of that design doc._
