# Failure recovery

Three sections:

- **(a) Per-step failure recovery** — what the supervisor does when
  a step fails mid-pipeline. Used live in PR 2.
- **(b) Resume-from-disk** — what the supervisor does when invoked
  with `--resume` after a Claude Code crash. Pinned here for PR 9;
  the `--resume` entry-point is not yet wired in PR 2.
- **(c) No-retry escalation variants** — the full procedures for the
  three no-retry escalations (`branch-mismatch`, `terminal-regression`,
  `task-tool-unavailable`), read on demand from the trigger table in
  `references/phases/failure-paths.md` rather than kept inline there.

## (a) Per-step failure recovery

The general rule: **prefer escalating to human over silent retry**.
Each step that fails has a bounded retry budget; once exhausted,
print `NEEDS HUMAN: <reason>`, leave the worktree + PR intact, and
end the turn. The user attaches to the tmux window and types a
redirect to recover.

| Step          | Failure                                                                                                                                                                                                            | Budget                                                                                                       | Action when budget exhausts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 — triage    | classification ambiguous after 1 clarifying question                                                                                                                                                               | 1 question                                                                                                   | Escalate: `NEEDS HUMAN: triage-ambiguous`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 1 — triage    | request names surfaces and domain terms absent from this repo                                                                                                                                                      | 1 question                                                                                                   | Escalate: `NEEDS HUMAN: wrong-repo`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 1 — triage    | first `flow-state-update` returns no-state-file while `FLOW_SLUG` is set                                                                                                                                           | ~3 retries                                                                                                   | Escalate: `NEEDS HUMAN: state-file-missing-on-start`. End — never work inline on the base branch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2 — worktree  | `flow-new-worktree` non-zero exit                                                                                                                                                                                  | 1 attempt                                                                                                    | Escalate: `NEEDS HUMAN: worktree-create-failed: <stderr>`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 3 — plan      | `/flow-product-planning` exits without writing `<worktree>/.flow-tmp/plan.md`                                                                                                                                      | 1 retry                                                                                                      | Escalate: `NEEDS HUMAN: plan-missing`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 4 — approval  | user input ambiguous                                                                                                                                                                                               | 1 clarifying question                                                                                        | Ask the question; if still unclear, escalate: `NEEDS HUMAN: approval-ambiguous`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 5 — implement | `/flow-new-feature` exits without committing + pushing + opening PR                                                                                                                                                | 1 retry                                                                                                      | Escalate: `NEEDS HUMAN: implement-failed`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 6 — verify    | `/flow-verify` exits without a clean pass                                                                                                                                                                          | **3 outer attempts**                                                                                         | Escalate: `NEEDS HUMAN: verify-exhausted`. The PR body's `## Test Steps` gets a pointer-only `> [!CAUTION]` block built by `flow-inject-evidence --caution-file` naming the local `verify-caution.txt`; no failure output is published (idempotent). End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 6 — verify    | UI-smoke bootstrap needs a test-user credential it can't infer, or a permission check refused access to it (driver skip `credentials-unavailable`)                                                                 | 0 attempts                                                                                                   | Write everything else verified into `.flow/ui-validation.json` + commit, then escalate: `NEEDS HUMAN: smoketest-needs-creds`. Run `flow-ui-login check --manifest .flow/ui-validation.json`: a `present: false` name needs setting in your shell env or the worktree `.env`; if both show `present: true`, auto mode or a permission rule refused the login (a flow-launched run pre-approves `flow-ui-login test-account`; a session started outside flow does not); a refusal that repeats usually means a deny/ask rule in your own Claude settings matches `flow-ui-login` or the chrome-devtools fill tool — remove it, then retry. A pipeline started before the upgrade picks up the pre-approval only after `flow feature resume <slug>`. Nothing is lost. Reply `done` to retry once, or `flow feature resume <slug>`. End. |
| 7 — ci-wait   | hard cap reached, CI still pending                                                                                                                                                                                 | 20 min cap                                                                                                   | Escalate: `NEEDS HUMAN: ci-hang`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 7 — ci-wait   | CI red                                                                                                                                                                                                             | **3 fix-loops total**                                                                                        | Escalate: `NEEDS HUMAN: ci-fix-exhausted`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 8 — review    | `/flow-pr-review` finds critical issues                                                                                                                                                                            | **2 fix-loops total**                                                                                        | Escalate: `NEEDS HUMAN: review-fix-exhausted`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 8 — review    | `/flow-pr-review` exits non-zero                                                                                                                                                                                   | 1 retry                                                                                                      | Escalate: `NEEDS HUMAN: review-failed`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 8 — review    | `flow-post-findings` / `flow-reply-pr-comments` refused with `pr-not-owned`                                                                                                                                        | 0 retries                                                                                                    | Log one line; non-fatal, continue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 9 — gate      | `gh pr view` fails or returns unparseable JSON                                                                                                                                                                     | 1 retry                                                                                                      | Escalate: `NEEDS HUMAN: gh-error: <stderr>`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 9 — gate      | PR `CLOSED` without merge                                                                                                                                                                                          | 0 attempts                                                                                                   | Escalate: `NEEDS HUMAN: pr-closed-without-merge`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 10 — merge    | `flow-merge-guard merge` fails (exit 3, `merge-failed`)                                                                                                                                                            | 1 retry                                                                                                      | Escalate: `NEEDS HUMAN: merge-failed`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 10 — merge    | the `flow-merge-guard merge` call is refused by the guard itself (not CI-settling or a gate block) — `pr-not-owned`, `pr-not-open`, `auto-merge-disabled`, `phase-not-advanceable`, `checks-unrecognised`, `error` | 0 retries                                                                                                    | Escalate: `NEEDS HUMAN: merge-refused`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 10 — merge    | the `flow-merge-guard merge` call is refused by the permission system                                                                                                                                              | 0 retries                                                                                                    | Escalate: `NEEDS HUMAN: merge-permission-denied`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 10 — merge    | merge-resolver subagent returns without writing `.flow-tmp/merge-resolver-result.json`                                                                                                                             | 1 `SendMessage` continuation on a partial (`references/partial-result-continuation.md`), then 0 Task retries | Escalate: `NEEDS HUMAN: merge-resolver-missing-artifact`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 10 — merge    | merge-resolver Task spawn is denied by the permission system                                                                                                                                                       | 0 retries (one Task call per run)                                                                            | Escalate: `NEEDS HUMAN: merge-resolver-spawn-denied`. End.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| (any)         | a classifier-reviewed optional launch (detached `flow-spawn --detach`, UI app launch) is denied by the permission system                                                                                           | 0 retries                                                                                                    | Record a named skip of that pass and continue; never re-issue it through another form — except forced research (`--research`), whose denial is named in the plan summary's `**Needs attention:**` slot.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| (any)         | user types `cancel` / `abort` / `kill this`                                                                                                                                                                        | 0 attempts                                                                                                   | Run `flow-remove-worktree`, run `flow-browser-teardown --reap --record` (registry-driven reap; records its outcome in state.json and always exits 0 — never blocked, never swallowed) as its own standalone step, then author `TLDR="Cancelled at your request; nothing further will run."` and render the CANCELLED block via `flow-gate-summary --status cancelled --cleanup --why "<context>" --tldr "$TLDR" --lens "$(jq -r '.output.lens // "pm"' ~/.flow/config.json 2>/dev/null)" --untracked-file <(flow-untracked render --format gate --unfiled-only --uncapped)` — the helper records `phase: cancelled` itself, only after the block reaches stdout. End.                                                                                                                                                                |

