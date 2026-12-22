---
name: flow-coder
description: >-
  Apply a structured edit-set to files in an isolated subagent context, running
  pre-commit verification before returning. Invoked by `/flow-new-feature` step 5,
  `/flow-verify` step 3, and `/flow-refactoring` step 3 — and by the `/flow-pipeline`
  supervisor's interactive code-change redirect path — to keep per-edit
  Edit/Write tool calls and their diff-bearing tool_results out of the
  supervisor's transcript. Not for direct user invocation.
---

# Goal

The `/flow-coder` skill applies a caller-provided edit-set to files inside
an isolated Task-tool subagent context, runs `flow-pre-commit --json`
against the post-edit worktree, and returns a structured artifact at
`<worktree>/.flow-tmp/coder-result.json`. The supervisor never sees the
per-edit `Edit`/`Write` calls or the pre-commit transcript — it only sees
the wrapper's brief return summary and reads the artifact once.

# When to Use

- `/flow-new-feature` step 5 (Implement) on the wider-scope path of its hybrid
  threshold — the caller composes an edit-set from the approved plan's
  per-task Contract blocks when a plan with a Task breakdown heading
  (any level, case-insensitive) was supplied (entries then carry the
  optional `contract` / `acceptance`
  fields), falling back to the `it.todo()` list and the scout's
  `## affected_modules` when no plan applies.
- `/flow-verify` step 3 (Fix Failures) per outer attempt — the caller composes
  an edit-set from the `failure` JSON object emitted by `flow-pre-commit
--json` (one entry per failed check, naming the source file + the issue
  the fix should resolve).
- `/flow-refactoring` step 3 (Apply Transformations) on the wider-scope path of
  its hybrid threshold — the caller composes an edit-set from the Step 2
  refactor plan and the affected modules.
- The `/flow-pipeline` supervisor's interactive code-change redirect path —
  when a user types a non-trivial code-change redirect (e.g. "rename foo to
  bar") at a worktree-existing phase, the supervisor composes a structured
  edit-set `{file, intent, expected_outcome}` from the verbatim redirect and
  invokes `/flow-coder` rather than editing inline (bare triples — a free-form
  redirect has no plan contract to source the optional fields from). See
  `skills/pipeline/flow-pipeline/references/redirect-handling.md` and the
  "Mid-flight code-change redirects" section of
  `skills/pipeline/flow-pipeline/references/phases/mid-flight-redirects.md`.

Every caller composes the required `{file, intent, expected_outcome}`
triple. **Optional** per-entry fields extend it: `contract` — the
task's interface spec (files / signatures / exported symbols / call-site
edits, or the change-type surgical form) copied from an approved plan's
Contract block — `acceptance` — a runnable per-edit check — and
`skill_docs` — absolute skill/reference paths the subagent Reads before
any entry's first edit (up front) and records in the artifact's `skills_read`. Today
`/flow-new-feature` step 5's plan-contract path and `/flow-verify`'s UI fix
rounds compose them (verify passes the UI rule paths as per-entry
`skill_docs`; the Layout Intent rides `DESIGN_CONTEXT`); `/flow-refactoring`
and the redirect path keep composing bare triples, and the
subagent treats an entry without them exactly as before (see
`flow-coder-instructions/SKILL.md` for how `contract` is honored as a
strong prior via a mechanical pre-check).

One more **optional** caller argument, `GUIDANCE_PLAN` (the literal `auto`; its
presence opts in and its value is never forwarded), is passed only by
`/flow-new-feature` Step 5, on every wider-scope run including `mode:fix`
re-entries. It makes this wrapper merge the UI, metrics and system-design rule
paths into each entry's `skill_docs` via `flow-coder-guidance` before the
spawn, and the merge resolves the run's plan itself, so Step 5's paths arrive
through that merge, not through the caller. Every other caller omits it and sees
byte-identical behaviour.

# When NOT to Use

