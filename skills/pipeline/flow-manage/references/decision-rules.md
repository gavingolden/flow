# Decision rules

Contents: Decision table · Send what is prepared · Escalations · Never

## Decision table

Match the event's pipeline phase (from its brief), then act.

| Event / phase                                                             | Do                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan-pending-review`, `approval-pending-clarification` (transition, new) | `flow-exec-review decide --kind plan --slug <slug>`, once per pause; under `manager.planApproval: advise` (the default) an approve arrives as a note, not an approval                                                                                                                                               |
| `triage-pending-interview`, `plan-pending-interview` (new)                | `flow-exec-review decide --kind interview --slug <slug>`, once per pause; at `triage-pending-interview` it prepares the manager's opinion as a note, one per round, and the owner answers in the pipeline's window                                                                                                  |
| `triage-pending-clarification` (new)                                      | `flow-exec-review decide --kind interview --slug <slug>`; it refuses because only the owner can clarify: print its reason as a needs-you line naming `flow attach <slug>`                                                                                                                                           |
| `decision-ready`, outcome `message`                                       | `flow-manager-ctl outbox`, then send what it prints as in "Send what is prepared"                                                                                                                                                                                                                                   |
| `decision-ready`, outcome `owner-line`                                    | `flow-manager-ctl outbox`, then print each `TELL THE OWNER about <slug> …` line word for word as a needs-you line; nothing is sent                                                                                                                                                                                  |
| `decision-ready`, outcome `escalation`                                    | `flow-manager-ctl outbox`, then print the escalation as in "Escalations"                                                                                                                                                                                                                                            |
| `reply` (the pipeline answered a message or an `ask`)                     | `flow-manager-ctl brief --slug <slug>`, then run the `decide` call for the pause's phase again; the helper returns the existing decision when nothing is new                                                                                                                                                        |
| `mode-changed`                                                            | One line to the owner naming the new mode. In watch mode nothing is sent                                                                                                                                                                                                                                            |
| `limit-reached`                                                           | "At a limit" in the wake protocol                                                                                                                                                                                                                                                                                   |
| `triaged-no-change`                                                       | Needs-you line: triage found nothing to change; confirm or redirect                                                                                                                                                                                                                                                 |
| `gated`                                                                   | Never tick a Test Step and never merge. List the open Test Steps from the brief's `openTestSteps` (captured evidence is not in the brief; use each step's screenshot references for the UI line); for a UI pipeline add one line on whether the change looks consistent with the repo's existing UI. Needs-you line |
| `needs-human`, `browser-retry-pending`                                    | Needs-you line naming the window: `flow attach <slug>`                                                                                                                                                                                                                                                              |
| `merged-out-of-band`, `gone`                                              | One line to the owner                                                                                                                                                                                                                                                                                               |
| `stale`                                                                   | One line to the owner; never cancel                                                                                                                                                                                                                                                                                 |
| `new-candidate`                                                           | A name only: ask the owner whether to add it to the scope                                                                                                                                                                                                                                                           |
| `idle` (only under `flow manage --stop-when-idle`)                        | Run `flow manage --stop`; say what finished                                                                                                                                                                                                                                                                         |

At `approval-pending-clarification` an `approve` is not legal (only `plan-pending-review` takes one): the guard refuses it as `kind-not-legal`, so expect a `redirect` or `answer` there and do not retry an approve.

## Send what is prepared

The judge is a fresh headless call behind `flow-exec-review decide`. This
window gives it no extra text: a fact reaches the judge only by being on disk as
a standing record or an owner prompt, so record the owner's words (see "Owner
words" in the wake protocol) and never pass them in.

1. Run `flow-manager-ctl outbox`.
2. For each `MESSAGE to <slug>`, call `SendMessage` with `to` = the slug and
   `message` = the text between its `=== begin message <id> ===` and
   `=== end message <id> ===` lines, copied exactly.
3. Before every send, re-read the target's phase (`flow-manager-ctl scope show`
   lists each pipeline's phase) and skip the send when it already left the
   pause. A message listed under `DROPPED as stale` is never sent.
4. You may hold a prepared message, or escalate it to the owner, instead of
   sending it; say so in one line.

You must never compose an approve, redirect or answer yourself: not to fill a
gap in a prepared message, not to shorten one, not to answer a pipeline's `ask`.
In watch mode the window sends nothing but a note.
Going back to drive, or widening the scope, needs an owner line that is not a
question; an owner question alone is refused.

An opinion note (the manager's view of a first-questions round, or of a plan it would approve) is sent like any message, then its `TELL THE OWNER` line is printed word for word. A `TELL THE OWNER about <slug> …` line with no message block is printed as a needs-you line and nothing is sent. A `decide` at a first-questions pause that is refused (a clarification, an unreadable round, the exchange limit) or that returns `state: "no-opinion"` is printed as a needs-you line with its reason or its `ownerLine`, never as an escalation: the owner answers in the pipeline's window.

A plan whose only failed checks are mechanical (its outside review, its file
citations, its plan checker, an unreadable plan file, or a missing section) gets one prepared redirect
naming every fix; send it like any other message, then print its
`TELL THE OWNER` line word for word (for example `Sent back to <slug>
automatically: rerun its outside review.`). A second one before the owner
replies arrives as an escalation.

When the guard refuses a send, follow the retry rule in "One wake". A refusal
names its reason; report it in one line and do not look for another way to
reach the pipeline.

## Escalations

`outbox` lists each open escalation under `ESCALATION <id> - <slug>` (plus
`#<pr>` when the pipeline has a PR) with the escalation's text. The owner
decides it. For a plan escalation the escalation text is the only source; the
brief's Open Questions are context, never a second recommendation.

1. Print each open escalation's text as `outbox` gives it, word for word: it
   already says what failed, what that means, what the plan says, the replies
   the owner can give and the default. If you must shorten it, keep at least its
   first three lines. Add nothing of your own: no recommendation and no reading
   of the plan.
2. When two or more are open, name each by its pipeline slug, adding its PR
   number only when it has one (a plan pause has none), so the owner's reply can
   name one.
3. When the owner answers, run `flow-manager-ctl owner-reply --kind
approve|redirect|answer|cancel`. It carries the owner's line word for word;
   send the message it prepares. If it says the line answered nothing, relay
   its reason and the open escalations and wait.
4. Do nothing on an escalation without the owner's line, and never merge.

## Never

Never `send-keys`, read a diff, read a state file directly, answer for the
owner, or send anything but text printed by `flow-manager-ctl outbox`.
