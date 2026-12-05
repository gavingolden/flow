# Design history: `re-evaluate-supervisor-roles-sit`

This file is the record of the superseded drafts and of the earlier reviews
of this epic's design. It was moved out of `design.md` so that the design
stays short enough to hand to every feature pipeline. Nothing here is needed
to build a feature, and nothing here overrides `design.md`: where the two
differ, `design.md` is current.

Sections 1 to 4 are copied unchanged from `design.md` at commit `11a1589`
and use the names of that draft. Sections 5 and 6 are copied unchanged
from `design.md` at commit `fb0ea92`. Later rounds changed some of what
they say: the cross-model review of `11a1589` (section 5) cut the `window`
decision mode, its config key and the replay of recorded pauses; the
owner's fourth round (section 6) replaced "every driven PR waits at the
gate" with a respected auto-merge flag, made the second model advisory,
and set the limits at 30 runs, 5 exchanges and $300 a day. Section numbers
such as 3.14 and decision names such as D3 still point at `design.md`.

Contents:

1. The options that were weighed, their ranking and the request's candidate
   list (sections 3.6 to 3.8 at `11a1589`).
2. What is deleted and the net change in size (section 3.15 at `11a1589`),
   kept as a record only: the owner said size is not a concern.
3. The review history up to and including the owner's second redirect.
4. Today's three roles in detail: what each can do, why they were split and
   where they overlap (sections 3.1 to 3.3 at `11a1589`, facts read at
   `a56838c`).
5. The cross-model review of `11a1589`, as reconciled in `fb0ea92`: every
   point accepted or overridden.
6. The questions the owner settled in the fourth round, as they were put
   to him at `fb0ea92`, and the three forks behind them.
7. Text moved out of `design.md` at the review of `44798d0`.
8. The cross-model review of `44798d0`, as recorded at `bc6da2f`.
9. Text moved out of `design.md` at the last review, of `bc6da2f`.

## 1. Options, ranking and candidates

### Options (section 3.6 at `11a1589`)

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

### Ranking (section 3.7 at `11a1589`)

The owner chose one orchestrator per repo on PR #1104, which is Option 8 as
it was then drafted. Both reviewers then showed that its decision-making half
was the weaker of two compatible designs. Option 11 keeps everything the
owner chose (the command, the window, talking to it in plain words, merging,
epics as a mode) and changes only where a decision is computed. The ranking
below tests that against the restated goal.

| Rank | Option                                                 | G1 delegation                                          | G2 one model                     | G3 live epic changes                | G4 simplicity                                                                         | G5 cost                                                      | G6 bounded damage                                                                                            |
| ---- | ------------------------------------------------------ | ------------------------------------------------------ | -------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 1    | **11** thin window, fresh call per decision by default | Approves, answers, merges, re-plans, audits test steps | One command, one window per repo | Reviewed PRs it opens and can merge | One helper and one contract for every judgment; one key switches who reads the packet | Nothing when idle; one packet per decision, limited per day  | Mechanical checks before an approval, pre-send check, two limits, one-way doors to the owner, auto-merge off |
| 2    | 8 one long-lived session                               | Same decisions                                         | Same                             | Same                                | One context, then needs a context pause                                               | Nothing when idle; a growing context re-bought on most wakes | Same checks, applied by a context that drifts                                                                |
| 3    | 9 headless call per event, no window                   | Same decisions                                         | No window to talk to             | Possible, with no conversation      | Few mechanisms, but a second surface for steering                                     | A packet per event                                           | Same checks                                                                                                  |
| 4    | 3 one manager with rulings                             | Only under grants                                      | One window                       | Not designed                        | Keeps all of today's machinery                                                        | As 8                                                         | Strongest                                                                                                    |
| 5    | 2 then 7                                               | Relays, decides nothing                                | Driver per epic                  | Driver recipe, by hand              | Keeps the relay                                                                       | A driver turn per approval                                   | Strong                                                                                                       |
| 6    | 2 then 6                                               | None                                                   | Driver per epic                  | By hand                             | Simplest of the earlier set                                                           | Low                                                          | Strong                                                                                                       |
| 7    | 10 pipelines coordinate                                | Self-approval                                          | Nothing to start                 | No shared view                      | Fewest mechanisms                                                                     | Lowest                                                       | Weak                                                                                                         |
| 8    | 2 alone                                                | None                                                   | Three roles                      | By hand                             | Three roles                                                                           | As today                                                     | Strong                                                                                                       |
| 9    | 1 leave as is                                          | None                                                   | Three roles                      | By hand                             | As today                                                                              | As today                                                     | Strong                                                                                                       |
| 10   | 4                                                      | Rulings per driver                                     | Driver per epic                  | By hand                             | More pens                                                                             | As today                                                     | Weaker                                                                                                       |
| 11   | 5                                                      | None by design                                         | Manager                          | None                                | Few mechanisms                                                                        | Cheapest                                                     | Strong                                                                                                       |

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

