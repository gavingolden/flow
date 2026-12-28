# Epic design: one orchestrator per repo that drives pipelines on the owner's behalf

Epic `re-evaluate-supervisor-roles-sit`. Facts about today's roles and the
field record (sections 3.1 to 3.4) were read at commit `a56838c` and from
this machine's run records on 2026-12-03. The direction was set by the
owner's redirect on design PR #1104 (commit `892877e`): one orchestrator
per repo. Four cross-model reviews and five rounds with the owner followed
(`7ea595a`, `11a1589`, `fb0ea92`, `44798d0`, `9edf175`, `bc6da2f`, and the one after it).

**Amended 2026-12-28,** after `f1`, `f2` and `f2b` merged and the
orchestrator ran for five days on one repo. It adds six features (`f10` to
`f15`), splits `f7` into `f7` and `f7b`, and moves the follow-up ledger
ahead of the epic features. Section 3.20 gives the evidence, D15 to D20 the
decisions, section 3.16 the new order. No merged feature changes. "Owner
brief" is the new per-repo file for the owner; "the brief" alone still means
`.flow/product.md`.

The revision before it applied the last cross-model review, of `bc6da2f`, which
accepted defects only (`## Decision analysis`). What changed:

- **An approval with conditions leaves auto-merge on.** Each condition
  becomes a test step that the gate check requires (D5).
- **The owner's merge reply is held tighter.** Its token dies with its
  escalation, and a reply the grammar rejects is neither a merge nor a
  redirect (D5).
- **A helper, not the pipeline's model, records the evidence** for a step
  that was sent back (D5).
- **The owner's typing never stalls a judgment,** one wake covers a batch
  of verdicts, and plans in the same area are judged in turn (D3, 3.17).
- **Cut:** the early start of the second model's read (D14).

Facts were read again at each commit in that list. `design-history.md`,
beside this file, holds the superseded drafts, the earlier reviews, the
questions as they were put to the owner, the options weighed and the full
tables of today's roles. Nothing in it is needed to build a feature;
every decision that still holds is stated here.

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
   unattended run: 5 exchanges with one pipeline at one pause, and 30 runs
   committed since the owner last typed there anything but a question.
4. **It merges what it approves, and it audits the test steps.** A
   pipeline's auto-merge flag is respected: a clean PR on auto merges
   itself, as today. A PR waits at the gate when auto-merge is off (the
   pipeline was launched so, or the orchestrator turned it off on a named
   trigger), when it declares a deviation from its plan, when it changes a
   one-way file, or when a step is unticked. The pipeline's own gate check
   decides that, with no model. For the first two the orchestrator checks
   fit and releases the merge. A one-way file comes to the owner. What
   moves gate work off the owner is the audit: at a gate with an unticked
   step the decision classifies every such step. A step that truly needs
   the owner (a subjective judgment, an external resource, a one-way
   action) comes to the owner with the evidence. A step that could be
   automated goes back to the pipeline to run and tick with evidence. The
   orchestrator never ticks a step itself.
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
8. **A second model advises where the orchestrator judges fit.** Gemini
   reads the same packet, and the Claude judge weighs what it says. It
   cannot block, and one key turns it off.
9. **The owner reads one file and answers in a word.** Each repo has one
   living owner brief: what to do next, where, the pick and why. Every
   opinion reaches its pipeline, a mark in tmux says when a review is still
   running, and `ok` and a handle accepts a suggestion as it stands.

The first version that delivers the goal is `f2` then `f4`, built one after
the other: `f2` approves plans and answers questions, and `f4` is what
merges where a merge needs a second look. `f2` alone is usable and leaves
merging as it is today. The trial that decides whether to build the epic
features uses both (Q26). The rest is ordered in section 3.16.

## 2. Clarified requirements

Epic-level behaviour, in EARS form. Each names a check that can fail. Command
and helper names that do not exist today are proposals.

1. WHEN the owner runs `flow manage "<words>"` in a repo THE SYSTEM SHALL
   start one orchestrator window for that repo in drive mode and print which
   pipelines it covers and which need the owner; a second run for the same
   repo SHALL update the running one and never start another (launch fixture
   on the per-repo record).
2. WHEN nothing it covers has changed THE SYSTEM SHALL make no model call,
   the age of the waiter's last heartbeat SHALL show wherever pipelines are
   listed, and every `flow ls` and `flow manage` call SHALL re-arm a dead
   waiter (waiter fixture over an idle interval; `flow ls` fixture with a
   dead waiter).
3. WHEN a covered pipeline pauses for plan approval THE SYSTEM SHALL decide
   through the decision helper, with one fresh model call, over a packet
   file built from disk (the plan, the thread, the owner's standing
   instructions and latest typed lines, the charter and the brief in full;
   siblings and the epic design as verbatim extracts, with a sibling's
   tasks for any file both plans touch in whole and each full file one
   read away; no model-written summary); WHEN the mechanical
   checks pass (a current cross-model review by another model, a passing plan
   lint, no open question marked for the owner, no one-way command)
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
6. WHEN a covered pipeline's PR waits at the gate with auto-merge off,
   whoever turned it off, or for a declared deviation THE SYSTEM SHALL
   release it for merging when the decision approves, no test step is
   unticked, CI is green, no changed file is on the one-way list, the UI
   review is neither missing nor stale and no hold names it; WHEN a PR
   reaches the gate with a step unticked, whatever its auto-merge
   setting, THE SYSTEM SHALL classify each such step as needing the
   owner (a subjective judgment, an external resource or a one-way
   action) or as runnable, SHALL send each runnable step back to the
   pipeline, which SHALL run it in its worktree through a helper that
   records the command, its exit status and a hash of its output, tick
   only what passed and run its gate check again, and SHALL NOT tick any
   step itself; WHEN a step named in a send-back is ticked with no such
   record THE SYSTEM SHALL have the gate check return `gated`; WHEN a
   step needs the owner, the pipeline could not run a step sent back, or
   a one-way file changed it SHALL NOT release the PR and SHALL bring
   each open step, the evidence and a recommendation to the owner in one
   message; WHEN the owner replies in the orchestrator's window THE
   SYSTEM SHALL check the line by the merge guard's own grammar before
   anything is sent, and the guard SHALL accept it as the override, with
   any number of steps unticked including none, only when the line was
   typed after the escalation was shown, its leading clause opens with a
   listed word, it carries no question mark, negation or blocker word,
   and it names the PR's number when two or more escalations are open
   (from `f10`, also when the escalation was shown in chat only as a
   line); a line that fails SHALL be neither a merge nor a redirect, and
   an accepted override SHALL be bound to that escalation and the PR's
   head and SHALL lapse when the escalation closes or after 24 hours
   (release tests, including a pipeline launched with auto-merge off and
   refusals on one unticked step, a workflow file and a stale UI review;
   audit tests on a labelled subjective step and on a runnable one; one
   guard test per refusal, and one for no unticked step with auto-merge
   off).
7. WHEN an epic feature merges THE SYSTEM SHALL compute what is ready with no
   model call, checked against GitHub, launch it, and launch nothing while the
   run record disagrees with GitHub (the sequencer's existing drift fixtures,
   run against the one-pass command).
8. WHEN an epic's committed plan must change THE SYSTEM SHALL change it only
   through a PR that touches only that epic's files and has had the normal
   cross-model review, and SHALL merge that PR itself only when the review
   leaves nothing for the owner and no question about invented work is open
   (helper tests: a non-epic path refuses; an open question refuses).
9. WHEN a new pipeline appears in the repo THE SYSTEM SHALL list it in the
   status table with no model call, and SHALL report any dependency its
   plan implies on an epic's features or a sibling at its plan pause,
   before that plan is approved (wake fixture on a `new` event that makes
   no call; packet fixture at the plan pause).
10. WHEN a pipeline merges or its record is removed THE SYSTEM SHALL first
    record every loose end in the repo's follow-up ledger, and each entry
    SHALL end with exactly one outcome (capture tests at the merge step and at
    `flow done`).
11. WHEN the exchanges with one pipeline's agent at one pause reach the limit
    (default 5) THE SYSTEM SHALL send that pipeline nothing further at that
    pause, SHALL keep driving every other pipeline, and SHALL give the owner
    both positions in a few lines with a recommendation; WHEN the pipeline
    runs committed (a plan approval or a launch, counted once per pipeline)
    reach the limit (default 30), or the day's spend on decision calls
    reaches its limit (default $300 per repo) THE SYSTEM SHALL stop acting,
    keep watching and send one summary that states the count and the
    dollars it has committed; a pipeline's exchange count SHALL return to
    zero when that pipeline moves past the pause, or when the owner's
    message in the orchestrator's window names that pipeline or answers
    its escalation; the commitment count SHALL return to zero on a line
    the owner types in the orchestrator's window, unless a check with no
    model finds it a question (a question mark, or a listed first word);
    a line typed by a hook SHALL reset neither; the reset rule SHALL be
    one function with one test file; both counts and the day's spend
    SHALL show in one line wherever the orchestrator reports status; there
    SHALL be no limit on messages across pipelines (tests on that one
    function, including five exchanges with one pipeline while a second is
    still driven, a message about pipeline A that leaves pipeline B's
    count alone, and a question that leaves the commitment count alone).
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
    a test step, and never approve past a one-way command, or release or
    merge past a one-way file, except on a line the owner typed after that
    escalation was shown,
    identified by its id and checked in code for a question, a negation and
    the pipeline it names (existing lint anchors; guard tests).
17. THE SYSTEM SHALL read the two limits, the daily budget, the parked
    age, the second-model setting and the decision call's model and
    effort from keys in `~/.flow/config.json`,
    each with a documented default; every other number SHALL be a named
    constant (config reader tests).
18. WHEN the orchestrator first sees a pause that is already older than the
    limit (default 7 days) THE SYSTEM SHALL list it with a recommendation and
    SHALL NOT act on it until the owner says to (helper test on the age rule).
19. WHEN the orchestrator's waiter heartbeat is older than its limit, or the
    orchestrator was stopped THE SYSTEM SHALL have each covered pipeline
    waiting at the gate write that into its own state, announce itself
    once as gated, naming the orchestrator as unavailable, and show in
    `flow ls` as waiting on the owner whatever the notification setting,
    and SHALL leave its auto-merge setting as it is; a pipeline on auto
    SHALL merge as today whether or not the orchestrator is running (gate
    fixture with a stale heartbeat; stop fixture).
20. WHEN the status table is printed THE SYSTEM SHALL show how many of the
    orchestrator's approvals were later redirected or cancelled, derived from
    the decision log and pipeline state (status fixture).
21. WHEN a one-way word pattern matches inside a shell command block or a
    code span that begins with a command, in a plan's task contracts or
    test steps or in the changed lines of an epic's files THE SYSTEM SHALL
    stop the decision and log the pattern; WHEN it matches anywhere else
    THE SYSTEM SHALL log it and SHALL NOT stop; WHEN a plan names a path
    on the one-way list THE SYSTEM SHALL turn auto-merge off and log the
    path, and SHALL NOT stop the approval for it; WHEN a covered PR
    changes an infrastructure or workflow file, or a migration whose
    changed lines hold a destructive statement THE SYSTEM SHALL have the
    gate check return `gated` whatever the auto-merge setting, and an
    additive migration SHALL NOT stop it (fixtures: a prose mention, a
    command, a named path, an additive and a destructive migration).
22. THE SYSTEM SHALL make every judgment through one helper whose only
    interface to the judge is a packet file in and a verdict file out,
    checked by one schema, so that no code after the verdict depends on who
    wrote it (helper test: a verdict file written by a stub takes the same
    finish path).
23. THE SYSTEM SHALL never send an approval that no verdict gave, and no
    verdict SHALL pass a failed mechanical check; the window MAY hold a
    verdict and escalate, and SHALL have no way to put text into a packet
    except through records on disk; every packet SHALL include the lines
    the owner had typed when its call started, his typing SHALL never
    delay a judgment, and WHEN he has typed a line since THE SYSTEM SHALL
    send nothing from that verdict and SHALL queue the judgment again
    (helper tests: a hand-written approve refuses; a line typed during a
    call re-queues it).
24. WHEN a decision finds a pipeline error (a mis-gated step, a deviation
    the PR does not declare, an agreed condition missing from the PR, a
    claim with no evidence, an open question answered by a guess) THE
    SYSTEM SHALL redirect the pipeline when the fix is clear and reversible,
    raise it to the owner otherwise, and log the error with its type;
    "review learnings" SHALL group logged errors with the owner's
    corrections (decision-prompt lint anchor; log fixture).
25. WHEN the orchestrator judges fit at a gate and the second-model
    setting is `advisory` THE SYSTEM SHALL have a model from another
    vendor read the same packet, with an explicit timeout, and SHALL give
    that read to the first model's call as input to weigh; WHEN the read
    cannot be had THE SYSTEM SHALL decide on the first model alone and
    record a note; WHEN the gate call only classifies unticked steps on a
    PR on auto, or the setting is `off` THE SYSTEM SHALL start no read;
    the second read alone SHALL never approve anything (helper tests with
    a stubbed second reader, an unreachable one and an audit-only gate).
26. THE SYSTEM SHALL deny the orchestrator's window and every pipeline any
    write to the decision log, the decision folders, the thread record and
    the record of the owner's typed lines; only the helpers write them
    (settings fixture).
27. WHEN the orchestrator holds a running pipeline THE SYSTEM SHALL have
    that pipeline stop at its next pause without closing its PR or removing
    its worktree, tag the pause as held by the orchestrator so that no
    notification fires and listings do not show it as waiting on the
    owner, and continue from that point on a logged resume; a pipeline
    already at `gated` SHALL be held with no phase change (pipeline
    fixture; listing fixture).
28. FOR every decision THE SYSTEM SHALL keep on disk what it read (the
    packet file), the verdict, the reasons, the call's cost, the packet's
    size, the time to a verdict, whether a verdict came back, and later
    whether the decision was reversed; it SHALL estimate a packet's size
    before the first call and move the lowest-priority documents out to
    named files then (log fixture; size fixture).
29. WHEN a covered pipeline's plan is approved THE SYSTEM SHALL leave its
    auto-merge setting as it was launched unless a trigger applies, and
    SHALL turn auto-merge off with no model call, logging the reason, when
    the plan names a one-way path or, in an epic, when a feature that
    depends on it is running or a change to the epic's plan is pending;
    the plan decision MAY ask for an orchestrated merge and SHALL give a
    reason; an approval with conditions SHALL change no setting, and each
    condition SHALL become a test step in the PR; WHEN a covered PR
    declares anything other than none under `## Deviations from plan`, or
    lacks a test step for a recorded condition THE SYSTEM SHALL have the
    gate check return `gated` whatever the setting; WHEN a
    PR merges on auto THE SYSTEM SHALL make no decision call and SHALL NOT
    wake the window, and the waiter SHALL log one line for it; THE SYSTEM
    SHALL never turn a pipeline's auto-merge on: a release is a logged
    record that the gate check and the merge guard read (one fixture per
    trigger; a fixture with no trigger leaves the flag untouched).
30. WHEN a judgment is needed THE SYSTEM SHALL start it detached and
    return at once, SHALL run up to a fixed number of judgments at the
    same time but never two whose plans touch a common file or directory,
    and SHALL wake the window once for each batch of finished judgments,
    never by typing into its pane; the window SHALL stay free to talk
    while calls run (helper fixtures: fifteen pauses start the fixed
    number at once and queue the rest; two overlapping plans run in turn).
31. WHEN a wake is handled THE SYSTEM SHALL update one owner brief per repo,
    whose first section lists the owner's steps in order with where each
    runs, and SHALL print at most three lines of change and its path (render
    and stop-guard tests).
32. WHEN a judge returns an opinion THE SYSTEM SHALL send it to its
    pipeline even when the owner has to decide, SHALL go at most 3
    rounds at one pause (a round being one judge call, the last carrying
    the closing message, plus one call for a plan that message revised),
    and SHALL give the owner one summary (finish and round fixtures).
33. WHILE a judgment for a pipeline is queued or running THE SYSTEM SHALL
    mark that pipeline's tmux window as reviewing, and afterwards with the
    verdict until the pause ends (publisher tests).
34. WHEN the items waiting on the owner change THE SYSTEM SHALL review all
    live pipelines together at most once per interval, for the owner only
    (debounce fixture; no message prepared).
35. WHEN the owner types `ok` and a live handle THE SYSTEM SHALL send
    that suggestion's stored text unchanged with the owner's authority,
    and SHALL never merge, release, override or tick, or skip review or
    CI, by it (one fixture per refusal).
36. WHEN an epic design waits for approval THE SYSTEM SHALL give the owner a
    product-seat opinion on it and SHALL approve nothing (packet and note
    fixtures).

Before and after, from the owner's seat:

| Situation                                | Today                                                                                                                                                             | After this epic                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Starting supervision                     | Up to four things: `flow manage` (all repos, shallow), `flow epic run <slug>` and `flow epic manage <slug>` per epic, and `flow grant` typed in a plain terminal. | `flow manage "<what to drive>"`, once per repo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A plan waits for approval                | The owner reads it and approves in the pipeline's window. On 2026-12-04 eight plans were waiting, four of them for 20 days or more.                               | A fresh call per plan approves or redirects reversible plans from the product seat, with conditions that become test steps, once the mechanical checks pass. One-way doors, taste and anything it is not highly confident of arrive as one recommendation the owner can accept in a word. A plan that was already waiting more than 7 days when the orchestrator started is listed, not approved.                                                                                                                                              |
| A pipeline asks interview questions      | The owner answers, or accepts the pipeline's defaults.                                                                                                            | A fresh call weighs each default from the product seat, accepts the sound ones as they are, and answers what the charter and brief settle. Pure taste comes to the owner.                                                                                                                                                                                                                                                                                                                                                                      |
| A PR is ready, every step ticked         | It merges itself, unseen by any supervisor.                                                                                                                       | It still merges itself, at once, when its auto-merge flag is on, it declares no deviation and it changes no one-way file; the waiter logs one line. Otherwise it waits at the gate. Where auto-merge is off (the plan named a one-way path, an epic dependency is in play, the plan decision gave a reason, or you launched it so) or a deviation is declared, the orchestrator checks deviations and fit and releases the merge. A changed infrastructure or workflow file, or a destructive migration, comes to the owner.                   |
| A PR is ready, a step unticked           | It waits for the owner, who ticks the box or confirms an override in the pipeline's window. Often the step could have been run by the agent.                      | Each open step is classified. One that could be automated goes back to the pipeline, which runs it and ticks it with evidence. Only a step that truly needs the owner (a subjective judgment, an external resource, a one-way action) comes to the owner: one message with the step, the evidence and a recommendation, and one reply in the orchestrator's window releases it. The orchestrator ticks nothing.                                                                                                                                |
| A pipeline makes a mistake of process    | The owner finds it by reading the PR, or nobody does. In the field record an agreed condition was missing from a PR until the gate.                               | At every pause the decision looks for it: a mis-gated step, an undeclared deviation, a missing agreed condition, a claim with no evidence, a question answered by a guess. It redirects when the fix is clear and reversible, and tells the owner otherwise. Each one is logged by type, and "review learnings" shows which types keep coming back.                                                                                                                                                                                            |
| An epic's next feature                   | Launched by a sequencer window or by a driver step the owner asks for.                                                                                            | Launched by the orchestrator, from a command with no model that says what is safe to start.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| An epic has to change midway             | The owner works out the new order across several windows and opens an amend PR by hand. Amend PR #816 has been open since September.                              | The owner says it once, or the orchestrator notices. A reviewed PR changes the plan, siblings the change invalidates are held, and the owner gets the new order in three lines.                                                                                                                                                                                                                                                                                                                                                                |
| A new pipeline appears mid-epic          | Nothing relates it to the epic.                                                                                                                                   | It shows in the status table at once. Its plan pause reads the epic design and sibling plans, before any build spend, and reports any dependency.                                                                                                                                                                                                                                                                                                                                                                                              |
| After a merge                            | Unticked candidates and unfiled untracked items are deleted by `flow done`.                                                                                       | Every loose end is in one ledger per repo and gets one outcome: folded into the epic, bundled, filed, dropped with a reason, or escalated.                                                                                                                                                                                                                                                                                                                                                                                                     |
| The owner corrects something             | Lost unless the owner edits the charter by hand.                                                                                                                  | One entry in a durable log, used as guidance at once, and turned into a charter line or a drafted flow issue on the owner's yes.                                                                                                                                                                                                                                                                                                                                                                                                               |
| Nothing is happening                     | The manager's waiter costs nothing; a driver improvises waits that die with the session; a dead waiter goes unnoticed.                                            | Costs nothing. The waiter's heartbeat age shows in `flow ls`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| The supervisor stops or dies             | The manager's waiter died on 2026-12-01 and nothing reported it.                                                                                                  | `flow ls` shows the heartbeat's age, and any `flow ls` or `flow manage` call re-arms a dead waiter. PRs on auto merge as they always did. Each PR waiting at the gate for the orchestrator writes that into its state and announces itself as gated, naming the orchestrator as unavailable.                                                                                                                                                                                                                                                   |
| A long unattended run                    | No limit on a driver. A daily dollar limit on executive reviews.                                                                                                  | It may go back and forth with one pipeline 5 times at one pause; then only that pipeline waits, and the owner gets both positions in a few lines. It stops acting altogether after it has committed 30 pipeline runs (about $1,390 at the recorded median) or spent $300 on decision calls in a day, and sends one summary. Addressing a pipeline gives that pipeline a fresh count; a message in the orchestrator's window resets the 30, unless it is a question. Both counts and the day's spend show in one line with every status report. |
| Windows that need attention              | Each pipeline's window, a manager window, a driver window per epic, a sequencer window per epic.                                                                  | One orchestrator window per repo. A pipeline's window only when the owner chooses to go there.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Where an approval is typed               | The pipeline's window, or `yes #N` in the manager under a relay grant.                                                                                            | Nowhere, for reversible calls. In the orchestrator's window for escalations, including a PR with an unticked step or a one-way file: the merge guard checks the line by its own grammar, and when two escalations are open each is shown with its PR number and the reply must carry it ("merge #1120"; from `f10`, also for one that chat showed only as a line). The pipeline's window still works.                                                                                                                                          |
| After `/clear` or a compaction           | About 74,000 characters of history with standing instructions three times each (driver); a model-written note (manager).                                          | Nothing a decision depends on lives in the window. The owner's standing instructions, holds, typed lines and open escalations are on disk, word for word, and every decision reads them from there.                                                                                                                                                                                                                                                                                                                                            |
| Changing how it decides                  | Not possible.                                                                                                                                                     | One way is built: a fresh agent per judgment. The judge is behind a file contract (a packet in, a verdict out), so letting the window judge instead means adding one reader and changing nothing else.                                                                                                                                                                                                                                                                                                                                         |
| Who checks the supervisor's own judgment | Nobody. A plan has a review by another model; an approval or a release decided by Claude has none.                                                                | At each gate where the orchestrator judges fit, Gemini reads the same packet and the Claude judge weighs what it says. It cannot block. One key turns it off.                                                                                                                                                                                                                                                                                                                                                                                  |

