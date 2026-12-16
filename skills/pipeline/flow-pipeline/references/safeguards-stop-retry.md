# Safeguards-stop retry contract

Shared contract for `/flow-coder` and `/flow-pr-review`: what to do when a
spawned agent is stopped by Anthropic safeguards. The retry is a fresh spawn
**inside** the owning exemption (the Edit-Applier exemption, the
Multi-Agent Review exemption, or the Consolidator-Validator exemption) — never
a ninth Task-tool site.

## Why

Starting 2026-11-04 some econ-data sub-agents were stopped because a
roughly 110 KB markdown-table alignment padding in one rules file reached
their context (read directly, or attached automatically through `paths:`
frontmatter). The measurement and what stays inconclusive are in
[`docs/eval/safeguards-stop-bisection-2026-11.md`](../../../../docs/eval/safeguards-stop-bisection-2026-11.md).
A stopped agent writes no artifact, so without a bounded retry the whole
phase escalates for a cause the owner cannot see.

## Detection

When a Task result reports a failure, write its text to
`.flow-tmp/safeguards-stop-<site>.txt` and run
`flow-safeguards parse --text-file .flow-tmp/safeguards-stop-<site>.txt`.
Only `{"stopped":true,...}` enters this path; anything else keeps today's
handling (including the
[partial-result continuation](partial-result-continuation.md)).

## The bound

The wrapper makes **at most one safeguards re-spawn** per agent per invocation. It is a fresh
spawn, never a `SendMessage` continuation: the stopped context still holds the
flagged content, and the harness's own same-context retry already failed. The
wrapper never does the agent's work itself. Never re-send identical input —
repeated flags count toward account-level filtering. Switching between Claude
models (Sonnet and Opus) is not an option: both stopped on the same content;
the only model change is the lens's Gemini route below.

## Coder shape (`/flow-coder`)

1. Move the partial `coder-result.json` aside to `coder-result.first.json`.
2. `flow-safeguards retry-set --edit-set <edit-set> --partial-result
<first.json> --out <retry-edit-set>` writes the entries still to do, without
   `skill_docs` and with already-applied entries removed.
3. Spawn one fresh edit-applier with the unchanged spawn template rendered over
   the retry edit set.
4. `flow-safeguards retry-set --merge --first <first.json> --second
<result.json> --out <result.json>` merges the two artifacts.
5. Record the outcome (below). A second stop writes no artifact and records
   `stopped-again`; the caller escalates `coder-safeguards-stop`.

## Lens shape (`/flow-pr-review`)

`flow-safeguards lens-retry-plan --lens <lens> --out-dir .flow-tmp/guidance
[--agy-available] <inputs...>` (output saved to `.flow-tmp/lens-retry-<lens>.json`;
pass `--agy-available` only when `command -v agy` and
`jq -e '.review.gemini == true' ~/.flow/config.json` both succeed) force-collapses the lens inputs and returns a
route:

- `respawn` — the inputs changed, so one fresh Task spawn over the collapsed
  copies is a different request. Map copy paths back with
  `flow-safeguards map-paths` before the consolidator (it only rewrites
  `agent-output-*.json` under the worktree). Before Step 3.5, run
  `flow-safeguards map-paths --copies <file> "$WORKTREE"/.flow-tmp/agent-output-*.json`
  for `.flow-tmp/guidance-copies.json` and each `.flow-tmp/lens-retry-<lens>.json`.
- `delegated` — run the lens on Gemini with
  `flow-agy-lenses --force-route safeguards-retry --lenses <lens>` as a
  background Bash call (`run_in_background: true`, `timeout: 3600000`, stderr
  to a file, never `2>&1`), and read its envelope on the completion
  notification. The consolidator does not start until that notification has
  arrived and the retried lens has an artifact or a skip record. The helper
  re-checks `review.gemini == true` (and honours a live Google-plan cooldown):
  a lens it returns in `fallback` becomes a skip record, never a Task spawn,
  because that Task would re-send the input that was just flagged.
- `skip` — nothing differs and no other model family is available; write the
  skip record. Never a same-input re-send.

A lens still stopped (or skipped) gets `.flow-tmp/lens-skip-<lens>.json`
(`{ lens, reason, request_ids, model, stops }`, `stops` being 1 when no
retry ran and 2 after a retry); mandatory lenses additionally get a
DECISION Test Step via `flow-safeguards decision-items`. `intent-guess` is
never retried — only a `skipped` line is recorded.

## Consolidator shape (`/flow-pr-review` Step 3.5)

A stopped consolidator writes no `consolidator-result.json`. On that missing
artifact, save the Task text to `.flow-tmp/safeguards-stop-consolidator.txt`
and run `flow-safeguards parse` on it (Detection above); only `stopped:true`
enters this path, any other missing artifact escalates
`consolidator-missing-artifact` as before.

1. Write the marker `.flow-tmp/consolidator-safeguards-stopped` (it keys slim
   mode; `review-prep` deletes it at the next round start, `--resume-from`
   keeps it).
2. Delete `.flow-tmp/consolidator-decisions.json`,
   `.flow-tmp/consolidator-candidates.json` and
   `.flow-tmp/consolidator-result.json.tmp` so a partial file from the stopped
   run is never read as fresh.
3. Spawn one fresh consolidator with the unchanged prompt plus
   `SAFEGUARDS RETRY: a previous run was stopped (request <id>); build
candidates with --slim and quote no reviewer text`. The slim candidate list
   carries no finding bodies and no reviewer reasoning, so the retry is a
   different request, never a re-send.
4. The consolidator shape allows at most one safeguards re-spawn per
   `/flow-pr-review` invocation, counted separately from the delta-scope widen
   re-spawn (a widen after a recovered retry runs slim, because the marker
   exists). A spawn that already ran slim (marker present before it started)
   and is stopped is never re-spawned: record `stopped-again` and escalate,
   since a second slim request would be identical. Never `SendMessage` the stopped agent, never use the
   [partial-result continuation](partial-result-continuation.md), and never
   have the wrapper assemble the result itself.
5. Step 3.5 entered with the marker already present (`--resume-from 3.5`
   after `done`, or the widened re-run): first do step 2's deletions, then
   spawn the first consolidator with the step 3 `SAFEGUARDS RETRY:` line
   already in the prompt, so the resumed run is slim from the start.
6. Record `{site: "consolidator", shape: "stripped", outcome: "recovered" |
"stopped-again"}`, in the retry log, before the escalation write (the
   escalation summary reads both request ids from that record, so the order
   matters; a no-retry record leaves the retry id null). A second stop, or a stop of an already-slim spawn, writes the `consolidator-safeguards-stop`
   `pr-review-result.json` and the supervisor escalates it; the owner's `done`
   re-runs only Step 3.5 (`resume.md` step-8 row).
   That `done` is the one owner-authorized exception to step 3's
   never-a-re-send rule: it re-runs the combining step on the same slim
   candidates by an explicit owner decision, never automatically and at most
   once per `done`.

## Recording and reporting

`flow-safeguards record --log $WORKTREE/.flow-tmp/safeguards-retries.jsonl
--json '<RetryRecord>'` appends one line per retry, skip or proactive
collapse. `/flow-pr-review` Step 11 appends `flow-safeguards note --log ...`
to the PR body (replacing any prior callout, so it is idempotent).

## The source fix

When a record names a padded file, run
`flow-safeguards compact --in-place <file>` in that repository and commit; the
retry layer then never fires for it again.