### The verify outer-retry loop

`/flow-verify` has its own internal "run checks → fix → re-run" loop. The
supervisor's outer cap of 3 attempts fires only when `/flow-verify` exits
without a clean pass (it hit its own internal cap, or its
self-reported success failed the deterministic post-check at
`.flow/verify`). Each outer retry appends the previous attempt's
failure log to the next prompt so `/flow-verify` doesn't re-attempt the
same fix in a vacuum. At 30-min timeout per attempt, the worst-case
bound is **90 minutes** before escalation.

### The implement-fix loop

When CI is red (step 7) or review surfaces critical findings (step
8), the supervisor loops back to step 5 with `mode: fix` and the
failure log appended. The implement skill then writes a focused fix
commit on the existing branch and pushes — it does NOT open a new
PR. After each fix push, the supervisor returns to step 7 (CI wait),
not to step 8 directly: a fix can break CI just as easily as it can
fix the review finding.

The two fix-loop caps (3 for ci-fail, 2 for review-critical) are
counted independently. A pipeline can in principle do up to 3
ci-fix loops _and_ 2 review-fix loops before escalating.

Both counts live in `state.json` as `state.loops.ciFix` and
`state.loops.reviewFix` (bumped by `flow-state-update --increment-loop
ciFix|reviewFix`), not in the supervisor's context, so they survive a
compaction or a resume — see `references/phases/step-07-ci-wait.md` and
`references/phases/step-08-review.md` for the read-back and the gate.

