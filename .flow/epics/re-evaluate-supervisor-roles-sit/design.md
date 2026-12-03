# Epic design: one conversational supervisor above a pipeline

Epic `re-evaluate-supervisor-roles-sit`. Facts in sections 3.1 to 3.4 were
read at commit `a56838c` and from this machine's run records on 2026-12-03.
The design was revised once at `507593d` after a two-reviewer cross-model
review; every change that review caused is listed under
`### Cross-model review (AGY)` near the end.

## 1. Problem & intent

**Goal:** The owner steers an epic from one window, agreed plan changes cannot get lost, and every waiting pipeline is visible; where approvals are typed stays the owner's decision.

Read "one window" carefully. After the first stage of this epic it means one
window for **steering**: launching, checking plans against each other,
checking a gate. **Consent** (approving a plan) is still typed in each
pipeline's own window. Whether consent also moves to the driver window is the
one decision this design hands to the owner, in stage two. The goal is not
met for approvals until that decision is taken, and this document does not
claim otherwise.

The owner suspects that the global manager (`flow manage`) and the epic-run
driver (`flow epic run`) have drifted into doing the same job, and asks
whether one supervisor should do it all. This design tests that suspicion
against flow's source, the design history of epic
`re-design-epic-manager-agent`, and the records of both roles in real use.

The short answer has three parts.

1. **The two roles are not redundant in what they are allowed to do.** They
   overlap on one written rule (the wave review after an epic merge) and on
   watching for changes. Everything else is split on purpose, for reasons the
   prior design recorded and that still hold.
2. **The suspicion is right in a different way, with a caveat.** The
   manager's Claude session has done almost nothing that only it can do. In
   18 days it made 31 logged decisions: 18 said nothing needed doing, 9 asked
   the owner to approve a plan, and none wrote a ruling. The caveat: in that
   period it held no grant and did not cover the busy repo, so the zero
   cannot tell "not wanted" from "never switched on". The driver, working
   outside its playbook, did the work that caught real defects.
3. **The losses in the field report have five separate causes, and none of
   them is the role split.** Agreed plan conditions were lost because nothing
   durable held them. The checkpoint history tripled because of a rendering
   bug. The driver's long waits died with its session because it has no
   supported way to wait. Five pipelines sat unwatched because watching is
   opt-in per repo. Launch context lives in the driver's notes because
   launches have nowhere to store it.

So the recommended outcome is neither "leave as is" nor "one manager does it
all". Stage one fixes the five causes where they occur, removes one owner
reply from every pipeline run, and gives every duty one owner. Stage two
waits for the owner: retire the manager's Claude session, and either let the
driver pass on the owner's own typed answer (ranked first on owner value) or
keep answers in pipeline windows and remove the relay (ranked first on
simplicity). The evidence does not settle that choice, so the design does not
settle it either (see `## Request vetting`).

## 2. Clarified requirements

Epic-level behaviour, in EARS form. Each names a check that can fail.

1. WHEN a peer session records a proposed plan change for a pipeline paused
   for the owner THE SYSTEM SHALL show it word for word in that pipeline's
   pause, read from disk; on a plain approval it SHALL fold every shown item
   into the plan; on `drop item N` it SHALL record that the owner dropped it;
   and it SHALL never continue with an item neither folded nor dropped
   (helper test plus a pause-block fixture).
2. WHEN the owner plainly approves a plan THE SYSTEM SHALL continue into
   implementation without a second reply, unless the approval asks for a
   fresh context; and no message from another session except a ruling the
   pipeline verifies SHALL move a pipeline (lint anchors on the approval
   step).
3. WHEN the same standing instruction is restated in several checkpoint notes
   THE SYSTEM SHALL show it once in the rendered history (fixture derived
   from the real econ-data record, not an invented pattern).
4. WHEN an epic feature is launched, by the driver or by the sequencer, THE
   SYSTEM SHALL pass the launch context stored for that feature, and that
   store SHALL survive `flow epic done` until an explicit purge (argv fixture
   on `flow epic launch`).
5. WHEN any pipeline on the machine starts waiting on the owner THE SYSTEM
   SHALL announce it once at that moment and list it, longest wait first, in
   `flow ls` and in the driver's output, with no scope setup, no model
   session and no repeated reminder (fixture across two repos).
6. WHEN a watcher the owner started has stopped THE SYSTEM SHALL say so, with
   the age of its last heartbeat, in `flow ls` and in the driver's reconcile
   output (fixture with a dead process).
7. WHEN a pipeline leaves a phase that waited on the owner THE SYSTEM SHALL
   record how long it waited, so "does the owner act sooner" can be measured
   (unit test on the record; a summary command prints the median).
8. WHEN the owner tells the driver to keep driving THE SYSTEM SHALL wait with
   no model calls, for at most 28,800 seconds per wait, wake the model only
   when something in this epic needs a step, take exactly one reconciled step
   per wake, and send one notification on timeout (fixture on the wait
   helper, lint anchor on the skill).
9. WHEN the owner has recorded the stage-two decision THE SYSTEM SHALL start
   no manager model session, and a pipeline SHALL move only on the owner's
   reply in its own window, on its own executive review, or (if the owner
   chose it) on a ruling built from the owner's own keystrokes in the driver
   window that the pipeline verifies itself.
10. WHEN an epic is mid-run across any feature of this epic THE SYSTEM SHALL
    keep `flow epic run`, `flow epic manage`, `flow epic launch` and
    `flow epic bind` working with unchanged arguments (existing tests stay
    green; no feature renames or removes an epic verb).
11. THE SYSTEM SHALL keep every supervisor unable to merge a feature PR, keep
    a `gated` PR escalate-only, and never type into a pipeline pane (existing
    lint anchors stay).

Before and after, from the owner's seat:

