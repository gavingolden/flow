# Safeguards-stop retry contract

Shared contract for `/flow-coder` and `/flow-pr-review`: what to do when a
spawned agent is stopped by Anthropic safeguards, or when a review agent
leaves no result. The retry is a fresh spawn **inside** the owning exemption
(the Edit-Applier exemption, the Multi-Agent Review exemption, or the
Consolidator-Validator exemption) — never a ninth Task-tool site.

## Why

Starting 2026-11-04 some econ-data sub-agents were stopped because a
roughly 110 KB markdown-table alignment padding in one rules file reached
their context (read directly, or attached automatically through `paths:`
frontmatter). The measurement and what stays inconclusive are in
[`docs/eval/safeguards-stop-bisection-2026-11.md`](../../../../docs/eval/safeguards-stop-bisection-2026-11.md).
A stopped agent writes no artifact, so without a bounded retry the whole
phase escalates for a cause the owner cannot see. A stopped agent often
reports the stop in its own words, so a review agent's retry is triggered by
its missing result, not by the wording.

## Detection

| Agent           | Retry path entered when                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------ |
| Combining step  | its result file is missing or empty                                                              |
| Reviewer (Task) | its result file is missing or empty                                                              |
| Code-edit agent | the result is missing, invalid or partial **and** the text is a recognised stop (`stopped:true`) |

A complete result is never retried. The text is read only after the result
check, and only to name the cause. Then, in this order:

1. An escalation the agent already saved wins: leave it and retry nothing.
2. Save the Task's text to `.flow-tmp/safeguards-stop-<site>.txt` (empty when
   it returned none).
