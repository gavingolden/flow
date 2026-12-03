# Epic design: one conversational supervisor above a pipeline

Epic `re-evaluate-supervisor-roles-sit`. Facts in this document were read at
commit `a56838c` and from this machine's run records on 2026-12-03.

## 1. Problem & intent

**Goal:** The owner steers an epic from one window, agreed plan changes cannot get lost between windows, and every waiting pipeline is visible without a second supervisor session.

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
2. **The suspicion is right in a different way.** The manager's Claude session
   has done almost nothing that only it can do. In 18 days it made 31 logged
   decisions: 18 said nothing needed doing, 9 asked the owner to approve a
   plan, and none wrote a ruling. The driver, working outside its playbook,
   did the work that caught real defects.
3. **The losses in the field report have five separate causes, and none of
   them is the role split.** Agreed plan conditions were lost because the
   paused pipeline kept them only in chat. The checkpoint history tripled
   because of a rendering bug. The driver's long waits died with its session
   because it has no supported way to wait. Five pipelines sat unwatched
   because watching is opt-in per repo. Launch context lives in the driver's
   notes because launches have nowhere to store it.

So the recommended outcome is neither "leave as is" nor "one manager does it
all". Fix the five causes where they occur, give every duty one owner, make
watching free and universal, and then retire the manager's Claude session so
the per-epic driver is the only supervisor the owner talks to. The retirement
is the last step and sits behind an explicit owner decision, because it is the
one part the evidence supports less firmly (see `## Request vetting`).

## 2. Clarified requirements

Epic-level behaviour, in EARS form. Each names a check that can fail.

1. WHEN a peer session proposes a plan change to a pipeline paused for the
   owner, and the owner then approves, THE SYSTEM SHALL either fold every
   recorded item into the plan or record that the owner dropped it, and SHALL
   never continue with an item silently lost (helper test plus a pause-block
   fixture).
