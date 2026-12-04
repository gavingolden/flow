# Epic design: one orchestrator per repo that drives pipelines on the owner's behalf

Epic `re-evaluate-supervisor-roles-sit`. Facts in sections 3.1 to 3.4 were
read at commit `a56838c` and from this machine's run records on 2026-12-03,
and are kept unchanged. The direction was set by the owner's redirect on
design PR #1104 (commit `892877e`): one orchestrator per repo. The
cross-model review of that commit moved every decision out of the window's
growing context and into a fresh model call over a packet (commit `7ea595a`).

This revision applies the owner's second redirect, given on `7ea595a`. What
changed:

- **The fresh call stays the default and is one config key away from the
  other option.** Every judgment goes through one helper with one contract:
  a packet file in, a verdict file out. The packet carries documents whole
  (sections 3.14 D3 and 3.17).
- **What the window does and what the fresh agent does** is written out in
  the owner's terms, with the one way the window can change a verdict
  (section 3.17).
- **The gate audits test steps.** A step that could be automated goes back
  to the pipeline to run and tick with evidence. This is where gate work
  moves off the owner. At every pause the decision also looks for pipeline
  errors of product and process (D5, D13).
- **The limits are the owner's:** 5 exchanges with one pipeline at one
  pause, and 20 pipeline runs committed since the owner last spoke (D4).
- **The one-way screens** start strict, with a worked example (section
  3.18).
- **Size is not a criterion.** Section 3.15 is kept as a record only.
- **A second model reads some of the orchestrator's own judgments.** Gemini,
  through agy, reads the same packet before a merge is released and before
  an unsure verdict or a stalled debate comes to the owner. This is the
  supervisor's recommendation in answer to the owner's question; the owner
  has not confirmed it (section 3.19, D14, Q35).

The facts this revision added were read at `7ea595a`: the eval harness, how
the executive is called today, the test-step and gate rules, where a
per-pause count can be derived, and how flow calls Gemini today. The earlier recommendation (keep a per-epic
driver, retire the manager behind an owner wait node) stays superseded; the
evaluation that led there is kept in sections 3.6 to 3.8 and under
`### Review history`, which now also holds the review of the `892877e`
draft. A fresh cross-model review runs on this revision and after any major
change.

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
2. **It decides from the product seat, by default in a fresh call each
   time.** The window the owner talks to (the root agent) talks with the
   owner, keeps the owner's standing instructions and holds on disk word for
   word, and sends. Each judgment about a pipeline (a plan, an interview
   answer, each reply in a debate, the gate, an epic change, a batch of
   follow-ups) goes through one helper: a packet file in, a verdict file
   out. By default a fresh agent reads the packet, writes one verdict and
   exits. One config key makes the window itself the reader instead, and
   everything after the verdict is the same either way. The packet holds
   the charter, the product brief, the owner's standing instructions, the
   plan or PR, sibling plans, the epic design and the whole thread with
   that pipeline, each in full. It does not review code.
3. **A pipeline accepts its messages by who sent them.** Grants, rulings and
   the answer relay are deleted. The headless executive's packet builder,
   mechanical checks and judge are kept and become that decision helper. One
   small check runs before a message leaves. Two limits stop a long
   unattended run: 5 exchanges with one pipeline at one pause, and 20
   pipeline runs committed since the owner last spoke.
4. **It merges what it approves, and it audits the test steps.** The owner
   accepted, for now, that merging is a check: the PRs that merge without
   the owner are the ones whose steps are all ticked, now checked for fit
   first. What moves gate work off the owner is the audit. At the gate the
   decision classifies every unticked step. A step that truly needs the
   owner (a subjective judgment, an external resource, a one-way action)
   comes to the owner with the evidence. A step that could be automated goes
   back to the pipeline to run and tick with evidence. The orchestrator
   never ticks a step itself.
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
   learnings log, and so does a pipeline error that keeps recurring, as a
   proposed change to a flow skill.
8. **A second model checks it where it acts alone.** Before a merge is
   released, and before an unsure verdict or a stalled debate comes to the
   owner, Gemini reads the same packet. If the two agree it acts; if not,
   the owner gets both positions. Proposed, not yet confirmed (Q35).

The smallest version worth using is `f2`, with `f1` beside it. The trial that
decides whether to build the epic features uses `f2` and `f4` together (Q26).
The rest is ordered in section 3.16.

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
   through the decision helper, by default with one fresh model call, over a
   packet file built from disk that holds each document in full; WHEN the mechanical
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
   evidence, and SHALL NOT tick any step itself; WHEN a step needs the
   owner, the pipeline could not run a step sent back, or a one-way path
   changed it SHALL NOT release the PR and SHALL bring each open step, the
   evidence and a recommendation to the owner in one message; WHEN the owner
   replies in the orchestrator's window THE SYSTEM SHALL carry that line
   word for word to the pipeline, which merges only if the line says to
   (release tests, including a refusal on one unticked step and one on a
   migration path; audit tests on a labelled subjective step and on a
   runnable one).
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
    runs committed since the owner's last message (a plan approval or a
    launch, counted once per pipeline) reach the limit (default 20), or the
    day's spend on decision calls reaches its limit THE SYSTEM SHALL stop
    acting, keep watching and send one summary that states the count and
    the dollars it has committed; a message the owner types SHALL reset both
    counts; there SHALL be no limit on messages across pipelines (guard
    tests on each counter, including five exchanges with one pipeline while
    a second pipeline is still driven).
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
    path except on a message that carries, word for word, a line the owner
    typed after that escalation was shown, copied by the helper and read by
    the receiving pipeline (existing lint anchors; guard tests).
17. THE SYSTEM SHALL read every limit above, the decision mode, and the
    decision call's model and effort, from keys in `~/.flow/config.json`,
    each with a documented default (config reader tests).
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
21. WHEN a one-way screen stops a decision THE SYSTEM SHALL log the word
    pattern or the path that caused it, and WHEN the repo's committed list
    names a pattern to ignore THE SYSTEM SHALL skip that pattern in that
    repo only (log fixture; ignore-list fixture).
22. WHEN the decision mode is `fresh` THE SYSTEM SHALL have a fresh headless
    agent read the packet file and write the verdict file; WHEN it is
    `window` THE SYSTEM SHALL have the orchestrator's window read the same
    packet file and write the verdict file; in both modes the same schema
    check SHALL accept or reject the verdict, and the checks, the send and
    the log line after it SHALL be the same code (one test that runs both
    modes against one schema).
23. WHEN a verdict refuses, or asks for more information THE SYSTEM SHALL
    let the window add one labelled note that names its source to the packet
    and run one new call, and SHALL bring the decision to the owner if that
    call does not settle it; THE SYSTEM SHALL never send an approval that no
    verdict gave, and no verdict SHALL pass a failed mechanical check
    (helper tests: a second re-ask refuses; a hand-written approve refuses).
24. WHEN a decision finds a pipeline error (a mis-gated step, a deviation
    the PR does not declare, an agreed condition missing from the PR, a
    claim with no evidence, an open question answered by a guess) THE
    SYSTEM SHALL redirect the pipeline when the fix is clear and reversible,
    raise it to the owner otherwise, and log the error with its type; WHEN
    one type recurs in a repo THE SYSTEM SHALL add one entry to the
    learnings log proposing a change to a flow skill (decision-prompt lint
    anchor; log fixture; learnings fixture).
25. WHEN a gate decision would release a merge, an approve fails only the
    confidence bar, or a debate reaches the exchange limit, and the second
    opinion is on THE SYSTEM SHALL have a model from another vendor read
    the same packet and write a verdict the same schema accepts; SHALL act
    only when both verdicts approve; SHALL bring both positions to the
    owner when they differ; SHALL never act on the second verdict alone;
    and SHALL proceed on the first verdict with a logged note when the
    second model cannot be reached (helper test with a stubbed second
    reader for each of the four outcomes).

Before and after, from the owner's seat:

| Situation | Today | After this epic |
| --- | --- | --- |
| Starting supervision | Up to four things: `flow manage` (all repos, shallow), `flow epic run <slug>` and `flow epic manage <slug>` per epic, and `flow grant` typed in a plain terminal. | `flow manage "<what to drive>"`, once per repo. |
| A plan waits for approval | The owner reads it and approves in the pipeline's window. On 2026-12-04 eight plans were waiting, four of them for 20 days or more. | A fresh call per plan approves or redirects reversible plans from the product seat, with conditions, once the mechanical checks pass. One-way doors, taste and anything it is not highly confident of arrive as one recommendation the owner can accept in a word. A plan that was already waiting more than 7 days when the orchestrator started is listed, not approved. |
| A pipeline asks interview questions | The owner answers, or accepts the pipeline's defaults. | A fresh call weighs each default from the product seat, accepts the sound ones as they are, and answers what the charter and brief settle. Pure taste comes to the owner. |
| A PR is ready, every step ticked | It merges itself, unseen by any supervisor. | The same PRs merge without the owner, now after a check of deviations and fit. One that changes a migration, infrastructure or workflow file comes to the owner instead. |
| A PR is ready, a step unticked | It waits for the owner, who ticks the box or confirms an override in the pipeline's window. Often the step could have been run by the agent. | Each open step is classified. One that could be automated goes back to the pipeline, which runs it and ticks it with evidence. Only a step that truly needs the owner (a subjective judgment, an external resource, a one-way action) comes to the owner: one message with the step, the evidence and a recommendation, and one reply in the orchestrator's window releases it. The orchestrator ticks nothing. |
| A pipeline makes a mistake of process | The owner finds it by reading the PR, or nobody does. In the field record an agreed condition was missing from a PR until the gate. | At every pause the decision looks for it: a mis-gated step, an undeclared deviation, a missing agreed condition, a claim with no evidence, a question answered by a guess. It redirects when the fix is clear and reversible, and tells the owner otherwise. A type that keeps recurring becomes a proposed change to a flow skill. |
| An epic's next feature | Launched by a sequencer window or by a driver step the owner asks for. | Launched by the orchestrator, from a command with no model that says what is safe to start. |
| An epic has to change midway | The owner works out the new order across several windows and opens an amend PR by hand. Amend PR #816 has been open since September. | The owner says it once, or the orchestrator notices. A reviewed PR changes the plan, siblings the change invalidates are held, and the owner gets the new order in three lines. |
| A new pipeline appears mid-epic | Nothing relates it to the epic. | Its request and plan are read early and any dependency is reported. |
| After a merge | Unticked candidates and unfiled untracked items are deleted by `flow done`. | Every loose end is in one ledger per repo and gets one outcome: folded into the epic, bundled, filed, dropped with a reason, or escalated. |
| The owner corrects something | Lost unless the owner edits the charter by hand. | One entry in a durable log, used as guidance at once, and turned into a charter line or a drafted flow issue on the owner's yes. |
| Nothing is happening | The manager's waiter costs nothing; a driver improvises waits that die with the session; a dead waiter goes unnoticed. | Costs nothing. The waiter's heartbeat age shows in `flow ls`. |
| The supervisor stops or dies | The manager's waiter died on 2026-12-01 and nothing reported it. | `flow ls` shows the heartbeat's age, and each PR the orchestrator was holding announces itself as gated, naming the orchestrator as unavailable. |
| A long unattended run | No limit on a driver. A daily dollar limit on executive reviews. | It may go back and forth with one pipeline 5 times at one pause; then only that pipeline waits, and the owner gets both positions in a few lines. It stops acting altogether after it has committed 20 pipeline runs (about $930 at the recorded median) or reached the day's limit on decision calls, and sends one summary. Any message from the owner resets the counts. |
| Windows that need attention | Each pipeline's window, a manager window, a driver window per epic, a sequencer window per epic. | One orchestrator window per repo. A pipeline's window only when the owner chooses to go there. |
| Where an approval is typed | The pipeline's window, or `yes #N` in the manager under a relay grant. | Nowhere, for reversible calls. In the orchestrator's window for escalations, including a PR with an unticked step. The pipeline's window still works. |
| After `/clear` or a compaction | About 74,000 characters of history with standing instructions three times each (driver); a model-written note (manager). | In the default mode nothing a decision depends on lives in the window. The owner's standing instructions, holds and open escalations are on disk, word for word, and every decision reads them from there. |
| Changing how it decides | Not possible. | One config key switches between a fresh agent per judgment and the window itself. The packet, the verdict's shape, the checks, the send and the log do not change. |
| Who checks the supervisor's own judgment | Nobody. A plan has a review by another model; an approval or a release decided by Claude has none. | Before a merge is released, and before an unsure verdict or a stalled debate reaches the owner, Gemini reads the same packet. Agreement acts. Disagreement comes to the owner with both positions. Gemini alone approves nothing. One config key turns it off or widens it (proposed; Q35). |