### The request's candidate list, and how the design was reviewed (section 3.8 at `11a1589`)

| Candidate in the request                                  | Outcome now                                                                                                                                                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Give each driver a waiter and rulings, retire the manager | Rejected. The waiter is kept; drivers and rulings both go.                                                                                                                                                   |
| Leave the roles as they are                               | Rejected, rank 9.                                                                                                                                                                                            |
| No model-driven sequencing                                | Rejected as a whole, rank 11. One part is kept: what is safe to launch is computed with no model.                                                                                                            |
| Keep both, split ownership strictly                       | Superseded. Three of its fixes are kept (`f1`).                                                                                                                                                              |
| One manager window; the epic playbook becomes a mode      | Adopted, with three changes the candidate did not have: one window per repo, started inside the repo; authority by identity instead of rulings; and decisions made by a fresh call instead of in the window. |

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

## 2. Size record

### What is deleted, and the net change in size (section 3.15 at `11a1589`)

Kept as a record only. The owner said "i'm not concerned about size", so
nothing in this design is argued from these numbers: they are not a
criterion, not a caveat on the recommendation, and not a reason for or
against any option.

Recounted from the files at `892877e` (source lines, tests apart), after
the review moved the headless executive from "deleted" to "reused".
Additions are estimates from comparable helpers in the repo, not
measurements. The last row was added with this revision.

|                                                                                                                                                                                                      | Deleted                                                                                                                                                                           | Added (estimate)                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Grants (`grant-cli`, `grant-target`, `manager-grants`)                                                                                                                                               | 776                                                                                                                                                                               | 0                                                                                                                                       |
| Rulings, handles, proposals                                                                                                                                                                          | 567                                                                                                                                                                               | 0                                                                                                                                       |
| Headless executive (`flow-exec-review` and eight modules, 2,673 lines): kept as the decision call. Only its grant gates, the `status`, `ruling` and `order` verbs and the wave reorder go            | about 150                                                                                                                                                                         | about 400, for the interview, gate, epic, new-pipeline and follow-up kinds and the standing records in the packet                       |
| Matchers for handles, proposals and `yes #N` in the owner-words module                                                                                                                               | about 100                                                                                                                                                                         | 0                                                                                                                                       |
| Sequencer loop, state, events and board (`plan`, `guard`, `observe`, `launch` are kept for `flow epic next`)                                                                                         | about 1,400                                                                                                                                                                       | about 120                                                                                                                               |
| Daily reminder, the manager's model-written checkpoint note, `flow epic run` and `flow epic grant` verb code, deny rules for the above                                                               | about 540                                                                                                                                                                         | 0                                                                                                                                       |
| Pre-send check, receive-side check, limits, mode, parked-pause rule, one-way path screen                                                                                                             | 0                                                                                                                                                                                 | about 500                                                                                                                               |
| Standing records, holds, escalations and their resume                                                                                                                                                | 0                                                                                                                                                                                 | about 200                                                                                                                               |
| Hold, release, the owner's one-reply release, the unavailable announcement, the record of open steps                                                                                                 | 0                                                                                                                                                                                 | about 350                                                                                                                               |
| Epic change helper                                                                                                                                                                                   | 0                                                                                                                                                                                 | about 250                                                                                                                               |
| Follow-up capture and ledger                                                                                                                                                                         | 0                                                                                                                                                                                 | about 350                                                                                                                               |
| Learnings helper                                                                                                                                                                                     | 0                                                                                                                                                                                 | about 200                                                                                                                               |
| The three fixes                                                                                                                                                                                      | 0                                                                                                                                                                                 | about 250                                                                                                                               |
| Added by the owner's second redirect: the decision-mode switch and kept packets, the re-ask, the exchange count, the thread record, the gate audit and send-back, the error types, the replay script | 0                                                                                                                                                                                 | about 400 to 600                                                                                                                        |
| **Source total**                                                                                                                                                                                     | **about 3,500**                                                                                                                                                                   | **about 2,700 to 3,600**                                                                                                                |
| Tests                                                                                                                                                                                                | about 3,800                                                                                                                                                                       | about 3,000                                                                                                                             |
| Skill text                                                                                                                                                                                           | `flow-epic-run` (23,239 characters) deleted; `flow-manage` and its two references (22,659), the pipeline's message reference (6,263) and the executive's prompt (7,270) rewritten | a small window skill, a decision prompt with one section per kind, and the pipeline's message reference: about 36,000 characters in all |