| Situation | Today | After stage one | After stage two (owner decides) |
| --- | --- | --- | --- |
| What "one window" covers | Neither steering nor consent: the driver steers, the manager or the pipeline window takes approvals. | One window for steering, not for consent. | **Driver relay chosen:** steering and consent. **Relay removed:** steering, not consent. |
| A supervisor and a paused pipeline agree a plan change | Agreed in chat. A plain approval continues without it. | The proposer records it; the pipeline shows it from disk; a plain approval folds it into the plan; `drop item N` removes it. | Same. |
| The owner types an approval in the driver window | The driver cannot act on it; the pipeline stays paused. | Still cannot act. The driver names the window to open and gives one ready-to-paste line. | **Driver relay chosen:** `yes #N` in the driver window moves the pipeline. **Relay removed:** as stage one. |
| Replies per feature run with no grant | Two (approve, then `continue` or `/clear`) and one window switch. | One, and one window switch. | **Driver relay:** one, no window switch. **Relay removed:** one, one window switch. |
| The owner says "monitor and keep driving" | The playbook forbids it; the driver improvises waits that die with the session. | One supported, bounded, zero-token wait; the model wakes only when a step is needed. | Same. |
| A pipeline outside the epic waits on the owner | Unseen unless a manager session was scoped to that repo. | Announced once when it starts waiting; listed in `flow ls` and the driver's output, longest wait first. No setup, no extra window. | Same. |
| A watcher stops | Nothing says so (the manager's has been dead since 2026-12-01). | `flow ls` and the driver say so, with the heartbeat's age. | Same. |
| Resuming a long epic after `/clear` | About 74,000 characters of history, standing instructions three times each. | Each standing instruction once; older record entries on request. | Same. |
| The sequencer launches a feature | No launch context. | The same stored context the driver would pass. | Same. |
| Supervisor sessions during an epic | Driver, plus a manager if the owner wants loose pipelines watched. | Driver; the manager is no longer needed for visibility. | Driver only. |
| Where an approval can be typed | The pipeline window, or `yes #N` in the manager under a relay grant. | Unchanged. | Pipeline window, plus the driver window if the owner chose the driver relay. |

**Lost:** in stage one, the automatic stop after an approval (a fresh context for implementation must now be asked for in the approval), the manager's `continue` nudge, the once-a-day reminder, and the driver's absolute "never waits" rule. In stage two, only if the owner confirms: the conversational global manager window, manager-drafted interview answers, executive rulings relayed by the manager, and answering from the manager window. If the owner chooses to remove the relay, also answering a paused pipeline from any window but its own.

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

### 3.5 Criteria

Owner value, in the order the owner gave:

- **U1** Windows that need the owner's attention.
- **U2** Where an approval is typed, how many replies a run costs, and
  whether something agreed can be lost on the way.
- **U3** What else gets lost (context, instructions, waiting pipelines).
- **U4** Tokens and attention.

System value:

- **S1** Simplicity. **S2** Rules written in two places. **S3** Permission
  surface. **S4** Context budget. **S5** Failure modes.

Added, because the request implies them:

- **M1** Migration safety for epics that are mid-run.
- **M2** Evidence fit: does the option keep what has shown value and cut what
  has not, without reading an untried feature as an unwanted one?
- **M3** Fit with how the owner actually works: talks to an agent that sits
  in the repo, and has twice tried to answer through it.
- **M4** Outcome, not visibility: does the owner act sooner, or only get told
  more often?

### 3.6 Options

These seven were drawn from the facts above. The first six predate the
cross-model review; the seventh was added because both reviewers
independently proposed it. Section 3.8 compares them with the candidate list
in the request.

**Option 1. Leave the roles as they are.**

- Strongest case for: free, strands nothing, and the split's reasons still
  hold. The worst incident could be handled by owner habit.
- Strongest case against: five defects with known causes stay, and one of them
  silently dropped an agreed change from a shipped PR.
- Would change my mind: a second epic run with no lost condition, no
  hand-built wait and no unwatched pipeline.
- Combines with nothing. Excludes every other option.

**Option 2. Keep three roles, one owner per duty, fix each defect at its
cause.** What was agreed at a pause is recorded on disk, an approved plan
continues by itself, the history renders each instruction once, launches
carry stored context whoever launches, the driver gets a supported wait, and
every waiting pipeline is announced and listed.

- Strongest case for: every change answers a recorded failure, each is
  additive or removes an owner reply, and nothing a mid-run epic relies on
  changes.
- Strongest case against: the owner still has two supervisor sessions with two
  rule books, and one of them has shown no value.
- Would change my mind: evidence that the defects come from the split itself
  and cannot be fixed in place. I found none.
- Combines with 3, 4, 6 and 7 (its fixes are needed under each). Excludes 1.

**Option 3. One manager window for everything; the epic playbook becomes a
reference it loads for epic events; the driver session goes.**

- Strongest case for: one window, one place to talk, approvals with no window
  switch, and the manager already has a waiter.
- Strongest case against: the manager's main safety rule is that it never
  reads diffs and never works inside a repo, and the driver's proven value is
  exactly that work. One session would hold the ruling pen, repository writes
  and every epic's history at once. The epic verbs resolve the repo from the
  working directory, and the manager's is not a repo.
- Would change my mind: the owner regularly running several repos' pipelines
  outside any epic and approving faster through relayed answers than in
  pipeline windows; plus a trial showing one session's context stays bounded
  across two epics.
- Combines with 2. Excludes 4, 6 and 7.

**Option 4. Each driver gets a waiter and the full ruling pen (executive and
owner rulings); the manager is retired.**

- Strongest case for: the owner already talks to the driver, and has twice
  tried to pass a decision through one.
- Strongest case against: an executive ruling is a model's judgment, and this
  gives it to the session that reads diffs and PR text, the exposure the deny
  rules exist to prevent. Pipelines outside an epic lose their only watcher.
  (The earlier draft also said a ruling could not have carried the lost
  conditions. That was wrong: a redirect ruling carries text, at the cost of
  one re-plan. Only an approval carries none.)
- Would change my mind: a way for the pipeline to tell a sound executive
  ruling from one written by a session that had read planted text.
- Combines with 2. Excludes 3 and 5. Option 7 is this option with the
  executive half of the pen removed.

**Option 5. No model-driven sequencing: sequencer, executive, and the manager
for pauses; the driver's repairs become plain CLI.**

- Strongest case for: the cheapest in tokens and the smallest surface.
- Strongest case against: it deletes the one role with demonstrated value. The
  plan conflicts, the missing condition at the gate and the launch context
  were judgment, not mechanics.
- Would change my mind: the executive reliably doing the sibling-plan and
  gate checks from inside each pipeline.
- Combines with 2 in part (the sequencer carrying stored context is adopted).
  Excludes 4, 6 and 7.

**Option 6. The driver is the only conversational supervisor. The manager's
Claude session is retired and the answer relay is removed. The owner answers
in pipeline windows.**

- Strongest case for: the simplest end state. It removes a session, a skill
  with two references (22,659 characters together), a second rule book and
  about 750 lines of relay machinery, and leaves one rule the owner can
  remember: approve where the pipeline lives.
- Strongest case against: it reads an untried feature as an unwanted one. The
  relay had no grant on flow and no reach into econ-data, and the owner twice
  tried to answer through a driver. It also leaves "one window" unmet for
  approvals: every approval still needs a window switch.
- Would change my mind: the owner saying they prefer to approve where the
  plan is on screen (Q2, Q3).
- Combines with 2. Excludes 3, 5 and 7.

**Option 7. The driver is the only conversational supervisor and passes on
the owner's own answer, nothing else. The manager's Claude session is
retired.** The driver window gets the same hook the manager window has today,
so what the owner types is recorded before the model sees it. A helper, not
the model, prints the confirmation from disk. The driver may write an owner
ruling only for a pipeline of its own epic, only under a relay grant the
owner typed in a plain terminal, and only when the record holds the owner's
exact `yes #N`. It can never write an executive ruling. The pipeline verifies
the ruling itself, as today.

- Strongest case for: it is the only option that meets "one window" for
  approvals without moving deep repo work into a global session. It keeps
  self-verified rulings, which the request says stay unless shown to cost
  more than they protect. Its authority is the owner's keystrokes, not the
  driver's judgment, so the reason Option 4 fails does not apply. It matches
  what the owner has twice tried to do.
- Strongest case against: the owner approves from the driver window without
  the plan on screen, and the session that has read diffs and PR text is the
  one talking to them when they do. The helper can print the pending items
  and the prompt word for word, but everything else the owner reads there is
  written by that session. It also keeps the relay machinery, adds a hook and
  a narrow writer to every driver session, spends a driver turn per approval,
  and rests on two recorded attempts.
- Would change my mind: the owner preferring the pipeline window (Q2), or a
  two-week trial of today's relay with a grant showing no `yes #N` use.
- Combines with 2. Excludes 3, 5 and 6.

### 3.7 Ranking

By owner value first:

| Rank | Option | U1 windows | U2 approvals, replies, lost agreements | U3 other losses | U4 tokens and attention |
| --- | --- | --- | --- | --- | --- |
| 1 | **2 then 7, staged, owner-decided** | Driver only | Driver window by the owner's own words, or the pipeline window. One reply, no switch. Agreed items held on disk. | History fixed, context stored, every pipeline listed | One driver turn per relayed approval |
| 2 | **2 then 6, staged, owner-decided** | Driver only | Pipeline window only. One reply, one switch. Agreed items held on disk. | Same fixes | Lowest of the options that keep the driver |
| 3 | 2 alone | Driver plus manager | Pipeline window or the manager relay. One reply. Agreed items held. | Same fixes | Manager turns continue |
| 4 | 3 (with 2's fixes) | One | Manager window by ruling, or pipeline | Risk of one overloaded context | One long session reading everything |
| 5 | 1 | Driver plus manager | Two replies. Agreements can still be lost. | Nothing fixed | As today |
| 6 | 4 | Driver per epic | Driver by any ruling | Loose pipelines unwatched | Similar to 2 |
| 7 | 5 | Manager | Manager or pipeline | Loses plan checks, gate checks, launch context | Cheapest |

Then by system value:

- **2 then 6** is the simplest: no session can write a ruling because there
  are none, and two rule books remain (pipeline, driver).
- **2 then 7** removes the same session and skill but keeps the relay
  machinery and adds a hook and a narrow writer to driver sessions. Its
  permission surface is wider than 6 and narrower than today's manager: owner
  rulings only, one epic only.
- **2 alone** fixes duplication but keeps a second conversational session for
  a path with no recorded use.
- **3** concentrates the most authority in one session and needs the manager's
  no-diff rule relaxed.
- **1** keeps every failure mode found.
- **4** widens the executive half of the ruling pen to the least suitable
  session.
- **5** is the simplest system and the least useful one.

On the added criteria: every option except 3 and 5 is safe for mid-run epics
(M1). On evidence fit (M2), 7 is the only retirement that does not treat the
relay's zero as a verdict. On how the owner works (M3), 7 matches the two
recorded attempts. On outcome (M4), no option is proven: the records show
that telling the owner more did not make plans move, so stage one measures
time to owner action instead of assuming it.

**Ranking: 2 then 7 > 2 then 6 > 2 alone > 3 > 1 > 4 > 5.**

The gap between first and second is the least certain part of this design.
Owner value puts 7 first; simplicity puts 6 first; the request ranks owner
value first, so 7 leads. It leads on two recorded attempts and an untested
preference, which is why the choice is the owner's and not this document's
(Q2, Q3).

### 3.8 How the request's candidate list compares

| Candidate | Outcome |
| --- | --- |
| Give each driver a waiter and rulings, retire the manager | Split in four. The waiter: yes. Retiring the manager's session: yes, staged, owner-decided. Executive rulings for the driver: no (Option 4's case against). The owner's own rulings through the driver: ranked first, owner decides (Option 7). |
| Leave the roles as they are | Rejected, rank 5. |
| No model-driven sequencing | Rejected as a whole, rank 7. One part adopted: the sequencer carries stored launch context. |
| Keep both, split ownership strictly | Adopted as stage one. On its own it is rank 3. |
| One manager window with the playbook as a mode | Rejected, rank 4. |

The candidate list bundled two things that come apart: who holds a waiter and
who holds the ruling pen. It also treated the pen as one thing. Split by
whose authority a ruling carries, the owner's half can move to the driver
while the executive's half cannot.

### 3.9 The blind review, and the cross-model review that disagreed with it

The request asks for a reviewer who sees the facts and options but not the
ranking. Two isolated judge runs (`flow-deliberate`, opus, about $0.91 in
total) were given the facts and options with my own lean withheld.

- **Role arrangement.** My lean was Option 2 with Option 6 postponed until a
  usage report existed. The judge chose Option 6 plus Option 2's fixes with
  high confidence, on the grounds that the manager's unique power was used
  zero times and its output was notifications a board can produce for free.
  I moved to a staged retirement behind an owner decision.
- **The relay after retirement.** My lean was to move the relay to the driver.
  The judge chose to delete it, because an approve ruling cannot carry
  conditions and a pause-side record already puts conditions where consent
  happens. I moved to deletion.

**The cross-model review then disagreed with both judges on the relay.** Two
reviewers (Gemini 4 Carbon and Claude Opus 5.5) read the whole design,
ranking included, and independently made the same three points: the relay's
zero uses are confounded by no grant and no scope; the owner twice tried to
answer through a driver; and "one window" is not met for approvals if the
relay goes. Both proposed a driver relay limited to the owner's own words.
The facts they relied on were checked at the worktree head: the owner-words
record is written by a hook and denied to the model, and a redirect ruling
does carry text. So the design moved a second time. The relay's removal is
no longer presented as settled, Option 7 was added and ranks first on owner
value, and the choice is the owner's at the wait node.

Where the judges and the reviewers agree, the design is unchanged: keep the
driver, fix the defects at their causes, and retire the manager's session
only on the owner's word.

### 3.10 The four constraints

- **Never merging:** kept. No evidence that it costs more than it protects.
  The unbuilt merge grant would have weakened it and is recommended for
  dropping (3.11).
- **Gated is escalate-only:** kept. The driver's new gate check reports and
  never acts.
- **Never typing into a pipeline pane:** kept.
- **Rulings the pipeline verifies itself:** kept by default. What the relay
  costs: about 750 lines in the writer, verifier, ledger hook and send guard,
  their tests, a grant class, a set of deny rules, and 6,263 characters of
  pipeline instructions. What it protects: an answer typed in another window
  moving a pipeline safely. Recorded uses: none, in a period with no grant
  and the wrong scope. On that evidence the design cannot show that the relay
  costs more than it protects, which is the request's test for removing a
  constraint. So removal is offered only as the owner's choice (Option 6),
  and the default end state keeps verified rulings and narrows who can write
  them (Option 7).
- **One rule gets stricter in stage one.** Today a peer's bare `continue` can
  move an approved pipeline. After stage one the only message from another
  session that can move a pipeline is a ruling the pipeline verifies.

### 3.11 Unfinished work: keep, reshape, fold or drop

Recommendations only. Nothing was cancelled, resumed or edited.

| Item | State | Recommendation | Reason |
| --- | --- | --- | --- |
| `f7-merge-grant` (epic `re-design-epic-manager-agent`) | Plan pending review for 19 days, no PR | **Drop** | It adds a merge ruling on top of a ruling path with no recorded use, and weakens "never merging". Its own plan recommends reconsidering scope and says the number of qualifying PRs was never measured. The plain case (nothing open, auto-merge off) is already reachable by setting the feature's auto-merge hint. |
| `f6-followup-routing` (same epic) | Plan pending review for 19 days, no PR | **Reshape** | Keep one part as its own small pipeline, re-planned against today's tree: capture unticked follow-up candidates before `flow done` deletes them. The manager-owned inbox, manager-filed issues and manager-run amendments wait for the stage-two decision and go if the session goes. |
| Epic `re-design-epic-manager-agent` as a whole | 7 of 9 merged | **Close once the owner has decided the two above** | Its remaining work is superseded by this epic. |
| `build-tough-flow-specific-eval` | Plan pending review for 20 days, no epic | **Keep, outside this epic** | It evaluates Google-plan models on plan review. Unrelated to the roles. Refresh the plan on approval. |
| `make-every-google-plan-model` | Plan pending review for 20 days, no epic | **Keep, outside this epic** | Model and timeout settings for Gemini steps. Unrelated. It may overlap PR #1093; check on approval (not verified here). |
| Epic `modernize-flow-s-supervisor-architecture` f7, f8 | 6 of 8 merged; f7 never launched, f8 blocked | **Not part of this epic; decide separately** | They concern the review stage's workflow substrate, not the roles above a pipeline. |
| Amend PR #816 | Open since 2026-09-09, last touched 2026-09-17 | **Close** | It points f7 and f8 at issues #810 and #811, both now closed. |
| Issue #1096 (waiter tests time out under load) | Open | **Fold into `f5-driver-watch`** | That feature reuses the same wait engine. |
| Issues #1028, #1029 (`flow epic bind` leaves the board row and the epic tag wrong) | Open | **Keep as issues, fix soon** | The driver's reconcile recipe hits both. #1028 also affects this epic's own wait node: binding it will leave the committed board row saying "not started". |
| Issue #1007 (executive spend comment) | Open | **Keep** | Unaffected. |
| Issue #1058 (delegated UI sign-off) | Open, parked | **Stay parked** | Unaffected. |
| Brief ignores plan candidates (`bin/lib/manager-brief.ts` looks for a heading plans do not write) | Unfiled | **Moot if the session is retired; one-line fix if not** | The brief exists only for the manager session. |

Candidate follow-ups raised by the review and not taken into this epic:

- Typed interface contracts between sibling features, enforced by the plan
  lint, so sibling conflicts are caught before a pause (reviewer 1). It
  prevents a different failure and cannot carry an agreement made mid-flight.
- A default executive plan grant for a low-risk class of plans, to attack how
  long plans wait for approval (Q15).
- Deleting the wave review outright if it has still never run after the next
  granted epic (Q17).
- A send guard on driver sessions that refuses a message to a paused pipeline
  unless it cites a recorded item or is marked as information only (Q18).

### 3.12 New epic or amendment

**New epic.** The owner's default is right, for three reasons.

- The prior design is 1,209 lines with three stacked amendments that each
  override parts of the text below them. A fourth layer that reverses the
  central decision of the second would be hard to read correctly.
- The goals differ. That epic built the roles; this one decides which to keep.
- A sequencer is still running for that epic with two pipelines bound to it.
  Rewriting its manifest under it risks exactly the stranding the request
  rules out.

The case for an amendment is continuity of history in one file. A link from
this design to that one gives the same continuity at lower risk.

### 3.13 Migration

- No feature renames or removes an epic verb, so an epic mid-run under today's
  commands keeps running at every step.
- Stage one is additive except for one change of default: an approved plan
  continues by itself. A pipeline already stopped at the old post-approval
  pause when the upgrade lands still resumes on the owner's `continue` or
  `/clear`.
- With no stored launch context a launch behaves as today. The watch is off
  unless the owner asks. The pause-side record only appears when a peer
  records something.
- Grants are untouched in stage one, so a relay trial with today's manager
  (Q2) works throughout it.
- The manager holds no epic state, so retiring its session cannot strand an
  epic. A manager window open at upgrade is named and the owner is told to
  close it.
- In stage two, a relay grant keeps working if the owner chose the driver
  relay. If the owner chose removal, an existing relay grant is ignored, then
  dropped the next time the file is written.
- The econ-data epic benefits at once from the history fix. Moving its
  standing launch notes into the store is a step its driver takes when the
  owner asks, never automatically.
- **What closes this epic if the owner never decides.** Stage one is complete
  by itself. If the owner chooses to keep the manager, or the wait node is
  still open 30 days after the last stage-one merge, the driver's
  amend-manifest recipe removes the wait node and the stage-two feature in
  one small PR, and `flow epic done` closes the epic. Stage two can run later
  as one standalone pipeline from the same description. Nothing is left
  parked.

### 3.14 Key decisions

**D1. Every duty above a pipeline has one owner, written in one table.**
Context: the wave review is specified twice and nothing says who watches what.
Decision: a committed roles table that both skills link to, created by the
feature that rewrites the driver's rows; the wave review belongs to the
driver's launch step only. Consequences: no standalone pipeline and no lint
anchor for it, because the duplicated rule has never run and the manager's
copy goes with the session if the owner retires it.

**D2. What a supervisor and a paused pipeline agree is recorded on disk by
whoever proposes it, and a plain approval folds what was shown.** Context:
agreed conditions lived in chat and were lost on a plain approval. An earlier
draft had the paused pipeline's model write the record, which is the same
weak link. Decision: the proposer writes the item through a helper; the
pipeline renders its pause from disk; a plain approval folds every item it
showed, by one automated plan patch and a lint, with no second pause;
`drop item N` removes one. Consequences: this matches the existing rule that
a plain approval covers everything disclosed at the pause; no new approval
vocabulary; no new authority for any supervisor.

**D3. An approved plan continues by itself.** Context: after an approval the
owner must type a second reply, and the manager's only unique nudge was
sending `continue` for them. Handing that nudge to the driver would mean a
peer message moves a pipeline. Decision: a plain approval continues into
implementation in the same session, as an executive approval already does; a
fresh context is asked for in the approval itself; the peer `continue` rule
is removed. Consequences: one fewer owner reply on every run; nothing a peer
says moves a pipeline except a verified ruling; implementation starts on the
planning context unless the owner asks otherwise, at a token cost that is
not yet measured (Q7).

**D4. A standing instruction is active once.** Context: the renderer lists
every restatement. Decision: keep the newest occurrence; bound only the saved
record on resume, never the active instructions. Consequences: resume cost
falls for every long-lived session.

**D5. Launch context belongs to the launch, not to the launcher.** Context:
only the driver passes context, and it keeps that context in its checkpoint.
Decision: a store read by `flow epic launch`, holding only what has no other
home (free text; model and effort already travel in the manifest), kept
until an explicit purge. Consequences: both launch paths behave alike with no
model call in the sequencer. The sequencer's handling of an executive reorder
is left alone: reorders come only from the wave review, which has never run.

**D6. The driver's extra work becomes recipes with stated limits.** Context:
the work that caught defects is undescribed, so it is also unbounded.
Decision: recipes for the cross-plan check, proposing through the record and
giving the owner one line to paste, the gate check and carrying departures
forward, plus a stated boundary for production actions. Consequences: the
playbook body moves into references so the core stays small.

**D7. Waiting is announced where it happens, and measured by how fast the
owner acts.** Context: pipelines outside a configured scope sat unseen, the
one watcher that covered them died unnoticed, and 17 reminders moved nothing.
Decision: the helper that writes a pause announces it, once; `flow ls` and
the driver list who is waiting, longest first; every watcher that remains
shows its heartbeat age; the daily reminder goes; each wait's length is
recorded. No new watcher process and no board window. Consequences:
visibility cannot die silently because nothing long-lived provides it; the
epic can tell whether visibility was the bottleneck.

**D8. The driver may wait, when the owner asks, and the model wakes only for
a step.** Context: PR #420 removed a model-driven loop the owner could not
steer; the owner has since asked a driver to keep driving. Decision: an
owner-invoked, bounded wait with no model calls; a check with no model
decides whether anything in this epic needs a step and goes back to sleep if
not; one step per wake; one notification on timeout. Consequences: the "no
polling" rule becomes "no waiting of its own invention"; default behaviour is
unchanged. How this differs from the loop PR #420 removed is argued under
`## Decision analysis`.

**D9. The owner decides the end state, and one feature builds it.** Context:
the manager's unique powers have no recorded use, but it never had a grant;
the relay's removal rests on the same confounded zero. Decision: a wait node
only the owner can complete, whose note says why no grant was given and where
answers should be typed; then one feature retires the manager's session and
either moves the owner's side of the relay to the driver or removes the
relay. Consequences: one conversational supervisor either way; the owner can
stop before this step and keep everything earlier.

## 4. Feature decomposition

Six features and one wait node, down from nine and one. Roots are `f1`, `f2`
and `f3`, which can run in parallel. Stage one is `f1` to `f5`. Stage two is
`f6`, behind the owner's decision at `w1`. Each feature says why it earns a
full pipeline run.

### f1-approval-keeps-agreements · A plan change agreed at a pause survives the owner's approval, and an approved plan starts building without a second reply — **[MVP · walking-skeleton root]**

Hides D2 and D3. Produces the pause-side record and its commands. Both
decisions rewrite the same paragraphs of the approval step, so they are one
change and one review. Earns its run: it closes the failure that put an
unreviewed gap into a shipped PR, and removes one owner reply from every
pipeline.

### f2-driver-memory · A long epic resumes small: each standing instruction once, launch notes stored with the launch — **[root]**

Hides D4 and D5. Produces the launch-context store and its command. The two
halves share one cause (launch notes were restated in every checkpoint
because they had no home) and one outcome (what a driver must re-read on
resume). Earns its run: neither half alone justifies a pipeline; together
they cut a 74,000-character resume and make the sequencer's launches carry
what the driver's do.

### f3-waiting-visible · Every waiting pipeline is announced once and listed where the owner already looks, and a stopped watcher says so — **[root]**

Hides D7. Produces the needs-you list, the watcher-heartbeat lines and the
wait-length record. Earns its run: it is the only fix for the five unwatched
pipelines and the silently dead waiter, and it carries the measure that tells
the owner whether stage two's premise holds.

### f4-driver-playbook · The driver's proven extra work becomes recipes with stated limits, and every duty has one owner

Hides D1 and D6. Consumes the record's commands (`f1`) and the launch-context
store (`f2`). Produces the driver's references directory and the roles table.
Earns its run: it turns the only supervisor work with recorded value into
something described and bounded.

### f5-driver-watch · The driver keeps driving when the owner asks, waking the model only when a step is needed

Hides D8. Consumes the references directory and roles table (`f4`) and the
heartbeat lines and needs-you list (`f3`). Takes issue #1096 with it. Earns
its run and its own review: it reverses a rule that exists because of PR
#420, so the owner should be able to accept or reject it without holding up
anything else.

### w1-owner-decision · Wait node: the owner decides whether the manager's Claude session goes and where answers are typed

Never launched. Completes only when the owner records the decision with
`flow epic bind re-evaluate-supervisor-roles-sit w1-owner-decision --external "<note>"`.
The note must say why the flow repo never had a relay grant (Q2) and name the
end state: `relay: driver` or `relay: none`. Depends on `f5`, so the owner
decides with every stage-one piece in use.

### f6-one-supervisor · One conversational supervisor: the manager's Claude session is retired, and the owner's answer moves to the driver window or stays in the pipeline window

Hides D9. Consumes the decision (`w1`); its plan step reads the note before
anything else and stops to ask if the note does not name an end state. One
feature, because both branches are the same decision seen from two sides and
the removal half is deletion. Earns its run: it is the step that takes the
owner from two supervisor sessions to one.

## 5. Dependency DAG

```mermaid
graph TD
  f1[f1-approval-keeps-agreements]
  f2[f2-driver-memory]
  f3[f3-waiting-visible]
  f4[f4-driver-playbook]
  f5[f5-driver-watch]
  w1{{w1-owner-decision}}
  f6[f6-one-supervisor]
  f1 --> f4
  f2 --> f4
  f3 --> f5
  f4 --> f5
  f5 --> w1
  w1 --> f6
```

## 6. Open Questions

- **Q1. Retire the manager's Claude session at all?** This is the first half of the decision `w1` waits for. **Recommended:** yes, once stage one has been in use for a week and Q2 is answered — nothing in its log needed a model that stage one does not replace. [confidence: medium] [anchor: weighing: risk — 31 logged decisions with no ruling, against a trial that had no grant and no reach into the busy repo]
  - **Stakes:** both — if wrong, the owner loses the one window that could answer for several repos, and flow deletes a session it would have to rebuild.
- **Q2. Why did the flow repo never get a relay grant?** If the answer is "I prefer to answer where the plan is on screen", Q3 leans to removal. If it is "I did not know a grant was needed", run a two-week trial before binding `w1`: type `flow grant repo:<name> --relay` in a plain terminal for one repo, start `flow manage --scope repo:flow --scope repo:econ-data`, answer with `yes #N`, then count the `ruling-written` lines in the decision log and put the count in the `w1` note. **Needs user input:** a user-held preference or subjective taste.
  - **Stakes:** user — decides whether stage two rests on a real preference or on a feature that was never switched on.
- **Q3. After the manager's session goes, where is the owner's answer typed?** Two end states. `relay: driver` (Option 7): `yes #N` in the driver window, built from the owner's keystrokes and verified by the pipeline; no window switch; keeps the relay machinery; the owner approves without the plan on screen. `relay: none` (Option 6): the pipeline window only; simplest; one window switch per approval. My ranking puts the driver relay first on owner value and removal first on simplicity. With no preference from the owner, the request's own rule (verified rulings stay unless shown to cost more than they protect) points to the driver relay. **Needs user input:** a user-held preference or subjective taste.
  - **Stakes:** both — the driver relay widens what a driver session can cause; removal deletes a tested path and leaves approvals a window switch away.
- **Q4. Does one window for everything matter more than keeping deep repo work out of the global session?** If yes, Option 3 moves above Options 6 and 7. **Needs user input:** a user-held preference or subjective taste.
  - **Stakes:** both — Option 3 gives one window at the cost of relaxing the manager's no-diff rule and a larger migration.
- **Q5. Does a plain approval fold the items shown at the pause?** **Recommended:** yes; reply `drop item N` first to leave one out — a plain approval already covers everything disclosed at the pause, and refusing it would cost a reply for no added safety. [confidence: high] [anchor: skills/pipeline/flow-pipeline/references/phases/step-04-approval.md:15]
  - **Stakes:** user — an owner who approves without reading the listed items gets them folded; the list is word for word, labelled with who proposed it.
- **Q6. After folding, does the pipeline pause again to show the patched plan?** **Recommended:** no; one automated patch for exactly the listed items, then the plan lint; it pauses again only if the lint fails or an item arrived after the pause was last shown. [confidence: medium] [anchor: weighing: effort — a second pause doubles the owner's replies for text they already read]
  - **Stakes:** user — if the patch changes more than the listed items, the owner would not see it until the PR; the items also travel as standing checkpoint items, and the driver's gate check compares them with the diff.
- **Q7. Should an approved plan continue by itself?** The stop after approval exists so the owner can clear the context before the token-heavy phases. Three choices were weighed: keep the stop and let the driver send `continue` behind a guard; keep the stop and let the pipeline continue by itself after a ten-minute timer; or continue at once and let the approval ask for a fresh context (`approve, then clear`). **Recommended:** continue at once — it removes one reply from every run and removes the only peer message that moves a pipeline; executive and relayed approvals already work this way. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/phases/step-04-approval.md:142]
  - **Stakes:** both — implementation then runs on the planning context unless asked otherwise, and that cost is not measured. The check: compare the median cost of merged runs before and after against the $46.42 recorded in `docs/token-spend-analysis.md`; if it rises materially, flip the default so a plain approval stops and `approve, continue` proceeds.
- **Q8. Where does launch context live?** For per machine: the owner rejected committed coordination notes on 2026-11-07 because they grow and go stale, and a note kept per machine can be promoted to a committed amendment later. For committed: what was rejected then was an unbounded repo-wide scratchpad, not bounded per-feature context; a per-machine store is lost when the epic moves machines, and today's run cache is deleted by `flow epic done`. **Recommended:** per machine, outside the run cache so it survives `flow epic done` until an explicit purge, capped at the existing 16 KiB; a lasting departure from the design goes through the amend-manifest recipe and is committed. [confidence: medium] [anchor: weighing: reversibility — a per-machine note can be committed later; a committed note cannot be unpublished]
  - **Stakes:** system — if the epic moves machines before a departure is committed, the next launch lacks it.
- **Q9. May the history fixture contain the real econ-data wording?** The fix matches text exactly, so the fixture must copy the real record's pattern of restatements. **Recommended:** keep the real structure (note count, tags, ids, which restatements are identical) and replace project wording with neutral text of the same length before committing. [confidence: medium] [anchor: weighing: risk — a fixture in flow's repo would otherwise publish another project's working notes]
  - **Stakes:** user — the real wording would make the fixture exact; it would also put econ-data's instructions in flow's history.
- **Q10. Is the driver's watch on by default?** **Recommended:** off; the owner starts it by asking — PR #420 removed a loop the owner could not steer. [confidence: high] [anchor: .flow/epics/re-design-epic-manager-agent/design.md]
  - **Stakes:** user — on by default would spend turns the owner did not ask for.
- **Q11. What would show the watch repeats PR #420?** Each wake writes one journal line naming what woke it and the step taken. **Recommended:** after the first epic that uses it, count the wakes whose step the owner reversed or redirected; more than one in ten, and the watch is removed. [confidence: medium] [anchor: weighing: reversibility — the watch is one helper and one recipe, removable without touching the playbook's other recipes]
  - **Stakes:** user — a watch the owner has to correct costs more attention than it saves.
- **Q12. Announce a pause from the pipeline, or from a watcher process?** **Recommended:** from the pipeline, at the moment it starts waiting; no new watcher — pipelines already announce three of their pauses this way, nothing long-lived can die unnoticed, and it needs no scope. [confidence: medium] [anchor: adjacent: bin/lib/epic-manage-board.ts:31]
  - **Stakes:** system — without a watcher there is no live-updating board; the list is computed when the owner runs `flow ls` or the driver reconciles.
- **Q13. Drop the once-a-day reminder?** **Recommended:** yes; one announcement per pause, and a list ordered by how long each has waited. [confidence: medium] [anchor: weighing: footprint — 17 reminders in 18 days left four plans unapproved]
  - **Stakes:** user — a pipeline the owner forgot is no longer re-announced; it stays at the top of the list.
- **Q14. Do announcements stay opt-in?** They fire only when `FLOW_NOTIFY=1` is set. **Recommended:** keep the opt-in; the list in `flow ls` and the driver's output needs no setting. [confidence: medium] [anchor: adjacent: bin/flow-notify.ts:10]
  - **Stakes:** user — an owner who never set it gets the list but no desktop notice.
- **Q15. Is the real bottleneck how long plans wait for approval?** The records suggest so: four plans waited 19 to 20 days through 17 reminders. Visibility does not fix that. Outside this epic's scope. **Recommended:** try a plan grant on one repo for two weeks (`flow grant repo:<name> --autonomy high` in a plain terminal) so the executive approves low-risk plans, then read the wait lengths `f3` records. [confidence: medium] [anchor: weighing: reversibility — a grant is switched off with one command and every executive approval is stamped on its PR]
  - **Stakes:** both — a grant spends one headless review per plan and lets some plans proceed without the owner reading them first.
- **Q16. Should the playbook describe production deploys and checks after a merge?** **Recommended:** only the boundary: the driver does them solely on an approval the owner typed in the driver window for that action, and records it — the actions themselves belong to the consumer repo. [confidence: medium] [anchor: weighing: risk — a written recipe would read as standing permission for production work]
  - **Stakes:** both — too little guidance leaves the work unbounded; too much invites it.
- **Q17. Keep the wave review, given it has never run?** **Recommended:** keep it, owned by the driver's launch step only; remove the manager's copy of the rule; add no lint anchor and do no work on reorders — it is grant-gated and costs nothing with no grant, and a path that has never run does not earn new code. [confidence: medium] [anchor: adjacent: bin/lib/exec-review-wave.ts]
  - **Stakes:** system — an unexercised path may hide defects; deleting it is listed as a candidate follow-up.
- **Q18. Should a guard force the driver to record a proposal?** The record no longer depends on the paused pipeline's model, but the proposing session must still choose to run the helper. **Recommended:** not in this epic; both sides' rules say to record, the driver hands the owner a line to paste, and the gate check reports a miss. Add the guard if a miss recurs. [confidence: medium] [anchor: weighing: footprint — a guard adds a hook to every driver session for a failure seen once]
  - **Stakes:** user — if the driver chats a condition without recording it and the owner approves plainly, the loss recurs until the gate.
- **Q19. If the driver relay is chosen, how is its risk bounded?** **Recommended:** a helper prints the confirmation and the pending items from disk; an approval folds exactly the items that confirmation showed; a redirect's text is the owner's own typed line, copied by the writer; the driver can rule only for its own epic and never as the executive. [confidence: medium] [anchor: adjacent: bin/lib/manager-owner-words.ts]
  - **Stakes:** both — what remains is that the owner approves without the plan on screen, reading a summary written by a session that has read PR text.
- **Q20. Unfinished work.** Section 3.11 lists each item. **Recommended:** drop `f7-merge-grant`, reshape `f6-followup-routing` to its capture-before-delete part, keep the two Google-plan pipelines outside this epic, close PR #816, and decide the modernize epic separately — each for the reason in its row. [confidence: medium] [anchor: weighing: footprint — each dropped part depends on a session or a ruling path with no recorded use]
  - **Stakes:** both — the capture-before-delete part protects follow-ups that are deleted today.
- **Q21. New epic rather than an amendment.** **Recommended:** new epic, as the owner's default says. [confidence: high] [anchor: user: "The owner's default is a new epic"]
  - **Stakes:** system — an amendment would rewrite a manifest under a running sequencer.
- **Q22. Is one epic's field report enough?** The driver evidence comes from one epic in one repo. **Recommended:** proceed; stage one fixes defects that are visible in the source regardless, and stage two waits for the owner. [confidence: medium] [anchor: adjacent: bin/lib/checkpoint-decisions.ts]
  - **Stakes:** system — recipes drawn from one epic may not generalise.
- **Q23. Epic size, and what was cut.** Six features and a wait node; the earlier draft had nine and a wait node. Cut: the roles-table pipeline (folded into `f4`; its lint anchor dropped), the separate history and launch-context pipelines (merged into `f2`), the separate relay-removal pipeline (merged into `f6`), the watcher process and its board window (replaced by an announcement at the pause), the sequencer's reorder handling, and storage of model choices that the manifest already carries. Kept apart on purpose: `f5` from `f4`, so the owner can reject the watch alone. **Recommended:** keep six; I judged this epic-sized because the features touch different surfaces and three can start in parallel. [confidence: medium] [anchor: weighing: effort — each remaining feature costs one plan review, one cross-model review and one gate, and each names what that buys]
  - **Stakes:** system — `f1` and `f6` are the largest; if either plan proves too big for one review, it splits at plan time (`f1` into record and continue; `f6` into retire and relay).
- **Q24. What closes the epic if `w1` is never bound?** **Recommended:** if the owner keeps the manager, or 30 days pass after the last stage-one merge, an amend-manifest PR removes `w1` and `f6`, and `flow epic done` closes the epic; stage two can run later as a standalone pipeline. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-epic-run/SKILL.md:248]
  - **Stakes:** system — without a closing rule this epic would join the two unfinished epics listed in 3.11.