**Lost:** rulings that a pipeline verifies itself, and `flow grant` (a pipeline will now act on any logged message that carries its repo's orchestrator name); the rule that no supervisor causes a merge; the rule that an unticked step waits untouched until the owner acts (a decision made outside the pipeline now reads each open step and may send one back to be run; it can add to what gets run and ticked with evidence, and never tick or remove a step itself); the executive review at the pipeline's own pause under a grant (its packet, checks and judge are kept and called by the orchestrator instead), the executive's fixed limit of four challenge rounds (now 5 exchanges per pause, a config key) and the executive's reorder of a launch wave; the sequencer window and its live board; `flow epic run`, `flow epic manage` and the per-epic driver window; `yes #N` handles and manager proposals; the daily reminder; the stop after every plan approval (an approval the owner types in a pipeline's window stops for a fresh context only when it asks for one; an approval from the orchestrator never does, because no session can clear itself and the orchestrator does not type into a pipeline's pane, so that pipeline builds on its planning context); automatic merging for pipelines the orchestrator drives (a merge now waits for a wake and a decision call); the rule that a form in the pipeline's own window is the only way to merge past an unticked step (the owner's reply in the orchestrator's window, carried word for word, also counts; Q27); and one manager across all repos (one window per repo in this version).

## 3. High-level design

### 3.1 What each role can do, cannot do, and why

| | Global manager (`flow manage`) | Epic-run driver (`flow epic run <slug>`) | Epic sequencer (`flow epic manage <slug>`) |
| --- | --- | --- | --- |
| What it is | One Claude session for the whole machine, started outside any repo | One Claude session per epic, started in the epic's repo | A Bun process per epic; no model |
| How it wakes | A zero-token waiter (`flow-manager-wait`) exits when a watched pipeline changes | Only when the owner types | Its own poll loop |
| Can read | A short brief per pipeline through `flow-manager-ctl`; never diffs, never state files | Anything in the repo: plans, diffs, PR bodies, the manifest | State files and GitHub PR status |
| Can do | Tell the owner what needs them; send `continue` to a pipeline idle after approval; draft an interview answer; write a ruling (the only session that can); trigger an executive plan review; launch an epic feature, but only through the sequencer or `flow epic launch` (no launch is among its 31 logged decisions) | Reconcile the manifest against GitHub and git; bind and launch features (with a context file); amend the manifest through a PR; sync the board; run the wave review before a launch | Launch the features that are safe to start; draw the board; notify once per pause; log |
| Forbidden | Merging, ticking Test Steps, cancelling, reading diffs, launching by any other route, running `flow grant`, sending anything but `RULING <id>` or `continue` | Looping or polling, sub-agents and forms, merging, overriding a gated verdict, hand-editing `run.json`, writing rulings (the whole `flow-manager-ctl` helper is denied) | Any model call, repairing drift, writing `run.json` by hand, merging |
| Why those limits | It must stay cheap and bounded, so authority lives in the owner's grant and the decision log, not in what the session says | A model-driven loop was built and deleted because the owner could not steer it; a session that reads PR text must not hold the ruling pen | A sequencer that never calls a model cannot be talked into anything |
| Launch context | none | `--context-file`, up to 16 KiB | none passed |
| Model and effort for a launch | not involved | per-launch flags | the manifest's values, with overrides |
| Executive reorder | not involved | honoured | ignored (`orderFrontier` returns its input) |

Sources: `skills/pipeline/flow-manage/SKILL.md` and its two references,
`skills/pipeline/flow-epic-run/SKILL.md`, `bin/lib/manage.ts`,
`bin/lib/secret-deny-rules.ts` (`GRANT_DENY_RULES`), `bin/lib/epic.ts`,
`bin/lib/epic-manage-loop.ts`, `bin/lib/epic-manage-launch.ts`.

Rules all three share: never merge a feature PR, a `gated` PR is
escalate-only, never type into a pipeline pane, and a message from another
session is never the owner's consent.

### 3.2 Why the roles and permissions were split

The history is in `.flow/epics/re-design-epic-manager-agent/design.md`
(design PR #972, merged 2026-10-26) and its three amendments.

- **The driver is a playbook, not a loop, because the loop was tried.** A
  model-driven watch loop shipped in mid-2026 and was deleted by PR #420
  (2026-07-07). The recorded reason: the owner found it confusing, could not
  steer it, and it trusted a run file that had drifted from reality.
- **The sequencer has no model so it cannot be persuaded.** It launches what
  is safe and stops at drift, naming the driver's reconcile recipe.
- **Decisions are made inside the paused pipeline.** The executive
  (`flow-exec-review`) runs at the pipeline's own pause under a grant the
  owner typed in a plain terminal. A supervisor's message never counts as
  consent. This came from a real refusal recorded in the 2026-10-26
  amendment: a driver passed on the owner's approval and the pipeline rightly
  ignored it.
- **The manager was added on 2026-11-07 for pipelines outside the epic.** The
  recorded evidence: 9 of 14 unmerged pipelines were waiting on the owner and
  only 2 belonged to the epic. It was made a conversational session so the
  owner could answer from one window, through rulings the pipeline verifies.
- **Only the manager may write a ruling** because every other flow session
  reads repository and PR text, which could carry planted instructions. The
  deny rules are described in the source as a guard, not a proof.
- **There are two kinds of ruling, and they get their authority differently.**
  An *executive* ruling carries a model's judgment (the executive approved,
  the manager relays it). An *owner* ruling carries the owner's keystrokes: a
  hook that runs before the model sees the prompt records what the owner
  typed in the manager window, the model is denied any write to that record,
  and the writer accepts only an exact `yes #N` for an approval, or a line
  with "redirect" or "instead of" naming the pipeline. An approval carries no
  free text. A redirect does, and sends the pipeline back to planning with
  it. One gap: for an owner redirect the writer checks the owner's intent but
  takes the text from the session, not from the owner's line
  (`bin/lib/manager-owner-words.ts`, `bin/lib/manager-rulings.ts`).

The split is deliberate and its reasons are sound. What changed since is the
evidence about which half earns its cost.

### 3.3 Where two roles do the same thing

| Duty | Who does it today | Finding |
| --- | --- | --- |
| Wave review after an epic merge | Written in both the manager's decision table and the driver's launch-next step 0 | The only rule written twice. The helper skips a repeat, so the cost is duplicated text, not duplicated spend. It has never run in the field. |
| Watching for changes | Sequencer loop, manager waiter, and the driver's improvised waits | Three watchers, one of them unsupported. Only the sequencer's health shows in `flow ls`. |
| Telling the owner what needs them | Pipelines announce `gated`, `needs-human` and a browser retry themselves. Every other pause is announced only by a sequencer or the manager's waiter. All of it is opt-in (`FLOW_NOTIFY=1`). | Notifications are deduplicated through a shared log key. A plan pause in a pipeline with no sequencer and no manager scope is announced by nobody. |
| Moving an approved pipeline on | The owner (`continue` or `/clear`); the manager (a peer `continue` after ten idle minutes) | An executive approval and a relayed approval already skip this stop and continue in the same turn. |
| Launching an epic feature | Sequencer and driver | Model and effort reach both paths through the manifest. Free-text context reaches only the driver's. |
| Carrying context to a pipeline | Driver context files and peer messages; manager rulings | A peer message is context only, so anything agreed that way has no durable home. |
| Applying a change to the epic | Driver's amend-manifest recipe; manager proposals (and the unbuilt follow-up routing) | Overlap exists only in unfinished work. |

The overlap in capability is small. The two sessions differ in depth and
reach: the manager is shallow, global and rule-bound; the driver is deep,
local to one repo and directed by the owner in conversation.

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

Options 1 to 7 are the earlier set, shortened. Options 8 to 10 came with the
owner's redirect: 8 is the direction the owner chose, as it was first
drafted, and 9 and 10 are the two structurally different alternatives from a
design Gemini wrote without seeing any proposal. Option 11 is new in this
revision. Both reviewers of the last draft found, independently, that 8 and 9
are not exclusive; 11 is the two combined, and it is the design in this
document.

**Option 1. Leave the roles as they are.**
For: free, strands nothing. Against: none of G1 to G3 is met, and five
recorded defects stay. Would change my mind: a second epic with no lost
condition, no hand-built wait and no unwatched pipeline. Excludes every other
option.

**Option 2. Keep three roles, one owner per duty, fix each defect at its
cause.** For: every change answers a recorded failure. Against: three roles
and two rule books remain; nothing decides for the owner. Would change my
mind: evidence that the defects come from the split itself. Three of its
fixes are kept under every option below (section 3.14, D11).

**Option 3. One manager window for everything, still acting through grants
and verified rulings.** For: one window. Against: every action needs a grant
typed in a plain terminal and a ruling the pipeline verifies, and the owner
typed no grant for flow in 18 days. Would change my mind: the owner using
grants once they are explained. Excludes 8.

**Option 4. Each driver gets a waiter and the full ruling pen; the manager is
retired.** For: the owner already talks to the driver. Against: one driver
per epic is still several supervisors, and pipelines outside an epic lose
their watcher. Excludes 3, 5 and 8.

**Option 5. No model-driven sequencing: sequencer, executive, and the manager
for pauses.** For: cheapest. Against: the opposite of G1; it deletes the
judgment that caught real defects. Excludes 4, 6, 7 and 8.

**Option 6. The driver is the only conversational supervisor; the relay is
removed; the owner answers in pipeline windows.** For: simplest of the
earlier set. Against: the owner still decides everything, in more windows.
Excludes 3, 5, 7 and 8.

**Option 7. As 6, but the driver passes on the owner's own typed answer.**
For: approvals with no window switch, with verified rulings kept. Against: it
relays the owner's decisions and makes none; it keeps the relay machinery and
a driver per epic. This was the earlier draft's first choice. Excludes 3, 5,
6 and 8.

**Option 8. One orchestrator per repo, as first drafted: one long-lived
session that reads, decides and sends, trusted by its name, bounded by one
pre-send check and a leash.**

- Strongest case for: it meets G1 to G3 together with one window and one
  model context, and it keeps the work that caught defects in the field
  (comparing sibling plans, checking agreed conditions at the gate, carrying
  context into launches).
- Strongest case against: every decision is made from a context that grows
  for days. The main conversation's cache lives one hour
  (`docs/token-spend-analysis.md:141`). A pipeline's four working phases sum
  to about 77 minutes of medians (same file, line 189), and the stretch
  between a plan approval and the gate is about 68 of them (27.3
  implementing, 2.4 verifying, 9.0 waiting on CI, 28.9 reviewing). So a
  session that wakes at a plan pause and again at the gate re-buys its whole
  accumulated context on most wakes. The vendor's own note is that quality
  degrades as a conversation grows (line 67). A persistent manager session
  woken by a watcher was PR #972's first pass, and it was replaced after
  review (`.flow/epics/re-design-epic-manager-agent/design.md:8`). It also
  needed a context pause that waited for the owner to type `/clear`.
- Would change my mind: measured wakes that mostly land inside the cache
  hour, and a week of decisions that show no drift as the session ages.
- Superseded by 11, which keeps its window, its checks and its limits. It is
  not thrown away: Option 11's decision mode `window` is this option's
  deciding half behind the same packet and the same checks, one config key
  away.

**Option 9. No long-lived session: a watcher with no model, and one headless
model call per event.** Each pause or merge starts a fresh call over a packet
(charter, plan or diff, epic plan, log) that returns approve, redirect,
launch, amend or escalate.

- Strongest case for: no context growth, no clear or compaction to survive,
  and every decision is made from the same inputs.
- Strongest case against: there is no window to talk to, so "at my direction"
  and "also cover pipeline X" need a second surface, and every steering act
  becomes a terminal command. Every event pays to load the packet from
  nothing. The headless executive is this pattern, and its one field attempt
  was skipped on a failed precondition, so its judgment is untested.
- Would change my mind: the owner preferring commands to a conversation.
- Excludes 8 as drafted. Combines with 8's window; that combination is 11.

**Option 10. No orchestrator: pipelines coordinate themselves.** Each
pipeline reads sibling plans and the epic plan, approves its own reversible
plan under a config flag, and launches unblocked features when it merges.

- Strongest case for: no extra window, no waiter, no messages.
- Strongest case against: nothing holds the view across pipelines, which is
  exactly what a mid-epic change needs; the product-seat judgment would be
  made by the session with the technical bias the owner wants challenged.
- Would change my mind: nearly every orchestrator decision turning out to be
  a single-pipeline approval, with a cross-pipeline call less than once per
  epic.
- Excludes 8, 9 and 11.

**Option 11. A thin window the owner talks to, and a fresh model call for
every decision: 8's window with 9's decision call.** The design in this
document.

- What it is: one Claude Code window per repo, started with `flow manage`,
  running the skill. Its context holds the owner's talk, standing
  instructions, holds and escalations. On each wake it runs one helper per
  changed pipeline. The helper builds a packet file from disk, and by
  default makes one headless call through `flow-claude-headless` that
  writes a verdict file; the helper then checks the verdict and prepares the
  message to send. A config key makes the window read the packet and write
  the verdict instead. No new daemon and no custom chat program.
- Strongest case for: it is the only option that meets G1 to G3 together,
  and it removes Option 8's weakest assumption instead of monitoring it. In
  the default mode no decision depends on what the window remembers, so a
  clear, a compaction or a restart loses nothing, and a decision can be
  replayed from its packet. It reuses what exists: the executive's packet
  builder, mechanical checks and judge become the decision helper, with
  their tests.
- Strongest case against, which is the owner's own question: one context
  that has watched everything may decide better than a fresh agent that
  sees only what was put in front of it. The driver that caught the
  recorded defects was such a context. The judge sees only what the packet
  holds: something the owner said in conversation reaches it only once it
  is recorded as a standing instruction. The answer in this design is to
  put documents in the packet whole, never summarised, to let the fresh
  agent read records itself, and to keep the other mode one key away
  (Fork 1). Also against: every decision pays to load its packet from
  nothing, and no decision call has ever run to a verdict in the field, so
  both its cost per decision and its judgment are unmeasured. A pipeline
  still obeys any logged message that carries its orchestrator's name.
- Would change my mind: the replay of recorded pauses showing the window
  mode catching more than the fresh mode (Q32); decision calls costing more
  per day than a long session would have (`f2` logs each call's cost from
  its first day); the owner reversing more than one in ten of its approvals
  in the first two weeks (the status table counts them, requirement 20); or
  a second person or a remote session gaining access to this machine.
- Combines 8 and 9, and 2's three fixes. Excludes 3 to 7 and 10. A
  three-part variant from the review (a repo daemon, a per-wake worker and a
  custom chat program) was rejected: it is three new mechanisms where the
  owner's simplicity rule asks for fewer.

### 3.7 Ranking

The owner chose one orchestrator per repo on PR #1104, which is Option 8 as
it was then drafted. Both reviewers then showed that its decision-making half
was the weaker of two compatible designs. Option 11 keeps everything the
owner chose (the command, the window, talking to it in plain words, merging,
epics as a mode) and changes only where a decision is computed. The ranking
below tests that against the restated goal.

| Rank | Option | G1 delegation | G2 one model | G3 live epic changes | G4 simplicity | G5 cost | G6 bounded damage |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **11** thin window, fresh call per decision by default | Approves, answers, merges, re-plans, audits test steps | One command, one window per repo | Reviewed PRs it opens and can merge | One helper and one contract for every judgment; one key switches who reads the packet | Nothing when idle; one packet per decision, limited per day | Mechanical checks before an approval, pre-send check, two limits, one-way doors to the owner, auto-merge off |
| 2 | 8 one long-lived session | Same decisions | Same | Same | One context, then needs a context pause | Nothing when idle; a growing context re-bought on most wakes | Same checks, applied by a context that drifts |
| 3 | 9 headless call per event, no window | Same decisions | No window to talk to | Possible, with no conversation | Few mechanisms, but a second surface for steering | A packet per event | Same checks |
| 4 | 3 one manager with rulings | Only under grants | One window | Not designed | Keeps all of today's machinery | As 8 | Strongest |
| 5 | 2 then 7 | Relays, decides nothing | Driver per epic | Driver recipe, by hand | Keeps the relay | A driver turn per approval | Strong |
| 6 | 2 then 6 | None | Driver per epic | By hand | Simplest of the earlier set | Low | Strong |
| 7 | 10 pipelines coordinate | Self-approval | Nothing to start | No shared view | Fewest mechanisms | Lowest | Weak |
| 8 | 2 alone | None | Three roles | By hand | Three roles | As today | Strong |
| 9 | 1 leave as is | None | Three roles | By hand | As today | As today | Strong |
| 10 | 4 | Rulings per driver | Driver per epic | By hand | More pens | As today | Weaker |
| 11 | 5 | None by design | Manager | None | Few mechanisms | Cheapest | Strong |

**Ranking: 11 > 8 > 9 > 3 > 2 then 7 > 2 then 6 > 10 > 2 alone > 1 > 4 > 5.**

**What the earlier rankings missed.**

1. **They treated the constraints as fixed.** The request said never merging,
   escalate-only at the gate and verified rulings all stay, so Option 3 lost
   because one session would hold the ruling pen and repository writes
   together. The owner has since dropped verified rulings and allowed
   merging. Without a ruling pen, that objection has nothing to stand on.
2. **They optimised where consent is typed.** The owner wants not to type
   consent at all for reversible calls. Options 6 and 7 differ only in which
   window the owner types into.
3. **They read the manager's zero rulings as a verdict on the manager.** It
   was a verdict on the ceremony. Across 18 days the owner never typed a
   grant for flow, and still wants a manager that acts.
4. **No option addressed an epic that changes midway.** The owner names this
   as one of the biggest reasons for the request.
5. **They counted roles, not mental models.** A sequencer and a driver are
   cheap to run and still "a confusing mental model" as two manager-like
   things.
6. **The last draft ranked 8 and 9 as exclusive.** It chose the session
   because the owner asked to direct it in conversation. That needs a window
   to talk to. It does not need every decision to be made inside that
   window's context.

**What they got right, and this design keeps.** The driver's judgment was the
supervisor work with recorded value, so the orchestrator does that work and
may read what it needs. The loop PR #420 deleted trusted a drifted run file
and could not be steered, so launches are decided by a command with no model
that checks GitHub first, every decision is logged with how to undo it, and
the limits return control to the owner. One long session's context was
Option 3's open risk and Option 8's weakest point; Option 11 removes it in
its default mode.

**The owner's question about the top two ranks.** After reading this
ranking the owner asked whether a fresh call per decision performs worse
than one context with broad awareness. Neither has been measured on flow.
The published evidence, the cost arithmetic and the measurement that will
decide it are under Fork 1 in `## Decision analysis`. The owner accepted
the fresh call as the default on one condition, which is now a requirement
(22): switching to the other must be easy.

### 3.8 The request's candidate list, and how this design was reviewed

| Candidate in the request | Outcome now |
| --- | --- |
| Give each driver a waiter and rulings, retire the manager | Rejected. The waiter is kept; drivers and rulings both go. |
| Leave the roles as they are | Rejected, rank 9. |
| No model-driven sequencing | Rejected as a whole, rank 11. One part is kept: what is safe to launch is computed with no model. |
| Keep both, split ownership strictly | Superseded. Three of its fixes are kept (`f1`). |
| One manager window; the epic playbook becomes a mode | Adopted, with three changes the candidate did not have: one window per repo, started inside the repo; authority by identity instead of rulings; and decisions made by a fresh call instead of in the window. |

The request asked for a reviewer who sees the facts and options but not the
ranking. Two blind judge runs did that for the first draft. A two-reviewer
cross-model review then read the whole second draft. For the redirected
design Gemini wrote a design from the owner's goal alone, and then attacked
an outline of it; those points are under `### Review history`. A second
two-reviewer cross-model review (Gemini 4 Carbon and Claude Opus 5.5, all
seven lenses each) then read the redirected design as committed at
`892877e`; every point it raised is under `### Review history`. The owner
then redirected the design a second time, on `7ea595a`. The cross-model
review runs again on this revision, before the plan is merged, and again
after any major change; its record is appended under `## Decision analysis`
when it has run.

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
| A PR has a step only you can judge | "merge it, I checked the chart" (or tick the box on the PR and say "done") | the orchestrator's window |
| It has gone back and forth 5 times with one pipeline | "yes" to its recommendation, or your own decision | the orchestrator's window |
| An epic must change | "add X to the epic before f4", "drop f6" | the orchestrator's window |
| Something should hold from now on | "wait on B until I have tested A" | the orchestrator's window; it is stored word for word |
| You disagree with something it did | say so; it undoes what can be undone and logs the correction | the orchestrator's window |
| Review what it has learned | "review learnings" | the orchestrator's window |
| Change who makes the judgments | set `manager.decisionMode` to `window` or `fresh` | `~/.flow/config.json` |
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
  Call->>Call: mechanical checks, then one model call over the packet - charter, brief, your standing instructions, the plan, sibling plans, each in full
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
    Orch->>Pipe: message carrying your line word for word
    Pipe->>GH: the pipeline reads your line and merges its own PR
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

**Where it stops for you.** A plan, a merge or an epic change that names a
one-way action or touches a one-way path (migrations, infrastructure,
workflow files). A plan that fails a mechanical check a redirect cannot fix.
A question of pure taste that neither the charter nor the brief settles. Any
decision it is not highly confident of, after at most one re-ask. A test
step that truly needs you (a subjective judgment, an external resource, a
one-way action), or one the pipeline was sent back to run and could not. A
pipeline error whose fix is not clear and reversible. A merge or an
approval on which the second model disagrees. A plan that was
already waiting more than 7 days when it started. A review question on an
epic change, or work it invented. Starting an approved epic. A production
write. Five exchanges with one pipeline at one pause, which stops only that
pipeline. Twenty runs committed, or the day's spend on decision calls,
which stops everything it does until you speak.

### 3.10 Every constraint that remains, why, and what it costs

| Constraint | Why it exists | What it costs |
| --- | --- | --- |
| One-way doors come to the owner: production writes, deploys, spend, anything irreversible | A wrong call cannot be undone with a revert | Two screens with no model find them. A word list (`ONE_WAY_ACTION_PATTERNS`) runs over the commands a plan's tasks and test steps name. It matches on doubt, so a step that quotes `gh pr merge`, `flow eval`, `--max-budget-usd`, "billing" or "subscription" also comes to the owner; flow's own plans quote the first three, and this epic's `f4` will. A path list runs over the paths a plan names and the files a PR changes: migrations, infrastructure, workflow files. Of econ-data's last 40 merged PRs (sampled 2026-11-07), 5 applied a migration on merge and 11 applied Terraform or monitoring changes, so up to 16 in 40 PRs there will come to the owner at the gate for this reason alone. The screens start strict, as the owner agreed: every stop is logged with the pattern or path behind it, and after two weeks of that log the owner narrows them per repo through a committed list. Section 3.18 walks three PRs through them. |
| It sends messages; it never types keystrokes into a pipeline's pane | Keystrokes land in whatever the pane is doing at that moment; a message arrives as a turn the pipeline can weigh | It cannot clear a pipeline's context or answer a form in a pipeline's window. This is why merging works by releasing a hold. The rule is about pipeline panes: flow's own hook already types a resume line into the orchestrator's own window after a clear. |
| It never ticks a test step | The merge guard exists because a supervisor once relabelled unticked functional checks and merged a broken feature | A step is ticked only by the pipeline that ran it, with evidence. A step that truly needs the owner comes to the owner, with the evidence attached, and one reply releases the PR (Q27). |
| The second model alone approves nothing, and its disagreement stops a release (D14) | A second reader is there to catch what the first missed, not to outvote it; the owner's subscription model was never given the owner's authority | A merge the orchestrator releases waits 5 to 14 more minutes for the second read, and each read uses subscription quota. A wrong disagreement costs the owner one reply. When agy cannot be reached the release goes ahead on the first verdict, with a note in the log and the status table |
| At the gate every unticked step is classified; a runnable one goes back to the pipeline, and a step labelled as a subjective sign-off or an owner decision is never sent back | Flow's own rule says a step whose only unmet preconditions are local and reversible is runnable, not manual (`references/output-style.md:154`), and pipelines break it often enough that the owner named it. The labels exist because an agent must not tick a judgment of taste | One more round at the gate for each PR with a runnable step: the pipeline re-runs its test-step pass and returns. If the classification is wrong in the cautious direction the owner sees a step an agent could have run; in the other direction the pipeline replies that it cannot run it, and it comes to the owner anyway (Q30). |
| At every pause the decision looks for pipeline errors of product and process, redirects when the fix is clear and reversible, and raises the rest | The owner: the manager should be "aware of the possibility of pipelines making errors". The field record has one: an agreed condition missing from a PR until the gate | Part of the same decision call, so no extra call. A wrong "error" costs the pipeline one exchange to rebut. Each one is logged with its type (D13). |
| Every judgment goes through one helper: a packet file in, a verdict file out. By default a fresh agent reads the packet; a config key makes the window the reader | A days-long context costs more on a wake that misses the cache and may decide worse as it grows; a decision made from a file can be replayed and compared. The owner accepted the fresh call provided the other option stays easy to reach | One headless call per judgment in the default mode, limited to $3 each today and by a daily limit. What the owner says in conversation counts in a fresh decision only once it is a standing instruction on disk. Two modes mean one test that runs both (requirement 22). |
| The window cannot turn a refusal into an approval. It may add one labelled note with its source and ask again, once; it may always hold or escalate | An approval that comes from the window's recall of a long conversation cannot be replayed, and it is the weakness the fresh call exists to avoid | When the window knows something the fresh agent did not, that costs one more call. When the second call still refuses, it costs the owner one reply (section 3.17). |
| Mechanical checks run before any approval: a current cross-model review by another model, a passing plan lint, file references that resolve, no open question marked for the owner, a recommendation of Proceed, no one-way action | They exist already (`checkPlanPreconditions`), cost no tokens, and mean no plan is approved on one model family's say-so | A plan that fails one is redirected to fix it or comes to the owner. A repo with no cross-model reviewer available gets no orchestrator approvals at all (Q13). |
| Every message passes one check before it leaves: in scope, not in watch mode, stamped with the pause it answers, the body the helper prepared for a logged decision, under the limits | Each line answers one failure a reviewer found: a stale approval landing on a new plan, a watch-only session acting, a window that rewords a verdict | About 150 lines (estimate) and no tokens. A refused message costs one more turn. |
| The pipeline checks the stamp and the decision log again when the message arrives | The sender cannot see a pause that changes while a message is in flight, and a message nobody logged did not pass the check | About 40 lines (estimate); one helper call per message. |
| Every decision is logged with its reason and how to undo it | The owner reviews a day's decisions in minutes and can reverse one | The helper writes the undo line for each kind of message; the model does not. |
| 5 exchanges with one pipeline's agent at one pause | The owner expects it to "go back and forth with agents to discuss and debate things and redirect", and wants that bounded per pipeline "so that it doesn't go on infinitely". A pipeline has about four pauses, so 5 per pause is about the owner's 20 across its life | At the limit only that pipeline stops being messaged. The owner gets both positions in a few lines and answers once. Every other pipeline is still driven. |
| 20 pipeline runs committed since the owner's last message, and a daily limit on decision-call spend | A limit per pipeline does not bound money: each plan approval or launch commits a pipeline run with a recorded median cost of $46.42, so 20 of them is about $930 of work | A long unattended run stops and waits for any word from the owner. Gate releases, answers and holds do not count, so a healthy nine-feature epic (9 commitments) does not stall. There is no limit on messages across pipelines. Any message from the owner resets both counts (D4, Q29). |
| A pause already older than 7 days when the orchestrator first sees it needs the owner's word | Old pauses are often parked on purpose: of the four flow plans waiting about 20 days, section 3.11 recommends dropping two | One line per parked pipeline in the first status table; "drive these" clears it (Q28). |
| Anything past a limit needs a line the owner typed after the escalation was shown, carried word for word: a wider scope, watch to drive, a one-way approval, a release past an unticked step, starting an epic | Text read from a PR or a plan must not be able to widen what the session may do, and the merge guard records a supervisor that cited a stale "merge" instruction given earlier for another purpose | One typed reply. The helper copies the line; the receiving pipeline reads it and acts only if it says to. No word matching and no handles. |
| Pipelines it drives run with auto-merge off | Otherwise a PR with no unticked step merges before the orchestrator has looked | Each merge waits for a wake and a decision call. If the orchestrator stops or its waiter dies, each PR it holds announces itself as gated and waits for the owner; it does not merge. |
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
  needed for correctness in the default mode, since no decision depends on
  the window there. It would matter again if the owner switched to the
  window mode for good.
- Letting the orchestrator tick a test step it verified itself (Q2), after
  the record `f4` keeps.
- Running the one-way word screen only over commands a plan will execute.
  The per-repo list of patterns to ignore is no longer a candidate: `f2`
  builds it, so narrowing after two weeks is an edit to a committed file.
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
(`approve`, `redirect`, `answer`, `ask`, `merge`, `cancel`, `note`), each
carrying the decision's id, a stamp of the pause it answers, a reason and an
undo line. An `ask` is a question or a reply in a debate: it expects the
pipeline's answer and moves nothing by itself. The pipeline writes its side
of an exchange to disk through one helper call, so the next decision reads
the pipeline's own words and not the window's account of them (Q33). The decision helper prepares the message from the verdict and writes
the undo line for that kind of message; the window sends it. The existing
send guard becomes the one check: target in scope; not in watch mode; stamp
equals the target's current phase and the time it entered it; the body is
the one prepared for a logged decision; limits not reached. A message that
carries the owner's own answer holds the owner's line word for word, copied
by the helper from the record of what the owner typed and never written by
the model. It is allowed only for an escalation that was shown before the
line was typed and is still open, and the receiving pipeline reads the line
and acts only if it says to. On receipt the pipeline checks the stamp, and
that the decision is in the log, once more. Consequences: no ruling files,
no grants, no relay; the window cannot reword a verdict; the residual risk
is in section 3.10.

**D3. Every judgment goes through one helper with one contract, judged
from the product seat; a fresh call reads the packet by default.** Context:
the owner wants the view a pipeline lacks. A long session costs more on a
wake that misses the cache and may judge worse as it grows; a fresh agent
sees only what it is given. The owner accepted the fresh call as the
default "as long as the code is implmented in such a way that we can
somewhat easily modify it to go from a fresh call to the other option". The
headless executive already has most of the contract: it writes a packet to
a file, starts one headless call, reads the result from a file, and checks
it against a schema (`bin/lib/exec-review-plan.ts:379`). It has never
reached a verdict in the field because it sat behind a grant. Decision:
reuse it as the decision helper, in three steps.

1. *Prepare.* Run the mechanical checks, then build the packet from disk and
   write it to a file kept with the decision (today it is written to a
   scratch folder and deleted).
2. *Judge.* `manager.decisionMode` chooses who reads the packet and writes
   the verdict file. `fresh` (the default): one call through
   `flow-claude-headless` with read-only tools and today's per-call limits
   ($3, 25 turns, 8 minutes) as config keys. `window`: the orchestrator's
   window reads the same packet file and writes the same verdict file.
3. *Finish.* Check the verdict file against one schema, apply the bar (an
   approve stands only at high confidence, on a reversible change, with a
   file reference that resolves), log the decision with its cost, and
   prepare the message with its stamp and undo line. This step is the same
   code in both modes, and a test runs both modes against it.

The packet holds documents in full. Today it is cut to 90,000 characters
(`bin/lib/exec-review-packet.ts:21`): the plan is an excerpt of named
sections and task titles (line 118), the brief stops at 4,000 characters,
the cross-model review at 12,000, the design excerpt at 20,000, sibling
pipelines are one line each with no plan, and the decision log is the last
20 lines with each reason cut to 300 characters. Under this decision the
packet carries: the decision prompt, the charter (`## Deciding on my
behalf` in `~/.flow/product.md`), the repo's `.flow/product.md`, the
owner's standing instructions and holds, the decision log for the repo
with its reasons, and the whole thread with that pipeline at that pause
(every message sent and every reply, word for word). Then by kind. Plan
pause: the plan, its cross-model review, each sibling's plan, the epic
design. Interview or clarification: the questions and the pipeline's
recommended defaults. New pipeline: its request and its plan once one
exists. Gate: the PR's description and deviations, the test steps, the
journal, review results and the list of changed paths, with read access to
the worktree for the changed files it chooses to read. Epic: the design,
the board and the newly merged PR descriptions. Nothing that exists in full
is summarised. A packet larger than a configured ceiling keeps its
lowest-priority documents as named files for the agent to read; it never
replaces one with a summary. The fresh agent may also read records itself:
the decision log, the standing instructions, the record of what the owner
typed, plans and the PR. Untrusted text sits inside marked sections.

The verdict is one of: approve, redirect with numbered points, answer, ask
the pipeline, need more information (with questions for the window), or
escalate. `checkPlanPreconditions` runs before the call on every approval.
At an interview the decision weighs every default, accepts a sound one in
the same answer, asks the pipeline for a code fact, and brings pure taste
to the owner. (Features launched from an epic skip the interview today, so
that applies to standalone pipelines and to clarification pauses.) The
call's model and effort are the window's (`models.manager`,
`efforts.manager`; opus and high by default) unless set apart.
Consequences: switching modes is one key and no code; a decision can be
replayed from its packet, which is what makes the two modes comparable on
recorded pauses (Q32); no diff-summary helper; the window's skill is small,
because the judgment lives in the decision prompt; and a fresh call cannot
disturb the pipeline it reads about, because `flow-claude-headless` never
passes `FLOW_SLUG` or `TMUX_PANE` to its child
(`bin/lib/claude-headless.ts:49`) and the stop guard finds a pipeline from
`FLOW_SLUG` alone (`bin/flow-stop-guard.ts:5`). How the window and the
fresh agent interact, and the one way the window can change a verdict, is
section 3.17.

**D4. Two limits, as the owner meant them.** Context: nothing bounds a
driver today. The last draft read the owner's "20 roundtrips" as 20 pipeline
runs committed. The owner corrected that: "it should have at most 20 back
and forth conversations with any given agent before requiring my input and
pausing", allowed that "maybe 20 is too high", and asked whether one limit
across all windows would be better, noting that with 20 live windows it
would allow one message each. Decision: both kinds of limit, each for what
it bounds.

- *Per pipeline, per pause: 5 exchanges* (`manager.maxExchangesPerPause`).
  An exchange is one message the orchestrator sends to that pipeline's
  agent and the reply it gets. A pause is one decision point in a
  pipeline's life: the first questions, the plan interview, plan approval,
  the gate. A pipeline has about four, so 5 at each is about the owner's 20
  across its life. At the limit nothing more is sent to that pipeline at
  that pause, the fifth call is told it is the last and must state both
  positions, and the owner gets them in a few lines with a recommendation.
  Every other pipeline is still driven.
- *Global: 20 pipeline runs committed since the owner last spoke*
  (`manager.maxCommitments`): a plan approval or a launch, once per
  pipeline. This is the limit on money, which a per-pipeline limit does not
  give: 20 commitments is about $930 at the recorded median of $46.42 a
  run. At this limit it stops acting, keeps watching and sends one summary
  with the count, the dollars committed and the day's decision spend. Gate
  releases, answers and holds do not count.
- *No limit on messages across pipelines.* It would stall a busy repo for
  no gain: the owner's own example shows it.
- *Any message the owner types resets both.*
- *The day's spend on decision calls* keeps its own limit
  (`manager.dailyBudgetUsd`), which is exact because every headless call
  reports its cost. Today's default of $20 (`bin/lib/manager-config.ts:15`)
  was set when the executive made one call per plan. With a debate
  expected, one contested pause can take five calls and a re-ask for each,
  which is up to $30 at the $3 limit per call and more than the whole
  day's limit. The proposed default is $60 per repo, to be set from the
  first week's record of what a call costs (Q29).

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
auto-merge off. At the gate a check with no model reads the unticked steps,
CI, the changed files against the one-way path list (built-in: migrations,
infrastructure, workflow files; plus the repo's own list) and the plan
against the one-way word list. Then one decision call judges deviations and
fit, and classifies every unticked step:

- *It needs the owner:* a subjective judgment, an external or production
  resource, a one-way action. A step labelled `SUBJECTIVE:` or `DECISION:`
  is always in this class, decided with no model, because those labels mark
  what an agent must not tick. If the decision thinks such a label is
  wrong it says so to the owner; it does not send the step back.
- *It is runnable:* its only unmet preconditions are local and reversible.
  It goes back to the pipeline in one message that names the steps. The
  pipeline runs its own test-step pass again, the route a "run the
  remaining tests" request takes at the gate today
  (`skills/pipeline/flow-pipeline/references/phases/step-09-gate.md:109`),
  ticks each step that passes with its evidence, and returns to the gate. A
  step it cannot run comes back with the reason and is then the owner's.

The orchestrator never ticks a step, and it has no command that edits a
PR's checkboxes. This is where gate work moves off the owner: what reaches
the owner is what only the owner can judge. On an approve with no step
unticked, a release command turns auto-merge back on for that pipeline, and
the `merge` message makes the pipeline run its own gate and merge step
again. The merge guard's conditions are unchanged. When the owner is
needed, the owner gets one message and answers once, in the orchestrator's
window; that line is carried word for word. If the box is ticked by then,
the normal release runs. If it is not, the pipeline reads the owner's line
and, only when the line says to merge with those steps open, records the
merge guard's existing override and merges; the comment the guard already
posts quotes the line. `f4` records, from its first day, which steps were
open, how each was classified, and how each ended (run and ticked by the
pipeline, ticked by the owner, released as it was, redirected). When the
orchestrator is stopped or its waiter's heartbeat is stale, each PR it
holds announces itself as gated and waits for the owner. Consequences: the
pipeline still merges its own PR and does its own cleanup; the orchestrator
never merges past an unticked step by itself; there is one new, named way
for the owner to confirm an override (Q27); and the audit can only add to
what an agent runs. It cannot tick or remove a step, so relabelling a
functional check as subjective to get a merge, the incident the merge guard
was built for (`bin/flow-merge-guard.ts:5`), is not reachable through it.
The risk that remains is an unlabelled step that is really a judgment of
taste: a pipeline sent back to run it could tick it, as a pipeline already
can today without being asked (Q30).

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
Consequences: one launcher, so launch context needs no separate store; a
model chooses when to launch, a command decides whether it is safe.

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
type `/clear`. Consequences: in the default mode a compaction or a crash of
the window cannot lose a standing instruction or change a decision, and the
owner may clear the window at any time. What the owner says in passing is
not seen by a fresh decision until the window has recorded it, so the skill
records an instruction before it acts on it. In the window mode the
window's own context is one more input, by the owner's choice; the packet
it reads still holds the same records from disk, so a clear loses only what
was never recorded.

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

**D12. Every limit is a config key.** Decision: each feature adds its keys
with a default and one row in `docs/configuration.md`. Suggested names:
`manager.decisionMode` (`fresh`), `manager.maxExchangesPerPause` (5),
`manager.maxCommitments` (20), `manager.dailyBudgetUsd` (exists, $20 today;
$60 proposed, Q29), `manager.medianRunUsd` (46.42),
`manager.parkedAfterDays` (7), `manager.unavailableAfterSec` (1,800, twice
the waiter's heartbeat), `manager.errorRecursAt` (3), `manager.secondOpinion`
(`gate-and-unsure`; D14), `manager.defaultMode`, `manager.gateEveryMerge`, the per-call limits, the
packet ceiling, and the decision call's model and effort. No feature of its
own.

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
recommendation. A redirect for an error counts as one exchange. When one
type has been logged `manager.errorRecursAt` times in a repo within 30
days, one entry goes to the learnings log proposing a change to the flow
skill that should have prevented it (`f9`). The owner reviews it with the
other learnings, and nothing in flow changes before the owner's yes.
Consequences: no extra call, because the look is part of a decision already
being made; a false alarm costs the pipeline one reply; and the lasting fix
for an error that keeps recurring is made at its source, in a skill, so
the audit does not have to catch it for ever. The plan and interview kinds
carry the list from `f2`, the gate kind from `f4`.

**D14. A second model reads the orchestrator's own judgments where it acts
alone or is about to give up.** Context: the owner asked whether there is
"a place where we should add a second model for diverse opinions", using
the Gemini models flow already reaches through agy. Every decision call is
Claude judging work Claude wrote. Decision: `f4` adds one step to the
helper's finish, after the first verdict and before anything is prepared.
The same packet file goes to Gemini through `flow-delegate`, and a second
verdict file comes back and passes the same schema check. It runs before a
release at the gate, when an approve fails only the confidence bar, and
when a debate reaches the exchange limit. Both approve: it acts. They
differ: the owner gets both positions. The second verdict alone approves
nothing, and no mechanical check or limit changes. One new key,
`manager.secondOpinion` (`off`, `gate-and-unsure`, `always`), and nothing
else new: the opt-in is the existing `review.gemini`, the model is the
existing `delegate.models.planReview`, and the time bound is the plan
review's. Consequences: a released merge waits 5 to 14 minutes longer; the
packet, which holds the charter and the owner's standing instructions, is
sent to Google under the opt-in the owner already gave for plans and PRs;
and when agy cannot be reached the first verdict stands with a logged
note. Detail in section 3.19; unconfirmed by the owner (Q35).

### 3.15 What is deleted, and the net change in size

Kept as a record only. The owner said "i'm not concerned about size", so
nothing in this design is argued from these numbers: they are not a
criterion, not a caveat on the recommendation, and not a reason for or
against any option.

Recounted from the files at `892877e` (source lines, tests apart), after
the review moved the headless executive from "deleted" to "reused".
Additions are estimates from comparable helpers in the repo, not
measurements. The last row was added with this revision.

| | Deleted | Added (estimate) |
| --- | --- | --- |
| Grants (`grant-cli`, `grant-target`, `manager-grants`) | 776 | 0 |
| Rulings, handles, proposals | 567 | 0 |
| Headless executive (`flow-exec-review` and eight modules, 2,673 lines): kept as the decision call. Only its grant gates, the `status`, `ruling` and `order` verbs and the wave reorder go | about 150 | about 400, for the interview, gate, epic, new-pipeline and follow-up kinds and the standing records in the packet |
| Matchers for handles, proposals and `yes #N` in the owner-words module | about 100 | 0 |
| Sequencer loop, state, events and board (`plan`, `guard`, `observe`, `launch` are kept for `flow epic next`) | about 1,400 | about 120 |
| Daily reminder, the manager's model-written checkpoint note, `flow epic run` and `flow epic grant` verb code, deny rules for the above | about 540 | 0 |
| Pre-send check, receive-side check, limits, mode, parked-pause rule, one-way path screen | 0 | about 500 |
| Standing records, holds, escalations and their resume | 0 | about 200 |
| Hold, release, the owner's one-reply release, the unavailable announcement, the record of open steps | 0 | about 350 |
| Epic change helper | 0 | about 250 |
| Follow-up capture and ledger | 0 | about 350 |
| Learnings helper | 0 | about 200 |
| The three fixes | 0 | about 250 |
| Added by the owner's second redirect: the decision-mode switch and kept packets, the re-ask, the exchange count, the thread record, the gate audit and send-back, the error types, the replay script | 0 | about 400 to 600 |
| **Source total** | **about 3,500** | **about 2,700 to 3,600** |
| Tests | about 3,800 | about 3,000 |
| Skill text | `flow-epic-run` (23,239 characters) deleted; `flow-manage` and its two references (22,659), the pipeline's message reference (6,263) and the executive's prompt (7,270) rewritten | a small window skill, a decision prompt with one section per kind, and the pipeline's message reference: about 36,000 characters in all |

Net: between about 800 fewer source lines and about level, about 800 fewer
test lines before the new tests this revision adds, and roughly 23,000
fewer characters of supervisor skill text before the new decision-prompt
sections. The deletions are counted; the additions are estimates. Roles
above a pipeline go from three to one, commands from four (`flow manage`,
`flow epic run`, `flow epic manage`, `flow grant`) to one, and model
sessions the owner may have open per repo from two or more to one.

### 3.16 The smallest first version, and the order of the rest

**First version: `f2`, with `f1` beside it.** After `f2`,
`flow manage "drive the open pipelines"` in one repo approves and redirects
plans and answers interviews from the owner's seat, each by a fresh call
unless the owner switches the mode, with the mechanical checks, the
pre-send check, the two limits, the look for pipeline errors and the
owner's standing instructions on disk. Merging and epics still work as
today. `f1` is independent and runs in parallel.

**The trial: `f2` and `f4` on one repo, before `f5` is launched.** A trial
of `f2` alone would test plan approvals and nothing about the gate. With
`f4` it also tests the gate check, the audit of test steps, the hold, and
how often a PR still comes to the owner (Q26). The trial also reads the
replay that `f2` runs: the recorded pauses where a driver caught three
conflicts between sibling plans and a condition missing at the gate, put
through both decision modes (Q32). And it reads how often the second
model disagreed and what the owner then decided, which sets whether
`manager.secondOpinion` stays where it is, widens or is turned off (Q35).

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

It does not compose an approve, a redirect or an answer.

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

  Pipe-->>Win: the waiter wakes the window - a pipeline paused
  Win->>Help: decide this pause
  Help->>Disk: run the mechanical checks, write the packet file
  Help->>Fresh: start, with the packet
  Fresh->>Disk: read the packet, and any record it wants
  Fresh->>Disk: write one verdict file, then exit
  Help->>Disk: check the verdict, log it, write the message to send
  Help-->>Win: the verdict and its reasons
  alt the verdict settles it
    Win->>Pipe: the prepared message, through the pre-send check
    Pipe->>Disk: its reply, in its own words
  else the verdict refuses, and the window knows a fact the packet lacked
    Win->>Disk: add one labelled note, with its source
    Win->>Help: ask again, once
    Help->>Fresh: a new agent, with the packet and the note
  else the verdict asks for more information
    Win->>Disk: the answer, from records, the pipeline or you, with its source
    Win->>Help: ask again, once
  else still unsettled, or the window would rather not act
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

What the design gives instead is the bounded form of that conversation.

**Re-ask: the one way the window can change a verdict.** The owner asked
whether the window should ever be able to turn a refusal into an approval.
The case for it is real: the owner said something a minute ago, or another
pipeline just reported a fact, and the fresh agent refused without knowing
it. The design serves that case without a direct override.

- The window cannot turn a refusal into an approval directly.
- It may add a labelled note with its source to the packet ("the owner
  typed this at 14:02", "pipeline X replied this") and run a new call. That
  call may approve.
- The fresh agent may itself return "need more information", with
  questions. The window answers from records, from the pipeline or from the
  owner, writes the answer into the packet with its source, and runs a new
  call.
- One re-ask per decision. After that it comes to the owner.
- The window may always hold a verdict and escalate. It can be more
  cautious than the verdict and never less.
- The owner's own word overrides anything.
- Neither agent can override the mechanical checks.

| | Give an approval | Hold or escalate | Get past a failed mechanical check |
| --- | --- | --- | --- |
| The fresh agent's verdict | Yes, at high confidence, on a reversible change | Yes | No |
| The window | No. It may re-ask once, with a sourced note | Always | No |
| A line the owner typed | Yes | Yes | The one-way screens, when typed after the escalation was shown. The merge guard only through the override it already records |

The re-ask reuses what the executive has: a context file is already added
to the packet as its own section, marked as evidence and not instruction
(`bin/lib/exec-review-packet.ts:229`), and a repeat review with nothing new
is already refused (`bin/lib/exec-review-plan.ts:119`).

**When the mode is `window`.** The same helper prepares the same packet
file. The window reads it and writes the verdict file, and the same schema
check, bar, log line and send follow. The window is then the judge, with
everything it has seen as extra context, so the re-ask rule has nothing to
do. That is the option the owner asked to keep within reach, and it is why
the two can be compared on the same recorded pauses.

### 3.18 The one-way screens, by example

Two screens with no model stand in front of anything that cannot be undone
with a revert. The word check reads the commands and test steps a plan
names (`checkOneWay`, `bin/lib/exec-review-preconditions.ts:291`). The
path check reads the paths a plan names at approval and the files a PR
changes at the gate. A hit on either sends the decision to the owner. They
start strict, as the owner agreed. Three PRs show what that means.

| The PR | Word check on the plan | Path check | What happens | What the log keeps |
| --- | --- | --- | --- | --- |
| A copy edit to a settings page. One test step reads "open the subscription page and check the heading" | A hit. "subscription" is on the list (line 61 of the same file), whatever the sentence means | No hit | The plan comes to you with "stopped by the word 'subscription' in test step 2; I would approve". You say "yes". A false alarm, and the gate does not stop on that same line again | The pattern, the line, and that you approved it unchanged |
| A PR that adds a file under `supabase/migrations/`. Its plan says only "add a column to the reports table" | No hit. Nothing in "add a column" is on the list | A hit at the gate: a changed file is under a migrations path | The plan is approved without you. At the gate the PR comes to you, because in a repo that applies migrations on merge, merging it changes the production database. Caught by the path check alone | The path |
| A backend refactor. Handlers are reorganised, every test step is ticked, CI is green | No hit | No hit | The decision checks fit and releases it, and the pipeline merges its own PR. You see it in the status table | Nothing |

Why strict first: a false alarm costs the owner one word, and a miss can
cost a production incident. The word list was written on that rule: an
ambiguous match counts as a match.

After two weeks the log holds, for each pattern and each path, how often it
stopped a decision and how often the owner approved it unchanged. The
orchestrator shows that tally once. A pattern that was a false alarm every
time goes on the repo's committed list of patterns to ignore, with a reason
beside it, and stops nothing in that repo from then on. The built-in lists
do not change, so narrowing one repo never loosens another.

### 3.19 A second model on the orchestrator's own judgments

The owner asked: "Is there an argument or a place where we should add a
second model for diverse opinions?" This section is the supervisor's
recommended answer. The owner has not confirmed it (Q35).

**What another model already reads.**

- Every plan. The mechanical checks refuse an approval unless a review by
  a model that is not Claude is present and current (D3, section 3.10).
- Every PR, when the owner has opted in: PR review has a Gemini lens
  (`bin/flow-gemini-lens.ts`, behind `review.gemini`).
- Every change to an epic's plan, which goes through a reviewed PR (D7).

**The gap.** The orchestrator's own judgments are a Claude call judging
plans and PRs that Claude pipelines wrote. One study found that an LLM
evaluator "scores its own outputs higher than others'" while human raters
judged them equal (Panickssery et al., arXiv 2404.13076). That is measured
for a model judging its own text. The decision call may run on the same
model as the pipeline it judges, so the finding applies to that case; it
does not show the same for two different models from one vendor. The one
judgment that leads to an action hard to undo and has no review by another
model in front of it is the fit check that releases a merge: the Gemini
lens reads the diff for defects, not whether the PR still fits its plan,
its agreed conditions and its siblings.

**Where it runs, in the default setting.**

1. Before a release at the gate. When the first verdict approves and
   nothing needs the owner, Gemini reads the same packet before the hold is
   released.
2. Before an unsure verdict comes to the owner. Today an approve stands
   only at high confidence (`mayAct`, `bin/lib/exec-review-envelope.ts:238`).
   When an approve fails that bar on confidence alone, at medium and never
   at low, Gemini reads the packet.
3. Before a stalled debate comes to the owner. When the fifth exchange with
   one pipeline at one pause is used, Gemini reads the packet with the
   whole thread.

**The rule.**

| The first verdict (Claude) | The second verdict (Gemini) | What happens |
| --- | --- | --- |
| Approves a release at the gate | Approves | The hold is released |
| Approves a release at the gate | Does anything else | No release. The owner gets both positions and one recommendation |
| Approves at medium confidence; every other test passes | Approves at high confidence, with a reference that resolves | It acts on the approve. The log marks it as approved by agreement |
| Approves at medium confidence | Does anything else | The owner gets both positions |
| Refuses, redirects, or asks | Not asked | As today. Gemini cannot turn a refusal into an approval |
| The debate is at its limit | Any | Nothing more is sent to that pipeline. The owner gets the orchestrator's position, the pipeline's, and Gemini's |
| Any | agy cannot be reached, times out, or returns a verdict the schema rejects | The first verdict stands as if the second opinion were off. The reason is logged and counted in the status table |

Gemini alone never approves anything. The mechanical checks, the one-way
screens and the two limits run exactly as they do without it. The second
read is not a re-ask, and there is one per decision.

**Where it does not run.** Each exchange of a debate (a redirect or a
question commits nothing, and the pipeline answers back). Status questions.
The deterministic commands: launch what is ready, hold, release on the
owner's word. Anything the owner decided.

**The config.** One new key, `manager.secondOpinion`:

- `off`: never.
- `gate-and-unsure` (the default): the three cases above.
- `always`: those three, and every other verdict that would approve,
  answer on the owner's behalf or launch something. Still not a redirect or
  a question inside a debate.

Everything else is reused:

| Need | What is reused | Why not a new key |
| --- | --- | --- |
| The owner's consent to send work to Gemini | `review.gemini`, strictly `true` (`isPlanReviewEnabled`, `bin/flow-plan-review.ts:354`). It is `true` on this machine | It already gates the plan review and the PR lens. With it off the second opinion is off, whatever the new key says |
| Which model | `delegate.models.planReview` (`bin/lib/delegate-models.ts:59`) | The same job: one Gemini read of a plan-sized packet. If it resolves to a Claude model the step is skipped with a note, because a second Claude is not a second opinion |
| How long to wait | The plan review's bound, `REVIEWER_1_TIMEOUT`, 15 minutes (`bin/flow-plan-review.ts:193`), passed explicitly | `flow-delegate`'s own default is 5 minutes (`bin/flow-delegate.ts:134`) and has cut long runs short before |
| The call | `flow-delegate` with the packet as its prompt file, the verdict schema, and read access to the decision's folder and the pipeline's worktree; its guard and cool-down for agy | No new plumbing: the contract of D3 is a file in and a file out |
| Waiting on a long call | The detach-and-wait recipe that `bin/long-delegate-calls-lint.test.ts` enforces | A 15-minute call outlasts one tool call's 10-minute limit |

`review.planReviewClaudeFallback` is not reused. It re-runs a reviewer on
Claude when agy fails, and a Claude stand-in here would be the first
reader again.

**What it costs, plainly.** agy runs on the owner's subscription, so a read
costs time and quota, not dollars, and it does not count against the day's
dollar limit. Gemini runs on documents this size have taken 5 to 14
minutes on this machine; the two on record for this design took 13.5 and
14.5 minutes, each writing a long document. A verdict is short, but no
verdict read has been timed, so `f4` logs how long each one takes and the
15-minute bound is checked against that record. A merge the orchestrator
releases waits that much longer, and so does an unsure plan before it
reaches the owner. The packet holds
the charter, the owner's standing instructions and the thread, and all of
it goes to Google; `review.gemini` already sends plans and diffs there. A
wrong disagreement costs the owner one reply.

**Where it is built: `f4`, not `f2`.** Three facts decide it. Plan
approvals, which are all `f2` decides alone, already have a current review
by another model in front of them. The gate is where the gap is, and the
gate is `f4`. And `f2` is the first version and already the feature most
likely to need splitting (Plan risks). `f4` adds the step to the helper's
shared finish, so from the day `f4` merges the unsure case and the
stalled-debate case are covered at every pause, plan pauses included. Until
then an unsure plan verdict comes to the owner as it would have anyway.
The trial uses `f2` and `f4` together, so it measures the second opinion
too (Fork 8).

## 4. Feature decomposition

Eight features, no wait node. Roots are `f1` and `f2`, which run in parallel;
`f2` is the first version. There is no `f8` (section 3.16). Each feature
after `f2` adds its own reference file under
`skills/pipeline/flow-manage/references/`, its own section of the decision
prompt and, where it adds commands, its own `flow-manager-ctl` module, so
features that run side by side collide on one line of an index, not on
shared prose.

### f1-three-fixes · An approved plan starts building without a second reply, a restored history shows each standing instruction once, and every waiting pipeline is announced and listed — **[root]**

Hides D11. Produces nothing later features consume. Earns its run: three
recorded defects that hold whether or not an orchestrator is running, one of
them a reply the owner types on every pipeline.

### f2-orchestrator-drives · `flow manage "<what to drive>"` starts one orchestrator for the repo: a thin window the owner talks to, and one decision helper, a fresh model call by default, that approves, redirects and answers each paused pipeline from the owner's seat — **[MVP · walking-skeleton root]**

Hides D1, D2, D3, D4 and D9, and the plan and interview half of D13.
Produces the per-repo manager home, the decision helper reshaped from the
headless executive (a packet file in, a verdict file out, with the
`fresh` and `window` modes and the re-ask), the typed and stamped message
format, the thread record, the pre-send check with the two limits, the
one-way path matcher and the repo's ignore list, the standing records, the
record of what the owner typed, the error types in the decision log, and
the rewritten skill with its references directory. Everything else hangs
off these. It removes every caller of the old grant path, so there is one
decider from the day it merges. It also carries the replay that compares
the two modes on recorded pauses (Q32). Takes issues #1096 and #1007 and
the brief's heading fix with it.

### f3-retire-rulings · Grants, rulings and the answer relay are deleted

Hides the removal half of D2. Consumes `f2`'s rewritten pipeline message
reference and decision helper, after which nothing reads a grant or
verifies a ruling. A deletion-only PR, kept apart from `f2` so the review
of the new decider is a review of the new decider and nothing else. The
decision call is not deleted.

### f4-merge-at-gate · A driven pipeline's PR waits at the gate; the orchestrator sends back any test step an agent could run, merges after a fit check when nothing needs the owner, and the owner releases the rest with one reply

Hides D5, D14 and the gate half of D13. Consumes `f2`'s decision helper (it
adds the gate kind and the second-opinion step), message format (it adds `merge` and the send-back at the
gate), thread record, one-way path matcher and record of what the owner
typed. Produces the hold and release commands and the record of how each
open step ended. Earns its own review: it is the change to "no supervisor
merges". What it delivers, plainly: a PR whose steps are all ticked merges
without the owner as today, now checked for fit first; an unticked step
that an agent could run goes back to the pipeline to run and tick with
evidence; and only a step that truly needs the owner comes to the owner,
in one message and for one reply. The orchestrator ticks nothing. Before
a release, and before an unsure verdict or a stalled debate reaches the
owner, a second model reads the same packet (section 3.19; proposed, Q35).

### f5-epic-mode · The orchestrator runs epics: it launches what is ready, notices new work, and takes over epics already under way; the sequencer window is gone

Hides D6. Consumes `f4`'s hold (to hold siblings) and `f2`'s wake loop and
decision helper (it adds the epic kind, reusing the wave review). Produces
`flow epic next` and the epic reference. Takes issues #1028 and #1029 with
it.

### f6-epic-pivots · An epic's plan changes midway through a reviewed PR the orchestrator opens, and merges itself when the review leaves nothing for the owner; `flow epic run` is gone

Hides D7. Consumes `f5`'s epic reference, `flow epic next` and adoption,
which must exist before the per-epic driver skill is removed. Produces the
epic change helper.

### f7-followups · Loose ends after a merge land in one ledger per repo; the orchestrator vets, bundles, files, folds or drops each one, and runs the read-only production checks the repo declares

Hides D8. Consumes `f6`'s epic change helper (to fold a follow-up into an
epic). Absorbs the capture half of the unfinished `f6-followup-routing`.

### f9-learning · The owner's corrections are kept in a durable log, guide every decision while they wait, and become a charter line or a drafted flow issue only on the owner's yes

Hides D10 and the recurrence half of D13. Consumes `f2`'s status table,
record of what the owner typed, decision packet (unhandled entries are one
more packet section) and the error types in the decision log (a type that
keeps recurring becomes one entry proposing a change to a flow skill).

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

Three groups. First, the questions that still need the owner's word, the
most consequential first. Then the questions carried from earlier rounds,
each with a recommended default that stands unless the owner says
otherwise. Last, the questions the owner closed in this round, kept so
that references elsewhere still resolve. Numbers are unchanged; Q29 to Q35
are new in this revision.

**Still needs the owner.**

- **Q30. What may the gate audit send back, and what may the orchestrator correct without you?** The owner asked that it have "some authority in reviewing and correcting these mistakes" and use "its own judgment to look for them and potentially correct them or raise them to me". How far that authority goes was not put in words. Flow's rules fix two points: a step whose only unmet preconditions are local and reversible is runnable, not manual, and an agent "must never relabel" a functional check and a subjective one to change a merge outcome (`skills/pipeline/flow-pr-review/references/manual-test-rubric.md:74`). **Recommended:** send back only a step whose unmet preconditions are local and reversible; never a step labelled `SUBJECTIVE:` or `DECISION:`, an `After merge:` item, or anything that needs production, an external service or a one-way action; when it thinks a label is wrong, say so to the owner and leave the step alone; correct any other pipeline error by redirect only when the fix can be said in one sentence, changes no scope and is undone by a revert or an edit to the PR's text; raise everything else with a recommendation — this keeps every correction on the side of running more and declaring more, never ticking or dropping. [confidence: medium] [anchor: references/output-style.md:154]
  - **Stakes:** both — too narrow and steps an agent could have run keep landing on the owner, which is the pain the owner named; too wide and a pipeline told to "run" what is really a judgment of taste can tick it, and the PR merges with nobody having looked.
- **Q35. A second model on the orchestrator's own judgments.** You asked whether Gemini, through agy, should give a second opinion anywhere here. This is the supervisor's recommendation and you have not confirmed it. Another model already reads every plan, every PR when `review.gemini` is on, and every epic change. What it does not read is the orchestrator's own judgment, which is Claude judging Claude's work, and the fit check that releases a merge has no review by another model in front of it. **Recommended:** `manager.secondOpinion` defaulting to `gate-and-unsure`, built in `f4`: Gemini reads the same packet before a release at the gate, when an approve fails only the confidence bar (medium, never low), and when a debate reaches its limit; both approve and it acts, they differ and you get both positions, Gemini alone approves nothing; when agy cannot be reached the first verdict stands with a logged note; `review.gemini`, `delegate.models.planReview` and the plan review's 15-minute bound are reused — the gate is the one place it acts alone on something hard to undo with no second model in front of it, and the same contract makes the second read one more call. [confidence: medium] [anchor: bin/flow-plan-review.ts:354]
  - **Stakes:** both — four things are yours to weigh. A released merge waits 5 to 14 minutes longer and uses subscription quota. The charter, your standing instructions and each thread go to Google, where today only plans and diffs do. An approve that Claude gave at medium confidence would act when Gemini agrees, where today it always comes to you. And when agy is down a merge is released on Claude's verdict alone; the stricter choice is to hold it for you.
- **Q27. How does the owner release a PR that has an unticked step?** The owner's settled decision is that the orchestrator ticks nothing. With the audit (D5), what reaches the owner is a step that truly needs the owner. The review asked that the owner's part be one action on one surface, not a tick on GitHub followed by typing "ticked". The source supports the reply and not the tick: the merge guard already has a recorded override, which today needs a form answered in the pipeline's own window, while "ticking alone releases it" would need the waiter to poll every held PR's description on GitHub, and its only GitHub read today is a 15-minute check for PRs merged elsewhere. **Recommended:** the owner's reply in the orchestrator's window, carried word for word and read by the pipeline, is accepted as that confirmation; ticking the box and saying anything also works, because the release reads the PR again. [confidence: medium] [anchor: bin/flow-merge-guard.ts:36]
  - **Stakes:** both — it adds a second way to merge past an unticked step, on the path the merge guard was built to narrow; without it the owner ticks on GitHub and then types in a terminal for every such PR.
- **Q29. The day's limit on decision calls.** Today it is $20 for the whole machine, set when the executive made one call per plan. With a debate expected, one contested pause can take five calls and a re-ask for each, up to $30 at the $3 limit per call. No decision call has reached a verdict in the field, so what one really costs is unknown. **Recommended:** $60 a day per repo as the default, with the cost of every call logged from the first day, and the number set again from the first week's record at about twice the busiest day seen — $60 is one call at the per-call limit for each of the 20 commitments the global limit allows, so the two limits cannot contradict each other on a normal day. [confidence: low] [anchor: bin/lib/manager-config.ts:15]
  - **Stakes:** user — too low and the orchestrator goes quiet in the afternoon and waits for you; too high and a debate that goes nowhere can spend up to that much a day in each repo before anything stops it.
- **Q31. What counts as one exchange, and as one pause?** The owner's limit is on "back and forth conversations with any given agent", settled as 5 at each pause. The source forces two details. A redirect at plan approval sends the pipeline back to planning and it re-enters the pause with a new entry time (`bin/lib/state.ts:1246`), so a count tied to that time would start again after every redirect and never bind. And the limit has to say whether an approval counts. **Recommended:** an exchange is any message the orchestrator sends to that pipeline at that pause; the sixth is refused whatever its kind, so even an approval reached after five rounds needs your word; a pause is one decision point (the first questions, the plan interview, plan approval, the gate) and the count carries across the re-entries its own redirects cause; the count returns to zero when that pipeline moves past the pause, and for every pipeline when you type anything in the orchestrator's window — five rounds of debate that end in "approve" is exactly the case the owner asked to see. [confidence: medium] [anchor: bin/lib/exec-review-record.ts:37]
  - **Stakes:** both — counted per phase entry the limit never binds; and because any message from you resets every pipeline's count, one word about pipeline A also gives pipeline B five more exchanges, which is what "any message from the owner resets both" says and may be more than you meant.
- **Q32. The replay that compares the two decision modes.** The owner asked what a fresh call costs in accuracy against one context with broad awareness. Nothing on flow measures it. The field record has four catches to test against: three conflicts between sibling plans, and a condition missing at the gate, all found by a driver with a long context. The eval harness supports this as a replay, not as a suite scenario: there is a precedent that runs recorded cases through two arms under a rule written before any run (`docs/eval/applier-replay.md:7`) and keeps another repo's private cases outside this public repo (`docs/eval/applier-replay.ts:435`). One fact makes it urgent: on 2026-12-04 two of that epic's four pipelines were merged and their plan files had gone with their worktrees; the driver's history was still on disk, and session transcripts age out. **Recommended:** a task of `f2`, read at the trial: first snapshot the cases to a folder outside the flow repo, from the driver's history, the PR descriptions and the session transcripts while they exist; when both modes exist, run each recorded pause three times through each; score how many of the four catches each mode reproduces, its false alarms and its cost per decision; write the rule before the run (keep `fresh` as the default unless `window` reproduces more of the four in most runs). [confidence: medium] [anchor: docs/eval/applier-replay.md:7]
  - **Stakes:** both — it spends money (at most $3 a call in the fresh mode; the window arm is priced by the context it carries) and it reads another repo's private records, so both need your yes; without it the choice of mode rests on published evidence that was never measured on flow. If the cases cannot be rebuilt, the comparison falls back to the trial's live record (Q26).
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
  - **Stakes:** user — a held pipeline keeps running until its gate and spends tokens on work that may be dropped.
- **Q12. What does `flow manage --stop` do to PRs it is holding?** **Recommended:** it lists them, each one announces itself as gated with the orchestrator named as stopped, and auto-merge stays off; the owner merges in the pipeline's window or starts the orchestrator again — turning auto-merge back on at stop could merge work nothing has checked. A waiter that dies gets the same announcement from the pipeline's side. [confidence: medium] [anchor: weighing: risk — a silent merge after a stop is the outcome the hold exists to prevent]
  - **Stakes:** user — a stopped orchestrator leaves PRs waiting until the owner acts, but no longer silently.
- **Q13. Which mechanical checks refuse an approval outright?** The review asked that `checkPlanPreconditions` run before every approval. It checks more than the review listed: besides the cross-model review, the plan lint and an open question marked for the owner, it refuses when any user-facing open question has a recommendation below high confidence, and when the plan's own recommendation is not Proceed. Applied whole, the first of those sends a plan to the owner whenever its author was unsure about something user-facing, which is exactly the kind of question the owner wants judged from the product seat. **Recommended:** refuse outright on the cross-model review, the plan lint, file references, a question marked for the owner, a recommendation other than Proceed, and a one-way action; hand the stakes-and-confidence finding to the decision call as a list it must settle one by one from the charter and brief, as numbered conditions on its approval, or escalate; D13 names the same thing as a pipeline error to look for, an open question answered by a guess. [confidence: medium] [anchor: bin/lib/exec-review-preconditions.ts:232]
  - **Stakes:** both — strict means few approvals reach a pipeline without the owner; loose means the call settles user-facing questions the plan's author was unsure of, which is the delegation the owner asked for and also where a wrong call shows most.
- **Q14. Which model makes the decisions, and what may one decision cost?** **Recommended:** the same model and effort as the orchestrator's window (`models.manager` and `efforts.manager`, opus and high by default), with optional keys to set the call apart; per-call limits stay at today's $3, 25 turns and 8 minutes, as config keys. [confidence: high] [anchor: bin/lib/epic-manager-model.ts:18]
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
- **Q26. Is the direction supported by evidence, or only chosen?** Chosen. The field evidence shows the manager's and driver's defects and that pipelines wait on the owner; it cannot show that a product-seat decision call approves well, and two of the four flow plans that waited longest are ones this design recommends dropping. **Recommended:** use `f2` and `f4` together on one repo for a week before launching `f5`, so the trial covers the gate and merging as well as plan approvals; launch this epic's features one at a time until then; read the count of approvals later reversed, `f4`'s record of how each open step ended, and the replay of recorded pauses through both decision modes (Q32). [confidence: medium] [anchor: weighing: reversibility — `f2` and `f4` can be used, judged and stopped with `flow manage --stop` before the epic features are built]
  - **Stakes:** both — if its approvals are poor, or most PRs still come to the owner at the gate, the epic features would be built on a judge the owner does not trust or does not benefit from.
- **Q28. When is a waiting plan "parked"?** **Recommended:** a pause already older than 7 days when the orchestrator first sees it is listed with a recommendation and needs the owner's word ("drive these"); the age is a config key. [confidence: medium] [anchor: weighing: risk — two of the four flow plans that had waited about 20 days are recommended for dropping in section 3.11]
  - **Stakes:** user — a shorter age leaves more for the owner to wave through on day one; a longer one risks committing a pipeline run to work the owner parked on purpose.
- **Q33. Where is the pipeline's side of a debate kept?** A fresh agent keeps no memory, so "the thread so far" has to be on disk, and a pipeline's reply reaches the window today only as a message in the window's own conversation. **Recommended:** the pipeline writes each reply to disk itself through one helper call (suggested `flow-manager-msg reply`), into a thread record keyed by pipeline and pause, and the waiter treats a new reply as a change; the window never retypes a reply — the next agent then reads the pipeline's own words. [confidence: medium] [anchor: weighing: risk — a reply the window shortens or paraphrases is the "heavily truncated output" the owner asked about]
  - **Stakes:** system — one more helper verb and one line in the pipeline's message reference; without it the thread a fresh agent reads is the window's account of what the pipeline said.
- **Q34. When does a recurring pipeline error become a learning?** **Recommended:** the third time one type is logged in a repo within 30 days, as one entry per type with the examples attached; the number is a config key (`manager.errorRecursAt`). [confidence: low] [anchor: weighing: effort — unhandled learnings are raised when five wait, so one entry per type keeps that signal meaningful]
  - **Stakes:** user — at two the log fills in its first week; at five a skill that mis-gates steps keeps doing it for a month before anyone proposes fixing it.

**Closed by the owner in this round.**

- **Q2 (closed). May the orchestrator tick a test step it has verified itself?** Settled by the owner: not now. The owner accepted that merging is a check ("i'm ok with this for now") and added the audit instead: at the gate every unticked step is classified, and one an agent could run goes back to the pipeline to run and tick with evidence (D5). That is where gate work moves off the owner. `f4` records how each open step ended; if most of what still reaches the owner turns out to be steps the owner ticks without looking, ticking returns as a candidate (section 3.11). What the audit may send back is Q30.
- **Q5 (closed). A fresh call or the window's own judgment?** Settled by the owner: the fresh call, built from the headless executive, stays the default "as long as the code is implmented in such a way that we can somewhat easily modify it to go from a fresh call to the other option". That is D3 and requirement 22: one helper, one contract, one config key. Whether the default should change is measured by Q32.
- **Q7 (closed). The one-way screens.** Settled by the owner after the explanation: start strict (a word check on the plan, a path check on changed files), log every hit with its pattern, narrow per repo after two weeks (section 3.18). Expect, plainly: on econ-data up to 16 in 40 PRs will come to the owner at the gate because they apply a migration or an infrastructure change on merge, and in flow any plan whose test steps quote a merge or eval command will come to the owner at approval, this epic's `f4` among them.
- **Q8 (closed). The limits.** Settled by the owner: 5 exchanges with one pipeline's agent at one pause, and only that pipeline stops; 20 pipeline runs committed since the owner last spoke, as the limit on money; no limit on messages across pipelines; any message from the owner resets both (D4). What is left is the day's dollar limit (Q29) and the exact meaning of an exchange and a pause (Q31).
- **Q24 (closed). Epic size, and where to cut.** Settled by the owner: "i'm not concerned about size". Eight features stay. `f3` stays a separate, deletion-only pipeline so the review of `f2` is about the new decider. The options to fold or stop early are withdrawn.
- **Review cadence (closed).** Settled by the owner: the cross-model review runs "before the final plan is merged or if we make major changes throughout". It runs again on this revision.

- **For the owner's information, no decision needed.** On 2026-12-04 the manager window and the sequencer window for `re-design-epic-manager-agent` were both open, and eleven pipelines were waiting on the owner across flow and econ-data (read for the last revision, not re-read). This revision ran no command against another pipeline and changed nothing outside this epic's design and manifest. It read the phase and worktree path of one epic's four pipelines from their state files, to learn whether their plan files still exist (Q32), and it opened no plan, transcript or history of another repo. The six published sources named under Fork 1, and arXiv 2404.13076 named in section 3.19, were opened and checked against what is said of them here. One value was read from this machine's flow config: `review.gemini` is `true`.

## Request vetting

- **Hypothesis:** A thin window per repo and one decision helper (a fresh model call by default, the window itself by one config key), trusted by the orchestrator's name and bounded by mechanical checks, a pre-send check and two limits, can replace the manager, the per-epic driver and the sequencer, and can take gate work off the owner by sending runnable test steps back to the pipeline; this is false if a fresh agent misses what a driver with full context caught, if it approves plans the owner would have stopped, or if the screens and the audit still send most work to the owner.
- **Case against:** A fresh agent sees only its packet, and the published case for one shared context is direct: agents that decide without the full trace make conflicting decisions [anchor: https://cognition.com/blog/dont-build-multi-agents]. Every catch in the field record came from a driver with a long context, and today's packet cuts a plan to an excerpt and each logged reason to 300 characters [anchor: bin/lib/exec-review-packet.ts]. The other form is no safer: a long-lived deciding session re-buys its context on any wake that misses the one-hour cache and may decide worse as it grows [anchor: docs/token-spend-analysis.md], and a persistent manager session was tried and replaced after review [anchor: .flow/epics/re-design-epic-manager-agent/design.md]. The gate audit puts a model outside the pipeline in front of test-step text, where the merge guard exists because a supervisor relabelled steps and merged a broken feature [anchor: bin/flow-merge-guard.ts]. Each call is also Claude judging Claude's work, and an LLM evaluator scores its own output higher than others' [anchor: https://arxiv.org/abs/2404.13076]. And the one-way word screen cannot see the migrations and infrastructure changes that 5 and 11 of 40 sampled econ-data PRs applied on merge.
- **Sources:** https://cognition.com/blog/dont-build-multi-agents, https://cognition.com/blog/multi-agents-working, https://www.anthropic.com/engineering/multi-agent-research-system, https://www.trychroma.com/research/context-rot, https://arxiv.org/abs/2505.06120, https://arxiv.org/abs/2605.23296 and https://arxiv.org/abs/2404.13076, each opened for this revision; https://platform.claude.com/docs/en/build-with-claude/prompt-caching as recorded in `docs/token-spend-analysis.md`; otherwise flow's own source, its design history and this machine's run records
- **Verdict:** adopt-with-conditions: route every judgment through one helper with a fresh call as the default and the window one config key away; put documents in the packet whole; replay the recorded pauses through both modes and read the result at the trial; run the mechanical checks and the one-way screens before any approval or release; let the audit send steps back and never tick one; have a second model read the packet before a release, once the owner confirms it (Q35); build `f2` first and use `f2` and `f4` on one repo before launching `f5`; keep auto-merge off on every driven pipeline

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
- **A fresh call behind the window, with the window as a second reader of
  the same packet (Option 11 as revised).** Downstream: `f2` builds one
  helper with a packet file in, a verdict file out and two readers; the
  standing records live in `f2` because the packet reads them; there is no
  `f8`; `f4`, `f5` and `f7` each add one kind to the same helper and get
  both modes without building anything.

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
putting documents in the packet whole and letting the fresh agent read
records itself, and the second by not judging in the window by default.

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

The first and third branches are complementary: the window is the first
branch's, the decision call is the second's, and the third is both, with
the reader of the packet chosen by one config key. For any one decision the
two readers are exclusive. Ranking: **fresh call behind the window,
switchable > window alone > call alone**. The owner accepted this on the
condition that switching is easy. What would change the default is the
replay of recorded pauses through both modes (Q32) and the first weeks'
record of reversed approvals.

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
now (`f4`), and a type that keeps recurring becomes a proposed fix to the
skill at its source (`f9`, D13). The second excludes the third. Ranking:
**inside `f4`, with the skill fix through `f9` > a feature of its own > the
skill only**.

**Fork 7: where does the replay of recorded pauses sit?**

- **In the trial.** Downstream: no feature carries it. The trial is live
  use of one repo, which cannot re-create the recorded pauses, and the
  recorded inputs age out before the trial starts.
- **A task in `f2`.** Downstream: `f2` carries a snapshot step at its start
  and a replay script. Both modes first exist in `f2`, so that is the first
  place the comparison can run, and the trial reads its result.

Exclusive. Ranking: **a task in `f2` > in the trial**. The eval harness
supports it in that form: a replay script over recorded cases, with a rule
written before any run.

**Fork 8: where is the second model's read built?**

- **In `f2`, with the helper.** Downstream: the first version carries a
  second caller, a second verdict file and the agreement rule before it
  has made one decision; plan approvals, which are all `f2` decides alone,
  already have a review by another model in front of them.
- **A feature of its own, after `f4`.** Downstream: one more pipeline; `f4`
  ships a gate that releases merges on Claude's verdict alone, and the
  trial measures that gate.
- **In `f4`, as one step in the helper's shared finish.** Downstream: `f4`
  carries the gate kind and the second read together, so the first release
  the orchestrator ever makes has it; the unsure and stalled-debate cases
  are covered at every pause from the same day; `f5`, `f6` and `f7` inherit
  the step with their kinds.

Exclusive. Ranking: **in `f4` > a feature of its own > in `f2`**. Separately
from where it is built, the setting has three values that exclude each
other for any one run: `off`, `gate-and-unsure` and `always`. The middle
one is the default because a second read of every exchange would add 5 to
14 minutes to each round of a debate that commits nothing.

**Verdict:** a thin window with one decision helper, a fresh call by
default and the window one config key away; mixed deletion; two epic
features; merging, the audit of test steps and the second model's read in
`f4`; the replay in `f2`; and no `f8`. It feeds the `Proceed` recommendation below.

### Review history

**The first two drafts (superseded).** Two blind judge runs and a
two-reviewer cross-model review (Gemini 4 Carbon and Claude Opus 5.5) shaped
a design that kept a per-epic driver. Their points, against this design:

- Still accepted: an approved plan continues by itself (`f1`); a restored
  history shows each instruction once (`f1`); a watcher's death must be
  visible, and reminders must not become noise (`f1`, `f2`); nothing wakes a
  model on churn (the waiter); measure by how soon the owner acts (`f1`).
- Accepted then, now moot: the pause-side record of agreed changes
  (conditions travel inside the approval); the launch-context store (one
  launcher); the owner wait node (no decision is left to wait for); the
  driver relay limited to the owner's own words (no relay at all).
- Their shared finding that the manager's zero rulings were confounded by
  the missing grant is now read one step further: the grant was the cost
  (section 3.7).
- Overridden then and still: interface contracts enforced by the plan lint
  (a candidate follow-up). Overridden then and reversed now by the owner's
  choice: a supervisor that acts by default.

**A blind design by Gemini 4 Carbon (High), from the owner's goal alone.**

- Accepted: one long-lived session woken by the existing waiter; the charter
  loaded in the session; tiered reading; authority from the owner's words in
  place of grants; messages bound to a pause; widening only on the owner's
  own turn; limits on spend and redirects; deleting the sequencer, the
  driver, grants and the executive; a corrections log reviewed in batches.
- Overridden: one window across repos (the owner chose one per repo, and the
  same model cut it in its own red team); committing epic changes straight
  to the base branch (the owner chose reviewed PRs); never merging (the
  owner requires merging); unattended rotation by typing `/clear` into the
  pane (deferred); dropping the one-way word screen (kept, with Q7); bare
  `flow` as the entry (the owner chose `flow manage`).

**A red-team review by the same model**, of an outline of this design as it
stood before the owner's last three replies.

- Accepted: a stale message can land on a new pause (the stamp, checked at
  both ends); siblings can merge obsolete work during a pivot (auto-merge
  off, holds); one-way doors need more than prose (the screen stays in the
  pre-send check); a watch-only or scoped session can act out of bounds (the
  guard stays); edits in the main checkout collide (a temporary worktree); a
  model-written checkpoint loses conditions over several rotations (records
  on disk, no automatic rotation); new pipelines are opaque before they have
  a PR (read the request and plan early); limits were missing (the leash);
  cut the diff-summary helper; and its one limit to drop, releasing a hold
  when no step is unticked and CI is green, is D5.
- Overridden: reverse self-merged epic changes (answered by reviewed PRs and
  the conditions in Q10); accept the pipeline's interview defaults (the
  owner wants the orchestrator to challenge them from the product seat);
  delete the record of the owner's typed words (kept in a smaller form, for
  the leash reset and the owner-turn rule, with no part in authority); cut
  the status-line file (kept, because the owner asked for a context pause
  and the percentage is exposed only there); no issue filing from learnings
  (an issue is drafted and posted only on the owner's yes).

Three of the outcomes above were changed by the cross-model review of the
`892877e` draft, recorded next: the long-lived deciding session and the deletion of the
executive (A1), the status-line file, which is now cut with `f8` (A1, A7),
and the record of the owner's typed words, which now supplies the line an
owner-authorised message carries (A8).

Every file-and-line claim repeated here from the two Gemini files was
checked at `b0f8958`: the phase lock in `bin/lib/manager-rulings.ts`, the
manifest description becoming the pipeline prompt in
`bin/lib/epic-launch.ts`, auto-merge routing in the gate step, the
single-repo rule in `bin/flow-create-issue.ts`, the pattern list in
`bin/lib/exec-review-preconditions.ts`, and the note in the checkpoint skill
that a session cannot clear itself. None was contradicted.

**The cross-model review of the `892877e` draft.** Two reviewers read the
design as committed at `892877e`: Gemini 4 Carbon (Medium) and Claude Opus
5.5 (High), both through agy. What follows is the record of that round, as
it was written then; the owner's second redirect, further down, changes
some of its outcomes. Both engaged all
seven lenses. A point both raised independently was accepted unless a named
reason overrode it; "both" marks those. The owner's settled decisions were
kept throughout; where an accepted point touches one of them, the owner's
decision stands and the difference is an open question (Q2, Q8, Q27).

**Accepted, and what changed.**

- **A1 (both). A thin window, and a fresh model call for every decision.**
  Options 8 and 9 were ranked as exclusive and are now combined as Option 11
  (sections 3.6, 3.7, Fork 1). The window stays a Claude Code session; each
  decision goes through `flow-claude-headless`. The executive's packet
  builder, mechanical checks and judge are reused instead of deleted (D3,
  Q5); grants, ruling write and verify, the relay and `yes #N` handles still
  go. Section 3.15 is recounted: the net is about 500 to 1,200 fewer source
  lines, not 3,000. The decision call uses the window's model and effort by
  default, as config keys (Q14). The standing records moved into `f2`; the
  context pause, the status-line script and the three unverified facts about
  Claude Code are cut; `f8` is removed (Fork 5). Checked in the source: a
  headless call started from the orchestrator's window cannot trip the stop
  guard against a pipeline, because the helper never passes `FLOW_SLUG` or
  `TMUX_PANE` to its child and the stop guard finds a pipeline from
  `FLOW_SLUG` alone. Gemini's three-part variant (daemon, worker, custom
  chat program) was not taken.
- **A2 (both). The leash bounds money committed to pipelines.** The count of
  20 now covers pipeline runs committed (a plan approval or a launch, once
  per pipeline); releases, answers and holds do not count; the summary shows
  committed dollars; the separate session spend limit is dropped in favour
  of the existing daily limit on decision calls, which is exact (D4,
  requirement 11). It reinterprets the owner's "20 roundtrips", so it is Q8.
- **A3 (both). A one-way path screen, and plain words about its cost.** A
  changed-path check with no model runs at the gate release and over the
  paths a plan names at approval, from built-in defaults and a per-repo list
  (D5, `f2`, `f4`). Every stop logs its pattern or path. Section 3.10 and Q7
  say that up to 16 in 40 econ-data PRs will come to the owner at the gate
  for this reason, and that flow's own plans trip the word list.
- **A4 (both). The existing mechanical checks run before every approval.**
  `checkPlanPreconditions` runs first (D3, section 3.10); Q20 is reversed to
  yes. One refinement from reading the source is Q13.
- **A5 (both). A dead or stopped orchestrator does not strand PRs
  silently.** Each held PR announces itself as gated, naming the
  orchestrator as unavailable; auto-merge stays off (requirement 19, `f4`,
  Q12).
- **A6 (both). What merging at the gate delivers, said plainly, and one
  action for the owner.** Section 1, the before and after table and `f4`
  state that the same PRs merge as today, now after a fit check, and that a
  PR with an unticked step still comes to the owner. The owner's part is one
  reply in the orchestrator's window, carried word for word (D5, Q27); the
  source supports that and not a tick-triggered release. `f4` records open
  steps and their disposal from its first day. Q2 is first among the open
  questions, with "not in this epic" still recommended.
- **A7 (both). No pause that waits for the owner to type `/clear`.** Cut
  with `f8` (D9). The reasoning is corrected: the no-keystrokes rule is
  about pipeline panes; flow's hook already types a resume line into the
  orchestrator's own window.
- **A8 (Gemini). An owner turn does not unlock an approval by merely
  existing.** An owner-authorised message carries the owner's line word for
  word, copied by the helper, and the receiving pipeline reads it (D2,
  requirement 16). Matching question marks or negation words, and requiring
  a handle in the reply, were rejected.
- **A9 (Opus). Parked work is not approved on day one.** A pause older than
  7 days when first seen is listed and needs the owner's word (requirement
  18, Q28).