Net: between about 800 fewer source lines and about level, about 800 fewer
test lines before the new tests this revision adds, and roughly 23,000
fewer characters of supervisor skill text before the new decision-prompt
sections. The deletions are counted; the additions are estimates. Roles
above a pipeline go from three to one, commands from four (`flow manage`,
`flow epic run`, `flow epic manage`, `flow grant`) to one, and model
sessions the owner may have open per repo from two or more to one.

## 3. Review history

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

## 4. Today's three roles in detail

### What each role can do, cannot do, and why (section 3.1 at `11a1589`)

|                               | Global manager (`flow manage`)                                                                                                                                                                                                                                                                                        | Epic-run driver (`flow epic run <slug>`)                                                                                                                                            | Epic sequencer (`flow epic manage <slug>`)                                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| What it is                    | One Claude session for the whole machine, started outside any repo                                                                                                                                                                                                                                                    | One Claude session per epic, started in the epic's repo                                                                                                                             | A Bun process per epic; no model                                                       |
| How it wakes                  | A zero-token waiter (`flow-manager-wait`) exits when a watched pipeline changes                                                                                                                                                                                                                                       | Only when the owner types                                                                                                                                                           | Its own poll loop                                                                      |
| Can read                      | A short brief per pipeline through `flow-manager-ctl`; never diffs, never state files                                                                                                                                                                                                                                 | Anything in the repo: plans, diffs, PR bodies, the manifest                                                                                                                         | State files and GitHub PR status                                                       |
| Can do                        | Tell the owner what needs them; send `continue` to a pipeline idle after approval; draft an interview answer; write a ruling (the only session that can); trigger an executive plan review; launch an epic feature, but only through the sequencer or `flow epic launch` (no launch is among its 31 logged decisions) | Reconcile the manifest against GitHub and git; bind and launch features (with a context file); amend the manifest through a PR; sync the board; run the wave review before a launch | Launch the features that are safe to start; draw the board; notify once per pause; log |
| Forbidden                     | Merging, ticking Test Steps, cancelling, reading diffs, launching by any other route, running `flow grant`, sending anything but `RULING <id>` or `continue`                                                                                                                                                          | Looping or polling, sub-agents and forms, merging, overriding a gated verdict, hand-editing `run.json`, writing rulings (the whole `flow-manager-ctl` helper is denied)             | Any model call, repairing drift, writing `run.json` by hand, merging                   |
| Why those limits              | It must stay cheap and bounded, so authority lives in the owner's grant and the decision log, not in what the session says                                                                                                                                                                                            | A model-driven loop was built and deleted because the owner could not steer it; a session that reads PR text must not hold the ruling pen                                           | A sequencer that never calls a model cannot be talked into anything                    |
| Launch context                | none                                                                                                                                                                                                                                                                                                                  | `--context-file`, up to 16 KiB                                                                                                                                                      | none passed                                                                            |
| Model and effort for a launch | not involved                                                                                                                                                                                                                                                                                                          | per-launch flags                                                                                                                                                                    | the manifest's values, with overrides                                                  |
| Executive reorder             | not involved                                                                                                                                                                                                                                                                                                          | honoured                                                                                                                                                                            | ignored (`orderFrontier` returns its input)                                            |