### What "escalate" means

The order below is load-bearing: the NEEDS HUMAN block renders BEFORE
the state file's terminal transition, so a reader watching scrollback
sees the reason before the phase flips. All four steps are supervisor
actions with no user step in between, so no actor prefix is needed here
(compare the per-variant procedures in §(c) below, where the actor
alternates and each step names it). Shape rule:
`references/pause-output-contract.md` `## Step contract`.

1. Run `flow-browser-teardown --reap --record` (registry-driven reap;
   records its outcome in state.json and always exits 0 — never
   blocked, never swallowed) as its own standalone step — never
   `&&`-chained to the render below; a non-zero exit here is expected
   on the failure path and must not block step 2.
2. Render the NEEDS HUMAN block via `flow-gate-summary --status
needs-human --reason <tag> --cleanup` (carrying any inline context as
   `--why`). Author the TLDR/WHY per [TLDR and WHY authoring (product
   brief)](phases/shared-gate-contracts.md#tldr-and-why-authoring-product-brief). The helper
   emits `STATUS:` / optional `PR:` / `WHY:` /
   `NEXT ACTION:` / `CLEANUP:` / optional `FOLLOW-UPS:` rows above the
   sentinel; the
   sentinel line itself (`NEEDS HUMAN: <reason>`) remains byte-identical
   as the **final line** of the block. The helper records
   `phase: needs-human` itself, only after the block reaches stdout, so
   `flow ls` surfaces the stall.
3. Leave the worktree intact. Leave the PR intact. **Do not** call
   `flow-remove-worktree`.
4. End the supervisor's conversation turn. The user attaches and types
   a redirect (or runs `flow done <name>` to abandon).

A stuck turn can also reach `needs-human` with no render at all:
`flow-stop-guard` records the pause itself after 4 consecutive
same-phase stops (stops made while background work is still running
are exempt, capped at 30 per phase). The phase-log outcome reads
`stalled at <phase> after <n> blocked stops — reply <reply>`; the one
reply is `merge #<pr>` at `gating`/`merging` and `done` elsewhere.

The helper keeps one closed list of escalation classes,
`NEXT_ACTION_BY_REASON` in `bin/flow-gate-summary.ts`: each class has a
why line and numbered recovery steps. A `--reason` is `<class>` or
`<class>: <detail>`. A name that is not on the list (or no name) renders
under `unclassified` with its text kept as the detail, so an escalation
is never refused. A lint (`bin/escalation-reason-lint.test.ts`) checks
that every name cited in the skills and helpers is on the list. Two paths
grow the list: a new cap-table reason needs its own entry in the helper
first, and a general class is added by promoting a recurring catch-all
detail (below).

The list grows from evidence, not guesses. Each needs-human
`run.terminal` row in `~/.flow/telemetry/events.jsonl` records `reason`
(the class), `reason_detail` (the free text, cut to 200 characters) and
`reason_listed` (whether the name was on the list). Count what lands in
the catch-all:

```bash
jq -r 'select(.event=="run.terminal" and (.attrs | has("reason_detail")) and .attrs.reason=="unclassified") | .attrs.reason_detail' ~/.flow/telemetry/events.jsonl | sort | uniq -c | sort -rn
```

Count first-try misses with `select(.attrs.reason_listed == false)`.
Add a class only by promoting a recurring catch-all detail to a class,
with its recipe in the helper. Counts by class are reliable only for rows
that carry a `reason_detail` key: earlier rows hold free-text names, and
the 2026-11-08 rows from session `5eb920a4-f3c7-4bad-afa9-0fa51cf163e5`
came from the test suite — the filter excludes both.

Refusing an unlisted name (checked at the top of the escalation block,
before the snapshot and teardown run) is not built. Build it once at
least 20 needs-human rows carry `reason_detail` and more than 25% of them
have `reason_listed: false`.

The supervisor does **not** re-enter the failed step on its own
after escalation — `flow feature resume <name>` (PR 9) is the way
back in. So is replying `done` in the pipeline window itself (after a
`/clear` if you like, or with none at all): a `needs-human` pipeline
with a live worktree resolves the `awaiting-human` resume verdict (see
`## (b)` below, and the `awaiting-human` row in
`skills/pipeline/flow-pipeline/references/phases/resume.md`'s Resume mode table), not a
terminal re-render, and continues once you confirm the human step is
done. `flow feature resume` refuses while that same window's session
is still running — close the window first, then run it.

## (b) Resume-from-disk decision tree (pinned for PR 9)

When PR 9 lands, `flow feature resume <name>` re-enters the supervisor
into a tmux window whose Claude Code session crashed. The supervisor
must infer "what phase am I in" from the worktree + PR state, not
from any in-process memory (which is gone).

Each step in the 10-step pipeline has at least one inspectable
side-effect on disk or on GitHub. The supervisor walks the table
top-down and resumes at the first step whose precondition is **not**
met:

| Step             | Inspect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | If true, this step is done                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 2 — worktree     | the worktree path recorded in `~/.flow/state/<slug>.json` (originally printed by `flow-new-worktree`) exists and is a git checkout                                                                                                                                                                                                                                                                                                                                                     | yes                                                                                                 |
| 3 — plan         | `<worktree>/.flow-tmp/plan.md` exists and is non-empty                                                                                                                                                                                                                                                                                                                                                                                                                                 | yes                                                                                                 |
| 4 — approval     | `state.json` shows `phase` ∈ {`implementing`, `installing-skills`, `verifying`, `ci-wait`, `browser-retry-pending`, `reviewing`, `gating`, `merging`, `merged`, `gated`}                                                                                                                                                                                                                                                                                                               | yes                                                                                                 |
| 5 — implement    | `gh pr view` for the worktree's branch returns a PR (any state)                                                                                                                                                                                                                                                                                                                                                                                                                        | yes                                                                                                 |
| 5.5 — re-symlink | `state.json` shows `phase` ∈ {`verifying`, `ci-wait`, `browser-retry-pending`, `reviewing`, `gating`, `merging`, `merged`, `gated`} OR the worktree's `git diff --name-only origin/<default-branch>...HEAD` adds nothing under `skills/` or `agents/` (resolve `<default-branch>` from `git symbolic-ref refs/remotes/origin/HEAD`) — and, when a private skill copy exists (`flow-skill-overlay status --slug "$FLOW_SLUG"` reports `exists`), `flow-skill-overlay sync` has also run | yes (idempotent — safe to re-run `flow install --upgrade` and `flow-skill-overlay sync` regardless) |
| 6 — verify       | `state.json` shows `phase` ∈ {`ci-wait`, `browser-retry-pending`, `reviewing`, `gating`, `merging`, `merged`, `gated`}                                                                                                                                                                                                                                                                                                                                                                 | yes                                                                                                 |
| 7 — ci-wait      | PR's checks all passed and the head commit has no failed, queued or running pull-request workflow run                                                                                                                                                                                                                                                                                                                                                                                  | yes                                                                                                 |
| 8 — review       | PR has a `pr-review` commit on HEAD (look for the conventional commit prefix `review:` or the trailer `Co-Authored-By: ... pr-review`) AND `<worktree>/.flow-tmp/pr-review-result.json` is not unfinished (`status` `partial`, or `escalated` with any tag re-enters step 8 even over a review commit)                                                                                                                                                                                 | yes                                                                                                 |
| 9 — gate         | PR is `MERGED` or `state.json` shows `phase: gated`                                                                                                                                                                                                                                                                                                                                                                                                                                    | yes                                                                                                 |
| 10 — merge       | PR is `MERGED` AND worktree directory removed                                                                                                                                                                                                                                                                                                                                                                                                                                          | yes (terminal)                                                                                      |

The first row whose "done" condition is **false** is where the
supervisor resumes. If every row is done, the pipeline is in a
terminal state — render the terminal block via `flow-gate-summary
--status <merged|gated|needs-human|cancelled> ...` (the same helper
every gate-emission site uses) and end.

Two phase classes are decided **before** the row walk, not by it.
`flow-resume-decide` sources its terminal-phase set from the canonical
`TERMINAL_PHASES` in `bin/lib/state.ts`, so `merged`/`gated`/`cancelled`
always resolve `terminal` rather than drifting through the tree.
`needs-human` is decided before the row walk too, but resolves
differently depending on the worktree: with a live worktree and no PR
or an open PR it resolves the `awaiting-human` verdict (mirrors the
`gated` branch — see the `awaiting-human` row in
`references/phases/resume.md`'s Resume mode table), pausing on the pending human step and continuing once the user
confirms it is done; only when the worktree is gone does it resolve
`terminal` like the others. The tree also short-circuits the one
no-in-flight-work pending phase, `triaged-no-change`, to `terminal` as well.
It carries no worktree/plan/PR, so without the short-circuit it would reach row
2 (`worktree not yet created`) and spin up a worktree + plan + build,
contradicting the recorded triage. `triage-pending-clarification` is not one
of these: it resolves `step-1`, which shows the saved question again.

A pause class is decided inside the walk, not before it:
`browser-retry-pending` (step 9's non-terminal pause when open `Browser:`
Test Steps are still environment-blocked after the automatic re-drive)
implies steps 2–8 are done, so with the PR `OPEN` and a live worktree
`flow-resume-decide` returns `resumeAt: browser-retry`. The supervisor
re-runs `flow-gate-decide` to recompute `.browserItems`, records phase
`reviewing`, re-drives only those items with
`/flow-pr-review --resume-from 8c --browser-items <indices>`, then re-gates;
an in-window `retry` does the same. A `MERGED` or `CLOSED` PR takes the shared
merged-cleanup / closed-escalation handling instead. The pause carries no
`NEEDS HUMAN:` tag of its own — it renders through the pause-output contract
and notifies with `--tag browser-retry-pending`.

### Edge cases

- **Worktree exists but `state.json` shows `phase: starting` /
  `triaging` / `worktree-create`.** Treat as resume-from-step-3
  (plan). The worktree was created but the pipeline crashed before
  the planning phase advanced state.
- **`.flow-tmp/plan.md` exists but no PR.** Resume at step 4 (approval).
  The user may have approved before the crash; the supervisor re-prints
  the plan summary, emits the same two markdown bullets as step 3's
  feature-intent end-condition (worktree absolute path + plan file
  absolute path, last lines, no trailing punctuation), and waits for the
  user to re-confirm. We don't replay an approval the user gave to a
  now-dead session.
- **PR exists but `state.json` is stale (e.g. still shows
  `implementing`).** Resume at step 6 (verify). The PR survived; the
  phase value didn't catch up before the crash.
- **`state.json` is missing entirely.** The pipeline was never
  started, or `flow done` already ran. Refuse to resume — the user
  should run `flow feature create` afresh.
- **PR `CLOSED` without merge.** The user closed the PR while the
  session was crashed. Escalate `NEEDS HUMAN: pr-closed-without-merge`; do not resume. Let the user decide reopen vs. abandon.
- **No-change triage with no worktree (`triaged-no-change`).** Resolved to
  `terminal` before the row walk (see the note above the table). Re-surface
  that the pipeline already completed (a no-change investigation) and end —
  do not build a worktree. A pending clarification
  (`triage-pending-clarification`) resolves `step-1` instead and shows the
  saved question again.

### What `--resume` does NOT do

- It does not re-run the verify or review steps if they previously
  passed. Their successful exit is observable from disk + PR state.
- It does not auto-merge a PR that's already in `gated` state — the
  user gated it intentionally.
- It does not delete a worktree on crash. Worktree cleanup is a
  step-10 effect; if step 10 didn't run, the worktree stays.

## Why escalation is preferred over deeper retry

Each retry burns latency, money, and (most importantly) supervisor
context — every failed attempt's tool results stay in the
conversation until the turn ends. A 4th verify attempt that
hallucinates a fix to a 3-failed-attempt log is worse than a clean
hand-off to the user. The pipeline's value comes from automating
the boring 80%, not from heroic recovery on the messy 20%.

If a particular failure starts hitting the same cap repeatedly in
practice, raise the cap deliberately — don't paper over it with an
inner retry layer.

## (c) No-retry escalation variants

Three escalations take a no-retry path with their own procedure, moved
here from `references/phases/failure-paths.md` behind a trigger table.
Read the relevant block below and execute it rather than acting from
memory.

### Branch-mismatch escalation (no retries)

When `flow-state-update` exits with status 3, the worktree's branch
no longer matches the `.flow-branch` marker written by
`flow-new-worktree`. This means a peer pipeline (or a stray manual
git command) renamed this branch out from under us — the same family
of failure as the 2026-05-01 incident. The mechanical guard refused
to write the phase transition; the supervisor must NOT retry. Shape
rule: `references/pause-output-contract.md` `## Step contract`.

1. **Supervisor:** escalate immediately:

```bash
flow-browser-teardown --reap --record  # registry-driven reap; records the outcome in state.json; always exits 0 — never blocks, never silently no-ops
TLDR="A branch mismatch was detected; nothing was overwritten."
LENS=$(jq -r '.output.lens // "pm"' ~/.flow/config.json 2>/dev/null)
flow-gate-summary --status needs-human --reason branch-mismatch \
  --why "<expected vs actual from stderr>" --cleanup \
  --tldr "$TLDR" --lens "$LENS" \
  --untracked-file <(flow-untracked render --format gate --unfiled-only)  # attempts phase: needs-human after the block reaches stdout, but may itself fail here: finalizePhase's own checkWorktreeBranch refuses the write for the exact mismatch being reported, so the block renders but `phase` is left unchanged. The supervisor and user must not assume the state file updated — confirm via `flow ls` / state.json before relying on it.
flow-notify --status needs-human --reason "$TLDR" --tag branch-mismatch
```

2. **User:** inspect `git reflog` and `git worktree list` to decide
   whether the rename was malicious, accidental, or expected. There is
   no auto-recovery — branch state is load-bearing. The worktree and
   PR stay intact throughout.

### Terminal-regression escalation (no retries)

When `flow-state-update` exits with status 4, a terminal→non-terminal
phase regression was detected — the existing phase in state.json is one
of `merged`, `gated`, `needs-human`, `cancelled`, or `epic-approved`,
but the requested transition would move to a non-terminal phase. This
signals a race that wrote to the wrong pipeline's state: an
inherited/stale `FLOW_SLUG` resolved another pipeline's slug and the
write was blocked by the mechanical guard. The supervisor must NOT
retry. Shape rule: `references/pause-output-contract.md`
`## Step contract`.

The documented allowlisted exits — `gated` → `verifying`/`gating`/`merging`,
and `needs-human` → the eight continue phases (`planning`,
`plan-pending-review`, `implementing`, `installing-skills`, `verifying`,
`ci-wait`, `reviewing`, `gating`) — never reach this escalation. So a
surviving exit 4 always signals a genuine cross-pipeline write, never one of
those normal resume/continue paths.

1. **Supervisor:** escalate immediately:

```bash
flow-browser-teardown --reap --record  # registry-driven reap; records the outcome in state.json; always exits 0 — never blocks, never silently no-ops
TLDR="A cross-pipeline state write was blocked; nothing was corrupted."
LENS=$(jq -r '.output.lens // "pm"' ~/.flow/config.json 2>/dev/null)
flow-gate-summary --status needs-human --reason terminal-regression \
  --why "<expected→actual from stderr>" --cleanup \
  --tldr "$TLDR" --lens "$LENS" \
  --untracked-file <(flow-untracked render --format gate --unfiled-only)   # records phase: needs-human itself, after the block reaches stdout
flow-notify --status needs-human --reason "$TLDR" --tag terminal-regression
```

2. **User:** inspect the state file and decide whether the victim
   pipeline is genuinely terminal. There is no auto-recovery — the guard
   blocked the write precisely to avoid corrupting a finished pipeline's
   terminal state. The worktree and PR stay intact for inspection.
3. **User (only if the victim's state was already corrupted by a prior
   race):** direct the supervisor to run the operational recovery for an
   already-corrupted pipeline:

```bash
flow-state-update --phase <merged|gated|needs-human|...> --force --slug <victim-slug>
```

`--force` bypasses the regression guard; `--slug` targets the
specific pipeline rather than relying on pane resolution. Use only
after confirming which pipeline's state needs correction.

### Task-tool unavailable (no retries)

Fires when any of the eight spawn procedures' load step
(`ToolSearch query="select:Task"`) returns a response that does not
contain _either_ a `<function>{"name": "Task", ...}</function>` _or_ a
`<function>{"name": "Agent", ...}</function>` line — i.e. the harness
has surfaced neither alias of the one-shot subagent-spawn primitive
top-level in the current session. The supervisor must NOT fall back
to in-line execution; in-line fallback breaks the context-isolation
contract each Task-tool exemption is justified by (PR #124 was the
inaugural silent-fallback regression). Shape rule:
`references/pause-output-contract.md` `## Step contract`.

1. **Supervisor:** escalate immediately:

```bash
flow-followups run --note-only > "$WORKTREE/.flow-tmp/followups-block.txt"
flow-browser-teardown --reap --record  # registry-driven reap; records the outcome in state.json; always exits 0 — never blocks, never silently no-ops
TLDR="The subagent spawn tool isn't available in this session; nothing was lost."
LENS=$(jq -r '.output.lens // "pm"' ~/.flow/config.json 2>/dev/null)
flow-gate-summary --status needs-human \
  --reason "task-tool-unavailable: <exemption-name>" \
  --cleanup \
  --deferred-file "$WORKTREE/.flow-tmp/followups-block.txt" \
  --tldr "$TLDR" --lens "$LENS" \
  --untracked-file <(flow-untracked render --format gate --unfiled-only)   # records phase: needs-human itself, after the block reaches stdout
flow-notify --status needs-human --reason "$TLDR" --tag "task-tool-unavailable: <exemption-name>"
```

2. **User:** restart `claude` (or upgrade the CLI) so the Task tool is
   surfaced top-level.
3. **User:** resume the pipeline (`flow feature resume <slug>`).
   - The helper parses the `:`-suffix and appends ` (spawn site:
<exemption-name>)` to the `WHY:` default line (`WHY_BY_REASON["task-tool-unavailable"]`),
     not to the `NEXT ACTION:` headline, so the rendered block names the
     exact spawn site; the sentinel line still carries it byte-exactly as
     `NEEDS HUMAN: task-tool-unavailable: <exemption-name>`.
   - `<exemption-name>` is one of
     `pr-review-multi-agent-review`, `pr-review-fix-applier`,
     `pr-review-consolidator-validator`, `product-planning-discovery`,
     `new-feature-scout`, `coder-edit-applier`, `flow-pipeline-merge-resolver`,
     `product-planning-critic`, `ui-driver` (spawned from either of its two
     callers — `/flow-verify`'s Optional UI-smoke pass, or `/flow-pr-review`
     Step 8c.iii — same tag either way, since this recovery recipe doesn't
     distinguish caller).

No retry is appropriate — the deferred-tool surfacing is environmental;
remediation is to re-run in a session where `Task` or `Agent` is surfaced
top-level (restart `claude` or upgrade the CLI). Leave the worktree + PR
intact. For the `pr-review-*` sites (now reachable from the in-process
Skill load, `context: fork` removed), the escalation tag is written into
`<worktree>/.flow-tmp/pr-review-result.json` with `status: "escalated"`
and step 8's artifact-read propagates it into `NEEDS HUMAN:
<escalation_tag>`.