- **A10 (Gemini). One decider between `f2` and the deletion.** `f2` removes
  every caller of the grant path (section 3.13). `f3` is re-cut to grants
  and rulings only, about 1,400 source lines; it was not folded into `f2`,
  because that would add about 2,800 lines of removals to the first PR
  (Fork 2, Q24).
- **A11 (Gemini). "Approve, then clear" cannot work for an orchestrator
  approval.** Fixed in section 2 "Lost" and Q17.
- **A12 (Gemini). Undo text comes from the helper,** per kind of message
  (D2).
- **A13 (Opus). A quality signal that needs no reading.** The status table
  counts approvals later redirected or cancelled (requirement 20, `f2`).
  Releases later reverted cannot be derived from the log and state alone
  and are a candidate (section 3.11).
- **A14 (Opus). The receiver checks that the message was logged,** in the
  same helper call as the stamp check (Q6).
- **A15 (Gemini). The trial covers merging:** `f2` and `f4` before `f5`
  (Q26, Recommendation).
- **A16 (Opus). Old standing instructions are printed and carried over,**
  with no confirm-each step (section 3.13, `f5`).
- **A17 (both). Request vetting now cites the evidence that was in the
  repo:** the cache and context cost, the econ-data PRs that apply
  migrations or infrastructure on merge, the stale-instruction merge, and
  that gate merging delegates nothing while Q2 is deferred.