2. WHEN the same standing instruction is restated in several checkpoint notes
   THE SYSTEM SHALL show it once in the rendered history (fixture built from
   the shape of the econ-data epic's history).
3. WHEN an epic feature is launched, by the driver or by the sequencer, THE
   SYSTEM SHALL pass the launch context stored for that feature (argv fixture
   on `flow epic launch`).
4. WHEN the owner tells the driver to keep driving THE SYSTEM SHALL wait with
   no model calls, for at most 28,800 seconds per wait, and SHALL take exactly
   one reconciled step per wake (fixture on the wait helper, lint anchor on
   the skill).
5. WHEN any pipeline on the machine starts waiting on the owner THE SYSTEM
   SHALL show it on one board and notify once, whether or not it belongs to an
   epic or a configured scope (fixture across two repos).
6. WHEN `npm run test` runs THE SYSTEM SHALL fail if the wave-review command
   is specified in more than one skill (lint anchor).
7. WHEN the owner has recorded the retirement decision THE SYSTEM SHALL make
   `flow manage` start no model session, and a pipeline SHALL move only on the
   owner's reply in its own window or on its own executive review.
8. WHEN an epic is mid-run across any feature of this epic THE SYSTEM SHALL
   keep `flow epic run`, `flow epic manage`, `flow epic launch` and
   `flow epic bind` working with unchanged arguments (existing tests stay
   green; no feature renames or removes an epic verb).
9. THE SYSTEM SHALL keep every supervisor unable to merge a feature PR, keep a
   `gated` PR escalate-only, and never type into a pipeline pane (existing
   lint anchors stay).

Before and after, from the owner's seat:

| Situation | Today | After this epic |
| --- | --- | --- |
| A supervisor and a paused pipeline agree a plan change | Agreed in chat. A plain approval continues without it. | Recorded at the pause and shown to the owner. A plain approval is refused until the owner says fold or drop. |
| The owner types an approval in the driver window | The driver cannot act on it; the pipeline stays paused. | The driver answers with the window to open and the words to type there. |
| The owner says "monitor and keep driving" | The playbook forbids it; the driver improvises waits that die with the session. | One supported, bounded, zero-token wait; one step per wake. |
| A pipeline outside the epic waits on the owner | Unseen unless a manager session was scoped to that repo. | On one board and notified once, with no setup. |
| Resuming a long epic after `/clear` | About 74,000 characters of history, standing instructions three times each. | Each standing instruction once; older record entries on request. |
| The sequencer launches a feature | No launch context, executive reorders ignored. | The same stored context and order the driver would use. |
| Supervisor windows during an epic | Driver, plus a manager if the owner wants loose pipelines watched. | Driver, plus a passive board that needs no replies. |
| Where an approval can be typed | The pipeline window, or `yes #N` in the manager under a relay grant. | The pipeline window only (after the retirement step). |

**Lost:** the conversational global manager window, answering a paused pipeline from another window (`yes #N`, `flow grant --relay`, verified rulings), manager-drafted interview answers, and the driver's absolute "never waits" rule. The first three go only if the owner confirms the retirement step; each had zero or one recorded use.

## 3. High-level design

### 3.1 What each role can do, cannot do, and why

| | Global manager (`flow manage`) | Epic-run driver (`flow epic run <slug>`) | Epic sequencer (`flow epic manage <slug>`) |
| --- | --- | --- | --- |
| What it is | One Claude session for the whole machine, started outside any repo | One Claude session per epic, started in the epic's repo | A Bun process per epic; no model |
| How it wakes | A zero-token waiter (`flow-manager-wait`) exits when a watched pipeline changes | Only when the owner types | Its own poll loop |
| Can read | A short brief per pipeline through `flow-manager-ctl`; never diffs, never state files | Anything in the repo: plans, diffs, PR bodies, the manifest | State files and GitHub PR status |
| Can do | Tell the owner what needs them; send `continue` to a pipeline idle after approval; draft an interview answer; write a ruling (the only session that can); trigger an executive plan review | Reconcile the manifest against GitHub and git; bind and launch features (with a context file); amend the manifest through a PR; sync the board; run the wave review before a launch | Launch the features that are safe to start; draw the board; notify once per pause; log |
| Forbidden | Merging, ticking Test Steps, cancelling, reading diffs, launching features, running `flow grant`, sending anything but `RULING <id>` or `continue` | Looping or polling, sub-agents and forms, merging, overriding a gated verdict, hand-editing `run.json`, writing rulings (the whole `flow-manager-ctl` helper is denied) | Any model call, repairing drift, writing `run.json` by hand, merging |
| Why those limits | It must stay cheap and bounded, so authority lives in the owner's grant and the decision log, not in what the session says | A model-driven loop was built and deleted because the owner could not steer it; a session that reads PR text must not hold the ruling pen | A sequencer that never calls a model cannot be talked into anything |
| Launch context | none | `--context-file`, up to 16 KiB | none passed |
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

The split is deliberate and its reasons are sound. What changed since is the
evidence about which half earns its cost.

### 3.3 Where two roles do the same thing

| Duty | Who does it today | Finding |
| --- | --- | --- |
| Wave review after an epic merge | Written in both the manager's decision table and the driver's launch-next step 0 | The only rule written twice. The helper skips a repeat, so the cost is duplicated text, not duplicated spend. It has never run in the field. |
| Watching for changes | Sequencer loop, manager waiter, and the driver's improvised waits | Three watchers, one of them unsupported. |
| Telling the owner what needs them | Sequencer board, manager `status.md`, `flow ls`, driver reports | Notifications are already deduplicated through a shared log key. The boards are not unified. |
| Launching an epic feature | Sequencer and driver | Two paths that honour different things: only the driver passes context and respects a reorder. |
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
  after 19 to 20 days.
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
  to the ruling helper was denied, as designed.
- A measurement recorded in its journal found a real bug (2 of 9 recent
  statements landed a day after the reporting date).
- Its rendered history was 74,274 characters. Eight standing instructions
  appeared three times each. The cause is in `bin/lib/checkpoint-decisions.ts`:
  a repeated standing item gets one id, but every occurrence is listed as
  active.
- Standing launch notes (window labels, model choices, departures from the
  design) were restated in every checkpoint note because there is nowhere else
  to keep them.
- On 2026-12-03 `flow ls --all` listed six econ-data pipelines outside the
  epic: three gated, one in `needs-human` for three days, one at the gate and
  one merged.

### 3.5 Criteria

Owner value, in the order the owner gave:

- **U1** Windows that need the owner's attention.
- **U2** Where an approval is typed, and whether something agreed can be lost
  on the way.
- **U3** What else gets lost (context, instructions, waiting pipelines).
- **U4** Tokens and attention.

System value:

- **S1** Simplicity. **S2** Rules written in two places. **S3** Permission
  surface. **S4** Context budget. **S5** Failure modes.

Added, because the request implies them:

- **M1** Migration safety for epics that are mid-run.
- **M2** Evidence fit: does the option keep what has shown value and cut what
  has not?
- **M3** Fit with how the owner actually works: answers in pipeline windows,
  talks to an agent that sits in the repo.

### 3.6 Options

These six were drawn from the facts above. Section 3.8 compares them with the
candidate list in the request.

**Option 1. Leave the roles as they are.**

- Strongest case for: free, strands nothing, and the split's reasons still
  hold. The worst incident could be handled by owner habit.
- Strongest case against: five defects with known causes stay, and one of them
  silently dropped an agreed change from a shipped PR.
- Would change my mind: a second epic run with no lost condition, no
  hand-built wait and no unwatched pipeline.
- Combines with nothing. Excludes every other option.

**Option 2. Keep three roles, one owner per duty, fix each defect at its
cause.** The pipeline records what was agreed at a pause, the history renders
each instruction once, launches carry stored context whoever launches, the
driver gets a supported wait, and the board names every waiting pipeline.

- Strongest case for: every change answers a recorded failure, each is small
  and additive, and nothing a mid-run epic relies on changes.
- Strongest case against: the owner still has two supervisor sessions with two
  rule books, and one of them has shown no value.
- Would change my mind: evidence that the defects come from the split itself
  and cannot be fixed in place. I found none.
- Combines with 3, 4 and 6 (its fixes are needed under each). Excludes 1.

**Option 3. One manager window for everything; the epic playbook becomes a
reference it loads for epic events; the driver session goes.**

- Strongest case for: one window, one place to talk, and the manager already
  has a waiter.
- Strongest case against: the manager's main safety rule is that it never
  reads diffs and never works inside a repo, and the driver's proven value is
  exactly that work. One session would hold the ruling pen, repository writes
  and every epic's history at once. The epic verbs resolve the repo from the
  working directory, and the manager's is not a repo.
- Would change my mind: the owner regularly running several repos' pipelines
  outside any epic and approving faster through relayed answers than in
  pipeline windows; plus a trial showing one session's context stays bounded
  across two epics.
- Combines with 2. Excludes 4 and 6.

**Option 4. Each driver gets a waiter and may write rulings; the manager is
retired.**

- Strongest case for: the owner already talks to the driver, and on two
  recorded occasions a driver tried to pass on the owner's decision and could
  not.
- Strongest case against: it puts the ruling pen in the session that reads
  diffs and PR text, the exact exposure the deny rules exist to prevent. An
  approve ruling carries no free text, so it could not have carried the
  conditions that were lost. Pipelines outside an epic lose their only
  watcher.
- Would change my mind: window switching, not wrong-window approvals or lost
  conditions, measured as the owner's main friction; and a ruling format that
  can carry recorded conditions.
- Combines with 2. Excludes 3 and 5. Option 6 is this option without the
  ruling pen and with the watcher kept.

**Option 5. No model-driven sequencing: sequencer, executive, and the manager
for pauses; the driver's repairs become plain CLI.**

- Strongest case for: the cheapest in tokens and the smallest surface.
- Strongest case against: it deletes the one role with demonstrated value. The
  plan conflicts, the missing condition at the gate and the launch context
  were judgment, not mechanics.
- Would change my mind: the executive reliably doing the sibling-plan and
  gate checks from inside each pipeline.
- Combines with 2 in part (its sequencer improvements are adopted). Excludes 4
  and 6.

**Option 6. The driver is the only conversational supervisor. The manager's
Claude session is retired; its board, reminders and notifications stay as
zero-token output. The owner answers in pipeline windows.**

- Strongest case for: it keeps what was used (notifications, the board) and
  cuts what was not (rulings, the relay, drafted answers). It removes a
  session, a 22,659-character skill and a second rule book, and leaves one
  rule the owner can remember: approve where the pipeline lives.
- Strongest case against: the manager never had a fair trial. It had no grant
  on flow and was never pointed at econ-data, and it shipped three weeks ago
  to solve a problem the owner measured. Two sends of `continue` were real
  work that a zero-token board cannot do.
- Would change my mind: the manager writing and landing rulings once it has a
  relay grant and both repos in scope for two weeks.
- Combines with 2. Excludes 3 and 5.

### 3.7 Ranking

By owner value first:

| Rank | Option | U1 windows | U2 approvals and lost agreements | U3 other losses | U4 tokens and attention |
| --- | --- | --- | --- | --- | --- |
| 1 | **2 then 6, staged** | Driver plus a passive board | Pipeline window only; agreed items held at the pause | History fixed, context stored, every pipeline visible | Lowest of the options that keep the driver |
| 2 | 2 alone | Driver plus manager | Pipeline window or relay; agreed items held | Same fixes | Manager turns and reminders continue |
| 3 | 3 (with 2's fixes) | One | Manager window by ruling, or pipeline | Risk of one overloaded context | One long session reading everything |
| 4 | 1 | Driver plus manager | Can still be lost | Nothing fixed | As today |
| 5 | 4 | Driver per epic | Driver by ruling; conditions still cannot ride an approval | Loose pipelines unwatched | Similar to 2 |
| 6 | 5 | Manager plus board | Manager or pipeline | Loses plan checks, gate checks, launch context | Cheapest |

Then by system value:

- **2 then 6** removes a session type, a skill, the relay and its guards, and
  leaves two rule books (pipeline, driver) instead of three. Permission
  surface shrinks: no session can write a ruling because there are none.
- **2 alone** fixes duplication but keeps the largest permission machinery in
  the tree for a path with no recorded use.
- **3** concentrates the most authority in one session and needs the manager's
  no-diff rule relaxed.
- **1** keeps every failure mode found.
- **4** widens the ruling pen to the least suitable session.
- **5** is the simplest system and the least useful one.

On the added criteria: every option except 3 and 5 is safe for mid-run epics
(M1); 2-then-6 fits the evidence best (M2) and matches how the owner already
works (M3).

**Ranking: 2 then 6 (staged) > 2 alone > 3 > 1 > 4 > 5.**

### 3.8 How the request's candidate list compares

| Candidate | Outcome |
| --- | --- |
| Give each driver a waiter and rulings, retire the manager | Split in three. The waiter: yes. Retiring the manager's session: yes, staged. Rulings for the driver: no (Option 4's case against). |
| Leave the roles as they are | Rejected, rank 4. |
| No model-driven sequencing | Rejected as a whole, rank 6. Two parts adopted: the sequencer carries stored context and honours a logged reorder. |
| Keep both, split ownership strictly | Adopted as stage one. On its own it is rank 2. |
| One manager window with the playbook as a mode | Rejected, rank 3. |

The candidate list was missing Option 6, the option that came out on top: it
assumed that whichever session survives must be able to answer for the owner.
The records say the owner answers in the pipeline window regardless.

### 3.9 The blind review and what it changed

The request asks for a reviewer who sees the facts and options but not the
ranking. Two isolated judge runs (`flow-deliberate`, opus, about $0.91 in
total) were given the facts and options with my own lean withheld.

- **Role arrangement.** My lean was Option 2 with Option 6 postponed until a
  usage report existed. The judge chose Option 6 plus Option 2's fixes with
  high confidence, on the grounds that the manager's unique power was used
  zero times and its output was notifications a board can produce for free.
  It named the evidence that would flip it back: the manager writing rulings
  once granted. **I moved.** Building a usage report to decide something the
  log already answers would spend a feature on delay. The uncertainty the
  judge did not weigh (the manager never had a grant) is kept as an explicit
  owner decision in front of the retirement step.
- **The relay after retirement.** My lean was to move the relay to the driver.
  The judge chose to delete it, because an approve ruling cannot carry
  conditions and the pause-side record already puts conditions where consent
  happens. **I moved.** I also checked the judge's one open point: the
  executive's own plan approval does not need a ruling, because it runs inside
  the pipeline before the pause is written
  (`skills/pipeline/flow-pipeline/references/phases/step-04-approval.md`).

The cross-model design review that follows this document sees the whole file,
ranking included. The two neutral question files remain in the worktree for a
reviewer who should not (see Open Questions).

### 3.10 The four constraints

- **Never merging:** kept. No evidence that it costs more than it protects.
  The unbuilt merge grant would have weakened it and is recommended for
  dropping (3.11).
- **Gated is escalate-only:** kept. The driver's new gate check reports and
  never acts.
- **Never typing into a pipeline pane:** kept.
- **Rulings the pipeline verifies itself:** the property is kept and becomes
  simpler; the mechanism is recommended for removal, and this is the one
  constraint the recommendation touches. What it costs: about 750 lines in
  the writer, verifier, ledger hook and send guard, their tests, a grant
  class, a set of deny rules, a manager session to hold the pen, and 6,263
  characters of pipeline instructions. What it protects: an answer typed in
  another window moving a pipeline safely. Recorded uses: none. On the two
  occasions the owner's decision did go through another session, that session
  was a driver, which the relay cannot reach. After retirement a pipeline moves
  only on the owner's reply in its own window or its own executive review,
  which is a stricter rule than today's. If the owner wants the relay kept,
  the epic stops after stage one (rank 2) and nothing here removes it.

### 3.11 Unfinished work: keep, reshape, fold or drop

Recommendations only. Nothing was cancelled, resumed or edited.

| Item | State | Recommendation | Reason |
| --- | --- | --- | --- |
| `f7-merge-grant` (epic `re-design-epic-manager-agent`) | Plan pending review for 19 days, no PR | **Drop** | It adds a merge ruling on top of a ruling path with no recorded use, and weakens "never merging". Its own plan recommends reconsidering scope and says the number of qualifying PRs was never measured. The plain case (nothing open, auto-merge off) is already reachable by setting the feature's auto-merge hint. |
| `f6-followup-routing` (same epic) | Plan pending review for 19 days, no PR | **Reshape** | Keep one part as its own small pipeline, re-planned against today's tree: capture unticked follow-up candidates before `flow done` deletes them. Drop the manager-owned inbox, manager-filed issues and manager-run amendments, which need the session this design retires. |
| Epic `re-design-epic-manager-agent` as a whole | 7 of 9 merged | **Close once the owner has decided the two above** | Its remaining work is superseded by this epic. |
| `build-tough-flow-specific-eval` | Plan pending review for 20 days, no epic | **Keep, outside this epic** | It evaluates Google-plan models on plan review. Unrelated to the roles. Refresh the plan on approval. |
| `make-every-google-plan-model` | Plan pending review for 20 days, no epic | **Keep, outside this epic** | Model and timeout settings for Gemini steps. Unrelated. It may overlap PR #1093; check on approval (not verified here). |
| Epic `modernize-flow-s-supervisor-architecture` f7, f8 | 6 of 8 merged; f7 never launched, f8 blocked | **Not part of this epic; decide separately** | They concern the review stage's workflow substrate, not the roles above a pipeline. |
| Amend PR #816 | Open since 2026-09-09, last touched 2026-09-17 | **Close** | It points f7 and f8 at issues #810 and #811, both now closed. |
| Issue #1096 (waiter tests time out under load) | Open | **Fold into `f6-driver-watch`** | That feature reuses the same wait engine. |
| Issues #1028, #1029 (`flow epic bind` leaves the board row and the epic tag wrong) | Open | **Keep as issues, fix soon** | The driver's reconcile recipe hits both. #1028 is why the committed board for the old epic still shows a merged wait node as not started. |
| Issue #1007 (executive spend comment) | Open | **Keep** | Unaffected. |
| Issue #1058 (delegated UI sign-off) | Open, parked | **Stay parked** | Unaffected. |
| Brief ignores plan candidates (`bin/lib/manager-brief.ts` looks for a heading plans do not write) | Unfiled | **Moot if the session is retired; one-line fix if not** | The brief exists only for the manager session. |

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
- Stage one is additive. With no stored launch context a launch behaves as
  today. The watch is off unless the owner asks. The pause-side record only
  appears when a peer proposes something.
- The manager holds no epic state, so retiring its session cannot strand an
  epic. A manager window open at upgrade is named and the owner is told to
  close it.
- Existing grants keep their plan-approval part. A relay part is ignored, then
  dropped the next time the file is written.
- The econ-data epic benefits at once from the history fix. Moving its
  standing launch notes into the store is a step its driver takes when the
  owner asks, never automatically.

### 3.14 Key decisions

**D1. Every duty above a pipeline has one owner, written in one table.**
Context: the wave review is specified twice and nothing says who watches what.
Decision: a committed roles table that both skills link to; the wave review
belongs to the driver's launch step only. Consequences: a lint anchor can fail
when a duty is written twice; later features each change one row.

**D2. What a supervisor and a paused pipeline agree is recorded by the
pipeline, and only the owner's reply in that window settles it.** Context:
agreed conditions lived in chat and were lost on a plain approval. Decision:
the pipeline stores proposed items, shows them in its pause, and refuses a
plain approval until the owner says fold or drop. Consequences: no new
authority for any supervisor; a peer message is still never consent; the
driver can read the record at the gate.

**D3. A standing instruction is active once.** Context: the renderer lists
every restatement. Decision: keep the newest occurrence, and render a bounded
history on resume. Consequences: resume cost falls for every long-lived
session.

**D4. Launch context belongs to the launch, not to the launcher.** Context:
only the driver passes context, and it keeps that context in its checkpoint.
Decision: a per-machine store read by `flow epic launch`, so the sequencer's
launches carry it too; the sequencer also honours a logged reorder.
Consequences: both launch paths behave alike with no model call in the
sequencer.

**D5. The driver's extra work becomes recipes with stated limits.** Context:
the work that caught defects is undescribed, so it is also unbounded.
Decision: recipes for the cross-plan check, proposing rather than agreeing,
the gate check and carrying departures forward, plus a stated boundary for
production actions. Consequences: the playbook body moves into references so
the core stays small.

**D6. The driver may wait, when the owner asks, with no model calls.**
Context: PR #420 removed a model-driven loop the owner could not steer; the
owner has since asked a driver to keep driving. Decision: an owner-invoked,
bounded, zero-token wait with one step per wake. Consequences: the "no
polling" rule becomes "no waiting of its own invention"; default behaviour is
unchanged.

**D7. Watching is free and covers everything.** Context: pipelines outside a
configured scope sat unseen while a manager session existed. Decision: a
zero-token watch that covers every pipeline on the machine by default.
Consequences: visibility no longer depends on a model session or on scope
setup, and a dead watcher is reported.

**D8. The manager's Claude session is retired after an explicit owner
decision.** Context: its unique powers have no recorded use, but it never had
a grant. Decision: a wait node in the manifest that only the owner can
complete; then `flow manage` runs the zero-token watch only, and the driver's
watch takes over the `continue` nudge for its own epic. Consequences: one
conversational supervisor; the owner can stop before this step and keep
everything earlier.

**D9. With no session to write one, the relay is removed.** Context: after D8
the ruling writer is unreachable. Decision: delete the writer, verifier,
ledger, relay grant class and the pipeline's ruling instructions.
Consequences: a pipeline moves only on the owner's reply in its own window or
its own executive review; flow keeps no unused permission machinery.

## 4. Feature decomposition

Nine features and one wait node. Roots are `f1`, `f2`, `f3`, `f4` and `f7`,
which can run in parallel. Stage one is `f1` to `f7`. Stage two is `f8` and
`f9`, behind the owner's decision at `w1`.

### f1-role-contract · One table says which supervisor owns each duty, and the wave review has one owner — **[MVP · walking-skeleton root]**

Hides D1. Produces `references/supervisor-roles.md` and the lint anchor that
fails when a duty is written in two skills. Removes the wave review from the
manager's decision table. Every later feature that changes a role edits one
row of this table.

### f2-conditions-survive-approval · A plan change agreed with a paused pipeline cannot be lost when the owner approves — **[MVP · root]**

Hides D2. Produces the pause-side record and its read command. The single
highest-value change for "what gets lost": it closes the failure that put an
unreviewed gap into a shipped PR.

### f3-history-stays-small · Checkpoint history shows each standing instruction once — **[root]**

Hides D3. A fix in `bin/lib/checkpoint-decisions.ts` plus a bounded history
render for long-lived sessions.

### f4-launch-context · A launch carries its stored context and order, whoever launches — **[root]**

Hides D4. Produces the per-machine launch-context store and its command, read
by `flow epic launch`, and makes the sequencer honour a logged reorder.

### f5-driver-recipes · The driver's proven extra work becomes recipes with stated limits

Hides D5. Consumes the roles table (`f1`), the pause-side record's read
command (`f2`) and the launch-context store (`f4`).

### f6-driver-watch · The driver can keep driving when the owner asks, with a bounded zero-token wait

Hides D6. Consumes the roles table and its anchor (`f1`), because it changes
the driver's "never waits" row. Takes issue #1096 with it.

### f7-zero-token-board · One board and one notification for every waiting pipeline, with no model and no setup — **[root]**

Hides D7. Produces the zero-token watch mode of `flow manage`.

### w1-retire-decision · Wait node: the owner confirms the manager's Claude session should go

Never launched. Completes only when the owner records the decision with
`flow epic bind re-evaluate-supervisor-roles-sit w1-retire-decision --external "<note>"`.
Depends on `f6` and `f7`, so the owner decides with the replacement pieces
already in use.

### f8-retire-manager-session · `flow manage` becomes the zero-token watch; the manager's Claude session and skill are removed

Hides D8. Consumes the decision (`w1`), and through it the watch mode (`f7`)
and the driver watch (`f6`) that takes over the `continue` nudge.

### f9-remove-relay · Remove the answer relay that nothing can reach any more

Hides D9. Consumes `f8`: once no session can write a ruling, the writer,
verifier, ledger and relay grant class are dead code.

## 5. Dependency DAG

```mermaid
graph TD
  f1[f1-role-contract]
  f2[f2-conditions-survive-approval]
  f3[f3-history-stays-small]
  f4[f4-launch-context]
  f5[f5-driver-recipes]
  f6[f6-driver-watch]
  f7[f7-zero-token-board]
  w1{{w1-retire-decision}}
  f8[f8-retire-manager-session]
  f9[f9-remove-relay]
  f1 --> f5
  f2 --> f5
  f4 --> f5
  f1 --> f6
  f6 --> w1
  f7 --> w1
  w1 --> f8
  f8 --> f9
```

## 6. Open Questions

- **Q1. Retire the manager's Claude session at all?** This is the decision `w1` waits for. **Recommended:** yes, after `f6` and `f7` have run for a week — its unique powers have no recorded use, and the blind review reached the same answer independently. [confidence: medium] [anchor: weighing: risk — zero rulings and zero executive triggers in 18 days, against a trial that never had a grant]
  - **Stakes:** both — if wrong, the owner loses the one window that could answer for several repos, and flow deletes machinery it would have to rebuild.
- **Q2. Why did the flow repo never get a relay grant?** If the answer is "I prefer to answer in the pipeline window", Q1 is settled. If it is "I did not know it was needed", a two-week trial before `w1` is fair: grant relay on one repo, add both repos to the manager's scope, then count ruling lines in the decision log. **Needs user input:** a user-held preference or subjective taste.
  - **Stakes:** user — decides whether the retirement rests on a real preference or on an untried feature.
- **Q3. Does one window matter more to the owner than keeping deep repo work out of the global session?** If yes, Option 3 moves above Option 6. **Needs user input:** a user-held preference or subjective taste.
  - **Stakes:** both — Option 3 gives one window at the cost of relaxing the manager's no-diff rule and a larger migration.
- **Removing the relay touches a listed constraint.** Section 3.10 shows the cost and the protection. **Recommended:** remove it in `f9`, only after `f8` — no session can write a ruling by then, and flow's rule is to keep no unused shims. [confidence: high] [anchor: AGENTS.md]
  - **Stakes:** system — if wrong, a dormant but tested relay would have been cheaper to keep than to rebuild.
- **How should the owner approve when items are recorded at a pause?** **Recommended:** two explicit replies, `approve with conditions` and `approve as written`, with a plain approval refused — a default either way repeats the silent loss or silently changes the plan. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/phases/step-04-approval.md]
  - **Stakes:** user — a default would save one reply and reopen the failure this epic exists to close.
