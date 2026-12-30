# Partial-result continuation contract

Shared contract for every exemption spawn site that owns a `maxTurns`-
budgeted agent. This is a bounded `SendMessage` continuation **inside**
the owning exemption's Task-tool call — never a ninth Task-tool site
(`AGENTS.md`'s "eight" count and the nine-site "Load the Task tool
before spawning" suite are unaffected).

## When this branch fires

All three must hold:

1. The Task result is marked **partial** — on Claude Code ≥ 2.1.246 a
   partial result carries the line `NOTE: this agent stopped at its
<N>-turn limit before finishing` and an `agentId: <id>` line (measured
   verdict recorded in `docs/subagent-features-probe.md`'s
   `max-turns-partial` probe).
2. The result carries a recoverable **agent id** (the `agentId: <id>`
   line above).
3. The site's own completeness check finds the artifact **missing, OR
   present with `status: "partial"`** (not merely `test -s`).

On Claude Code < 2.1.246 no partial marker appears, so this branch never
fires and the site falls straight through to its existing missing-
artifact handling — unchanged behavior on older installs.

## Continuation procedure

1. Load `SendMessage` via `ToolSearch query="select:SendMessage"` before
   calling it, mirroring the Task-tool load guard at each of the nine
   spawn sites.
2. Send **exactly one** message to the recovered `agentId`:

   ```
   You stopped at your turn budget and now have a fresh one. Do not
   restart. Inspect each remaining file before editing, skip any change
   already present on disk, then finish the remaining entries in order,
   refresh the checkpoint after each, run verify, then write the
   artifact at $ARTIFACT_PATH with `status: "complete"`, using only the
   terminal values your own artifact schema defines (e.g. `succeeded` /
   `failed` / `skipped` for the merge-resolver's `push_status` — never an
   ad hoc value like "partial" or "exhausted" that Step 10 or the
   consuming wrapper doesn't handle; pick whichever defined value is most
   honest about how far you got), then return your both-sides summary.
   ```

3. Re-run the completeness check once. Where the site has a schema
   validator (`flow-fix-applier-schema`, `flow-agent-finding-schema`, or
   a `jq -e '.verify_status'` shape check), run it too — an invalid
   artifact counts as missing, same as an absent one. This step never
   loops: one continuation, one re-check, done.
4. **Still missing, invalid, or `status: "partial"`** → fall through to
   the site's existing missing-artifact handling: each of the eight
   top-level exemption sites escalates its own named
   `NEEDS HUMAN: <site>-missing-artifact` tag exactly as it would
   without this branch.
5. **A partial result WITH a `status: "complete"` valid artifact** is
   consumed normally; the partial marker is informational only and does
   not itself trigger a continuation.

## Stall branch

A Task result whose failure reads `Agent stalled: no progress for 600s
(stream watchdog did not recover)` gets exactly ONE `SendMessage` resume
attempt, opening with a line that names the stall rather than a turn
budget (the message above does not apply verbatim — a stalled agent did
not exhaust its turns):

```
You stalled with no progress for 600s and have been given a fresh turn
budget to resume. Do not restart. Inspect each remaining file before
editing, skip any change already present on disk, then finish the
remaining entries in order, refresh the checkpoint after each, run
verify, then write the artifact at $ARTIFACT_PATH with
`status: "complete"`, using only the terminal values your own artifact
schema defines, then return your both-sides summary.
```

If refused, or the artifact is still not `status: "complete"` afterward, consume the partial artifact and
route never-started entries through loss accounting (`flow-untracked
add`) — never finish the work inline. Then run `flow-pre-commit --json`
once: a red tree with never-started entries escalates
`NEEDS HUMAN: <site>-partial-tree-red`; a green tree proceeds.

## Scope note

This file is referenced by every exemption whose agent carries a
`maxTurns` pin (Fix-Applier, Merge-Conflict Resolver, Edit-Applier) and
by the pause-points in `flow-pipeline/references/phases/step-06-verify.md` and `step-10-merge.md`,
`flow-pr-review/SKILL.md` Step 8, and
`flow-coder/SKILL.md` step 4. It documents one bounded behavior inside
each owning exemption — it does not create a new spawn site. The
completeness check (missing, OR present with `status: "partial"`) is the
shared predicate every referencing site uses, not a bare `test -s`.

- A **safeguards stop** (Anthropic safeguards ended the agent early) is not
  a partial result: it is handled by one fresh re-spawn, never a `SendMessage`
  continuation. Run that check before any continuation, whether or not the Task
  is marked failed. See [safeguards-stop-retry.md](safeguards-stop-retry.md).

## Skills-check continuation (`/flow-coder`)

A sibling continuation rides the same exemption and cap discipline: after the
completeness check (a `complete` or accepted `partial` artifact), `/flow-coder` runs `flow-coder-skills-check` and, when
the agent's transcript reads (self-report fallback) miss or late-read required paths, sends ONE `SendMessage`
to the same agent. At most one per spawn, after any partial-result
continuation resolves; never a new Task site. The procedure lives in
`flow-coder/SKILL.md`'s **Skills check** block — not duplicated here.

## Bundle continuation (`/flow-pr-review`)

A third sibling rides the same exemption and cap discipline: after the
completeness check, `/flow-pr-review` Step 8 runs
`flow-fix-applier-bundle-check` and, when it lists unfixed in-scope
`anti_patterns_found` entries, sends ONE `SendMessage` to the same
Fix-Applier. At most one per spawn, after any partial-result continuation
resolves; a refused send or leftover candidate is residue and never
escalates; never a new Task site. The procedure lives in
`flow-pr-review/SKILL.md`'s **Bundle check** block — not duplicated here.

## Unread diff parts (pr-review)

One more continuation inside exemption #1, to the bug-detection reviewer.
The trigger is a non-empty `unread_parts` from `flow-review-scope
--read-coverage`, not a turn limit (the reviewer definitions carry no
`maxTurns`). One `SendMessage`, one re-count, never a new spawn; parts
still unread are left for `flow-review-finalize` to report. The procedure
lives in `flow-pr-review/references/review-scope.md` `## Read coverage`.