One further point from Gemini's review was applied although the
reconciliation did not list it, because it is a defect in the last draft and
cheap to fix: the plan screen reads only a plan's task contracts and test
steps, so running it over a manifest would pass by scanning nothing. `f6`
now runs the word list and the path list over the changed lines directly and
refuses on an empty scan (D7, Q10).

**Overridden, and why.**

- **O1 (both). Cut the learnings log to a notes file or immediate charter
  edits.** The owner asked for a durable log, for unhandled learnings to be
  raised so closing the orchestrator cannot lose them, for batch review, and
  for drafted flow issues with detail obscured. `f9` stays, kept small.
- **O2 (both). Cut read-only production checks.** The owner: "i definitely
  want to allow it to do read-only prod checks." Kept, with the
  declared-list rule as the owner's question (Q3).
- **O3 (both). One window across repos.** The owner chose one repo per
  window first, after an earlier adversarial review cut multi-repo itself.
  State is keyed by repo and A1 makes widening cheaper later; it is a
  candidate (Q25).
- **O4 (Gemini). Hold a PR at the gate only when it has deviations or
  belongs to an epic.** The owner accepted auto-merge off for driven
  pipelines, and the gate is where a missing agreed condition was caught in
  the field record. A5 covers the stranding risk.
- **O5 (Gemini). Merge `f5` and `f6` so epic changes arrive sooner.** Opus
  found the split sound. The self-merge rule deserves its own review, and
  `f4`, `f5` and `f6` already run directly after `f2` (Fork 3).