- **After `approve with conditions`, does the pipeline pause again?** **Recommended:** no; it folds exactly the listed items, shows them in the checkpoint, and continues — the owner saw each item verbatim before replying. [confidence: medium] [anchor: weighing: effort — a second pause doubles the owner's replies for text they already read]
  - **Stakes:** user — if the fold changes more than the listed items, the owner would not see it until the PR.
- **Where does launch context live?** **Recommended:** per machine, beside the epic's run record, not committed — the owner rejected committed coordination notes on 2026-11-07 because they grow and go stale; lasting departures from the design go through the amend-manifest recipe instead. [confidence: high] [anchor: .flow/epics/re-design-epic-manager-agent/design.md]
  - **Stakes:** system — per-machine context is lost if the epic moves machines.
- **Is the driver's watch on by default?** **Recommended:** off; the owner starts it by asking — PR #420 removed a loop the owner could not steer. [confidence: high] [anchor: .flow/epics/re-design-epic-manager-agent/design.md]
  - **Stakes:** user — on by default would spend turns the owner did not ask for.
- **Should the playbook describe production deploys and checks after a merge?** **Recommended:** only the boundary: the driver does them solely on an approval the owner typed in the driver window for that action, and records it — the actions themselves belong to the consumer repo. [confidence: medium] [anchor: weighing: risk — a written recipe would read as standing permission for production work]
  - **Stakes:** both — too little guidance leaves the work unbounded; too much invites it.
- **Keep the wave review, given it has never run?** **Recommended:** keep, owned by the driver's launch step only — it is grant-gated and costs nothing when no grant exists. [confidence: medium] [anchor: adjacent: bin/lib/exec-review-wave.ts]
  - **Stakes:** system — an unexercised path may hide defects.
- **After retirement, who sends `continue` to a pipeline outside any epic that is idle after approval?** **Recommended:** nobody; the board shows it as approved and waiting, and the owner types `continue` or `/clear` — only 2 of 31 manager decisions were this nudge. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/manager-messages.md]
  - **Stakes:** user — a loose pipeline can sit idle until the owner sees the board line.
