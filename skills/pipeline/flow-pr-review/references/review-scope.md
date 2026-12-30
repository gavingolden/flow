# Review scope, lens gates, and the bounded widen

Full detail for Step 3's scope/gate resolution and the Step-3.5 widen
sub-step `SKILL.md` points at — kept out of `SKILL.md` itself to stay
under the file's line-budget lint ceiling.

Why: every step-8 review entry that clears the Step 1.5 metadata triage today spawns
all six lenses over the whole PR diff, even on a one-file fix-loop
re-entry or a docs-only PR. `flow-review-scope` resolves `full | delta`
scope and content-gates lenses with nothing in their domain, so cost
scales with what actually changed. Config opt-outs: `review.lensGates`
and `review.deltaScope` in `~/.flow/config.json` (both default `true`;
strict `false` disables — `--no-gates` / `--force-full` are the
equivalent CLI overrides).

## Resolve scope and gates (Step 3 preparation)

`flow-review-prep` already ran `flow-review-scope` for you as part of the
review phase's single setup call (Step 2) — do NOT run it again here. The
gate rules it applied read the static-analysis pre-digest's
`dependencies`/`security` signals for the never-skip-on-signal overrides.
The supply-chain lens stays on for any of three triggers: a changed
manifest/lockfile, a static-analysis npm-audit `dependencies` signal, or a
new bare-specifier import added in the reviewed diff.

Read the results `flow-review-scope` already wrote:

```bash
SCOPE_KIND=$(jq -r .scope "$WORKTREE/.flow-tmp/review-scope.json")
GATED_LENSES=$(jq -r '.gates | to_entries[] | select(.value.run==false) | .key' "$WORKTREE/.flow-tmp/review-scope.json")
DELTA_FILES=$(jq -r '.delta_files[]' "$WORKTREE/.flow-tmp/review-scope.json")
```

(Read gate verdicts from `review-scope.json` only — the `--force-full`
widen pass rewrites it, so a copy elsewhere can go stale.) `flow-review-prep`
already captured every `NOTICE — review-scope:` / `NOTICE — lens-gated:`
line the helper printed, under `SUMMARY`'s `.notices` — these are the
user-visible cost signals; echo them from there.

`DIFF_PATH="$WORKTREE/.flow-tmp/diff.txt"` is now the file
`flow-review-scope` wrote (full or delta, capped). Step 3.5 and the
Gemini lens must NOT regenerate it — both fallbacks are guarded by "if
the file doesn't already exist", so the invariant is ordering:
`flow-review-scope` runs before either. A future unconditional
`flow-pr-diff "$PR_NUMBER" > "$DIFF_PATH"` re-generate would silently
clobber the delta scoping.

## Risk tier

`flow-review-scope` also resolves a `light | standard | deep` risk tier
(`bin/lib/review-tier.ts`) from diff size, security-sensitive paths, a
dependency change, and the plan's high-stakes flag, and writes `tier` /
`tier_reasons` into `review-scope.json` alongside `gates`. The
conventional-commit-prefix signal is part of `TierSignals`
(`commitPrefix: string | null`) but is **not yet threaded** through this
CLI — the only caller (`flow-review-scope.ts`) has no PR-title/branch-commit
read on hand and hardcodes `commitPrefix: null`, so the signal never fires
today; it is a real field on a real interface, just not wired to a live
input. Default is `standard`; any single HIGH signal (a security-sensitive
path, a dependency change, a plan high-stakes flag, or a large diff) forces
`deep`; `light` requires EVERY signal to be low at once. `light` is defined by SUBTRACTING the three
lowest-yield lenses (security, performance, supply-chain) — never by
`ALWAYS_ON_LENSES`, which is a vacuity classification, not a yield
ranking. Each lens the tier keeps is still subject to its own content
gate above. The commit prefix is a weak, asymmetric signal: a low-risk
prefix (docs/chore/style/test) may lower `standard` to `light`, but may
never raise a tier, override a path/dependency/high-stakes signal, or by
itself force `deep`.