Sources: `skills/pipeline/flow-manage/SKILL.md` and its two references,
`skills/pipeline/flow-epic-run/SKILL.md`, `bin/lib/manage.ts`,
`bin/lib/secret-deny-rules.ts` (`GRANT_DENY_RULES`), `bin/lib/epic.ts`,
`bin/lib/epic-manage-loop.ts`, `bin/lib/epic-manage-launch.ts`.

Rules all three share: never merge a feature PR, a `gated` PR is
escalate-only, never type into a pipeline pane, and a message from another
session is never the owner's consent.

### Why the roles and permissions were split (section 3.2 at `11a1589`)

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
  An _executive_ ruling carries a model's judgment (the executive approved,
  the manager relays it). An _owner_ ruling carries the owner's keystrokes: a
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

### Where two roles do the same thing (section 3.3 at `11a1589`)

| Duty                              | Who does it today                                                                                                                                                                            | Finding                                                                                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wave review after an epic merge   | Written in both the manager's decision table and the driver's launch-next step 0                                                                                                             | The only rule written twice. The helper skips a repeat, so the cost is duplicated text, not duplicated spend. It has never run in the field.       |
| Watching for changes              | Sequencer loop, manager waiter, and the driver's improvised waits                                                                                                                            | Three watchers, one of them unsupported. Only the sequencer's health shows in `flow ls`.                                                           |
| Telling the owner what needs them | Pipelines announce `gated`, `needs-human` and a browser retry themselves. Every other pause is announced only by a sequencer or the manager's waiter. All of it is opt-in (`FLOW_NOTIFY=1`). | Notifications are deduplicated through a shared log key. A plan pause in a pipeline with no sequencer and no manager scope is announced by nobody. |
| Moving an approved pipeline on    | The owner (`continue` or `/clear`); the manager (a peer `continue` after ten idle minutes)                                                                                                   | An executive approval and a relayed approval already skip this stop and continue in the same turn.                                                 |
| Launching an epic feature         | Sequencer and driver                                                                                                                                                                         | Model and effort reach both paths through the manifest. Free-text context reaches only the driver's.                                               |
| Carrying context to a pipeline    | Driver context files and peer messages; manager rulings                                                                                                                                      | A peer message is context only, so anything agreed that way has no durable home.                                                                   |
| Applying a change to the epic     | Driver's amend-manifest recipe; manager proposals (and the unbuilt follow-up routing)                                                                                                        | Overlap exists only in unfinished work.                                                                                                            |

The overlap in capability is small. The two sessions differ in depth and
reach: the manager is shallow, global and rule-bound; the driver is deep,
local to one repo and directed by the owner in conversation.

## 5. Cross-model review of `11a1589` (as recorded at `fb0ea92`)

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

## 6. The questions the owner settled in the fourth round (as put at `fb0ea92`)

The owner read the design at `fb0ea92`, replied at length, was given a
recommendation on each point, and said "take the recommendations". What
that settled is in `design.md`: auto-merge is respected (D5), the second
model advises (D14), the reset rule and the numbers (D4), the window runs
the routine wake (section 3.17), the decision record (D3), and Q30, Q27,
Q3 and Q1 as recommended. The questions as they stood before that reply:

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
- **Q42. One way of deciding is built, and nothing compares it with the other yet.** You accepted the fresh call "as long as the code is implmented in such a way that we can somewhat easily modify it" to the other option. The last draft shipped both readers, a key to switch and a replay of old pauses through both. Both reviewers would cut the second reader and the key; one would cut the replay and the other would keep it. **Recommended:** build one reader behind the packet-in, verdict-out contract, with a test that a stub's verdict takes the same path, so adding the window as a reader later touches nothing else; no mode key; no replay in `f2`; log every decision's size, cost, time and outcome from the first day and let the trial read it; take up a comparison only if the trial shows the fresh call missing conflicts between pipelines. [confidence: medium] [anchor: bin/lib/exec-review-plan.ts:379]
  - **Stakes:** both — your question about accuracy stays answered by published evidence and the trial's record, not by a measurement on flow; switching later is a small change, not a config edit.