**Lost:** rulings that a pipeline verifies itself, and `flow grant` (a pipeline will now act on any logged message that carries its repo's orchestrator name); the rule that no supervisor causes a merge; the rule that an unticked step waits untouched until the owner acts (a decision made outside the pipeline now reads each open step and may send one back to be run; it can add to what gets run and ticked with evidence, and never tick or remove a step itself); the executive review at the pipeline's own pause under a grant (its packet, checks and judge are kept and called by the orchestrator instead), the executive's fixed limit of four challenge rounds (now 5 exchanges per pause, a config key) and the executive's reorder of a launch wave; the sequencer window and its live board; `flow epic run`, `flow epic manage` and the per-epic driver window; `yes #N` handles and manager proposals; the daily reminder; the stop after every plan approval (an approval the owner types in a pipeline's window stops for a fresh context only when it asks for one; an approval from the orchestrator never does, because no session can clear itself and the orchestrator does not type into a pipeline's pane, so that pipeline builds on its planning context); automatic merging for a covered PR whose auto-merge the orchestrator turned off, that declares a deviation, or that changes an infrastructure or workflow file or carries a destructive migration (each waits for a wake and a decision call, or for the owner; every other PR merges as today); the rule that `gated` is terminal for the pipeline's own session (a logged send-back or release from its orchestrator now makes it run named steps or check the gate again, D5); the rule that a form in the pipeline's own window is the only way to merge past an unticked step (the owner's reply in the orchestrator's window also counts, when the merge guard's own grammar accepts that line; the conscious confirmation moves from a form to parsed text); and one manager across all repos (one window per repo in this version).

## 3. High-level design

### 3.1 What each role can do, cannot do, and why

Three roles sit above a pipeline today. The full table of what each can
read, do and is forbidden, with sources, is in `design-history.md`.

|                | Global manager (`flow manage`)                                                | Epic-run driver (`flow epic run <slug>`)                                             | Epic sequencer (`flow epic manage <slug>`) |
| -------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------ |
| What it is     | One Claude session for the whole machine                                      | One Claude session per epic                                                          | A Bun process per epic; no model           |
| How it wakes   | A zero-token waiter exits when a watched pipeline changes                     | Only when the owner types                                                            | Its own poll loop                          |
| What it may do | Tell the owner what needs them, send `continue`, write a ruling under a grant | Read anything in the repo, launch a feature with context, amend the manifest by hand | Launch what is safe, stop at drift         |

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
  hook, the record and the deny. The matcher is rewritten (D2, D5).

### 3.3 Where two roles do the same thing

The overlap in capability is small: the wave review is written in two
places, three things watch for changes, and two things can launch a
feature. The manager is shallow, global and rule-bound; the driver is
deep, local to one repo and directed in conversation. The table is in
`design-history.md`.

### 3.4 What the field records show

The full record is in `design-history.md`. What the design rests on:

**Manager, flow repo, 2026-11-13 to 2026-12-01** (its decision log, 83
lines). 31 logged decisions: 9 said a new pipeline needed nothing, 9
reported a merge, 9 asked the owner to approve a plan, and the rest were
two `continue` messages, a summary and a draft never sent. 0 rulings
written and 0 executive reviews triggered: the flow repo never had a
grant, and the owner never typed `yes #N`. 17 daily reminders, while the
four flow plans it listed stayed unapproved for 19 to 20 days. Its waiter
has not run since 2026-12-01, and nothing reported that.

**Sequencer, same period:** launched three features on its own, logged two
merges, and never halted on unexplained drift. **Executive:** one plan
review attempted (econ-data, 2026-11-30), skipped on a failed
precondition. No approvals and no wave reviews anywhere.

**Driver, econ-data epic, 2026-11-17 to 2026-12-03** (its checkpoint history):

- It compared two sibling plans and found three real conflicts: a new state
  one plan added to a list the other treated as closed, a link one kept and
  the other deleted, and both editing the same handler files.
- It agreed four conditions with a paused pipeline by peer message. The
  owner approved in the pipeline window, the conditions were not in the
  plan, and the PR was built without them. The driver found one missing
  from the code at the gate.
- With a grant live for the epic, its call to the ruling helper was
  denied, as designed. Counting the 2026-10-26 refusal in 3.2, the owner
  has twice tried to pass an answer through a driver.
- Its rendered history was 74,274 characters, with eight standing
  instructions three times each, word for word: a repeated standing item
  gets one id, but every occurrence is listed as active
  (`bin/lib/checkpoint-decisions.ts`).
- On 2026-12-03 `flow ls --all` listed six econ-data pipelines outside the
  epic, one of them in `needs-human` for three days.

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

### 3.6 Options

Eleven options were weighed over three drafts. The full text of each, with
its strongest case for and against, is in `design-history.md`. Three still
matter, and they are the branches of Fork 1: Option 8, one long-lived
session per repo that reads, decides and sends; Option 9, no window, a
watcher with no model and one headless call per event, which the last two
reviews each proposed again in some form; and Option 11, chosen, a thin
window the owner talks to and a fresh model call for every judgment. The
other eight keep today's three roles in some form, or have pipelines
coordinate themselves. None of them decides on the owner's behalf with one
thing to talk to.

### 3.7 Ranking

**11 > 8 > 9 > 3 > 2 then 7 > 2 then 6 > 10 > 2 alone > 1 > 4 > 5,** against
G1 to G6 of section 3.5. Option 11 leads 8 because a judgment made from a
packet does not drift with the window and can be replayed; it leads 9
because the owner asked for one thing to talk to in plain words. Fork 1
has the published evidence, and the judge sits behind a file contract so
that the other reader can be added if the record says so (D3). The table
and the reasoning for every rank are in `design-history.md`.

### 3.8 The request's candidate list

Each candidate in the original request has an outcome, recorded in
`design-history.md`. The one adopted is "one manager window; the epic
playbook becomes a mode", with three changes: one window per repo,
authority by identity instead of rulings, and judgments made by a fresh
call instead of in the window.

### 3.9 How the owner uses it

**What you type, in total.**

| Moment                                                        | You type                                                                                                                                                                                                                                              | Where                                                                                          |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Start                                                         | `flow manage "<what to drive>"`                                                                                                                                                                                                                       | a terminal in the repo (or add `--repo <name>` from anywhere)                                  |
| Try it without it acting                                      | `flow manage --watch "<what to watch>"`                                                                                                                                                                                                               | a terminal                                                                                     |
| Change what it covers                                         | "also cover pipeline X", "drive the reports epic too"                                                                                                                                                                                                 | the orchestrator's window                                                                      |
| It lists plans that were already waiting a week or more       | "drive these", or name the ones to leave                                                                                                                                                                                                              | the orchestrator's window                                                                      |
| It escalates                                                  | "yes", or a redirect in your own words. From `f10`, name the pipeline or the PR as well ("ok reports-page", or `merge #<PR>` at the gate), because chat shows only one line of the question                                                           | the orchestrator's window                                                                      |
| A PR has a step only you can judge, or changes a one-way file | "merge it, I checked the chart" (or tick the box on the PR and say "done"). When two PRs are waiting on you, each is shown with its number and you give it: "merge #1120". From `f10`, give it even for the only one, when chat showed it as one line | the orchestrator's window                                                                      |
| It has gone back and forth 5 times with one pipeline          | "yes" to its recommendation, or your own decision                                                                                                                                                                                                     | the orchestrator's window                                                                      |
| An epic must change                                           | "add X to the epic before f4", "drop f6"                                                                                                                                                                                                              | the orchestrator's window                                                                      |
| Something should hold from now on                             | "wait on B until I have tested A"                                                                                                                                                                                                                     | the orchestrator's window; it is stored word for word                                          |
| You disagree with something it did                            | say so; it undoes what can be undone and logs the correction                                                                                                                                                                                          | the orchestrator's window                                                                      |
| Review what it has learned                                    | "review learnings"                                                                                                                                                                                                                                    | the orchestrator's window                                                                      |
| Ask what it is doing                                          | "what's running?" It answers with the status, both counts and the day's spend. A question does not reset the count of committed runs                                                                                                                  | the orchestrator's window                                                                      |
| It stopped after committing 30 runs                           | "continue", or anything that is not a question; its stop message says so                                                                                                                                                                              | the orchestrator's window                                                                      |
| You want to see a PR before it merges                         | "hold X until I have looked"                                                                                                                                                                                                                          | the orchestrator's window; it turns auto-merge off for X and does not release it until you say |
| Look at it                                                    | `flow attach manager-<repo>`                                                                                                                                                                                                                          | a terminal                                                                                     |
| You want to know what to do next                              | nothing; open the owner brief, whose path ends every wake report                                                                                                                                                                                      | any editor                                                                                     |
| The owner brief shows a suggestion you agree with             | `ok s7`, the handle it shows                                                                                                                                                                                                                          | the orchestrator's window                                                                      |
| Stop                                                          | `flow manage --stop`                                                                                                                                                                                                                                  | a terminal                                                                                     |

**Groups of pipelines, and what each costs you.**

| What you want driven                       | What you type                                                  | Limits                                                                                                                                                                                                                                                                                        |
| ------------------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A few standalone pipelines                 | `flow manage "drive the open pipelines"` in the repo           | A clean PR merges itself, as today. One that waits at the gate is checked there and released, or comes to you. Pauses already older than 7 days are listed first and need your word.                                                                                                          |
| An issue sweep, 15 pipelines at once       | The same                                                       | 15 plan approvals are 15 of the 30 commitments, so one sweep runs through. Several plans are judged at the same time, not one after another, and you can talk to the window meanwhile. Each pipeline has its own 5 exchanges at each pause. The day's decision calls count towards $300 (D4). |
| Pipelines that are related but not an epic | The same, plus "X and Y touch the same screens" if you know it | Their plans are compared at each plan pause. It finds overlaps it can read in plans, not ones hidden in code.                                                                                                                                                                                 |
| One epic                                   | "drive epic `<slug>`"                                          | Starting an approved epic needs your word once, because it commits several pipeline runs.                                                                                                                                                                                                     |
| An epic plus ad hoc work in the same repo  | Nothing more; a repo scope covers new pipelines                | Each new pipeline's plan is checked against the epic at its plan pause.                                                                                                                                                                                                                       |
| Several epics in one repo                  | The same window                                                | Each decision is made from its own packet, so more epics do not load the window. They do share the limit of 30 runs committed.                                                                                                                                                                |
| Several repos                              | One `flow manage` per repo                                     | Each window sees only its repo. A dependency across repos is yours to tell it about.                                                                                                                                                                                                          |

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
  Orch->>Call: start the judgment for that pause, detached - the window stays free to talk
  Call->>Call: mechanical checks, then one model call over the packet - charter, brief, your standing instructions and latest lines, the plan in full, sibling plans as extracts
  Call-->>Watch: the verdict file lands
  Watch->>Orch: exits - one wake for every verdict that landed together, with the messages to send
  alt approve or redirect, reversible, high confidence
    Orch->>Pipe: the prepared message - approve, with conditions 1 and 2
    Pipe->>Pipe: each condition becomes a test step in the PR - auto-merge stays as it was
  else one-way door, pure taste, not confident, or a limit reached
    Orch->>You: one recommendation you can accept in a word
    You->>Orch: "yes", or a redirect in your own words
    Orch->>Pipe: message carrying your line word for word
  end
  Orch->>Watch: re-arm, idle again

  Pipe->>GH: implement, verify, CI, review
  alt auto-merge on, every step ticked, CI green, no deviation declared, no one-way file
    Pipe->>GH: the pipeline merges its own PR, as today
    Pipe-->>Watch: merged
    Watch->>Watch: logs one line - the window is not woken
  else auto-merge off, a declared deviation, a one-way file, or a step unticked
    Pipe-->>Watch: gated - the pipeline's own gate check stopped it
    Watch->>Orch: wake
    Orch->>Call: start the judgment for the gate
    Call->>GH: unticked steps, CI and changed files, with no model
    Note over Call: Where it judges fit, Gemini reads the packet too. The Claude call weighs what it says.
    Call->>Call: one model call over each open step and, at a fit gate, deviations and fit
    Call-->>Orch: verdict file
    alt it approves, every step ticked, CI green, no one-way file
      Orch->>Pipe: message - merge (the release is a logged record)
      Pipe->>GH: the pipeline runs its gate check again and merges its own PR
    else an open step could be automated
      Orch->>Pipe: message - run steps 2 and 4 and tick each with evidence
      Pipe->>GH: the pipeline runs them through the evidence helper, ticks what passed, and checks the gate again
    else a step truly needs you, or an infrastructure file or a destructive migration changed
      Orch->>You: each open step, the evidence, its recommendation
      You->>Orch: "merge #1120, I checked the chart" (from f10 the number is needed)
      Orch->>Pipe: message - merge, naming your line by its id
      Pipe->>GH: the merge guard checks that line by its grammar, then the pipeline merges its own PR
    end
  end
  Orch->>Orch: after any merge, collect loose ends into the follow-up ledger
```

**One wake.** Dashed boxes are where it stops for you.

```mermaid
flowchart TD
  W["Waiter exits: something needs the window.<br/>A merge on auto it logs itself, with no wake."] --> R["For each changed pipeline: read its phase,<br/>then start its judgment, detached. Several run at once,<br/>plans in the same area in turn."]
  R --> K{"What happened?"}
  K -->|"a released PR merged,<br/>or nothing to do"| L["One log line, no decision call.<br/>After a merge: collect its loose ends."]
  K -->|"a pause already more than 7 days old"| OLD(["List it with a recommendation.<br/>Wait for your word."]):::you
  K -->|"new pipeline in the repo"| N["Listed in the status table, no decision call.<br/>Its plan pause checks it against the epic and its siblings."]
  K -->|"plan pause"| P["Mechanical checks, then one fresh call over:<br/>charter, brief, your standing instructions,<br/>the plan, sibling plans, the epic design"]
  K -->|"interview or clarification"| Q{"Fresh call: do the charter and brief settle it?"}
  K -->|"gated: auto-merge off, a declared deviation,<br/>a one-way file, or a step unticked"| G["Unticked steps, CI and changed files checked with no model.<br/>Where it judges fit, Gemini reads the packet too. Then one fresh call<br/>over each open step and, at a fit gate, deviations, journal and review results"]
  K -->|"an epic feature merged"| E["flow epic next: what is ready, no model.<br/>Launch it with context."]
  P --> D{"Checks pass, it approves,<br/>and it is highly confident?"}
  D -->|"yes"| A["Send the prepared approve or redirect.<br/>Logged with why and undo.<br/>If a merge trigger applies, auto-merge is turned off, with the reason."]
  D -->|"no"| ESC(["Escalate to you: one recommendation"]):::you
  Q -->|"yes"| A2["Answer. A sound default is accepted as it is.<br/>A technically biased one is challenged."]
  Q -->|"needs a code fact"| ASK["Ask the pipeline. Answer on the next wake."]
  Q -->|"pure taste"| ESC
  G --> M{"What does the gate need?"}
  M -->|"it approves, every step ticked,<br/>CI green, no one-way file"| MG["Log the release and send merge.<br/>The pipeline checks its gate again and merges its own PR."]
  M -->|"an open step could be automated"| SB["Send it back: the pipeline runs it through<br/>the evidence helper and ticks what passed"]
  M -->|"a step truly needs you,<br/>a one-way file, or no approval"| ESC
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
  C -->|"30 runs committed,<br/>or the day's decision spend"| PG(["Stop acting, keep watching,<br/>send you one summary"]):::you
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
  New-->>Orch: X reaches its plan pause - the packet holds the epic design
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

**Where it stops for you.** A plan or an epic change that would run a
one-way command. A PR that changes an infrastructure or workflow file, or
carries a destructive migration. A plan that fails a mechanical check a
redirect cannot fix. A question of pure taste that neither the charter nor
the brief settles. Any decision it is not highly confident of. A test step
that truly needs you (a subjective judgment, an external resource, a
one-way action), or one the pipeline was sent back to run and could not. A
PR you told it to hold, or whose UI review did not run or went stale. A
pipeline error whose fix is not clear and reversible. A plan that was
already waiting more than 7 days when it started. A review question on an
epic change, or work it invented. Starting an approved epic. A production
write. Five exchanges with one pipeline at one pause, which stops only
that pipeline. Thirty runs committed, which stops everything it does
until you type "continue" or anything else that is not a question. $300
of decision calls in one day, which stops it until the next day or until
you raise the limit.

### 3.10 Every constraint that remains, why, and what it costs

| Constraint                                                                                                                                                                                                                         | Why it exists                                                                                                                                                                                                                                                                                                                                                                                       | What it costs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One-way doors come to the owner: production writes, deploys, spend, anything irreversible                                                                                                                                          | A wrong call cannot be undone with a revert                                                                                                                                                                                                                                                                                                                                                         | Two screens with no model find them. A word list (`ONE_WAY_ACTION_PATTERNS`) runs over the commands a plan will run: shell command blocks and code spans that begin with a command, in its task contracts and test steps. A match anywhere else is logged and stops nothing, and the bare nouns (`billing`, `purchase`, `subscription`) leave the list. A step that runs `gh pr merge`, even to check that it is refused, still comes to the owner at the plan pause, every time: there is no per-repo ignore list. A path list runs in the pipeline's own gate check over the files a PR changes. Infrastructure and workflow files stay strict. A migration stops only when its changed lines hold a destructive statement, so an additive one merges as it does today, which the owner settled (Q47). Infrastructure and workflow files are the one place this design is stricter than today, where such a PR merges on auto, and the owner can drop it. A migration that rewrites data without one of those statements is not caught. Of econ-data's last 40 merged PRs (sampled 2026-11-07), 5 applied a migration on merge and 11 applied Terraform or monitoring changes, so up to 11 in 40 PRs there will come to the owner at the gate for an infrastructure file, plus any destructive migration. A path a plan names is asked about once, at the gate: at the plan pause it only turns auto-merge off. Every hit is logged with the pattern or path behind it. Section 3.18 walks five PRs through them. |
| It sends messages; it never types keystrokes into a pipeline's pane                                                                                                                                                                | Keystrokes land in whatever the pane is doing at that moment; a message arrives as a turn the pipeline can weigh                                                                                                                                                                                                                                                                                    | It cannot clear a pipeline's context or answer a form in a pipeline's window. This is why merging works by releasing a hold. The rule is about pipeline panes: flow's own hook already types a resume line into the orchestrator's own window after a clear.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| It never ticks a test step                                                                                                                                                                                                         | The merge guard exists because a supervisor once relabelled unticked functional checks and merged a broken feature                                                                                                                                                                                                                                                                                  | A step is ticked only by the pipeline that ran it, with evidence, and the gate check returns `gated` again for a sent-back step ticked with no record from the helper that ran it. A step that truly needs the owner comes to the owner, with the evidence attached, and one reply releases the PR (D5).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| The second model advises and cannot block, and alone it never approves anything (D14)                                                                                                                                              | Plans and PRs already get a read by another model; a gate where the orchestrator judges fit is the one judgment with none in front of it. The verdict stays the first model's, so the confidence bar is not weakened                                                                                                                                                                                | One read per fit gate on the owner's subscription quota, and a wait for it before the Claude call (minutes; logged). When agy is down the gate is decided on Claude alone, with a note. The charter and the owner's standing instructions go to Google with each of those packets; the owner was told and accepted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| At the gate every unticked step is classified; a runnable one goes back to the pipeline, and a step labelled as a subjective sign-off or an owner decision is never sent back                                                      | Flow's own rule says a step whose only unmet preconditions are local and reversible is runnable, not manual (`references/output-style.md:154`), and pipelines break it often enough that the owner named it. The labels exist because an agent must not tick a judgment of taste                                                                                                                    | One more round at the gate for each PR with a runnable step: the pipeline runs the named steps in its worktree and checks its gate again. This amends the pipeline's rule that `gated` is terminal (D5). If the classification is wrong in the cautious direction the owner sees a step an agent could have run; in the other direction the pipeline replies that it cannot run it, and it comes to the owner anyway.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| At every pause the decision looks for pipeline errors of product and process, redirects when the fix is clear and reversible, and raises the rest                                                                                  | The owner: the manager should be "aware of the possibility of pipelines making errors". The field record has one: an agreed condition missing from a PR until the gate                                                                                                                                                                                                                              | Part of the same decision call, so no extra call. A wrong "error" costs the pipeline one exchange to rebut. Each one is logged with its type (D13).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Every judgment goes through one helper: a packet file in, a verdict file out, read by a fresh agent                                                                                                                                | A days-long context costs more on a wake that misses the cache and may decide worse as it grows; a decision made from a file can be replayed. The owner accepted the fresh call provided the other option stays easy to reach, and the file contract is what keeps it so                                                                                                                            | One headless call per judgment, limited to $3 each today and by a daily limit; each reply in a debate is a new call that reloads the packet. The window's own turns on a wake are not decision calls and are outside that limit and every other; the trial reads what they cost (section 3.16). A redirect that changes a reviewed decision costs the pipeline a re-plan and a fresh cross-model review before it can be approved (D3). What the owner says in conversation counts in a decision once it is on disk, which the record of typed lines does without the window having to do anything.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| The window cannot turn a refusal into an approval, and cannot add text to a packet. It may always hold a verdict or escalate                                                                                                       | An approval that comes from the window's recall of a long conversation cannot be replayed. With the owner's typed lines in every packet and files one read away, the window holds nothing the judge cannot read                                                                                                                                                                                     | To add a fact, it goes on disk as a standing instruction or a line the owner types, and the next decision reads it. A decision the fresh agent cannot settle comes to the owner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Mechanical checks run before any approval: a current cross-model review by another model, a passing plan lint, file references that resolve, no open question marked for the owner, a recommendation of Proceed, no one-way action | They exist already (`checkPlanPreconditions`), cost no tokens, and mean no plan is approved on one model family's say-so                                                                                                                                                                                                                                                                            | A plan that fails one is redirected to fix it or comes to the owner. A repo with no cross-model reviewer available gets no orchestrator approvals at all (Q13).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Every message passes one check before it leaves: in scope, not in watch mode, stamped with the pause it answers, the body the helper prepared for a logged decision, under the limits                                              | Each line answers one failure a reviewer found: a stale approval landing on a new plan, a watch-only session acting, a window that rewords a verdict                                                                                                                                                                                                                                                | About 150 lines (estimate) and no tokens. A refused message costs one more turn.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| The pipeline checks the stamp and the decision log again when the message arrives                                                                                                                                                  | The sender cannot see a pause that changes while a message is in flight, and a message nobody logged did not pass the check                                                                                                                                                                                                                                                                         | About 40 lines (estimate); one helper call per message.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Every decision is logged with its reason and how to undo it, and only the helper writes the log                                                                                                                                    | The owner reviews a day's decisions in minutes and can reverse one. A pipeline trusts a message because its decision is in the log, and the window reads untrusted text on every wake                                                                                                                                                                                                               | The helper writes the undo line for each kind of message; the model does not. The window's and the pipelines' settings deny writes to the log, the decision folders, the thread record and the record of typed lines, as `bin/lib/secret-deny-rules.ts` does for today's manager files. A guard, not a proof.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 5 exchanges with one pipeline's agent at one pause                                                                                                                                                                                 | The owner expects it to "go back and forth with agents to discuss and debate things and redirect", and wants that bounded per pipeline "so that it doesn't go on infinitely". A pipeline has about four pauses, so 5 per pause is about the owner's 20 across its life                                                                                                                              | At the limit only that pipeline stops being messaged. The owner gets both positions in a few lines and answers once. Every other pipeline is still driven.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 30 pipeline runs committed since the owner last typed something other than a question in the orchestrator's window, and $300 a day per repo on decision calls                                                                      | A limit per pipeline does not bound money: each plan approval or launch commits a pipeline run with a recorded median cost of $46.42, so 30 of them is about $1,390 of work. The dollar limit is a backstop against a runaway, not a budget                                                                                                                                                         | A long unattended run stops and waits. Gate releases, answers and holds do not count, so a healthy nine-feature epic (9 commitments) or a sweep of 15 pipelines does not stall. There is no limit on messages across pipelines. A line the owner types in the orchestrator's window resets the 30 unless it is a question, which a check with no model decides; one pipeline's 5 resets when the owner addresses that pipeline or it moves past the pause. The rule is one function, so it is cheap to change (D4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A pause already older than 7 days when the orchestrator first sees it needs the owner's word                                                                                                                                       | Old pauses are often parked on purpose: of the four flow plans waiting about 20 days, section 3.11 recommends dropping two                                                                                                                                                                                                                                                                          | One line per parked pipeline in the first status table; "drive these" clears it (Q28).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Anything past a limit needs a line the owner typed after the escalation was shown: a wider scope, watch to drive, a one-way approval, a release past an unticked step, starting an epic                                            | Text read from a PR or a plan must not be able to widen what the session may do, and the merge guard records a supervisor that cited a stale "merge" instruction given earlier for another purpose                                                                                                                                                                                                  | One typed reply. The helper passes the line by its id. For a merge the owner must release, the merge guard checks the line by its own grammar: typed after the escalation, a listed opening word, no question mark, no negation or blocker word anywhere, and the PR's number when two or more escalations are open. The token is bound to that escalation and the PR's head and dies after 24 hours. A line that fails is neither a merge nor a redirect (D5).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| It turns auto-merge off only where it should orchestrate the merge, never turns it on, and can release any covered PR whose auto-merge is off                                                                                      | The owner: a pipeline launched with auto-merge on "should probably merge it just like normal... it should respect that flag", changing merge behaviour "should be a matter of ensuring that the manager actually passes the flag to disable auto merge", and "i'm ok with auto-merge being disabled for the pipelines but I want to ensure that the orchestrator is able to merge when it approves" | A PR on auto that declares no deviation gets no fit check: one that passes its tests but fits the product badly, or deviates without saying so, merges unseen, as today. A PR that waits for the orchestrator waits for a wake and a decision call, and if the orchestrator stops or its waiter dies it announces itself as gated and waits for the owner. The triggers are a fixed list, so risk the list does not name is caught only when the plan decision gives a reason. To keep a pipeline to himself the owner holds it or leaves it out of scope (D5).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| The epic's committed plan changes only through a reviewed PR; the orchestrator merges it only when it touches the epic's files alone, the review leaves nothing for the owner, and no question about invented work is open         | The manifest's descriptions become pipeline prompts, so an unreviewed edit is unreviewed work                                                                                                                                                                                                                                                                                                       | Minutes and one review per change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| What is safe to launch is computed with no model, against GitHub                                                                                                                                                                   | The deleted loop launched from a run file that had drifted                                                                                                                                                                                                                                                                                                                                          | None beyond today's sequencer code, kept as one command.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| It judges at the product level; at the gate the decision call may read changed files, and it does not review code                                                                                                                  | The owner wants the view the pipeline lacks                                                                                                                                                                                                                                                                                                                                                         | It can miss a defect only visible in code. The pipeline's own review covers that.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Pure taste comes to the owner                                                                                                                                                                                                      | Nothing written down settles it                                                                                                                                                                                                                                                                                                                                                                     | One interruption.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Production checks: read-only, and only commands the repo declares                                                                                                                                                                  | "Read-only" cannot be told from a command's text                                                                                                                                                                                                                                                                                                                                                    | One committed list per repo; each entry says how long after the merge it runs (D8).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| One repo per window                                                                                                                                                                                                                | Every epic and issue helper resolves the repo from where it runs                                                                                                                                                                                                                                                                                                                                    | One window per repo; no view across repos. State is keyed by repo and decisions are made per packet, so one window across repos later is a wider scope, not a redesign.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Learning changes skill text and the charter only, after the owner's yes                                                                                                                                                            | Changes to flow's machinery would be "an endless series of changes" the owner cannot vet                                                                                                                                                                                                                                                                                                            | A learning waits until it is reviewed; until then it is guidance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| No sub-agents and no forms in the orchestrator                                                                                                                                                                                     | Unchanged from today's manager. The decision call is a Bash helper around `flow-claude-headless`, the route the executive uses today                                                                                                                                                                                                                                                                | None.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

**Constraints removed, and what each removal risks.**

- **Verified rulings and grants.** Risk: any session on this machine started
  under the orchestrator's name could move a pipeline. And said plainly:
  what stood at a one-way door was a grant the owner typed in a terminal;
  what stands there now is a word list, a path list and a model's judgment.
  Accepted by the owner: one user, one machine. The pipeline's check that
  the decision is in the log restores part of the old protection for a few
  lines. The first sign of misuse would be a decision-log line the owner did
  not expect.
- **No supervisor merges.** Risk: for the PRs that wait for it, the
  orchestrator's release is what lets the merge happen, so a wrong fit
  check lands a bad fit. Undo is a revert. The merge guard still re-derives
  every condition at the moment of the merge. The pipeline's rule that a
  `gated` verdict is terminal
  (`skills/pipeline/flow-pipeline/references/phases/step-09-gate.md:63` to
  `:79`) is amended by name: a current, logged send-back or release from
  its orchestrator makes it run named steps or check the gate again. It
  still classifies nothing and merges only through the guard.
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

| Item                                                                                              | State on 2026-12-04                            | Recommendation                                               | Reason                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `f7-merge-grant` (epic `re-design-epic-manager-agent`)                                            | Plan pending review for 20 days, no PR         | **Drop**                                                     | It adds a merge grant and a merge ruling. Both mechanisms are deleted here, and its goal is met by `f4`: the orchestrator merges what it approves, with no grant. |
| `f6-followup-routing` (same epic)                                                                 | Plan pending review for 20 days, no PR         | **Fold into this epic as `f7-followups`; drop the pipeline** | Its capture-before-delete part is `f7`'s first half. Its inbox, proposals and `yes` handles are built on machinery this epic deletes.                             |
| Epic `re-design-epic-manager-agent` as a whole                                                    | 7 of 9 merged; its sequencer window is running | **Close once the owner has dropped the two above**           | Its remaining work is superseded, and its sequencer goes with `f5`.                                                                                               |
| `build-tough-flow-specific-eval`                                                                  | Plan pending review for 21 days, no epic       | **Keep, outside this epic**                                  | It evaluates Google-plan models on plan review. Unrelated to the roles. Refresh the plan on approval.                                                             |
| `make-every-google-plan-model`                                                                    | Plan pending review for 21 days, no epic       | **Keep, outside this epic**                                  | Model and timeout settings for Gemini steps. The review of epic changes in `f6` uses those settings as they stand.                                                |
| Epic `modernize-flow-s-supervisor-architecture` f7, f8                                            | 6 of 8 merged; f7 never launched, f8 blocked   | **Decide separately; a good first use of `f6`**              | They concern the review stage, not the roles above a pipeline. Once `f6` lands the owner can tell the orchestrator to drop or reshape them in one reviewed PR.    |
| Amend PR #816                                                                                     | Open since 2026-09-09                          | **Close**                                                    | It points f7 and f8 at issues #810 and #811, both closed. It is also the evidence that hand-merged amend PRs stall.                                               |
| Issue #1096 (waiter tests time out under load)                                                    | Open                                           | **Fold into `f2`**                                           | `f2` builds on the same waiter.                                                                                                                                   |
| Issues #1028, #1029 (`flow epic bind` leaves the board row and the epic tag wrong)                | Open                                           | **Fold into `f5`**                                           | Attaching a pipeline to a node without a PR is core to `f5`.                                                                                                      |
| Issue #1007 (the executive's spend comment promises a per-plan cap the code does not enforce)     | Open                                           | **Fold into `f2`**                                           | The executive is kept as the decision call, so the cap is live code again. `f2` makes it the per-pause exchange limit and corrects the comment.                   |
| Issue #1058 (delegated UI sign-off)                                                               | Open, parked                                   | **Stay parked**                                              | It depends on a grant class that `f3` deletes; Q2 is where it would return.                                                                                       |
| Issue #1006 (product brief longer than the cap every reader applies)                              | Open                                           | **Keep; `f2` puts the brief in the packet whole**            | The decision call's perspective depends on the full brief, and the packet clips it at 4,000 characters today.                                                     |
| Brief ignores plan candidates (`bin/lib/manager-brief.ts` looks for a heading plans do not write) | Unfiled                                        | **Fix in `f2`**                                              | The brief is what the window reads on every wake.                                                                                                                 |

All four of the flow plans that had waited about 20 days are in this table,
and two of them are recommended for dropping. That is why a pause older than
7 days is listed, not approved, when the orchestrator starts.

Candidate follow-ups raised by the reviews and not taken into this epic:

- Typed interface contracts between sibling features, enforced by the plan
  lint, so sibling conflicts are caught before a pause.
- One window across several repos. State is keyed by repo and decisions
  are made per packet, so widening is a wider scope, not a redesign.
- Restarting the orchestrator's window automatically when it grows. Not
  needed for correctness, since no decision depends on the window.
- Letting the orchestrator tick a test step it verified itself (Q2), after
  the record `f4` keeps.
- Comparing a fresh call with the window as judge on the same decisions,
  if the trial's record shows the fresh call missing conflicts between
  pipelines. The file contract means it needs one more reader.
- A digest of what merged on auto, with a veto window.
- Detecting a pipeline error that keeps recurring and proposing a skill
  change automatically. Premature before any error has been logged.
- Restarting an approved pipeline in a fresh context. Each run's cost is
  logged by who approved its plan, so a rise shows without anyone asking
  (Q17).
- Narrowing the one-way screens per repo from the log of hits. A committed
  ignore list and a two-week tally were cut by the last review.
- Having each pipeline call the judge at its own pause (judge at the
  edge): the named alternative if the trial shows messages between
  sessions failing (Fork 10).
- A count of releases that were later reverted, beside the count of
  approvals later reversed. It needs a search for revert commits that no
  helper does today.
- Deciding every pending pause in one or two batched rounds a day.
- A local HTML view of the owner brief, with a click to copy a reply. The
  owner chose a plain file first.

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
- **The four epics mid-run today** are adopted this way or finished
  under today's commands; either works. **This epic is the first
  adoption:** its features are launched by hand, at most two at a time
  (Q52), so that no sequencer starts `f5` the moment `f4` merges (Q26),
  and it moves to the orchestrator when `f5` lands.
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
kept, because watching without acting is the state the limits already need;
it is the dry run. `flow manage --stop` stops it. Scope changes by talking
to it, and so does the mode: "just watch" and "start driving". The owner
confirmed this. Consequences: several repos means several
windows; widening to one window later is the same skill with a wider scope.

**D2. A pipeline acts on the orchestrator's messages because of who sent
them; the helper writes them, and one check runs before a message leaves.**
Context: in 18 days no grant was typed for flow and no ruling was written,
and grants and rulings cost about 1,340 lines. Decision: typed messages
(`approve`, `redirect`, `answer`, `ask`, `merge`, `cancel`, `note`; `f5`
adds `hold` and `resume`, D6), each carrying the decision's id, a stamp of
the pause it answers, a reason and an undo line. An `ask` is a question or
a reply in a debate: it expects the pipeline's answer and moves nothing by
itself. The pipeline's side of an exchange is written to disk by its
turn-end hook, which already receives the turn's last message
(`bin/flow-stop-guard.ts:91`), so the thread does not depend on the
pipeline remembering a helper call, and the next decision reads the
pipeline's own words and not the window's account of them (Q33). The
decision helper prepares the message from the verdict and writes its undo
line; the window sends it, as today: `SendMessage` to the pipeline's
slug, arriving as a user turn marked as a cross-session message
(`skills/pipeline/flow-pipeline/references/manager-messages.md:5` to
`:7`). Flow adds no queue and no retry. Delivery to a pipeline in
mid-turn is Claude Code's and is not verified here; `f5` measures it
(Q39), and the stamp check on receipt catches a pause that moved
meanwhile. The existing send guard becomes the one check: target in
scope; not in watch mode; stamp equals the target's current phase and the
time it entered it; the body is the one prepared for a logged decision;
no owner line newer than the packet's (D3); limits not reached.

A message that carries the owner's own answer holds the owner's line
word for word, copied by the helper from the record of what the owner
typed and never written by the model. It is allowed only for an
escalation that was shown before the line was typed and is still open.
Which escalation a line answers is decided in code. Today's matcher
cannot do it: it accepts only the exact `yes #N`
(`bin/lib/manager-owner-words.ts:84`), `#N` there is a handle and not a
PR number (`:58`), and it imports the handle and proposal modules that
`f3` deletes (`:9`, `:11`). So `f2` keeps two things from that file, the
reader of typed lines (`readOwnerWords`, `:16`) and the whole-token name
test (`names`, `:45`), and writes a small rule beside them. A line that
names a pipeline or a PR number answers that one. A line that names none
is accepted only when exactly one escalation is open; with two or more
open, each is shown with its PR number. A line with a question mark
answers nothing. Whether a line allows a merge is a stricter question,
and the merge guard answers it with its own grammar (`f4`, D5). From
`f10`, a line that names none answers nothing when the escalation was
shown in chat only as one line, and at the gate the merge line then
needs `#<PR>` (D15). `f14` adds one more form of owner message: the
judge's exact text, accepted by an owner line that is only `ok` and its
handle (D19).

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

1. _Prepare._ Run the mechanical checks. Build the packet from disk, with
   the owner's lines as they stand when the call starts, and write it to
   a file kept with the decision (today it is written to a scratch folder
   and deleted). The owner's typing never holds a judgment up.
2. _Judge._ One call through `flow-claude-headless` with read-only tools
   and today's per-call limits ($3, 25 turns, 8 minutes). It reads the
   packet file and writes the verdict file.
3. _Finish._ Check the verdict file against one schema, apply the bar (an
   approve stands only at high confidence, on a reversible change, with a
   file reference that resolves), log the decision, and prepare the message
   with its stamp and undo line. If the owner has typed since the packet
   was built, the pre-send check refuses the message and the judgment is
   queued again with the new line in it.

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

| In the packet                                                                                                                                                                                                        | How                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The document being judged: the plan with its cross-model review, or the interview questions with the pipeline's defaults, or the PR's description, deviations, test steps, journal, review results and changed paths | In full                                                                                                                                                                                                                                                                                                            |
| The thread with that pipeline at that pause, every message and every reply                                                                                                                                           | In full, word for word                                                                                                                                                                                                                                                                                             |
| The owner's standing instructions and holds, and the lines the owner typed since the last decision                                                                                                                   | In full, word for word                                                                                                                                                                                                                                                                                             |
| The charter (`## Deciding on my behalf` in `~/.flow/product.md`) and the repo's `.flow/product.md`                                                                                                                   | In full                                                                                                                                                                                                                                                                                                            |
| Each sibling pipeline's plan                                                                                                                                                                                         | Whole, while the packet's size allows, for a sibling whose tasks touch a file or a directory the target's tasks touch. Otherwise its goal, its scope boundary, the paths its tasks touch and its decisions, copied verbatim, with its tasks for anything shared in whole. The full file is named and one read away |
| The epic design                                                                                                                                                                                                      | The sections that bear on the target feature, copied verbatim. The full file is named and one read away                                                                                                                                                                                                            |
| The decision log                                                                                                                                                                                                     | The entries about this pipeline and its siblings, with full reasons. The file is one read away                                                                                                                                                                                                                     |

Nothing in a packet is a summary a model wrote. Every extract is a
verbatim copy of named parts of a document, chosen by code, and the packet
says which parts and where the rest is, as today's packet already does for
the plan (`bin/lib/exec-review-packet.ts:248`). That is what the owner's
"nothing summarised" means here: the judge never reads a paraphrase, and
it can open anything. Untrusted text sits inside marked sections.

Extracts must not hide the conflicts the field record shows. All three
were in implementation detail, not in a goal or a scope section (section
3.4). So overlap is found with no model from the two task lists, and a
shared directory counts as well as a shared file. An overlapping
sibling's plan goes in whole while the size allows; past that, its tasks
for what is shared go in whole and the prompt tells the judge to open
the full plan. Documents that do not change between exchanges come
first and the thread last, so a debate's later packets differ only at
the end. The helper estimates a packet's size before the first call and
moves the lowest-priority documents out to named files then, so no call
is spent finding out that it is too large; a call that still returns no
verdict is escalated. Watch mode builds packets and logs their sizes, so
the number exists before anything is driven.

The verdict is one of: approve, redirect with numbered points, answer, ask
the pipeline, or escalate. `checkPlanPreconditions` runs before the call on
every approval. At an interview the decision weighs every default, accepts
a sound one in the same answer, asks the pipeline for a code fact, and
brings pure taste to the owner. (Features launched from an epic skip the
interview today, so that applies to standalone pipelines and to
clarification pauses.) The call's model and effort are the window's
(`models.manager`, `efforts.manager`; opus and high by default) unless set
apart. A reply in a debate is logged as one, and the model for those
replies is revisited from what they cost in the trial (Q26).

What a redirect costs the pipeline. An approval needs a cross-model review
that matches the final plan (`bin/lib/exec-review-preconditions.ts:139`),
and this design does not weaken that. A redirect that changes the plan's
goal line, decision analysis, cut list or request vetting sends the
pipeline through its plan step again, where the review fires once more on
the revised plan
(`skills/pipeline/flow-pipeline/references/phases/step-03-plan.md:280` to
`:287`): one re-plan and one review, bounded at 15 minutes a reviewer,
before the plan can be approved. A redirect that changes none of the four
fires no review. So the decision prompt tells the judge to put everything
it wants changed into one redirect with numbered points.

The decision record. The owner confirmed it: every decision is kept on
disk with what it read (the packet file), the verdict, the reasons, the
cost, the time taken, whether a verdict came back, and later whether it
was reversed. A stop made by a screen is marked apart from an escalation
the judge chose, so the trial does not read screen noise as judgment. It
is also the measurement: no decision call has reached a verdict in the
field, and the trial reads the record (Q26). There is no replay of old
pauses; comparing the two readers is a candidate follow-up (section
3.11).

Consequences: a decision can be replayed from its packet; no diff-summary
helper; the window's skill is small, because the judgment lives in the
decision prompt; and a fresh call cannot disturb the pipeline it reads
about, because `flow-claude-headless` never passes `FLOW_SLUG` or
`TMUX_PANE` to its child (`bin/lib/claude-headless.ts:49`) and the stop
guard finds a pipeline from `FLOW_SLUG` alone (`bin/flow-stop-guard.ts:5`).
How the window and the fresh agent interact is section 3.17.

**D4. Two limits and a backstop, as the owner settled them.** Context:
nothing bounds a driver today. The owner's limit is on conversations: "it
should have at most 20 back and forth conversations with any given agent
before requiring my input and pausing", with "maybe 20 is too high". The
owner runs up to 15 pipelines at once in an issue sweep, is "not too
concerned about enforcing a dollar cap", and asked that the reset rule be
"easy to change or modify" later. Decision:

- _Per pipeline, per pause: 5 exchanges_ (`manager.maxExchangesPerPause`).
  An exchange is one message the orchestrator sends to that pipeline's
  agent and the reply it gets. A pause is one decision point in a
  pipeline's life: the first questions, the plan interview, plan approval,
  the gate. A pipeline has about four, so 5 at each is about the owner's 20
  across its life. At the limit nothing more is sent to that pipeline at
  that pause, the fifth call is told it is the last and must state both
  positions, and the owner gets them in a few lines with a recommendation.
  Every other pipeline is still driven.
- _Global: 30 pipeline runs committed_ (`manager.maxCommitments`): a plan
  approval or a launch, once per pipeline. This is the limit on money,
  which a per-pipeline limit does not give: 30 commitments is about $1,390
  at the recorded median of $46.42 a run. At this limit it stops acting,
  keeps watching and sends one summary with the count, the dollars
  committed, the day's decision spend and what to type to go on. Gate
  releases, answers and holds do not count.
- _A backstop on decision calls: $300 a day per repo_
  (`manager.dailyBudgetUsd`). It is exact, because every headless call
  reports its cost, and it is there to stop a runaway, not to ration a
  normal day: $300 is 100 calls at the $3 ceiling per call. Today's default
  is $20 (`bin/lib/manager-config.ts:15`), set when the executive made one
  call per plan. At the limit the orchestrator stops acting until the next
  day or until the owner raises the key. The window's own turns on a wake
  are not decision calls and are outside it. What a call really costs is
  unknown until `f2` logs it; the default is set again from the first
  week's record.
- _No limit on messages across pipelines._ It would stall a busy repo for
  no gain.
- _What resets them._ A pipeline's exchange count returns to zero when
  that pipeline moves past the pause, or when the owner's message in the
  orchestrator's window names that pipeline or answers its escalation. A
  message about pipeline A does not give pipeline B five more rounds; the
  owner names B. The count of committed runs returns to zero on a line
  the owner types in the orchestrator's window, unless it is a question.
  Both counts and the day's spend show in one line in every status report.
- _What a question is._ A line that holds a question mark, or whose first
  word is on a short fixed list (what, why, how, which, who, when, where,
  is, are, did, does, can, show, status, list). A script decides, never a
  model: this check bounds spend, so it must give the same answer every
  time and cost nothing. It fails safe: a line misread as a question does
  not reset, the stop message says what to type, and "continue" resets it.
- _The reset rule is one function._ It takes a count and an event and
  says whether the count resets, and it has one test file. The pre-send
  check and the status line call it and nothing else decides a reset, so
  changing the policy or the word list later is a change to that function.
- _An issue sweep of 15 pipelines._ Fifteen plan approvals are half of
  the 30, so one sweep runs through; a second, with only questions typed
  in between, stops at the thirtieth with one summary. Up to four
  judgments run at once and each pipeline has its own 5 exchanges, so one
  contested plan does not slow the other 14. At three or four pauses a
  pipeline and one or two calls a pause, the sweep is 45 to 120 calls: at
  most $135 to $360 at the $3 ceiling.

Three facts from the source. The hook that records the owner's typed
lines leaves out flow's own seeds, including the resume line typed after
a clear (`bin/flow-manager-owner-words.ts:11` to `:13`), so a hook's line
resets nothing; `f2` keeps and tests that filter. A question-mark test
exists (`bin/lib/manager-owner-words.ts:98`) inside the `yes #N` matcher
that `f3` deletes, so `f2` writes it again. And nothing records what the
owner types in a pipeline's own window, nor is that built (Q44).

Where the counts live: nowhere new. Both are derived from the repo's
decision log and the record of what the owner typed, the way the
executive's challenge round is derived today
(`bin/lib/exec-review-record.ts:37`). The per-pause count is keyed by
pipeline and decision point, not by the time the pipeline entered its
phase: a redirect at plan approval sends the pipeline back to planning,
and it re-enters the pause with a new entry time
(`bin/lib/state.ts:1246`), so a count keyed on that time would never bind
(Q31). It replaces the executive's fixed four challenge rounds
(`bin/lib/exec-review-envelope.ts:56`). Consequences: one contested
pipeline cannot stop the rest; the owner's number is honoured per agent;
and money is bounded by the count that actually commits it.

**D5. A pipeline's auto-merge flag is respected, the gate check decides
what waits, the orchestrator merges what it approves, and it audits the
test steps.** Context: the owner requires that it can merge; the merge
guard refuses any unticked step and must keep doing so. On the flag the
owner said: "if a pipeline is launched with auto merge enabled, then the
pipeline itself should probably merge it just like normal. I don't want to
modify that behavior, and it should respect that flag", and a change to
merge behaviour "should be a matter of ensuring that the manager actually
passes the flag to disable auto merge". On pipelines with it off: "i'm ok
with auto-merge being disabled for the pipelines but I want to ensure that
the orchestrator is able to merge when it approves." And: "often pipeline
PRs have unticked boxes that could very well be automated and should be
driven by the agent, not by me." Decision: a PR reaches its merge in one
of two ways.

1. _On auto, the default._ The flag stays as the pipeline was launched.
   With every step ticked, CI green and neither finding below, the
   pipeline merges itself, as today: no decision call, no fit check, no
   wait, and no dependence on the orchestrator being alive.
2. _Through the orchestrator._ The PR stops at `gated`, the orchestrator
   checks fit, and it releases the merge when it approves.

Auto-merge is off because the pipeline was launched so, or because the
orchestrator turned it off, with no judgment and before the gate, when:

- the plan names a path on the one-way list. The plan is not stopped for
  it: the owner is asked once, at the gate, and only if a one-way file did
  change;
- the pipeline is an epic feature that another running feature depends
  on, or a change to its epic's plan is pending (D6);
- the plan-approval decision asks for it, which needs a reason, or the
  owner does ("hold X until I have looked").

The orchestrator never turns the flag on. Whoever turned it off, it runs
the fit check and releases the merge. To keep a pipeline to himself the
owner holds it or leaves it out of scope.

An approval with conditions is not a trigger. The judge is told to settle
its concerns as numbered conditions, so most approvals carry some, and a
trigger would make "respect the flag" the exception. A helper appends
the conditions to the plan, word for word and each with an id, the
pipeline renders each as a test step in the PR, and the gate check
requires those steps. The flag is not touched.

The gate check finds the rest. It is the pipeline's own
(`bin/flow-gate-decide.ts`), and it already has the PR, the branch's
changed files and the flag (`:132`, `:336`). For a pipeline an
orchestrator covers it also returns `gated`, whatever the flag, when:

- a changed file is on the one-way list: an infrastructure or workflow
  file, or a migration whose changed lines hold a destructive statement
  (section 3.18). This comes to the owner;
- the PR's `## Deviations from plan` says anything other than none. The
  orchestrator checks this and releases it;
- a step named in a send-back is ticked with no record from the helper
  that ran it;
- the test steps lack one for a recorded condition, matched by its id.
  The orchestrator sends the pipeline back to add it. A condition step
  that is there and unticked gates as any unticked step.

Because the check runs inside the pipeline's gate step, there is no poll
of PR files, no check after a merge and no gap between them, and a
send-back needs no switching of the flag. A pipeline no orchestrator
covers gates exactly as today. A PR with an unticked step never merges on
auto, as today, so the audit sees every such PR. A deviation the PR does
not declare, on a PR on auto, merges unseen, as today.

The release. For a covered pipeline at `gated` with every step ticked,
green CI, no one-way file and no hold, one decision call judges deviations
and fit, the agreed conditions among them. On an approve, a release
command with no model writes a release record for that PR and its head
into the pipeline's state and prepares the `merge` message. The gate
check and the merge guard read the record: with a release for the
current head, "auto-merge off" and "a declared deviation" no longer stop
the merge. It clears nothing else. The guard refuses today when
`autoMerge` is false and no override token is fresh
(`bin/flow-merge-guard.ts:469` to `:471`); `f4` makes the release record
the second thing that clears that one refusal. The command first reads
the gate verdict's UI review. If that review did not run, or is stale
because a later commit changed a rendered file (a send-back's fix can),
the guard counts it as an open item with no box to tick (`:173` to
`:181`): the PR comes to the owner with the reason, and no `merge` is
sent that the guard would refuse.

The audit. At a gate with an unticked step, a check with no model reads
the steps, CI and the changed files, and one decision call classifies each
unticked step:

- _It needs the owner:_ a subjective judgment, an external or production
  resource, a one-way action. A step labelled `SUBJECTIVE:` or `DECISION:`,
  and an `After merge:` item, is always in this class, decided with no
  model, because an agent "must never relabel" a check to change a merge
  outcome
  (`skills/pipeline/flow-pr-review/references/manual-test-rubric.md:74`).
  If the decision thinks a label is wrong it tells the owner and leaves
  the step.
- _It is runnable:_ its only unmet preconditions are local and reversible,
  which flow's own rule calls runnable, not manual
  (`references/output-style.md:154`). It goes back to the pipeline in one
  message that names the steps. A step the pipeline cannot run comes back
  with the reason and is then the owner's.

The owner accepted that reach. At a gate reached on auto with only a step
unticked the call does the audit and nothing else, and once the steps are
ticked the pipeline merges itself.

Two messages, each with its own entry in the pipeline's message
reference, and an amended contract. The last draft said a sent-back step
could use the route a "run the remaining tests" request takes at `gated`.
That was wrong: the route runs only `Browser:` items (lines 52 and 109 of
`skills/pipeline/flow-pipeline/references/phases/step-09-gate.md`). The
same file says a `gated` verdict is terminal and that the pipeline does
not reclassify its unticked steps (lines 63 to 79), and a pipeline told
"merge" while its gate check still says `gated` raises its own
confirmation form (lines 128 to 138), in a window nobody is watching. So
`f4` builds:

- _The send-back,_ a feedback round at `gated`. The pipeline runs each
  named step in its worktree through a helper, which runs the command
  and records it, its exit status and a hash of its output. The model
  writes none of that and the gate check accepts no other evidence: a
  step ticked on a model's say-so is what the guard was built against
  (`bin/flow-merge-guard.ts:5` to `:14`). The pipeline ticks only what
  passed and runs its gate check again. A `Browser:` step still open at
  `gated` was already re-driven once (line 52) and is not sent back; it
  comes to the owner.
- _The `merge` message._ The pipeline runs its gate check again and
  merges on its result, through the guard. It never raises the form.
- _The contract._ The terminal-`gated` paragraph, and its twin in
  `references/auto-merge-rubric.md`, name these two as the only things
  besides the owner that move a `gated` PR, pinned by a lint anchor. The
  pipeline still classifies nothing: a send-back can only add to what is
  run.

The orchestrator never ticks a step, and it has no command that edits a
PR's checkboxes.

When the owner is needed, the owner gets one message and answers once, in
the orchestrator's window. Whether that line allows a merge is checked in
code, not read by a model: a pipeline deciding whether a carried line
means "merge" is the failure the guard was built to close
(`bin/flow-merge-guard.ts:5`). The guard's record mode gains one way in
besides the form: the id of an owner line. `f4` owns a new, tested grammar
for it inside the guard:

- the line was typed after the escalation was shown;
- its leading clause opens with a word from an explicit list (merge, yes,
  ship). Intent is read from that clause only: nothing after it is an
  instruction to anyone;
- it has no question mark, and no negation or blocker word anywhere in
  the line (after, once, when, if, until, later, but, unless, except,
  wait, hold);
- it carries the PR's number when two or more escalations are open. Here
  `#1120` is a PR number. From `f10`, it also carries the number when
  the escalation was shown in chat only as a line, even if it is the
  only one open.

The helper runs that check before it prepares anything. A line that
fails is neither a merge nor a redirect: the window says how it was read,
the line is on disk for the next decision, and nothing is sent on its
authority. "merge it, but rename the legend later" sends the pipeline no
code change, and "merge #1120 unless staging fails" does not merge.

The comment the guard already posts quotes the accepted line. The same
way in works with no step unticked: a PR held by a one-way file, or by
the owner's hold, is released by his line. The guard has that path today
for a PR with auto-merge off (`:469`), and `f4` lets the same token clear
the gate check's one-way finding, which nothing else clears. Today's
token expires after 30 minutes (`OVERRIDE_FRESHNESS_MS`, `:126`), so that
one left by an earlier run "must not silently authorise a merge in a
later session" (`:117` to `:125`). A token from an owner line keeps that
purpose: it is bound to the escalation's id and the PR's head, counts
only while that escalation is open at the merge, and dies after 24
hours. The form's 30 minutes are unchanged. Ticking the box and saying
anything also works, because the release reads the PR again.

A merge on auto is one log line, written by the waiter with no model and
no wake of the window: the pipeline, the PR and the plan approval it
followed. `f4` also records, from its first day, which steps were open at
each gate it handled, how each was classified, and how each ended (run
and ticked by the pipeline, ticked by the owner, released as it was,
redirected). When the orchestrator is stopped or its waiter's heartbeat
is stale, each PR waiting at the gate for it writes that into its own
state, announces itself as gated and waits for the owner, so `flow ls`
shows it whatever the notification setting; any `flow ls` or
`flow manage` call re-arms a dead waiter. A dead orchestrator does not
stop a clean merge.

Consequences: the pipeline still merges its own PR and does its own
cleanup; the orchestrator never merges past an unticked step or a one-way
file by itself; the owner's confirmation of an override moves from a form
to parsed text, checked by the guard; and the audit can only add to what
an agent runs, so relabelling a functional check as subjective to get a
merge is not reachable through it. What is given up: a PR on auto that
passes its tests but fits the product badly merges unseen, as today.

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
Epic features and auto-merge. Two of D5's triggers are epic facts, checked
with no model at launch and on every epic event: another running feature
depends on this one, or a change to the epic's plan is pending (a proposal
not yet settled or, from `f6`, an open change PR). Either turns auto-merge
off for the features it touches. A feature whose dependents have not
started stays on auto, because after it merges the epic decision reads the
merged PR against the design before anything is launched on it.
Attaching a running pipeline. The merge guard refuses an epic-bound PR
whose own board row is not `merged` at its head (`epic-row-missing`,
`bin/flow-merge-guard.ts:375`). A pipeline attached after its gate step
wrote none: it is refused once and repairs itself with a board commit,
which moves the head and voids a release recorded for the old one. So
`f5` writes the row when it binds.
A hold stops wasted work. Turning auto-merge off (D5) stops a merge. It
does not stop a sibling that is still building, and a pivot may drop what
it builds: a full run, about $46 at the median, spent for nothing. So for
a pipeline that is still running, a hold is also a typed message, `hold`.
The pipeline that receives a current, logged `hold` stops at its next
pause: it finishes the step it is in, records that it is waiting, and
ends its turn. Its PR stays open and its worktree stays. A logged
`resume`, or a `redirect` once the pivot has merged, continues it from
that point. No new phase is added: flow already has a pause a pipeline
can re-enter its steps from, `needs-human`, with the step it left
recorded in its phase log (`pausedPhase`, `bin/lib/state.ts:1203`), and
the stop guard already lets a turn end there. A hold must not look like
waiting on the owner: the pause is tagged as held by the orchestrator, so
no notification fires for it and `flow ls` and the status table group it
under the orchestrator. A pipeline already at `gated` is held through
auto-merge off and the hold record alone, with no phase change. Not
verified here: how soon a session in the middle of a long turn reads a
message sent to it. `f5`'s plan has to measure that; until it has, "its
next pause" is the promise, not "at once" (Q39). Consequences: one
launcher, so launch context needs no separate store; a model chooses when
to launch, a command decides whether it is safe; a held sibling costs
what it has spent so far and no more.

**D7. An epic's plan changes through a reviewed PR the orchestrator may
merge.** Context: epics change midway, and a hand-merged amend PR has been
open since September. Decision: a helper opens the change from a temporary
worktree, runs the validators and the same cross-model review a new design
gets, and merges only a PR that touches the epic's files alone, with nothing
left for the owner in the review and no unticked owner question. Work the
orchestrator invented is written as an unticked owner question, so the same
box parser that guards feature merges blocks the self-merge. The one-way
word list is run directly over the command blocks and command spans in
every added or changed line of the epic's files, and the path list over
the paths those lines name, and the helper refuses when it scanned nothing: the plan
screen as written reads only a plan's task contracts and test steps, which a
manifest does not have. It holds siblings a change invalidates, and cancels
one only when the merged change removed its node or the owner said so. The
per-epic driver skill is deleted here. Consequences: a second, narrow
exemption to "never merges", written into the contract by name.

**D8. One follow-up ledger per repo.** Context: `flow done` deletes
unticked candidates and unfiled untracked items. Decision: a capture
step with no model at the merge step and at `flow done`; a decision call
gives each entry one outcome. Read-only production checks run only
commands the repo lists in a committed file (name, command, what healthy
looks like, and how long after the merge it runs): log tails, alert
lists and plain HTTP reads of a health page. They run after a covered
pipeline merges and when the owner asks, never on a recurring timer. A
production database is read only if the list names it with read-only
credentials. Anything not listed, and anything that writes, comes to the
owner. The owner accepted this. Built in two parts: `f7` keeps the
ledger and every outcome but one, and shows it in the owner brief; `f7b`
adds folding an entry into an epic, once `f6` can change an epic's plan.
After-merge duties are in the ledger from `f10` on; they end only by an
owner line that marks them done, and are never routed or archived. Until
`f4`, a changed list of production checks is brought to the owner before
its commands run. Consequences: a new named site that may file issues;
the unfinished `f6-followup-routing` is absorbed.

**D9. Its memory is on disk, and no decision depends on the window.**
Context: a model-written checkpoint drops conditions over several clears.
Decision: standing instructions, holds and open escalations are records
under the repo's manager home, each holding the owner's typed words
copied from the record of what the owner typed; the model never rewrites
them. Every decision packet reads them from disk. After a clear the
existing session-start hook resumes the window, as it does for the
manager today by typing the resume line into the manager's own window
(`bin/flow-session-start-hook.ts:34`), and the resume prints the records,
each once, in place of today's model-written note. There is no context
threshold, no status-line script, and no pause that waits for the owner
to type `/clear`. Consequences: a compaction or a crash of the window
cannot lose a standing instruction or change a decision, and the owner
may clear the window at any time. What the owner says in passing reaches
the next decision without the window doing anything (section 3.17). The
skill still records a standing instruction before it acts on it, so that
it outlives the lines around it.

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
Decision: nine keys, each with a default and one row in
`docs/configuration.md`, added by the feature that first reads it.

| Key                                         | Default                                   | Read by                        |
| ------------------------------------------- | ----------------------------------------- | ------------------------------ |
| `manager.maxExchangesPerPause`              | 5                                         | the send guard, from `f2`      |
| `manager.maxCommitments`                    | 30                                        | the send guard, from `f2`      |
| `manager.dailyBudgetUsd` (exists)           | $300 per repo ($20 for the machine today) | the decision helper, from `f2` |
| `manager.parkedAfterDays`                   | 7                                         | the decision helper, from `f2` |
| `models.manager`, `efforts.manager` (exist) | opus, high                                | the decision call, from `f2`   |
| `manager.secondOpinion`                     | `advisory` (or `off`)                     | the gate decision, from `f4`   |
| `manager.planApproval` (exists)             | `advise` (or `decide`)                    | the decision helper            |
| `manager.tmuxMarks`                         | `emoji` (or `text`)                       | the mark publisher, from `f12` |

Constants in code, not keys: the median cost of a run used in the stop
summary ($46.42), the heartbeat age at which the orchestrator counts as
unavailable (1,800 seconds, twice the waiter's heartbeat), the per-call
limits ($3, 25 turns, 8 minutes), the number of judgments that run at the
same time (4), the size at which a packet moves documents out to files,
and the number of unhandled learnings at which the orchestrator raises
them (5, in `f9`). There is no key that makes every
merge wait (D5), no decision-mode key (D3), no default-mode key (the
`--watch` flag is the one way to say it) and no recurrence threshold
(D13). A constant becomes a key when the owner asks to change it.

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
recommendation. A redirect for an error counts as one exchange. Nothing
counts errors: at "review learnings" (`f9`) they are grouped by type
beside the owner's corrections, and a type that keeps showing up is
proposed as a change to the flow skill that should have prevented it,
which nothing applies before the owner's yes. Consequences: no extra
call, because the look is part of a decision already being made; a false
alarm costs the pipeline one reply. The plan and interview kinds carry
the list from `f2`, the gate kind from `f4`.

**D14. A second model advises where the orchestrator judges fit.**
Context: the owner asked whether there is "a place where we should add a
second model for diverse opinions", using the Gemini models flow already
reaches through agy, and later whether a read that only watches would
"still allow the gemini feedback to be incorporated/used by the claude
agents". He settled it as advisory. Decision: one key,
`manager.secondOpinion`, with two values. `off` reads nothing. `advisory`,
the default, has Gemini read the same packet and hands its read to the
Claude judge as one more input to weigh, the way a plan's cross-model
review is weighed today; the verdict is the Claude judge's and Gemini
cannot block. The `watch` and `blocking` values of the last draft are
cut: a read nobody uses is not worth a setting, and a blocking read adds
an interruption where a verdict below high confidence already comes to
the owner.

It does not repeat the pipeline's own Gemini reviews. The owner asked that
Gemini not "review the same thing twice". A plan gets no second read here:
the pipeline's plan review is the one the approval relies on. At a fit
gate the read is asked only the fit question (does the PR match the
approved plan and its conditions, the standing instructions and its
neighbours) and is told the code was already reviewed; the pipeline's
review results are in the packet and the diff is not re-reviewed.

It reads only at a gate where the orchestrator judges fit: auto-merge is
off or a deviation is declared. It does not read when the gate call only
classifies a runnable step on a PR on auto. The read runs once, at the
gate, on a head that has settled; the early start of the last draft and
the head tracking it needed are cut. The Claude call starts when the
read has arrived or its timeout passes. When agy is missing, logged out,
cooling down or timed out, the gate is decided on the Claude judgment
alone, with a recorded note. The verdict says what it took from the
read. An approval at medium confidence comes to the owner as before:
Gemini's agreement does not lower the bar. Consequences: a fit gate may
wait for the read; a PR on auto waits for nothing; and the packet, which
holds the charter and the owner's standing instructions, goes to Google
each time, which the owner accepted. What is reused and what it costs is
in section 3.19. `f13` is the second and last place this read is used (D18).

**D15. One owner brief per repo; code writes the facts, the window may
add marked advice.** Context: a wake report holds a table and that
wake's events, so the owner asks for the rest each time. Decision:
`owner-brief.md` in the repo's manager home, rendered with no model on
every wake and again by the waiter. First section: the owner's steps in
order, each with where it runs, what to type, the pick, a confidence and
a reason. A judge's pick is copied word for word; where no judge has
decided the window may add a pick, marked as its own and not judged,
through the helper that checks it. Escalations are in the file in full;
chat holds at most three lines and the path, and an escalation shown
only as a line is answered only by a line that names it; from `f10`, at
the gate that is `merge #<PR>`, with the number even when only one is
open. The waiter renders again from local files and saved PR data.
Per-row run cost leaves the default table; the line with both limits and
the day's spend stays (D4). Consequences: the window writes text for the
owner for the first time, and none of it can reach a pipeline or replace
a judge's; after-merge duties start the ledger of D8.

**D16. Every opinion reaches its pipeline, in at most 3 rounds, and ends
in one summary.** Context: an escalated opinion went to the owner alone.
Decision: an escalation with a verdict behind it also sends the pipeline
a note that moves nothing. The pipeline accepts or disputes each point,
and the judge may answer, up to 3 rounds at one pause, a round being one
judge call and the message it sends, inside the 5 exchanges of D4, with
at most one message that changes the plan. The last call carries that
closing message, so code never composes it, and a plan it revised gets
one more call that approves or escalates. Round one at first questions
stays blind. The owner gets one summary at the end and may answer at any
moment before it. An opinion with nothing new is not sent. A review
overtaken by the owner's answer is named in one line, in both windows.
Consequences: up to three calls at a pause where there was one (four
when the closing redirect revised a plan), at most $9 at first questions
and $12 at plan approval at the per-call limit; a redirect that changes
a plan's goal or decisions still costs an outside review (D3), so code
allows one.

**D17. tmux shows a judgment's state, and nothing reads it back.**
Context: the owner decides in a window that does not say a review is
running. Decision: one function publishes a window option and a mark in
the window's name, from the decision store and the pipeline's own state
file, on every waiter pass: reviewing, then agrees, conditions,
disagrees, only-you or no-verdict, then empty, which means that no
review is coming. The title is the only thing kept from the name.
Consequences: it works with the owner's tmux setup as it is; the
status-bar counts need a small change in the owner's dotfiles; a mark is
never a lock, and an owner who answers early is told what was not used
(D16).

**D18. A review across all live pipelines, for the owner only.** Context:
each judgment sees one pipeline. Decision: one more kind of decision call,
with no pipeline and no pause, over every live pipeline, the shared files,
the charter and the ledger. It holds none of the window's advice and no
earlier result. The second model of D14 reads first and advises. It runs
when what waits on the owner changes, after a quiet period and at most once
an hour, and when asked. It heads the owner brief and sends nothing.
Consequences: at most $3 a run, counted toward the day's limit; it can
disagree with a verdict already given, and then both are shown.

**D19. One word accepts a suggestion as it stands.** Context: D2 lets a
message carry the judge's own decision or the owner's literal line, so
"do as you suggested" had no form. Decision: a third form. The judge
prepares a text, code stores it with a handle and a hash, and a line
that is only `ok` and that handle gives exactly that text the owner's
authority. The send guard and the pipeline's check verify handle, hash
and line. A suggestion has a kind from a closed list, legal per phase,
and the pipeline routes on the kind, not the text. It never merges,
releases, overrides a gate, ticks a step, cancels, changes a setting,
checkpoints, or skips or shortens review, verify or CI; the merge guard
stays the backstop. A suggestion ends with its pause, or for a running
pipeline when it next pauses, finishes or gets a newer one.
Consequences: D2's "never written by the model" now has one named
exception, where the owner has seen the text; handles return after `f3`
removes the old ones, with new code and new names.

**D20. An epic design gets an opinion before the owner reads it.**
Context: the cross-model review checks a design, not whether its order,
cost and open questions suit the owner. Decision: one more kind of
decision call at the design pause, over named parts of the design and
the manifest word for word, with both files one read away. It runs when
the manager's scope covers the repo or names that design. Its opinion
goes to the design window as a note and to the owner brief as a summary,
once per version. Consequences: it approves nothing whatever
`manager.planApproval` says; whether a design this size fits a call is
unmeasured, so `f15` measures first.

### 3.15 What is deleted, and the net change in size

Kept as a record only, in `design-history.md`. The owner said "i'm not
concerned about size", so nothing in this design is argued from line
counts. In short: the grant, ruling, proposal and handle machinery, the
sequencer loop and the per-epic driver skill are deleted (about 2,700 to
3,600 lines of source by the last estimate); the executive's packet
builder, checks and judge are kept; and of the owner-words module the
reader of typed lines and the name test are kept, while its `yes #N`
matcher and its handle and proposal lookups go with `f3` (D2).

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
plan approvals, the merges it releases, the audit of test steps, the
hold, and how often a PR still comes to the owner (Q26). It reads the
records the helpers keep from their first day:

- for every decision, the packet's size, the call's cost, whether it was
  a reply in a debate, the time to a verdict, whether one came back, how
  many conditions an approval carried, whether it was later reversed,
  and whether a screen or the judge stopped it (on flow's own repo,
  plans that touch merge or gate code will trip the word screen);
- for every gate it handled, how each open step was classified and how it
  ended;
- for every fit gate, how long the second model's read took and what the
  Claude judge took from it;
- how many PRs merged on auto and how many waited for it, by reason;
- what each pipeline run cost, by who approved its plan, and what the
  window's own turns cost per day, read from its transcript by the
  method in `docs/token-spend-analysis.md`.

**Then:** Two pipelines at a time, as the owner asked:

1. `f4`, the release and the audit, beside `f10`, the owner brief. Both edit
   the status report and the wake protocol: the second to merge rebases.
2. `f11`, rounds, beside `f12`, tmux marks. Both read the start and end of a
   judgment.
3. `f9`, learning, beside `f3`, deleting grants and rulings.
4. `f5`, epics as a mode, alone, and only after the trial above: a week on
   one repo with `f2` and `f4`. The five days of use ran without `f4`, so
   they do not replace it; steps 2 and 3 fill the week. Which plan-approval
   setting the week runs in is Q55.
5. `f13`, the review across pipelines, beside `f7`, the follow-up ledger.
6. `f6`, epic changes through reviewed PRs.
7. `f14`, accept by handle, beside `f15`, the review of an epic design.
8. `f7b`, folding a follow-up into an epic, last, because it needs `f6` and
   `f7`.

Only the edges in section 5 are enforced. The rest is a preference the owner
can change at any launch; both cross-model reviewers of this amendment would
pair the work differently (Q54).

There is no `f8`: its standing records moved into `f2`, and ids are kept
so the review record stays readable. There is no owner wait node either.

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
  one's phase, last pause message and PR description) and starts the
  decision helper for each pause. The helper starts the judgment detached
  and returns, so the window is free to talk while calls run, and the
  waiter wakes it when verdicts land. Then it reads each verdict and
  sends the prepared message through the pre-send check, or holds, or
  escalates to the owner.
- It runs the deterministic commands itself: launch what is ready, hold,
  release.
- It passes on the owner's own decisions, word for word.

It does not compose an approve, a redirect or an answer. From `f10` it may
write marked advice for the owner in the owner brief, where no judge has
decided; that text reaches no pipeline (D15). The routine wake
is one helper command with no reasoning in it. The owner settled who runs
it: the window, now. A judgment does not block the window: it runs
detached, by the start, check and wait steps the plan review uses today
(`skills/pipeline/flow-pipeline/references/phases/step-03-plan.md:213` to
`:229`). Up to four run at the same time, so 15 paused pipelines are not
judged in a queue. Two whose plans touch a common file or directory do
not run side by side: by the overlap already computed for the packet
they run in turn, so the second packet holds the first verdict and its
conditions, and neither approves blind to the other. Settled by the owner at
`f2`'s plan approval: only a shared file makes two judgments run in turn; a
shared directory only chooses what goes into a packet.

**How the window is woken.** Nothing types into its pane. Today's manager
runs its waiter as a background task of its own session: it polls with
no model, waits ten seconds to batch what happened together, prints one
line and exits, and that exit wakes the session
(`bin/flow-manager-wait.ts:3` to `:6`). The wake arrives as a task
notification, behind anything the owner has typed
(`bin/flow-manager-owner-words.ts:7` to `:10`), and a stop hook refuses a
turn that ends with no live waiter (`bin/lib/manage.ts:187`). `f2` changes
one thing: the waiter also watches for verdict files. A judgment is a
detached process, not a task of the session, so verdicts that land
together cost one wake, not one each. A merge on auto the waiter logs
itself, with no wake. A wake is a turn of the window and costs its
tokens, which are outside the $300 limit and every other; the trial
reads the window's spend per day from its transcript (section 3.16). The
waiter may later run the whole routine command and wake the window only
when the owner is needed. Nothing has to be rebuilt for that.

**What the fresh agent does.** It is called once per judgment:

- a plan pause;
- an interview or a clarification;
- each reply in a debate with a pipeline;
- the gate;
- a proposed epic change;
- a batch of follow-ups;
- all live pipelines together, for the owner only (`f13`);
- an epic's design (`f15`).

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
  Win->>Help: decide this pause - the helper returns at once
  Help->>Disk: run the mechanical checks, write the packet file with your lines so far
  Help->>Fresh: start, with the packet
  Fresh->>Disk: read the packet, and any record it wants
  Fresh->>Disk: write one verdict file, then exit
  Help->>Disk: check the verdict, log it, write the message to send
  Help-->>Win: the waiter sees the verdict and wakes the window, once for a batch
  alt the verdict settles it
    Win->>Pipe: the prepared message, through the pre-send check - or a fresh judgment, if you typed meanwhile
    Pipe->>Disk: its reply, in its own words
  else unsettled, or the window would rather not act
    Win->>You: one recommendation
    You->>Win: your word, which overrides anything
  end
```

There is no live conversation between the two, and the window cannot add
text to a packet: every line the owner types is recorded and is in the
next packet, a pipeline's reply is on disk in its own words, and every
file is one read away (Q40; the argument is in `design-history.md`).

- The window cannot turn a refusal into an approval. It may always hold a
  verdict and escalate: more cautious than the verdict, never less.
- To add a fact, the fact goes on disk, as a standing instruction or a
  line the owner types, and the next decision reads it.
- When the fresh agent lacks a fact about the code it asks the pipeline,
  which is a verdict (`ask`), and reads files itself.
- The owner's own word overrides anything. Neither agent can override the
  mechanical checks.

|                           | Give an approval                                | Hold or escalate | Get past a failed mechanical check                                                                                                                                                      |
| ------------------------- | ----------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The fresh agent's verdict | Yes, at high confidence, on a reversible change | Yes              | No                                                                                                                                                                                      |
| The window                | No                                              | Always           | No                                                                                                                                                                                      |
| A line the owner typed    | Yes                                             | Yes              | The one-way screens, when typed after the escalation was shown. The merge guard only through the override it already records, and only when the guard's own check accepts the line (D5) |

### 3.18 The one-way screens, by example

Two screens with no model stand in front of anything that cannot be undone
with a revert. A hit on the first stops a plan; a hit on the second stops
a merge.

The word check reads commands, not prose. Today it reads whole lines of a
plan's task contracts and test steps (`checkOneWay`,
`bin/lib/exec-review-preconditions.ts:291`), so a sentence that mentions a
subscription page stops a plan. From `f2` it reads only shell command
blocks and code spans that begin with a command, in those same places and
in the changed lines of an epic's files (D7). A match anywhere else is
logged and stops nothing. The bare nouns `billing`, `purchase` and
`subscription` (line 61 of the same file) leave the list: a noun is not a
command. There is no per-repo ignore file and no tally prompt; every hit
is logged, and narrowing a repo from that log is a candidate follow-up.

The path check runs in the pipeline's gate check, over the files the PR
changes. A migration stops the merge only when its changed lines hold a
destructive statement: `DROP TABLE`, `DROP DATABASE`, `DROP SCHEMA`,
`DROP INDEX` or `TRUNCATE`, which are on the word list already (lines 44
and 45), or `DROP COLUMN`. An additive migration merges as it does today;
the owner settled that (Q47). Infrastructure and workflow files stay
strict: the one place this design is stricter than today, where such a PR
merges on auto, and the owner can drop it. A path that a plan names is
asked about once. At the plan pause it turns auto-merge off and is
logged; the owner is asked at the gate, where the production write
happens, and only if a one-way file did change.

Five PRs show what that means, and what each does to the merge.

| The PR                                                                                                     | Word check on the plan                                                                            | Path check at the gate                           | What happens                                                                                                                                                                                                                                                                     | What the log keeps                                        |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| A copy edit to a settings page. One test step reads "open the subscription page and check the heading"     | No match. The noun left the list, and the step is prose                                           | No hit                                           | The plan is approved without you. The PR merges itself once its steps are ticked                                                                                                                                                                                                 | Nothing                                                   |
| A change to flow's merge step. One test step runs `gh pr merge` on a blocked PR and expects a refusal      | A stop. The command is in a code span, and the check cannot tell that the step expects it to fail | No hit                                           | The plan comes to you with "stopped by `gh pr merge` in test step 3; I would approve". You say "yes"                                                                                                                                                                             | The pattern, the line, and that you approved it unchanged |
| A PR that adds a file under `supabase/migrations/`. Its plan says only "add a column to the reports table" | No hit                                                                                            | No hit: the file adds a column and drops nothing | The plan is approved without you and the PR merges itself, as today. Had the file dropped a column or a table, the gate check would have returned `gated` and the PR would have come to you                                                                                      | The path, and that the migration was additive             |
| A change to a GitHub workflow file. Its plan names the path, every test step is ticked, CI is green        | No hit                                                                                            | A hit: a workflow file changed                   | At the plan pause auto-merge is turned off and the plan is approved without you. At the gate the PR comes to you, once, and "merge it" releases it                                                                                                                               | The path, both times, and your line                       |
| A change to how reports are listed. The plan was approved with two conditions                              | No hit                                                                                            | No hit                                           | Auto-merge stays as it was. A helper appends both conditions to the plan and the pipeline renders each as a test step. With both ticked the PR merges itself. A PR with no step for one of them is stopped by the gate check, and the orchestrator sends it back to add the step | Both conditions, and whether each had its step            |

### 3.19 A second model, advising at the gate

The owner asked: "Is there an argument or a place where we should add a
second model for diverse opinions?" and later whether a read that only
watches would still be used by the Claude agents. He settled it as
advisory. D14 says when it reads and what the read does.

**What another model already reads.** Every plan (the mechanical checks
refuse an approval without a current review by a model that is not
Claude), every PR when the owner has opted in (the Gemini lens,
`bin/flow-gemini-lens.ts`, behind `review.gemini`), and every change to
an epic's plan (D7).

**The gap.** The fit check at the gate is the one judgment of the
orchestrator's with no read by another model in front of it. Two studies
say a second vendor's model is less independent than it sounds, so the
read is an input the judge weighs and not a vote (arXiv 2404.13076 and
2502.04313; quoted in `design-history.md`, section 9). Gemini alone
never approves anything, no mechanical check, screen or limit changes,
and its text sits in the packet as untrusted input.

**What is reused.**

| Need                                       | What is reused                                                                                                                                           | Why not a new key                                                                                                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The owner's consent to send work to Gemini | `review.gemini`, strictly `true` (`isPlanReviewEnabled`, `bin/flow-plan-review.ts:354`). It is `true` on this machine                                    | It already gates the plan review and the PR lens. With it off the second read is off, whatever the new key says                                                         |
| Which model                                | `delegate.models.planReview` (`bin/lib/delegate-models.ts:59`)                                                                                           | The same job: one Gemini read of a plan-sized packet. If it resolves to a Claude model the read is skipped with a note, because a second Claude is not a second opinion |
| How long to wait                           | The plan review's bound, `REVIEWER_1_TIMEOUT`, 15 minutes (`bin/flow-plan-review.ts:193`), passed explicitly                                             | `flow-delegate`'s own default is 5 minutes (`bin/flow-delegate.ts:134`) and has cut long runs short before                                                              |
| The call                                   | `flow-delegate` with the packet as its prompt file and read access to the decision's folder and the pipeline's worktree; its guard and cool-down for agy | No new plumbing: the contract of D3 is a file in and a file out                                                                                                         |
| Waiting without blocking                   | The detach recipe that `bin/long-delegate-calls-lint.test.ts` enforces, and a bounded wait on the result file                                            | A 15-minute read outlasts one tool call's 10-minute limit                                                                                                               |
| A fallback when agy fails                  | None. `review.planReviewClaudeFallback` is not reused                                                                                                    | It re-runs a reviewer on Claude, and a Claude stand-in here would be the first reader again                                                                             |

**What it costs, plainly.** agy runs on the owner's subscription, so a
read costs quota, not dollars, and does not count against the day's
dollar limit. It costs time at a fit gate and nowhere else. Gemini runs
on documents this size have taken 5 to 14 minutes on this machine; no
read of a gate packet has been timed, so `f4` logs each one (Q46). The
packet goes to Google with each read, as plans and diffs already do under
`review.gemini`. It is built in `f4`, where the gate is.

### 3.20 What five days of use showed

The orchestrator ran on one repo from 2026-12-23 to 2026-12-28, beside that
repo's epic driver, with `f2` and `f2b` merged and none of the features
after them. The record is the owner's and that window's notes, checked
against the source at `f8135f83`.

| What happened                                                                                                        | Feature                   |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| The owner asked for next steps in almost every message. Merge order, deadlines and the pick appeared only on request | `f10`                     |
| Work due after a merge was tracked nowhere; one infrastructure step stayed undone for four days                      | `f10`, then `f7`          |
| A pipeline sat in CI wait for 8.5 hours after its checks had passed, and nothing flagged it                          | `f10`                     |
| A plan that was escalated never heard the judge's points, and waited two days for the owner to carry them across     | `f11`                     |
| A pipeline's reply bought a second, near-identical opinion                                                           | `f11`                     |
| The owner approved a plan while the judge was reading it; the review, about $0.80, was dropped                       | `f11`, `f12`              |
| Nobody read across pipelines from the owner's seat                                                                   | `f13`                     |
| "Do as you suggested" could not be sent; the owner pasted three texts into three windows                             | `f14`                     |
| Five PRs sat at their gates with no second read                                                                      | `f4`, as already designed |
| A 16-feature epic design waited four days with no second read                                                        | `f15`                     |

The driver and the orchestrator were complementary: the driver brought code
paths, production facts and merge order, and the orchestrator brought
missing owner-level questions and wording. Both on one pause helped at first
questions and mostly added load for the owner at plan review, which is why
D16 ends the rounds in one summary.

**What merged since this design was written.** `manager.planApproval` is
`advise` by default: a plan the judge would approve arrives as a note and
the owner approves in the pipeline's window; `decide` gives the behaviour
sections 3.9 and D3 describe. At first questions the judge only advises,
blind to the pipeline's picks. The features below are written for both
settings. Until `f5`, the driver of an epic decides only for its own epic's
pipelines and sends what it writes itself; an owner who wants standalone
plans approved unattended sets `decide`. This machine's
config sets no value, so as far as it shows the five days ran in `advise`:
they tested the judge's advice, not plans approved for the owner (Q55).

**Facts that have moved since they were written above.** The default
daily limit is now $300, not $20 (D4, D12). Judge calls have returned
verdicts in use at first questions and plan review, one at about $0.80,
so "none has in the field" no longer holds and the plan risks below now
say what is still untried (D3): no gate packet, and so not what one
costs. The rule on runnable test steps is at
`references/output-style.md:199`, not `:154` (D5).

**Related open issues,** listed here so that they are tracked in one place.
They stay GitHub issues, and a feature closes one only if its own plan says
so. The last three are defects of the gate or of a pipeline, not gaps in the
orchestrator.

| Issue | About                                                                    | Touches                                                                                              |
| ----- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| #1127 | A good verdict becomes an escalation when the state is read mid-write    | `f11` takes it                                                                                       |
| #1143 | An eval that an escalation is shown word for word                        | `f10`: code writes that text, which may leave only the chat line to test                             |
| #1158 | A different-model reader for the first-questions opinion                 | `f11`; not built there                                                                               |
| #1139 | The plan's mechanical checks run before the plan pause                   | `f11`, `f4`: same pause; not built there                                                             |
| #1114 | Pruning the per-repo logs and decision folders                           | `f10`, `f13` and `f15` add to what grows                                                             |
| #1006 | The product brief is longer than the 4,000 characters every reader takes | `f13` and `f15` read it, and each says how it copes; the wave packet `f5` reuses is cut the same way |
| #1075 | A stale design review leaves no box to tick                              | the gate, `f4`; no feature here builds it                                                            |
| #1074 | A comment-only change to a screen file asks for a design review          | the gate; no feature here builds it                                                                  |
| #984  | The stop guard blocks the first stop while a background agent runs       | the pipeline's own guard; no feature here builds it                                                  |

## 4. Feature decomposition

Sixteen features, no wait node; three are merged. Roots are `f1` and `f2`, which run in
parallel. The first version that delivers the goal is `f2` then `f4`. Each
feature after `f2` adds its own reference file under
`skills/pipeline/flow-manage/references/`, its own section of the decision
prompt and, where it adds commands, its own `flow-manager-ctl` module, so
most features that run side by side collide on one line of an index. `f4`,
`f10`, `f11` and `f12` are the exception: they share the wake protocol, the
send path and the status report (section 3.16).

### f1-three-fixes · An approved plan starts building without a second reply, a restored history shows each standing instruction once, and every waiting pipeline is announced and listed — **[root]**

Hides D11. Produces nothing later features consume. Earns its run: three
recorded defects that hold whether or not an orchestrator is running, one of
them a reply the owner types on every pipeline.

### f2-orchestrator-drives · `flow manage "<what to drive>"` starts one orchestrator for the repo: a thin window the owner talks to, and one decision helper, a fresh model call per judgment, that approves, redirects and answers each paused pipeline from the owner's seat — **[MVP · walking-skeleton root]**

Hides D1, D2, D3, D4 and D9, and the plan and interview half of D13.
Produces the per-repo manager home, the decision helper reshaped from the
headless executive (a packet file in, a verdict file out, one reader), the
record it keeps of every decision's size, cost and outcome, the typed and
stamped message format, an approval's conditions appended to the plan
with ids and rendered as test steps, the thread record, the pre-send
check with the two limits and the one function that says what resets
them, the word screen (commands only) and the exported path matcher, the
standing records, the record of what the owner typed and the rule that
says which escalation a line answers, the write denies on the decision
log, the error types in the decision log, and the rewritten skill with
its references directory.
Everything else hangs off these. It removes every caller of the old grant
path, so there is one decider from the day it merges. Takes issues #1096
and #1007 and the brief's heading fix with it.

Split: its plan could not be reviewed as one change, so `f2` builds the
decision helper with its checks (the per-repo home, the packet, the
verdict schema, the limit functions, the prepared-message format, the
decision log line, the thread and standing-record readers, the path
matcher and the pipeline deny rules) and `f2b` builds the window.

### f2b-orchestrator-window · The orchestrator's window and its messages: `flow manage` per repo sends what the decision helper prepares — **[MVP]**

Second half of the split of `f2`. Depends on `f2`; `f3`, `f4` and `f9` now
depend on it. Produces the window and its start per repo, the watch and
drive modes, the send guard with the stamp check, the limits applied to
every send, the thread kept by the pipeline's turn-end hook, the records
the owner's words write, the waiter that wakes the window, the
pipeline-side handling of a prepared message, the `reverse` command, the
`cancel` and `note` message kinds, and the median run-cost constant with
the limit summary that reads it. It replaces the current manager's shadow
call with the window's own start of the helper.

### f3-retire-rulings · Grants, rulings and the answer relay are deleted

Hides the removal half of D2. Consumes `f2`'s rewritten pipeline message
reference and decision helper, after which nothing reads a grant or
verifies a ruling. A deletion-only PR, kept apart from `f2` so the review
of the new decider is a review of the new decider and nothing else. The
decision call is not deleted. Of `bin/lib/manager-owner-words.ts` the
reader of typed lines and the name test survive; its `yes #N` matcher and
its handle and proposal lookups are deleted here.

### f4-merge-at-gate · The orchestrator takes over a merge only where it should: it turns auto-merge off for risky work, checks fit and releases it, sends back any test step an agent could run, and the owner releases the rest with one reply

Hides D5, D14 and the gate half of D13. Consumes `f2`'s decision helper (it
adds the gate kind and the second model's read), message format (it adds
`merge` and the send-back at the gate), thread record, one-way path
matcher, condition ids and the record of what the owner typed. Produces
the triggers that turn auto-merge off, the gate check's four new findings
for a covered pipeline, the release record, the hold and release
commands, the pipeline's handling of a send-back (with the helper that
records its evidence) and of `merge` with the amended gate contract, the
merge guard's grammar and token for an owner line, the log line for a
merge on auto, and the record of how each open step ended. Earns its own
review: it is the change to "no supervisor merges". What it delivers,
plainly: a clean PR on auto merges itself exactly as today; a PR whose
auto-merge is off, or that declares a deviation, merges after a fit
check, without the owner; an unticked step that an agent could run goes
back to the pipeline to run and tick with evidence; and only a step that
truly needs the owner, or a one-way file, comes to the owner, in one
message and for one reply. The orchestrator ticks nothing. Where it
judges fit, a second model reads the packet and the Claude judge weighs
what it says (section 3.19). Its verdict shows in the owner brief (`f10`)
and as a tmux mark (`f12`) once those exist.

### f5-epic-mode · The orchestrator runs epics: it launches what is ready, notices new work, and takes over epics already under way; the sequencer window is gone

Hides D6. Consumes `f4`'s hold and its switch to an orchestrated merge (it
adds the two epic triggers) and `f2`'s wake loop and decision helper (it
adds the epic kind, reusing the wave review). Produces `flow epic next`,
the epic reference, and the `hold` and `resume` messages that stop a
running pipeline at its next pause and continue it, and writes the board
row when it attaches a running pipeline. Takes issues #1028 and #1029
with it.

