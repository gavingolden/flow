# Epic design: one orchestrator per repo that drives pipelines on the owner's behalf

Epic `re-evaluate-supervisor-roles-sit`. Facts in sections 3.1 to 3.4 were
read at commit `a56838c` and from this machine's run records on 2026-12-03,
and are kept unchanged. The direction was set by the owner's redirect on
design PR #1104 (commit `892877e`): one orchestrator per repo. This revision
applies the cross-model review of that commit. Its largest change: the
orchestrator's window no longer decides anything in its own growing context.
Every decision about a pipeline is one fresh model call over a fixed packet.
Each review point, accepted or overridden, is listed under
`### Cross-model review (AGY)`. The earlier recommendation (keep a per-epic
driver, retire the manager behind an owner wait node) stays superseded; the
evaluation that led there is kept in sections 3.6 to 3.8 and under
`### Review history`.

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
2. **It decides from the product seat, in a fresh call each time.** The window
   the owner talks to holds only the owner's words, standing instructions,
   holds and escalations. Each decision about a pipeline (approve, redirect,
   answer an interview, release at the gate, change an epic, route a
   follow-up) is one fresh model call over a fixed packet: the owner's
   charter, the repo's product brief, the owner's standing instructions, the
   plan or PR, sibling plans and the epic design. It does not review code.
3. **A pipeline accepts its messages by who sent them.** Grants, rulings and
   the answer relay are deleted. The headless executive's packet builder,
   mechanical checks and judge are kept and become that decision call. One
   small check runs before a message leaves, and a leash stops a long
   unattended run.
4. **It merges what it approves, and that is a check, not yet relief at the
   gate.** A PR with every test step ticked merges without the owner today.
   Under this design the same PRs merge, now after a check that the work
   still fits its plan and the product. A PR with an unticked step still
   comes to the owner, in one message with the evidence, and the owner
   releases it with one reply. How much gate work moves off the owner is
   decided by Q2.
5. **Epics are a mode.** No sequencer window and no per-epic driver. A command
   with no model computes what is ready; the orchestrator launches it. A
   change to an epic's plan goes through a reviewed PR that the orchestrator
   opens and, when the review leaves nothing for the owner, merges.
6. **Nothing is lost after a merge or a correction.** Loose ends go to one
   follow-up ledger per repo. The owner's corrections go to a durable
   learnings log.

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
   with one fresh model call over a packet read from disk; WHEN the mechanical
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
   for merging only when the decision call approves, no test step is
   unticked, CI is green and no changed file is on the one-way path list;
   WHEN a step is unticked or such a path changed it SHALL NOT release it and
   SHALL bring each open step, the evidence and a recommendation to the owner
   in one message; WHEN the owner replies in the orchestrator's window THE
   SYSTEM SHALL carry that line word for word to the pipeline, which merges
   only if the line says to (release tests, including a refusal on one
   unticked step and one on a migration path).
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
11. WHEN the pipeline runs committed since the owner's last message (a plan
    approval or a launch, counted once per pipeline) reach the limit (default
    20), or redirects to one pipeline at one pause reach the limit (default
    3), or the day's spend on decision calls reaches its limit THE SYSTEM
    SHALL stop acting, keep watching and send one summary that states the
    count and the dollars it has committed; a message from the owner SHALL
    reset the count; a gate release, an answer or a hold SHALL NOT count
    (guard tests on each counter).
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
17. THE SYSTEM SHALL read every limit above, and the decision call's model and
    effort, from keys in `~/.flow/config.json`, each with a documented default
    (config reader tests).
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
    pattern or the path that caused it (log fixture).

Before and after, from the owner's seat:

| Situation | Today | After this epic |
| --- | --- | --- |
| Starting supervision | Up to four things: `flow manage` (all repos, shallow), `flow epic run <slug>` and `flow epic manage <slug>` per epic, and `flow grant` typed in a plain terminal. | `flow manage "<what to drive>"`, once per repo. |
| A plan waits for approval | The owner reads it and approves in the pipeline's window. On 2026-12-04 eight plans were waiting, four of them for 20 days or more. | A fresh call per plan approves or redirects reversible plans from the product seat, with conditions, once the mechanical checks pass. One-way doors, taste and anything it is not highly confident of arrive as one recommendation the owner can accept in a word. A plan that was already waiting more than 7 days when the orchestrator started is listed, not approved. |
| A pipeline asks interview questions | The owner answers, or accepts the pipeline's defaults. | A fresh call weighs each default from the product seat, accepts the sound ones as they are, and answers what the charter and brief settle. Pure taste comes to the owner. |
| A PR is ready, every step ticked | It merges itself, unseen by any supervisor. | The same PRs merge without the owner, now after a check of deviations and fit. One that changes a migration, infrastructure or workflow file comes to the owner instead. |
| A PR is ready, a step unticked | It waits for the owner, who ticks the box or confirms an override in the pipeline's window. | It still comes to the owner: one message with each open step, the evidence and a recommendation. One reply in the orchestrator's window releases it. |
| An epic's next feature | Launched by a sequencer window or by a driver step the owner asks for. | Launched by the orchestrator, from a command with no model that says what is safe to start. |
| An epic has to change midway | The owner works out the new order across several windows and opens an amend PR by hand. Amend PR #816 has been open since September. | The owner says it once, or the orchestrator notices. A reviewed PR changes the plan, siblings the change invalidates are held, and the owner gets the new order in three lines. |
| A new pipeline appears mid-epic | Nothing relates it to the epic. | Its request and plan are read early and any dependency is reported. |
| After a merge | Unticked candidates and unfiled untracked items are deleted by `flow done`. | Every loose end is in one ledger per repo and gets one outcome: folded into the epic, bundled, filed, dropped with a reason, or escalated. |
| The owner corrects something | Lost unless the owner edits the charter by hand. | One entry in a durable log, used as guidance at once, and turned into a charter line or a drafted flow issue on the owner's yes. |
| Nothing is happening | The manager's waiter costs nothing; a driver improvises waits that die with the session; a dead waiter goes unnoticed. | Costs nothing. The waiter's heartbeat age shows in `flow ls`. |
| The supervisor stops or dies | The manager's waiter died on 2026-12-01 and nothing reported it. | `flow ls` shows the heartbeat's age, and each PR the orchestrator was holding announces itself as gated, naming the orchestrator as unavailable. |
| A long unattended run | No limit on a driver. A daily dollar limit on executive reviews. | Stops acting after it has committed 20 pipeline runs (about $930 at the recorded median), 3 redirects at one pause, or the day's limit on decision calls, and sends one summary. |
| Windows that need attention | Each pipeline's window, a manager window, a driver window per epic, a sequencer window per epic. | One orchestrator window per repo. A pipeline's window only when the owner chooses to go there. |
| Where an approval is typed | The pipeline's window, or `yes #N` in the manager under a relay grant. | Nowhere, for reversible calls. In the orchestrator's window for escalations, including a PR with an unticked step. The pipeline's window still works. |
| After `/clear` or a compaction | About 74,000 characters of history with standing instructions three times each (driver); a model-written note (manager). | Nothing a decision depends on lives in the window. The owner's standing instructions, holds and open escalations are on disk, word for word, and every decision reads them from there. |