- **O6 (Opus). Challenge an interview default only where the charter
  disagrees.** The owner: "It should always vett and challenge them."
  Weighing a default costs no round trip when it is sound, and requirement 5
  now says so.
- **O7. Batched decision rounds, and re-arming the executive with no window
  (Opus); compiling contracts up front and letting pipelines merge
  themselves (Gemini).** Each loses the conversation the owner asked for or
  the ability to follow an epic that changes midway.

**What the source said differently from the review.** Three facts were
checked and came out narrower than stated; the design uses the checked
form. The 77 minutes of medians covers planning too; from a plan approval to
the gate it is about 68. The "16 of 40" econ-data PRs are 5 that applied
migrations and 11 that applied infrastructure changes, and the record does
not say whether any PR did both. `checkPlanPreconditions` refuses on more
than the three conditions named, which is why Q13 exists.

Every file-and-line claim in that revision was checked at `892877e`:
`docs/token-spend-analysis.md` lines 67, 141, 177 and 189; line 8 and the
merge-grant paragraph of the prior epic's design; `checkPlanPreconditions`
and the stakes check in `bin/lib/exec-review-preconditions.ts`; the
never-passed environment names in `bin/lib/claude-headless.ts`; the
`FLOW_SLUG`-only lookup in `bin/flow-stop-guard.ts`; the resume line in
`bin/flow-session-start-hook.ts`; and the incident and the override record
in `bin/flow-merge-guard.ts`.