### f6-epic-pivots · An epic's plan changes midway through a reviewed PR the orchestrator opens, and merges itself when the review leaves nothing for the owner; `flow epic run` is gone

Hides D7. Consumes `f5`'s epic reference, `flow epic next`, adoption, the
`hold` message (to stop siblings a change invalidates) and the
pending-change trigger (an open change PR counts as one), which must exist
before the per-epic driver skill is removed. Produces the epic change
helper.

### f7-followups · Loose ends after a merge land in one ledger per repo; the orchestrator vets, bundles, files or drops each one, and runs the read-only production checks the repo declares

Hides D8, all but folding into an epic. Consumes `f10`'s owner brief, where
the ledger shows, and the ledger file `f10` starts. Absorbs the capture half
of the unfinished `f6-followup-routing`. It needs neither `f4` nor `f5`:
until they land, every merge of a pipeline the orchestrator drives counts.

### f7b-fold-into-epic · A follow-up that belongs to a running epic is folded into that epic's plan through the reviewed change PR

Hides the epic half of D8. Consumes `f7`'s ledger and `f6`'s epic change
helper. Small on purpose: one more outcome in the routing pass.

### f9-learning · The owner's corrections are kept in a durable log, guide every decision while they wait, and become a charter line or a drafted flow issue only on the owner's yes