- **Q29. The day's limit on decision calls.** Today it is $20 for the whole machine, set when the executive made one call per plan. With a debate expected, one contested pause can take five calls, up to $15 at the $3 limit per call. No decision call has reached a verdict in the field, so what one really costs is unknown. **Recommended:** $60 a day per repo as the default, with the cost of every call logged from the first day, and the number set again from the first week's record at about twice the busiest day seen — $60 is one call at the per-call limit for each of the 20 commitments the global limit allows, so the two limits cannot contradict each other on a normal day. [confidence: low] [anchor: bin/lib/manager-config.ts:15]
  - **Stakes:** user — too low and the orchestrator goes quiet in the afternoon and waits for you; too high and a debate that goes nowhere can spend up to that much a day in each repo before anything stops it.
- **Q3. How far do read-only production checks go?** Both reviewers would cut these; the owner asked for them in so many words, so they stay. **Recommended:** only commands the repo lists in a committed file (name, command, what healthy looks like): log tails, alert lists and plain HTTP reads of a health page; run after a merge the orchestrator released and when the owner asks, never on a timer; reading a production database only if the list names it with read-only credentials; anything not listed, and anything that writes, comes to the owner. [confidence: medium] [anchor: user: "i definitely want to allow it to do read-only prod checks"]
  - **Stakes:** both — a list too short makes the checks useless; no list lets a model decide what counts as read-only against production. Which commands go on econ-data's list is the owner's call when `f7` is planned.
- **Q1. The final command and flag.** The owner asked whether `--drive` is needed at all. **Recommended:** `flow manage "<what to drive>"` drives; there is no `--drive` flag; `--watch` is the one opt-in, and `flow manage --stop` stops it — a flag for the default is a second way to say the same thing, while watching without acting is a state the limits need anyway, so exposing it costs one flag. Inside the window, "just watch" and "start driving" do the same by talking. [confidence: medium] [anchor: user: "is there a reason to even have --drive?"]
  - **Stakes:** user — the alternative is no flag at all (always drive), which is simpler by one flag and loses the way to try it on a repo without it acting.
- **Q21. The gap between `f2` and `f4`.** In the first version a driven pipeline keeps its own auto-merge setting, so a PR with no unticked step still merges without the orchestrator's gate check, as today. **Recommended:** accept it for the first version rather than put merging into `f2`, and run the trial with both (Q26). [confidence: medium] [anchor: weighing: effort — `f2` is already the largest feature, and the gap is today's behaviour, not a new risk]
  - **Stakes:** user — until `f4` lands, "nothing merges unseen" is not yet true.

The three forks behind them, as weighed at `fb0ea92`:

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

## 7. Text moved out at the final review (as it stood at `44798d0`)

The final cross-model review asked that `design.md` not grow. These
passages were settled before that review and are kept here word for word;
`design.md` holds a shorter form of each.

### Fork 1: the trade-offs side by side, and what a wake costs

The trade-offs, side by side:

|                               | A fresh agent per judgment                                                           | The window as judge                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| What it knows                 | The packet and what it chooses to read. Nothing the owner said that was not recorded | Everything said and seen in the session, until a compaction         |
| Consistency                   | The same inputs and the same starting point every time                               | Depends on what else is in context and how long the session has run |
| Replay                        | A decision is a packet file and a verdict file                                       | Cannot be replayed                                                  |
| Independence                  | Does not inherit the window's earlier conclusions                                    | May lean on its own earlier calls                                   |
| After a clear or a compaction | Unaffected                                                                           | Loses whatever was not on disk                                      |
| Cost of one wake              | The whole packet, loaded from nothing                                                | Small while the cache is warm, large when it is not                 |
| Delay                         | A process start and a full read, up to the 8-minute limit                            | None                                                                |

Cost is conditional. With the cache prices in
`docs/token-spend-analysis.md:63` and illustrative sizes: a 300,000-token
window read back from the cache costs about a tenth of its size in input,
which is less than a 50,000-token packet loaded fresh, when the previous
wake was under an hour ago. When it was not, the window is written to the
cache again at twice the input price, about ten times the packet. Plan
approval to gate is about 68 minutes of medians, so a window that wakes
only at those two points misses the hour more often than not, and a window
in a busy repo that wakes every few minutes mostly hits it.

### Forks 2 to 7 as weighed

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
- **In `f4`.** Downstream: the first version is smaller; until `f4` no
  merge is taken over and no step is sent back. The trial waits for `f4`
  so that it covers both.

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
  carries a snapshot step, a second reader and a replay script, reads
  another repo's private records and spends on paid runs before the first
  version ships.