3. Run `flow-safeguards agent-lost`, save its output to
   `.flow-tmp/agent-lost-<site>.json`, and do what `action` says: `retry`
   (the shape below) or `give-up` (pause when `tag` is not null, using
   `summary`; otherwise carry on).

   Exit 2 or an empty output file means the command was refused, most often
   because the installed helper predates `agent-lost`: retry nothing and pause
   with `consolidator-missing-artifact`, with `SUMMARY` set to
   `flow-safeguards is outdated: run flow install --upgrade, then reply done.`
   (for the code-edit agent, use the caller's normal missing-result handling).

`<site>` in a file name is `coder`, `consolidator` or `lens-<lens>`. The
helper decides by cause: a usage or spend limit, a sign-in problem or an
outdated flow helper cannot be fixed by a retry and give up at once; anything
else, including an unknown cause, gets the one retry with changed input. The
code-edit agent is the exception: it is retried only after a recognised stop.

## The bound

The wrapper makes **at most one safeguards re-spawn** per agent per invocation,
and the same one re-spawn covers any other missing result of a reviewer or the
combining step that a retry can fix. It is a fresh spawn, never a `SendMessage` continuation:
the stopped context still holds the flagged content, and the harness's own
same-context retry already failed. The wrapper never does the agent's work
itself. Never re-send identical input — repeated flags count toward
account-level filtering. Switching between Claude models (Sonnet and Opus) is
not an option: both stopped on the same content; the only model change is the
lens's Gemini route below.

## Coder shape (`/flow-coder`)

1. Run `agent-lost --site coder --shape stripped`, then move the partial
   `coder-result.json` aside to `coder-result.first.json`.
2. `flow-safeguards retry-set --edit-set <edit-set> --partial-result
<first.json> --out <retry-edit-set>` writes the entries still to do, without
   `skill_docs` and with already-applied entries removed, and prints
   `droppedGuidance`.
3. Spawn one fresh edit-applier with the unchanged spawn template rendered over
   the retry edit set.
4. `flow-safeguards retry-set --merge --first <first.json> --second
<result.json> --out <result.json>` merges the two artifacts, then run
   `agent-recovered --site coder` with one `--dropped-guidance` per path.
5. A retry that leaves no result is not merged: move any `coder-result.json`
   aside, run `agent-lost --site coder` again, and return to the caller's
   normal missing-result handling, or to `coder-safeguards-stop` when it was
   stopped again.

## Lens shape (`/flow-pr-review`)

This runs for each reviewer spawned as a Task with no result.
`flow-safeguards lens-retry-plan --lens <lens> --out-dir .flow-tmp/guidance
[--agy-available] <inputs...>` runs first (output saved to
`.flow-tmp/lens-retry-<lens>.json`; pass `--agy-available` only when
`command -v agy` and `jq -e '.review.gemini == true' ~/.flow/config.json` both
succeed). It force-collapses the lens inputs and returns a route. Then, from
the worktree:

```bash
flow-safeguards agent-lost --site lens:<lens> \
  --text-file .flow-tmp/safeguards-stop-lens-<lens>.txt \
  --log .flow-tmp/safeguards-retries.jsonl \
  --head-sha "$(git -C "$WORKTREE" rev-parse HEAD)" \
  --shape <collapsed|delegated|none> > .flow-tmp/agent-lost-lens-<lens>.json
```

Add `--no-retry` when the route is `skip`, and one `--padded-file` per file in
the route's `copies`. On `action: retry`, take the route:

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
  arrived and the retried lens has an artifact or a closed record. The helper
  re-checks `review.gemini == true` (and honours a live Google-plan cooldown).
  A lens it returns in `fallback` never gets a Task spawn, because that Task
  would re-send the input that was just flagged. Reason `agy-diff-shortened`
  (bug-detection on a diff too large to send whole) returns the same result on
  every run, so run `agent-lost` again with `--no-retry`. Otherwise, with `skipClass`
  `environment` it never ran, so run `agent-lost` again with
  `--retry-not-run`; with `ran-unusable` first overwrite
  `.flow-tmp/safeguards-stop-lens-<lens>.txt` with that entry's
  `fallback[].reason` (the saved text is still the first attempt's), then run it
  again without the flag, as a second loss.
- `skip` — nothing differs and no other model family is available; `--no-retry`
  already gave up. Never a same-input re-send.

A retried reviewer that now has a result is closed with `agent-recovered
--site lens:<lens>`; one that does not gets a second `agent-lost`. Before any
second `agent-lost`, save the retry's own text (empty when none) over the first
attempt's.

On `give-up`, `agent-lost` writes `.flow-tmp/lens-skip-<lens>.json` itself,
with the real cause and the commit; mandatory lenses additionally get a
DECISION Test Step via `flow-safeguards decision-items`. A required reviewer
whose cause a retry cannot fix has a `tag` instead of a skip record: escalate
before the combining step is spawned, with the recipe in
`flow-pr-review/references/escalation-recipes.md`. The optional product
reviewer continues either way. `intent-guess` writes no `agent-output` file
and stays outside this path: never retried, no skip record.

## Consolidator shape (`/flow-pr-review` Step 3.5)

Enter on a missing `consolidator-result.json`, whatever the text says:

```bash
flow-safeguards agent-lost --site consolidator --shape stripped \
  --text-file .flow-tmp/safeguards-stop-consolidator.txt \
  --log .flow-tmp/safeguards-retries.jsonl > .flow-tmp/agent-lost-consolidator.json
```

Add `--no-retry` when the marker below was already present before the lost
spawn started: it ran slim, and a second slim request would be identical.

On `action: retry`:

1. Write the marker `.flow-tmp/consolidator-safeguards-stopped`, for either
   cause (it keys slim mode; `review-prep` deletes it at the next round start,
   `--resume-from` keeps it).
2. Delete `.flow-tmp/consolidator-decisions.json`,
   `.flow-tmp/consolidator-candidates.json` and
   `.flow-tmp/consolidator-result.json.tmp` so a partial file from the lost
   run is never read as fresh.
3. Spawn one fresh consolidator with the unchanged prompt plus
   `SAFEGUARDS RETRY: a previous run ended without a result (request <id or unknown>); build candidates with --slim and quote no reviewer text`
   (the id is `requestId` from `flow-safeguards parse` on the saved text). The
   slim candidate list carries no finding bodies and no reviewer reasoning, so
   the retry is a different request, never a re-send.
4. A result after the retry: run `agent-recovered --site consolidator`. No
   result: run `agent-lost` again. A second failure of any kind pauses.

The consolidator shape allows at most one safeguards re-spawn per
`/flow-pr-review` invocation, counted separately from the delta-scope widen
re-spawn (a widen after a recovered retry runs slim, because the marker
exists). Never `SendMessage` the stopped agent, never use the
[partial-result continuation](partial-result-continuation.md), and never have
the wrapper assemble the result itself.

Step 3.5 entered with the marker already present (`--resume-from 3.5` after
`done`, or the widened re-run): first do step 2's deletions, then spawn the
first consolidator with the step 3 `SAFEGUARDS RETRY:` line already in the
prompt, so the resumed run is slim from the start.

On `give-up`, write the escalation with the recipe under
`consolidator-missing-artifact`; the owner's `done` re-runs only Step 3.5
(`resume.md` step-8 row). That `done` is the one owner-authorized exception to
the never-a-re-send rule: it re-runs the combining step on the same slim
candidates by an explicit owner decision, never automatically and at most once
per `done`.

## Recording and reporting

Both commands write `.flow-tmp/safeguards-retries.jsonl`; run them from the
worktree:

- `flow-safeguards agent-lost ...` whenever an agent leaves no result.
- `flow-safeguards agent-recovered --site <site> --log <log>` when a retry
  worked. It writes nothing and prints `{"ok":false}` when no retry is open.

One record, here a second loss:

```json
{
  "site": "consolidator",
  "firstRequestId": null,
  "retryRequestId": null,
  "model": null,
  "shape": "stripped",
  "paddedFiles": [],
  "droppedGuidance": [],
  "outcome": "lost",
  "cause": "safeguards-stop",
  "retryCause": "safeguards-stop",
  "retried": true,
  "detail": null,
  "closes": "2026-12-22T09:58:00.000Z",
  "at": "2026-12-22T10:00:00.000Z"
}
```

A double safety stop is a record whose `cause` and `retryCause` are both
`safeguards-stop`. The one record still written by hand is a proactive
collapse (`flow-safeguards record --log <log> --json '<record>'`), with
`"outcome":"proactive-collapse"`, `"shape":"collapsed"`, `"cause":null`,
`"retryCause":null`, `"retried":false`, `"detail":null`, `"closes":null` and
the fields above.
`/flow-pr-review` Step 11 appends `flow-safeguards note --log ...` to the PR
body (replacing any prior callout, so it is idempotent).

## The source fix

When a record names a padded file, run
`flow-safeguards compact --in-place <file>` in that repository and commit; the
retry layer then never fires for it again.