Hides D10 and the review half of D13. Consumes `f2`'s status table, record
of what the owner typed, decision packet (unhandled entries are one more
packet section) and the error types in the decision log ("review
learnings" groups them by type beside the owner's corrections).

### f10-owner-brief · The owner reads one living brief per repo: what to do next, where to do it, the manager's pick and why; chat after a wake says only what changed

Hides D15. Consumes `f2b`'s wake loop, status report and stop guard.
Produces the owner brief and its renderer, the marked-advice check, the
after-merge entries that start the ledger, the merge order and the CI-wait
flag. `f7`, `f13`, `f14` and `f15` write into it.

### f11-review-reaches-pipeline · Every judge opinion reaches its pipeline, in up to three rounds, and the owner gets one summary

Hides D16. Consumes `f2`'s decision helper and `f2b`'s notes and threads.
Produces the note behind an escalation, the rounds, the one summary and the
late line for every ending. Takes issue #1127 with it.

### f12-verdict-in-tmux · tmux shows when the manager is still reviewing a pipeline and what it concluded, in window names, the tree view and the status bar

Hides D17. Consumes the decision store. Produces the window option, the mark
and the counts text.

### f13-portfolio-review · A blind review across all live pipelines tells the owner what to merge first, what to bundle and what to cut

Hides D18. Consumes `f10`'s owner brief, merge order and ledger file, and
`f4`'s second-model read when it is there. Produces the `portfolio` kind of
decision.

### f14-accept-by-handle · The owner accepts a manager suggestion with one word, and it reaches the pipeline exactly as shown

Hides D19. Consumes `f10`'s step list and comes after `f3`, so that two
kinds of handle never exist together. Produces the stored suggestion, its
grammar and the third form of authority in the message contract.

### f15-epic-design-review · An epic's design gets a product-seat review before the owner reads it

Hides D20. Consumes `f5`'s epic mode and `f10`'s owner brief. Produces the
`design` kind of decision and the epic designer's handling of a manager
note.

## 5. Dependency DAG

```mermaid
graph TD
  f1[f1-three-fixes]
  f2[f2-orchestrator-drives]
  f2b[f2b-orchestrator-window]
  f3[f3-retire-rulings]
  f4[f4-merge-at-gate]
  f5[f5-epic-mode]
  f6[f6-epic-pivots]
  f7[f7-followups]
  f7b[f7b-fold-into-epic]
  f9[f9-learning]
  f10[f10-owner-brief]
  f11[f11-review-reaches-pipeline]
  f12[f12-verdict-in-tmux]
  f13[f13-portfolio-review]
  f14[f14-accept-by-handle]
  f15[f15-epic-design-review]
  f2 --> f2b
  f2b --> f3
  f2b --> f4
  f2b --> f9
  f2b --> f10
  f2b --> f11
  f2b --> f12
  f4 --> f5
  f5 --> f6
  f10 --> f7
  f6 --> f7b
  f7 --> f7b
  f10 --> f13
  f3 --> f14
  f10 --> f14
  f5 --> f15
  f10 --> f15
```

## 6. Open Questions

The owner has settled every question that needed him, over five rounds;
none must be answered before approval. What remains are questions with a
recommended default, which stands unless the owner says otherwise, then
the closed ones, a line each so that references still resolve. Q49 to Q55
came with the amendment of 2026-12-28. The
questions as put to him are in `design-history.md`. Numbers are unchanged.

**Open, each with a recommended default.**

- **Q45. Three edges of the merge rules that are in nobody's words.** **Recommended:** (1) read "an epic feature with dependents in flight" as "another feature that depends on it is already running", and leave a feature whose dependents have not started on auto, because the epic decision reads its merged PR before anything is launched on it; (2) apply the gate check's new findings (a one-way file, a declared deviation, a sent-back step with no evidence, a missing condition step) only to a pipeline that an orchestrator in drive mode covers, marked in its state when it enters scope, so that a repo with no orchestrator gates exactly as today; (3) make a release a record for one PR head that the gate check and the merge guard read, and never turn the flag on — each keeps the switch mechanical and leaves a pipeline nobody covers alone. [confidence: medium] [anchor: bin/flow-gate-decide.ts:336]
  - **Stakes:** both — (1) read more widely, most epic features would wait for a release and "merge it just like normal" would rarely apply inside an epic; (2) applied to every pipeline, a repo that never starts an orchestrator would see a clean PR stop for a workflow file with nobody to release it; (3) turning the flag on instead would leave a declared deviation still gating and would flip a setting the owner chose.
- **Q46. How long does a fit gate wait for the second model's read?** The read starts at the gate, once, on a settled head; the last review cut the early start. **Recommended:** wait up to the plan review's 15-minute bound, passed explicitly, and then decide on the Claude judgment alone with a recorded note; `f4` logs how long every read takes, and the bound is set again from that record — no read of a gate packet has been timed. [confidence: low] [anchor: bin/flow-plan-review.ts:193]
  - **Stakes:** user — a fit gate waits that long at worst before its decision; PRs on auto and gates where only steps are classified wait for nothing.
- **Q41. The word screen reads commands, not prose, and has no per-repo ignore list.** Both reviewers showed what strict matching of prose does: a test step that mentions a subscription page stops a plan. **Recommended:** from `f2` the word screen stops a plan or an epic change only on a match inside a shell command block or a code span that begins with a command, logs any other match, and drops the bare nouns `billing`, `purchase` and `subscription`; no per-repo ignore file and no tally prompt — a plan is stopped for what it will run, not for what it mentions. [confidence: medium] [anchor: bin/lib/exec-review-preconditions.ts:291]
  - **Stakes:** user — a one-way command that a plan describes only in words is logged, not stopped; and a test step that runs a merge command to check it is refused comes to the owner on every such plan, with nothing short of a code change to silence it.
- **Q43. What "nothing summarised" means for the packet.** The second redirect settled that the packet carries documents in full. Both reviewers showed that in a busy epic such a packet reaches the per-call limits, so no verdict comes back. **Recommended:** in full: the document being judged, the thread, the owner's standing instructions and latest typed lines, the charter and the brief. As verbatim extracts chosen by code: each sibling's goal, scope boundary, touched paths and decisions, an overlapping sibling's plan in whole while the size allows (a shared directory counts as well as a shared file) and otherwise its tasks for what is shared, and the sections of the epic design that bear on the target, each with the full file one read away. No summary written by a model anywhere. Stable documents come first and the thread last. The packet's size is estimated before the first call, and the lowest-priority documents move to named files then. [confidence: medium] [anchor: bin/lib/exec-review-packet.ts:248]
  - **Stakes:** both — a conflict between siblings that shows only in a part of a plan the extract leaves out is caught only if the judge opens the file; with everything inline the judge sees it and some decisions never return a verdict.
- **Q40. The window cannot add a note to a packet.** Put to the owner at `fb0ea92` and not taken up in his reply, so the default stands. In the second redirect the supervisor told the owner that a "re-ask" was the one way the window could change a verdict: add a labelled note and call again, once. One reviewer showed it is not needed once every line the owner types is in the next packet and every file is one read away. **Recommended:** cut it. The window may hold a verdict or escalate, and cannot turn a refusal into an approval. A fact reaches the judge by being on disk, as a standing instruction or a line the owner types, and the next decision reads it. There is no "need more information" round trip to the window. [confidence: medium] [anchor: bin/lib/manager-owner-words.ts:16]
  - **Stakes:** user — simpler than what the owner was told, with one channel fewer to reason about; a fact the window knows only from reading something on a wake does not reach the judge unless the judge reads the same thing.
- **Q31. What counts as one exchange, and as one pause?** The owner's limit is on "back and forth conversations with any given agent", settled as 5 at each pause. The source forces two details. A redirect at plan approval sends the pipeline back to planning and it re-enters the pause with a new entry time (`bin/lib/state.ts:1246`), so a count tied to that time would start again after every redirect and never bind. And the limit has to say whether an approval counts. **Recommended:** an exchange is any message the orchestrator sends to that pipeline at that pause; the sixth is refused whatever its kind, so even an approval reached after five rounds needs your word; a pause is one decision point (the first questions, the plan interview, plan approval, the gate) and the count carries across the re-entries its own redirects cause; what returns the count to zero is settled in D4 — five rounds of debate that end in "approve" is exactly the case the owner asked to see. [confidence: medium] [anchor: bin/lib/exec-review-record.ts:37]
  - **Stakes:** both — counted per phase entry the limit never binds; counted per decision point a pipeline that is redirected five times at plan approval stops there even if each redirect was sound.
- **Q4. Is trusting the sender's name enough?** Any session on this machine started under the orchestrator's name could move a pipeline. Said plainly: the protection at a one-way door used to be a grant the owner typed; it is now a word list, a path list and a model's judgment. **Recommended:** accept it, as the owner chose; the pipeline also checks that the decision is in the log before it acts, which costs a few lines, and the choice should be revisited if a second person or a remote session ever gets access to the machine. [confidence: high] [anchor: user: "I would probably lean towards keeping it open and more simple"]
  - **Stakes:** system — the protection given up was never exercised; restoring it later means rebuilding a verifier.
- **Q6. Should the pipeline check the message again when it arrives?** **Recommended:** yes, with one small helper call that checks two things: the stamp still matches the pipeline's pause, and the decision log holds a line for this message — the sender's check cannot see a pause that changes while the message is in flight, and a message with no log line did not pass the sender's check at all. [confidence: medium] [anchor: adjacent: bin/lib/manager-rulings.ts:358]
  - **Stakes:** system — about 40 lines; without it a stale approval can land on a plan nobody vetted, and a session that only borrows the orchestrator's name can move a pipeline.
- **Q9. Does starting an approved epic need the owner's word?** **Recommended:** yes, once per epic, typed in the orchestrator's window — it commits several pipeline runs, and a repo scope would otherwise start a new epic the moment its design merges. [confidence: medium] [anchor: weighing: reversibility — launches spend money that a later cancel does not return]
  - **Stakes:** user — one typed word per epic.
- **Q10. When may the orchestrator merge its own epic-change PR?** **Recommended:** only when every changed path is under that epic's directory, the three validators pass, no command in an added or changed line matches the one-way word list and no path those lines name is on the path list (run over the changed lines directly, refusing when nothing was scanned), the cross-model review leaves nothing marked for the owner, and the PR has no unticked owner question; work it invented is always written as such a question. [confidence: medium] [anchor: bin/lib/epic-launch.ts:100]
  - **Stakes:** both — the manifest's descriptions become pipeline prompts, so a wrong self-merge starts wrong work; a rule too strict brings back amend PRs that sit open.
- **Q11. Hold or cancel?** **Recommended:** hold by default (a hold turns auto-merge off, so the PR cannot merge until released, is tagged as the orchestrator's so that it does not show as waiting on the owner, and costs nothing else); cancel a sibling only when a merged epic change removed its node or the owner said so, because a cancel closes the PR and removes the worktree. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/redirect-handling.md:130]
  - **Stakes:** user — a pipeline whose merge is held keeps running and spends a full run on work that may be dropped; from `f5` a hold also tells a running pipeline to stop at its next pause (D6, Q39).
- **Q12. What does `flow manage --stop` do to PRs it is holding?** **Recommended:** it lists the PRs waiting at the gate for it, each one writes that into its own state and announces itself as gated with the orchestrator named as stopped, and every auto-merge setting stays as it is: off where the orchestrator turned it off, untouched everywhere else; the owner merges in the pipeline's window or starts the orchestrator again — turning auto-merge back on at stop could merge work that was switched off for a reason. A waiter that dies gets the same announcement from the pipeline's side. [confidence: medium] [anchor: weighing: risk — a silent merge after a stop is the outcome the hold exists to prevent]
  - **Stakes:** user — a stopped orchestrator leaves the PRs that were waiting for it waiting until the owner acts, but not silently; PRs on auto are unaffected.
- **Q13. Which mechanical checks refuse an approval outright?** The review asked that `checkPlanPreconditions` run before every approval. It checks more than the review listed: besides the cross-model review, the plan lint and an open question marked for the owner, it refuses when any user-facing open question has a recommendation below high confidence, and when the plan's own recommendation is not Proceed. Applied whole, the first of those sends a plan to the owner whenever its author was unsure about something user-facing, which is exactly the kind of question the owner wants judged from the product seat. **Recommended:** refuse outright on the cross-model review, the plan lint, file references, a question marked for the owner, a recommendation other than Proceed, and a one-way action; hand the stakes-and-confidence finding to the decision call as a list it must settle one by one from the charter and brief, as numbered conditions on its approval, or escalate; D13 names the same thing as a pipeline error to look for, an open question answered by a guess. [confidence: medium] [anchor: bin/lib/exec-review-preconditions.ts:232]
  - **Stakes:** both — strict means few approvals reach a pipeline without the owner; loose means the call settles user-facing questions the plan's author was unsure of, which is the delegation the owner asked for and also where a wrong call shows most.
- **Q14. Which model makes the decisions, and what may one decision cost?** **Recommended:** the same model and effort as the orchestrator's window (`models.manager` and `efforts.manager`, opus and high by default), with optional keys to set the call apart; per-call limits stay at today's $3, 25 turns and 8 minutes, as constants in code (D12). [confidence: high] [anchor: bin/lib/epic-manager-model.ts:18]
  - **Stakes:** user — a cheaper model would cut the cost of each decision and is the owner's to choose, never a default; what a call really costs is unknown until `f2` logs it.
- **Q15. Which repo, when the command is run outside one?** **Recommended:** the current repo first; then `--repo <name>`; then a repo name that appears in the words when exactly one known repo matches; otherwise it lists the repos it knows and stops. [confidence: medium] [anchor: adjacent: bin/lib/manage.ts:7]
  - **Stakes:** user — a wrong guess starts an orchestrator on the wrong repo; the first thing it prints is the repo and the pipelines it covers.
- **Q16. Corrections typed in a pipeline's window, and drafts for the flow repo.** **Recommended:** any flow session can append to the learnings log, and the pipeline's redirect reference gains one line telling it to; an issue for flow drafted from another repo is written to a file with the command to file it, because the issue helper files only in the repo it runs in. [confidence: medium] [anchor: bin/flow-create-issue.ts:11]
  - **Stakes:** user — without the pipeline-side line, most corrections (they are typed in pipeline windows) never reach the log.
- **Q17. Should an approved plan continue by itself?** Carried from the earlier draft, and corrected: the last draft offered "approve, then clear" for any approval, which cannot work when the orchestrator approves. **Recommended:** yes. An approval the owner types in a pipeline's window stops for a fresh context only when it asks for one, as today's stop does. An approval from the orchestrator never asks for a clear: no session can clear itself, and the orchestrator does not type into a pipeline's pane. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-pipeline/references/phases/step-04-approval.md:142]
  - **Stakes:** both — a pipeline the orchestrator approves always implements on its planning context; each run's cost is logged by who approved its plan, so a rise against the $46.42 median shows without anyone asking, and the remedy, a restart in a fresh context, is a candidate follow-up (section 3.11).
- **Q18. Do announcements stay opt-in?** They fire only when `FLOW_NOTIFY=1` is set. **Recommended:** keep the opt-in for desktop notices; a pipeline waiting on an unavailable orchestrator writes that into its own state, so `flow ls` and the status table show it with no setting. [confidence: medium] [anchor: adjacent: bin/flow-notify.ts:10]
  - **Stakes:** user — an owner who never set it gets the list and no desktop notice, including for a PR whose orchestrator has died.
- **Q19. Does follow-up capture run in a repo with no orchestrator?** **Recommended:** yes; capture is one append with no model, and the ledger is read whenever an orchestrator is next started there. [confidence: medium] [anchor: adjacent: bin/flow-untracked.ts:15]
  - **Stakes:** system — a ledger nobody reads grows; entries older than 90 days are shown once and then archived, except an after-merge duty that is not done.
- **Q20. Should a plan with an unanswered "needs user input" question block an approval mechanically?** Reversed from the last draft, which left it to the decision rules. **Recommended:** yes, from the first version — the check exists, costs no tokens, and runs before every approval with the others in `checkPlanPreconditions`; the plan is redirected to answer its question or comes to the owner. [confidence: high] [anchor: bin/lib/exec-review-preconditions.ts:348]
  - **Stakes:** user — no plan is approved past its own open question; some come to the owner that the last draft would have let the orchestrator answer.
- **Q22. Unfinished work.** Section 3.11 lists each item. **Recommended:** drop `f7-merge-grant`; fold `f6-followup-routing` into this epic and drop its pipeline; close the old epic and PR #816; keep the two Google-plan pipelines outside; fold issue #1007 into `f2`; decide the modernize epic separately. [confidence: medium] [anchor: weighing: footprint — both old features are built on grants and rulings, which this epic deletes]
  - **Stakes:** both — the owner cancels or keeps those pipelines; this design touches none of them.
- **Q23. New epic rather than an amendment.** **Recommended:** new epic. [confidence: high] [anchor: user: "The owner's default is a new epic"]
  - **Stakes:** system — an amendment would rewrite a manifest under a running sequencer.
- **Q25. One repo per window.** Both reviewers argued for one window across repos. **Recommended:** as the owner agreed, one per repo first; state is keyed by repo and decisions are made per packet, so widening later is a wider scope, and it is listed as a candidate. [confidence: high] [anchor: user: "i'm ok starting with per-repo first"]
  - **Stakes:** user — two repos mean two windows, two status tables and two sets of limits, which is the owner's situation today.
- **Q26. Is the direction supported by evidence, or only chosen?** Chosen. The field evidence shows the manager's and driver's defects and that pipelines wait on the owner; it cannot show that a product-seat decision call approves well, and two of the four flow plans that waited longest are ones this design recommends dropping. **Recommended:** use `f2` and `f4` together on one repo for a week before launching `f5`, so the trial covers the merges it releases and the audit as well as plan approvals; launch this epic's features no more than two at a time until then; read the count of approvals later reversed, `f4`'s record of how each open step ended, the record of every decision's packet size, cost, time and whether a verdict came back, what the Claude judge took from the second model's read, how many PRs merged on auto against how many waited for it, the share of approvals that carry conditions, what replies in a debate cost (the judge's model for them is revisited from that), and what the window's own turns cost per day. [confidence: medium] [anchor: weighing: reversibility — `f2` and `f4` can be used, judged and stopped with `flow manage --stop` before the epic features are built]
  - **Stakes:** both — if its approvals are poor, or most PRs still come to the owner at the gate, the epic features would be built on a judge the owner does not trust or does not benefit from.
- **Q28. When is a waiting plan "parked"?** **Recommended:** a pause already older than 7 days when the orchestrator first sees it is listed with a recommendation and needs the owner's word ("drive these"); the age is a config key. On day one this means the oldest waiting plans, the most visible backlog, still come to the owner. [confidence: medium] [anchor: weighing: risk — two of the four flow plans that had waited about 20 days are recommended for dropping in section 3.11]
  - **Stakes:** user — a shorter age leaves more for the owner to wave through on day one; a longer one risks committing a pipeline run to work the owner parked on purpose.
- **Q33. Where is the pipeline's side of a debate kept?** A fresh agent keeps no memory, so "the thread so far" has to be on disk, and a pipeline's reply reaches the window today only as a message in the window's own conversation. **Recommended:** while an exchange is open, the pipeline's turn-end hook appends the turn's last message to a thread record keyed by pipeline and pause, and the waiter treats a new reply as a change; the window never retypes a reply — the hook already receives that message, so nothing depends on the pipeline remembering a helper call. [confidence: medium] [anchor: bin/flow-stop-guard.ts:91]
  - **Stakes:** system — one branch in the stop hook and one line in the pipeline's message reference; a reply spread over several turns is recorded as its last turn only, so the reference tells the pipeline to put its whole answer in the turn it ends on.
- **Q39. How soon does a running pipeline obey a hold?** A hold sent to a pipeline that is building tells it to stop at its next pause, so that a pivot does not pay for a full run of dropped work (D6). Not verified: how soon a session in the middle of a long turn reads a message sent to it. **Recommended:** promise "at its next pause" and no sooner; have `f5`'s plan measure delivery on a live pipeline and write down what it finds; reuse the existing `needs-human` pause and its resume, with no new phase. [confidence: low] [anchor: bin/lib/state.ts:1203]
  - **Stakes:** system — if a busy session reads the message only when its turn ends, a hold saves less than hoped and turning auto-merge off is still what stops the merge.
- **Q49. Who writes the owner brief?** **Recommended:** code writes every fact and copies a judge's pick word for word; the window adds only a marked pick, confidence and one line of why, and only where no judge has looked — footprint and risk: the last time the window wrote its own view of an escalation it was wrong once and paraphrased every one (issue #1143), and the status report was moved into code for that reason. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-manage/references/decision-rules.md]
  - **Stakes:** user — a free-written brief reads better and can be confidently wrong about what to do next, which breaks truthfulness, the product brief's precondition.
  - **Flips if:** the marked picks turn out to be the only part of the file the owner reads.
- **Q50. What does chat show for an escalation?** **Recommended:** the full text goes word for word into the owner brief; chat gives the pipeline, the text's first line and where to reply, and the escalation counts as shown only once both are written; a reply then has to name the pipeline or the PR, even when only one escalation is open — it keeps the owner's three-line limit and takes the window's paraphrasing out of the path. [confidence: medium] [anchor: adjacent: bin/lib/manager-ctl-outbox.ts:155]
  - **Stakes:** user — an escalation the owner sees only as one line could be answered without being read; printed in full, every wake is long again.
  - **Flips if:** the owner answers escalations from the chat line without opening the file.
- **Q51. `f15` also depends on `f10`, and `f7` stands without `f4` and `f5`.** The request named one edge for each. **Recommended:** for `f15`, yes, add the edge — its acceptance criterion writes to a file only `f10` creates, and in the suggested order `f10` lands long before it, so nothing waits longer. [confidence: high] [anchor: user: "Its opinion goes to the design window and a summary to the brief"] One reviewer asked whether `f15` needs `f5` at all, since the design pause exists today; that edge stays as asked. For `f7`, no — keep the one edge the owner asked for, and have the entry say what a covered pipeline and a merge mean when `f4` or `f5` is not there; the order puts both first anyway. [confidence: high] [anchor: user: "depends on f10-owner-brief"]
  - **Stakes:** system — without the edge a launch out of order builds a summary with nowhere to go. For `f7`: with the edges back, the ledger is again behind the epic features, which is what the split removes.
- **Q52. Does the week of use before `f5` stay?** **Recommended:** yes, keep it; change only the pace, from one feature at a time to two — the five days ran without `f4`, so they say nothing about releases or the audit of test steps, and `f10`, `f11`, `f12`, `f9` and `f3` fill that week. [confidence: medium] [anchor: adjacent: Q26]
  - **Stakes:** both — skip it and the epic features rest on a gate judge nobody has watched; keep it and `f5` starts a week after `f4` at the earliest.
  - **Flips if:** the owner says the five days were that trial.
- **Q53. When does a suggestion for a running pipeline expire?** **Recommended:** at a pause it dies with that pause; for a running pipeline it lasts until the pipeline next pauses, finishes or gets a newer suggestion — bound to every phase change it would be dead before the owner read it. [confidence: medium] [anchor: weighing: risk — a stale text reaching a pipeline in a later stage is limited by the check on receipt]
  - **Stakes:** user — too short and `ok` keeps failing; too long and an old idea lands on new work.
  - **Flips if:** `f5`'s measurement shows a busy pipeline reads a message only at its next pause.
- **Q54. The order asked for, or one with fewer shared files?** Both cross-model reviewers and a product critique of this amendment's plan raised it; no edge changes either way. **Recommended:** the owner's call; the file keeps the order asked for. The alternative: `f10` beside `f3`, then `f4` beside `f12`, then `f11` beside `f14`, then `f9`, with the rest as asked. It keeps two at a time, keeps the four features that edit the wake protocol, send path and status report mostly apart, and brings one-word acceptance forward from step 7 to step 3, since it needs only `f10` and `f3`. What `f3` shares with `f10` was not checked. [confidence: medium] [anchor: weighing: risk — `f4` and `f10` both edit the status report and the wake protocol]
  - **Stakes:** user — with the order as asked, pasting suggestions by hand goes on until after `f6`, and the first pair will need a rebase.
  - **Flips if:** the owner wants `f4` merged as early as possible so that the week of use starts.
- **Q55. Which plan-approval setting does the week before `f5` run in?** Both cross-model reviewers of this amendment raised it. **Recommended:** `decide`, for that week — with `advise` the owner still approves every plan, so the week would test advice again and not whether the orchestrator can approve in the owner's place, which is what `f5` builds on. The setting is one line in `~/.flow/config.json`, covers every repo on the machine, and is undone by removing it. [confidence: medium] [anchor: bin/lib/manager-config.ts:20]
  - **Stakes:** both — in `decide` a plan the owner would have stopped can start building, at about $46 a run until it is stopped; in `advise` the epic features rest on approvals nobody has tried.
  - **Flips if:** the owner wants to keep approving every plan for good; then `f5` should be planned around advice.

**Closed.**

- **Q1 (closed by the owner). The command and flag.** `flow manage "<what to drive>"` drives, there is no `--drive` flag, `--watch` is the dry run and `flow manage --stop` stops it (D1).
- **Q2 (closed). May the orchestrator tick a test step it has verified itself?** Not now. The owner accepted the audit instead (D5). Ticking returns as a candidate if `f4`'s record shows the owner ticking without looking (section 3.11).
- **Q3 (closed by the owner). Read-only production checks.** Only commands the repo lists in a committed file, after a merge and when the owner asks (D8).
- **Q5 (closed). A fresh call or the window's own judgment?** The fresh call, on the owner's condition that the other option stays easy to reach. The condition is met by the file contract (D3).
- **Q7 (closed). The one-way screens.** Every hit is logged. The reviews narrowed the word screen to commands and cut the per-repo list (section 3.18, Q41), and the owner let an additive migration through (Q47). Expect, plainly: on econ-data up to 11 in 40 PRs will come to the owner at the gate because they apply an infrastructure change on merge, plus any destructive migration.
- **Q8 (closed by the owner). The limits.** 5 exchanges with one pipeline's agent at one pause, and only that pipeline stops; 30 pipeline runs committed; no limit on messages across pipelines (D4).
- **Q21 (closed by the owner's fourth round). The gap between `f2` and `f4`.** No longer a gap: a pipeline keeps its auto-merge setting by design (D5). Until `f4` lands the orchestrator releases nothing and no step is sent back.
- **Q24 (closed). Epic size, and where to cut.** "i'm not concerned about size". Eight features stay, and `f3` stays a separate, deletion-only pipeline.
- **Q27 (closed by the owner). Releasing a PR that has an unticked step.** One reply in the orchestrator's window, checked by the merge guard's own grammar, with or without a step unticked (D5).
- **Q29 (closed by the owner). The day's limit on decision calls.** $300 a day per repo, as a backstop against a runaway (D4).
- **Q30 (closed by the owner). What the gate audit may send back and correct.** As recommended (D5, D13).
- **Q32 (closed by review). The replay that compared two decision modes.** Not built (D3).
- **Q34 (closed by review). When does a recurring pipeline error become a learning?** No counter. Errors are logged by type and grouped at "review learnings" (D13).
- **Q35 (closed by the owner). A second model on the orchestrator's own judgments.** Advisory by default where the orchestrator judges fit, or `off`. The review cut `watch` and `blocking` (D14).
- **Q36 (closed by the owner). Which merges wait for the orchestrator.** A pipeline's auto-merge flag is respected, the orchestrator turns it off only on named triggers, and it releases any covered PR whose auto-merge is off (D5).
- **Q37 (closed by the owner). What resets the two limits.** Naming a pipeline in the orchestrator's window resets its count; a line typed there that is not a question resets the committed runs (D4, Q48).
- **Q38 (closed by the owner). Who runs the routine wake.** The window, as one helper command; the waiter may run it later if the trial supports it (section 3.17).
- **Q42 (closed by the owner). One way of deciding, and the record.** One reader behind the file contract, every decision kept on disk, no replay (D3).
- **Q44 (closed by review). A record of the owner typing in a pipeline's own window.** Not built: unverified, and new surface. A pipeline the owner answers directly moves past its pause, which resets its count (D4).
- **Q47 (closed by the owner). An additive migration merges without the owner.** As recommended: a migration stops a merge only on `DROP TABLE`, `DROP DATABASE`, `DROP SCHEMA`, `DROP INDEX`, `TRUNCATE` or `DROP COLUMN`. The owner: "ignore my "start strict" language. don't make it more strict than it is today." Infrastructure and workflow files are the one place left that is stricter than today, and he can drop it (section 3.18).
- **Q48 (closed by the owner). Does a question typed in the orchestrator's window reset the count of committed runs?** No: "i agree that asking a question should not reset the cap". A check with no model decides what a question is; the exchange count for one pipeline keeps its rule and does not use that check (D4).
- **Review cadence (closed).** The cross-model review runs "before the final plan is merged or if we make major changes throughout". It ran on `11a1589`, on `44798d0` and, last, on `bc6da2f`; that record is under `## Decision analysis`.

- **For the owner's information, no decision needed.** This revision ran no command against another pipeline and changed nothing outside this epic's directory. It read no other repo and opened no new published source. Three things in it go beyond the owner's and the reviewers' words, all in Q45: the reading of "dependents in flight", that the gate check's new findings apply only to covered pipelines, and that a release is a record and not a change to the flag. Three readings made in this revision are named in the review record: G4, G6 and G9.

## Request vetting

- **Hypothesis:** A thin window per repo and one decision helper (a fresh model call per judgment, behind a file contract), trusted by the orchestrator's name and bounded by mechanical checks, a pre-send check and two limits, can replace the manager, the per-epic driver and the sequencer, and can take gate work off the owner by sending runnable test steps back to the pipeline and by taking over only the merges that need a second look; this is false if a fresh agent misses what a driver with full context caught, if it approves plans the owner would have stopped, if the screens and the audit still send most work to the owner, if the triggers leave risky work on auto, or if the owner cannot tell what it will do.
- **Case against:** A fresh agent sees only its packet, and the published case for one shared context is direct: agents that decide without the full trace make conflicting decisions [anchor: https://cognition.com/blog/dont-build-multi-agents]. Every catch in the field record came from a driver with a long context, and the judge that replaces it has reached no verdict in the field; whether a packet fits the per-call limits is unmeasured [anchor: bin/lib/exec-review-packet.ts]. A long-lived deciding session is no safer: it re-buys its context on any wake that misses the one-hour cache [anchor: docs/token-spend-analysis.md]. Relief on day one is small: the parked rule sends the oldest waiting plans, the most visible backlog, back to the owner, and up to 11 of 40 sampled econ-data PRs stop at the path screen for an infrastructure file. Leaving clean PRs on auto means the fit check runs only where a fixed list of triggers fires, so a PR that passes its tests and fits the product badly still merges unseen [anchor: bin/flow-gate-decide.ts]. The gate audit puts a model outside the pipeline in front of test-step text, where the merge guard exists because a supervisor relabelled steps and merged a broken feature [anchor: bin/flow-merge-guard.ts]. The owner's confirmation of an override moves from a form in the pipeline's window to parsed text, and both a send-back and a release cut across the pipeline's rule that a `gated` verdict is terminal [anchor: skills/pipeline/flow-pipeline/references/phases/step-09-gate.md]. The judge is told to settle its concerns as conditions, so conditions are the normal shape of an approval, and each becomes a test step the pipeline itself ticks. An owner's merge token can live for 24 hours, where the guard's own comment calls 30 minutes generous. The window's own turns sit outside every limit, and nothing has measured them [anchor: bin/flow-manager-wait.ts]. Each reply in a debate is a fresh call that reloads the packet, so five exchanges cost five full reads. The alternative not taken is to judge at the edge: each pipeline calls the same judge at its own pause, with no message between sessions to go wrong. And flow has already deleted a model-driven loop, in PR #420, because the owner found it confusing and could not steer it [anchor: .flow/epics/re-design-epic-manager-agent/design.md]; two limits with reset rules, two screens, merge triggers, a hold and a second model are many ways to lose track of why it did something.
- **Sources:** https://cognition.com/blog/dont-build-multi-agents, https://cognition.com/blog/multi-agents-working, https://www.anthropic.com/engineering/multi-agent-research-system, https://www.trychroma.com/research/context-rot, https://arxiv.org/abs/2505.06120, https://arxiv.org/abs/2605.23296, https://arxiv.org/abs/2404.13076 and https://arxiv.org/abs/2502.04313, each opened while this design was written; https://platform.claude.com/docs/en/build-with-claude/prompt-caching as recorded in `docs/token-spend-analysis.md`; otherwise flow's own source, its design history and this machine's run records
- **Amendment of 2026-12-28:** Five days of use on one repo support the direction and show the gap: the judge was useful at first questions and mostly added owner load at plan review, and the owner still had to ask what to do next. The added features are unproven, four of them edit the same wake loop, and none has the gate record `f4` will keep, so the week of use before `f5` stays.
- **Verdict:** adopt-with-conditions: build one way of deciding behind a file contract and keep every decision on disk with what it read, its cost and its outcome; keep the judged document whole and its neighbours as verbatim extracts, with a sibling's tasks for shared files in full; answer "what will it do" with one status line that shows both counts and the day's spend, a decision log that gives each reason, and watch mode; screen commands, not prose, and stop a merge for the owner only on an infrastructure or workflow file or a destructive migration; respect each pipeline's auto-merge flag, turn it off only on the named triggers, and let the orchestrator release any covered PR it approves; amend the pipeline's gate contract by name for a logged send-back and release; let the audit send steps back and never tick one, and check an owner's merge reply with the merge guard's own grammar; let the second model advise and not block; deliver `f2` then `f4` and use both on one repo before launching `f5`

## Decision analysis

**Fork 1: who makes a judgment, a fresh agent or the window with everything
it has seen?**

The owner's question, on the last draft: would a fresh call for each
decision perform worse than "a single context that has broad awareness of
everything that's going on", which does not rely on "heavily truncated
output from subagents"?

- **The window's own context (Option 8).** Downstream: `f2` builds a wake
  loop that reads and judges, a feature like the old `f8` comes back to
  keep that context usable, and decisions cannot be replayed.
- **A fresh call with no window (Option 9).** Downstream: `f2` becomes a
  watcher and a packet builder, steering needs its own commands, and `f9`
  has no window to capture corrections in.
- **A fresh call behind the window (Option 11).** Downstream: `f2` builds
  one helper with a packet file in and a verdict file out, and one reader;
  the standing records live in `f2`; `f4`, `f5` and `f7` each add one kind
  to the same helper; the window could be added as a second reader later.

The published evidence, quoted source by source in `design-history.md`,
does not favour "fresh" or "one context" as such. It is against two
specific things: a judge that is handed a summary (Cognition 2025, arXiv
2605.23296), and a context that grows without limit (Chroma 2025, arXiv
2505.06120). None of it was measured on flow. This design answers the
first by never handing the judge a model-written summary: the judged
document is whole, its neighbours are verbatim extracts, and every file
is one read away. It answers the second by not judging in the window.

The trade-offs side by side, and what a wake costs with and without a warm
cache, are in `design-history.md`. In short: a fresh call is consistent,
can be replayed and is unaffected by a clear, and it loads the whole
packet every time; the window knows everything said until a compaction,
cannot be replayed, and is cheap only while its cache is warm.

The first and third branches share the window, and the second and third
share the call; as ways to make one judgment they are exclusive. Ranking:
**fresh call behind the window > window alone > call alone**. The owner
accepted this on the condition that switching is easy. The review cut the
second reader and its key: the condition is met by the file contract, and
a second production path that nothing has yet shown to be needed would
have to be tested for ever. What would bring the window in as a reader is
the trial's record: conflicts between pipelines that the fresh call missed.

**Forks 2 to 7** were settled in earlier rounds and are given here by
their ranking; their branches are in `design-history.md`, section 9.

- _Fork 2, where the old machinery is deleted:_ **mixed > all inside the
  replacing feature > all at the end**. `f2` removes every caller of the
  old path, `f3` deletes the files nothing calls, and the sequencer loop
  and the driver skill go inside `f5` and `f6`.
- _Fork 3, epics as a mode and epic changes:_ **two features > one**.
  `f5` is usable alone, and `f6`'s self-merge rule gets its own review.
- _Fork 4, does merging land in the first version:_ **in `f4` > in
  `f2`**. The trial waits for `f4` so that it covers both.
- _Fork 5, a feature for the standing records:_ **folded into `f2` > a
  lean `f8`**. The packet reads them from the first day.
- _Fork 6, where the audit of test steps lives:_ **inside `f4`'s gate
  decision, with the skill fix through `f9` > a feature of its own > the
  pipeline's review step only**. `f4` already reads the steps.
- _Fork 7, how the fresh call is checked:_ **a record of every live
  decision > a replay of recorded pauses in `f2`**. The record measures
  what a replay would not: whether a packet fits the per-call limits and
  what a call costs.

**Fork 8: what does the second model's read do?**

- **It blocks.** Downstream: `f4` needs a rule for an unreachable agy, and
  each disagreement is one more interruption.
- **It advises.** Downstream: `f4` hands Gemini's read to the Claude judge
  and waits for it at the gate.
- **It watches, or is not built.** Downstream: a log field nobody reads,
  or nothing at all.

Exclusive for any one run. Ranking: **advises > not built > watches >
blocks**. The owner settled on advising. The last review cut watching and
blocking as values of the key; `off` is "not built", per repo.

**Fork 9: which merges wait for the orchestrator, and where is that
decided?**

- **Every PR it drives.** Downstream: `f4` holds every PR until a wake and
  a call, and a dead orchestrator stops every merge.
- **None.** Downstream: the fit check becomes a report with a revert as
  its remedy.
- **Where a trigger or the pipeline's gate check says so.** Downstream:
  `f4` builds the triggers, the gate check's findings and the release
  record; `f5` adds the two epic triggers; the fit check and the second
  model run only there.

Exclusive per pipeline. Ranking: **where a trigger or the gate check says
so > every PR it drives > none**. The owner settled the flag. The last
review moved the path check out of the waiter's polling into the gate
check and added a declared deviation as a finding there.

**Fork 10: what runs the routine wake, and where does the judge sit?**

- **The window, on every wake.** Downstream: every decision is visible in
  the window, and each wake spends its tokens.
- **The waiter as a dispatcher, with a chat opened on demand** (Gemini).
  Downstream: the waiter may send prepared messages, and the owner has no
  standing window.
- **Judge at the edge** (Opus): each pipeline calls the judge at its own
  pause. Downstream: no message between sessions carries a verdict, and
  nothing outside the pipelines debates them or re-plans across them.

The first two are complementary over time: the helper is the same and
only who starts it changes. The third excludes the first. Ranking: **the
window now, with judgments detached and several at once > the waiter as
dispatcher > judge at the edge**. The owner chose the window, and the
review's fixes for its named failures are taken (section 3.17). Judge at
the edge is today's executive without its grant; it stays the named
alternative if the trial shows messages between sessions failing.

**Verdict:** a thin window with one decision helper and one reader, a
fresh call, started detached; mixed deletion; two epic features; the
release, the audit of test steps and the second model's advisory read in
`f4`; a record of every decision in place of a replay; a respected
auto-merge flag, turned off only on named triggers, with the pipeline's
own gate check deciding what else waits; and no `f8`. It feeds the
`Proceed` recommendation below.

### Review history

The amendment of 2026-12-28 is the eleventh revision: it adds D15 to D20
from five days of use, and its review is recorded at the end of this
section. The tenth is described next.

This was the tenth revision of this design. The first two (`507593d`,
`b0f8958`) answered the owner's first question and recommended fixes in
place. The owner's first redirect set the direction (`892877e`); a
cross-model review moved judgment into a fresh call (`7ea595a`); his
second redirect gave the limits, the audit and the question about a
second model (`11a1589`); a second review was reconciled in `fb0ea92`;
his fourth round settled the merge rules and the limits (`44798d0`); a
third review was reconciled in `9edf175`; his fifth round closed Q47 and
Q48 (`bc6da2f`); and the last review, of that commit, is applied here
and recorded below (`design-history.md` has the earlier ones).

### Cross-model review (AGY)

The last review, of `bc6da2f`: Gemini 4 Carbon (Medium) and Claude Opus
5.5 (High), deep tier, each engaging all seven lenses (7/7). The bar for
acceptance was a defect: something that contradicts the source, the
owner's words or another part of the design, or that erodes a safeguard.
"Both" marks a point the two raised independently. The record of the
review before it, of `44798d0`, is in `design-history.md`, section 8.

Accepted:

- **G1 (both).** An approval with conditions no longer turns auto-merge off: each condition becomes a test step, and the gate check stops a covered PR that lacks one (D5).
- **G2 (Opus).** The owner's release token is bound to its escalation and the PR's head, counts only while that escalation is open, and dies after 24 hours (D5).
- **G3 (Opus).** Evidence for a sent-back step is written by a helper that runs the command, and the gate check accepts only that record (D5).
- **G4 (both).** A reply that fails the merge grammar is neither a merge nor a redirect. Intent is read from the leading clause; `unless`, `except`, `wait` and `hold` join the blocker words, which are tested over the whole line, so that "merge #1120, if staging passes" does not merge (D5).
- **G5 (Opus).** Nothing refuses to decide while the owner types. The packet takes his lines when the call starts, and a verdict is not sent, and is judged again, if he has typed since (D3).
- **G6 (both).** How the window is woken is stated from the source, one wake covers a batch of verdicts, and the trial reads the window's own spend. Applied with one correction: only the waiter is a task of the session and judgments are detached processes, because a task per judgment would wake the window once each (section 3.17).
- **G7 (Gemini).** Judgments on plans whose files or directories intersect run one after another (section 3.17).
- **G8 (Gemini).** Verified. A PR whose UI review did not run or is stale comes to the owner, and no `merge` is sent that the guard would refuse (D5).
- **G9 (Gemini).** True in part: the guard refuses, and the pipeline then repairs itself with a commit that voids a release. `f5` writes the epic row when it binds (D6).
- **G10 (both).** The early start of the second read and its head tracking are cut (D14, Q46).
- **G11 (both).** A shared directory counts as overlap and an overlapping sibling's plan goes in whole; a screen stop is marked apart from a judge's escalation; stable documents come first in the packet; the trial reads what debate replies cost; a production check says when it runs; the transport of a message is stated (D2, D3, D8, section 3.16).
- **G12.** Request vetting's case against gains the three points named.

Overridden:

- **W1 (both). Drop the strict screen on infrastructure and workflow files.** The owner was told this is the one place stricter than today and that he could drop it; he replied "i agree with everything else". Every hit is logged.
- **W2 (both). Defer the second model until the trial shows a miss.** The owner chose advisory and asked only that it not repeat the pipeline's reviews. G1 and G10 shrink it, and one setting turns it off (D14).
- **W3 (both). A dispatcher with no model; judge at the edge; keep the orchestrator off the merge path.** The owner chose the window twice and wants the orchestrator to merge what it approves. G1 takes the part that keeps clean PRs on auto.
- **W4 (both). Cut production checks; fold `f3` into `f2`; start `f5` and `f6` sooner; cut the hold; cut drafted flow issues; `parkedAfterDays` as a constant.** Each was decided by the owner or overridden in an earlier round for reasons that still hold; `f5` needs `f4`'s release.
- **W5 (Gemini). Gate a PR on auto whose changed files differ from its plan's task list.** Pipelines routinely touch files a plan does not name, and the owner chose to respect the flag. G1's condition check covers the field case.
- **W6 (Gemini). More destructive verbs in the word list; exempt test assertions.** Left to `f2`'s plan, with the logged record.

### Cross-model review of the 2026-12-28 amendment (AGY)

Gemini 4 Carbon (Medium) and Claude Opus 5.5 (High), deep tier, each 7/7
lenses, on the amended design. "Both" marks a point the two raised
independently. Only points about the amendment were in scope: those against
decisions the owner had already settled (the auto-merge flag, the
infrastructure screen, the second model at the gate, judging at the edge)
were not reopened. The same two models had reviewed the amendment's plan
first; what that changed is already in the text above.

Accepted:

- **A1 (both).** The five days ran with plan approval set to advise, so they did not test the orchestrator approving for the owner. Section 3.20 says so, and Q55 asks which setting the week before `f5` uses.
- **A2 (Gemini).** A bare "yes" no longer answers an escalation once `f10` shows it as one line. Section 3.9 says what to type, and `f10` prints the exact reply.
- **A3 (Opus).** Three facts written earlier in this document have moved. Section 3.20 lists them; the merged features' text is left as it was.
- **A4 (Gemini).** The product brief is cut in the packet `f5` reuses as well. Noted at issue #1006.
- **A5 (both).** `f4`, `f10`, `f11` and `f12` share files. Already Q54; the order is the owner's.

Overridden:

- **X1 (both). Cut or defer `f12`, `f13`, `f14` and `f15`.** The owner asked for each by name after using the orchestrator. They come after what they need, most of them after the week of use, and an unstarted feature can still be dropped.
- **X2 (both). One note in place of up to 3 rounds.** The owner asked
  for up to 3, at both pauses. At most one message may change the plan,
  carried by the last of the 3 calls, an opinion with nothing new is not
  sent, and the owner may answer at any time.
- **X3 (Gemini). No marked advice from the window.** It is Q49, with the recommendation and what would change it.
- **X4 (both). Put epics before the owner brief, or build `f4` alone.** Not the owner's order. `f5` waits for the week of use in any order.
- **X5 (both). Count the window's own spend toward the day's limit.** Outside this amendment; the trial reads that spend (section 3.16).

One point from the review of the amendment's pull request was not taken: a
new edge from `f4` to `f13`, so that the second-model read cannot be left
unwired. The owner named one edge for `f13`; `f4` wires the read into it
when `f13` already exists.

## Recommendation

Proceed — one orchestrator per repo is the direction the owner chose and the only option that decides on the owner's behalf with one thing to talk to; the first version that delivers the goal is `f2` then `f4`, built one after the other and used together on one repo before `f5` is launched (Q26); every judgment goes through one helper and one fresh call, a pipeline's auto-merge flag is respected, the pipeline's own gate check decides what waits and the orchestrator releases what it approves, the gate audit is what moves test steps off the owner, and two questions need the owner before the amendment of 2026-12-28 merges: the build order (Q54) and the plan-approval setting for the week of use (Q55). The amendment of 2026-12-28 keeps that recommendation and puts the owner brief beside `f4`, because what the owner missed most in use was not a decision but knowing what to do next.

## Plan risks

The weakest assumption is that a decision call returns a verdict within its limits on a gate packet: calls at first questions and plan review have returned verdicts in use, but no gate packet has been tried, so `f2` keeps every call's size, cost and outcome from its first day and the trial reads that before anything is built on it. The second was that `f2` could be reviewed as one change; its plan could not hold that, so it was split into `f2` (the decision helper with its checks) and `f2b-orchestrator-window` (the window with its messages), and `f4`, `f9` and the trial wait on the second half. The third is that a fixed list of triggers picks the right merges to take over; the trial's count of PRs merged on auto against PRs that waited, by reason, is what shows whether it does. The fourth is that a send-back and a release travel reliably between sessions across the amended gate contract; if the trial shows them failing, judging at the edge is the named alternative. The amendment adds one: `f4`, `f10`, `f11` and `f12` edit the same wake protocol, send path and status report, so if the first pair conflicts badly they are built one at a time.