- **Q25. Was the review blind to the ranking?** The two judge runs were. The cross-model review was not: it read this whole file. **Recommended:** treat the judges as the ranking-blind check the request asked for and the cross-model review as the challenge to it; the two neutral question files remain in the worktree if a second blind read is wanted. [confidence: high] [anchor: user: "the reviewer should see the facts and the options but not your ranking"]
  - **Stakes:** system — a reviewer who has read a ranking tends to confirm it; here both reviewers disagreed with it.
- **For the owner's information, no decision needed.** The manager window on this machine is open but its waiter has not run since 2026-12-01. The committed board for the old epic shows a merged wait node as not started (issue #1028), and this epic's `w1` will show the same until that issue is fixed. Five econ-data pipelines outside the epic were unmerged on 2026-12-03, one in `needs-human` for three days.

## Request vetting

- **Hypothesis:** The manager and the epic-run driver have become redundant through drift, so one supervisor should do it all; this is false if a duty-by-duty comparison finds little overlap.
- **Case against:** The chosen approach spends six pipelines where the worst incident needs one, gives the driver an owner-invoked wake in the shape PR #420 removed, and offers to retire a manager that never held a grant; and the signal it strengthens, telling the owner a pipeline is waiting, left four plans unapproved for 19 days through 17 reminders, so visibility may not be the bottleneck at all. [anchor: .flow/epics/re-design-epic-manager-agent/design.md]
- **Sources:** no outside source: an evaluation of flow's own roles from its source, its design history and this machine's run records
- **Verdict:** adopt-with-conditions: ship the stage-one fixes and measure whether the owner acts sooner, and retire the manager's Claude session, or move or remove the answer relay, only on the owner's recorded decision at the `w1` wait node