- Trivially scoped edits where the caller's own hybrid threshold says
  inline is cheaper. `/flow-coder` itself does not apply a threshold — its
  callers decide whether to invoke it. The four known callers use
  different bars: `/flow-new-feature` step 5 stays inline at ≤1 file AND ≤30
  LOC AND every file named in the prompt; `/flow-verify` step 3 stays inline
  on single-line type/lint errors in one file; `/flow-refactoring` step 3
  uses the same bar as `/flow-new-feature` step 5; and the `/flow-pipeline`
  supervisor's interactive code-change redirect path reuses
  `/flow-new-feature` step 5's `≤1 file AND ≤30 LOC AND every file named`
  bar to keep trivial redirects inline. See each caller's
  "Spawn procedure (wider-scope path only)" section for the canonical
  threshold. The Task-tool round trip costs more than the bytes saved
  on a one-line fix; the threshold exists to preserve the inline path
  for those cases.
- Direct user invocation. `/flow-coder` is invoked by other skills, not by
  humans — the spawn prompt expects a structured edit-set the user is not
  going to compose by hand. A human typing `/flow-coder` by hand is still
  forbidden; but the `/flow-pipeline` supervisor routing a user's free-form
  redirect through `/flow-coder` is NOT direct user invocation — the supervisor
  composes the edit-set, not the human, so it is a skill-initiated
  invocation like the other three callers.
- Multi-turn refinement. Each `/flow-coder` invocation is one-shot — applies the
  requested edits, runs verify, returns the artifact, exits. Iterative
  refinement is the caller's job (compose a new edit-set, re-invoke).
- Discovery / scouting / review work. `/flow-product-planning`'s discovery,
  `/flow-new-feature`'s scout, `/flow-pr-review`'s multi-agent review, and
  `/flow-pr-review`'s fix-applier already own those concerns; `/flow-coder` only
  applies edits that have already been decided.

# How it works

This skill is a thin wrapper around a one-shot **Independent Edit-Applier
Subagent**. The wrapper itself does no file reads and no edits — it spawns
one Task-tool subagent (`subagent_type: $CODER_SUBAGENT`, resolved to the
plugin-qualified `flow-module-core:flow-edit-applier` on a plugin-root
install, or a guarded `general-purpose` fallback), passes the
caller's structured edit-set plus the absolute paths to write, and waits
for the subagent to return a brief both-sides summary (plus at most one
safeguards re-spawn if Anthropic safeguards stop it; see step 4). The subagent does
the heavy lifting in its own isolated context: opening each cited file,
making the edits, running `flow-pre-commit --json`, and writing the
structured artifact at `<worktree>/.flow-tmp/coder-result.json`.

The supervisor session that loads this skill (typically `/flow-pipeline`
step 5 or step 6 via `/flow-new-feature`, `/flow-verify`, or `/flow-refactoring`) only
ever sees:

1. The prose of this SKILL.md (the wrapper).
2. The Task-tool call's prompt and brief result envelope.
3. The one-paragraph summary the subagent returns.
4. The caller's single read of `.flow-tmp/coder-result.json` body when it
   needs `verify_status` or per-edit dispositions.

It never sees the per-edit `Edit`/`Write` tool calls, the diff-bearing
tool_results, the `flow-pre-commit` transcript, or the file reads. Those
stay inside the subagent's context. Same context-cost surgery PR #95
applied to `/flow-product-planning`'s discovery and the fix-applier refactor
applied to `/flow-pr-review`'s address loop — `/flow-coder` is the analogous fix for
the implement phase itself.

The trade-off is intentional: the caller cannot refer back to the
edit-application transcript in later steps. The contract that absorbs the
trade-off is `coder-result.json` itself — its typed fields (`status`,
`edits`, `verify_status`, `rejected_alternatives`, `anti_patterns_found`,
`summary`) are what `/flow-new-feature` step 5, `/flow-verify` step 3, and
`/flow-refactoring` step 3 consume.

## Independent Edit-Applier Subagent