**The owner's second redirect, on `7ea595a` (this revision).** The owner
read the design that came out of that review and replied twice. What was
settled, and which earlier outcome each point changes:

- **The fresh call (A1) stands, with a condition.** It stays the default
  provided the other option is easy to reach. Every judgment now goes
  through one helper with one contract, and a config key chooses the reader
  (D3, requirement 22, Fork 1). The packet carries documents whole.
- **The window and the fresh agent** are described in the owner's terms,
  with the re-ask as the one way the window can change a verdict (section
  3.17).
- **Merging at the gate (A6) gains an audit.** The owner accepted "merging
  is a check" for now and added that the orchestrator should find steps an
  agent could have run, and look for pipeline errors more widely (D5, D13,
  Fork 6). Q2 is closed.
- **The limits (A2) are replaced.** The owner's 20 was per agent, not runs
  committed. It is now 5 exchanges with one pipeline at one pause. The
  count of 20 runs committed is kept as the limit on money. The per-pause
  limit of 3 redirects is gone (D4). Q8 is closed.
- **The one-way screens (A3) are confirmed:** start strict, log every hit,
  narrow per repo after two weeks (section 3.18). Q7 is closed.
- **Size is not a concern.** Section 3.15 is a record only. The size caveat
  is gone from the recommendation, the ranking and Forks 2 and 5, and the
  option to fold `f3` into `f2` to save a pipeline (A10, Q24) is withdrawn.
