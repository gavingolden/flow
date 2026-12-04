# Epic design: one orchestrator per repo that drives pipelines on the owner's behalf

Epic `re-evaluate-supervisor-roles-sit`. Facts about today's roles and the
field record (sections 3.1 to 3.4) were read at commit `a56838c` and from
this machine's run records on 2026-12-03. The direction was set by the
owner's redirect on design PR #1104 (commit `892877e`): one orchestrator
per repo. The
cross-model review of that commit moved every decision out of the window's
growing context and into a fresh model call over a packet (commit `7ea595a`).

The owner's second redirect, given on `7ea595a`, was applied in commit
`11a1589`. This revision applies the cross-model review of `11a1589`
(`### Cross-model review (AGY)`, under `## Decision analysis`). What changed:

- **The second model only watches.** At the gate Gemini reads the same
  packet beside the Claude call and the result is logged. It blocks and
  releases nothing unless the owner turns that on (D14, section 3.19, Q35).
- **A status question no longer resets the limits** (D4, Q37).
- **The word screen reads commands, not prose.** The path screen stays
  strict (section 3.18).
- **One way of deciding is built.** The judge sits behind a file contract,
  so another reader can be added later. No mode key, no second reader and no
  replay in `f2`; every decision's size, cost and outcome is logged instead
  (D3).
- **The packet holds the judged document whole and its neighbours as
  verbatim extracts,** with each full file one read away (D3).
- **Merging on the owner's reply is checked in code,** in the merge guard
  (D5, Q27).
- **The window cannot add notes to a packet.** A fact goes on disk and the
  next decision reads it (section 3.17).
- **Fewer keys, and no recurrence counter** (D12, D13).
- **A hold stops a pipeline at its next pause** (D6).

Facts were read at `7ea595a` and, for this revision, at `11a1589`. The
record of the superseded drafts and of the earlier reviews is in
`design-history.md`, beside this file, together with the options that were
weighed, the size record and the full tables of today's three roles.
Nothing in it is needed to build a feature. Every decision that still
holds is stated here.

## 1. Problem & intent

**Goal:** The owner starts one orchestrator per repo in plain words; it drives pipelines and epics as the owner would, merges what it approves, and escalates one-way doors and taste.

The owner asked a narrower question first: are the global manager and the
epic-run driver redundant? The first two drafts answered that question and
recommended fixing five defects where they occur. The owner then restated the
goal, on PR #1104:

> Ultimately, my goal here is to create some sort of manager or orchestrator
> agent that will act on my behalf or at my direction to drive other pipelines
> that I ask it to drive.

and set the terms:

- It thinks from the owner's seat, as "the chief executive of the company for
  whatever product we're building": the user's experience first for anything
  user-facing, and cost, upkeep and long-term consequences for the rest.
- "Simplicity really needs to be a key goal." Two manager-like things are "a
  confusing mental model".
- The biggest pain is an epic that has to change midway: "the epic manager is
  not currently designed to update and pivot the epic in real time."
- It must be able to merge: "Otherwise I'm left in the same spot of vetting
  everything myself."
- It should learn from corrections, through skill text and the charter, not
  through changes to flow's machinery.

So this design no longer chooses among today's roles. It replaces the three
roles above a pipeline with one.

What the design recommends, in short:

1. **One orchestrator per repo.** `flow manage "<what to drive>"` starts it and
   it drives by default. It is the only supervisor above a pipeline.
2. **It decides from the product seat, in a fresh call each time.** The
   window the owner talks to (the root agent) talks with the owner, keeps
   the owner's standing instructions and holds on disk word for word, and
   sends. Each judgment about a pipeline (a plan, an interview answer, each
   reply in a debate, the gate, an epic change, a batch of follow-ups) goes
   through one helper: a packet file in, a verdict file out. A fresh agent
   reads the packet, writes one verdict and exits. Because the judge sits
   behind that file contract, a different reader can be added later without
   touching anything else. The packet holds, in full, the document being
   judged, the thread with that pipeline, the owner's standing instructions
   and latest typed lines, the charter and the product brief. Sibling plans
   and the epic design are in it as verbatim extracts, with each full file
   one read away. It does not review code.
3. **A pipeline accepts its messages by who sent them.** Grants, rulings and
   the answer relay are deleted. The headless executive's packet builder,
   mechanical checks and judge are kept and become that decision helper. One
   small check runs before a message leaves. Two limits stop a long
   unattended run: 5 exchanges with one pipeline at one pause, and 20
   pipeline runs committed since the owner last told it to go on.
4. **It merges what it approves, and it audits the test steps.** The owner
   accepted, for now, that merging is a check: the PRs that merge without
   the owner are the ones whose steps are all ticked, now checked for fit
   first. What moves gate work off the owner is the audit. At the gate the
   decision classifies every unticked step. A step that truly needs the
   owner (a subjective judgment, an external resource, a one-way action)
   comes to the owner with the evidence. A step that could be automated goes
   back to the pipeline to run and tick with evidence. The orchestrator
   never ticks a step itself. A fully ticked PR waits for this check where
   today it merges by itself; whether it should is the owner's to decide
   (Q36).
5. **It looks for pipeline errors.** At every pause the decision looks for
   mistakes of product and process, not code: a mis-gated step, a deviation
   the PR does not declare, an agreed condition missing from the PR, a claim
   with no evidence, an open question answered by a guess. It redirects when
   the fix is clear and reversible, and raises it to the owner otherwise.
6. **Epics are a mode.** No sequencer window and no per-epic driver. A command
   with no model computes what is ready; the orchestrator launches it. A
   change to an epic's plan goes through a reviewed PR that the orchestrator
   opens and, when the review leaves nothing for the owner, merges.
7. **Nothing is lost after a merge or a correction.** Loose ends go to one
   follow-up ledger per repo. The owner's corrections go to a durable
   learnings log. Pipeline errors are logged by type and reviewed with
   them.
8. **A second model watches the gate.** Gemini reads the same packet beside
   the Claude call at the gate, and whether they agreed is logged. It
   blocks nothing. The owner can make it blocking if the record shows it
   catching something (Q35).

The first version that delivers the goal is `f2` then `f4`, built one after
the other: `f2` approves plans and answers questions, and `f4` is what
merges. `f2` alone is usable and leaves merging as it is today. The trial
that decides whether to build the epic features uses both (Q26). The rest
is ordered in section 3.16.

## 2. Clarified requirements

Epic-level behaviour, in EARS form. Each names a check that can fail. Command
and helper names that do not exist today are proposals.

1. WHEN the owner runs `flow manage "<words>"` in a repo THE SYSTEM SHALL
   start one orchestrator window for that repo in drive mode and print which
   pipelines it covers and which need the owner; a second run for the same
   repo SHALL update the running one and never start another (launch fixture
   on the per-repo record).
2. WHEN nothing it covers has changed THE SYSTEM SHALL make no model call, and
   the age of the waiter's last heartbeat SHALL show wherever pipelines are
   listed (waiter fixture over an idle interval; `flow ls` fixture with a dead
   waiter).