- **Should the driver's peer messages be guarded like the manager's?** **Recommended:** no; once nothing a peer says can move a pipeline, a guard protects nothing. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/manager-messages.md]
  - **Stakes:** system — a driver could still send a misleading message, which the pause-side record makes visible to the owner.
- **Unfinished work.** Section 3.11 lists each item. **Recommended:** drop `f7-merge-grant`, reshape `f6-followup-routing` to its capture-before-delete part, keep the two Google-plan pipelines outside this epic, close PR #816, and decide the modernize epic separately — each for the reason in its row. [confidence: medium] [anchor: weighing: footprint — each dropped part depends on the session or the relay this design retires]
  - **Stakes:** both — the capture-before-delete part protects follow-ups that are deleted today.
- **New epic rather than an amendment.** **Recommended:** new epic, as the owner's default says. [confidence: high] [anchor: user: "The owner's default is a new epic"]
  - **Stakes:** system — an amendment would rewrite a manifest under a running sequencer.
- **Is one epic's field report enough?** The driver evidence comes from one epic in one repo. **Recommended:** proceed; stage one fixes defects that are visible in the source regardless, and stage two waits for the owner. [confidence: medium] [anchor: adjacent: bin/lib/checkpoint-decisions.ts]
  - **Stakes:** system — recipes drawn from one epic may not generalise.