- **Review.** The cross-model review runs again on this revision, and after
  any major change.
- **A second model (added while this revision ran).** The owner asked
  whether Gemini through agy should be used anywhere here. The supervisor's
  recommendation is applied as D14 and section 3.19 and built in `f4`; it
  waits for the owner's word (Q35).

Where the source or a cited paper said something narrower than the settled
point, the design uses the checked form:

- A count "per pause" cannot be tied to the time a pipeline entered its
  phase. A redirect at plan approval sends the pipeline back to planning
  and it comes back with a new entry time (`bin/lib/state.ts:1246`), so
  such a count would never reach its limit. It is tied to the decision
  point instead (Q31).
- "Nothing that is available in full is summarised" is not true of today's
  packet. Six limits have to go: the 90,000-character total, the plan
  excerpt, and the cuts on the brief, the cross-model review, the design
  and each logged reason (`bin/lib/exec-review-packet.ts:21` to `:27`, and
  line 118).
- The $20 daily limit is for the whole machine today, not per repo
  (`bin/lib/manager-config.ts:15`; the log it sums is one file).
- arXiv 2605.23296 is a paper about making compaction faster. It states
  that summarising for compaction is "inherently lossy" as its starting
  point, not as its finding.
- Cognition's 2026 post supports a clean context for a reviewer and a fork
  of the full context for an adviser. The decision call is closer to the
  reviewer; the design does not claim the post settles it.