- **A record of every live decision.** Downstream: the helper keeps each
  decision's packet, verdict, cost, time and outcome, and the trial reads
  it.

Complementary in principle, since a replay could be added later. Ranking:
**the record now > the replay in `f2`**. The owner confirmed the record.
Two of the four recorded cases have lost their inputs, and the record
measures what a replay would not: whether a packet fits the per-call
limits, and what a call costs.

### Section 3.17: why there is no live conversation, and how a fact reaches the judge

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
it. No channel from the window to the packet is needed for that. Every
line the owner types is recorded and is in the next packet. A pipeline's
reply is on disk in its own words. Every file is one read away. So the
window holds nothing the judge cannot read.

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

A refusal made in ignorance is corrected by the next decision, made with
the fact on disk (Q40).

### Section 3.4: the field record in full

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

### Section 3.6: the three options that still matter

Eleven options were weighed over three drafts. The full text of each, with
its strongest case for and against, is in `design-history.md`. Three still
matter:

- **Option 8. One long-lived session per repo that reads, decides and
  sends.** One context that has seen everything, which then grows for days,
  is re-bought on any wake that misses the cache, and cannot be replayed.
- **Option 9. No window: a watcher with no model and one headless call per
  event.** The cheapest dispatcher, with no conversation: every steering
  act becomes a terminal command. The last review proposed it again; the
  owner kept the window, and the waiter may run the routine command later
  (section 3.17).
- **Option 11, chosen. A thin window the owner talks to, and a fresh model
  call for every judgment.** The window keeps the conversation; the
  judgment has the same starting point every time and can be replayed.

The other eight keep today's three roles in some form, or have pipelines
coordinate themselves. None of them decides on the owner's behalf with one
thing to talk to.

### Fork 1: the published evidence, source by source

What the published evidence says. None of it was measured on flow.

| Finding                                                                                                                                                                                 | Source                                                                                | Which way it points here                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| "Share context, and share full agent traces, not just individual messages"; conflicting decisions give bad results                                                                      | Cognition, "Don't Build Multi-Agents", 2025                                           | For one context. Against a fresh agent that is fed a summary                                                                              |
| Work that needs all agents to share one context, or has many dependencies between agents, is a poor fit for multi-agent systems                                                         | Anthropic, "How we built our multi-agent research system", 2025                       | For one context, where decisions depend on each other                                                                                     |
| A narrower class works: extra agents contribute judgment while writes stay single-threaded. A reviewer does better with a clean context; an adviser is given a fork of the full context | Cognition, "Multi-Agents: What's Actually Working", 2026                              | For this design's shape: the fresh agent judges and only the window sends. It also says a reviewer and an adviser want different contexts |
| Reliability falls as input grows, even on simple tasks, across 18 models                                                                                                                | Chroma, "Context Rot", 2025                                                           | Against a context that grows for days                                                                                                     |
| The same instructions spread over several turns score 39 percent lower on average than when given at once                                                                               | Laban et al., arXiv 2505.06120                                                        | Against a long conversation; for a packet stated once                                                                                     |
| Summarising a context to compact it is lossy                                                                                                                                            | arXiv 2605.23296, a paper on making compaction faster that states this as its premise | Against trusting a compacted window, and equally against a summarised packet                                                              |

Read together, the evidence does not favour "fresh" or "one context" as
such. It is against two specific things: a judge that is handed a summary,
and a context that grows without limit. This design answers the first by
never handing the judge a model-written summary: the judged document is
whole, its neighbours are verbatim extracts, and every file is one read
away. It answers the second by not judging in the window.

## 8. Cross-model review of `44798d0` (as recorded at `bc6da2f`)

Copied unchanged from `design.md` at commit `bc6da2f`, where it stood under
`## Decision analysis`. The review of `bc6da2f` that followed is recorded
in `design.md`.

The final review, of `44798d0`: Gemini 4 Carbon (Medium) and Claude Opus
5.5 (High), deep tier, each engaging all seven lenses (7/7). "Both" marks
a point the two raised independently. Every accepted point was applied in
the eighth revision (`9edf175`); V3 was accepted afterwards, in the ninth.

Accepted:

- **F1 (Gemini).** The orchestrator releases any covered PR whose auto-merge is off, whoever turned it off, and the owner's reply also works with every box ticked; an override from an owner line holds until the head changes (D5).
- **F2 (both).** The owner's merge reply gets its own grammar in the merge guard, owned by `f4`; `f3` and `f4` say what survives of the old matcher (D2, D5).
- **F3 (both).** The `merge` message and the send-back each get an entry and handling in the pipeline, and the gate contract is amended by name; the claim that an existing route would do is corrected (D5).
- **F4 (Opus).** The one-way path check and the evidence check move into the pipeline's gate check; the polling and the check after a merge are deleted (D5).
- **F5 (both).** An additive migration does not come to the owner. The owner then closed this as recommended and withdrew "start strict" (section 3.18, Q47).
- **F6 (Gemini).** The word screen matches command blocks and command spans only, drops the bare nouns, and loses the per-repo ignore file and the tally (section 3.18, Q41).
- **F7 (Opus).** A path a plan names is asked about once, at the gate (D5, section 3.18).
- **F8 (Gemini).** A declared deviation holds a covered PR at the gate for a fit check; an undeclared one on a PR on auto merges unseen, as today (D5).
- **F9 (both).** Judgments start detached and several run at once; the waiter logs a merge on auto without waking the window; the window's turns are stated as outside the daily limit (section 3.17, D4).
- **F10 (Gemini).** The second model reads only where the orchestrator judges fit and starts early where the source allows; `watch` and `blocking` are cut (D14).
- **F11 (both).** The record of the owner typing in a pipeline's window is cut (D4, Q44).
- **F12 (Gemini).** A hold is tagged as the orchestrator's, and a `gated` pipeline is held with no phase change (D6).
- **F13 (Gemini).** What a redirect costs the pipeline is stated, the freshness check is not weakened, and the prompt prefers one consolidated redirect (D3).
- **F14 (Gemini).** A sibling's tasks for any file both plans touch go into the packet whole (D3, Q43).
- **F15 (Opus).** Packet size is estimated before the first call; the turn-end hook records the pipeline's reply; `flow ls` and `flow manage` re-arm a dead waiter and a waiting pipeline writes that into its state; run cost is logged by who approved the plan (D2, D3, D5, Q17).
- **F16 (Gemini).** No model call when a pipeline first appears; its plan pause does that work (requirement 9).
- **F17 (Gemini).** A line typed by a hook resets no count; the existing filter is kept and tested (D4).
- **F18 (both).** Request vetting's case against gains the four points named.
- **V3 (both). Reset the committed-run count only on lines that are not questions.** Overridden at the reconciliation on the owner's earlier words. The owner then agreed with both reviewers, so it is accepted: a question does not reset the count, decided by a check with no model (D4, Q48).

Overridden:

- **V1 (Gemini). A deterministic dispatcher with a chat opened on demand.** The owner chose the window; F9 takes the parts that fix its named failures (Fork 10).
- **V2 (Opus). Judge at the edge.** The owner wants one agent outside the pipelines that challenges them, debates them and re-plans across them. Kept as the named alternative (Fork 10).
- **V4 (both). Cut read-only production checks.** Both raised it; the rationale is that the owner asked for them, and they run only from a committed list (D8).
- **V5 (Gemini). Fold `f3` into `f2`, merge `f5` and `f6` sooner, one window across repos, cut drafted flow issues from `f9`.** Each was decided by the owner or overridden in an earlier round for reasons that still hold.
- **V6 (Opus). A cheaper model for debate replies; `parkedAfterDays` as a constant.** The owner runs opus at high effort and asked for settings where they are reasonable; cost per call is logged from the first day.

## 9. Text moved out at the last review (as it stood at `bc6da2f`)

The last cross-model review also asked that `design.md` not grow. These
passages were settled before it and are kept here word for word;
`design.md` holds a shorter form of each.

### Section 3.17: no live conversation between the window and the fresh agent

There is no live conversation between the two, and the window cannot add
text to a packet. The owner asked about both. A conversation would draw on
the window's recall of a long session, which is the weakness the fresh
call exists to avoid; it could not be replayed; and flow has no channel
between a one-shot process and an interactive session. Nor is one needed:
every line the owner types is recorded and is in the next packet, a
pipeline's reply is on disk in its own words, and every file is one read
away. So the window holds nothing the judge cannot read (Q40; the full
argument is in `design-history.md`).