## Decision analysis

**Fork 1: how far does this epic go?**

- **Branch A, stage one only** (`f1` to `f5`). Downstream: three roles remain,
  each duty has one owner, every recorded defect is fixed, the relay stays
  with the manager. The manager session keeps costing turns and a rule book.
- **Branch B, staged** (`f1` to `f5`, owner decision, then `f6`). Downstream:
  the same fixes, then one conversational supervisor. The DAG gains a wait
  node and one feature. If the owner never completes the wait node, section
  3.13's closing rule turns Branch B into Branch A with nothing parked.
- **Branch C, retire first.** Downstream: the manager session goes before
  waiting pipelines are announced and listed, so loose pipelines lose their
  only watcher for the length of the epic.

A and B are complementary: B contains A. C excludes both and is the only
branch that can strand something. Ranking: **B > A > C**.

**Fork 2: the relay's end state** (inside Branch B).

- **Driver relay.** `f6` moves the owner's side of the relay to the driver
  and deletes the manager's side. Epic approvals need no window switch; the
  verified-ruling constraint is kept.
- **No relay.** `f6` deletes the relay. The smallest system; approvals stay a
  window switch away; one listed constraint is given up by the owner's
  choice.
- **Relay stays with the manager.** That is Branch A.

The first two exclude each other. Ranking by owner value: **driver relay >
no relay**; by simplicity the reverse. The verdict is deliberately not taken
here: the evidence is two attempts and an untested preference, so the `w1`
note decides (Q2, Q3).

