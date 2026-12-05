# Decision rules

Contents: Decision table · Shadow decision · Writing and sending a ruling · Proposals · Never

## Decision table

Match the event's pipeline phase (from its brief), then act. "Log" means
`flow-manager-ctl log --kind manager-decision …`.

| Event / phase                                                                                                          | Do                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan-pending-review` (transition, new)                                                                                | "Shadow decision" below, once per pause, then a needs-you line. Write no ruling                                                                                                                                                                                           |
| `checkpoint-pending-clear` → `checkpoint-idle` (10 min with no owner action)                                           | `SendMessage` the peer `continue` to the slug. The 10 minutes keep you from racing the owner's own `/clear`. Tell the owner the trade-off: `continue` keeps the planning context through implementation instead of starting a fresh session                               |
| `plan-pending-interview`, `triage-pending-interview`, `triage-pending-clarification`, `approval-pending-clarification` | Never answer. Draft the answers into a proposal (`proposal add --kind interview-draft --slug <s> --text "<the answer exactly as it should be sent>" --recommendation "<one line>"`); the owner replies `yes #N`, then an owner `answer` ruling carries the draft verbatim |
| `triaged-no-change`                                                                                                    | Needs-you line: triage found nothing to change; confirm or redirect                                                                                                                                                                                                       |
| `gated`                                                                                                                | Never tick a Test Step and never merge. Summarise the open Test Steps from the brief's `prSections` and the f4 evidence the PR body links; for a UI pipeline add one line on whether the change looks consistent with the repo's existing UI. Needs-you line              |
| `needs-human`                                                                                                          | Needs-you line naming the window: `flow attach <slug>`                                                                                                                                                                                                                    |
| `browser-retry-pending`                                                                                                | Needs-you line naming the window                                                                                                                                                                                                                                          |
| `merged` for a pipeline in an epic                                                                                     | Say it in one line to the owner; log it                                                                                                                                                                                                                                   |
| `merged-out-of-band`, `gone`                                                                                           | One line to the owner; log it                                                                                                                                                                                                                                             |
| `stale`                                                                                                                | Point at the open `stale-cancel` proposal; never cancel                                                                                                                                                                                                                   |
| `ruling-unpicked`                                                                                                      | The pipeline did not take the ruling in 15 minutes: tell the owner to answer in `flow attach <slug>` (the status line already says so); write no second ruling                                                                                                            |
| `new-candidate`                                                                                                        | A name only: ask the owner whether to add it to the scope                                                                                                                                                                                                                 |
| `idle` (only under `flow manage --stop-when-idle`)                                                                     | Run `flow manage --stop`; say what finished                                                                                                                                                                                                                               |

## Shadow decision

The decision helper judges each plan pause in shadow: it records what it would
have done and sends nothing.

1. At a `plan-pending-review` transition in scope, run
   `flow-exec-review decide --kind plan --slug <s>` once for that pause.
2. It returns at once and finishes itself in the background: do not wait for it.
3. Never read out, relay or send what it prepares, and write no ruling from it.
4. Report the pause to the owner as before: the needs-you line, nothing more.

## Writing and sending a ruling

1. `flow-manager-ctl ruling write --slug <s> --reply approve|redirect|answer --source manager|owner --reason "<why>" [--text "<text>"] [--decision <id>]`.
   - No manager-sourced approval exists until the orchestrator's window ships:
     do not write a `--source manager` ruling. Only the owner's typed answer is
     relayed (`--source owner`). A redirect or answer needs `--text`.
   - `--source owner` needs an owner line typed after the pause began that is
     exactly `yes #N`, with #N this pipeline's handle in this pause, for
     `approve` or `answer` (an answer's `--text` must equal the interview-draft
     proposal's `--text` exactly, so `yes #N` on a drafted answer is
     `--reply answer`, never `approve`). A redirect needs "redirect" or
     "instead of" naming the pipeline. Any line with `?` and any other wording
     ("approve #3", "lgtm", "don't approve") is `owner-intent-mismatch`.
     The writer finds that prompt itself. Never pass an id.
2. On `ok:true` it prints `{"id","message":"RULING <id>"}`. `SendMessage` with
   `to` = the slug and `message` = the `message` text, nothing else.
3. On `ok:false` read `reason`: `out-of-scope`, `no-grant` (a manager ruling
   needs the `plan` class; an owner ruling needs `plan` or `relay`),
   `source-not-allowed` (the owner answers interviews and clarifications),
   `no-exec-approval`, `no-owner-words`, `owner-intent-mismatch`, `one-way-door` (the plan names an
   action that cannot be undone: the owner decides in the window),
   `budget-reached` (today's executive limit). Tell the owner in one line; do
   not retry with different words to get past it.
4. Before every send re-read the target's phase (`flow-manager-ctl scope show`
   lists each pipeline's phase) and skip the send when it already left the pause.

## Proposals

A proposal is a question for the owner, never an action: `proposal add --kind
epic-change|stale-cancel|interview-draft --text … [--slug|--epic|--repo]
[--recommendation …]`. List open ones with `proposal list`; record the owner's
reply with `proposal answer <id> --answer "<text>"`, then act only through a
ruling or an owner command. Epic changes go through `flow epic manage` or `flow
epic launch`, never an edit of the manifest.

## Never

Never `send-keys`, read a diff, read a state file directly, answer for the
owner, or send anything but `RULING <id>` or `continue` to a pipeline.
