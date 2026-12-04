# Epic design: one orchestrator per repo that drives pipelines on the owner's behalf

Epic `re-evaluate-supervisor-roles-sit`. Facts in sections 3.1 to 3.4 were
read at commit `a56838c` and from this machine's run records on 2026-12-03,
and are kept unchanged. Everything else was rewritten on top of `b0f8958`
after the owner's redirect on design PR #1104, which changed the direction of
this design. The earlier recommendation (keep a per-epic driver, retire the manager
behind an owner wait node) is superseded. The evaluation that led there is
kept in sections 3.6 to 3.8 and under `### Review history`.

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
roles above a pipeline with one, and deletes more than it adds.

What the design recommends, in short:

1. **One orchestrator per repo.** `flow manage "<what to drive>"` starts it and
   it drives by default. It is the only supervisor above a pipeline.
2. **It decides from the product seat.** It loads the owner's charter and the
   repo's product brief, approves and redirects plans, answers interviews, and
   checks each PR's deviations and fit at the gate. It does not review code.
3. **A pipeline accepts its messages by who sent them.** Grants, rulings, the
   answer relay and the headless executive review are deleted. One small check
   runs before a message leaves, and a leash stops a long unattended run.
4. **It merges what it approves**, when every test step is ticked and CI is
   green. Pipelines it drives run with auto-merge off, so nothing merges
   unseen.
5. **Epics are a mode.** No sequencer window and no per-epic driver. A command
   with no model computes what is ready; the orchestrator launches it. A
   change to an epic's plan goes through a reviewed PR that the orchestrator
   opens and, when the review leaves nothing for the owner, merges.
6. **Nothing is lost after a merge or a correction.** Loose ends go to one
   follow-up ledger per repo. The owner's corrections go to a durable
   learnings log.