3. WHEN a covered pipeline pauses for plan approval THE SYSTEM SHALL decide
   through the decision helper, with one fresh model call, over a packet
   file built from disk (the plan, the thread, the owner's standing
   instructions and latest typed lines, the charter and the brief in full;
   siblings and the epic design as verbatim extracts with each full file one
   read away; no model-written summary); WHEN the mechanical
   checks pass (a current cross-model review by another model, a passing plan
   lint, no open question marked for the owner, no one-way action or path)
   and the call approves with high confidence THE SYSTEM SHALL send one
   message stamped with that pause, the pipeline SHALL continue in the same
   turn, and the decision SHALL be logged with its reason and an undo line
   the helper writes (helper tests; guard tests; lint anchor on the
   pipeline's message reference).
4. WHEN a message's target is outside the scope, the orchestrator is in watch
   mode, the stamp does not match the target's current pause, the body is not
   the one the helper prepared for a logged decision, or a limit is reached
   THE SYSTEM SHALL refuse the message before it is sent; WHEN a message
   arrives whose stamp is stale or whose decision is not in the log THE
   SYSTEM SHALL have the pipeline change nothing and say so once (one guard
   test per reason).
5. WHEN a pipeline asks interview or clarification questions THE SYSTEM SHALL
   have the decision call weigh every recommended default from the product
   seat, accept a sound default in the same answer with no extra round trip,
   answer what the charter and brief settle, ask the pipeline when it lacks a
   code fact, and bring pure taste to the owner (lint anchor on the decision
   prompt; one recorded eval scenario).
6. WHEN a driven pipeline's PR reaches the gate THE SYSTEM SHALL release it
   for merging only when the decision approves, no test step is unticked, CI
   is green and no changed file is on the one-way path list; WHEN a step is
   unticked THE SYSTEM SHALL classify it as needing the owner (a subjective
   judgment, an external resource or a one-way action) or as runnable, SHALL
   send each runnable step back to the pipeline to run and tick with
   evidence, and SHALL NOT tick any step itself; WHEN a step ticked after a
   send-back has no evidence attached THE SYSTEM SHALL block the release
   again; WHEN a step needs the owner, the pipeline could not run a step
   sent back, or a one-way path changed it SHALL NOT release the PR and
   SHALL bring each open step, the evidence and a recommendation to the
   owner in one message; WHEN the owner replies in the orchestrator's window
   THE SYSTEM SHALL pass that line's id to the pipeline, and the merge
   guard SHALL accept it as the override, in code, only when the line was
   typed after the escalation was shown, carries no question and no
   negation, and names that PR or answers the only open escalation; a
   conditional reply SHALL be treated as a redirect (release tests,
   including a refusal on one unticked step and one on a migration path;
   audit tests on a labelled subjective step and on a runnable one; guard
   tests on a question, a negation, a conditional and two open
   escalations).
7. WHEN an epic feature merges THE SYSTEM SHALL compute what is ready with no
   model call, checked against GitHub, launch it, and launch nothing while the
   run record disagrees with GitHub (the sequencer's existing drift fixtures,
   run against the one-pass command).
8. WHEN an epic's committed plan must change THE SYSTEM SHALL change it only
   through a PR that touches only that epic's files and has had the normal
   cross-model review, and SHALL merge that PR itself only when the review
   leaves nothing for the owner and no question about invented work is open
   (helper tests: a non-epic path refuses; an open question refuses).
9. WHEN a new pipeline appears in the repo THE SYSTEM SHALL read its request
   and its plan and report any dependency it implies on an epic's features
   before that pipeline's plan is approved (wake fixture on a `new` event).
10. WHEN a pipeline merges or its record is removed THE SYSTEM SHALL first
    record every loose end in the repo's follow-up ledger, and each entry
    SHALL end with exactly one outcome (capture tests at the merge step and at
    `flow done`).
11. WHEN the exchanges with one pipeline's agent at one pause reach the limit
    (default 5) THE SYSTEM SHALL send that pipeline nothing further at that
    pause, SHALL keep driving every other pipeline, and SHALL give the owner
    both positions in a few lines with a recommendation; WHEN the pipeline
    runs committed (a plan approval or a launch, counted once per pipeline)
    reach the limit (default 20), or the day's spend on decision calls
    reaches its limit THE SYSTEM SHALL stop acting, keep watching and send
    one summary that states the count and the dollars it has committed; a
    pipeline's exchange count SHALL return to zero only when that pipeline
    moves past the pause or the owner's message names that pipeline or
    answers its escalation; the commitment count SHALL return to zero only
    when the owner replies after the summary was shown or tells it to
    continue; a question SHALL reset neither; both counts SHALL show in one
    line wherever the orchestrator reports status; there SHALL be no limit
    on messages across pipelines (guard tests on each counter, including
    five exchanges with one pipeline while a second is still driven, and a
    status question that resets nothing).
12. WHEN the orchestrator's window is cleared, compacted or restarted THE
    SYSTEM SHALL lose nothing a decision depends on: the owner's standing
    instructions, holds and open escalations are records on disk holding the
    owner's typed words, every decision call reads them from disk, and the
    window prints them word for word, each once, on resume (hook fixture for
    `clear`; helper fixture for a decision made with no window context).
13. WHEN the owner corrects a decision THE SYSTEM SHALL append one entry to a
    learnings log under `~/.flow/` that no stop, clear or `flow epic done`
    removes, show the unhandled count in every status table, and change or
    post nothing from it before the owner's yes (helper tests; stop fixture).
14. WHEN an epic is mid-run under today's commands THE SYSTEM SHALL take it
    over from its committed plan and run record without relaunching any
    feature, and `flow epic status`, `launch`, `bind`, `ls` and `done` SHALL
    keep working with unchanged arguments (adoption fixture; existing tests).
15. WHEN the owner plainly approves a plan in a pipeline window THE SYSTEM
    SHALL continue without a second reply; WHEN a standing instruction is
    restated in several checkpoint notes it SHALL show once in the restored
    history; WHEN any pipeline starts waiting on the owner it SHALL be
    announced once and listed in `flow ls`, longest wait first (three
    fixtures, one per fix).
16. THE SYSTEM SHALL never type keystrokes into a pipeline's pane, never tick
    a test step, and never approve, release or merge past a one-way action or
    path except on a line the owner typed after that escalation was shown,
    identified by its id and checked in code for a question, a negation and
    the pipeline it names (existing lint anchors; guard tests).
17. THE SYSTEM SHALL read the two limits, the daily budget, the parked
    age, the second-opinion setting, the gate-every-merge choice and the
    decision call's model and effort from keys in `~/.flow/config.json`,
    each with a documented default; every other number SHALL be a named
    constant (config reader tests).
18. WHEN the orchestrator first sees a pause that is already older than the
    limit (default 7 days) THE SYSTEM SHALL list it with a recommendation and
    SHALL NOT act on it until the owner says to (helper test on the age rule).
19. WHEN the orchestrator's waiter heartbeat is older than its limit, or the
    orchestrator was stopped THE SYSTEM SHALL have each driven pipeline at the
    gate announce itself once as gated, naming the orchestrator as
    unavailable, list it in `flow ls` as waiting on the owner, and leave
    auto-merge off (gate fixture with a stale heartbeat; stop fixture).
20. WHEN the status table is printed THE SYSTEM SHALL show how many of the
    orchestrator's approvals were later redirected or cancelled, derived from
    the decision log and pipeline state (status fixture).
21. WHEN a one-way word pattern matches a command a plan will run (a command
    line or a code span in a task contract or a test step), or a path is on
    the one-way list THE SYSTEM SHALL stop the decision and log the pattern
    or the path; WHEN a word pattern matches only in prose THE SYSTEM SHALL
    log it and SHALL NOT stop; WHEN the repo's committed list names a
    pattern to ignore THE SYSTEM SHALL skip that pattern in that repo only
    (fixtures: a prose mention, a command, a path, an ignored pattern).
22. THE SYSTEM SHALL make every judgment through one helper whose only
    interface to the judge is a packet file in and a verdict file out,
    checked by one schema, so that no code after the verdict depends on who
    wrote it (helper test: a verdict file written by a stub takes the same
    finish path).
23. THE SYSTEM SHALL never send an approval that no verdict gave, and no
    verdict SHALL pass a failed mechanical check; the window MAY hold a
    verdict and escalate, and SHALL have no way to put text into a packet
    except through records on disk; every packet SHALL include the lines
    the owner typed since the last decision, and WHEN an owner turn is newer
    than the window's last state sync THE SYSTEM SHALL refuse to decide
    (helper tests: a hand-written approve refuses; an unprocessed owner turn
    refuses).
24. WHEN a decision finds a pipeline error (a mis-gated step, a deviation
    the PR does not declare, an agreed condition missing from the PR, a
    claim with no evidence, an open question answered by a guess) THE
    SYSTEM SHALL redirect the pipeline when the fix is clear and reversible,
    raise it to the owner otherwise, and log the error with its type;
    "review learnings" SHALL group logged errors with the owner's
    corrections (decision-prompt lint anchor; log fixture).
25. WHEN a gate decision is made and the second opinion is `shadow` THE
    SYSTEM SHALL start a read of the same packet by a model from another
    vendor beside the first call, log whether the two agreed, and block,
    delay and release nothing on it; WHEN it is `gate` THE SYSTEM SHALL
    release only when both approve and bring both positions to the owner
    when they differ; the second verdict alone SHALL never approve anything
    (helper test with a stubbed second reader for each outcome).
26. THE SYSTEM SHALL deny the orchestrator's window and every pipeline any
    write to the decision log, the decision folders, the thread record and
    the record of the owner's typed lines; only the helpers write them
    (settings fixture).
27. WHEN the orchestrator holds a running pipeline THE SYSTEM SHALL have
    that pipeline stop at its next pause without closing its PR or removing
    its worktree, and continue from that point on a logged resume (pipeline
    fixture).
28. FOR every decision THE SYSTEM SHALL log the packet's size, the call's
    cost, the time to a verdict, whether a verdict came back, and later
    whether the decision was reversed (log fixture).

Before and after, from the owner's seat:

| Situation | Today | After this epic |
| --- | --- | --- |
| Starting supervision | Up to four things: `flow manage` (all repos, shallow), `flow epic run <slug>` and `flow epic manage <slug>` per epic, and `flow grant` typed in a plain terminal. | `flow manage "<what to drive>"`, once per repo. |
| A plan waits for approval | The owner reads it and approves in the pipeline's window. On 2026-12-04 eight plans were waiting, four of them for 20 days or more. | A fresh call per plan approves or redirects reversible plans from the product seat, with conditions, once the mechanical checks pass. One-way doors, taste and anything it is not highly confident of arrive as one recommendation the owner can accept in a word. A plan that was already waiting more than 7 days when the orchestrator started is listed, not approved. |
| A pipeline asks interview questions | The owner answers, or accepts the pipeline's defaults. | A fresh call weighs each default from the product seat, accepts the sound ones as they are, and answers what the charter and brief settle. Pure taste comes to the owner. |
| A PR is ready, every step ticked | It merges itself, unseen by any supervisor. | The same PRs merge without the owner, now after a check of deviations and fit, so each waits for a wake and one call where today it does not wait at all. One that changes a migration, infrastructure or workflow file comes to the owner instead. Whether a clean PR should merge first and be checked afterwards is the owner's to decide (Q36). |
| A PR is ready, a step unticked | It waits for the owner, who ticks the box or confirms an override in the pipeline's window. Often the step could have been run by the agent. | Each open step is classified. One that could be automated goes back to the pipeline, which runs it and ticks it with evidence. Only a step that truly needs the owner (a subjective judgment, an external resource, a one-way action) comes to the owner: one message with the step, the evidence and a recommendation, and one reply in the orchestrator's window releases it. The orchestrator ticks nothing. |
| A pipeline makes a mistake of process | The owner finds it by reading the PR, or nobody does. In the field record an agreed condition was missing from a PR until the gate. | At every pause the decision looks for it: a mis-gated step, an undeclared deviation, a missing agreed condition, a claim with no evidence, a question answered by a guess. It redirects when the fix is clear and reversible, and tells the owner otherwise. Each one is logged by type, and "review learnings" shows which types keep coming back. |
| An epic's next feature | Launched by a sequencer window or by a driver step the owner asks for. | Launched by the orchestrator, from a command with no model that says what is safe to start. |
| An epic has to change midway | The owner works out the new order across several windows and opens an amend PR by hand. Amend PR #816 has been open since September. | The owner says it once, or the orchestrator notices. A reviewed PR changes the plan, siblings the change invalidates are held, and the owner gets the new order in three lines. |
| A new pipeline appears mid-epic | Nothing relates it to the epic. | Its request and plan are read early and any dependency is reported. |
| After a merge | Unticked candidates and unfiled untracked items are deleted by `flow done`. | Every loose end is in one ledger per repo and gets one outcome: folded into the epic, bundled, filed, dropped with a reason, or escalated. |
| The owner corrects something | Lost unless the owner edits the charter by hand. | One entry in a durable log, used as guidance at once, and turned into a charter line or a drafted flow issue on the owner's yes. |
| Nothing is happening | The manager's waiter costs nothing; a driver improvises waits that die with the session; a dead waiter goes unnoticed. | Costs nothing. The waiter's heartbeat age shows in `flow ls`. |
| The supervisor stops or dies | The manager's waiter died on 2026-12-01 and nothing reported it. | `flow ls` shows the heartbeat's age, and each PR the orchestrator was holding announces itself as gated, naming the orchestrator as unavailable. |
| A long unattended run | No limit on a driver. A daily dollar limit on executive reviews. | It may go back and forth with one pipeline 5 times at one pause; then only that pipeline waits, and the owner gets both positions in a few lines. It stops acting altogether after it has committed 20 pipeline runs (about $930 at the recorded median) or reached the day's limit on decision calls, and sends one summary. A status question resets nothing. Naming a pipeline or answering its escalation gives that pipeline a fresh count; replying to the summary, or saying "continue", resets the 20. Both counts show in one line with every status report. |
| Windows that need attention | Each pipeline's window, a manager window, a driver window per epic, a sequencer window per epic. | One orchestrator window per repo. A pipeline's window only when the owner chooses to go there. |
| Where an approval is typed | The pipeline's window, or `yes #N` in the manager under a relay grant. | Nowhere, for reversible calls. In the orchestrator's window for escalations, including a PR with an unticked step: the merge guard checks the line itself, and when two escalations are open each is shown with its PR number so "merge #1120" is unambiguous. The pipeline's window still works. |
| After `/clear` or a compaction | About 74,000 characters of history with standing instructions three times each (driver); a model-written note (manager). | Nothing a decision depends on lives in the window. The owner's standing instructions, holds, typed lines and open escalations are on disk, word for word, and every decision reads them from there. |
| Changing how it decides | Not possible. | One way is built: a fresh agent per judgment. The judge is behind a file contract (a packet in, a verdict out), so letting the window judge instead means adding one reader and changing nothing else. |
| Who checks the supervisor's own judgment | Nobody. A plan has a review by another model; an approval or a release decided by Claude has none. | At the gate Gemini reads the same packet beside the Claude call, and whether they agreed is logged. It blocks nothing and delays nothing. One key turns it off, or makes a disagreement stop a release (Q35). |

**Lost:** rulings that a pipeline verifies itself, and `flow grant` (a pipeline will now act on any logged message that carries its repo's orchestrator name); the rule that no supervisor causes a merge; the rule that an unticked step waits untouched until the owner acts (a decision made outside the pipeline now reads each open step and may send one back to be run; it can add to what gets run and ticked with evidence, and never tick or remove a step itself); the executive review at the pipeline's own pause under a grant (its packet, checks and judge are kept and called by the orchestrator instead), the executive's fixed limit of four challenge rounds (now 5 exchanges per pause, a config key) and the executive's reorder of a launch wave; the sequencer window and its live board; `flow epic run`, `flow epic manage` and the per-epic driver window; `yes #N` handles and manager proposals; the daily reminder; the stop after every plan approval (an approval the owner types in a pipeline's window stops for a fresh context only when it asks for one; an approval from the orchestrator never does, because no session can clear itself and the orchestrator does not type into a pipeline's pane, so that pipeline builds on its planning context); automatic merging for pipelines the orchestrator drives (a merge now waits for a wake and a decision call; Q36); the rule that a form in the pipeline's own window is the only way to merge past an unticked step (the owner's reply in the orchestrator's window also counts, when the merge guard's own check accepts that line; Q27); and one manager across all repos (one window per repo in this version).

## 3. High-level design

### 3.1 What each role can do, cannot do, and why

Three roles sit above a pipeline today. The full table of what each can
read, do and is forbidden, with sources, is in `design-history.md`.

| | Global manager (`flow manage`) | Epic-run driver (`flow epic run <slug>`) | Epic sequencer (`flow epic manage <slug>`) |
| --- | --- | --- | --- |
| What it is | One Claude session for the whole machine | One Claude session per epic | A Bun process per epic; no model |
| How it wakes | A zero-token waiter exits when a watched pipeline changes | Only when the owner types | Its own poll loop |
| What it may do | Tell the owner what needs them, send `continue`, write a ruling under a grant | Read anything in the repo, launch a feature with context, amend the manifest by hand | Launch what is safe, stop at drift |

All three share four rules: never merge a feature PR, a `gated` PR is
escalate-only, never type into a pipeline pane, and a message from another
session is never the owner's consent. This epic keeps the third, replaces
the fourth with trust in the orchestrator's name (D2), and changes the
first two through `f4`.

### 3.2 Why the roles and permissions were split

The split was deliberate, and its history is in
`.flow/epics/re-design-epic-manager-agent/design.md`. Three of its reasons
still shape this design:

- **A model-driven loop was built and deleted** (PR #420, 2026-07-07): the
  owner found it confusing, could not steer it, and it trusted a run file
  that had drifted. So what is safe to launch is still computed with no
  model (D6), and the owner must always be able to see what it will do.
- **A supervisor's message never counted as consent,** after a pipeline
  rightly ignored an approval a driver passed on. This design replaces
  that with identity and a logged decision (D2), and says plainly what is
  given up (section 3.10).
- **The owner's own approval was taken from keystrokes, not from the
  model:** a hook records what the owner types before the model sees it,
  and the model is denied any write to that record. This design keeps the
  hook, the record, the deny and the matcher (D2).

### 3.3 Where two roles do the same thing

The overlap in capability is small: the wave review is written in two
places, three things watch for changes, and two things can launch a
feature. The two sessions differ in depth and reach: the manager is
shallow, global and rule-bound; the driver is deep, local to one repo and
directed in conversation. The table is in `design-history.md`.

### 3.4 What the field records show

**Manager, flow repo, 2026-11-13 to 2026-12-01** (its decision log, 83 lines):

- 31 logged decisions. 9 said a new pipeline needed nothing, 9 reported a
  merge, 9 asked the owner to approve a plan, 2 sent `continue` to a pipeline
  idle after approval, 1 summarised a gated PR, and 1 drafted an interview
  answer that was never sent because the owner answered in the pipeline
  window.
- 0 rulings written. 0 executive reviews triggered. The flow repo never had a
  grant, and the owner never typed `yes #N`.
- 17 daily reminders. The four flow plans it listed are still unapproved
  after 19 to 20 days. Being told did not get them approved.
- Its scope was `repo:flow` only. The econ-data repo was never added.
- Its waiter process has not been running since 2026-12-01, so the manager
  window is open but deaf. Nothing reported that.

**Sequencer, same period:** launched three features on its own, logged two
merges, held launches while GitHub was unreachable, and never halted on
unexplained drift.

**Executive:** one plan review attempted (econ-data, 2026-11-30), skipped on
a failed precondition. No approvals and no wave reviews anywhere.

**Driver, econ-data epic, 2026-11-17 to 2026-12-03** (its checkpoint history):

- It compared two sibling plans and found three real conflicts: a new state
  one plan added to a list the other treated as closed, a link one kept and
  the other deleted, and both editing the same handler files.
- It agreed four conditions with a paused pipeline by peer message. The
  pipeline said it would fold them on approval. The owner approved in the
  pipeline window, the conditions were not in the plan, and the PR was built
  without them. The driver found one missing from the code at the gate.
- With a grant covering plan approval and relay live for the epic, its call
  to the ruling helper was denied, as designed. Counting the 2026-10-26
  refusal in 3.2, the owner has twice tried to pass an answer through a
  driver.
- A measurement recorded in its journal found a real bug (2 of 9 recent
  statements landed a day after the reporting date).
- Its rendered history was 74,274 characters. Eight standing instructions
  appeared three times each. The cause is in `bin/lib/checkpoint-decisions.ts`:
  a repeated standing item gets one id, but every occurrence is listed as
  active. Re-checked on this machine's record for the review: it holds 28
  standing entries with 10 distinct texts once whitespace is normalised;
  eight occur three times each and two occur twice. So the restatements were
  word for word, which is the case the fix handles. Whether any of the ten
  reword each other was not checked.
- Standing launch notes (window labels, model choices, departures from the
  design) were restated in every checkpoint note because there is nowhere else
  to keep them.
- On 2026-12-03 `flow ls --all` listed six econ-data pipelines outside the
  epic: three gated, one in `needs-human` for three days, one at the gate and
  one merged. `needs-human` is a phase the pipeline announces itself, so that
  three-day wait was not for lack of a notification path (whether
  notifications were switched on is unverified).

### 3.5 The goal as restated, and the criteria that follow from it

Two facts read on 2026-12-04 for this revision (`flow ls --all`,
`flow epic ls --all`): eleven pipelines across two repos were waiting on the
owner (eight at plan approval, two gated, one in `needs-human`), and four
epics were mid-run (`re-design-epic-manager-agent` and
`modernize-flow-s-supervisor-architecture` in flow;
`reports-become-separate-list-followed` and
`redesign-elevate-ai-equity-analysis` in econ-data).

The earlier drafts ranked by where consent is typed and how many windows need
attention. The owner's restated goal asks for something different: a
supervisor that decides. The criteria now are, in order:

- **G1 Delegation.** Can it approve, answer, merge and re-plan as the owner
  would, or can it only report and pass answers on?
- **G2 One mental model.** One thing to start, one place to talk, one set of
  rules.
- **G3 Epics that change midway.** Can it keep an epic's plan current while
  work is running?
- **G4 Simplicity.** Fewer mechanisms, and a design the owner can hold in
  mind without knowing flow's internals. The amount of code is not part of
  this criterion: the owner said "i'm not concerned about size".
- **G5 Cost when idle and attention when busy.**
- **G6 Bounded damage.** What stops a wrong decision or a runaway session.

The earlier criteria still apply inside these: U1 to U4 (windows, where
approvals are typed, what gets lost, tokens) fall under G2 and G5; S1 to S5
(simplicity, duplicated rules, permission surface, context budget, failure
modes) under G4 and G6; M1 (mid-run epics are not stranded) is a requirement
on every option.

### 3.6 Options

Eleven options were weighed over three drafts. The full text of each, with
its strongest case for and against, is in `design-history.md`. Three still
matter:

- **Option 8. One long-lived session per repo that reads, decides and
  sends.** One context that has seen everything, which then grows for days,
  is re-bought on any wake that misses the cache, and cannot be replayed.
- **Option 9. No window: a watcher with no model and one headless call per
  event.** The cheapest dispatcher, with no conversation: every steering
  act becomes a terminal command. The last review proposed it again
  (override V1; Q38 asks how far to go that way).
- **Option 11, chosen. A thin window the owner talks to, and a fresh model
  call for every judgment.** The window keeps the conversation; the
  judgment has the same starting point every time and can be replayed.

The other eight keep today's three roles in some form, or have pipelines
coordinate themselves. None of them decides on the owner's behalf with one
thing to talk to.

### 3.7 Ranking

**11 > 8 > 9 > 3 > 2 then 7 > 2 then 6 > 10 > 2 alone > 1 > 4 > 5,** against
G1 to G6 of section 3.5. Option 11 leads 8 because a judgment made from a
packet does not drift with the window and can be replayed; it leads 9
because the owner asked for one thing to talk to in plain words. The owner
asked whether a single context with broad awareness would decide better
than a fresh call. The published evidence and the trade-offs are under
Fork 1, and the judge sits behind a file contract so that the other reader
can be added if the record says so (D3). The table and the reasoning for
every rank are in `design-history.md`.

### 3.8 The request's candidate list

Each candidate in the original request has an outcome, recorded in
`design-history.md`. The one adopted is "one manager window; the epic
playbook becomes a mode", with three changes: one window per repo, started
inside the repo; authority by identity instead of rulings; and judgments
made by a fresh call instead of in the window.

### 3.9 How the owner uses it

What the window does, what the fresh agent does and how the two interact is
in section 3.17. This section is what the owner sees.

**What you type, in total.**

| Moment | You type | Where |
| --- | --- | --- |
| Start | `flow manage "<what to drive>"` | a terminal in the repo (or add `--repo <name>` from anywhere) |
| Try it without it acting | `flow manage --watch "<what to watch>"` | a terminal |
| Change what it covers | "also cover pipeline X", "drive the reports epic too" | the orchestrator's window |
| It lists plans that were already waiting a week or more | "drive these", or name the ones to leave | the orchestrator's window |
| It escalates | "yes", or a redirect in your own words | the orchestrator's window |
| A PR has a step only you can judge | "merge it, I checked the chart" (or tick the box on the PR and say "done"). When two PRs are waiting on you, each is shown with its number: "merge #1120" | the orchestrator's window |
| It has gone back and forth 5 times with one pipeline | "yes" to its recommendation, or your own decision | the orchestrator's window |
| An epic must change | "add X to the epic before f4", "drop f6" | the orchestrator's window |
| Something should hold from now on | "wait on B until I have tested A" | the orchestrator's window; it is stored word for word |
| You disagree with something it did | say so; it undoes what can be undone and logs the correction | the orchestrator's window |
| Review what it has learned | "review learnings" | the orchestrator's window |
| Ask what it is doing | "what's running?" It answers with the status and the two counts. A question resets nothing | the orchestrator's window |
| It stopped after committing 20 runs | reply to its summary, or "continue" | the orchestrator's window |
| Look at it | `flow attach manager-<repo>` | a terminal |
| Stop | `flow manage --stop` | a terminal |

**Groups of pipelines, and what each costs you.**

| What you want driven | What you type | Limits |
| --- | --- | --- |
| A few standalone pipelines | `flow manage "drive the open pipelines"` in the repo | Each one waits at the gate for the orchestrator's check. Ones already waiting more than 7 days are listed first and need your word. |
| Pipelines that are related but not an epic | The same, plus "X and Y touch the same screens" if you know it | Their plans are compared at each plan pause. It finds overlaps it can read in plans, not ones hidden in code. |
| One epic | "drive epic `<slug>`" | Starting an approved epic needs your word once, because it commits several pipeline runs. |
| An epic plus ad hoc work in the same repo | Nothing more; a repo scope covers new pipelines | Each new pipeline's request and plan are read early for a dependency on the epic. |
| Several epics in one repo | The same window | Each decision is made from its own packet, so more epics do not load the window. They do share the limit of 20 runs committed. |
| Several repos | One `flow manage` per repo | Each window sees only its repo. A dependency across repos is yours to tell it about. |

**A normal day.**

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant CLI as flow (terminal)
  participant Orch as Orchestrator window (one per repo)
  participant Call as Fresh agent (one per judgment)
  participant Watch as Waiter (background, no model)
  participant Pipe as Pipelines (one session each)
  participant GH as GitHub

  You->>CLI: flow manage "review and drive the open econ-data pipelines"
  CLI->>Orch: start window manager-econ-data in drive mode, save your words
  Orch->>You: "Covering 7 pipelines. 2 need you now. 3 were already waiting over a week - say 'drive these'."
  Orch->>Watch: arm
  Note over Orch,Watch: Idle. No model calls, no cost.

  Pipe-->>Watch: a pipeline pauses for plan approval
  Watch->>Orch: exits, which wakes the window with what changed
  Orch->>Call: one helper call for that pause
  Call->>Call: mechanical checks, then one model call over the packet - charter, brief, your standing instructions and latest lines, the plan in full, sibling plans as extracts
  Call-->>Orch: verdict file, and the message to send
  alt approve or redirect, reversible, high confidence
    Orch->>Pipe: the prepared message - approve, with conditions 1 and 2
  else one-way door, pure taste, not confident, or a limit reached
    Orch->>You: one recommendation you can accept in a word
    You->>Orch: "yes", or a redirect in your own words
    Orch->>Pipe: message carrying your line word for word
  end
  Orch->>Watch: re-arm, idle again

  Pipe->>GH: implement, verify, CI, review
  Pipe-->>Watch: gated (auto-merge is off for driven pipelines)
  Watch->>Orch: wake
  Orch->>Call: one helper call for the gate
  Call->>GH: unticked steps, CI and changed paths, with no model
  Call->>Call: one model call over deviations, journal, review results and each open step
  Note over Call: Gemini reads the same packet beside it. Logged only, it blocks nothing.
  Call-->>Orch: verdict file
  alt it approves, every test step is ticked, CI is green, no one-way path changed
    Orch->>Pipe: message - merge (the hold is released)
    Pipe->>GH: the pipeline merges its own PR
    Orch->>Orch: collect loose ends into the follow-up ledger
  else an open step could be automated
    Orch->>Pipe: message - run steps 2 and 4 and tick each with evidence
    Pipe->>GH: the pipeline runs them, ticks them itself, and returns to the gate
  else a step truly needs you, or a migration or infrastructure file changed
    Orch->>You: each open step, the evidence, its recommendation
    You->>Orch: "merge it, I checked the chart"
    Orch->>Pipe: message - merge, naming your line by its id
    Pipe->>GH: the merge guard checks that line in code, then the pipeline merges its own PR
  end
```

**One wake.** Dashed boxes are where it stops for you.

```mermaid
flowchart TD
  W["Waiter exits: something changed"] --> R["For each changed pipeline: read its phase,<br/>then call the decision helper once"]
  R --> K{"What happened?"}
  K -->|"merged, or nothing to do"| L["One log line, no model call.<br/>After a merge: collect its loose ends."]
  K -->|"a pause already more than 7 days old"| OLD(["List it with a recommendation.<br/>Wait for your word."]):::you
  K -->|"new pipeline in the repo"| N["Fresh call reads its request and plan early.<br/>Does it depend on an epic feature or a sibling?"]
  K -->|"plan pause"| P["Mechanical checks, then one fresh call over:<br/>charter, brief, your standing instructions,<br/>the plan, sibling plans, the epic design"]
  K -->|"interview or clarification"| Q{"Fresh call: do the charter and brief settle it?"}
  K -->|"gated"| G["Unticked steps, CI and changed paths checked with no model.<br/>Then one fresh call over deviations, journal, review results,<br/>each open step and the changed files it chooses to read"]
  K -->|"an epic feature merged"| E["flow epic next: what is ready, no model.<br/>Launch it with context."]
  P --> D{"Checks pass, it approves,<br/>and it is highly confident?"}
  D -->|"yes"| A["Send the prepared approve or redirect.<br/>Logged with why and undo."]
  D -->|"no"| ESC(["Escalate to you: one recommendation"]):::you
  Q -->|"yes"| A2["Answer. A sound default is accepted as it is.<br/>A technically biased one is challenged."]
  Q -->|"needs a code fact"| ASK["Ask the pipeline. Answer on the next wake."]
  Q -->|"pure taste"| ESC
  G --> M{"What does the gate need?"}
  M -->|"approves, every step ticked,<br/>CI green, no one-way path"| MG["Send merge. The pipeline merges its own PR."]
  M -->|"an open step could be automated"| SB["Send it back: the pipeline runs it<br/>and ticks it with evidence"]
  M -->|"a step truly needs you,<br/>a one-way path, or no approval"| ESC
  L --> C
  N --> C
  A --> C
  A2 --> C
  ASK --> C
  MG --> C
  SB --> C
  E --> C
  ESC --> C
  OLD --> C
  C{"A limit reached?"} -->|"no"| RA["Re-arm the waiter. Idle."]
  C -->|"5 exchanges with one pipeline<br/>at this pause"| PP(["That pipeline waits. You get both positions<br/>in a few lines. The others carry on."]):::you
  PP --> RA
  C -->|"20 runs committed,<br/>or the day's decision spend"| PG(["Stop acting, keep watching,<br/>send you one summary"]):::you
  classDef you stroke-dasharray: 5 5
```

**An epic that changes midway.**

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant Orch as Orchestrator
  participant F2 as Feature f2 (running)
  participant New as Ad hoc pipeline X
  participant Plan as Epic plan (design and manifest in git)
  participant Rev as Cross-model review

  You->>F2: redirect in f2's window - "also handle X"
  F2-->>Orch: f2 spins X out as a new pipeline
  Orch->>New: read X's request and plan early
  Orch->>Orch: X is not in the epic plan, and f4 will need what X builds
  Orch->>Plan: PR from a temporary worktree - add a node for X, f4 now depends on X
  Orch->>Rev: the normal cross-model review of the changed design
  alt the review leaves nothing for you, and the change came from your redirect
    Orch->>Plan: merge the PR (it touches only the epic's files)
  else the review raises a question, or the orchestrator invented the work
    Orch->>You: the PR link and the open question
    You->>Orch: "yes", or a change
  end
  Orch->>Plan: attach pipeline X to the new node (no PR needed)
  Orch->>You: "X is now part of the epic. f4 waits for it. New order - f2, X, f3, f4."
  Note over You,Orch: You can also just say it - "add X to the epic, before f4".
  New-->>Orch: X merges
  Orch->>Orch: flow epic next - f4 is ready
  Orch->>Plan: launch f4 with a note on how X changed its inputs
```

**After a merge, and after a correction.**

```mermaid
flowchart TD
  M["A pipeline merges"] --> S["Its loose ends are captured before its record is deleted:<br/>follow-up candidates, 'After merge' steps,<br/>issues it raised, production checks it named"]
  S --> L["One follow-up ledger per repo"]
  L --> V{"Vet each one with your charter:<br/>worth doing? how soon? who is affected?"}
  V -->|"belongs to the running epic"| E["Change the epic through a reviewed PR"]
  V -->|"several small related items"| B["Bundle into one pipeline"]
  V -->|"real but not now"| I["File as an issue"]
  V -->|"not worth it"| D["Drop, with the reason logged"]
  V -->|"read-only production check"| PC["Run it if the repo declares it"]
  V -->|"production write, spend, or unclear"| U(["Escalate to you"]):::you
  A(["You correct something"]):::you --> B2["One entry appended to the learnings log:<br/>what happened, your words, the rule it thinks was missing"]
  B2 --> D2["Unhandled entries are read by every later decision"]
  D2 --> F(["Raised: the count is in every status table,<br/>and it asks when an epic finishes, at five, and when you stop it"]):::you
  F --> G2["'review learnings': it groups entries and proposes,<br/>per group, a charter line, a drafted flow issue, or drop"]
  G2 --> I2(["You: yes, no or edit, per group.<br/>Nothing is changed or posted before this."]):::you
  classDef you stroke-dasharray: 5 5
```

**Where it stops for you.** A plan, a merge or an epic change that runs a
one-way command or touches a one-way path (migrations, infrastructure,
workflow files). A plan that fails a mechanical check a redirect cannot fix.
A question of pure taste that neither the charter nor the brief settles. Any
decision it is not highly confident of. A test step that truly needs you (a
subjective judgment, an external resource, a one-way action), or one the
pipeline was sent back to run and could not. A pipeline error whose fix is
not clear and reversible. A plan that was already waiting more than 7 days
when it started. A review question on an epic change, or work it invented.
Starting an approved epic. A production write. Five exchanges with one
pipeline at one pause, which stops only that pipeline. Twenty runs
committed, or the day's spend on decision calls, which stops everything it
does until you reply to its summary or say "continue".

### 3.10 Every constraint that remains, why, and what it costs

| Constraint | Why it exists | What it costs |
| --- | --- | --- |
| One-way doors come to the owner: production writes, deploys, spend, anything irreversible | A wrong call cannot be undone with a revert | Two screens with no model find them. A word list (`ONE_WAY_ACTION_PATTERNS`) runs over the commands a plan will run: command lines and code spans in its task contracts and test steps. A match in plain prose is logged and stops nothing, so a step that talks about a subscription page no longer comes to the owner; a step that runs `gh pr merge`, even to check that it is refused, still does. A path list runs over the paths a plan names and the files a PR changes: migrations, infrastructure, workflow files. It stays strict, because a migration applied to production is not undone by reverting the PR. Of econ-data's last 40 merged PRs (sampled 2026-11-07), 5 applied a migration on merge and 11 applied Terraform or monitoring changes, so up to 16 in 40 PRs there will come to the owner at the gate for this reason alone. Every stop is logged with the pattern or path behind it, and after two weeks of that log the owner narrows them per repo through a committed list. Section 3.18 walks three PRs through them. |
| It sends messages; it never types keystrokes into a pipeline's pane | Keystrokes land in whatever the pane is doing at that moment; a message arrives as a turn the pipeline can weigh | It cannot clear a pipeline's context or answer a form in a pipeline's window. This is why merging works by releasing a hold. The rule is about pipeline panes: flow's own hook already types a resume line into the orchestrator's own window after a clear. |
| It never ticks a test step | The merge guard exists because a supervisor once relabelled unticked functional checks and merged a broken feature | A step is ticked only by the pipeline that ran it, with evidence, and a step ticked after a send-back with no evidence attached blocks the gate again. A step that truly needs the owner comes to the owner, with the evidence attached, and one reply releases the PR (Q27). |
| The second model blocks nothing by default, and alone it never approves anything (D14) | Plans and PRs already get a read by another model, a merge that passed the path screen is undone by a revert, and a check that gives way when agy is down cannot be relied on as a gate | One read per gate decision on the owner's subscription quota, started beside the Claude call so nothing waits for it. What it buys at first is a record of how often the two disagree. |
| At the gate every unticked step is classified; a runnable one goes back to the pipeline, and a step labelled as a subjective sign-off or an owner decision is never sent back | Flow's own rule says a step whose only unmet preconditions are local and reversible is runnable, not manual (`references/output-style.md:154`), and pipelines break it often enough that the owner named it. The labels exist because an agent must not tick a judgment of taste | One more round at the gate for each PR with a runnable step: the pipeline re-runs its test-step pass and returns. If the classification is wrong in the cautious direction the owner sees a step an agent could have run; in the other direction the pipeline replies that it cannot run it, and it comes to the owner anyway (Q30). |
| At every pause the decision looks for pipeline errors of product and process, redirects when the fix is clear and reversible, and raises the rest | The owner: the manager should be "aware of the possibility of pipelines making errors". The field record has one: an agreed condition missing from a PR until the gate | Part of the same decision call, so no extra call. A wrong "error" costs the pipeline one exchange to rebut. Each one is logged with its type (D13). |
| Every judgment goes through one helper: a packet file in, a verdict file out, read by a fresh agent | A days-long context costs more on a wake that misses the cache and may decide worse as it grows; a decision made from a file can be replayed. The owner accepted the fresh call provided the other option stays easy to reach, and the file contract is what keeps it so | One headless call per judgment, limited to $3 each today and by a daily limit. What the owner says in conversation counts in a decision once it is on disk, which the record of typed lines does without the window having to do anything. |
| The window cannot turn a refusal into an approval, and cannot add text to a packet. It may always hold a verdict or escalate | An approval that comes from the window's recall of a long conversation cannot be replayed. With the owner's typed lines in every packet and files one read away, the window holds nothing the judge cannot read | To add a fact, it goes on disk as a standing instruction or a line the owner types, and the next decision reads it. A decision the fresh agent cannot settle comes to the owner. |
| Mechanical checks run before any approval: a current cross-model review by another model, a passing plan lint, file references that resolve, no open question marked for the owner, a recommendation of Proceed, no one-way action | They exist already (`checkPlanPreconditions`), cost no tokens, and mean no plan is approved on one model family's say-so | A plan that fails one is redirected to fix it or comes to the owner. A repo with no cross-model reviewer available gets no orchestrator approvals at all (Q13). |
| Every message passes one check before it leaves: in scope, not in watch mode, stamped with the pause it answers, the body the helper prepared for a logged decision, under the limits | Each line answers one failure a reviewer found: a stale approval landing on a new plan, a watch-only session acting, a window that rewords a verdict | About 150 lines (estimate) and no tokens. A refused message costs one more turn. |
| The pipeline checks the stamp and the decision log again when the message arrives | The sender cannot see a pause that changes while a message is in flight, and a message nobody logged did not pass the check | About 40 lines (estimate); one helper call per message. |
| Every decision is logged with its reason and how to undo it, and only the helper writes the log | The owner reviews a day's decisions in minutes and can reverse one. A pipeline trusts a message because its decision is in the log, and the window reads untrusted text on every wake | The helper writes the undo line for each kind of message; the model does not. The window's and the pipelines' settings deny writes to the log, the decision folders, the thread record and the record of typed lines, as `bin/lib/secret-deny-rules.ts` does for today's manager files. A guard, not a proof. |
| 5 exchanges with one pipeline's agent at one pause | The owner expects it to "go back and forth with agents to discuss and debate things and redirect", and wants that bounded per pipeline "so that it doesn't go on infinitely". A pipeline has about four pauses, so 5 per pause is about the owner's 20 across its life | At the limit only that pipeline stops being messaged. The owner gets both positions in a few lines and answers once. Every other pipeline is still driven. |
| 20 pipeline runs committed since the owner last told it to go on, and a daily limit on decision-call spend | A limit per pipeline does not bound money: each plan approval or launch commits a pipeline run with a recorded median cost of $46.42, so 20 of them is about $930 of work | A long unattended run stops and waits. Gate releases, answers and holds do not count, so a healthy nine-feature epic (9 commitments) does not stall. There is no limit on messages across pipelines. A status question resets nothing: the 20 resets when the owner replies to the stop summary or says to continue, and one pipeline's 5 resets when the owner names it or answers its escalation. This is narrower than the owner's "reset after every manual action/message by me" (D4, Q37). |
| A pause already older than 7 days when the orchestrator first sees it needs the owner's word | Old pauses are often parked on purpose: of the four flow plans waiting about 20 days, section 3.11 recommends dropping two | One line per parked pipeline in the first status table; "drive these" clears it (Q28). |
| Anything past a limit needs a line the owner typed after the escalation was shown: a wider scope, watch to drive, a one-way approval, a release past an unticked step, starting an epic | Text read from a PR or a plan must not be able to widen what the session may do, and the merge guard records a supervisor that cited a stale "merge" instruction given earlier for another purpose | One typed reply. The helper passes the line by its id. For a merge past an unticked step the merge guard checks the line in code: typed after the escalation, no question, no negation, and it names that PR or answers the only open escalation. A conditional reply is a redirect. |
| Pipelines it drives run with auto-merge off | Otherwise a PR with no unticked step merges before the orchestrator has looked. The owner chose this | Each merge waits for a wake and a decision call, where a fully ticked, green PR merges by itself today. If the orchestrator stops or its waiter dies, each PR it holds announces itself as gated and waits for the owner; it does not merge. The alternative, merge first and check fit afterwards, is Q36. |
| The epic's committed plan changes only through a reviewed PR; the orchestrator merges it only when it touches the epic's files alone, the review leaves nothing for the owner, and no question about invented work is open | The manifest's descriptions become pipeline prompts, so an unreviewed edit is unreviewed work | Minutes and one review per change. |
| What is safe to launch is computed with no model, against GitHub | The deleted loop launched from a run file that had drifted | None beyond today's sequencer code, kept as one command. |
| It judges at the product level; at the gate the decision call may read changed files, and it does not review code | The owner wants the view the pipeline lacks | It can miss a defect only visible in code. The pipeline's own review covers that. |
| Pure taste comes to the owner | Nothing written down settles it | One interruption. |
| Production checks: read-only, and only commands the repo declares | "Read-only" cannot be told from a command's text | One committed list per repo (Q3). |
| One repo per window | Every epic and issue helper resolves the repo from where it runs | One window per repo; no view across repos. State is keyed by repo and decisions are made per packet, so one window across repos later is a wider scope, not a redesign. |
| Learning changes skill text and the charter only, after the owner's yes | Changes to flow's machinery would be "an endless series of changes" the owner cannot vet | A learning waits until it is reviewed; until then it is guidance. |
| No sub-agents and no forms in the orchestrator | Unchanged from today's manager. The decision call is a Bash helper around `flow-claude-headless`, the route the executive uses today | None. |

**Constraints removed, and what each removal risks.**

- **Verified rulings and grants.** Risk: any session on this machine started
  under the orchestrator's name could move a pipeline. And said plainly:
  what stood at a one-way door was a grant the owner typed in a terminal;
  what stands there now is a word list, a path list and a model's judgment.
  Accepted by the owner: one user, one machine. The pipeline's check that
  the decision is in the log restores part of the old protection for a few
  lines. The first sign of misuse would be a decision-log line the owner did
  not expect.
- **No supervisor merges.** Risk: a PR that passes its tests but fits the
  product badly can land. Undo is a revert. The merge guard still re-derives
  every condition at the moment of the merge.
- **The manager never reads diffs or state.** Risk: planted text in what a
  decision call reads. Each call starts fresh, sees untrusted text inside
  marked packet sections, has read-only tools and cannot send anything
  itself. The two screens and the owner-line rule bound what planted text
  could cause.
- **A sequencer that cannot be talked into anything.** The launch decision
  still has no model. What is new is that a model chooses when to ask.
- **An executive that runs only inside the paused pipeline, under a grant.**
  The same judge is now called by the orchestrator with no grant. Its own
  bar is unchanged: it approves only with high confidence, on a reversible
  change, with a file reference that resolves.

### 3.11 Unfinished work: keep, reshape, fold or drop

Recommendations only. Nothing was cancelled, resumed or edited.

| Item | State on 2026-12-04 | Recommendation | Reason |
| --- | --- | --- | --- |
| `f7-merge-grant` (epic `re-design-epic-manager-agent`) | Plan pending review for 20 days, no PR | **Drop** | It adds a merge grant and a merge ruling. Both mechanisms are deleted here, and its goal is met by `f4`: the orchestrator merges what it approves, with no grant. |
| `f6-followup-routing` (same epic) | Plan pending review for 20 days, no PR | **Fold into this epic as `f7-followups`; drop the pipeline** | Its capture-before-delete part is `f7`'s first half. Its inbox, proposals and `yes` handles are built on machinery this epic deletes. |
| Epic `re-design-epic-manager-agent` as a whole | 7 of 9 merged; its sequencer window is running | **Close once the owner has dropped the two above** | Its remaining work is superseded, and its sequencer goes with `f5`. |
| `build-tough-flow-specific-eval` | Plan pending review for 21 days, no epic | **Keep, outside this epic** | It evaluates Google-plan models on plan review. Unrelated to the roles. Refresh the plan on approval. |
| `make-every-google-plan-model` | Plan pending review for 21 days, no epic | **Keep, outside this epic** | Model and timeout settings for Gemini steps. The review of epic changes in `f6` uses those settings as they stand. |
| Epic `modernize-flow-s-supervisor-architecture` f7, f8 | 6 of 8 merged; f7 never launched, f8 blocked | **Decide separately; a good first use of `f6`** | They concern the review stage, not the roles above a pipeline. Once `f6` lands the owner can tell the orchestrator to drop or reshape them in one reviewed PR. |
| Amend PR #816 | Open since 2026-09-09 | **Close** | It points f7 and f8 at issues #810 and #811, both closed. It is also the evidence that hand-merged amend PRs stall. |
| Issue #1096 (waiter tests time out under load) | Open | **Fold into `f2`** | `f2` builds on the same waiter. |
| Issues #1028, #1029 (`flow epic bind` leaves the board row and the epic tag wrong) | Open | **Fold into `f5`** | Attaching a pipeline to a node without a PR is core to `f5`. |
| Issue #1007 (the executive's spend comment promises a per-plan cap the code does not enforce) | Open | **Fold into `f2`** | The executive is kept as the decision call, so the cap is live code again. `f2` makes it the per-pause exchange limit and corrects the comment. |
| Issue #1058 (delegated UI sign-off) | Open, parked | **Stay parked** | It depends on a grant class that `f3` deletes; Q2 is where it would return. |
| Issue #1006 (product brief longer than the cap every reader applies) | Open | **Keep; `f2` puts the brief in the packet whole** | The decision call's perspective depends on the full brief, and the packet clips it at 4,000 characters today. |
| Brief ignores plan candidates (`bin/lib/manager-brief.ts` looks for a heading plans do not write) | Unfiled | **Fix in `f2`** | The brief is what the window reads on every wake. |

All four of the flow plans that had waited about 20 days are in this table,
and two of them are recommended for dropping. That is why a pause older than
7 days is listed, not approved, when the orchestrator starts.

Candidate follow-ups raised by the reviews and not taken into this epic:

- Typed interface contracts between sibling features, enforced by the plan
  lint, so sibling conflicts are caught before a pause.
- One window across several repos. The owner chose per repo first; state is
  keyed by repo and decisions are made per packet, so widening is cheaper
  than it was.
- Restarting the orchestrator's window automatically when it grows. Not
  needed for correctness, since no decision depends on the window.
- Letting the orchestrator tick a test step it verified itself (Q2), after
  the record `f4` keeps.
- Comparing a fresh call with the window as judge on the same decisions. A
  one-shot replay of old pauses cannot show what a context that has run for
  days gains or loses, and two of the four recorded cases have lost their
  inputs. Taken up if the trial's record shows the fresh call missing
  conflicts between pipelines; the file contract means it needs one more
  reader and nothing else.
- Approving and merging reversible work first and checking it afterwards,
  with a digest and a veto, and checking agreed conditions at the gate from
  a written list with no model (override V5; the first half is Q36).
- Detecting a pipeline error that keeps recurring and proposing a skill
  change automatically. Errors are logged by type from the first day; a
  counter is premature before any have been logged.
- Telling a destructive migration from an additive one, so that the path
  screen could let the second kind through.
- A count of releases that were later reverted, shown beside the count of
  approvals later reversed. It needs a search of the base branch for revert
  commits that no helper does today.
- Deciding every pending pause in one or two batched rounds a day.

### 3.12 New epic or amendment

**New epic**, as the owner's default says. The earlier reasons hold (the
prior design carries three stacked amendments; the goals differ), and there
is now a stronger one: this epic deletes or reshapes most of what that epic
built.

### 3.13 Migration and adoption

- **One decider from the day `f2` merges.** `f2` removes the pipeline's own
  call to the executive at its plan pause, the grant gate inside the review
  helper, and the driver's wave-review step, all of which ran only under a
  grant. From then on the orchestrator's helper is the only caller of the
  judge, and no pause can be decided twice. Grant files on disk are ignored
  from that day and deleted by nothing; `f3` removes the `flow grant`
  command and the code nothing calls.
- **Nothing else changes for a running epic until `f5` merges.** `f1` to
  `f4` leave `flow epic run`, `flow epic manage`, `flow epic launch` and
  `flow epic bind` as they are.
- **Parked work is not approved on day one.** A pause that is already older
  than 7 days when the orchestrator first sees it is listed with a
  recommendation and waits for the owner's word.
- **Adoption, from `f5`.** In the epic's repo, "drive epic `<slug>`" makes the
  orchestrator read the committed manifest and the run record
  (`flow epic status <slug> --json`), check both against GitHub with
  `flow epic next`, and continue from there. It never relaunches a feature
  that is bound. It prints the standing instructions it finds in the old
  driver's checkpoint record and carries them over as standing records; the
  owner removes any by saying so. It names any sequencer or driver window
  still open for that epic and asks the owner to close it.
- **The four epics mid-run today** are adopted this way or finished under
  today's commands before `f5` and `f6` merge; either works.
- **This epic is the first adoption.** It starts under today's commands and
  moves to the orchestrator when `f5` lands. Its features are launched one
  at a time, so the trial in Q26 is not skipped by a sequencer starting `f5`
  the moment `f4` merges.
- **`flow epic status`, `launch`, `bind`, `ls`, `done` and `create` stay.**
  They are also the manual fallback if the orchestrator misbehaves.
- **A pipeline stopped at the old post-approval pause** when `f1` lands still
  resumes on the owner's `continue` or `/clear`.
- **The manager's home moves** from `~/.flow/manager/` to
  `~/.flow/manager/<repo>/`. The old decision log is left in place as a
  record. A manager window open when `f2` lands is named, and the owner is
  told to stop it and start again.

### 3.14 Key decisions

**D1. One orchestrator per repo, started with `flow manage "<words>"`,
driving by default.** Context: three roles and four commands today; every
epic and issue helper resolves the repo from the working directory.
Decision: one window per repo named `manager-<repo>`, started in the repo's
main checkout, state under `~/.flow/manager/<repo>/`. No `--drive` flag: a
flag for the default is a second way to say the same thing. `--watch` is
kept, because watching without acting is the state the limits already need.
Scope changes by talking to it. Consequences: several repos means several
windows; widening to one window later is the same skill with a wider scope.

**D2. A pipeline acts on the orchestrator's messages because of who sent
them; the helper writes them, and one check runs before a message leaves.**
Context: in 18 days no grant was typed for flow and no ruling was written,
and grants and rulings cost about 1,340 lines. Decision: typed messages
(`approve`, `redirect`, `answer`, `ask`, `merge`, `cancel`, `note`; `f5`
adds `hold` and `resume`, D6), each carrying the decision's id, a stamp of
the pause it answers, a reason and an undo line. An `ask` is a question or
a reply in a debate: it expects the pipeline's answer and moves nothing by
itself. The pipeline writes its side of an exchange to disk through one
helper call, so the next decision reads the pipeline's own words and not
the window's account of them (Q33). The decision helper prepares the
message from the verdict and writes the undo line for that kind of message;
the window sends it. The existing send guard becomes the one check: target
in scope; not in watch mode; stamp equals the target's current phase and
the time it entered it; the body is the one prepared for a logged decision;
limits not reached.

A message that carries the owner's own answer holds the owner's line word
for word, copied by the helper from the record of what the owner typed and
never written by the model. It is allowed only for an escalation that was
shown before the line was typed and is still open. Which escalation a line
answers is decided in code, with the matcher flow has today
(`bin/lib/manager-owner-words.ts`: `names` at line 45, the negation test at
line 82, the question test at line 98), which is kept and not deleted. A
line that names a pipeline or a PR number answers that one. A line that
names none is accepted only when exactly one escalation is open; with two
or more open, each is shown with its PR number so that "merge #1120"
matches. A line with a question mark answers nothing.

Only the helpers write the decision log, the decision folders, the thread
record and the record of typed lines. The window reads untrusted text on
every wake, and a pipeline trusts a message because its decision is in the
log, so the window's settings and the pipelines' settings deny writes to
those paths, the way today's manager files are denied
(`bin/lib/secret-deny-rules.ts:139` to `:155`, kept for the manager's own
window by `ensureManagerSettings`, `bin/lib/manage.ts:164`). Those rules
name `~/.flow/manager/` paths exactly, so `f2` extends them to the per-repo
home. On receipt the pipeline checks the stamp, and that the decision is in
the log, once more. Consequences: no ruling files, no grants, no relay; the
window cannot reword a verdict or forge a log line through its own tools;
the residual risk is in section 3.10.

**D3. Every judgment goes through one helper with one contract, judged by
a fresh call from the product seat.** Context: the owner wants the view a
pipeline lacks. A long session costs more on a wake that misses the cache
and may judge worse as it grows; a fresh agent sees only what it is given.
The owner accepted the fresh call "as long as the code is implmented in such
a way that we can somewhat easily modify it to go from a fresh call to the
other option". The headless executive already has most of the contract: it
writes a packet to a file, starts one headless call, reads the result from a
file, and checks it against a schema (`bin/lib/exec-review-plan.ts:379`). It
has never reached a verdict in the field because it sat behind a grant.
Decision: reuse it as the decision helper, in three steps.

1. *Prepare.* Refuse to decide while an owner turn is newer than the
   window's last state sync. Run the mechanical checks. Build the packet
   from disk and write it to a file kept with the decision (today it is
   written to a scratch folder and deleted).
2. *Judge.* One call through `flow-claude-headless` with read-only tools
   and today's per-call limits ($3, 25 turns, 8 minutes). It reads the
   packet file and writes the verdict file.
3. *Finish.* Check the verdict file against one schema, apply the bar (an
   approve stands only at high confidence, on a reversible change, with a
   file reference that resolves), log the decision, and prepare the message
   with its stamp and undo line.

One reader is built. The owner's condition is met by the boundary, not by
a second mode: nothing in Prepare or Finish knows who wrote the verdict
file, and a test puts a stub's verdict through Finish to keep it so.
Letting the window judge later means adding one reader behind the same two
files. There is no mode key and no second reader in this epic.

What the packet holds. Today it is cut to 90,000 characters
(`bin/lib/exec-review-packet.ts:21`): the plan is an excerpt of named
sections and task titles (line 118), the brief stops at 4,000 characters,
sibling pipelines are one line each with no plan, and each logged reason
is cut to 300 characters. Removing every cut is not the answer either: in
a busy epic a packet with every sibling plan and the whole design in it
reaches the per-call limits, no verdict comes back, and each exchange of a
debate reloads 100,000 tokens or more. So:

| In the packet | How |
| --- | --- |
| The document being judged: the plan with its cross-model review, or the interview questions with the pipeline's defaults, or the PR's description, deviations, test steps, journal, review results and changed paths | In full |
| The thread with that pipeline at that pause, every message and every reply | In full, word for word |
| The owner's standing instructions and holds, and the lines the owner typed since the last decision | In full, word for word |
| The charter (`## Deciding on my behalf` in `~/.flow/product.md`) and the repo's `.flow/product.md` | In full |
| Each sibling pipeline's plan | Its goal, its scope boundary, the paths its tasks touch and its decisions, copied verbatim. The full file is named and one read away |
| The epic design | The sections that bear on the target feature, copied verbatim. The full file is named and one read away |
| The decision log | The entries about this pipeline and its siblings, with full reasons. The file is one read away |

Nothing in a packet is a summary a model wrote. Every extract is a
verbatim copy of named parts of a document, chosen by code, and the packet
says which parts and where the rest is, as today's packet already does for
the plan (`bin/lib/exec-review-packet.ts:248`). That is what the owner's
"nothing summarised" means here: the judge never reads a paraphrase, and
it can open anything. When a call hits a per-call limit with no verdict,
the helper retries once with the lowest-priority documents moved out of
the packet into named files, and escalates if that fails too. Untrusted
text sits inside marked sections.

The verdict is one of: approve, redirect with numbered points, answer, ask
the pipeline, or escalate. `checkPlanPreconditions` runs before the call on
every approval. At an interview the decision weighs every default, accepts
a sound one in the same answer, asks the pipeline for a code fact, and
brings pure taste to the owner. (Features launched from an epic skip the
interview today, so that applies to standalone pipelines and to
clarification pauses.) The call's model and effort are the window's
(`models.manager`, `efforts.manager`; opus and high by default) unless set
apart.

What is measured. No decision call has reached a verdict in the field, and
whether one does depends on two numbers nobody has: how large a packet is
and what a call costs. From its first day the helper logs, for every
decision: the packet's size, the call's cost, the time to a verdict,
whether a verdict came back, and later whether the decision was reversed.
The trial reads that record (Q26). There is no replay of old pauses in this
epic: two of the four recorded cases have lost their inputs, and a
one-shot replay cannot show what a context that has run for days gains or
loses. Comparing the two readers is a candidate follow-up (section 3.11).

Consequences: a decision can be replayed from its packet; no diff-summary
helper; the window's skill is small, because the judgment lives in the
decision prompt; and a fresh call cannot disturb the pipeline it reads
about, because `flow-claude-headless` never passes `FLOW_SLUG` or
`TMUX_PANE` to its child (`bin/lib/claude-headless.ts:49`) and the stop
guard finds a pipeline from `FLOW_SLUG` alone (`bin/flow-stop-guard.ts:5`).
How the window and the fresh agent interact is section 3.17.

**D4. Two limits, as the owner meant them.** Context: nothing bounds a
driver today. The owner's limit is on conversations: "it should have at
most 20 back and forth conversations with any given agent before requiring
my input and pausing", with "maybe 20 is too high", and a question whether
one limit across all windows would be better, noting that with 20 live
windows it would allow one message each. Decision: both kinds of limit,
each for what it bounds.

- *Per pipeline, per pause: 5 exchanges* (`manager.maxExchangesPerPause`).
  An exchange is one message the orchestrator sends to that pipeline's
  agent and the reply it gets. A pause is one decision point in a
  pipeline's life: the first questions, the plan interview, plan approval,
  the gate. A pipeline has about four, so 5 at each is about the owner's 20
  across its life. At the limit nothing more is sent to that pipeline at
  that pause, the fifth call is told it is the last and must state both
  positions, and the owner gets them in a few lines with a recommendation.
  Every other pipeline is still driven.
- *Global: 20 pipeline runs committed* (`manager.maxCommitments`): a plan
  approval or a launch, once per pipeline. This is the limit on money,
  which a per-pipeline limit does not give: 20 commitments is about $930 at
  the recorded median of $46.42 a run. At this limit it stops acting, keeps
  watching and sends one summary with the count, the dollars committed and
  the day's decision spend. Gate releases, answers and holds do not count.
- *No limit on messages across pipelines.* It would stall a busy repo for
  no gain: the owner's own example shows it.
- *What resets them.* A pipeline's exchange count returns to zero when
  that pipeline moves past the pause, or when the owner's message names
  that pipeline or answers its escalation. The commitment count returns to
  zero when the owner replies after the stop summary was shown, or tells it
  to continue. A question resets neither: "what's running?" must not re-arm
  $930 of commitments or give every stalled pipeline five more rounds. Both
  counts show in one line wherever the orchestrator reports status. The
  owner's words were "reset after every manual action/message by me", and
  the second redirect settled "any message from the owner resets both".
  This is narrower. Both reviewers asked for it, and it is the owner's to
  confirm (Q37).
- *The day's spend on decision calls* keeps its own limit
  (`manager.dailyBudgetUsd`), which is exact because every headless call
  reports its cost. Today's default of $20 (`bin/lib/manager-config.ts:15`)
  was set when the executive made one call per plan. With a debate
  expected, one contested pause can take five calls, which is up to $15 at
  the $3 limit per call. The proposed default is $60 per repo, to be set
  from the first week's record of what a call costs (Q29).

Where the counts live: nowhere new. Both are derived from the repo's
decision log and the record of what the owner typed, the way the
executive's challenge round is derived today
(`bin/lib/exec-review-record.ts:37`). The per-pause count is keyed by
pipeline and decision point, not by the time the pipeline entered its
phase: a redirect at plan approval sends the pipeline back to planning, and
it re-enters the pause with a new entry time (`bin/lib/state.ts:1246`), so
a count keyed on that time would start again after every redirect and never
bind (Q31). The executive's fixed limit of four challenge rounds
(`bin/lib/exec-review-envelope.ts:56`) is replaced by the per-pause limit.
There is no separate limit on the window's own session. Consequences: one
contested pipeline cannot stop the rest; the owner's number is honoured per
agent; and money is bounded by the count that actually commits it.

**D5. It merges by releasing a hold, and it audits the test steps first.**
Context: the owner requires that it can merge; the merge guard refuses any
unticked step and must keep doing so. The owner accepted, for now, that
merging is a check, and added: "often pipeline PRs have unticked boxes that
could very well be automated and should be driven by the agent, not by me."
Flow's own rule already says so: a step whose only unmet preconditions are
local and reversible is runnable, not manual
(`references/output-style.md:154`). Decision: pipelines it drives run with
auto-merge off (`manager.gateEveryMerge`, on by default; Q36). At the gate
a check with no model reads the unticked steps, CI, the changed files
against the one-way path list (built-in: migrations, infrastructure,
workflow files; plus the repo's own list) and the plan's commands against
the one-way word list. Then one decision call judges deviations and fit,
and classifies every unticked step:

- *It needs the owner:* a subjective judgment, an external or production
  resource, a one-way action. A step labelled `SUBJECTIVE:` or `DECISION:`
  is always in this class, decided with no model, because those labels mark
  what an agent must not tick. If the decision thinks such a label is
  wrong it says so to the owner; it does not send the step back.
- *It is runnable:* its only unmet preconditions are local and reversible.
  It goes back to the pipeline in one message that names the steps. A step
  it cannot run comes back with the reason and is then the owner's.

How a sent-back step is run. The pipeline uses the route a "run the
remaining tests" request takes at the gate today: the re-drive of its
test-step pass, which does not leave `gated` for `reviewing`
(`skills/pipeline/flow-pipeline/references/phases/step-09-gate.md:109`). No
new phase or transition is added. Entering `gated` has already reaped the
browser (line 51 of the same file), so the audit happens after teardown and
the re-drive brings the stack up again from the repo's manifest and runs a
browser step headless. The other choice, auditing before teardown, would
leave a browser and a dev server running for as long as the orchestrator
takes to wake, which flow's rule against leftover resources forbids. One
limit follows: the pipeline has already re-driven its un-run `Browser:`
checks once by itself before it reaches `gated` (line 52), so a `Browser:`
step still open there is not sent back a second time. It comes to the
owner with what that re-drive recorded.

A step ticked after a send-back needs its evidence. The gate check, with no
model, compares the steps named in the send-back with what the pipeline
attached; a step that is now ticked with nothing attached blocks the
release again and is reported as a claim with no evidence. That closes the
case of a pipeline sent back to "run" what is really a judgment of taste.

The orchestrator never ticks a step, and it has no command that edits a
PR's checkboxes. This is where gate work moves off the owner: what reaches
the owner is what only the owner can judge. On an approve with no step
unticked, a release command turns auto-merge back on for that pipeline, and
the `merge` message makes the pipeline run its own gate and merge step
again. The merge guard's conditions are unchanged.

When the owner is needed, the owner gets one message and answers once, in
the orchestrator's window. If the box is ticked by then, the normal release
runs. If it is not, merging past it is the merge guard's existing override,
and whether the owner's line allows it is checked in code, not read by a
model: a pipeline deciding whether a carried line means "merge" is the
failure the guard was built to close (`bin/flow-merge-guard.ts:5`). The
guard's record mode gains one way in besides the form: the id of an owner
line. It accepts that id only when the line was typed after the escalation
was shown, has no question mark and no negation, and names that PR or
answers the only open escalation (the matcher in D2). A conditional reply
("merge it after you fix the label") is a redirect, not an override. The
comment the guard already posts quotes the line.

`f4` records, from its first day, which steps were open, how each was
classified, and how each ended (run and ticked by the pipeline, ticked by
the owner, released as it was, redirected). When the orchestrator is
stopped or its waiter's heartbeat is stale, each PR it holds announces
itself as gated and waits for the owner. Consequences: the pipeline still
merges its own PR and does its own cleanup; the orchestrator never merges
past an unticked step by itself; there is one new, named way for the owner
to confirm an override, checked by the guard (Q27); and the audit can only
add to what an agent runs. It cannot tick or remove a step, so relabelling
a functional check as subjective to get a merge is not reachable through
it. What it costs: a fully ticked, green PR with no one-way path merges by
itself today, and under this decision it waits for a wake and a call, and
does not merge at all while the orchestrator is down. The owner chose that.
The alternative is that such a PR merges as today and the fit check runs
afterwards, with a revert as the remedy (Q36).

**D6. Epics are a mode.** Context: a sequencer window and a driver session
per epic today. Decision: the sequencer's launch guard becomes one command,
`flow epic next <slug>`, that makes a single pass with no model and prints a
verdict per ready feature; `flow epic launch` runs the same guard for its
feature. The orchestrator calls both, passes launch context itself, attaches
pipelines to nodes with `flow epic bind`, and updates the board. The
sequencer loop and its window are deleted. The executive's wave review
becomes the epic kind of decision call: after a feature merges it reads the
merged PR descriptions against the design and returns continue, propose a
plan change (D7) or escalate; its reorder of launches is dropped.
A hold stops wasted work. Holding a PR at the gate (D5) does not stop a
sibling that is still building, and a pivot may drop what it builds: a full
run, about $46 at the median, spent for nothing. So for a pipeline that is
still running, a hold is also a typed message, `hold`. The pipeline that
receives a current, logged `hold` stops at its next pause: it finishes the
step it is in, records that it is waiting, and ends its turn. Its PR stays
open and its worktree stays. A logged `resume`, or a `redirect` once the
pivot has merged, continues it from that point. No new phase is added:
flow already has a pause that a pipeline can re-enter its steps from,
`needs-human`, with the step it left recorded in its phase log
(`pausedPhase`, `bin/lib/state.ts:1203`), and the stop guard already lets a
turn end there. Not verified here: how soon a session that is in the
middle of a long turn reads a message sent to it. `f5`'s plan has to
measure that, and until it has, "its next pause" is the promise, not "at
once" (Q39). Consequences: one launcher, so launch context needs no
separate store; a model chooses when to launch, a command decides whether
it is safe; a held sibling costs what it has spent so far and no more.

**D7. An epic's plan changes through a reviewed PR the orchestrator may
merge.** Context: epics change midway, and a hand-merged amend PR has been
open since September. Decision: a helper opens the change from a temporary
worktree, runs the validators and the same cross-model review a new design
gets, and merges only a PR that touches the epic's files alone, with nothing
left for the owner in the review and no unticked owner question. Work the
orchestrator invented is written as an unticked owner question, so the same
box parser that guards feature merges blocks the self-merge. The one-way
word list and path list are run directly over every added or changed line of
the epic's files, and the helper refuses when it scanned nothing: the plan
screen as written reads only a plan's task contracts and test steps, which a
manifest does not have. It holds siblings a change invalidates, and cancels
one only when the merged change removed its node or the owner said so. The
per-epic driver skill is deleted here. Consequences: a second, narrow
exemption to "never merges", written into the contract by name.

**D8. One follow-up ledger per repo.** Context: `flow done` deletes unticked
candidates and unfiled untracked items. Decision: a capture step with no
model at the merge step and at `flow done`; a decision call gives each entry
one outcome. Read-only production checks run only from a list the repo
commits. Consequences: a new named site that may file issues; the unfinished
`f6-followup-routing` is absorbed.

**D9. Its memory is on disk, and no decision depends on the window.**
Context: a model-written checkpoint drops conditions over several clears,
and the last draft needed a context pause, a status-line script and three
unverified facts about Claude Code to keep one session usable. Decision:
standing instructions, holds and open escalations are records under the
repo's manager home, each holding the owner's typed words copied from the
record of what the owner typed; the model never rewrites them. Every
decision packet reads them from disk. After a clear the existing
session-start hook resumes the window, as it does for the manager today by
typing the resume line into the manager's own window
(`bin/flow-session-start-hook.ts:34`), and the resume prints the records,
each once, in place of today's model-written note. There is no context
threshold, no status-line script, and no pause that waits for the owner to
type `/clear`. Consequences: a compaction or a crash of the window cannot
lose a standing instruction or change a decision, and the owner may clear
the window at any time. What the owner says in passing reaches the next
decision without the window doing anything: the hook that records every
line the owner types runs before the window sees it, every packet includes
the lines typed since the last decision, and the helper refuses to decide
while an owner turn is newer than the window's last state sync. The skill
still records a standing instruction before it acts on it, so that it
outlives the lines around it.

**D10. Learning is a log first.** Context: corrections are lost today.
Decision: an append-only log under `~/.flow/`, read as guidance by every
decision while entries are unhandled, raised in every status table and at
three moments, and turned into a charter line or a drafted flow issue only
on the owner's yes. Consequences: flow's machinery never changes because of
a learning.

**D11. Three fixes from the earlier draft are kept, as one pipeline.**
Context: they are independent of the orchestrator and fix recorded defects.
Decision: an approved plan continues without a second reply; a standing
instruction shows once in a restored history; every pipeline that starts
waiting is announced once and listed, with the wait measured. Consequences:
the earlier draft's pause-side record of agreed changes is dropped, because
conditions now travel inside the approval itself.

**D12. A key for what the owner would reasonably change, a constant for the
rest.** Context: the owner wants settings for what is reasonably
configurable, and the product brief warns against keys nothing reads.
Decision: eight keys, each with a default and one row in
`docs/configuration.md`, added by the feature that first reads it.

| Key | Default | Read by |
| --- | --- | --- |
| `manager.maxExchangesPerPause` | 5 | the send guard, from `f2` |
| `manager.maxCommitments` | 20 | the send guard, from `f2` |
| `manager.dailyBudgetUsd` (exists) | $20 today; $60 per repo proposed (Q29) | the decision helper, from `f2` |
| `manager.parkedAfterDays` | 7 | the decision helper, from `f2` |
| `models.manager`, `efforts.manager` (exist) | opus, high | the decision call, from `f2` |
| `manager.gateEveryMerge` | on (Q36) | the launch and the gate, from `f4` |
| `manager.secondOpinion` | `shadow` (Q35) | the gate decision, from `f4` |

Constants in code, not keys: the median cost of a run used in the stop
summary ($46.42), the heartbeat age at which the orchestrator counts as
unavailable (1,800 seconds, twice the waiter's heartbeat), the per-call
limits ($3, 25 turns, 8 minutes), the size at which a packet moves
documents out to files, and the number of unhandled learnings at which the
orchestrator raises them (5, in `f9`). There is no decision-mode key (D3), no default-mode
key (the `--watch` flag is the one way to say it) and no recurrence
threshold (D13). A constant becomes a key when the owner asks to change
it.

**D13. It looks for pipeline errors at every pause.** Context: the owner
wants "the manager being aware of the possibility of pipelines making
errors and using its own judgment to look for them and potentially correct
them or raise them to me". The field record has one that only the driver
caught: a condition agreed at the plan pause and missing from the PR at the
gate. Decision: every decision prompt carries a short list of error types
to look for, at the level of product and process and never code:

- a mis-gated step: left for the owner when an agent could run it;
- a deviation from the plan that the PR's `## Deviations from plan` does
  not declare;
- a condition agreed at an earlier pause that the plan or the PR does not
  carry;
- a claim with no evidence: a ticked step with nothing attached, a
  "verified" with no output;
- an open question answered by a guess: a low-confidence answer on
  something the user will see, treated as settled.

The verdict names each error with its type, and the helper logs it. The
fix is a redirect when it is clear and reversible: it can be said in one
sentence, it changes no scope, and it is undone by reverting a commit or
editing the PR's text. Anything else is raised to the owner with a
recommendation. A redirect for an error counts as one exchange. Errors are
logged by type and nothing counts them: when the owner says "review
learnings" (`f9`), the logged errors are grouped by type beside the
owner's corrections, and a type that keeps showing up is proposed as a
change to the flow skill that should have prevented it. Nothing in flow
changes before the owner's yes. A counter that raises such a proposal by
itself is a candidate follow-up (section 3.11); it is premature before any
error has been logged. Consequences: no extra call, because the look is
part of a decision already being made; a false alarm costs the pipeline
one reply. The plan and interview kinds carry the list from `f2`, the gate
kind from `f4`.

**D14. A second model watches the gate; it does not gate anything yet.**
Context: the owner asked whether there is "a place where we should add a
second model for diverse opinions", using the Gemini models flow already
reaches through agy. The last draft made Gemini's read a condition of a
release and of acting on an unsure verdict. Both reviewers of that draft
objected, on four grounds: a merge that passed the path screen is undone by
a revert, and it would wait 5 to 14 minutes; the check gave way exactly
when agy was down; letting Gemini's agreement turn a medium-confidence
approval into an action weakened the confidence bar; and plans and PRs
already get a read by another model. Decision: `f4` adds a shadow read at
the gate. When the gate decision starts its Claude call, the helper also
hands the same packet file to Gemini through `flow-delegate`. The result
is logged beside the first verdict: whether the two agreed, and on a
disagreement what Gemini named. Nothing waits for it and nothing is
blocked or released on it. One key, `manager.secondOpinion`: `off`,
`shadow` (the default), or `gate`, in which a release needs both to
approve and a disagreement comes to the owner with both positions. The
owner turns `gate` on if the record shows the second read catching
something. An approval at medium confidence comes to the owner as before,
and a stalled debate comes to the owner with two positions, not three.
Reused: `review.gemini` as the opt-in, `delegate.models.planReview` as the
model, and the plan review's time bound. Consequences: no merge is delayed;
each gate decision uses subscription quota; the packet, which holds the
charter and the owner's standing instructions, goes to Google under the
opt-in the owner already gave for plans and PRs. Detail in section 3.19;
the owner has not confirmed any of it (Q35).

### 3.15 What is deleted, and the net change in size

Kept as a record only, in `design-history.md`. The owner said "i'm not
concerned about size", so nothing in this design is argued from line
counts. In short: the grant, ruling, proposal and handle machinery, the
sequencer loop and the per-epic driver skill are deleted (about 2,700 to
3,600 lines of source by the last estimate); the executive's packet
builder, checks and judge are kept; and the owner-words matcher is now
kept too, because the merge guard and the pre-send check use it (D2).

### 3.16 The first version, and the order of the rest

**The first version that delivers the goal: `f2` then `f4`.** The goal says
it "merges what it approves", and `f4` is what merges. They are built one
after the other, with `f1` beside them.

**What `f2` alone gives.** After `f2`,
`flow manage "drive the open pipelines"` in one repo approves and redirects
plans and answers interviews from the owner's seat, each by a fresh call,
with the mechanical checks, the pre-send check, the two limits, the look
for pipeline errors and the owner's standing instructions on disk. Merging
and epics still work as today: a clean PR merges unseen, and a gated one
waits for the owner in its own window. That is usable, and it is not yet
the goal.

**The trial: `f2` and `f4` on one repo, before `f5` is launched.** It tests
plan approvals, the gate check, the audit of test steps, the hold, and how
often a PR still comes to the owner (Q26). It reads three records the
helpers keep from their first day:

- for every decision, the packet's size, the call's cost, the time to a
  verdict, whether a verdict came back, and whether it was later reversed;
- for every gated PR, how each open step was classified and how it ended;
- for every gate decision, whether the second model agreed (Q35).

**Then, in the order the dependencies allow:**

1. `f4` merging at the gate and `f9` learning. Both need only `f2`.
2. `f3` deleting grants and rulings. It can run any time after `f2`;
   nothing waits on it.
3. `f5` epics as a mode, then `f6` epic changes through reviewed PRs. These
   are the owner's largest pain and need `f4`'s hold.
4. `f7` follow-ups, last, because folding one into an epic needs `f6`.

There is no `f8`. Its standing records moved into `f2`, because the
decision packet reads them, and its context pause, status-line script and
session spend limit are not needed once no decision depends on the window.
Ids are kept from the nine-feature version so the review record stays
readable.

There is no owner wait node. No decision is left that must be taken before a
feature can start; every open question has a recommended default.

### 3.17 The window, the fresh agent, and how they interact

Two agents, in the owner's terms. The **window** is the root agent: the one
Claude Code session per repo that the owner talks to. The **fresh agent** is
a headless call that the window's helper starts for one judgment.

**What the window does.**

- It talks with the owner.
- It writes the owner's standing instructions and holds to disk, word for
  word, before it acts on them.
- It arms the waiter and goes idle. No model runs while nothing changes.
- On a wake it reads the cheap state (which pipelines changed, and each
  one's phase, last pause message and PR description), runs the decision
  helper for each pause, and reads the verdict and its reasons. Then it
  sends the prepared message through the pre-send check, or holds, or
  escalates to the owner.
- It runs the deterministic commands itself: launch what is ready, hold,
  release.
- It passes on the owner's own decisions, word for word.

It does not compose an approve, a redirect or an answer. The routine wake
is one helper command with no reasoning in it, which is deliberate: what
runs that command can be changed later without touching the helper (Q38).

**What the fresh agent does.** It is called once per judgment:

- a plan pause;
- an interview or a clarification;
- each reply in a debate with a pipeline;
- the gate;
- a proposed epic change, or a new pipeline;
- a batch of follow-ups.

Its lifetime is one judgment. It starts, reads the packet and any record it
chooses to read, writes one verdict file and exits. It keeps no memory. The
next exchange in the same debate is a new agent, which receives the whole
thread so far: every message sent to that pipeline at that pause and every
reply, word for word.

**How they interact: through files only.**

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant Win as Window (root agent)
  participant Help as Decision helper (no model)
  participant Disk as Files on disk
  participant Fresh as Fresh agent (one judgment)
  participant Pipe as Pipeline's agent

  You->>Disk: every line you type is recorded before the window sees it
  Pipe-->>Win: the waiter wakes the window - a pipeline paused
  Win->>Help: decide this pause
  Help->>Disk: refuse if a line of yours is newer than the last sync
  Help->>Disk: run the mechanical checks, write the packet file
  Help->>Fresh: start, with the packet
  Fresh->>Disk: read the packet, and any record it wants
  Fresh->>Disk: write one verdict file, then exit
  Help->>Disk: check the verdict, log it, write the message to send
  Help-->>Win: the verdict and its reasons
  alt the verdict settles it
    Win->>Pipe: the prepared message, through the pre-send check
    Pipe->>Disk: its reply, in its own words
  else unsettled, or the window would rather not act
    Win->>You: one recommendation
    You->>Win: your word, which overrides anything
  end
```

There is no live conversation between the two. The owner asked whether
there is an argument for one, and whether it would defeat the purpose.
There is an argument: the window may know something the packet lacks. A
conversation is the wrong way to deliver it, for three reasons.

1. The window's answers would come from its recall of a long conversation.
   That is the weakness the fresh call exists to avoid.
2. The decision could not be replayed. A packet and a verdict are files; a
   conversation is not.
3. It needs a channel between a one-shot process and an interactive
   session, which flow does not have.

**How a fact the window knows reaches the judge.** The owner asked whether
the window should ever be able to turn a refusal into an approval. The
case for it is real: the owner said something a minute ago, or another
pipeline just reported a fact, and the fresh agent refused without knowing
it. The last draft answered with a "re-ask": the window could add one
labelled note to the packet and call again. That channel is cut, because
it is not needed. Every line the owner types is recorded and is in the
next packet. A pipeline's reply is on disk in its own words. Every file is
one read away. So the window holds nothing the judge cannot read.

- The window cannot turn a refusal into an approval.
- It cannot add text to a packet. To add a fact, the fact goes on disk, as
  a standing instruction or as a line the owner types, and the next
  decision reads it.
- When the fresh agent lacks a fact about the code it asks the pipeline,
  which is a verdict (`ask`), and reads files itself. There is no "need
  more information" round trip to the window.
- The window may always hold a verdict and escalate. It can be more
  cautious than the verdict and never less.
- The owner's own word overrides anything.
- Neither agent can override the mechanical checks.

This is simpler than what the supervisor described to the owner in the
second redirect, where the re-ask was "the one way the window can change a
verdict". What the owner was asking for, that a refusal made in ignorance
can be corrected, still holds: the correction is the next decision, made
with the fact on disk.

| | Give an approval | Hold or escalate | Get past a failed mechanical check |
| --- | --- | --- | --- |
| The fresh agent's verdict | Yes, at high confidence, on a reversible change | Yes | No |
| The window | No | Always | No |
| A line the owner typed | Yes | Yes | The one-way screens, when typed after the escalation was shown. The merge guard only through the override it already records, and only when the guard's own check accepts the line (D5) |

**If the window should judge one day.** One reader is built. The helper
writes a packet file and expects a verdict file, and nothing after that
knows who wrote it. Having the window read the packet and write the verdict
is one more reader behind the same two files. That is how the owner's
condition, "somewhat easily modify it", is met without shipping a second
mode.

### 3.18 The one-way screens, by example

Two screens with no model stand in front of anything that cannot be undone
with a revert. A hit on either sends the decision to the owner.

The word check reads commands, not prose. Today it reads whole lines of a
plan's task contracts and test steps (`checkOneWay`,
`bin/lib/exec-review-preconditions.ts:291`), so a sentence that mentions a
subscription page stops a plan. From `f2` it reads only what a plan will
run: command lines and code spans in those same places. A match anywhere
else is logged and stops nothing. The owner agreed to "start strict"; both
reviewers pointed out that strict matching of prose escalates two-way
doors, which is not what "escalate one-way doors" asks for.

The path check stays strict. It reads the paths a plan names at approval
and the files a PR changes at the gate. A migration applied to production
is not undone by reverting the PR, and the owner's rule is that production
writes come to him. Telling a destructive migration from an additive one
is a candidate follow-up, not part of this.

Four PRs show what that means.

| The PR | Word check on the plan | Path check | What happens | What the log keeps |
| --- | --- | --- | --- | --- |
| A copy edit to a settings page. One test step reads "open the subscription page and check the heading" | No stop. "subscription" is on the list (line 61 of the same file), but here it is prose | No hit | The plan is approved without you | The pattern and the line, marked as a match in prose |
| A change to flow's merge step. One test step runs `gh pr merge` on a blocked PR and expects a refusal | A stop. The command is in a code span, and the check cannot tell that the step expects it to fail | No hit | The plan comes to you with "stopped by `gh pr merge` in test step 3; I would approve". You say "yes", and the gate does not stop on that line again | The pattern, the line, and that you approved it unchanged |
| A PR that adds a file under `supabase/migrations/`. Its plan says only "add a column to the reports table" | No hit | A hit at the gate: a changed file is under a migrations path | The plan is approved without you. At the gate the PR comes to you, because in a repo that applies migrations on merge, merging it changes the production database | The path |
| A backend refactor. Handlers are reorganised, every test step is ticked, CI is green | No hit | No hit | The decision checks fit and releases it, and the pipeline merges its own PR. You see it in the status table | Nothing |

After two weeks the log holds, for each pattern and each path, how often it
stopped a decision, how often the owner approved it unchanged, and how
often a pattern matched only in prose. The orchestrator shows that tally
once. A pattern that was a false alarm every time goes on the repo's
committed list of patterns to ignore, with a reason beside it, and stops
nothing in that repo from then on. Paths are narrowed the same way and
only from that record. The built-in lists do not change, so narrowing one
repo never loosens another.

### 3.19 A second model, watching the gate

The owner asked: "Is there an argument or a place where we should add a
second model for diverse opinions?" This section is the supervisor's
answer as revised by the review. The owner has not confirmed it (Q35).

**What another model already reads.**

- Every plan. The mechanical checks refuse an approval unless a review by
  a model that is not Claude is present and current (D3, section 3.10).
- Every PR, when the owner has opted in: PR review has a Gemini lens
  (`bin/flow-gemini-lens.ts`, behind `review.gemini`).
- Every change to an epic's plan, which goes through a reviewed PR (D7).

**The gap, and how large it is.** The orchestrator's own judgments are a
Claude call judging plans and PRs that Claude pipelines wrote. One study
found that an LLM evaluator "scores its own outputs higher than others'"
while human raters judged them equal (Panickssery et al., arXiv
2404.13076). That is measured for a model judging its own text; it does
not show the same for two models from one vendor. The gate's fit check is
the one judgment with no read by another model in front of it. But the
gap is smaller than the last draft made it. A merge that has passed the
path screen is undone by a revert. And a second vendor's model is less
independent than "a second opinion" suggests: another study reports that
"LLM-as-a-judge scores favor models similar to the judge" and that "model
mistakes are becoming more similar with increasing capabilities" (Goel et
al., arXiv 2502.04313). So agreement between the two is weaker evidence
than it looks, and the cost of waiting for it is certain.

**What is built: a shadow read at the gate.**

1. When the gate decision starts its Claude call, the helper hands the
   same packet file to Gemini through `flow-delegate`. The two run side by
   side.
2. The Claude verdict is acted on as if there were no second read. Nothing
   waits for Gemini.
3. When Gemini's verdict arrives it is checked against the same schema and
   logged beside the first: agree or disagree, and on a disagreement the
   issue it named and the reference it gave.
4. If Gemini cannot be reached, times out or returns something the schema
   rejects, that is logged and nothing else happens.

The status table shows how many gate decisions the two disagreed on. It
runs nowhere else: not on a plan (which has its own review), not on an
unsure verdict, not on a stalled debate, not on any exchange of a debate.

**The setting.** One new key, `manager.secondOpinion`:

- `off`: no second read.
- `shadow` (the default): the above.
- `gate`: a release needs both to approve. A disagreement that names a
  concrete issue with a reference that resolves comes to the owner with
  both positions. If Gemini cannot be reached the release is tried again
  on the next wake and then comes to the owner; it is never released
  silently on one verdict, because a gate that gives way when its checker
  is down is not a gate. Gemini alone never approves anything.

The owner turns `gate` on if the shadow record shows the second read
catching something the first missed. Everything else is reused:

| Need | What is reused | Why not a new key |
| --- | --- | --- |
| The owner's consent to send work to Gemini | `review.gemini`, strictly `true` (`isPlanReviewEnabled`, `bin/flow-plan-review.ts:354`). It is `true` on this machine | It already gates the plan review and the PR lens. With it off the second read is off, whatever the new key says |
| Which model | `delegate.models.planReview` (`bin/lib/delegate-models.ts:59`) | The same job: one Gemini read of a plan-sized packet. If it resolves to a Claude model the read is skipped with a note, because a second Claude is not a second opinion |
| How long to wait | The plan review's bound, `REVIEWER_1_TIMEOUT`, 15 minutes (`bin/flow-plan-review.ts:193`), passed explicitly | `flow-delegate`'s own default is 5 minutes (`bin/flow-delegate.ts:134`) and has cut long runs short before |
| The call | `flow-delegate` with the packet as its prompt file, the verdict schema, and read access to the decision's folder and the pipeline's worktree; its guard and cool-down for agy | No new plumbing: the contract of D3 is a file in and a file out |
| Running a long call without blocking | The detach recipe that `bin/long-delegate-calls-lint.test.ts` enforces | A 15-minute call outlasts one tool call's 10-minute limit, and in `shadow` nothing waits for it at all |

`review.planReviewClaudeFallback` is not reused. It re-runs a reviewer on
Claude when agy fails, and a Claude stand-in here would be the first
reader again.

**What it costs, plainly.** agy runs on the owner's subscription, so a
read costs quota, not dollars, and it does not count against the day's
dollar limit. In `shadow` it costs no time: no merge waits. Gemini runs on
documents this size have taken 5 to 14 minutes on this machine; the two on
record for this design took 13.5 and 14.5 minutes, each writing a long
document. A verdict is short, but no verdict read has been timed, so `f4`
logs how long each one takes; that number is what `gate` would add to
every merge. The packet holds the charter, the owner's standing
instructions and the thread, and all of it goes to Google; `review.gemini`
already sends plans and diffs there.

**Where it is built: `f4`.** The gate is where the gap is, and the gate is
`f4`. `f2` is the first version and already the feature most likely to
need splitting (Plan risks). In `shadow` the read is small: one detached
call and one log field (Fork 8).

## 4. Feature decomposition

Eight features, no wait node. Roots are `f1` and `f2`, which run in parallel.
The first version that delivers the goal is `f2` then `f4`. There is no
`f8` (section 3.16). Each feature
after `f2` adds its own reference file under
`skills/pipeline/flow-manage/references/`, its own section of the decision
prompt and, where it adds commands, its own `flow-manager-ctl` module, so
features that run side by side collide on one line of an index, not on
shared prose.

### f1-three-fixes · An approved plan starts building without a second reply, a restored history shows each standing instruction once, and every waiting pipeline is announced and listed — **[root]**

Hides D11. Produces nothing later features consume. Earns its run: three
recorded defects that hold whether or not an orchestrator is running, one of
them a reply the owner types on every pipeline.

### f2-orchestrator-drives · `flow manage "<what to drive>"` starts one orchestrator for the repo: a thin window the owner talks to, and one decision helper, a fresh model call per judgment, that approves, redirects and answers each paused pipeline from the owner's seat — **[MVP · walking-skeleton root]**

Hides D1, D2, D3, D4 and D9, and the plan and interview half of D13.
Produces the per-repo manager home, the decision helper reshaped from the
headless executive (a packet file in, a verdict file out, one reader), the
record it keeps of every decision's size, cost and outcome, the typed and
stamped message format, the thread record, the pre-send check with the two
limits and their reset rules, the one-way screens (commands for words,
strict for paths) with the repo's ignore list, the standing records, the
record of what the owner typed and the matcher that says which escalation
a line answers, the write denies on the decision log, the error types in
the decision log, and the rewritten skill with its references directory.
Everything else hangs off these. It removes every caller of the old grant
path, so there is one decider from the day it merges. Takes issues #1096
and #1007 and the brief's heading fix with it.

### f3-retire-rulings · Grants, rulings and the answer relay are deleted

Hides the removal half of D2. Consumes `f2`'s rewritten pipeline message
reference and decision helper, after which nothing reads a grant or
verifies a ruling. A deletion-only PR, kept apart from `f2` so the review
of the new decider is a review of the new decider and nothing else. The
decision call is not deleted, and neither is the owner-words matcher,
which `f2` and `f4` use.

### f4-merge-at-gate · A driven pipeline's PR waits at the gate; the orchestrator sends back any test step an agent could run, merges after a fit check when nothing needs the owner, and the owner releases the rest with one reply

Hides D5, D14 and the gate half of D13. Consumes `f2`'s decision helper (it
adds the gate kind and the shadow read), message format (it adds `merge`
and the send-back at the gate), thread record, one-way path matcher, and
the record of what the owner typed with its matcher. Produces the hold and
release commands, the merge guard's check of an owner line, and the record
of how each open step ended. Earns its own review: it is the change to "no
supervisor merges". What it delivers, plainly: a PR whose steps are all
ticked merges without the owner, checked for fit first, and so later than
it does today (Q36); an unticked step that an agent could run goes back to
the pipeline to run and tick with evidence; and only a step that truly
needs the owner comes to the owner, in one message and for one reply. The
orchestrator ticks nothing. A second model reads each gate packet beside
the Claude call and its verdict is logged; it blocks nothing (section
3.19, Q35).

### f5-epic-mode · The orchestrator runs epics: it launches what is ready, notices new work, and takes over epics already under way; the sequencer window is gone

Hides D6. Consumes `f4`'s hold (to hold siblings) and `f2`'s wake loop and
decision helper (it adds the epic kind, reusing the wave review). Produces
`flow epic next`, the epic reference, and the `hold` and `resume` messages
that stop a running pipeline at its next pause and continue it. Takes issues #1028 and #1029 with
it.

### f6-epic-pivots · An epic's plan changes midway through a reviewed PR the orchestrator opens, and merges itself when the review leaves nothing for the owner; `flow epic run` is gone

Hides D7. Consumes `f5`'s epic reference, `flow epic next`, adoption and
the `hold` message (to stop siblings a change invalidates), which must
exist before the per-epic driver skill is removed. Produces the epic change
helper.

### f7-followups · Loose ends after a merge land in one ledger per repo; the orchestrator vets, bundles, files, folds or drops each one, and runs the read-only production checks the repo declares

Hides D8. Consumes `f6`'s epic change helper (to fold a follow-up into an
epic). Absorbs the capture half of the unfinished `f6-followup-routing`.

### f9-learning · The owner's corrections are kept in a durable log, guide every decision while they wait, and become a charter line or a drafted flow issue only on the owner's yes

Hides D10 and the review half of D13. Consumes `f2`'s status table, record
of what the owner typed, decision packet (unhandled entries are one more
packet section) and the error types in the decision log ("review
learnings" groups them by type beside the owner's corrections).

## 5. Dependency DAG

```mermaid
graph TD
  f1[f1-three-fixes]
  f2[f2-orchestrator-drives]
  f3[f3-retire-rulings]
  f4[f4-merge-at-gate]
  f5[f5-epic-mode]
  f6[f6-epic-pivots]
  f7[f7-followups]
  f9[f9-learning]
  f2 --> f3
  f2 --> f4
  f4 --> f5
  f5 --> f6
  f6 --> f7
  f2 --> f9
```

## 6. Open Questions

Three groups. First, the questions that need the owner's word, the most
consequential first. Several of them exist because the cross-model review
changed something the supervisor had recommended to the owner, or something
the owner had settled; each says so. Then the questions carried from
earlier rounds, each with a recommended default that stands unless the
owner says otherwise. Last, the closed questions, kept so that references
elsewhere still resolve. Numbers are unchanged; Q36 to Q43 are new in this
revision.

**Needs the owner.**

- **Q35. A second model on the orchestrator's own judgments.** You asked whether Gemini, through agy, should give a second opinion anywhere here. The supervisor first recommended that Gemini's read be a condition of releasing a merge and of acting on an unsure verdict. Both reviewers objected: a merge that passed the path screen is undone by a revert and would wait 5 to 14 minutes; the check gave way exactly when agy was down; Gemini's agreement would have weakened the confidence bar; and plans and PRs already get a read by another model. You have confirmed neither version. **Recommended:** `manager.secondOpinion` with three values, defaulting to `shadow`, built in `f4`: at the gate Gemini reads the same packet beside the Claude call, agreement and disagreement are logged, and nothing is blocked, delayed or released on it; `off` turns it off; `gate` makes a disagreement stop a release, and you turn that on if the record shows the second read catching something; the unsure and stalled-debate triggers and the `always` value are cut; `review.gemini`, `delegate.models.planReview` and the plan review's 15-minute bound are reused — the record is what would justify a gate, and it costs no waiting to collect. [confidence: medium] [anchor: bin/flow-plan-review.ts:354]
  - **Stakes:** both — in `shadow` each gate decision uses subscription quota, and the charter, your standing instructions and each thread go to Google, where today only plans and diffs do; nothing else changes. `off` costs nothing and learns nothing. `gate` adds the read's time to every merge and one reply from you for each disagreement.
- **Q37. What resets the two limits?** Your words in the first redirect were "reset after every manual action/message by me", and the second redirect settled "any message from the owner resets both". Both reviewers pointed at what that does: typing "what's running?" re-arms about $930 of commitments and gives every stalled pipeline five more exchanges. **Recommended:** narrower than your words. A pipeline's exchange count resets when that pipeline moves past the pause, or when your message names that pipeline or answers its escalation. The commitment count resets when you reply after the stop summary was shown, or tell it to continue. A question (a line with a question mark) resets neither. Both counts show in one line with every status report, so you always see where they stand — a limit that a status question clears is not a limit. [confidence: medium] [anchor: bin/lib/manager-owner-words.ts:98]
  - **Stakes:** both — as you said it, any word from you keeps it going, which is the least friction and also means the limits bind only when you are fully away. As recommended, you may find it stopped at 20 after you have been talking to it all afternoon, and one "continue" clears that.
- **Q36. Does every merge wait for the orchestrator, or does a clean PR merge first and get checked afterwards?** You chose auto-merge off for driven pipelines, so that it "merges what it approves". Both reviewers named the cost: a PR with every step ticked, green CI and no one-way path merges by itself today, in no time and for nothing; under `f4` it waits for a wake and a decision call, and does not merge at all while the orchestrator is down. The alternative: such a PR merges as today, the fit check runs afterwards, and the remedy for a bad fit is a revert; PRs with an unticked step or a one-way path are still held. **Recommended:** keep your choice as the default, as one key (`manager.gateEveryMerge`, on); let the trial's record of how often the gate's fit check found anything decide whether to turn it off — the supervisor notes that in the consumer repo every merge deploys (not re-read for this revision), so there a merge is live before any after-the-fact check could object. [confidence: medium] [anchor: skills/pipeline/flow-pipeline/references/phases/step-09-gate.md:51]
  - **Stakes:** both — on, clean PRs merge minutes later than today and wait on the orchestrator being alive; off, a PR that passes its tests but fits the product badly ships before anyone has looked, and in a repo that deploys on merge that means users see it.
- **Q38. Should the waiter run the routine decisions itself, and wake the window only when something needs you?** One reviewer proposed replacing the window with a process that has no model, plus a chat opened on demand. That is overridden: you asked for one thing to talk to in plain words that also reports and escalates, and the earlier manager with no judgment of its own is what this epic replaces. One part is taken: the routine wake is a single helper command with no reasoning in it. Today the design has the window run that command on every wake, which spends the window's tokens to start a helper and pass on its result. **Recommended:** build it as designed, with the window running the command; after the trial, if the record shows most wakes need nothing from you, let the waiter run the command itself and wake the window only for an escalation, a limit or a failure — nothing has to be rebuilt to make that change, and the trial shows whether it is worth making. [confidence: low] [anchor: weighing: effort — the helper is the same either way, and only who starts it changes]
  - **Stakes:** both — with the window on every wake you can scroll back and see each decision as it was made, at a token cost per wake that grows with the window; with the waiter doing routine wakes the window stays small and silent, and you learn what it did from the status table and the log.
- **Q30. What may the gate audit send back, and what may the orchestrator correct without you?** The owner asked that it have "some authority in reviewing and correcting these mistakes" and use "its own judgment to look for them and potentially correct them or raise them to me". How far that authority goes was not put in words. Flow's rules fix two points: a step whose only unmet preconditions are local and reversible is runnable, not manual, and an agent "must never relabel" a functional check and a subjective one to change a merge outcome (`skills/pipeline/flow-pr-review/references/manual-test-rubric.md:74`). **Recommended:** send back only a step whose unmet preconditions are local and reversible; never a step labelled `SUBJECTIVE:` or `DECISION:`, an `After merge:` item, or anything that needs production, an external service or a one-way action; when it thinks a label is wrong, say so to the owner and leave the step alone; correct any other pipeline error by redirect only when the fix can be said in one sentence, changes no scope and is undone by a revert or an edit to the PR's text; raise everything else with a recommendation — this keeps every correction on the side of running more and declaring more, never ticking or dropping. [confidence: medium] [anchor: references/output-style.md:154]
  - **Stakes:** both — too narrow and steps an agent could have run keep landing on the owner, which is the pain the owner named; too wide and a pipeline told to "run" what is really a judgment of taste can tick it, and the PR merges with nobody having looked. The gate now blocks again when a step ticked after a send-back has no evidence attached (D5), which narrows that risk and does not remove it.
- **Q27. How does the owner release a PR that has an unticked step?** The owner's settled decision is that the orchestrator ticks nothing. With the audit (D5), what reaches the owner is a step that truly needs the owner. The review asked that the owner's part be one action on one surface, not a tick on GitHub followed by typing "ticked". The source supports the reply and not the tick: the merge guard already has a recorded override, which today needs a form answered in the pipeline's own window, while "ticking alone releases it" would need the waiter to poll every held PR's description on GitHub, and its only GitHub read today is a 15-minute check for PRs merged elsewhere. Both reviewers added a condition: whether a line means "merge" must not be left to the pipeline reading it. **Recommended:** the owner's reply in the orchestrator's window is accepted as that confirmation when the merge guard's own check passes: the line is identified by its id, was typed after the escalation was shown, has no question mark and no negation, and names that PR or answers the only open escalation; a conditional reply is a redirect; with two or more escalations open each is shown with its PR number; ticking the box and saying anything also works, because the release reads the PR again. [confidence: medium] [anchor: bin/lib/manager-owner-words.ts:82]
  - **Stakes:** both — it adds a second way to merge past an unticked step, on the path the merge guard was built to narrow; without it the owner ticks on GitHub and then types in a terminal for every such PR.
- **Q41. The word screen reads commands, not prose.** You agreed that the screens "start strict". Both reviewers showed what strict matching of prose does: a test step that mentions a subscription page stops a plan. **Recommended:** from `f2` the word screen stops a plan only on a match in a command it will run (a command line or a code span in a task contract or a test step) and logs a match in prose without stopping; the path screen stays strict, because a migration applied to production is not undone by a revert — strict on what is executed is still strict. [confidence: medium] [anchor: bin/lib/exec-review-preconditions.ts:291]
  - **Stakes:** user — a one-way command that a plan describes only in words and never writes as a command is logged, not stopped; and a test step that runs a merge command to check it is refused still comes to you until the repo's ignore list covers it.
- **Q43. What "nothing summarised" means for the packet.** The second redirect settled that the packet carries documents in full. Both reviewers showed that in a busy epic such a packet reaches the per-call limits, so no verdict comes back. **Recommended:** in full: the document being judged, the thread, your standing instructions and latest typed lines, the charter and the brief. As verbatim extracts chosen by code: each sibling's goal, scope boundary, touched paths and decisions, and the sections of the epic design that bear on the target, each with the full file one read away. No summary written by a model anywhere. On a call that hits a limit, one retry with the lowest-priority documents moved to named files. [confidence: medium] [anchor: bin/lib/exec-review-packet.ts:248]
  - **Stakes:** both — a conflict between siblings that shows only in a part of a plan the extract leaves out is caught only if the judge opens the file; with everything inline the judge sees it and some decisions never return a verdict.
- **Q42. One way of deciding is built, and nothing compares it with the other yet.** You accepted the fresh call "as long as the code is implmented in such a way that we can somewhat easily modify it" to the other option. The last draft shipped both readers, a key to switch and a replay of old pauses through both. Both reviewers would cut the second reader and the key; one would cut the replay and the other would keep it. **Recommended:** build one reader behind the packet-in, verdict-out contract, with a test that a stub's verdict takes the same path, so adding the window as a reader later touches nothing else; no mode key; no replay in `f2`; log every decision's size, cost, time and outcome from the first day and let the trial read it; take up a comparison only if the trial shows the fresh call missing conflicts between pipelines. [confidence: medium] [anchor: bin/lib/exec-review-plan.ts:379]
  - **Stakes:** both — your question about accuracy stays answered by published evidence and the trial's record, not by a measurement on flow; switching later is a small change, not a config edit.
- **Q40. The window cannot add a note to a packet.** In the second redirect the supervisor told you that a "re-ask" was the one way the window could change a verdict: add a labelled note and call again, once. One reviewer showed it is not needed once every line you type is in the next packet and every file is one read away. **Recommended:** cut it. The window may hold a verdict or escalate, and cannot turn a refusal into an approval. A fact reaches the judge by being on disk, as a standing instruction or a line you type, and the next decision reads it. There is no "need more information" round trip to the window. [confidence: medium] [anchor: bin/lib/manager-owner-words.ts:16]
  - **Stakes:** user — simpler than what you were told, with one channel fewer to reason about; a fact the window knows only from reading something on a wake does not reach the judge unless the judge reads the same thing.
- **Q29. The day's limit on decision calls.** Today it is $20 for the whole machine, set when the executive made one call per plan. With a debate expected, one contested pause can take five calls, up to $15 at the $3 limit per call. No decision call has reached a verdict in the field, so what one really costs is unknown. **Recommended:** $60 a day per repo as the default, with the cost of every call logged from the first day, and the number set again from the first week's record at about twice the busiest day seen — $60 is one call at the per-call limit for each of the 20 commitments the global limit allows, so the two limits cannot contradict each other on a normal day. [confidence: low] [anchor: bin/lib/manager-config.ts:15]
  - **Stakes:** user — too low and the orchestrator goes quiet in the afternoon and waits for you; too high and a debate that goes nowhere can spend up to that much a day in each repo before anything stops it.
- **Q31. What counts as one exchange, and as one pause?** The owner's limit is on "back and forth conversations with any given agent", settled as 5 at each pause. The source forces two details. A redirect at plan approval sends the pipeline back to planning and it re-enters the pause with a new entry time (`bin/lib/state.ts:1246`), so a count tied to that time would start again after every redirect and never bind. And the limit has to say whether an approval counts. **Recommended:** an exchange is any message the orchestrator sends to that pipeline at that pause; the sixth is refused whatever its kind, so even an approval reached after five rounds needs your word; a pause is one decision point (the first questions, the plan interview, plan approval, the gate) and the count carries across the re-entries its own redirects cause; what returns the count to zero is Q37 — five rounds of debate that end in "approve" is exactly the case the owner asked to see. [confidence: medium] [anchor: bin/lib/exec-review-record.ts:37]
  - **Stakes:** both — counted per phase entry the limit never binds; counted per decision point a pipeline that is redirected five times at plan approval stops there even if each redirect was sound.
- **Q3. How far do read-only production checks go?** Both reviewers would cut these; the owner asked for them in so many words, so they stay. **Recommended:** only commands the repo lists in a committed file (name, command, what healthy looks like): log tails, alert lists and plain HTTP reads of a health page; run after a merge the orchestrator released and when the owner asks, never on a timer; reading a production database only if the list names it with read-only credentials; anything not listed, and anything that writes, comes to the owner. [confidence: medium] [anchor: user: "i definitely want to allow it to do read-only prod checks"]
  - **Stakes:** both — a list too short makes the checks useless; no list lets a model decide what counts as read-only against production. Which commands go on econ-data's list is the owner's call when `f7` is planned.
- **Q1. The final command and flag.** The owner asked whether `--drive` is needed at all. **Recommended:** `flow manage "<what to drive>"` drives; there is no `--drive` flag; `--watch` is the one opt-in, and `flow manage --stop` stops it — a flag for the default is a second way to say the same thing, while watching without acting is a state the limits need anyway, so exposing it costs one flag. Inside the window, "just watch" and "start driving" do the same by talking. [confidence: medium] [anchor: user: "is there a reason to even have --drive?"]
  - **Stakes:** user — the alternative is no flag at all (always drive), which is simpler by one flag and loses the way to try it on a repo without it acting.

**Carried, each with a recommended default.**

- **Q4. Is trusting the sender's name enough?** Any session on this machine started under the orchestrator's name could move a pipeline. Said plainly: the protection at a one-way door used to be a grant the owner typed; it is now a word list, a path list and a model's judgment. **Recommended:** accept it, as the owner chose; the pipeline also checks that the decision is in the log before it acts, which costs a few lines, and the choice should be revisited if a second person or a remote session ever gets access to the machine. [confidence: high] [anchor: user: "I would probably lean towards keeping it open and more simple"]
  - **Stakes:** system — the protection given up was never exercised; restoring it later means rebuilding a verifier.
- **Q6. Should the pipeline check the message again when it arrives?** **Recommended:** yes, with one small helper call that checks two things: the stamp still matches the pipeline's pause, and the decision log holds a line for this message — the sender's check cannot see a pause that changes while the message is in flight, and a message with no log line did not pass the sender's check at all. [confidence: medium] [anchor: adjacent: bin/lib/manager-rulings.ts:358]
  - **Stakes:** system — about 40 lines; without it a stale approval can land on a plan nobody vetted, and a session that only borrows the orchestrator's name can move a pipeline.
- **Q9. Does starting an approved epic need the owner's word?** **Recommended:** yes, once per epic, typed in the orchestrator's window — it commits several pipeline runs, and a repo scope would otherwise start a new epic the moment its design merges. [confidence: medium] [anchor: weighing: reversibility — launches spend money that a later cancel does not return]
  - **Stakes:** user — one typed word per epic.
- **Q10. When may the orchestrator merge its own epic-change PR?** **Recommended:** only when every changed path is under that epic's directory, the three validators pass, no added or changed line matches the one-way word list or path list (run over the changed lines directly, refusing when nothing was scanned), the cross-model review leaves nothing marked for the owner, and the PR has no unticked owner question; work it invented is always written as such a question. [confidence: medium] [anchor: bin/lib/epic-launch.ts:100]
  - **Stakes:** both — the manifest's descriptions become pipeline prompts, so a wrong self-merge starts wrong work; a rule too strict brings back amend PRs that sit open.
- **Q11. Hold or cancel?** **Recommended:** hold by default (a driven PR cannot merge until released, so a hold is free); cancel a sibling only when a merged epic change removed its node or the owner said so, because a cancel closes the PR and removes the worktree. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/redirect-handling.md:130]
  - **Stakes:** user — a pipeline held only at its gate keeps running and spends a full run on work that may be dropped; from `f5` a hold also tells a running pipeline to stop at its next pause (D6, Q39).
- **Q12. What does `flow manage --stop` do to PRs it is holding?** **Recommended:** it lists them, each one announces itself as gated with the orchestrator named as stopped, and auto-merge stays off; the owner merges in the pipeline's window or starts the orchestrator again — turning auto-merge back on at stop could merge work nothing has checked. A waiter that dies gets the same announcement from the pipeline's side. [confidence: medium] [anchor: weighing: risk — a silent merge after a stop is the outcome the hold exists to prevent]
  - **Stakes:** user — a stopped orchestrator leaves PRs waiting until the owner acts, but no longer silently.
- **Q13. Which mechanical checks refuse an approval outright?** The review asked that `checkPlanPreconditions` run before every approval. It checks more than the review listed: besides the cross-model review, the plan lint and an open question marked for the owner, it refuses when any user-facing open question has a recommendation below high confidence, and when the plan's own recommendation is not Proceed. Applied whole, the first of those sends a plan to the owner whenever its author was unsure about something user-facing, which is exactly the kind of question the owner wants judged from the product seat. **Recommended:** refuse outright on the cross-model review, the plan lint, file references, a question marked for the owner, a recommendation other than Proceed, and a one-way action; hand the stakes-and-confidence finding to the decision call as a list it must settle one by one from the charter and brief, as numbered conditions on its approval, or escalate; D13 names the same thing as a pipeline error to look for, an open question answered by a guess. [confidence: medium] [anchor: bin/lib/exec-review-preconditions.ts:232]
  - **Stakes:** both — strict means few approvals reach a pipeline without the owner; loose means the call settles user-facing questions the plan's author was unsure of, which is the delegation the owner asked for and also where a wrong call shows most.
- **Q14. Which model makes the decisions, and what may one decision cost?** **Recommended:** the same model and effort as the orchestrator's window (`models.manager` and `efforts.manager`, opus and high by default), with optional keys to set the call apart; per-call limits stay at today's $3, 25 turns and 8 minutes, as constants in code (D12). [confidence: high] [anchor: bin/lib/epic-manager-model.ts:18]
  - **Stakes:** user — a cheaper model would cut the cost of each decision and is the owner's to choose, never a default; what a call really costs is unknown until `f2` logs it.
- **Q15. Which repo, when the command is run outside one?** **Recommended:** the current repo first; then `--repo <name>`; then a repo name that appears in the words when exactly one known repo matches; otherwise it lists the repos it knows and stops. [confidence: medium] [anchor: adjacent: bin/lib/manage.ts:7]
  - **Stakes:** user — a wrong guess starts an orchestrator on the wrong repo; the first thing it prints is the repo and the pipelines it covers.
- **Q16. Corrections typed in a pipeline's window, and drafts for the flow repo.** **Recommended:** any flow session can append to the learnings log, and the pipeline's redirect reference gains one line telling it to; an issue for flow drafted from another repo is written to a file with the command to file it, because the issue helper files only in the repo it runs in. [confidence: medium] [anchor: bin/flow-create-issue.ts:11]
  - **Stakes:** user — without the pipeline-side line, most corrections (they are typed in pipeline windows) never reach the log.
- **Q17. Should an approved plan continue by itself?** Carried from the earlier draft, and corrected: the last draft offered "approve, then clear" for any approval, which cannot work when the orchestrator approves. **Recommended:** yes. An approval the owner types in a pipeline's window stops for a fresh context only when it asks for one, as today's stop does. An approval from the orchestrator never asks for a clear: no session can clear itself, and the orchestrator does not type into a pipeline's pane. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/phases/step-04-approval.md:142]
  - **Stakes:** both — a pipeline the orchestrator approves always implements on its planning context; compare the median cost of merged runs before and after against $46.42, and if it rises materially the remedy is a restart the pipeline does itself, which would need its own design.
- **Q18. Do announcements stay opt-in?** They fire only when `FLOW_NOTIFY=1` is set. **Recommended:** keep the opt-in; the list in `flow ls` and the orchestrator's status table need no setting. [confidence: medium] [anchor: adjacent: bin/flow-notify.ts:10]
  - **Stakes:** user — an owner who never set it gets the list and no desktop notice, including for a PR whose orchestrator has died.
- **Q19. Does follow-up capture run in a repo with no orchestrator?** **Recommended:** yes; capture is one append with no model, and the ledger is read whenever an orchestrator is next started there. [confidence: medium] [anchor: adjacent: bin/flow-untracked.ts:15]
  - **Stakes:** system — a ledger nobody reads grows; entries older than 90 days are shown once and then archived.
- **Q20. Should a plan with an unanswered "needs user input" question block an approval mechanically?** Reversed from the last draft, which left it to the decision rules. **Recommended:** yes, from the first version — the check exists, costs no tokens, and runs before every approval with the others in `checkPlanPreconditions`; the plan is redirected to answer its question or comes to the owner. [confidence: high] [anchor: bin/lib/exec-review-preconditions.ts:348]
  - **Stakes:** user — no plan is approved past its own open question; some come to the owner that the last draft would have let the orchestrator answer.
- **Q21. The gap between `f2` and `f4`.** In the first version a driven pipeline keeps its own auto-merge setting, so a PR with no unticked step still merges without the orchestrator's gate check, as today. **Recommended:** accept it for the first version rather than put merging into `f2`, and run the trial with both (Q26). [confidence: medium] [anchor: weighing: effort — `f2` is already the largest feature, and the gap is today's behaviour, not a new risk]
  - **Stakes:** user — until `f4` lands, "nothing merges unseen" is not yet true.
- **Q22. Unfinished work.** Section 3.11 lists each item. **Recommended:** drop `f7-merge-grant`; fold `f6-followup-routing` into this epic and drop its pipeline; close the old epic and PR #816; keep the two Google-plan pipelines outside; fold issue #1007 into `f2`; decide the modernize epic separately. [confidence: medium] [anchor: weighing: footprint — both old features are built on grants and rulings, which this epic deletes]
  - **Stakes:** both — the owner cancels or keeps those pipelines; this design touches none of them.
- **Q23. New epic rather than an amendment.** **Recommended:** new epic. [confidence: high] [anchor: user: "The owner's default is a new epic"]
  - **Stakes:** system — an amendment would rewrite a manifest under a running sequencer.
- **Q25. One repo per window.** Both reviewers argued for one window across repos. **Recommended:** as the owner agreed, one per repo first; state is keyed by repo and decisions are made per packet, so widening later is a wider scope, and it is listed as a candidate. [confidence: high] [anchor: user: "i'm ok starting with per-repo first"]
  - **Stakes:** user — two repos mean two windows, two status tables and two sets of limits, which is the owner's situation today.
- **Q26. Is the direction supported by evidence, or only chosen?** Chosen. The field evidence shows the manager's and driver's defects and that pipelines wait on the owner; it cannot show that a product-seat decision call approves well, and two of the four flow plans that waited longest are ones this design recommends dropping. **Recommended:** use `f2` and `f4` together on one repo for a week before launching `f5`, so the trial covers the gate and merging as well as plan approvals; launch this epic's features one at a time until then; read the count of approvals later reversed, `f4`'s record of how each open step ended, the record of every decision's packet size, cost, time and whether a verdict came back, and how often the second model disagreed at the gate. [confidence: medium] [anchor: weighing: reversibility — `f2` and `f4` can be used, judged and stopped with `flow manage --stop` before the epic features are built]
  - **Stakes:** both — if its approvals are poor, or most PRs still come to the owner at the gate, the epic features would be built on a judge the owner does not trust or does not benefit from.
- **Q28. When is a waiting plan "parked"?** **Recommended:** a pause already older than 7 days when the orchestrator first sees it is listed with a recommendation and needs the owner's word ("drive these"); the age is a config key. On day one this means the oldest waiting plans, the most visible backlog, still come to the owner. [confidence: medium] [anchor: weighing: risk — two of the four flow plans that had waited about 20 days are recommended for dropping in section 3.11]
  - **Stakes:** user — a shorter age leaves more for the owner to wave through on day one; a longer one risks committing a pipeline run to work the owner parked on purpose.
- **Q33. Where is the pipeline's side of a debate kept?** A fresh agent keeps no memory, so "the thread so far" has to be on disk, and a pipeline's reply reaches the window today only as a message in the window's own conversation. **Recommended:** the pipeline writes each reply to disk itself through one helper call (suggested `flow-manager-msg reply`), into a thread record keyed by pipeline and pause, and the waiter treats a new reply as a change; the window never retypes a reply — the next agent then reads the pipeline's own words. [confidence: medium] [anchor: weighing: risk — a reply the window shortens or paraphrases is the "heavily truncated output" the owner asked about]
  - **Stakes:** system — one more helper verb and one line in the pipeline's message reference; without it the thread a fresh agent reads is the window's account of what the pipeline said.
- **Q39. How soon does a running pipeline obey a hold?** A hold sent to a pipeline that is building tells it to stop at its next pause, so that a pivot does not pay for a full run of dropped work (D6). Not verified: how soon a session in the middle of a long turn reads a message sent to it. **Recommended:** promise "at its next pause" and no sooner; have `f5`'s plan measure delivery on a live pipeline and write down what it finds; reuse the existing `needs-human` pause and its resume, with no new phase. [confidence: low] [anchor: bin/lib/state.ts:1203]
  - **Stakes:** system — if a busy session reads the message only when its turn ends, a hold saves less than hoped and the gate hold is still what stops the merge.

**Closed.**

- **Q2 (closed). May the orchestrator tick a test step it has verified itself?** Not now. The owner accepted that merging is a check and added the audit instead (D5). Ticking returns as a candidate if `f4`'s record shows the owner ticking without looking (section 3.11).
- **Q5 (closed, and narrowed by review). A fresh call or the window's own judgment?** The fresh call, on the owner's condition that the other option stays easy to reach. The review cut the second reader and the key; the condition is met by the file contract (D3, Q42).
- **Q7 (closed, and narrowed by review). The one-way screens.** The owner agreed to start strict, log every hit and narrow per repo after two weeks. The review narrowed the word screen to commands (section 3.18, Q41). Expect, plainly: on econ-data up to 16 in 40 PRs will come to the owner at the gate because they apply a migration or an infrastructure change on merge.
- **Q8 (closed, and narrowed by review). The limits.** 5 exchanges with one pipeline's agent at one pause, and only that pipeline stops; 20 pipeline runs committed, as the limit on money; no limit on messages across pipelines (D4). The owner settled "any message from the owner resets both"; the review narrowed that, and it is open again as Q37.
- **Q24 (closed). Epic size, and where to cut.** "i'm not concerned about size". Eight features stay, and `f3` stays a separate, deletion-only pipeline (override V2).
- **Q32 (closed by review). The replay that compared two decision modes.** Not built. Two of four cases had lost their inputs and a one-shot replay cannot show what a long-lived context gains or loses. `f2` logs every decision's size, cost, time and outcome instead, and the comparison is a candidate follow-up (section 3.11, Q42).
- **Q34 (closed by review). When does a recurring pipeline error become a learning?** No counter. Errors are logged by type and grouped at "review learnings" (D13).
- **Review cadence (closed).** The cross-model review runs "before the final plan is merged or if we make major changes throughout". It ran on `11a1589`; this revision applies it.

- **For the owner's information, no decision needed.** This revision ran no command against another pipeline and changed nothing outside this epic's directory. It added one file there, `design-history.md`. It read no other repo. Two published sources were opened for it: arXiv 2404.13076 and arXiv 2502.04313, each checked against what section 3.19 says of it. One statement is repeated from the supervisor and was not re-read: that in the consumer repo every merge deploys (Q36).

## Request vetting

- **Hypothesis:** A thin window per repo and one decision helper (a fresh model call per judgment, behind a file contract), trusted by the orchestrator's name and bounded by mechanical checks, a pre-send check and two limits, can replace the manager, the per-epic driver and the sequencer, and can take gate work off the owner by sending runnable test steps back to the pipeline; this is false if a fresh agent misses what a driver with full context caught, if it approves plans the owner would have stopped, if the screens and the audit still send most work to the owner, or if the owner cannot tell what it will do.
- **Case against:** A fresh agent sees only its packet, and the published case for one shared context is direct: agents that decide without the full trace make conflicting decisions [anchor: https://cognition.com/blog/dont-build-multi-agents]. Every catch in the field record came from a driver with a long context, and the judge that replaces it has reached no verdict in the field; whether a packet fits the per-call limits is unmeasured [anchor: bin/lib/exec-review-packet.ts]. A long-lived deciding session is no safer: it re-buys its context on any wake that misses the one-hour cache [anchor: docs/token-spend-analysis.md]. Relief on day one is small: the parked rule sends the oldest waiting plans, the most visible backlog, back to the owner, and up to 16 of 40 sampled econ-data PRs stop at the path screen. The gate audit puts a model outside the pipeline in front of test-step text, where the merge guard exists because a supervisor relabelled steps and merged a broken feature [anchor: bin/flow-merge-guard.ts]. And flow has already deleted a model-driven loop, in PR #420, because the owner found it confusing and could not steer it [anchor: .flow/epics/re-design-epic-manager-agent/design.md]; two limits with reset rules, two screens, a hold and a second model are many ways to lose track of why it did something.
- **Sources:** https://cognition.com/blog/dont-build-multi-agents, https://cognition.com/blog/multi-agents-working, https://www.anthropic.com/engineering/multi-agent-research-system, https://www.trychroma.com/research/context-rot, https://arxiv.org/abs/2505.06120, https://arxiv.org/abs/2605.23296, https://arxiv.org/abs/2404.13076 and https://arxiv.org/abs/2502.04313, each opened while this design was written; https://platform.claude.com/docs/en/build-with-claude/prompt-caching as recorded in `docs/token-spend-analysis.md`; otherwise flow's own source, its design history and this machine's run records
- **Verdict:** adopt-with-conditions: build one way of deciding behind a file contract and log every decision's size, cost and outcome; keep the judged document whole and its neighbours as verbatim extracts; answer "what will it do" with one status line that shows both counts, a decision log that gives each reason, and watch mode; screen commands, not prose, and keep the path screen strict; let the audit send steps back and never tick one, and check an owner's merge reply in the merge guard; let the second model watch and block nothing; deliver `f2` then `f4` and use both on one repo before launching `f5`; keep auto-merge off on driven pipelines unless the owner chooses otherwise (Q36)

## Decision analysis

**Fork 1: who makes a judgment, a fresh agent or the window with everything
it has seen?**

The owner's question, on the last draft: would a fresh call for each
decision perform worse than "a single context that has broad awareness of
everything that's going on", which does not rely on "heavily truncated
output from subagents"?

- **The window's own context (Option 8).** Downstream: `f2` builds a wake
  loop that reads and judges; a feature like the old `f8` comes back to
  keep that context usable (a context pause, a status-line script);
  decisions cannot be replayed, so the two ways of deciding can never be
  compared on the same input; `f9` captures corrections in that window.
- **A fresh call with no window (Option 9).** Downstream: `f2` becomes a
  watcher and a packet builder; a separate command surface is needed for
  steering, and `f9` has no window to capture corrections in.
- **A fresh call behind the window (Option 11).** Downstream: `f2` builds
  one helper with a packet file in and a verdict file out, and one reader;
  the standing records live in `f2` because the packet reads them; there is
  no `f8`; `f4`, `f5` and `f7` each add one kind to the same helper. The
  window could be added as a second reader behind the same two files
  without changing any of them.

What the published evidence says. None of it was measured on flow.

| Finding | Source | Which way it points here |
| --- | --- | --- |
| "Share context, and share full agent traces, not just individual messages"; conflicting decisions give bad results | Cognition, "Don't Build Multi-Agents", 2025 | For one context. Against a fresh agent that is fed a summary |
| Work that needs all agents to share one context, or has many dependencies between agents, is a poor fit for multi-agent systems | Anthropic, "How we built our multi-agent research system", 2025 | For one context, where decisions depend on each other |
| A narrower class works: extra agents contribute judgment while writes stay single-threaded. A reviewer does better with a clean context; an adviser is given a fork of the full context | Cognition, "Multi-Agents: What's Actually Working", 2026 | For this design's shape: the fresh agent judges and only the window sends. It also says a reviewer and an adviser want different contexts |
| Reliability falls as input grows, even on simple tasks, across 18 models | Chroma, "Context Rot", 2025 | Against a context that grows for days |
| The same instructions spread over several turns score 39 percent lower on average than when given at once | Laban et al., arXiv 2505.06120 | Against a long conversation; for a packet stated once |
| Summarising a context to compact it is lossy | arXiv 2605.23296, a paper on making compaction faster that states this as its premise | Against trusting a compacted window, and equally against a summarised packet |

Read together, the evidence does not favour "fresh" or "one context" as
such. It is against two specific things: a judge that is handed a summary,
and a context that grows without limit. This design answers the first by
never handing the judge a model-written summary: the judged document is
whole, its neighbours are verbatim extracts, and every file is one read
away. It answers the second by not judging in the window.

The trade-offs, side by side:

| | A fresh agent per judgment | The window as judge |
| --- | --- | --- |
| What it knows | The packet and what it chooses to read. Nothing the owner said that was not recorded | Everything said and seen in the session, until a compaction |
| Consistency | The same inputs and the same starting point every time | Depends on what else is in context and how long the session has run |
| Replay | A decision is a packet file and a verdict file | Cannot be replayed |
| Independence | Does not inherit the window's earlier conclusions | May lean on its own earlier calls |
| After a clear or a compaction | Unaffected | Loses whatever was not on disk |
| Cost of one wake | The whole packet, loaded from nothing | Small while the cache is warm, large when it is not |
| Delay | A process start and a full read, up to the 8-minute limit | None |

Cost is conditional. With the cache prices in
`docs/token-spend-analysis.md:63` and illustrative sizes: a 300,000-token
window read back from the cache costs about a tenth of its size in input,
which is less than a 50,000-token packet loaded fresh, when the previous
wake was under an hour ago. When it was not, the window is written to the
cache again at twice the input price, about ten times the packet. Plan
approval to gate is about 68 minutes of medians, so a window that wakes
only at those two points misses the hour more often than not, and a window
in a busy repo that wakes every few minutes mostly hits it.

The first and third branches share the window, and the second and third
share the call; as ways to make one judgment they are exclusive. Ranking:
**fresh call behind the window > window alone > call alone**. The owner
accepted this on the condition that switching is easy. The review cut the
second reader and its key: the condition is met by the file contract, and
a second production path that nothing has yet shown to be needed would
have to be tested for ever. What would bring the window in as a reader is
the trial's record: conflicts between pipelines that the fresh call missed.

**Fork 2: delete the old machinery inside the feature that replaces it, or
in removal features of their own?**

- **All inside.** Downstream: `f2`'s one review covers the new decider and
  the removal of the old one together.
- **All at the end.** Downstream: dead code through five pipelines, and two
  deciders on disk until the last one.
- **Mixed.** `f2` removes every caller of the old path, so there is one
  decider from the day it merges and nothing to bypass. `f3` then deletes
  the grant and ruling files that nothing calls. The sequencer loop goes
  inside `f5`, because `f5` reshapes those same files into `flow epic next`.
  The driver skill goes inside `f6`, because `f6` replaces its last recipe.

Exclusive. Ranking: **mixed > all inside > all at the end**. Mixed keeps
the review of `f2` about the new decider, and keeps today's epic commands
working until adoption exists.

**Fork 3: epics as a mode and epic changes, one feature or two?**

- **One.** Downstream: a single large PR mixing launch mechanics with a new
  exception to "never merges", and epic changes arrive one pipeline sooner.
- **Two.** Downstream: `f5` is usable alone (launch, notice, adopt), and
  `f6`'s self-merge rule gets its own review.

Exclusive. Ranking: **two > one**.

**Fork 4: does merging land in the first version?**

- **In `f2`.** Downstream: the first version is larger and changes the merge
  path before the owner has seen the orchestrator judge anything.
- **In `f4`.** Downstream: the first version is smaller; until `f4`, a PR
  with no unticked step merges unseen, as today (Q21). The trial waits for
  `f4` so that it covers the gate.

Exclusive. Ranking: **`f4` > `f2`**.

**Fork 5: do the standing records keep a feature of their own (`f8`)?**

- **A lean `f8`.** Downstream: `f2` ships a packet without the owner's
  standing instructions, so the first version decides without them, and one
  more pipeline runs.
- **Folded into `f2`.** Downstream: the packet reads them from the first
  day; the context pause, the status-line script and the session spend
  limit are not built at all.

Exclusive. Ranking: **folded > a lean `f8`**.

**Fork 6: where does the audit of test steps live?**

- **In the pipeline's own review step only.** Fix the skill that leaves
  runnable steps unticked. Downstream: no orchestrator feature changes;
  nothing gives the orchestrator the authority the owner asked for, and a
  pipeline that mis-gates has nobody checking it.
- **A feature of its own, after `f4`.** Downstream: one more pipeline, and
  `f4` ships a gate that sends every unticked step to the owner, which is
  what the owner objected to.
- **Inside `f4`'s gate decision.** Downstream: `f4` carries the
  classification and the send-back; the gate decision is the one place
  that reads the steps already.

The first and third are complementary: the audit catches a mis-gated step
now (`f4`), and when the owner reviews learnings a type that keeps showing
up is proposed as a fix to the skill at its source (`f9`, D13). The second excludes the third. Ranking:
**inside `f4`, with the skill fix through `f9` > a feature of its own > the
skill only**.

**Fork 7: how is the fresh call checked against the owner's question?**

- **A replay of recorded pauses, as a task in `f2`.** Downstream: `f2`
  carries a snapshot step, a second reader to replay through and a replay
  script; it reads another repo's private records and spends on paid runs
  before the first version ships. Two of the four recorded cases have lost
  their inputs, and a one-shot replay cannot show what a context that has
  run for days gains or loses.
- **A record of every live decision.** Downstream: the helper logs each
  decision's packet size, cost, time to a verdict, whether a verdict came
  back, and later whether it was reversed. The trial reads it. Nothing
  compares the two readers.

Complementary in principle, since a replay could be added later. Ranking:
**the record now > the replay in `f2`**. The record also measures the two
numbers the replay would not have: whether a packet fits the per-call
limits, and what a call costs. A comparison is a candidate follow-up.

**Fork 8: what does the second model's read do, and where is it built?**

- **It gates.** A release, or acting on an unsure verdict, needs Gemini to
  agree. Downstream: every merge the orchestrator releases waits for the
  read; a disagreement is one more interruption; the rule for an
  unreachable agy has to choose between giving way and stopping merges.
- **It watches.** Gemini reads the gate packet beside the Claude call and
  the result is logged. Downstream: `f4` carries one detached call and one
  log field; nothing waits; the record says whether a gate would be worth
  its cost.
- **Not built.** Downstream: nothing to maintain, and no record either.

Exclusive for any one run, and they are the three values of one key:
`gate`, `shadow`, `off`. Ranking: **watches > not built > gates**. It is
built in `f4` because the gate is the one judgment with no read by another
model in front of it, and `f2` is already the largest feature.

**Fork 9: does every merge wait for the orchestrator?**

- **Every driven PR waits at the gate (auto-merge off).** Downstream: `f4`
  holds every PR until a wake and a call; a dead orchestrator stops every
  merge, so `f4` also builds the "unavailable" announcement.
- **A clean PR merges as today and the fit check runs afterwards.**
  Downstream: `f4` holds only PRs with an unticked step or a one-way path;
  the fit check becomes a report with a revert as its remedy; a merge no
  longer depends on the orchestrator being alive.

Exclusive per repo, and one key chooses (`manager.gateEveryMerge`).
Ranking: **every PR waits > merge first**, because the owner chose it and
because in a repo that deploys on merge a bad fit is live before a check
afterwards can object. It is the closest call in this design, and it is
the owner's (Q36).

**Fork 10: what runs the routine wake?**

- **The window, on every wake.** Downstream: the waiter wakes the window,
  which runs the helper and sends what it prepared. Every decision is
  visible in the window; each wake spends the window's tokens.
- **The waiter itself, with the window woken only when the owner is
  needed.** Downstream: the waiter gains the right to send prepared
  messages; the window stays small; the owner reads what happened from the
  status table and the log.
- **No window at all** (a process with no model and a chat on demand).
  Downstream: the owner has nothing to talk to between chats, and nothing
  that reports and escalates in plain words.

The first two are complementary over time: the helper is the same, and
only who starts it changes. The third excludes both. Ranking: **the window
now, the waiter later if the trial supports it > no window** (Q38).

**Verdict:** a thin window with one decision helper and one reader, a
fresh call; mixed deletion; two epic features; merging, the audit of test
steps and the second model's shadow read in `f4`; a record of every
decision in place of a replay; every driven PR waiting at the gate unless
the owner chooses otherwise; and no `f8`. It feeds the `Proceed`
recommendation below.

### Review history

This is the sixth revision of this design. The first two (`507593d`,
`b0f8958`) answered the owner's first question (are the manager and the
driver redundant?) and recommended fixes in place. The owner's first redirect set the direction: one orchestrator
per repo. A cross-model review of that draft (`892877e`) moved judgment out
of the window into a fresh call (`7ea595a`). The owner's second redirect
gave the limits, the audit of test steps and the question about a second
model (`11a1589`). The record of each of those rounds, point by point, is
in `design-history.md`. The review of `11a1589` follows.

### Cross-model review (AGY)

Two reviewers read the design as committed at `11a1589`: Gemini 4 Carbon
(Medium) and Claude Opus 5.5 (High), both through agy, at the deep tier.
Both engaged all seven lenses. "Both" marks a point the two raised
independently. The supervisor reconciled the review; the owner's words in
the three redirects still hold, and where an accepted point narrows one of
them it is raised again as an open question.

**Accepted, with the revision made.**

- **B1 (both). The second model does not gate anything yet.** It reads the
  gate packet beside the Claude call and is logged. The "unsure" and
  "stalled debate" triggers and the `always` value are cut. Key values:
  `off`, `shadow` (default), `gate` (D14, section 3.19, Fork 8, Q35).
- **B2 (both). A status question must not reset the limits.** Exchange
  counts reset per pipeline, the commitment count on a reply to the stop
  summary or "continue", and both show in every status report. Narrower
  than the owner's words, so it is Q37 (D4, requirement 11).
- **B3 (both). The word screen reads commands, not prose, from `f2`.**
  Partly overridden by the supervisor: the path screen stays strict
  (section 3.18, requirement 21, Q41).
- **B4 (both). One decision mode.** No `window` reader, no mode key and no
  dual-mode test. Switching means adding one reader behind the same
  contract (D3, section 3.17, requirement 22, Q42).
- **B5 (Gemini; Opus would have kept and widened it). The replay leaves
  `f2`.** Every decision's size, cost, time and outcome is logged instead,
  and the trial reads it. Q32 is closed; the comparison is a candidate
  follow-up (D3, Fork 7, requirement 28).
- **B6 (both). The packet cannot hold every document whole.** The judged
  document, the thread, the owner's words, the charter and the brief in
  full; siblings and the epic design as verbatim extracts with the file one
  read away; no model-written summary; one retry on a limit (D3, Q43).
- **B7 (both). Merging past an unticked step on the owner's reply is
  checked in code,** in the merge guard's override path, with the existing
  matcher, which is kept. An unnamed line counts only when one escalation
  is open; a conditional reply is a redirect (D2, D5, requirement 6, Q27).
- **B8 (Gemini). The owner's latest words reach every decision.** Typed
  lines since the last decision are in every packet, and the helper
  refuses to decide while an owner turn is unsynced (D3, D9, requirement
  23).
- **B9 (Gemini; Opus on the window path). The re-ask note is cut.** No
  labelled-note channel and no "need more information" round trip (section
  3.17, Q40).
- **B10 (Gemini). Sending a step back has to work for browser steps.** `f4`
  uses the existing re-drive at `gated`, after teardown, and does not audit
  before it; a `Browser:` step the pipeline already re-drove is not sent
  back again (D5).
- **B11 (Opus). A step ticked after a send-back needs evidence,** or the
  gate blocks again (D5, requirement 6).
- **B12 (Opus). Only the helper writes the decision log.** The deny rules
  were found in `bin/lib/secret-deny-rules.ts`; they name the old paths
  exactly, so `f2` extends them (D2, requirement 26).
- **B13 (Gemini). A hold stops wasted work.** A typed `hold` stops a
  running pipeline at its next pause, using the existing `needs-human`
  pause and no new phase. Built in `f5` (D6, requirement 27, Q39).
- **B14 (both). Fewer config keys.** Eight keys; the run-cost median, the
  unavailable age and the per-call limits are constants; the default-mode
  key is cut (D12, requirement 17).
- **B15 (both). No recurrence detector.** Errors are logged by type and
  grouped at "review learnings". Q34 is closed (D13).
- **B16 (both, kept as the owner's question). Clean PRs get slower.**
  Auto-merge off stays the default, and the alternative is raised plainly
  as Q36 (D5, Fork 9).
- **B17 (both). The first version that delivers the goal is `f2` then
  `f4`** (sections 1 and 3.16, the recommendation).
- **B18 (Opus). Two additions to the case against:** day-one relief is
  small because of the parked rule, and the number of limits and screens
  risks the failure of PR #420. The answer is named in the verdict: the
  status line, the decision log with reasons, and watch mode.
- **B19 (supervisor). The design was too long to hand to every feature.**
  The review history moved to `design-history.md`, and with it, beyond
  what was asked, the option evaluation, the size record and the detailed
  tables of today's three roles. No validator or lint reads the epic
  directory for other files.

**Overridden, with the reason.**

- **V1 (Gemini). Replace the window with a process that has no model and a
  chat opened on demand.** The owner asked for one thing to talk to in
  plain words that also reports and escalates, and the earlier manager
  with no judgment of its own is what this epic replaces. Taken from it:
  the routine wake is one helper command with no reasoning in it, so what
  runs it can change later (Fork 10, Q38).
- **V2 (Gemini). Fold `f3` into `f2`.** `f2` is the feature most likely to
  need splitting, and a deletion-only change is cheap to review alone.
- **V3 (Gemini). Skip the product-seat call for low-stakes interview
  defaults.** The owner: "It should always vett and challenge them." A
  pipeline's own label of what is low-stakes is the bias the owner wants
  checked.
- **V4 (Gemini). Move production checks out of `f7`.** The owner asked for
  them in so many words (Q3).
- **V5 (Opus). Approve first and audit afterwards, with mechanical
  contracts in place of a model at the gate.** The owner chose a gate. Kept
  as the alternative in Q36 and as a candidate follow-up (section 3.11).
- **V6 (Opus). Make cancel owner-only.** The owner asked that it can hold
  or cancel siblings a pivot invalidates, and Q11 already limits cancel to
  a removed node or the owner's word.

**Where the source said something different from an accepted point.**

- B3's own example still stops. A test step that runs a merge command to
  check that it is refused has the command in a code span, and a check
  that reads commands cannot tell that the step expects a failure. It
  comes to the owner until the repo's ignore list covers it (section
  3.18).
- B10 offered two routes. Auditing before teardown would leave a browser
  and a dev server running until the orchestrator wakes, so the re-drive
  is used. The same file shows the pipeline re-drives its un-run browser
  checks once before `gated`
  (`skills/pipeline/flow-pipeline/references/phases/step-09-gate.md:52`), so
  a second send-back of those would repeat a failed attempt.
- B12's deny rules exist, at `bin/lib/secret-deny-rules.ts:139` to `:155`,
  and they match `~/.flow/manager/` paths exactly. They do not cover the
  per-repo home this design moves to.
- B13 needs a pipeline to read a message while it is working. How soon it
  does was not verified (Q39).
- B16's note that every merge in the consumer repo deploys is repeated
  from the supervisor and was not re-read.

File-and-line claims added in this revision were checked at `11a1589`:
lines 45, 82 and 98 of `bin/lib/manager-owner-words.ts`; lines 139 to 155
of `bin/lib/secret-deny-rules.ts`; line 164 of `bin/lib/manage.ts`; line
1203 of `bin/lib/state.ts`; line 248 of `bin/lib/exec-review-packet.ts`;
and lines 51, 52 and 109 of the gate step. Earlier claims were checked at
`7ea595a` and are listed in `design-history.md`.

## Recommendation

Proceed — one orchestrator per repo is the direction the owner chose and the only option that decides on the owner's behalf with one thing to talk to; the first version that delivers the goal is `f2` then `f4`, built one after the other and used together on one repo before `f5` is launched (Q26); every judgment goes through one helper and one fresh call, the gate audit is what moves test steps off the owner, and four choices wait for the owner's word first (Q35, Q37, Q36, Q38).

## Plan risks

The weakest assumption is that a decision call returns a verdict within its limits on a real packet: none has in the field, so `f2` logs every call's size, cost and outcome from its first day and the trial reads that before anything is built on it. The second is that `f2` can be reviewed as one change; if its plan cannot hold that, it splits into the decision helper with its checks and the window with its messages, and `f4`, `f9` and the trial wait on the second half.