- arXiv 2404.13076 measures a model favouring its own output. The earlier
  epic's design cites it for "a same-family judge favours its own family's
  output" (`.flow/epics/re-design-epic-manager-agent/design.md`, D6), which
  is wider than the abstract. Section 3.19 uses the narrow form.
- `flow-delegate` waits 5 minutes unless told otherwise
  (`bin/flow-delegate.ts:134`), and the table of per-step agy time limits
  has no entry that fits (`bin/lib/delegate-timeouts.ts:29`), so the second
  read passes the plan review's 15 minutes explicitly.
- The recorded pauses cannot simply be replayed. Two of that epic's four
  pipelines had merged by 2026-12-04 and their plan files had gone with
  their worktrees, so the cases have to be rebuilt first (Q32).

Every file-and-line claim added in this revision was checked at `7ea595a`:
`references/output-style.md:154`; line 74 of the manual-test rubric; line
109 of the gate step; line 5 of `bin/flow-merge-guard.ts`; lines
21 to 27, 118 and 229 of `bin/lib/exec-review-packet.ts`; lines 119 and 379
of `bin/lib/exec-review-plan.ts`; line 37 of `bin/lib/exec-review-record.ts`;
line 56 of `bin/lib/exec-review-envelope.ts`; lines 40, 61 and 291 of
`bin/lib/exec-review-preconditions.ts`; line 15 of
`bin/lib/manager-config.ts`; line 1246 of `bin/lib/state.ts`; line 63 of
`docs/token-spend-analysis.md`; line 7 of `docs/eval/applier-replay.md` and
line 435 of `docs/eval/applier-replay.ts`; line 238 of
`bin/lib/exec-review-envelope.ts`; lines 193 and 354 of
`bin/flow-plan-review.ts`; line 134 of `bin/flow-delegate.ts`; line 59 of
`bin/lib/delegate-models.ts`; and line 29 of
`bin/lib/delegate-timeouts.ts`.

## Recommendation

Proceed — one orchestrator per repo is the direction the owner chose and the only option that decides on the owner's behalf with one mental model; every judgment goes through one helper, a fresh call by default with the window one config key away, the gate audit is what moves test steps off the owner, and a second model reads before a merge is released if the owner confirms it (Q35); build `f2` first and use `f2` and `f4` on one repo before launching `f5` (Q26).

## Plan risks

The weakest assumption is that `f2` can be reviewed as one change now that it carries the window, the decision helper with its two modes and the re-ask, the two limits, the standing records, the pre-send check, the replay and the removal of every old caller; if its plan cannot hold that, it splits into the decision helper with its checks and the window with its messages, and `f4`, `f9` and the trial wait on the second half. `f4` now carries the audit and the second model's read as well as the hold, and has the same way out: the second read splits off as its own pipeline after the gate.