**Task-tool fan-out is intentional.** This step ("Independent Edit-Applier
Subagent") spawns one edit-applier agent via the Task tool. When `/flow-coder`
is loaded by `/flow-new-feature` step 5, `/flow-verify` step 3, or `/flow-refactoring`
step 3 (themselves loaded in-process by `/flow-pipeline` steps 5 and 6,
or by any pipeline step that invokes `/flow-refactoring`), this fan-out is
permitted by the named Task-tool exception #6 in
`skills/pipeline/flow-pipeline/SKILL.md`'s "Hard rules" section (itself
anchored on this step's heading name, not its number, so it survives
future renumbering). Outside the supervisor context, the Task tool is
unrestricted, so the spawn runs identically. Either path: one subagent,
returns artifact on disk + a brief summary.

**Verify re-run inside the subagent — load-bearing.** The subagent re-runs
`flow-pre-commit --json` _after_ applying every edit, before returning.
Type/lint/test failures caused by the edit surface in-context where the
edit rationale is still live, not after the subagent exits and the parent
caller sees a verify failure with no rationale context. Skipping this
re-run returns the refactor to its pre-`/flow-coder` shape.

**Negative-findings slots are required.** The artifact's
`rejected_alternatives` and `anti_patterns_found` arrays are not optional
decorations — they are the slots where the subagent records what it
learned should NOT be done. The spawn prompt below tells the subagent to
populate them proactively; the schema makes them required keys (empty
arrays are permitted only when the subagent genuinely encountered no
alternatives or anti-patterns).

## Spawn procedure

**Load the Task tool before spawning.** In Claude Code sessions where neither `Task` nor its alias `Agent` is surfaced top-level by the harness (both are aliases of the same one-shot subagent-spawn primitive: identical `subagent_type` / `prompt` / `description` schema), the spawn will silently fall through to in-line execution unless the schema is loaded first. Before the Task call below, run `ToolSearch query="select:Task"` and confirm the response contains either a `<function>{"name": "Task", ...}</function>` or a `<function>{"name": "Agent", ...}</function>` line. If it does not, **do not fall back to in-line execution** — escalate `NEEDS HUMAN: task-tool-unavailable: coder-edit-applier` and exit. The fan-out's value is its context isolation; an in-line fallback breaks the contract that this exemption is justified by.

The wrapper spawns the subagent once per `/flow-coder` invocation. Before the
spawn:

1. Resolve the working directory absolutely into a single shell variable
   `$WORKTREE`. If the caller passed a `WORKTREE` value (typical when
   invoked from `/flow-new-feature`, `/flow-verify`, or `/flow-refactoring` running inside
   `/flow-pipeline`),
   use it as-is. Otherwise, set `WORKTREE="$(pwd)"` explicitly. Then derive
   the artifact path from it:

   ```bash
   WORKTREE="${WORKTREE:-$(pwd)}"
   ARTIFACT_PATH="$WORKTREE/.flow-tmp/coder-result.json"
   ```

   `ARTIFACT_PATH` is the canonical handle for the artifact location;
   the caller's existence check and body read both use it so the path
   lives in exactly one place.