- **Epic size.** Nine features and a wait node. I judged this epic-sized: the features touch different files, pass their own gates, and five can start in parallel. **Recommended:** keep the split; `f1` to `f4` and `f7` are each small. [confidence: medium] [anchor: weighing: effort — the two stage-two features are deletions]
  - **Stakes:** system — a smaller epic would bundle unrelated changes into one review.
- **Blind review for the cross-model pass.** The design review reads this whole file, ranking included. **Recommended:** if a ranking-blind cross-model read is wanted, give the reviewer `.flow-tmp/deliberate-q1.md` and `.flow-tmp/deliberate-q2.md` from this worktree, which hold the facts and options only. [confidence: high] [anchor: user: "the reviewer should see the facts and the options but not your ranking"]
  - **Stakes:** system — a reviewer who has read the ranking tends to confirm it.
- **For the owner's information, no decision needed.** The manager window on this machine is open but its waiter has not run since 2026-12-01. The committed board for the old epic shows a merged wait node as not started (issue #1028). Five econ-data pipelines outside the epic were unmerged on 2026-12-03, one in `needs-human` for three days.

## Request vetting

- **Hypothesis:** The manager and the epic-run driver have become redundant through drift, so one supervisor should do it all; this is false if a duty-by-duty comparison finds little overlap.
- **Case against:** The chosen approach retires a manager session that shipped three weeks ago to fix a problem the owner measured (9 of 14 unmerged pipelines waiting outside the epic), on 18 days of use in which it never had a grant and was never pointed at the busy repo, so its zero rulings may show an untried feature and not an unwanted one; and nine features is a large answer when one of them closes the worst incident. [anchor: .flow/epics/re-design-epic-manager-agent/design.md]
- **Sources:** no outside source: an evaluation of flow's own roles from its source, its design history and this machine's run records
- **Verdict:** adopt-with-conditions: fix the five defects and the watching gap first, and retire the manager's Claude session only after the owner records that decision at the `w1` wait node