**Fork 3: announce a pause from the pipeline, or from a watcher process?**

- **Watcher** (the earlier draft's board). Downstream: a new long-lived
  process and a window to keep open; it must be started; it can die
  unnoticed, as the manager's did on 2026-12-01; it needs its own heartbeat.
- **At the pause.** Downstream: the helper that writes the pause announces
  it. Nothing to start, nothing to die, every pipeline covered. Pipelines
  already do this for three of their pauses. The list is computed when the
  owner looks. Lost: a live-updating board.

Exclusive for this epic. Ranking: **at the pause > watcher**. The heartbeat
requirement then applies to the watchers that remain: the sequencer (already
shown), the manager's waiter while that session exists, and the driver's
wait.

**Fork 4: who moves an approved pipeline on?**

- **The driver sends `continue`, behind a guard.** Downstream: a peer message
  moves a pipeline, so the pipeline's rule and a send guard both widen; loose
  pipelines still cost the owner two replies.
- **The pipeline continues by itself after a ten-minute timer.** Downstream:
  no peer message; a fresh context stays available for ten minutes; every run
  waits ten minutes for owners who never clear.
- **The pipeline continues at once; the approval asks for a fresh context
  when wanted.** Downstream: one reply per run for every pipeline; no peer
  message and no guard; the manager's nudge has nothing left to do;
  implementation runs on the planning context by default.

Exclusive. Ranking: **continue at once > timer > guarded nudge**. The
trade-off is tokens for an owner reply, in the order the product brief ranks
them, and it is checkable (Q7).

**The driver's watch against PR #420.** The loop PR #420 removed was hard to
steer for three recorded reasons: it ran by itself, it trusted a run file
that had drifted, and the owner could not tell what it would do next. The
watch answers each one, and none of the answers is "the owner starts it".
Every wake reconciles against GitHub and git before acting, so a drifted run
file cannot lead it. Each wake takes one step from the written recipes, says
what it did and what it now waits for, and stops; the session is idle and
answers the owner between wakes, and anything the owner types takes
precedence over a pending wake. A check with no model filters out changes
that need no step, so the model is not woken to say "nothing to do". Whether
that is enough is measured, not assumed: one journal line per wake, and the
removal test in Q11. Cost of one wake: one model turn of a few tool calls on
the driver's whole context (the playbook, the history and the session so
far). That is an estimate, not a measurement; with wakes limited to a plan
pause, a gate, a merge or a call for help, an eight-feature epic is about 30
wakes, and the journal gives the real count.