**Lost:** rulings that a pipeline verifies itself, and `flow grant` (a pipeline will now act on any logged message that carries its repo's orchestrator name); the rule that no supervisor causes a merge; the executive review at the pipeline's own pause under a grant (its packet, checks and judge are kept and called by the orchestrator instead) and the executive's reorder of a launch wave; the sequencer window and its live board; `flow epic run`, `flow epic manage` and the per-epic driver window; `yes #N` handles and manager proposals; the daily reminder; the stop after every plan approval (an approval the owner types in a pipeline's window stops for a fresh context only when it asks for one; an approval from the orchestrator never does, because no session can clear itself and the orchestrator does not type into a pipeline's pane, so that pipeline builds on its planning context); automatic merging for pipelines the orchestrator drives (a merge now waits for a wake and a decision call); the rule that a form in the pipeline's own window is the only way to merge past an unticked step (the owner's reply in the orchestrator's window, carried word for word, also counts; Q27); and one manager across all repos (one window per repo in this version).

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
- Superseded by 11, which keeps its window, its checks and its leash.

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
  running the skill. Its context holds only the owner's talk, standing
  instructions, holds and escalations. On each wake it runs one helper per
  changed pipeline. The helper builds a fixed packet from disk, makes one
  headless call through `flow-claude-headless`, and returns a verdict and the
  message to send. No new daemon and no custom chat program.
- Strongest case for: it is the only option that meets G1 to G3 together,
  and it removes Option 8's weakest assumption instead of monitoring it. No
  decision depends on what the window remembers, so a clear, a compaction or
  a restart loses nothing. Each decision is made from the same inputs. A
  packet is bounded (90,000 characters today) where a session's context is
  not. It reuses what exists: the executive's packet builder, mechanical
  checks and judge become the decision call, with their tests.
- Strongest case against: every decision pays to load its packet from
  nothing, and no decision call has ever run to a verdict in the field, so
  both its cost per decision and its judgment are unmeasured. The judge sees
  only what the packet holds: something the owner said in conversation
  reaches it only once it is recorded as a standing instruction. A pipeline
  still obeys any logged message that carries its orchestrator's name. And it
  reuses code instead of deleting it, so the epic ends only modestly smaller
  than it starts (section 3.15).
- Would change my mind: decision calls costing more per day than a long
  session would have (`f2` logs each call's cost from its first day); the
  owner reversing more than one in ten of its approvals in the first two
  weeks (the status table counts them, requirement 20); or a second person or
  a remote session gaining access to this machine.
- Combines 8 and 9, and 2's three fixes. Excludes 3 to 7 and 10. A
  three-part variant from the review (a repo daemon, a per-wake worker and a
  custom chat program) was rejected as more new code than the owner's
  simplicity rule allows.

### 3.7 Ranking

The owner chose one orchestrator per repo on PR #1104, which is Option 8 as
it was then drafted. Both reviewers then showed that its decision-making half
was the weaker of two compatible designs. Option 11 keeps everything the
owner chose (the command, the window, talking to it in plain words, merging,
epics as a mode) and changes only where a decision is computed. The ranking
below tests that against the restated goal.

| Rank | Option | G1 delegation | G2 one model | G3 live epic changes | G4 simplicity | G5 cost | G6 bounded damage |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **11** thin window, fresh call per decision | Approves, answers, merges, re-plans | One command, one window per repo | Reviewed PRs it opens and can merge | Reuses the executive's decision code; ends modestly smaller | Nothing when idle; one bounded packet per decision, limited per day | Mechanical checks before an approval, pre-send check, leash, one-way doors to the owner, auto-merge off |
| 2 | 8 one long-lived session | Same decisions | Same | Same | Deletes more code, then needs a context pause | Nothing when idle; a growing context re-bought on most wakes | Same checks, applied by a context that drifts |
| 3 | 9 headless call per event, no window | Same decisions | No window to talk to | Possible, with no conversation | Small, but a second surface for steering | A packet per event | Same checks |
| 4 | 3 one manager with rulings | Only under grants | One window | Not designed | Keeps all of today's machinery | As 8 | Strongest |
| 5 | 2 then 7 | Relays, decides nothing | Driver per epic | Driver recipe, by hand | Keeps the relay | A driver turn per approval | Strong |
| 6 | 2 then 6 | None | Driver per epic | By hand | Simplest of the earlier set | Low | Strong |
| 7 | 10 pipelines coordinate | Self-approval | Nothing to start | No shared view | Small | Lowest | Weak |
| 8 | 2 alone | None | Three roles | By hand | Three roles | As today | Strong |
| 9 | 1 leave as is | None | Three roles | By hand | As today | As today | Strong |
| 10 | 4 | Rulings per driver | Driver per epic | By hand | More pens | As today | Weaker |
| 11 | 5 | None by design | Manager | None | Small | Cheapest | Strong |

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
the leash returns control to the owner. One long session's context was
Option 3's open risk and Option 8's weakest point; Option 11 removes it.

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
`892877e`; every point it raised is under `### Cross-model review (AGY)`.

### 3.9 How the owner uses it

**What you type, in total.**

| Moment | You type | Where |
| --- | --- | --- |
| Start | `flow manage "<what to drive>"` | a terminal in the repo (or add `--repo <name>` from anywhere) |
| Try it without it acting | `flow manage --watch "<what to watch>"` | a terminal |
| Change what it covers | "also cover pipeline X", "drive the reports epic too" | the orchestrator's window |
| It lists plans that were already waiting a week or more | "drive these", or name the ones to leave | the orchestrator's window |
| It escalates | "yes", or a redirect in your own words | the orchestrator's window |
| A PR has an unticked step | "merge it, I checked the chart" (or tick the box on the PR and say "done") | the orchestrator's window |
| An epic must change | "add X to the epic before f4", "drop f6" | the orchestrator's window |
| Something should hold from now on | "wait on B until I have tested A" | the orchestrator's window; it is stored word for word |
| You disagree with something it did | say so; it undoes what can be undone and logs the correction | the orchestrator's window |
| Review what it has learned | "review learnings" | the orchestrator's window |
| Look at it | `flow attach manager-<repo>` | a terminal |
| Stop | `flow manage --stop` | a terminal |

**Groups of pipelines, and what each costs you.**

| What you want driven | What you type | Limits |
| --- | --- | --- |
| A few standalone pipelines | `flow manage "drive the open pipelines"` in the repo | Each one waits at the gate for the orchestrator's check. Ones already waiting more than 7 days are listed first and need your word. |
| Pipelines that are related but not an epic | The same, plus "X and Y touch the same screens" if you know it | Their plans are compared at each plan pause. It finds overlaps it can read in plans, not ones hidden in code. |
| One epic | "drive epic `<slug>`" | Starting an approved epic needs your word once, because it commits several pipeline runs. |
| An epic plus ad hoc work in the same repo | Nothing more; a repo scope covers new pipelines | Each new pipeline's request and plan are read early for a dependency on the epic. |
| Several epics in one repo | The same window | Each decision is made from its own packet, so more epics do not load the window. They do share one leash. |
| Several repos | One `flow manage` per repo | Each window sees only its repo. A dependency across repos is yours to tell it about. |

**A normal day.**

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant CLI as flow (terminal)
  participant Orch as Orchestrator window (one per repo)
  participant Call as Decision call (fresh each time)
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
  Call->>Call: mechanical checks, then one model call over the packet - charter, brief, your standing instructions, the plan, sibling plans
  Call-->>Orch: verdict, and the message to send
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
  Call->>Call: one model call over deviations, journal, review results
  Call-->>Orch: verdict
  alt it approves, every test step is ticked, CI is green, no one-way path changed
    Orch->>Pipe: message - merge (the hold is released)
    Pipe->>GH: the pipeline merges its own PR
    Orch->>Orch: collect loose ends into the follow-up ledger
  else a test step is unticked, or a migration or infrastructure file changed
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
  K -->|"gated"| G["Unticked steps, CI and changed paths checked with no model.<br/>Then one fresh call over deviations, journal,<br/>review results and the changed files it chooses to read"]
  K -->|"an epic feature merged"| E["flow epic next: what is ready, no model.<br/>Launch it with context."]
  P --> D{"Checks pass, it approves,<br/>and it is highly confident?"}
  D -->|"yes"| A["Send the prepared approve or redirect.<br/>Logged with why and undo."]
  D -->|"no"| ESC(["Escalate to you: one recommendation"]):::you
  Q -->|"yes"| A2["Answer. A sound default is accepted as it is.<br/>A technically biased one is challenged."]
  Q -->|"needs a code fact"| ASK["Ask the pipeline. Answer on the next wake."]
  Q -->|"pure taste"| ESC
  G --> M{"Approves, every step ticked, CI green,<br/>no one-way path changed?"}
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
  OLD --> C
  C{"Leash or daily decision limit reached?"} -->|"no"| RA["Re-arm the waiter. Idle."]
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
decision it is not highly confident of. An unticked test step. A plan that
was already waiting more than 7 days when it started. A review question on
an epic change, or work it invented. Starting an approved epic. A production
write. A limit reached: the leash or the day's spend on decision calls.

### 3.10 Every constraint that remains, why, and what it costs

| Constraint | Why it exists | What it costs |
| --- | --- | --- |
| One-way doors come to the owner: production writes, deploys, spend, anything irreversible | A wrong call cannot be undone with a revert | Two screens with no model find them. A word list (`ONE_WAY_ACTION_PATTERNS`) runs over the commands a plan's tasks and test steps name. It matches on doubt, so a step that quotes `gh pr merge`, `flow eval`, `--max-budget-usd`, "billing" or "subscription" also comes to the owner; flow's own plans quote the first three, and this epic's `f4` will. A path list runs over the paths a plan names and the files a PR changes: migrations, infrastructure, workflow files. Of econ-data's last 40 merged PRs (sampled 2026-11-07), 5 applied a migration on merge and 11 applied Terraform or monitoring changes, so up to 16 in 40 PRs there will come to the owner at the gate for this reason alone. Every stop is logged with the pattern or path behind it (Q7). |
| It sends messages; it never types keystrokes into a pipeline's pane | Keystrokes land in whatever the pane is doing at that moment; a message arrives as a turn the pipeline can weigh | It cannot clear a pipeline's context or answer a form in a pipeline's window. This is why merging works by releasing a hold. The rule is about pipeline panes: flow's own hook already types a resume line into the orchestrator's own window after a clear. |
| It never ticks a test step | The merge guard exists because a supervisor once relabelled unticked functional checks and merged a broken feature | Every PR with an unticked step comes to the owner, with the evidence attached. One reply releases it (Q2, Q27). |
| Every decision is a fresh model call over a fixed packet, never the window's own judgment | A days-long context costs more on every wake and decides worse as it grows; a packet is the same size and the same inputs every time | One headless call per decision, limited to $3 each today and by a daily limit. What the owner says in conversation counts in a decision only once it is a standing instruction on disk. |
| Mechanical checks run before any approval: a current cross-model review by another model, a passing plan lint, file references that resolve, no open question marked for the owner, a recommendation of Proceed, no one-way action | They exist already (`checkPlanPreconditions`), cost no tokens, and mean no plan is approved on one model family's say-so | A plan that fails one is redirected to fix it or comes to the owner. A repo with no cross-model reviewer available gets no orchestrator approvals at all (Q13). |
| Every message passes one check before it leaves: in scope, not in watch mode, stamped with the pause it answers, the body the helper prepared for a logged decision, under the limits | Each line answers one failure a reviewer found: a stale approval landing on a new plan, a watch-only session acting, a window that rewords a verdict | About 150 lines (estimate) and no tokens. A refused message costs one more turn. |
| The pipeline checks the stamp and the decision log again when the message arrives | The sender cannot see a pause that changes while a message is in flight, and a message nobody logged did not pass the check | About 40 lines (estimate); one helper call per message. |
| Every decision is logged with its reason and how to undo it | The owner reviews a day's decisions in minutes and can reverse one | The helper writes the undo line for each kind of message; the model does not. |
| The leash: 20 pipeline runs committed since the owner's last message, 3 redirects per pipeline per pause, a daily limit on decision-call spend | Each plan approval or launch commits a pipeline run with a recorded median cost of $46.42, so 20 of them is about $930 of work | A long unattended run stops and waits for any word from the owner. Gate releases, answers and holds do not count, so a healthy nine-feature epic (9 commitments) does not stall (Q8). |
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
| Issue #1007 (the executive's spend comment promises a per-plan cap the code does not enforce) | Open | **Fold into `f2`** | The executive is kept as the decision call, so the cap is live code again. `f2` makes it the per-pause redirect limit and corrects the comment. |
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
  needed for correctness any more, since no decision depends on the window.
- Letting the orchestrator tick a test step it verified itself (Q2), after
  the record `f4` keeps.
- A per-repo list of words the one-way screen should ignore, or running the
  word screen only over commands a plan will execute (Q7).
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
kept, because watching without acting is the state the leash already needs.
Scope changes by talking to it. Consequences: several repos means several
windows; widening to one window later is the same skill with a wider scope.

**D2. A pipeline acts on the orchestrator's messages because of who sent
them; the helper writes them, and one check runs before a message leaves.**
Context: in 18 days no grant was typed for flow and no ruling was written,
and grants and rulings cost about 1,340 lines. Decision: typed messages
(`approve`, `redirect`, `answer`, `merge`, `cancel`, `note`), each carrying
the decision's id, a stamp of the pause it answers, a reason and an undo
line. The decision helper prepares the message from the verdict and writes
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

**D3. Every decision is one fresh model call over a fixed packet, judged
from the product seat.** Context: the owner wants the view a pipeline
lacks. A long session costs more on each wake and judges worse as it grows.
The headless executive already builds a bounded packet, runs mechanical
checks and normalises a verdict, and it has never reached a verdict in the
field because it sat behind a grant. Decision: reuse it as the decision
call. The helper builds the packet from disk: the decision prompt, the
charter (`## Deciding on my behalf` in `~/.flow/product.md`), the repo's
`.flow/product.md` whole, the owner's standing instructions and holds, and
then by kind. Plan pause: the plan, its cross-model review, sibling
pipelines and their plans, the epic design. Interview or clarification: the
questions and the pipeline's recommended defaults. New pipeline: its request
and its plan once one exists. Gate: the PR's description and deviations, the
test steps, the journal, review results and the list of changed paths, with
read access to the worktree for the changed files it chooses to read. Epic:
the design, the board and the newly merged PR descriptions. Untrusted text
sits inside marked sections. The call goes through `flow-claude-headless`
with read-only tools and today's per-call limits ($3, 25 turns, 8 minutes)
as config keys. Its model and effort are the window's (`models.manager`,
`efforts.manager`; opus and high by default) unless set apart. It returns
approve, redirect with numbered points, answer, ask the pipeline, or
escalate. An approve stands only at high confidence, on a reversible change,
with a file reference that resolves, as today; anything less comes to the
owner. `checkPlanPreconditions` runs before the call on every approval. At
an interview it weighs every default, accepts a sound one in the same
answer, asks the pipeline for a code fact, and brings pure taste to the
owner. (Features launched from an epic skip the interview today, so that
applies to standalone pipelines and to clarification pauses.) Consequences:
no diff-summary helper; the window's skill is small, because the judgment
lives in the decision prompt; and a decision call cannot disturb the
pipeline it reads about, because `flow-claude-headless` never passes
`FLOW_SLUG` or `TMUX_PANE` to its child (`bin/lib/claude-headless.ts:49`)
and the stop guard finds a pipeline from `FLOW_SLUG` alone
(`bin/flow-stop-guard.ts:5`).

**D4. The leash.** Context: nothing bounds a driver today, and a limit on
the orchestrator's own session would not bound the money its approvals
commit. Decision: a count of pipeline runs committed since the owner's last
typed message, a plan approval or a launch, once per pipeline (default 20);
a count of redirects per pipeline per pause (default 3, replacing the
executive's fixed cap of 4 challenge rounds); and the existing daily limit
on decision-call spend, which is exact because every headless call reports
its cost. At a limit it stops acting, keeps watching and sends one summary
with the count, the dollars committed (the count times the recorded median
run cost, a config key) and the day's decision spend. A hook resets the
commitment count on any message the owner types. Gate releases, answers and
holds do not count. There is no separate limit on the window's own session;
it is small by construction. Consequences: this reads the owner's "20
roundtrips" as 20 pipeline runs committed, which is the owner's to confirm
(Q8).

**D5. It merges by releasing a hold.** Context: the owner requires that it
can merge; the merge guard refuses any unticked step and must keep doing so.
Decision: pipelines it drives run with auto-merge off. At the gate a check
with no model confirms that no step is unticked, CI is green, no changed
file is on the one-way path list (built-in: migrations, infrastructure,
workflow files; plus the repo's own list) and the plan names no one-way
action. Then one decision call judges deviations and fit. On an approve a
release command turns auto-merge back on for that pipeline, and the `merge`
message makes the pipeline run its own gate and merge step again. The merge
guard's conditions are unchanged. When the owner is needed, the owner gets
one message and answers once, in the orchestrator's window; that line is
carried word for word. If the box is ticked by then, the normal release
runs. If it is not, the pipeline reads the owner's line and, only when the
line says to merge with those steps open, records the merge guard's existing
override and merges; the comment the guard already posts quotes the line.
`f4` records, from its first day, which steps were open and how the owner
disposed of each. When the orchestrator is stopped or its waiter's heartbeat
is stale, each PR it holds announces itself as gated and waits for the
owner. Consequences: the pipeline still merges its own PR and does its own
cleanup; the orchestrator never merges past an unticked step by itself;
and there is one new, named way for the owner to confirm an override (Q27).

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
type `/clear`. Consequences: a compaction or a crash of the window cannot
lose a standing instruction or change a decision, and the owner may clear
the window at any time. What the owner says in passing is not seen by a
decision until the window has recorded it, so the skill records an
instruction before it acts on it.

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
`manager.maxCommitments` (20), `manager.maxRedirectsPerPause` (3),
`manager.dailyBudgetUsd` (exists; $20), `manager.medianRunUsd` (46.42),
`manager.parkedAfterDays` (7), `manager.unavailableAfterSec` (1,800, twice
the waiter's heartbeat), `manager.defaultMode`, `manager.gateEveryMerge`,
the per-call limits, and the decision call's model and effort. No feature of
its own.

### 3.15 What is deleted, and the net change in size

Recounted from the files at `892877e` (source lines, tests apart), after
the review moved the headless executive from "deleted" to "reused".
Additions are estimates from comparable helpers in the repo, not
measurements.

| | Deleted | Added (estimate) |
| --- | --- | --- |
| Grants (`grant-cli`, `grant-target`, `manager-grants`) | 776 | 0 |
| Rulings, handles, proposals | 567 | 0 |
| Headless executive (`flow-exec-review` and eight modules, 2,673 lines): kept as the decision call. Only its grant gates, the `status`, `ruling` and `order` verbs and the wave reorder go | about 150 | about 400, for the interview, gate, epic, new-pipeline and follow-up kinds and the standing records in the packet |
| Matchers for handles, proposals and `yes #N` in the owner-words module | about 100 | 0 |
| Sequencer loop, state, events and board (`plan`, `guard`, `observe`, `launch` are kept for `flow epic next`) | about 1,400 | about 120 |
| Daily reminder, the manager's model-written checkpoint note, `flow epic run` and `flow epic grant` verb code, deny rules for the above | about 540 | 0 |
| Pre-send check, receive-side check, leash, mode, parked-pause rule, one-way path screen | 0 | about 500 |
| Standing records, holds, escalations and their resume | 0 | about 200 |
| Hold, release, the owner's one-reply release, the unavailable announcement, the record of open steps | 0 | about 350 |
| Epic change helper | 0 | about 250 |
| Follow-up capture and ledger | 0 | about 350 |
| Learnings helper | 0 | about 200 |
| The three fixes | 0 | about 250 |
| **Source total** | **about 3,500** | **about 2,300 to 3,000** |
| Tests | about 3,800 | about 3,000 |
| Skill text | `flow-epic-run` (23,239 characters) deleted; `flow-manage` and its two references (22,659), the pipeline's message reference (6,263) and the executive's prompt (7,270) rewritten | a small window skill, a decision prompt with one section per kind, and the pipeline's message reference: about 36,000 characters in all |

Net: about 500 to 1,200 fewer source lines, about 800 fewer test lines, and
roughly 23,000 fewer characters of supervisor skill text. The last draft
claimed about 3,000 fewer source lines; about 2,300 of that was the
executive, which is now kept because it is the decision call. Roles above a
pipeline still go from three to one, commands from four (`flow manage`,
`flow epic run`, `flow epic manage`, `flow grant`) to one, and model
sessions the owner may have open per repo from two or more to one.

The honest caveat: the deletions are counted; the additions are guesses
that could be half as large again. If they are, the epic ends about level
or a few hundred lines larger. "It deletes about twice what it adds" is no
longer true. What it buys is fewer roles and fewer commands, not much less
code.

### 3.16 The smallest first version, and the order of the rest

**First version: `f2`, with `f1` beside it.** After `f2`,
`flow manage "drive the open pipelines"` in one repo approves and redirects
plans and answers interviews from the owner's seat, each by a fresh call,
with the mechanical checks, the pre-send check, the leash and the owner's
standing instructions on disk. Merging and epics still work as today. `f1`
is independent and runs in parallel.

**The trial: `f2` and `f4` on one repo, before `f5` is launched.** A trial
of `f2` alone would test plan approvals and nothing about the gate. With
`f4` it also tests the gate check, the hold, and how often a PR still comes
to the owner (Q26).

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

### f2-orchestrator-drives · `flow manage "<what to drive>"` starts one orchestrator for the repo: a thin window the owner talks to, and a fresh model call that approves, redirects and answers each paused pipeline from the owner's seat — **[MVP · walking-skeleton root]**

Hides D1, D2, D3, D4 and D9. Produces the per-repo manager home, the
decision helper reshaped from the headless executive, the typed and stamped
message format, the pre-send check, the one-way path matcher, the standing
records, the record of what the owner typed, and the rewritten skill with
its references directory. Everything else hangs off these. It removes every
caller of the old grant path, so there is one decider from the day it
merges. Takes issues #1096 and #1007 and the brief's heading fix with it.

### f3-retire-rulings · Grants, rulings and the answer relay are deleted

Hides the removal half of D2. Consumes `f2`'s rewritten pipeline message
reference and decision helper, after which nothing reads a grant or
verifies a ruling. A deletion-only PR of about 1,400 source lines and about
1,400 test lines, kept apart from `f2` so the PR that introduces the new
decider is not buried under removals. The decision call is not deleted.

### f4-merge-at-gate · A driven pipeline's PR waits at the gate; the orchestrator merges it after a fit check when nothing needs the owner, and the owner releases the rest with one reply

Hides D5. Consumes `f2`'s decision helper (it adds the gate kind), message
format (it adds `merge`), one-way path matcher and record of what the owner
typed. Produces the hold and release commands. Earns its own review: it is
the change to "no supervisor merges". What it delivers, plainly: the PRs
that merge without the owner are the same ones as today, now checked for
fit first; a PR with an unticked step still comes to the owner, in one
message and for one reply.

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

Hides D10. Consumes `f2`'s status table, record of what the owner typed and
decision packet (unhandled entries are one more packet section).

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

Q2 is first because it decides how much gate work the owner keeps. The rest
are in their earlier order, so references elsewhere still point at the same
question. Q13 and Q14 are new questions under old numbers: the two they
replace (three unverified facts about Claude Code, and the context
threshold) went away with `f8`. Q27 and Q28 are new.

- **Q2. May the orchestrator tick a test step it has verified itself with read-only evidence? This decides how much gate work the owner keeps.** Without it, merging at the gate delegates nothing new: the PRs the orchestrator can merge are the ones that already merge themselves, and every PR with an unticked step still comes to the owner. For it: the owner asked for merging so as not to be "left in the same spot of vetting everything myself". Against: by flow's own rules an unticked step is one an agent could not verify, and the merge guard exists because a supervisor once relabelled such steps and merged a broken feature. **Recommended:** not in this epic; the owner's settled decision stands (it does not tick a subjective or manual step); the orchestrator brings each open step to the owner with the evidence and a recommendation, one reply releases the PR (Q27), and `f4` records from its first day which steps were open and how the owner disposed of each; revisit with two weeks of that record, and expect the answer to be "yes, for functional steps with read-only evidence, never for subjective ones". [confidence: medium] [anchor: bin/flow-merge-guard.ts:5]
  - **Stakes:** both — too strict and the owner stays the bottleneck at the gate, which is the pain the owner named; too loose and the one mechanical stop before a merge depends on a model's reading of its own evidence.
- **Q1. The final command and flag.** The owner asked whether `--drive` is needed at all. **Recommended:** `flow manage "<what to drive>"` drives; there is no `--drive` flag; `--watch` is the one opt-in, and `flow manage --stop` stops it — a flag for the default is a second way to say the same thing, while watching without acting is a state the leash needs anyway, so exposing it costs one flag. Inside the window, "just watch" and "start driving" do the same by talking. [confidence: medium] [anchor: user: "is there a reason to even have --drive?"]
  - **Stakes:** user — the alternative is no flag at all (always drive), which is simpler by one flag and loses the way to try it on a repo without it acting.
- **Q3. How far do read-only production checks go?** Both reviewers would cut these; the owner asked for them in so many words, so they stay. **Recommended:** only commands the repo lists in a committed file (name, command, what healthy looks like): log tails, alert lists and plain HTTP reads of a health page; run after a merge the orchestrator released and when the owner asks, never on a timer; reading a production database only if the list names it with read-only credentials; anything not listed, and anything that writes, comes to the owner. [confidence: medium] [anchor: user: "i definitely want to allow it to do read-only prod checks"]
  - **Stakes:** both — a list too short makes the checks useless; no list lets a model decide what counts as read-only against production. Which commands go on econ-data's list is the owner's call when `f7` is planned.
- **Q4. Is trusting the sender's name enough?** Any session on this machine started under the orchestrator's name could move a pipeline. Said plainly: the protection at a one-way door used to be a grant the owner typed; it is now a word list, a path list and a model's judgment. **Recommended:** accept it, as the owner chose; the pipeline also checks that the decision is in the log before it acts, which costs a few lines, and the choice should be revisited if a second person or a remote session ever gets access to the machine. [confidence: high] [anchor: user: "I would probably lean towards keeping it open and more simple"]
  - **Stakes:** system — the protection given up was never exercised; restoring it later means rebuilding a verifier.
- **Q5. The headless executive is kept as the decision call, without its grant.** The last draft deleted it. Its packet builder, mechanical checks and judge are what a fresh call per decision needs, so `f2` reshapes it and `f3` deletes only grants and rulings. **Recommended:** reuse — its one field attempt was skipped on a failed precondition, so its judgment is untested, not disproven, and the first week of `f2` is its first field record. [confidence: medium] [anchor: bin/lib/exec-review-plan.ts:286]
  - **Stakes:** both — if its approvals are poor the owner has to reverse them; the count of approvals later redirected or cancelled, in every status table, shows that without the owner reading the log.
- **Q6. Should the pipeline check the message again when it arrives?** **Recommended:** yes, with one small helper call that checks two things: the stamp still matches the pipeline's pause, and the decision log holds a line for this message — the sender's check cannot see a pause that changes while the message is in flight, and a message with no log line did not pass the sender's check at all. [confidence: medium] [anchor: adjacent: bin/lib/manager-rulings.ts:358]
  - **Stakes:** system — about 40 lines; without it a stale approval can land on a plan nobody vetted, and a session that only borrows the orchestrator's name can move a pipeline.
- **Q7. The one-way screens: words and paths.** The word list reads only the commands in a plan's task contracts and test steps. It has no rule for a migration or an infrastructure change, and it does match `gh pr merge`, `flow eval`, `--max-budget-usd`, "billing" and "subscription". So it misses real one-way doors and raises false alarms. **Recommended:** keep the word list as it is; add a path list (migrations, infrastructure, workflow files, plus a committed per-repo list) checked against the paths a plan names and the files a PR changes; log the pattern or path behind every stop; and decide from two weeks of that log whether to narrow the words. Expect, plainly: on econ-data up to 16 in 40 PRs will come to the owner at the gate because they apply a migration or infrastructure change on merge, and in flow any plan whose test steps quote a merge or eval command will come to the owner at approval, this epic's `f4` among them. [confidence: medium] [anchor: bin/lib/exec-review-preconditions.ts:40]
  - **Stakes:** user — this is where delegation is thinnest. Too many stops and the owner is back to approving most work in one repo; loosening blind risks waving through a real one-way action.
- **Q8. The leash: what the 20 counts.** The owner said "Maybe 20 roundtrips max for each unsupervised loop". Counting every action would stall a healthy nine-feature epic, which needs at least 27 routine actions, and would still not bound money: the last draft's $25 limit covered only the orchestrator's own session, while 20 approvals or launches commit about $930 of pipeline runs at the recorded median of $46.42. **Recommended:** the 20 counts pipeline runs committed since the owner's last message (a plan approval or a launch, once per pipeline); gate releases, answers and holds do not count; 3 redirects per pipeline per pause stays; the summary shows the dollars committed; the day's spend on decision calls keeps today's limit of $20 per repo until `f2`'s first week shows what a call costs; every number is a config key. [confidence: medium] [anchor: docs/token-spend-analysis.md:177]
  - **Stakes:** user — this reinterprets the owner's number, so it needs the owner's word. Read literally, the orchestrator stops about twice per epic and the owner types one word to continue. Read this way, it can commit about $930 of pipeline work before it stops; the owner may want a lower count than 20 under this reading.
- **Q9. Does starting an approved epic need the owner's word?** **Recommended:** yes, once per epic, typed in the orchestrator's window — it commits several pipeline runs, and a repo scope would otherwise start a new epic the moment its design merges. [confidence: medium] [anchor: weighing: reversibility — launches spend money that a later cancel does not return]
  - **Stakes:** user — one typed word per epic.
- **Q10. When may the orchestrator merge its own epic-change PR?** **Recommended:** only when every changed path is under that epic's directory, the three validators pass, no added or changed line matches the one-way word list or path list (run over the changed lines directly, refusing when nothing was scanned), the cross-model review leaves nothing marked for the owner, and the PR has no unticked owner question; work it invented is always written as such a question. [confidence: medium] [anchor: bin/lib/epic-launch.ts:100]
  - **Stakes:** both — the manifest's descriptions become pipeline prompts, so a wrong self-merge starts wrong work; a rule too strict brings back amend PRs that sit open.
- **Q11. Hold or cancel?** **Recommended:** hold by default (a driven PR cannot merge until released, so a hold is free); cancel a sibling only when a merged epic change removed its node or the owner said so, because a cancel closes the PR and removes the worktree. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/redirect-handling.md:130]
  - **Stakes:** user — a held pipeline keeps running until its gate and spends tokens on work that may be dropped.
- **Q12. What does `flow manage --stop` do to PRs it is holding?** **Recommended:** it lists them, each one announces itself as gated with the orchestrator named as stopped, and auto-merge stays off; the owner merges in the pipeline's window or starts the orchestrator again — turning auto-merge back on at stop could merge work nothing has checked. A waiter that dies gets the same announcement from the pipeline's side. [confidence: medium] [anchor: weighing: risk — a silent merge after a stop is the outcome the hold exists to prevent]
  - **Stakes:** user — a stopped orchestrator leaves PRs waiting until the owner acts, but no longer silently.
- **Q13. Which mechanical checks refuse an approval outright?** The review asked that `checkPlanPreconditions` run before every approval. It checks more than the review listed: besides the cross-model review, the plan lint and an open question marked for the owner, it refuses when any user-facing open question has a recommendation below high confidence, and when the plan's own recommendation is not Proceed. Applied whole, the first of those sends a plan to the owner whenever its author was unsure about something user-facing, which is exactly the kind of question the owner wants judged from the product seat. **Recommended:** refuse outright on the cross-model review, the plan lint, file references, a question marked for the owner, a recommendation other than Proceed, and a one-way action; hand the stakes-and-confidence finding to the decision call as a list it must settle one by one from the charter and brief, as numbered conditions on its approval, or escalate. [confidence: medium] [anchor: bin/lib/exec-review-preconditions.ts:232]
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
- **Q24. Epic size, and where to cut.** Eight features, down from nine. I judged this epic-sized because the owner asked for merging, live epic changes, follow-ups and learning on top of the orchestrator itself. `f8` is gone: its records moved into `f2` and the rest is not needed. `f3` stays a separate, deletion-only pipeline. **Recommended:** keep eight; if the owner wants seven, fold `f3` into `f2`; if fewer, stop after `f6` and leave `f7` and `f9` as later standalone pipelines from the same descriptions. [confidence: medium] [anchor: weighing: effort — each feature costs one plan review, one cross-model review and one gate]
  - **Stakes:** user — folding `f3` into `f2` saves one pipeline run (a median of $46.42, a plan review and a gate) and adds about 2,800 lines of removals to the PR that introduces the new decider. Stopping after `f6` leaves follow-ups deleted as today and no learnings log, both of which the owner asked for.
- **Q25. One repo per window.** Both reviewers argued for one window across repos. **Recommended:** as the owner agreed, one per repo first; state is keyed by repo and decisions are made per packet, so widening later is a wider scope, and it is listed as a candidate. [confidence: high] [anchor: user: "i'm ok starting with per-repo first"]
  - **Stakes:** user — two repos mean two windows, two status tables and two leashes, which is the owner's situation today.
- **Q26. Is the direction supported by evidence, or only chosen?** Chosen. The field evidence shows the manager's and driver's defects and that pipelines wait on the owner; it cannot show that a product-seat decision call approves well, and two of the four flow plans that waited longest are ones this design recommends dropping. **Recommended:** use `f2` and `f4` together on one repo for a week before launching `f5`, so the trial covers the gate and merging as well as plan approvals; launch this epic's features one at a time until then; read the count of approvals later reversed and `f4`'s record of open steps. [confidence: medium] [anchor: weighing: reversibility — `f2` and `f4` can be used, judged and stopped with `flow manage --stop` before the epic features are built]
  - **Stakes:** both — if its approvals are poor, or most PRs still come to the owner at the gate, the epic features would be built on a judge the owner does not trust or does not benefit from.
- **Q27. How does the owner release a PR that has an unticked step?** The owner's settled decision is that such a PR comes to the owner and that the orchestrator ticks nothing. The review asked that the owner's part be one action on one surface, not a tick on GitHub followed by typing "ticked". The source supports the reply and not the tick: the merge guard already has a recorded override, which today needs a form answered in the pipeline's own window, while "ticking alone releases it" would need the waiter to poll every held PR's description on GitHub, and its only GitHub read today is a 15-minute check for PRs merged elsewhere. **Recommended:** the owner's reply in the orchestrator's window, carried word for word and read by the pipeline, is accepted as that confirmation; ticking the box and saying anything also works, because the release reads the PR again. [confidence: medium] [anchor: bin/flow-merge-guard.ts:36]
  - **Stakes:** both — it adds a second way to merge past an unticked step, on the path the merge guard was built to narrow; without it the owner ticks on GitHub and then types in a terminal for every such PR.
- **Q28. When is a waiting plan "parked"?** **Recommended:** a pause already older than 7 days when the orchestrator first sees it is listed with a recommendation and needs the owner's word ("drive these"); the age is a config key. [confidence: medium] [anchor: weighing: risk — two of the four flow plans that had waited about 20 days are recommended for dropping in section 3.11]
  - **Stakes:** user — a shorter age leaves more for the owner to wave through on day one; a longer one risks committing a pipeline run to work the owner parked on purpose.
- **For the owner's information, no decision needed.** On 2026-12-04 the manager window and the sequencer window for `re-design-epic-manager-agent` were both open. Eleven pipelines were waiting on the owner across flow and econ-data. This revision ran no command against another pipeline and changed nothing outside this epic's design and manifest. The epic's committed board still lists `f8-context-bounds` and needs re-syncing from the new manifest.

## Request vetting

- **Hypothesis:** A thin window per repo plus one fresh model call per decision, trusted by the orchestrator's name and bounded by mechanical checks, a pre-send check and a leash, can replace the manager, the per-epic driver and the sequencer; this is false if the decision call approves plans the owner would have stopped, or if the screens send so much to the owner that little is delegated.
- **Case against:** The session that reads the most untrusted text now causes approvals and merges, and a pipeline obeys any logged message that carries its name. The form first drafted, one long-lived deciding session, re-buys its whole context on most wakes (the cache lives one hour and plan approval to gate takes about 68 minutes of medians) and decides worse as it grows [anchor: docs/token-spend-analysis.md]; a persistent manager session was already tried and replaced after review, and a model-driven loop was deleted because the owner could not steer it [anchor: .flow/epics/re-design-epic-manager-agent/design.md]. The one-way word screen cannot see the migrations and infrastructure changes that 5 and 11 of 40 sampled econ-data PRs applied on merge. The merge guard exists because a supervisor cited a stale "merge" instruction [anchor: bin/flow-merge-guard.ts]. And merging at the gate delegates nothing new while Q2 is deferred: the PRs it can merge already merge themselves.
- **Sources:** https://platform.claude.com/docs/en/build-with-claude/prompt-caching and https://platform.claude.com/docs/en/build-with-claude/compaction, as recorded in `docs/token-spend-analysis.md`; otherwise flow's own source, its design history and this machine's run records
- **Verdict:** adopt-with-conditions: make every decision a fresh call instead of the window's own judgment; run the existing mechanical checks and a one-way path screen before any approval or release; build `f2` first and use `f2` and `f4` on one repo before launching `f5`; keep auto-merge off on every driven pipeline

## Decision analysis

**Fork 1: where is a decision made?**

- **In the window's own context (Option 8 as drafted).** Downstream: `f2`
  builds a wake loop that reads and judges; `f8` exists to keep that context
  usable (records, a context pause, a status-line script, three unverified
  facts about Claude Code); `f9` captures corrections in that window.
- **In a headless call, with no window (Option 9).** Downstream: `f2`
  becomes a watcher and a packet builder; `f8` disappears; a separate
  command surface is needed for steering, and `f9` has no window to capture
  corrections in.
- **In a headless call, behind the window (Option 11).** Downstream: `f2`
  reuses the executive's packet, checks and judge and builds a small window
  around them; the standing records move into `f2` because the packet reads
  them; `f8` has nothing left that needs a pipeline; `f3` shrinks to grants
  and rulings; `f4`, `f5` and `f7` each add one kind of decision.

The last draft ranked the first two as exclusive. They are complementary:
the window is the first branch's, the decision call is the second's, and the
third is both. Ranking: **window plus call > window alone > call alone**.

**Fork 2: delete the old machinery inside the feature that replaces it, or
in removal features of their own?**

- **All inside.** Downstream: `f2` carries about 2,800 lines of removals
  (source and tests) around the new decider, and one review covers both.
- **All at the end.** Downstream: dead code through five pipelines, and one
  large removal PR.
- **Mixed.** `f2` removes every caller of the old path, so there is one
  decider from the day it merges and nothing to bypass. `f3` then deletes
  the grant and ruling files that nothing calls. The sequencer loop goes
  inside `f5`, because `f5` reshapes those same files into `flow epic next`.
  The driver skill goes inside `f6`, because `f6` replaces its last recipe.

Exclusive. Ranking: **mixed > all inside > all at the end**. The margin over
"all inside" is smaller than it was, because the executive is no longer
deleted; folding `f3` into `f2` is the alternative named in Q24. Mixed also
keeps today's epic commands working until adoption exists.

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
  day; `f2` grows by about 200 lines; the context pause, the status-line
  script and the session spend limit are not built at all.

Exclusive. Ranking: **folded > a lean `f8`**.

**Verdict:** a thin window with a fresh call per decision, mixed deletion,
two epic features, merging in `f4`, and no `f8`. It feeds the `Proceed`
recommendation below.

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

Three of the outcomes above were changed by the later cross-model review,
recorded below: the long-lived deciding session and the deletion of the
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

### Cross-model review (AGY)

Two reviewers read the design as committed at `892877e`: Gemini 4 Carbon
(Medium) and Claude Opus 5.5 (High), both through agy. Both engaged all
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

Every file-and-line claim in this revision was checked at `892877e`:
`docs/token-spend-analysis.md` lines 67, 141, 177 and 189; line 8 and the
merge-grant paragraph of the prior epic's design; `checkPlanPreconditions`
and the stakes check in `bin/lib/exec-review-preconditions.ts`; the
never-passed environment names in `bin/lib/claude-headless.ts`; the
`FLOW_SLUG`-only lookup in `bin/flow-stop-guard.ts`; the resume line in
`bin/flow-session-start-hook.ts`; and the incident and the override record
in `bin/flow-merge-guard.ts`.

## Recommendation

Proceed — one orchestrator per repo is the direction the owner chose and the only option that decides on the owner's behalf with one mental model; making each decision a fresh call removes its weakest point, though the epic now ends only modestly smaller than it starts; build `f2` first and use `f2` and `f4` on one repo before launching `f5` (Q26).

## Plan risks

The weakest assumption is that `f2` fits one reviewable PR now that it carries the window, the decision call reshaped from the executive, the standing records, the pre-send check and the removal of every old caller; if its plan cannot hold that, it splits into the decision call with its checks and the window with its messages, and `f4`, `f9` and the trial wait on the second half.