2. Resolve the skill base directory absolutely. The Skill tool prints
   "Base directory for this skill" at the top of this SKILL.md when
   loaded — capture it as `SKILL_DIR`. Then derive:
   - `INSTRUCTIONS_PATH = <SKILL_DIR>/../flow-coder-instructions/SKILL.md`

   The subagent reads its instructions via this absolute path. Pass
   `SKILL_DIR` so the subagent never has to resolve sibling references
   relative to its `cd`'d worktree, where they don't exist. Also create
   the consumer-side `.flow-tmp/` directory now (single side-effect
   attribution site for the parent dir; the subagent only writes the
   file):

   ```bash
   mkdir -p "$WORKTREE/.flow-tmp"
   ```

   Then write the `EDIT_SET` (inline or from the caller's file) verbatim to
   `$WORKTREE/.flow-tmp/coder-edit-set.json` on EVERY invocation, before
   the spawn, so a `partial` turn-budget return still leaves the file for
   the caller's step-5 skills check. In the same step delete any
   `coder-edit-set.retry.json`, `coder-result.first.json` and
   `coder-safeguards-outcome` left by an earlier invocation, so a caller only
   ever sees this run's retry set and safeguards outcome.

   When the caller passed `GUIDANCE_PLAN`, in that same Bash step run
   `flow-coder-guidance --worktree "$WORKTREE" --plan auto
--edit-set-file "$WORKTREE/.flow-tmp/coder-edit-set.json"` (guard with
   `command -v flow-coder-guidance`). It rewrites the file in place with each
   entry's computed guidance paths appended to its `skill_docs` and prints
   `{"added":N,"skips":[...]}`. A missing helper, a non-zero exit or a
   non-empty `.skips[]` is a named skip line ("guidance merge skipped: ..."),
   never a failure; a non-zero exit's skip line quotes the helper's stderr
   first line (e.g. "guidance merge skipped: flow-coder-guidance: --worktree
   needs a non-empty value"). The spawn proceeds on the edit-set as written. A
   `--plan auto:` stderr note (no plan found) is an informational named line,
   not a skip: the merge still ran, with no plan-gated guidance.

3. Resolve the subagent type. The `agents/flow-edit-applier.md` definition
   (Bash/Read/Edit/Write/Grep/Glob/NotebookEdit allowlist, no
   `effort:`/`model:` pins) resolves in two tiers so the pipeline never
   fails on an unknown agent type. Plugin-hosted agents are addressable
   ONLY by the plugin-qualified name `<pluginRootName>:<agentBasename>` —
   a bare `flow-edit-applier` subagent_type fails Task-tool resolution
   outright (measured: "Agent type 'flow-scout' not found"):

   ```bash
   CODER_SUBAGENT=general-purpose
   if [ -f ~/.flow/claude-home/.claude/skills/flow-module-core/agents/flow-edit-applier.md ]; then
     CODER_SUBAGENT=flow-module-core:flow-edit-applier
   else
     echo "NOTICE — agent-fallback: flow-edit-applier → general-purpose (definition not installed; tool-allowlist containment lost — run \`flow install\`)."
   fi
   ```

   Make exactly **one** Task-tool call (plus at most one safeguards re-spawn,
   step 4):

   ```
   subagent_type: $CODER_SUBAGENT
   description:   Edit-applier for /flow-coder
   prompt:        <the prompt template below, with variables filled in>
   ```

   **Per-phase model (implement → coder) resolution.** The Edit-Applier is the
   `implement` fan-out's write half; resolution field `state.modelImplement`
   with the coder config-only fine-grain layered **above** it — precedence
   `config.models.coder > state.modelImplement(--model-implement) >
config.models.implement > inherited` (see
   `../flow-pipeline/references/model-routing.md`). Resolve via `jq` and pass
   the non-empty result as the Task call's per-spawn `model:` (empty ⇒ omit ⇒
   inherit). There is **no** `--model-coder` flag — the finer grain is
   config-only:

   ```bash
   SLUG="$FLOW_SLUG"
   CODER_MODEL=$(jq -r '.models.coder // empty' ~/.flow/config.json 2>/dev/null)
   [ -z "$CODER_MODEL" ] && CODER_MODEL=$(jq -r '.modelImplement // empty' ~/.flow/state/"$SLUG".json)
   [ -z "$CODER_MODEL" ] && CODER_MODEL=$(jq -r '.models.implement // empty' ~/.flow/config.json 2>/dev/null)
   # Non-empty ⇒ pass model: "$CODER_MODEL" on the Task call; empty ⇒ omit.
   CODER_EFFORT=$(command -v flow-spawn-effort >/dev/null 2>&1 && flow-spawn-effort coder)
   # Non-empty ⇒ pass effort: "$CODER_EFFORT" on the Task call; empty ⇒ omit.
   ```

   `CODER_EFFORT` (`config.efforts.coder`, else follow the session — see
   `../flow-pipeline/references/model-routing.md`) rides the same Task call as
   its per-spawn `effort:` argument.

4. When the subagent returns, treat its 3–5 sentence summary as the chat
   output. Do **not** read the artifact body in the wrapper (the skills-check
   helper below is a subprocess returning a small verdict, not a body read) —
   the caller (`/flow-new-feature`, `/flow-verify`, or `/flow-refactoring`)
   reads it once when it needs `verify_status` or per-edit dispositions, and
   reading it twice in the same context erodes the context-cost win.

   **Waiting for the agent.** The spawn is asynchronous; wake only on the
   agent's completion notification (or its handback message). An artifact
   poll may detect a hung agent but never counts as completion: the agent
   writes interim `partial`/`complete` states and may amend the artifact
   until it hands back. A stop blocked once by the stop guard while the
   agent runs is expected — stop again rather than polling;
   never a foreground `sleep` loop (see
   `../flow-pipeline/references/polling-protocol.md` "What this wait means
   for the harness-native wake").

   **Safeguards-stop retry.** Before any partial-result continuation, whether
   or not the Task is marked failed: when the artifact is missing, invalid or
   `status: partial` and `flow-safeguards parse` (run on the Task's text saved
   to `.flow-tmp/safeguards-stop-coder.txt`) reports `stopped:true`, follow the
   coder shape of `../flow-pipeline/references/safeguards-stop-retry.md` and
   skip the continuation below. An unknown cause is never retried here: the
   edits may be half-applied. From `$WORKTREE`, run `flow-safeguards agent-lost
   --site coder --shape stripped --text-file .flow-tmp/safeguards-stop-coder.txt
   --log .flow-tmp/safeguards-retries.jsonl >
   .flow-tmp/agent-lost-coder.json`. Move the partial artifact aside to
   `coder-result.first.json`, then run `flow-safeguards retry-set
   --edit-set $WORKTREE/.flow-tmp/coder-edit-set.json --partial-result
   $WORKTREE/.flow-tmp/coder-result.first.json --out
   $WORKTREE/.flow-tmp/coder-edit-set.retry.json` and spawn one fresh Task
   with the spawn template, minus the Planned guidance block, rendered over the
   retry edit set (no `skill_docs`, applied entries removed). If the retry is
   stopped again (no complete artifact and `parse` reports `stopped:true`) or
   leaves no artifact at all (missing or invalid), do not merge: move any
   `coder-result.json` it left to `coder-result.retry-partial.json` and run the
   same `agent-lost` command again on its text. When it was stopped again, also
   write `stopped-again` to `$WORKTREE/.flow-tmp/coder-safeguards-outcome`; the
   callers read that file, not the artifact, and escalate
   `coder-safeguards-stop`. Otherwise a missing artifact is an ordinary miss.
   When the retry left an artifact, run `flow-safeguards retry-set --merge
   --first ... --second ... --out ...`, write `recovered` to the same file and
   run `flow-safeguards agent-recovered --site coder --log
   .flow-tmp/safeguards-retries.jsonl` with one `--dropped-guidance <path>` per
   `droppedGuidance` entry `retry-set` printed (pass the same flags to a second
   `agent-lost`). Never write these records by hand. This is at most one
   safeguards re-spawn, a fresh spawn and never a `SendMessage` continuation.

   **Partial-result continuation.** If the Task result is marked partial
   with an agent id, or the artifact is missing, invalid, `status:
partial`, or an `Agent stalled` failure, send exactly one `SendMessage`
   continuation per
   `../flow-pipeline/references/partial-result-continuation.md` (its Stall
   branch for the `Agent stalled` case) before treating it as a miss. The
   wrapper's only post-spawn job otherwise is the completeness check:

   ```bash
   jq -e '.status == "complete" and .verify_status == "pass"' "$ARTIFACT_PATH" >/dev/null
   ```

   on missing, invalid, or `status: partial` artifact, surface the
   failure to the caller — the wrapper itself never retries beyond the
   safeguards re-spawn above (the single skills `SendMessage` below
   continues the same spawn; it is not a retry or a second Task call).

   **Skills check (entries with skill_docs).** Runs when any entry carries
   `skill_docs`, and also when `GUIDANCE_PLAN` was given even if none does.
   Guard with
   `command -v flow-coder-skills-check` (absent ⇒ one named-skip line,
   "skills check unavailable", and continue). Run `flow-coder-skills-check
   --artifact "$ARTIFACT_PATH" --edit-set-file "$WORKTREE/.flow-tmp/coder-edit-set.json"`,
   appending `--plan auto` when `GUIDANCE_PLAN` was given and the run is not a
   stripped safeguards retry (never otherwise: `/flow-verify` fix rounds never
   get `--plan`). After a
   stripped safeguards retry, point `--edit-set-file` at
   `$WORKTREE/.flow-tmp/coder-edit-set.retry.json` (no `--plan`), which has no
   `skill_docs`, never the original — otherwise its continuation re-reads the
   dropped guidance. On `.needsContinuation ==
   true`, load `SendMessage` and send exactly ONE continuation to the same
   agent: "Your artifact's skills_read is missing these required paths:
   <missing>, and these were first read only after the first edit: <late>.
   Do not restart. Read each now whole with the Read tool, one file per
   call. Recheck every edit to a file whose entry listed that path; fix any
   edit that does not conform, re-run `flow-pre-commit --json`, add each
   path to skills_read, record any deviation you cannot fix as a new
   anti_patterns_found entry, and keep every existing entry. Update the
   artifact with the Edit tool (status complete as your final write), and
   hand back only after that write's result shows success — never in the
   same message; if the write is refused, say so in your summary." Wait for
   the next completion notification, re-run the completeness check and the
   skills check once, and name any residual missing/late in the one-line
   confirmation. Cap: one skills continuation
   per spawn, sent after any partial-result continuation has resolved; a
   refused or failed `SendMessage` falls through to reporting the residual
   (never escalates).

   **Reporting the check result (every skills-check run, with or without a
   follow-up; use the last run).** When `.artifactWriteRefused == true` or
   `.unverified` is non-empty, the confirmation and the forwarded summary
   lead with "the agent's reply is not reflected in its record" plus which
   (refused record write / claimed-unread paths). When `.evidence ==
   "self-report"`, say so in plain words by `.evidenceSkip`:
   `transcript-not-found` -> "the coding agent's activity log could not be
   found, so this was checked against its own report only";
   `transcript-unrecognized` -> "the coding agent's activity log could not
   be read (a likely Claude Code format change), so this was checked against
   its own report only".

## Spawn prompt template

Fill in the seven `{{...}}` placeholders before passing to the Task tool:
`INSTRUCTIONS_PATH`, `EDIT_SET`, `DESIGN_CONTEXT`, `EXCLUDED_PATHS`,
`WORKTREE`, `SKILL_DIR`, `ARTIFACT_PATH`. `{{DESIGN_CONTEXT}}` is
**optional**: it renders the caller's optional `DESIGN_CONTEXT` Skill
argument (authored by `/flow-new-feature` Step 5's "Design context
(omit-when-absent)" sub-step, or by `/flow-verify`'s UI fix rounds — the
wrapper only renders it, never composes it). When the caller passed no `DESIGN_CONTEXT`, **omit the entire "Design
context" block below — the two label lines and the placeholder — so non-UI
spawn prompts stay byte-identical to the pre-design-context shape.**

The "Planned guidance" pointer block is **optional** too and has no
placeholder of its own (it reuses `{{WORKTREE}}`): include it only when the
caller passed `GUIDANCE_PLAN`, `flow-coder-guidance` ran and exited 0 with no
`.skips[]`, and the spawn is not a stripped safeguards retry (which renders
over `coder-edit-set.retry.json`, carrying no `skill_docs`); omit both its
lines otherwise, so every other caller's spawn prompt stays byte-identical.

`{{EXCLUDED_PATHS}}` is likewise **optional**, mirroring the
`{{DESIGN_CONTEXT}}` convention: every caller composing an edit-set (from a
plan) passes it when `$WORKTREE/.flow-tmp/excluded-paths.json` exists and
is non-empty (verbatim `cat`), with the same prose-bullet fallback as
`/flow-new-feature`'s scout spawn (quote plan.md's `## Alternatives considered`
bullets when the JSON is absent or malformed but the section is non-empty).
Omit the block entirely — both label lines and the placeholder — when
neither source exists, so a plan-less or alternatives-free invocation sees
a byte-identical spawn prompt. **Consumption:** when an edit-set entry's
`intent` would naturally lead toward a shape this block names as excluded,
do NOT implement that shape — record it in `rejected_alternatives` instead
(`considered_approach` = the excluded shape, `why_rejected` = the quoted
reason) and implement the non-excluded alternative.

```
You are the Independent Edit-Applier Subagent for `/flow-coder`. You run in an
isolated context and return an artifact on disk plus a brief summary.

If the line `flow-instructions-sentinel: flow-coder-instructions` is NOT
in your context, read the instructions at:
  {{INSTRUCTIONS_PATH}}

Edit-set (verbatim, JSON-shaped):
  {{EDIT_SET}}

Planned guidance (omitted entirely when the caller passed no `GUIDANCE_PLAN`, the merge was skipped or failed, or on a stripped safeguards retry):
  Planned guidance paths were merged into `{{WORKTREE}}/.flow-tmp/coder-edit-set.json`; Read that file before your first edit and treat each entry's `skill_docs` there as authoritative over the inline copy above.

Design context (REQUIRED reading before the first UI edit; this block is
omitted entirely when the caller passed none):
  {{DESIGN_CONTEXT}}

Excluded paths (closed alternatives this edit-set must never re-propose;
omitted entirely when the caller passed none):
  {{EXCLUDED_PATHS}}

Working directory (cd here before reading any project files):
  {{WORKTREE}}

Skill base directory (resolve sibling references against this absolute
path — they do not exist relative to {{WORKTREE}}):
  {{SKILL_DIR}}

Write the structured artifact to (absolute path):
  {{ARTIFACT_PATH}}

Follow the flow-coder-instructions steps in order. You are one-shot — do not
ask the user clarifying questions. When the edit-set leaves something
unspecified, make a defensible assumption based on the surrounding code
and project conventions, and surface every assumption you made in the
artifact's `rejected_alternatives` or `anti_patterns_found` slots.

Populate `rejected_alternatives` for every edit-shape you considered and
rolled back, and `anti_patterns_found` for every off-pattern observation
the next session should know about. An empty array is permitted only when
you genuinely encountered none — silence is not the default. Set
`introduced_by_this_pr` on every `anti_patterns_found` entry: `true` for a
pattern living in code this edit-set added or changed (which must then
clear the fix-now bar — small / low-risk-mechanical / in-scope — or be
fixed instead of noted), `false` for a pre-existing pattern in surrounding
code. Do not call
`gh issue create`, `flow-create-issue`, or any tracker integration; surface
deferred-worthy observations as `anti_patterns_found` and let the parent
caller file the issue if appropriate.

Proactive verification of cited identifiers. Before writing an Edit/Write tool call that cites a file path, line number, function name, exported symbol, import path, env-var name, URL, commit SHA, PR number, or issue number, verify the value live against its source: read the file at the exact path, grep for the symbol in the canonical module, run `git rev-parse <ref>` for a SHA, run `gh pr view <n> --json title,state,mergedAt` for a PR, run `gh issue view <n> --json title,state` for a plain issue. The PR and issue lookups are distinct surfaces — `gh pr view` against an issue number fails or surfaces the wrong record. Latent values from earlier in this subagent's session may have drifted — re-read before citing. The canonical rule lives in `AGENTS.md` (flow's own repo) or `references/agent-conduct.md` (a repo seeded from `templates/`) under the 'Verify factual claims before emitting them.' rule (the bolded rule prefix is the stable anchor).

Return a one-paragraph summary (3–5 sentences) that surfaces BOTH sides
of what you learned: at least one positive (top edit's intent, the verify
verdict, edit count applied) AND at least one negative (top entry from
`rejected_alternatives` or `anti_patterns_found`). A summary that names
only positive findings fails the contract. Do not paste the artifact JSON
back; the artifact on disk is the record.
```

The artifact's JSON schema is documented verbatim in
`flow-coder-instructions/SKILL.md` step 4. Both files declare the same
six top-level keys (`status`, `edits`, `verify_status`,
`rejected_alternatives`, `anti_patterns_found`, `summary`); a structural
lint at
`bin/skill-md-lint.test.ts` enforces the schema-drift symmetry, and a
runtime validator at `bin/lib/coder-schema.ts` lets callers assert shape
before consuming the artifact.

The sixth named Task-tool exemption is documented bidirectionally in
`.claude/rules/flow-supervisor-contracts.md` `## Don'ts` and `skills/pipeline/flow-pipeline/SKILL.md`
"Hard rules" — both files name "Independent Edit-Applier Subagent" as
the heading anchor.

# Verification

- Exactly one Task-tool call to the Edit-Applier Subagent per `/flow-coder`
  invocation, plus at most one safeguards re-spawn; the wrapper did not retry
  on missing artifact (the caller
  decides whether to re-invoke).
- `.flow-tmp/coder-result.json` exists at the resolved absolute path with
  all six top-level keys (`status`, `edits`, `verify_status`,
  `rejected_alternatives`, `anti_patterns_found`, `summary`).
- The wrapper's transcript contains no per-edit `Edit`/`Write` prose, no
  `flow-pre-commit` output, and no file-read prose — those stayed inside
  the Edit-Applier Subagent.
- The wrapper's chat output is the subagent's 3–5 sentence both-sides
  summary plus a one-line existence-check confirmation; never the full
  artifact JSON.
- `verify_status` is the literal `"pass"` or a head/tail-capped failure
  excerpt — never a free-form prose summary of the verify outcome.

# Constraints

- NEVER do edit-application work in the wrapper's context. The
  Edit-Applier Subagent owns the per-file `Edit`/`Write` calls, the
  pre-commit run, and the artifact write. Loading reference docs, opening
  cited files, or drafting edits inline defeats the entire point of the
  subagent fan-out.
- NEVER make more than one Task-tool call per `/flow-coder` invocation, plus
  at most one safeguards re-spawn. The
  single fan-out is the named exemption; multi-call fan-out is not
  authorised. If the artifact is missing after the spawn, surface the
  failure to the caller — the wrapper itself never retries beyond that
  safeguards re-spawn (the single
  skills-check `SendMessage` is a continuation of the same spawn, not a
  retry). Re-invocation is the caller's decision; a second call inside
  this run (beyond the one safeguards re-spawn) would violate the
  one-Task-call invariant.
- NEVER read `.flow-tmp/coder-result.json` body in the wrapper. The
  cheap `jq -e` completeness check and the `flow-coder-skills-check`
  verdict (both in step 4) are the only allowed artifact access between
  spawn and return. The caller's first read of the
  body is the single read; reading earlier would duplicate that read in
  the same context.
- NEVER let the subagent own the `mkdir -p .flow-tmp/`. Single
  side-effect attribution site: the wrapper alone creates the directory.
  The subagent only writes the file.
- NEVER pass a free-form prose edit description to the subagent. The
  edit-set must be a JSON-shaped list of `{file, intent, expected_outcome}`
  entries (each optionally extended with the `contract` and `acceptance`
  fields above) — the subagent's contract depends on the structure to know
  when an edit landed and what each entry was meant to achieve.
- NEVER spawn a nested Task call from inside the subagent. flow's
  flat-fan-out policy — nesting is platform-possible since Claude Code
  v2.1.172 but deliberately not used at this site; see the flow repo's
  `docs/nested-subagents-assessment.md` (rationale only; not shipped by
  `flow install`) — forbids it. If the subagent
  needs context the edit-set doesn't carry, it records an
  `anti_patterns_found` entry and the parent caller decides how to
  proceed.