The tier and the content gate reconcile at exactly one site,
`composeSpawnSet`, in this FOUR-LEVEL precedence:

1. A lens named in the static-analysis hit set is forced ON regardless
   of gate or tier (the "never-skip-on-signal" override, moved here out
   of `evaluateGates` — see D3's single-site correction).
2. Otherwise a lens the content gate skips (`gates.<lens>.run == false`)
   stays skipped, preserving the gate's own reason.
3. Otherwise a lens the tier drops (`tier === "light"` and the lens is
   one of the three above) is skipped with a reason naming the tier.
4. Otherwise the lens runs.

`review-scope.json`'s `gates` field already reflects this composed
result — `--force-full` bypasses the tier the same way it bypasses
delta scoping, so a forced-full run's composed gates are never
tier-dropped.

## Spawn only the ungated lenses

Loop only over lenses where `gates.<lens>.run == true` (from
`review-scope.json`) — the tier's drops are already folded into this
same field, so no separate tier check is needed at the spawn loop. Each
Task carries `description: "review lens:
<lens>"` — the telemetry collector attributes subagent-transcript usage
by this description string when a lens falls back to `general-purpose`
(whose `agentType` carries no lens suffix).

When `flow-agy-lenses` is delegating (see
[delegated-lenses.md](delegated-lenses.md)), subtract the lenses its
envelope reports as `delegated` from this loop: spawn only the `task`-routed
lenses up front, then the helper's `fallback` lenses.

Skip both intent guessers — the Claude agent and the Gemini guess, which
`flow-review-bg start` skips as `gemini-intent-guess-delta-reentry` — when
`SCOPE_KIND == delta` AND `$WORKTREE/.flow-tmp/intent-resolution.json`
already exists from a prior run — a delta diff cannot support a fresh purpose
guess. Step 3.6 then
reuses the prior resolution, noted as `intent-guess-skipped: delta
re-entry, prior resolution reused`.

Each lens prompt's `## Review scope` section (`{{REVIEW_SCOPE}}` in
`agent-prompts.md`) substitutes:

- **Full scope:** `Full PR diff: <delivered> of <expected> changed files
in the diff (<shortened> shortened).` from `.diff_files`.
- **Delta scope:** `Delta re-entry: the diff below covers only
  <base>..<head> (<n> files). Read every listed file in full; findings
  must still cite PR-touched lines. If a delta hunk changes a contract
  used by unchanged PR files, report it as a finding — do not assume the
  earlier review covered it.` followed by the `$DELTA_FILES` list and the
  same count from `.diff_files`, which names "files changed since the last
  review" (`since_last_review`), not the whole PR.

Both scopes, when `.diff_parts` has more than one entry, also carry the
part table — one row per part: part number, start line, line count
(`end_line - start_line + 1`) and files:

```bash
jq -r '.diff_parts[] | "\(.part) | \(.start_line) | \(.end_line - .start_line + 1) | \(.files | join(", "))"' "$WORKTREE/.flow-tmp/review-scope.json"
```

A one-part diff carries no table.

When there is a part table, do NOT inline `.flow-tmp/diff.txt` into a Task
prompt: it is too large to read at once or to repeat per reviewer. Fill
`{{DIFF}}` with `(not inlined: read $WORKTREE/.flow-tmp/diff.txt by part, from
the table in Review scope above)`, with the absolute path substituted.
`flow-agy-lenses` fits its own copy.

## Read coverage

The `SendMessage` below applies to the Task bug reviewer. A diff that would
have to be shortened never leaves bug-detection on the Google plan
(`agy-diff-shortened`), so it is one.

After every reviewer returns and BEFORE Step 3.5, count which parts were
read:

```bash
flow-review-scope --read-coverage --worktree "$WORKTREE"
```