The smallest version worth using is two pipelines (`f1`, `f2`). The rest is
ordered in section 3.16.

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
3. WHEN a covered pipeline pauses for plan approval and its plan names no
   one-way action THE SYSTEM SHALL let the orchestrator approve or redirect it
   with one message stamped with that pause, the pipeline SHALL continue in
   the same turn, and the decision SHALL be logged with its reason and how to
   undo it (guard tests; lint anchor on the pipeline's message reference).
4. WHEN a message's target is outside the scope, the orchestrator is in watch
   mode, the stamp does not match the target's current pause, an approval's
   plan names a one-way action, or a limit is reached THE SYSTEM SHALL refuse
   the message before it is sent (one guard test per reason).
5. WHEN a pipeline asks interview or clarification questions THE SYSTEM SHALL
   have the orchestrator weigh every recommended default from the product
   seat, answer what the charter and brief settle, ask the pipeline when it
   lacks a code fact, and bring pure taste to the owner (lint anchor on the
   decision rules; one recorded eval scenario).
6. WHEN a driven pipeline's PR reaches the gate THE SYSTEM SHALL merge it only
   when the orchestrator approves, no test step is unticked and CI is green;
   WHEN a step is unticked it SHALL NOT merge and SHALL bring each open step,
   the evidence and a recommendation to the owner (release-command tests,
   including a refusal on one unticked step).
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
11. WHEN the decisions that moved a pipeline since the owner's last message
    reach the limit (default 20), or redirects to one pipeline at one pause
    reach the limit (default 3), or the spend limit is reached THE SYSTEM
    SHALL stop acting, keep watching and send one summary; any message from
    the owner SHALL reset the count (guard tests on each counter).
12. WHEN the orchestrator's session is cleared or compacted THE SYSTEM SHALL
    put the owner's standing instructions and holds back word for word from
    records on disk; WHEN its context passes the threshold it SHALL pause and
    tell the owner (hook fixtures for `clear` and `compact`; threshold test).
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
    a test step, and never approve or merge a plan that names a one-way action
    without a message the owner typed after that pause began (existing lint
    anchors; guard tests).
17. THE SYSTEM SHALL read every limit above from `manager.*` keys in
    `~/.flow/config.json`, each with a documented default (config reader
    tests).

Before and after, from the owner's seat:

| Situation | Today | After this epic |
| --- | --- | --- |
| Starting supervision | Up to four things: `flow manage` (all repos, shallow), `flow epic run <slug>` and `flow epic manage <slug>` per epic, and `flow grant` typed in a plain terminal. | `flow manage "<what to drive>"`, once per repo. |
| A plan waits for approval | The owner reads it and approves in the pipeline's window. On 2026-12-04 eight plans were waiting, four of them for 20 days or more. | The orchestrator approves or redirects reversible plans from the product seat, with conditions. One-way doors and taste arrive as one recommendation the owner can accept in a word. |
| A pipeline asks interview questions | The owner answers, or accepts the pipeline's defaults. | The orchestrator challenges each default from the product seat and answers what the charter and brief settle. Pure taste comes to the owner. |
| A PR is ready | With no unticked step it merges itself, unseen by any supervisor. Otherwise it waits for the owner. | It waits at the gate. The orchestrator checks deviations and fit, and merges when it approves, every step is ticked and CI is green. Otherwise the owner gets each open step with the evidence. |
| An epic's next feature | Launched by a sequencer window or by a driver step the owner asks for. | Launched by the orchestrator, from a command with no model that says what is safe to start. |
| An epic has to change midway | The owner works out the new order across several windows and opens an amend PR by hand. Amend PR #816 has been open since September. | The owner says it once, or the orchestrator notices. A reviewed PR changes the plan, siblings the change invalidates are held, and the owner gets the new order in three lines. |
| A new pipeline appears mid-epic | Nothing relates it to the epic. | The orchestrator reads its request and plan early and reports any dependency. |
| After a merge | Unticked candidates and unfiled untracked items are deleted by `flow done`. | Every loose end is in one ledger per repo and gets one outcome: folded into the epic, bundled, filed, dropped with a reason, or escalated. |
| The owner corrects something | Lost unless the owner edits the charter by hand. | One entry in a durable log, used as guidance at once, and turned into a charter line or a drafted flow issue on the owner's yes. |
| Nothing is happening | The manager's waiter costs nothing; a driver improvises waits that die with the session; a dead waiter goes unnoticed. | Costs nothing. The waiter's heartbeat age shows in `flow ls`. |
| A long unattended run | No limit on a driver. A daily dollar limit on executive reviews. | Stops acting after 20 decisions, 3 redirects at one pause, or the spend limit, and sends one summary. |
| Windows that need attention | Each pipeline's window, a manager window, a driver window per epic, a sequencer window per epic. | One orchestrator window per repo. A pipeline's window only when the owner chooses to go there. |
| Where an approval is typed | The pipeline's window, or `yes #N` in the manager under a relay grant. | Nowhere, for reversible calls. In the orchestrator's window for escalations. The pipeline's window still works. |
| After `/clear` or a compaction | About 74,000 characters of history with standing instructions three times each (driver); a model-written note (manager). | The owner's standing instructions and holds, word for word from disk, once each. |

**Lost:** rulings that a pipeline verifies itself, and `flow grant` (a pipeline will now act on any message that carries its repo's orchestrator name); the rule that no supervisor causes a merge; the headless executive review and the wave review; the sequencer window and its live board; `flow epic run`, `flow epic manage` and the per-epic driver window; `yes #N` handles and manager proposals; the daily reminder; the automatic stop after a plan approval (a fresh context must be asked for in the approval); automatic merging for pipelines the orchestrator drives (a merge now waits for a wake); and one manager across all repos (one window per repo in this version).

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
- **G4 Simplicity.** Fewer mechanisms, less code, and a design the owner can
  hold in mind without knowing flow's internals.
- **G5 Cost when idle and attention when busy.**
- **G6 Bounded damage.** What stops a wrong decision or a runaway session.

The earlier criteria still apply inside these: U1 to U4 (windows, where
approvals are typed, what gets lost, tokens) fall under G2 and G5; S1 to S5
(simplicity, duplicated rules, permission surface, context budget, failure
modes) under G4 and G6; M1 (mid-run epics are not stranded) is a requirement
on every option.

### 3.6 Options

Options 1 to 7 are the earlier set, shortened. Options 8 to 10 are new: 8 is
the direction the owner chose, and 9 and 10 are the two structurally
different alternatives from a design Gemini wrote without seeing any
proposal.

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

**Option 8. One orchestrator per repo, trusted by its name, bounded by one
pre-send check and a leash.** The design in this document.

- Strongest case for: it is the only option that meets G1 to G3 together, and
  it deletes about twice the code it adds (section 3.15). The work that
  caught defects in the field (comparing sibling plans, checking agreed
  conditions at the gate, carrying context into launches) is kept and given
  to the one session.
- Strongest case against: one long-lived model session holds everything flow
  split apart on purpose. It reads PR text, approves plans, causes merges and
  rewrites the epic plan. A pipeline obeys any message that carries its name.
  A model-driven loop was built once and deleted (PR #420) because the owner
  could not steer it. Its context has to stay usable for days.
- Would change my mind: the context pause in `f8` firing more than once a day
  on a normal epic; or the owner reversing more than one in ten of its
  decisions in the first two weeks; or a second person or a remote session
  gaining access to this machine.
- Combines with 2's three fixes. Excludes 3 to 7.

**Option 9. No long-lived session: a watcher with no model, and one headless
model call per event.** Each pause or merge starts a fresh call over a packet
(charter, plan or diff, epic plan, log) that returns approve, redirect,
launch, amend or escalate.

- Strongest case for: no context growth, no clear or compaction to survive,
  and every decision is made from the same inputs.
- Strongest case against: there is no window to talk to, so "at my direction"
  and "also cover pipeline X" need a second surface. Every event pays to load
  the packet from nothing. The headless executive is this pattern, and its
  one field attempt was skipped on a failed precondition.
- Would change my mind: Option 8's session failing its context test (above),
  or wakes so sparse that each one reloads an uncached context anyway.
- Excludes 8 as the starting point; it is the fallback if 8's weakest
  assumption fails (`## Plan risks`).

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
- Excludes 8 and 9.

### 3.7 Ranking

The owner chose Option 8 on PR #1104, after seeing the earlier ranking and an
outline of this one. The ranking below tests that choice against the restated
goal; it agrees with it.

| Rank | Option | G1 delegation | G2 one model | G3 live epic changes | G4 simplicity | G5 cost | G6 bounded damage |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **8** one orchestrator per repo | Approves, answers, merges, re-plans | One command, one window per repo | Reviewed PRs it opens and can merge | Deletes about twice what it adds | Nothing when idle; one turn per event | Pre-send check, leash, one-way doors to the owner, auto-merge off |
| 2 | 9 headless call per event | Same decisions | No window to talk to | Possible, with no conversation | Small, but a second surface for steering | A cold load per event | Same checks |
| 3 | 3 one manager with rulings | Only under grants | One window | Not designed | Keeps all of today's machinery | As 8 | Strongest |
| 4 | 2 then 7 | Relays, decides nothing | Driver per epic | Driver recipe, by hand | Keeps the relay | A driver turn per approval | Strong |
| 5 | 2 then 6 | None | Driver per epic | By hand | Simplest of the earlier set | Low | Strong |
| 6 | 10 pipelines coordinate | Self-approval | Nothing to start | No shared view | Small | Lowest | Weak |
| 7 | 2 alone | None | Three roles | By hand | Three roles | As today | Strong |
| 8 | 1 leave as is | None | Three roles | By hand | As today | As today | Strong |
| 9 | 4 | Rulings per driver | Driver per epic | By hand | More pens | As today | Weaker |
| 10 | 5 | None by design | Manager | None | Small | Cheapest | Strong |

**Ranking: 8 > 9 > 3 > 2 then 7 > 2 then 6 > 10 > 2 alone > 1 > 4 > 5.**

**What the earlier ranking missed.**

1. **It treated the constraints as fixed.** The request said never merging,
   escalate-only at the gate and verified rulings all stay, so Option 3 lost
   because one session would hold the ruling pen and repository writes
   together. The owner has since dropped verified rulings and allowed
   merging. Without a ruling pen, that objection has nothing to stand on.
2. **It optimised where consent is typed.** The owner wants not to type
   consent at all for reversible calls. Options 6 and 7 differ only in which
   window the owner types into.
3. **It read the manager's zero rulings as a verdict on the manager.** It was
   a verdict on the ceremony. Across 18 days the owner never typed a grant
   for flow, and still wants a manager that acts.
4. **No option addressed an epic that changes midway.** The owner names this
   as one of the biggest reasons for the request.
5. **It counted roles, not mental models.** A sequencer and a driver are
   cheap to run and still "a confusing mental model" as two manager-like
   things.

**What it got right, and this design keeps.** The driver's judgment was the
supervisor work with recorded value, so the orchestrator does that work and
may read what it needs. The loop PR #420 deleted trusted a drifted run file
and could not be steered, so launches are decided by a command with no model
that checks GitHub first, every decision is logged with how to undo it, and
the leash returns control to the owner. One long session's context was
Option 3's open risk, and it is still the weakest point here.

### 3.8 The request's candidate list, and how this design was reviewed

| Candidate in the request | Outcome now |
| --- | --- |
| Give each driver a waiter and rulings, retire the manager | Rejected. The waiter is kept; drivers and rulings both go. |
| Leave the roles as they are | Rejected, rank 8. |
| No model-driven sequencing | Rejected as a whole, rank 10. One part is kept: what is safe to launch is computed with no model. |
| Keep both, split ownership strictly | Superseded. Three of its fixes are kept (`f1`). |
| One manager window; the epic playbook becomes a mode | Adopted, with two changes the candidate did not have: one window per repo, started inside the repo, and authority by identity instead of rulings. |

The request asked for a reviewer who sees the facts and options but not the
ranking. Two blind judge runs did that for the first draft. A two-reviewer
cross-model review then read the whole second draft. For this revision
Gemini wrote a design from the owner's goal alone, and then attacked an
outline of this one. Each point, accepted or overridden, is listed under
`### Review history`.

### 3.9 How the owner uses it

**What you type, in total.**

| Moment | You type | Where |
| --- | --- | --- |
| Start | `flow manage "<what to drive>"` | a terminal in the repo (or add `--repo <name>` from anywhere) |
| Try it without it acting | `flow manage --watch "<what to watch>"` | a terminal |
| Change what it covers | "also cover pipeline X", "drive the reports epic too" | the orchestrator's window |
| It escalates | "yes", or a redirect in your own words | the orchestrator's window |
| A PR has an unticked step | tick the box on the PR, then "ticked" | GitHub, then the orchestrator's window |
| An epic must change | "add X to the epic before f4", "drop f6" | the orchestrator's window |
| You disagree with something it did | say so; it undoes what can be undone and logs the correction | the orchestrator's window |
| Review what it has learned | "review learnings" | the orchestrator's window |
| Look at it | `flow attach manager-<repo>` | a terminal |
| Stop | `flow manage --stop` | a terminal |

**Groups of pipelines, and what each costs you.**

| What you want driven | What you type | Limits |
| --- | --- | --- |
| A few standalone pipelines | `flow manage "drive the open pipelines"` in the repo | Each one waits at the gate for the orchestrator's check. |
| Pipelines that are related but not an epic | The same, plus "X and Y touch the same screens" if you know it | It compares their plans at each plan pause. It finds overlaps it can read in plans, not ones hidden in code. |
| One epic | "drive epic `<slug>`" | Starting an approved epic needs your word once, because it commits several pipeline runs. |
| An epic plus ad hoc work in the same repo | Nothing more; a repo scope covers new pipelines | Each new pipeline's request and plan are read early for a dependency on the epic. |
| Several epics in one repo | The same window | One session's context holds all of them; `f8` pauses it before the context fills. |
| Several repos | One `flow manage` per repo | Each window sees only its repo. A dependency across repos is yours to tell it about. |

**A normal day.**

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant CLI as flow (terminal)
  participant Orch as Orchestrator (one Claude session per repo)
  participant Watch as Waiter (background, no model)
  participant Pipe as Pipelines (one session each)
  participant GH as GitHub

  You->>CLI: flow manage "review and drive the open econ-data pipelines"
  CLI->>Orch: start window manager-econ-data in drive mode, save your words
  Orch->>Orch: load your charter and the repo's product brief
  Orch->>You: "Covering 7 pipelines. 2 need you now." (status table)
  Orch->>Watch: arm
  Note over Orch,Watch: Idle. No model calls, no cost.

  Pipe-->>Watch: a pipeline pauses for plan approval
  Watch->>Orch: exits, which wakes the session with what changed
  Orch->>Pipe: read the phase, pause message, plan and sibling plans
  alt reversible, and the charter or brief settles it
    Orch->>Orch: pre-send check passes, decision logged with why and undo
    Orch->>Pipe: message - approve, with conditions 1 and 2
  else one-way door, pure taste, or a limit reached
    Orch->>You: one recommendation you can accept in a word
    You->>Orch: "yes", or a redirect in your own words
    Orch->>Pipe: message carrying your answer
  end
  Orch->>Watch: re-arm, idle again

  Pipe->>GH: implement, verify, CI, review
  Pipe-->>Watch: gated (auto-merge is off for driven pipelines)
  Watch->>Orch: wake
  Orch->>GH: read deviations, test steps, review results, targeted diff hunks
  alt it approves, every test step is ticked, CI is green
    Orch->>Pipe: message - merge (the hold is released)
    Pipe->>GH: the pipeline merges its own PR
    Orch->>Orch: collect loose ends into the follow-up ledger
  else a test step is unticked
    Orch->>You: each open step, the evidence, its recommendation
    You->>GH: tick the box on the PR
    You->>Orch: "ticked"
    Orch->>Pipe: message - merge
  end
```

**One wake.** Dashed boxes are where it stops for you.

```mermaid
flowchart TD
  W["Waiter exits: something changed"] --> R["Light read for each changed pipeline:<br/>phase, last pause message, PR description"]
  R --> K{"What happened?"}
  K -->|"merged, or nothing to do"| L["One log line.<br/>After a merge: collect its loose ends."]
  K -->|"new pipeline in the repo"| N["Read its request and plan early.<br/>Does it depend on an epic feature or a sibling?"]
  K -->|"plan pause"| P["Read the plan, sibling plans, the epic design"]
  K -->|"interview or clarification"| Q{"Do the charter and brief settle it?"}
  K -->|"gated"| G["Read deviations, test steps, journal,<br/>review results, targeted diff hunks"]
  K -->|"an epic feature merged"| E["flow epic next: what is ready, no model.<br/>Launch it with context."]
  P --> D{"No one-way action,<br/>and it is confident?"}
  D -->|"yes"| A["Send approve or redirect.<br/>Logged with why and undo."]
  D -->|"no"| ESC(["Escalate to you: one recommendation"]):::you
  Q -->|"yes"| A2["Answer, challenging the pipeline's default<br/>where the product seat disagrees"]
  Q -->|"needs a code fact"| ASK["Ask the pipeline. Answer on the next wake."]
  Q -->|"pure taste"| ESC
  G --> M{"Approves, every step ticked, CI green?"}
  M -->|"yes"| MG["Send merge. The pipeline merges its own PR."]
  M -->|"no"| ESC
  L --> C
  N --> C
  A --> C
  A2 --> C
  ASK --> C
  MG --> C
  E --> C
  ESC --> C
  C{"Leash or context limit reached?"} -->|"no"| RA["Re-arm the waiter. Idle."]
  C -->|"yes"| PG(["Stop acting, keep watching,<br/>send you one summary"]):::you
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
  B2 --> D2["Unhandled entries guide every later wake"]
  D2 --> F(["Raised: the count is in every status table,<br/>and it asks when an epic finishes, at five, and when you stop it"]):::you
  F --> G2["'review learnings': it groups entries and proposes,<br/>per group, a charter line, a drafted flow issue, or drop"]
  G2 --> I2(["You: yes, no or edit, per group.<br/>Nothing is changed or posted before this."]):::you
  classDef you stroke-dasharray: 5 5
```

**Where it stops for you.** A plan, a merge or an epic change that names a
one-way action. A question of pure taste that neither the charter nor the
brief settles. An unticked test step. A review question on an epic change, or
work it invented. Starting an approved epic. A production write. A limit
reached: the leash, the spend limit or the context threshold. Anything it is
unsure of.

### 3.10 Every constraint that remains, why, and what it costs

| Constraint | Why it exists | What it costs |
| --- | --- | --- |
| One-way doors come to the owner: production writes, deploys, spend, anything irreversible | A wrong call cannot be undone with a revert | One interruption per such plan. The screen is a word list (`ONE_WAY_ACTION_PATTERNS`) that matches on doubt, so a plan that only mentions "subscription" or "billing" also comes to the owner (Q7). |
| It sends messages; it never types keystrokes into a pane | Keystrokes land in whatever the pane is doing at that moment; a message arrives as a turn the pipeline can weigh | It cannot clear a pipeline's context or answer a form in a pipeline's window. This is why merging works by releasing a hold. |
| It never ticks a test step | The merge guard exists because a supervisor once relabelled unticked functional checks and merged a broken feature | Every PR with an unticked step comes to the owner, with the evidence attached (Q2). |
| Every message passes one check before it leaves: in scope, not in watch mode, stamped with the pause it answers, no one-way action on an approve or merge, under the limits | Each line answers one failure a second model found in an outline with no check at all: a stale approval landing on a new plan, a watch-only session acting, a one-way plan approved on a rationalisation | About 150 lines (estimate) and no tokens. A refused message costs one more turn. |
| The pipeline compares the stamp again when the message arrives | The sender cannot see a pause that changes while a message is in flight | About 40 lines (estimate); one helper call per message. |
| Every decision is logged with its reason and how to undo it | The owner reviews a day's decisions in minutes and can reverse one | Two lines in each message. |
| The leash: 20 decisions since the owner's last message, 3 redirects per pipeline per pause, a spend limit | A session that argues with a pipeline all night, or approves forty plans, costs real money | A long unattended run stops and waits for any word from the owner. |
| Anything past a limit needs a message the owner typed after the pause began: a wider scope, watch to drive, a one-way approval, starting an epic | Text read from a PR or a plan must not be able to widen what the session may do | One typed word. The check sees that the owner spoke, not what was said. |
| Pipelines it drives run with auto-merge off | Otherwise a PR with no unticked step merges before the orchestrator has looked | Each merge waits for a wake and a gate read. If the orchestrator is stopped, driven PRs wait at the gate for the owner. |
| The epic's committed plan changes only through a reviewed PR; the orchestrator merges it only when it touches the epic's files alone, the review leaves nothing for the owner, and no question about invented work is open | The manifest's descriptions become pipeline prompts, so an unreviewed edit is unreviewed work | Minutes and one review per change. |
| What is safe to launch is computed with no model, against GitHub | The deleted loop launched from a run file that had drifted | None beyond today's sequencer code, kept as one command. |
| It judges at the product level and reads code only as targeted hunks at the gate | The owner wants the view the pipeline lacks; reading whole diffs would fill its context | It can miss a defect only visible in code. The pipeline's own review covers that. |
| Pure taste comes to the owner | Nothing written down settles it | One interruption. |
| Production checks: read-only, and only commands the repo declares | "Read-only" cannot be told from a command's text | One committed list per repo (Q3). |
| One repo per window | Every epic and issue helper resolves the repo from where it runs | One window per repo; no view across repos. |
| Learning changes skill text and the charter only, after the owner's yes | Changes to flow's machinery would be "an endless series of changes" the owner cannot vet | A learning waits until it is reviewed; until then it is guidance. |
| No sub-agents and no forms in the orchestrator | Unchanged from today's manager | None. |

**Constraints removed, and what each removal risks.**

- **Verified rulings and grants.** Risk: any session on this machine started
  under the orchestrator's name could move a pipeline. Accepted by the owner:
  one user, one machine. The first sign of misuse would be a decision-log
  line the owner did not expect.
- **No supervisor merges.** Risk: a PR that passes its tests but fits the
  product badly can land. Undo is a revert. The merge guard still re-derives
  every condition at the moment of the merge.
- **The manager never reads diffs or state.** Risk: context growth and
  planted text in what it reads. The tiers in D3 bound the first; the
  one-way screen and the owner-turn rule bound what planted text could
  cause.
- **A sequencer that cannot be talked into anything.** The launch decision
  still has no model. What is new is that a model chooses when to ask.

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
| Issue #1007 (executive spend comment) | Open | **Moot once `f3` lands** | The executive it describes is deleted. |
| Issue #1058 (delegated UI sign-off) | Open, parked | **Stay parked** | It depends on a grant class that `f3` deletes; Q2 is where it would return. |
| Issue #1006 (product brief longer than the cap every reader applies) | Open | **Keep; `f2` reads the brief whole** | The orchestrator's perspective depends on the full brief. |
| Brief ignores plan candidates (`bin/lib/manager-brief.ts` looks for a heading plans do not write) | Unfiled | **Fix in `f2`** | The brief is the every-wake read, so this now matters. |

Candidate follow-ups raised by the reviews and not taken into this epic:

- Typed interface contracts between sibling features, enforced by the plan
  lint, so sibling conflicts are caught before a pause.
- One window across several repos.
- Automatic rotation of the orchestrator's context, if the pause in `f8`
  proves frequent.
- Letting the orchestrator tick a test step it verified itself (Q2), after
  the measurement `f4` records.
- A per-repo list of words the one-way screen should ignore (Q7).

### 3.12 New epic or amendment

**New epic**, as the owner's default says. The earlier reasons hold (the
prior design carries three stacked amendments; the goals differ), and there
is now a stronger one: this epic deletes most of what that epic built.

### 3.13 Migration and adoption

- **Nothing changes for a running epic until `f5` merges.** `f1` to `f4`
  leave `flow epic run`, `flow epic manage`, `flow epic launch` and
  `flow epic bind` as they are.
- **Adoption, from `f5`.** In the epic's repo, "drive epic `<slug>`" makes the
  orchestrator read the committed manifest and the run record
  (`flow epic status <slug> --json`), check both against GitHub with
  `flow epic next`, and continue from there. It never relaunches a feature
  that is bound. It prints the standing instructions it finds in the old
  driver's checkpoint record and keeps the ones the owner confirms. It names
  any sequencer or driver window still open for that epic and asks the owner
  to close it.
- **The four epics mid-run today** are adopted this way or finished under
  today's commands before `f5` and `f6` merge; either works.
- **This epic is the first adoption.** It starts under today's commands and
  moves to the orchestrator when `f5` lands.
- **`flow epic status`, `launch`, `bind`, `ls`, `done` and `create` stay.**
  They are also the manual fallback if the orchestrator misbehaves.
- **A pipeline stopped at the old post-approval pause** when `f1` lands still
  resumes on the owner's `continue` or `/clear`.
- **Existing grants are ignored after `f3`.** Between `f2` and `f3`, a
  pipeline in a repo that still has a plan grant may be approved by the
  headless executive before the orchestrator wakes; the orchestrator then
  sees a pipeline that has moved on and logs it.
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
kept, because watching without acting is the state the leash already needs.
Scope changes by talking to it. Consequences: several repos means several
windows; widening to one window later is the same skill with a wider scope.

**D2. A pipeline acts on the orchestrator's messages because of who sent
them, and one check runs before a message leaves.** Context: in 18 days no
grant was typed for flow and no ruling was written, and grants, rulings and
the executive they gate cost about 3,600 lines. Decision: typed messages (`approve`, `redirect`,
`answer`, `merge`, `cancel`, `note`), each carrying a stamp of the pause it
answers, a reason and an undo line. The existing send guard becomes the one
check: target in scope; not in watch mode; stamp equals the target's current
phase and the time it entered it; on `approve` and `merge`, the existing
one-way screen passes on the plan; limits not reached. A message marked as
the owner's own answer skips the screen and needs a prompt the owner typed
after that pause began. The pipeline compares the stamp once more on
receipt. The guard writes the decision log. Consequences: no ruling files,
no grants, no relay, no executive; the residual risk is in section 3.10.

**D3. It judges from the product seat and reads in tiers.** Context: the
owner wants the view a pipeline lacks, and one session's context must last.
Decision: it loads the charter (`## Deciding on my behalf` in
`~/.flow/product.md`) and the repo's `.flow/product.md` whole. Every wake:
phase, last pause message, PR description. Plan pause: the plan, sibling
plans, the epic design. Gate: the PR's deviations, the journal, review
results, targeted hunks. Transcripts only when asked. Interviews: it weighs
every default, answers what the charter and brief settle, asks the pipeline
for a code fact, and brings pure taste to the owner. (Features launched
from an epic skip the interview today, so this applies to standalone
pipelines and to clarification pauses.) Consequences: no diff-summary
helper; it will sometimes ask a pipeline a question a code
reader would not need to.

**D4. The leash.** Context: nothing bounds a driver today. Decision: a
counter of decisions that moved a pipeline since the owner's last typed
message (default 20), a counter of redirects per pipeline per pause (default
3), and a spend limit on the orchestrator's own session. At a limit it stops
acting, keeps watching and sends one summary. A hook resets the counters on
any message the owner types. Consequences: the decision count is also the
real bound on pipeline spend, since each approval or launch commits one
pipeline run (Q8).

**D5. It merges by releasing a hold.** Context: the owner requires that it
can merge; the merge guard refuses any unticked step and must keep doing so.
Decision: pipelines it drives run with auto-merge off. At the gate it reads
the tier in D3. If it approves, a release command with no model checks that
no step is unticked, CI is green and the plan names no one-way action, then
turns auto-merge back on for that pipeline, and the `merge` message makes
the pipeline run its own gate and merge step again. The merge guard is
unchanged. Consequences: the pipeline still merges its own PR and does its
own cleanup; the orchestrator can never merge past an unticked step.

**D6. Epics are a mode.** Context: a sequencer window and a driver session
per epic today. Decision: the sequencer's launch guard becomes one command,
`flow epic next <slug>`, that makes a single pass with no model and prints a
verdict per ready feature; `flow epic launch` runs the same guard for its
feature. The orchestrator calls both, passes launch context itself, attaches
pipelines to nodes with `flow epic bind`, and updates the board. The
sequencer loop and its window are deleted. Consequences: one launcher, so
launch context needs no separate store; a model chooses when to launch, a
command decides whether it is safe.

**D7. An epic's plan changes through a reviewed PR the orchestrator may
merge.** Context: epics change midway, and a hand-merged amend PR has been
open since September. Decision: a helper opens the change from a temporary
worktree, runs the validators and the same cross-model review a new design
gets, and merges only a PR that touches the epic's files alone, with nothing
left for the owner in the review and no unticked owner question. Work the
orchestrator invented is written as an unticked owner question, so the same
box parser that guards feature merges blocks the self-merge. It holds
siblings a change invalidates, and cancels one only when the merged change
removed its node or the owner said so. The per-epic driver skill is deleted
here. Consequences: a second, narrow exemption to "never merges", written
into the contract by name.

**D8. One follow-up ledger per repo.** Context: `flow done` deletes unticked
candidates and unfiled untracked items. Decision: a capture step with no
model at the merge step and at `flow done`; the orchestrator gives each
entry one outcome. Read-only production checks run only from a list the repo
commits. Consequences: a new named site that may file issues; the unfinished
`f6-followup-routing` is absorbed.

**D9. Its memory is on disk, and it pauses before its context fills.**
Context: a model-written checkpoint drops conditions over several clears.
Decision: standing instructions and holds are records holding the owner's
typed words; the session-start hook puts them back after a clear and after
a compaction; a status-line script writes the context percentage and the
session's cost to a file; past a threshold the orchestrator pauses and tells
the owner. No automatic rotation. Consequences: three facts about Claude
Code must be confirmed when `f8` is planned (Q13).

**D10. Learning is a log first.** Context: corrections are lost today.
Decision: an append-only log under `~/.flow/`, read as guidance while
entries are unhandled, raised in every status table and at three moments,
and turned into a charter line or a drafted flow issue only on the owner's
yes. Consequences: flow's machinery never changes because of a learning.

**D11. Three fixes from the earlier draft are kept, as one pipeline.**
Context: they are independent of the orchestrator and fix recorded defects.
Decision: an approved plan continues without a second reply; a standing
instruction shows once in a restored history; every pipeline that starts
waiting is announced once and listed, with the wait measured. Consequences:
the earlier draft's pause-side record of agreed changes is dropped, because
conditions now travel inside the approval itself.

**D12. Every limit is a config key.** Decision: each feature adds its keys
under `manager.*` with a default and one row in `docs/configuration.md`. No
feature of its own.

### 3.15 What is deleted, and the net change in size

Counted from the files at `b0f8958` (source lines, tests apart). Additions
are estimates from comparable helpers in the repo, not measurements.

| | Deleted | Added (estimate) |
| --- | --- | --- |
| Grants (`grant-cli`, `grant-target`, `manager-grants`) | 776 | 0 |
| Rulings, handles, proposals | 567 | 0 |
| Headless executive (`flow-exec-review` and seven modules; the one-way screen and the charter reader are kept) | about 2,300 | 0 |
| Sequencer loop, state, events and board (`plan`, `guard`, `observe`, `launch` are kept for `flow epic next`) | about 1,400 | about 120 |
| Daily reminder, `flow epic run` and `flow epic grant` verb code, deny rules for the above | about 400 | 0 |
| Pre-send check, receive-side stamp check, leash, mode, hold and release | 0 | about 550 |
| Epic change helper | 0 | about 250 |
| Follow-up capture and ledger | 0 | about 350 |
| Standing records, hook change, status-line script, threshold | 0 | about 300 |
| Learnings helper | 0 | about 200 |
| The three fixes | 0 | about 250 |
| **Source total** | **about 5,400** | **about 2,000 to 2,500** |
| Tests | about 6,300 | about 2,500 |
| Skill text | `flow-epic-run` (23,239 characters) deleted; `flow-manage` and its two references (22,659) and the pipeline's message reference (6,263) rewritten | one skill of about 30,000 characters across a core and six references |

Net: about 3,000 fewer source lines, about 3,800 fewer test lines, and
roughly 19,000 fewer characters of supervisor skill text. Roles above a
pipeline go from three to one, commands from four (`flow manage`,
`flow epic run`, `flow epic manage`, `flow grant`) to one, and model
sessions the owner may have open per repo from two or more to one.

The honest caveat: the deletions are certain and counted; the additions are
guesses that could be half as large again. Even then the epic ends smaller
than it started.

### 3.16 The smallest first version, and the order of the rest

**First version: `f1` and `f2`, in parallel.** After them,
`flow manage "drive the open pipelines"` in one repo approves and redirects
plans and answers interviews from the owner's seat, with the pre-send check
and the leash. Merging and epics still work as today. This is worth using by
itself: eight plans were waiting for approval on 2026-12-04.

**Then, in the order the dependencies allow:**

1. `f4` merging at the gate, `f8` context and spend bounds, `f9` learning.
   All three need only `f2`.
2. `f5` epics as a mode, then `f6` epic changes through reviewed PRs. These
   are the owner's largest pain and need `f4`'s hold.
3. `f3` deleting grants, rulings and the executive. It can run any time
   after `f2`; nothing waits on it.
4. `f7` follow-ups, last, because folding one into an epic needs `f6`.

There is no owner wait node. No decision is left that must be taken before a
feature can start; every open question has a recommended default.

## 4. Feature decomposition

Nine features, no wait node. Roots are `f1` and `f2`, which run in parallel
and together are the first version. Each feature after `f2` adds its own
reference file under `skills/pipeline/flow-manage/references/` and, where it
adds commands, its own `flow-manager-ctl` module, so features that run side
by side collide on one line of an index, not on shared prose.

### f1-three-fixes · An approved plan starts building without a second reply, a restored history shows each standing instruction once, and every waiting pipeline is announced and listed — **[root]**

Hides D11. Produces nothing later features consume. Earns its run: three
recorded defects that hold whether or not an orchestrator is running, one of
them a reply the owner types on every pipeline.

### f2-orchestrator-drives · `flow manage "<what to drive>"` starts one orchestrator for the repo that approves, redirects and answers paused pipelines from the owner's seat — **[MVP · walking-skeleton root]**

Hides D1, D2, D3 and the counters of D4. Produces the per-repo manager home,
the typed and stamped message format, the pre-send check, the owner-turn
record and the rewritten skill with its references directory. Everything
else hangs off these. Takes issue #1096 and the brief's heading fix with it.

### f3-retire-rulings · Grants, rulings, the answer relay and the headless executive review are deleted

Hides the removal half of D2. Consumes `f2`'s rewritten pipeline message
reference, after which nothing calls the ruling verifier. A pure deletion,
kept apart from `f2` so that the new path can be reviewed without 3,600
lines of removals around it.

### f4-merge-at-gate · A driven pipeline's PR waits at the gate, and the orchestrator merges it when it approves, every test step is ticked and CI is green

Hides D5. Consumes `f2`'s message format and pre-send check (it adds the
`merge` kind). Produces the hold and release commands. Earns its own review:
it is the change to "no supervisor merges".

### f5-epic-mode · The orchestrator runs epics: it launches what is ready, notices new work, and takes over epics already under way; the sequencer window is gone

Hides D6. Consumes `f4`'s hold (to hold siblings) and `f2`'s wake loop.
Produces `flow epic next` and the epic reference. Takes issues #1028 and
#1029 with it.

### f6-epic-pivots · An epic's plan changes midway through a reviewed PR the orchestrator opens, and merges itself when the review leaves nothing for the owner; `flow epic run` is gone

Hides D7. Consumes `f5`'s epic reference, `flow epic next` and adoption,
which must exist before the per-epic driver skill is removed. Produces the
epic change helper.

### f7-followups · Loose ends after a merge land in one ledger per repo; the orchestrator vets, bundles, files, folds or drops each one, and runs the read-only production checks the repo declares

Hides D8. Consumes `f6`'s epic change helper (to fold a follow-up into an
epic). Absorbs the capture half of the unfinished `f6-followup-routing`.