## Decision analysis

**Fork: how far does this epic go?**

- **Branch A, stage one only** (`f1` to `f7`). Downstream: three roles remain,
  each duty has one owner, every recorded defect is fixed, the relay stays.
  The manager session keeps costing turns and a rule book. Nothing is deleted.
- **Branch B, staged** (`f1` to `f7`, owner decision, then `f8` and `f9`).
  Downstream: the same fixes, then one conversational supervisor. The DAG
  gains a wait node and two deletion features. If the owner never completes
  the wait node, Branch B is Branch A.
- **Branch C, retire first.** Downstream: the manager session goes before the
  zero-token board and the driver watch exist, so loose pipelines lose their
  only watcher for the length of the epic.

A and B are complementary: B contains A. C excludes both and is the only
branch that can strand something. Ranking: **B > A > C**.

**Blind review.** Two isolated judge runs saw the facts and options without
my lean. Both disagreed with it, and both changed the design (section 3.9):
the retirement moved from "decide later from a usage report" to a staged step
in this epic, and the relay moved from "re-home with the driver" to "remove".
What neither judge weighed, and the reason B keeps a wait node, is that the
manager never held a grant during the period measured.

**Verdict:** Branch B. It feeds the `Proceed` recommendation below and keeps
the retirement reversible until the owner acts.

## Recommendation

Proceed — stage one fixes five recorded defects at their causes with additive changes, and stage two (one conversational supervisor) waits behind the owner's decision in Q1.

## Plan risks

The weakest assumption is that the pause-side record (`f2`) will be written reliably by a pipeline's model when a peer proposes a change; if the pipeline still answers "will fold on approve" in chat without recording it, the worst incident recurs and the driver's gate check is the only net.