It prints `read`, `unread_parts`, `unread_files` and `shorter_copy`, and
writes nothing. When `unread_parts` is non-empty, send the bug-detection
agent exactly one `SendMessage` continuation naming those part numbers and
their line ranges (from `.diff_parts`), asking it to read them, add any
findings, and add the numbers to `parts_read` in its artifact; then run the
count again (see
`flow-pipeline/references/partial-result-continuation.md`
`## Unread diff parts (pr-review)`). Parts still unread: carry on —
`flow-review-finalize` then writes `review-coverage-incomplete` instead of
a clean result. Run the count again after a widen.

The Gemini and Google-plan reviewers' coverage is recorded by their helpers
(`diff_copy` in their artifacts); never ask those models for `parts_read`.

## Record lens tokens

As each lens's Task completion notification arrives, read its
`<usage><subagent_tokens>` value and record it. That figure is the lens's
final context size, not its total spend; the collector records it as
`context_tokens`, and the lens's token total always comes from its subagent
transcript:

```bash
LENS_TOKENS+=("<lens>=<n>")
```

If a lens reports twice (a widen re-spawns it), record every notification;
the collector keeps the last figure per lens, which is its final context
size.

A widen re-pass (below) keeps the original review window
(`flow-review-scope --force-full` reuses a same-head delta pass's
`started_at`), so the transcript total covers both passes. A lens whose
notification carries no `subagent_tokens` is simply omitted from
`LENS_TOKENS`; its token total is unaffected.

Build the `--lens-tokens` flags as a proper array — quoted
`"${LENS_TOKENS[@]/#/--lens-tokens }"` glues each `--lens-tokens
<lens>=<n>` pair into ONE argv word, which `parseArgs` rejects with
exit 2:

```bash
LENS_TOKEN_ARGS=()
for t in "${LENS_TOKENS[@]}"; do LENS_TOKEN_ARGS+=(--lens-tokens "$t"); done
```

As each lens is spawned, record its resolved model the same way — only when
`$LENS_MODEL` is non-empty (bug-detection resolves to an empty model on every
session: `flow-review-telemetry` rejects a bare `--lens-model <lens>=` with
exit 2 and the whole telemetry row is lost):

```bash
[ -n "$LENS_MODEL" ] && LENS_MODELS+=("<lens>=$LENS_MODEL")
```

At Step 12, build the `--lens-model` flags the same way as
`LENS_TOKEN_ARGS` — one `--lens-model` flag word per pair, never glued:

```bash
LENS_MODEL_ARGS=()
for m in "${LENS_MODELS[@]}"; do LENS_MODEL_ARGS+=(--lens-model "$m"); done
```

Step 12 no longer calls `flow-review-telemetry collect` directly — that call, the
body upsert, and the result-artifact write are folded into the single
`flow-review-finalize` call (`SKILL.md` "The mechanical wrap-up runs once, here"),
which forwards `LENS_TOKEN_ARGS` and `LENS_MODEL_ARGS` (unquoted-element
expansion, `"${LENS_TOKEN_ARGS[@]}"` / `"${LENS_MODEL_ARGS[@]}"`)
and `${WIDEN_REASON:+--widened "$WIDEN_REASON"}` to `flow-review-telemetry collect`
internally. `LENS_TOKEN_ARGS`, `LENS_MODEL_ARGS`, and `WIDEN_REASON`/`WIDENED` built here are the values
Step 12 passes straight through to that call.

## Widen (consolidator authority, once)

After Step 3.5's artifact read:

```bash
WIDEN=$(jq -r '.scope_verdict.widen // false' "$WORKTREE/.flow-tmp/consolidator-result.json")
```

- If `true` and `WIDENED != 1`: set `WIDENED=1`,
  `WIDEN_REASON=$(jq -r .scope_verdict.reason "$WORKTREE/.flow-tmp/consolidator-result.json")`,
  re-run `flow-review-scope … --force-full`, re-spawn the ungated lenses
  (same exemption, same "Load the Task tool before spawning" preamble —
  not a new site), and re-run Step 3.5.
- If `true` and `WIDENED == 1`: print `NOTICE — widen-cap: consolidator
asked to widen again; already widened once this invocation` and
  proceed without re-spawning.