### f8-context-bounds · The orchestrator stays usable for days: the owner's standing instructions and holds live on disk and come back after a clear or a compaction, and it pauses before its context or its spend limit is reached

Hides D9 and the spend limit of D4. Consumes `f2`'s per-repo home and
owner-turn record.

### f9-learning · The owner's corrections are kept in a durable log, guide the orchestrator while they wait, and become a charter line or a drafted flow issue only on the owner's yes

Hides D10. Consumes `f2`'s status table, owner-turn record and charter
loading.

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
  f8[f8-context-bounds]
  f9[f9-learning]
  f2 --> f3
  f2 --> f4
  f4 --> f5
  f5 --> f6
  f6 --> f7
  f2 --> f8
  f2 --> f9
```

## 6. Open Questions

- **Q1. The final command and flag.** The owner asked whether `--drive` is needed at all. **Recommended:** `flow manage "<what to drive>"` drives; there is no `--drive` flag; `--watch` is the one opt-in, and `flow manage --stop` stops it — a flag for the default is a second way to say the same thing, while watching without acting is a state the leash needs anyway, so exposing it costs one flag. Inside the window, "just watch" and "start driving" do the same by talking. [confidence: medium] [anchor: user: "is there a reason to even have --drive?"]
  - **Stakes:** user — the alternative is no flag at all (always drive), which is simpler by one flag and loses the way to try it on a repo without it acting.
- **Q2. May the orchestrator tick a test step it has verified itself with read-only evidence?** For: without it, every PR with an unticked step still comes to the owner. Against: the merge guard exists because a supervisor once relabelled unticked functional checks and merged a broken feature. **Recommended:** not in this epic; it brings each open step to the owner with the evidence and its recommendation, the owner ticks the box on the PR, and `f4` records for every gated PR which steps were open and whether the owner accepted them unchanged; revisit when two weeks of that record exist. [confidence: medium] [anchor: bin/flow-merge-guard.ts:5]
  - **Stakes:** both — too strict and the owner stays the bottleneck at the gate; too loose and the one mechanical stop before a merge depends on a model's reading of its own evidence.
- **Q3. How far do read-only production checks go?** **Recommended:** only commands the repo lists in a committed file (name, command, what healthy looks like): log tails, alert lists and plain HTTP reads of a health page; run after a merge the orchestrator released and when the owner asks, never on a timer; reading a production database only if the list names it with read-only credentials; anything not listed, and anything that writes, comes to the owner. [confidence: medium] [anchor: weighing: risk — a command's text does not show whether it writes, so the repo has to say which ones are safe]
  - **Stakes:** both — a list too short makes the checks useless; no list lets a model decide what counts as read-only against production. Which commands go on econ-data's list is the owner's call when `f7` is planned.
- **Q4. Is trusting the sender's name enough?** Any session on this machine started under the orchestrator's name could move a pipeline. **Recommended:** accept it, as the owner chose; the decision log shows every message that moved a pipeline, and the choice should be revisited if a second person or a remote session ever gets access to the machine. [confidence: high] [anchor: user: "I would probably lean towards keeping it open and more simple"]
  - **Stakes:** system — the protection given up was never exercised; restoring it later means rebuilding a verifier.
- **Q5. The headless executive review goes with `flow grant`.** It can only run under a grant, so deleting grants leaves it unreachable; `f3` deletes it and the wave review. The orchestrator's own judgment replaces both. **Recommended:** delete — its one field attempt was skipped, and keeping a second judge the owner cannot switch on is dead weight. [confidence: medium] [anchor: adjacent: bin/flow-exec-review.ts]
  - **Stakes:** system — the executive judged from a fresh context each time; the orchestrator judges from a long-lived one. If that proves worse, Option 9 is the route back.
- **Q6. Should the pipeline compare the stamp again when a message arrives?** **Recommended:** yes, with one small helper call — the sender's check cannot see a pause that changes while the message is in flight, and the failure is a stale approval landing on a plan nobody vetted. [confidence: medium] [anchor: adjacent: bin/lib/manager-rulings.ts:358]
  - **Stakes:** system — about 40 lines; without it the race is rare and its result is an unreviewed plan being built.
- **Q7. The one-way screen matches words.** A plan that only mentions "subscription", "billing" or "quota" is sent to the owner, and econ-data's plans use those words. **Recommended:** keep the list as it is for the first two weeks, log which pattern caused each escalation, then decide on a per-repo ignore list from that record. [confidence: medium] [anchor: bin/lib/exec-review-preconditions.ts:40]
  - **Stakes:** user — too many false alarms and the owner is back to approving most plans in one repo; loosening it blind risks waving through a real one-way action.
- **Q8. The leash's defaults, and what counts.** **Recommended:** 20 decisions since the owner's last message, counting every approve, redirect, answer, merge, cancel and launch; 3 redirects per pipeline per pause; a spend limit of 25 dollars on the orchestrator's own session per unattended stretch; all three are config keys. [confidence: medium] [anchor: user: "Maybe 20 roundtrips max for each unsupervised loop?"]
  - **Stakes:** user — the spend limit covers only the orchestrator's session. Each approval or launch also commits one pipeline run, and merged runs have a recorded median of $46.42 (`docs/token-spend-analysis.md`), so a full stretch of 20 decisions can commit several hundred dollars of pipeline work. The decision count is the real bound on that.
- **Q9. Does starting an approved epic need the owner's word?** **Recommended:** yes, once per epic, typed in the orchestrator's window — it commits several pipeline runs, and a repo scope would otherwise start a new epic the moment its design merges. [confidence: medium] [anchor: weighing: reversibility — launches spend money that a later cancel does not return]
  - **Stakes:** user — one typed word per epic.
- **Q10. When may the orchestrator merge its own epic-change PR?** **Recommended:** only when every changed path is under that epic's directory, the three validators pass, new or changed feature descriptions name no one-way action, the cross-model review leaves nothing marked for the owner, and the PR has no unticked owner question; work it invented is always written as such a question. [confidence: medium] [anchor: bin/lib/epic-launch.ts:100]
  - **Stakes:** both — the manifest's descriptions become pipeline prompts, so a wrong self-merge starts wrong work; a rule too strict brings back amend PRs that sit open.
- **Q11. Hold or cancel?** **Recommended:** hold by default (a driven PR cannot merge until released, so a hold is free); cancel a sibling only when a merged epic change removed its node or the owner said so, because a cancel closes the PR and removes the worktree. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/redirect-handling.md:130]
  - **Stakes:** user — a held pipeline keeps running until its gate and spends tokens on work that may be dropped.
- **Q12. What does `flow manage --stop` do to PRs it is holding?** **Recommended:** it lists them and leaves auto-merge off; the owner merges in the pipeline's window or starts the orchestrator again — turning auto-merge back on at stop could merge work nothing has checked. [confidence: medium] [anchor: weighing: risk — a silent merge after a stop is the outcome the hold exists to prevent]
  - **Stakes:** user — a stopped orchestrator leaves PRs waiting until the owner acts.
- **Q13. Three facts about Claude Code that `f8` depends on were not verified here.** That the session-start hook fires after a compaction, that the status-line script receives the context percentage and the session's cost, and that it keeps running in a tmux window nobody has attached. The owner's notes state the first two; flow's hook today handles only a clear. **Recommended:** `f8`'s plan confirms each against the Claude Code documentation and a live session before building on it, and names its fallback (re-inject on the next wake; read usage from the transcript) for any that fails. [confidence: low] [anchor: adjacent: bin/flow-session-start-hook.ts:3]
  - **Stakes:** system — if the percentage is not available, the context pause has nothing to read and Option 9 moves closer.
- **Q14. The context threshold, and no automatic rotation.** **Recommended:** pause at 70 percent, tell the owner to type `/clear`, and resume from disk; no rotation the session triggers itself until that pause proves frequent. [confidence: medium] [anchor: adjacent: skills/universal/flow-checkpoint/SKILL.md:111]
  - **Stakes:** user — a pause that fires overnight stops the run until morning; automatic rotation would need keystrokes typed into a pane, which the design avoids.
- **Q15. Which repo, when the command is run outside one?** **Recommended:** the current repo first; then `--repo <name>`; then a repo name that appears in the words when exactly one known repo matches; otherwise it lists the repos it knows and stops. [confidence: medium] [anchor: adjacent: bin/lib/manage.ts:7]
  - **Stakes:** user — a wrong guess starts an orchestrator on the wrong repo; the first thing it prints is the repo and the pipelines it covers.
- **Q16. Corrections typed in a pipeline's window, and drafts for the flow repo.** **Recommended:** any flow session can append to the learnings log, and the pipeline's redirect reference gains one line telling it to; an issue for flow drafted from another repo is written to a file with the command to file it, because the issue helper files only in the repo it runs in. [confidence: medium] [anchor: bin/flow-create-issue.ts:11]
  - **Stakes:** user — without the pipeline-side line, most corrections (they are typed in pipeline windows) never reach the log.
- **Q17. Should an approved plan continue by itself?** Carried from the earlier draft. **Recommended:** yes; a fresh context is asked for in the approval (`approve, then clear`). [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/phases/step-04-approval.md:142]
  - **Stakes:** both — implementation then runs on the planning context unless asked otherwise; compare the median cost of merged runs before and after against $46.42 and flip the default if it rises materially.
- **Q18. Do announcements stay opt-in?** They fire only when `FLOW_NOTIFY=1` is set. **Recommended:** keep the opt-in; the list in `flow ls` and the orchestrator's status table need no setting. [confidence: medium] [anchor: adjacent: bin/flow-notify.ts:10]
  - **Stakes:** user — an owner who never set it gets the list and no desktop notice.
- **Q19. Does follow-up capture run in a repo with no orchestrator?** **Recommended:** yes; capture is one append with no model, and the ledger is read whenever an orchestrator is next started there. [confidence: medium] [anchor: adjacent: bin/flow-untracked.ts:15]
  - **Stakes:** system — a ledger nobody reads grows; entries older than 90 days are shown once and then archived.
- **Q20. Should a plan with an unanswered "needs user input" question block an approval mechanically?** **Recommended:** not in the first version; the decision rules tell the orchestrator to answer it from the charter or bring it to the owner, and a mechanical block is added if one is ever approved past. [confidence: low] [anchor: adjacent: bin/lib/exec-review-preconditions.ts:348]
  - **Stakes:** user — a plan approved past its own open question builds on a guess.
- **Q21. The gap between `f2` and `f4`.** In the first version a driven pipeline keeps its own auto-merge setting, so a PR with no unticked step still merges without the orchestrator's gate check, as today. **Recommended:** accept it for the first version rather than put merging into `f2`. [confidence: medium] [anchor: weighing: effort — `f2` is already the largest feature, and the gap is today's behaviour, not a new risk]
  - **Stakes:** user — until `f4` lands, "nothing merges unseen" is not yet true.
- **Q22. Unfinished work.** Section 3.11 lists each item. **Recommended:** drop `f7-merge-grant`; fold `f6-followup-routing` into this epic and drop its pipeline; close the old epic and PR #816; keep the two Google-plan pipelines outside; decide the modernize epic separately. [confidence: medium] [anchor: weighing: footprint — both old features are built on grants and rulings, which this epic deletes]
  - **Stakes:** both — the owner cancels or keeps those pipelines; this design touches none of them.
- **Q23. New epic rather than an amendment.** **Recommended:** new epic. [confidence: high] [anchor: user: "The owner's default is a new epic"]
  - **Stakes:** system — an amendment would rewrite a manifest under a running sequencer.
- **Q24. Epic size, and where to cut.** Nine features; I judged this epic-sized because the owner asked for merging, live epic changes, follow-ups, context bounds and learning on top of the orchestrator itself. **Recommended:** keep nine; if the owner wants less, stop after `f6` (the first version, merging, and epics that can change) and leave `f7`, `f8` and `f9` as later standalone pipelines from the same descriptions. [confidence: medium] [anchor: weighing: effort — each feature costs one plan review, one cross-model review and one gate]
  - **Stakes:** user — stopping after `f6` leaves follow-ups deleted as today, no context pause and no learnings log. Of the three, `f8` is the one this design treats as required for multi-day use.
- **Q25. One repo per window.** **Recommended:** as the owner agreed; a dependency across repos is the owner's to state. [confidence: high] [anchor: user: "i'm ok starting with per-repo first"]
  - **Stakes:** user — two repos mean two windows and two leashes.
- **Q26. Is the direction supported by evidence, or only chosen?** Chosen. The field evidence shows the manager's and driver's defects and that the owner's approvals are the bottleneck (eight plans waiting); it cannot show that a product-seat orchestrator approves well. **Recommended:** use the first version on one repo for a week before launching `f5`, and read the decision log for reversals. [confidence: medium] [anchor: weighing: reversibility — `f1` and `f2` can be used, judged and stopped with `flow manage --stop` before anything else is built]
  - **Stakes:** both — if its approvals are poor, the later features build on a judge the owner does not trust.
- **For the owner's information, no decision needed.** On 2026-12-04 the manager window and the sequencer window for `re-design-epic-manager-agent` were both open. Eleven pipelines were waiting on the owner across flow and econ-data. This revision ran no command against another pipeline and changed nothing outside this epic's two files.

## Request vetting

- **Hypothesis:** One orchestrator session per repo, trusted by its name and bounded by one pre-send check and a leash, can replace the manager, the per-epic driver and the sequencer; this is false if its context cannot stay usable across a multi-day epic or if its product-seat approvals pass plans the owner would have stopped.
- **Case against:** The chosen approach gives one long-lived model session every power flow split apart on purpose: it reads PR text, approves plans, causes merges and rewrites the epic plan, and a pipeline now obeys any message that carries its name. The prior design records that a model-driven loop was built and deleted because the owner could not steer it, and this machine's only manager session went deaf for days without anyone noticing. [anchor: .flow/epics/re-design-epic-manager-agent/design.md]
- **Sources:** no outside source: an evaluation of flow's own roles from its source, its design history, this machine's run records and the owner's stated goal
- **Verdict:** adopt-with-conditions: build the first version (`f1`, `f2`) and use it on one repo before launching `f5`; keep the pre-send check, the leash and auto-merge off on every driven pipeline; and treat `f8`'s context pause as required for multi-day use

## Decision analysis

**Fork 1: a long-lived session, or a headless model call per event?**

- **Long-lived session (Option 8).** Downstream: `f2` builds the wake loop
  and the window the owner talks to; `f8` exists to keep its context usable;
  `f9` captures corrections in that window.
- **Headless call per event (Option 9).** Downstream: `f2` becomes a watcher
  and a packet builder; `f8` disappears; a separate surface is needed for
  steering by talking, and `f9` has no window to capture corrections in.

Exclusive as a starting point. Ranking: **session > headless call**, because
the owner asked to direct it in conversation. The headless call is the
fallback if the session fails its context test, and `f4` to `f7` would
survive that change: their commands and checks have no model in them.

**Fork 2: delete the old machinery inside the feature that replaces it, or
in removal features of their own?**

- **All inside.** Downstream: `f2` carries about 3,600 lines of deletions
  around the new path, and one review covers both.
- **All at the end.** Downstream: dead code through six pipelines, and one
  very large removal PR.
- **Mixed.** Grants, rulings and the executive go in `f3`, a pure deletion
  that runs beside the other work. The sequencer loop goes inside `f5`,
  because `f5` reshapes those same files into `flow epic next`. The driver
  skill goes inside `f6`, because `f6` replaces its last recipe.

Exclusive. Ranking: **mixed > all at the end > all inside**. Mixed also
keeps today's epic commands working until adoption exists.

**Fork 3: epics as a mode and epic changes, one feature or two?**

- **One.** Downstream: a single large PR mixing launch mechanics with a new
  exception to "never merges".
- **Two.** Downstream: `f5` is usable alone (launch, notice, adopt), and
  `f6`'s self-merge rule gets its own review.

Exclusive. Ranking: **two > one**.

**Fork 4: does merging land in the first version?**

- **In `f2`.** Downstream: the first version is larger and changes the merge
  path before the owner has seen the orchestrator judge anything.
- **In `f4`.** Downstream: the first version is smaller; until `f4`, a PR
  with no unticked step merges unseen, as today (Q21).

Exclusive. Ranking: **`f4` > `f2`**.

**Verdict:** a long-lived session, mixed deletion, two epic features, and
merging in `f4`. It feeds the `Proceed` recommendation below.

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

Every file-and-line claim repeated here from the two Gemini files was
checked at `b0f8958`: the phase lock in `bin/lib/manager-rulings.ts`, the
manifest description becoming the pipeline prompt in
`bin/lib/epic-launch.ts`, auto-merge routing in the gate step, the
single-repo rule in `bin/flow-create-issue.ts`, the pattern list in
`bin/lib/exec-review-preconditions.ts`, and the note in the checkpoint skill
that a session cannot clear itself. None was contradicted.

## Recommendation

Proceed — one orchestrator per repo is the direction the owner chose, it is the only option that decides on the owner's behalf with one mental model, and it ends with less code than it starts with; build `f1` and `f2` first and use them before the rest (Q26).

## Plan risks

The weakest assumption is that one long-lived session keeps a usable context across a multi-day epic on light reads and disk records; if `f8`'s pause fires daily, the wake loop built in `f2` has to become a headless call per event (Option 9), and `f2`, `f8` and `f9` are re-cut around it.