### Section 3.19: the gap a second model fills, and how large it is

**The gap, and how large it is.** The orchestrator's own judgments are a
Claude call judging plans and PRs that Claude pipelines wrote, and the fit
check at the gate is the one judgment with no read by another model in
front of it. One study found that an LLM evaluator "scores its own outputs
higher than others'" while human raters judged them equal (Panickssery et
al., arXiv 2404.13076); that is measured for a model judging its own
text, not for two models from one vendor. A second vendor's model is also
less independent than it sounds: "LLM-as-a-judge scores favor models
similar to the judge" and "model mistakes are becoming more similar with
increasing capabilities" (Goel et al., arXiv 2502.04313). So agreement
between the two is weaker evidence than it looks, which is why the read
is an input the judge weighs and not a vote.

Gemini alone never approves anything, no mechanical check, screen or
limit changes, and Gemini's text sits in the packet as untrusted input.
It reads at a gate where the orchestrator judges fit and nowhere else:
not on a PR that merges on auto, not at a gate where the call only
classifies open steps, not on a plan (which has its own review), not on
an exchange of a debate.

### Decision analysis: Forks 2 to 7

**Fork 2: delete the old machinery inside the feature that replaces it, or
in removal features of their own?**

- **All inside.** Downstream: `f2`'s one review covers the new decider and
  the removal of the old one together.
- **All at the end.** Downstream: dead code through five pipelines, and two
  deciders on disk until the last one.
- **Mixed.** Downstream: `f2` removes every caller of the old path, `f3`
  deletes the files nothing calls, and the sequencer loop and the driver
  skill go inside `f5` and `f6`, which reshape them.

Exclusive. Ranking: **mixed > all inside > all at the end**: one decider
from the day `f2` merges, and today's epic commands work until adoption
exists.

**Fork 3: epics as a mode and epic changes, one feature or two?**

- **One.** Downstream: a single large PR mixing launch mechanics with a new
  exception to "never merges".
- **Two.** Downstream: `f5` is usable alone (launch, notice, adopt), and
  `f6`'s self-merge rule gets its own review.

Exclusive. Ranking: **two > one**.

**Fork 4: does merging land in the first version?**

- **In `f2`.** Downstream: the first version changes the merge path before
  the owner has seen the orchestrator judge anything.
- **In `f4`.** Downstream: until `f4` nothing is released and no step is
  sent back, and the trial waits for `f4` so that it covers both.

Exclusive. Ranking: **`f4` > `f2`**.

**Fork 5: do the standing records keep a feature of their own (`f8`)?**

- **A lean `f8`.** Downstream: the first version decides without the
  owner's standing instructions, and one more pipeline runs.
- **Folded into `f2`.** Downstream: the packet reads them from the first
  day, and the context pause and status-line script are not built.

Exclusive. Ranking: **folded > a lean `f8`**.

**Fork 6: where does the audit of test steps live?**

- **In the pipeline's own review step only.** Downstream: no orchestrator
  feature changes, and a pipeline that mis-gates has nobody checking it.
- **A feature of its own, after `f4`.** Downstream: one more pipeline, and
  `f4` ships a gate that sends every unticked step to the owner.
- **Inside `f4`'s gate decision.** Downstream: `f4` carries the
  classification and the send-back, in the one place that reads the steps
  already.

The first and third are complementary: the audit catches a mis-gated step
now, and a type that keeps showing up is proposed as a fix to the skill at
its source (`f9`, D13). The second excludes the third. Ranking: **inside
`f4`, with the skill fix through `f9` > a feature of its own > the skill
only**.

**Fork 7: how is the fresh call checked against the owner's question?**

- **A replay of recorded pauses, as a task in `f2`.** Downstream: `f2`
  carries a snapshot step, a second reader and a replay script, and reads
  another repo's records before the first version ships.
- **A record of every live decision.** Downstream: the helper keeps each
  decision's packet, verdict, cost, time and outcome, and the trial reads
  it.

Complementary in principle, since a replay could be added later. Ranking:
**the record now > the replay in `f2`**. The owner confirmed the record;
it measures what a replay would not, whether a packet fits the per-call
limits and what a call costs.