**Blind review.** Two isolated judge runs saw the facts and options without
my lean. Both disagreed with it, and both changed the design (section 3.9).

**Verdict:** Branch B, with the relay's end state left to the owner. It feeds
the `Proceed` recommendation below and keeps stage two reversible until the
owner acts.

### Cross-model review (AGY)

Two reviewers, each engaging 7 of 7 lenses: **Gemini 4 Carbon (Medium)** via
agy, and **Claude Opus 5.5 (High)** via agy. "Converged" means both raised
the point independently. No disposition was contradicted by the source.

1. **Accepted (converged): the relay's removal rests on confounded evidence,
   and "one window" is not met for approvals.** Added Option 7 (the driver
   passes on the owner's own rulings only) with its residual risk; re-ranked
   with it first on owner value; section 3.9 now says the cross-model review
   disagreed with both blind judges; the relay's fate is an owner decision
   (Q3, the `w1` note); the Goal and the before/after table say one window
   for steering, not for consent; the claim that a ruling could not have
   carried the conditions is corrected in Option 4.
2. **Accepted (converged): the pause-side record must not depend on the
   paused pipeline's model.** D2 and `f1`: the proposer writes the record
   through a helper and the pause renders from disk. `## Plan risks` now
   names the proposer's choice to record as the weakest assumption.
3. **Accepted (converged): a plain approval folds the displayed items.**
   Requirement 1, the before/after table, Q5 and Q6: fold on plain approval,
   `drop item N`, one automated plan patch and lint, no second pause.
4. **Accepted (converged): the `continue` handoff contradicted "no guard
   needed".** Resolved as D3 and Fork 4: an approved plan continues by
   itself; the peer `continue` rule is removed; the trade-off against a fresh
   context is stated in Q7. A loose pipeline now costs one reply.
5. **Accepted (converged): too many pipelines.** Nine features to six: the
   roles table folded into `f4`, history and launch context merged into `f2`,
   the two stage-two features merged into `f6`. Each feature states what its
   run buys; Q23 carries the cut rationale.
6. **Accepted (converged): the watch must report its own death and must not
   become noise.** Requirements 5 and 6 and `f3`: heartbeat age in `flow ls`
   and the driver's reconcile output, one announcement per pause, no daily
   reminder. Reviewer 2's alternative was weighed in Fork 3 and taken: the
   pipeline announces its own pause and no new watcher is built.
7. **Accepted (converged): the driver watch must not wake the model on
   churn.** Requirement 8 and `f5`: a check with no model, one notification
   on timeout. The PR #420 lesson and the cost of a wake are addressed in the
   paragraph "The driver's watch against PR #420" above, and Q11 gives the
   test for removing the watch.
8. **Accepted (converged): the wait node did not cure the confound it
   named.** The `w1` note must state the answer to Q2 and the end state;
   `f6`'s plan step reads it; Q2 offers the two-week relay trial.
9. **Accepted (partly converged): launch context.** `f2` stores free text
   only (model and effort already travel in the manifest) and the store
   survives `flow epic done` until an explicit purge. Q8 states both sides of
   per machine against committed.
10. **Accepted (single reviewer, verified): section 3.1 overstated the
    manager's launch ban.** Table corrected.
11. **Accepted (single reviewer): history details.** `f2` derives its fixture
    from the real record, bounds only the saved record, and updates the
    driver's resume wording. Section 3.4 records that the repeated ids were
    word-for-word restatements.
12. **Accepted (single reviewer): conditions can also travel in the owner's
    own reply.** `f4`'s propose recipe hands the owner one ready-to-paste
    line, as a complement to the record.
13. **Accepted (single reviewer): measure by time to owner action.**
    Requirement 7, criterion M4 and `f3`'s wait-length record. Approval
    throughput is raised as Q15, outside this epic.
14. **Accepted: untriggered paths.** The sequencer's reorder handling and the
    wave-review lint anchor are cut (D1, D5, Q17).

Overridden:

- **Reviewer 1, one zero-chat daemon that also retires the driver's chat.**
  The driver's judgment is the only supervisor work with recorded value;
  moving it into unproven headless checks is Option 5 with more machinery.
- **Reviewer 1, interface contracts enforced by the plan lint.** It prevents
  a different failure and cannot carry a mid-flight agreement; recorded as a
  candidate follow-up in 3.11.
- **Reviewer 1, driver watch on by default.** PR #420; reviewer 2 agrees with
  off by default.
- **Reviewer 1, remove stage two from this epic.** Not converged. Stage two
  stays behind the owner's decision; section 3.13 and Q24 say what closes the
  epic if the node is never bound.

## Recommendation

Proceed — stage one fixes five recorded defects at their causes and removes one owner reply from every run, and stage two (one conversational supervisor, with the answer relay moved or removed) waits behind the owner's decision in Q1 to Q3.

## Plan risks

The weakest assumption is that the session proposing a plan change will run the record helper every time; the paused pipeline's model is off the write path, but if a driver agrees a condition in chat and never records it, a plain approval loses it again, and the paste-ready line and the gate check are the only nets (Q18).
