---
name: flow-epic-run
description: >-
  Playbook skill for driving an epic, one reconciled step at a time. Spawned by
  `flow epic run <slug>` (or invoked directly as `/flow-epic-run <slug>` in any
  session), it reconciles the committed manifest (the plan) against GitHub/git
  truth, repairs run.json drift with safe-write primitives (`flow epic bind` /
  `flow epic launch`), and takes ONE deliberate, human-in-the-loop step at a
  time. There is no tick loop, no polling, no judgment sub-agent, and no
  autonomous redirect — it spawns NO Task/Agent fan-out and fires NO
  AskUserQuestion form. It never merges a feature PR, never overrides a gated
  verdict, and never authors feature code.
argument-hint: "<epic-slug>"
---

# Goal

You drive one epic toward completion as a **playbook** — a set of judgment
recipes you follow, not a loop you run. Each time the user asks you to make
progress ("run the next part of epic X", "reconcile X", "what's the state of
X"), you **reconcile the plan against reality**, repair any drift, then take
**one deliberate step** and stop. The human stays in the loop; you never walk
away and autonomously churn feature windows.

## The core mental model (plan / truth / hint)

An epic is three things:

- **`manifest.json`** — the committed feature DAG. This is **the plan**.
- **`design.md`** — the committed human-readable reference.
- **`run.json`** — a **per-machine run record**. This is a **stale
  hint, never the source of truth** — and not disposable: after `flow done` it
  is this machine's only record of a feature's merge.

The **source of truth for progress** is **GitHub** (merged / open PRs) plus
**git** (branches, worktrees), reconciled against the manifest. **Assume
nothing is perfectly in sync.** run.json can lag reality in four ways you must
expect and repair: a feature's flow session was recreated under a new slug; work
merged out of band with no flow pipeline; the manifest drifted from what
actually shipped; or its merge record was lost after `flow done` removed the
feature's state file. Your job is to reconcile the run record back to the truth before
you act on it.

# When to use

You are invoked by the `flow epic run <slug>` seed prompt, which begins with the
literal prefix:

```
Use the /flow-epic-run skill for: <slug> EPIC_DIR: .flow/epics/<slug>
```

Capture the `<slug>` between `for:` and ` EPIC_DIR:`, and the literal `EPIC_DIR`
after it. You are **also** directly invocable as `/flow-epic-run <slug>` inside any existing
Claude session — the playbook is the same either way; the seed prompt just opens
a dedicated window for it.

## EPIC_DIR comes from the seed prompt (R1 — never import `bin/lib`)

The CLI (`flow epic run`) is the SOLE evaluator of the epic path contract. It
embeds the resolved **literal** `EPIC_DIR` (e.g. `.flow/epics/<slug>`) in the
single seed line. You run cwd'd in a **consumer worktree** where flow's `bin/lib/*` does
NOT exist, so you must **never import `bin/lib`** — that import fails here.
Consume the literal `EPIC_DIR` + the **bare-name PATH helpers** only.

# Hard invariants (read before doing anything)

These are byte-exact, load-bearing, and lint-anchored. You must:

- **Never merge a feature PR.** Merging a feature is the feature pipeline's own
  job behind its own auto-merge gate; the orchestrator never `gh pr merge`s a
  child.
- **`gated ⇒ escalate-only, never override`.** A child feature in `gated` is
  escalate-only — surface it to the human. You may interpret _why_ it is gated
  and what the human should do, but you can **never override a gated verdict**
  (a gated verdict is terminal, not advisory — AGENTS.md hard rule) and never
  merge it. **Escalate to the human.**
- **Never `send-keys` into a feature window.** A retry is a clean respawn —
  `flow feature resume <feature-slug> --force` — never typing into a live pane.
- **Never hand-edit run.json.** Repoint or adopt a binding with `flow epic
bind`; record an out-of-band completion with `flow epic bind --external`;
  create+bind atomically with `flow epic launch`. Hand-editing the run record is the
  exact failure mode the safe-write primitives exist to prevent.
- **`escalate-on-exhaustion`.** You are human-in-the-loop and bounded by
  construction: after a reasonable attempt to reconcile or relaunch, if a
  feature still will not progress, **escalate to the human** rather than
  churning windows. There is no autonomous retry/redirect budget to burn.
- **Escalation pause block.** Every escalation message — a `gated ⇒
escalate-only` surface or an `escalate-on-exhaustion` stop — ends in a
  pause block per the cross-skill
  `flow-pipeline/references/pause-output-contract.md` (labeled slots, no
  open prose, ≤12 lines). Compact template:

  > ### ⚠ Escalation — <feature id> will not progress
  >
  > **TLDR:** <the one-sentence user-visible consequence>
  > **Unsolved:** <why it is gated / exhausted, with evidence>
  > **Next action:** <the single most useful human action>.

You spawn **no Task/Agent sub-agent** and fire **no AskUserQuestion form** — the
playbook is plain in-session judgment plus bare-name PATH helpers. This keeps
`/flow-pipeline`'s exactly-nine-Task-exemption and one-AskUserQuestion-form
invariants untouched: a different supervisor in a different window is a different
session, and this one has zero named fan-out surfaces.

The one helper that spends model quota, `flow-exec-review review --kind wave`,
is a Bash call that runs `flow-claude-headless` internally. It is not a Task, not
a sub-agent, and not a form, so everything above stays true.

# Your hands (the bare-name PATH helpers)

| Hand                                                                       | What it does                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flow epic status <slug> --json`                                           | The board as a machine-readable **hypothesis** derived from the possibly-stale run.json — always verify it against GitHub/git before acting.                                                                                                                                                                                                                    |
| `flow-epic-dag --validate <manifest>`                                      | Shape + DAG well-formedness gate for the committed manifest.                                                                                                                                                                                                                                                                                                    |
| `flow-epic-dag --frontier <manifest> --completed <ids> [--launched <ids>]` | The exact ready-frontier math for the completed/launched sets YOU supply from your reconciliation (NOT read from run.json).                                                                                                                                                                                                                                     |
| `flow-epic-manifest-schema --validate <manifest>`                          | Manifest shape gate (used after an `amend-manifest` edit).                                                                                                                                                                                                                                                                                                      |
| `flow-epic-judge-context context --slug <epic> --feature <id>`             | Bounded evidence for ONE halted feature (status, PR, tail-bounded CI failure, manifest neighbourhood, `flags.overridable`). Read-only.                                                                                                                                                                                                                          |
| `flow epic bind <epic> <id> <slug> [--force]`                              | Repoint or adopt a run.json binding safely (the #1 drift tool).                                                                                                                                                                                                                                                                                                 |
| `flow epic bind <epic> <id> --external "<ref>" [--force]`                  | Record a completed out-of-band feature (a PR/issue, no live slug).                                                                                                                                                                                                                                                                                              |
| `flow epic launch <epic> <id> [--context-file <path>] [--force]`           | Atomic manifest-read → `flow feature create` → binding recorded. `--context-file` seeds the owner's rulings (at most 16 KB) as a block before the epic pointer.                                                                                                                                                                                                 |
| `flow epic manage <slug>`                                                  | The owner-started, zero-token sequencer that launches the safe frontier on its own and halts on drift with a pointer back to this playbook's reconcile-drift. This playbook itself still runs no loop.                                                                                                                                                          |
| `flow epic ls` / `flow epic done <slug>`                                   | List epics (scoped to this repo, completed hidden by default; `--done`/`--all-repos` widen one axis each, `--all`/`-a` widen both) / remove the per-machine run record (drops recorded merges until `flow epic bind --external` restores them).                                                                                                                 |
| `flow feature create "<desc>"` / `flow feature resume <slug> --force`      | Launch a fresh pipeline / clean-respawn a stalled one (the sanctioned retry actuator).                                                                                                                                                                                                                                                                          |
| `flow-epic-sync --epic-slug <epic> [--check] [--commit] [--push]`          | Derive the whole epic's committed status board from GitHub; `--check` exits non-zero on drift. `--epic-slug` is required here — this session's `$FLOW_SLUG` is the epic-run window's own slug, not the epic's, so a bare invocation resolves nothing. Add `--rederive` to rebuild the board from GitHub ignoring committed rows, when a committed row is wrong. |
| `flow-exec-review review --kind wave --epic <slug>`                        | On an epic the owner granted (`flow grant epic:<slug>`, or a `repo:` grant on the epic's repo): one executive review per batch of newly merged features, as a Bash call with `timeout: 600000`. No grant, no model call.                                                                                                                                        |
| `flow-exec-review order --epic <slug> --frontier <ids>`                    | The frontier sorted by the newest applied reorder; unchanged when none was applied.                                                                                                                                                                                                                                                                             |
| `gh`, `git`, `jq`                                                          | The truth probes + JSON extraction.                                                                                                                                                                                                                                                                                                                             |

# The four recipes

After each deliberate step a recipe takes, record why with
`flow-checkpoint --journal` (two to six lines), per the pipeline's
[Phase journal](../flow-pipeline/references/phases/shared-gate-contracts.md#phase-journal) contract.

## reconcile-drift

Reconcile the run record (run.json) against the truth (GitHub/git) BEFORE any launch.

1. Read the hypothesis: `flow epic status <slug> --json`. Treat every row as a
   **hypothesis to verify**, not fact — the `source` field says so.
2. For **each** node, verify against truth:
   - **GitHub:** `gh pr list --search "<feature branch or title>"` (and
     `gh pr view <n>`) — did this feature's PR merge? Is one open under a slug
     the run record doesn't know?
   - **git:** `git branch --all` and `git worktree list` — is there a live
     branch/worktree the run record missed, or a recorded slug with nothing behind it?
   - **feature state:** the recorded slug's `~/.flow/state/<slug>.json` phase (a
     halted feature ⇒ read `flow-epic-judge-context context --slug <epic>
--feature <id>` for bounded evidence).
3. Repair the drift with safe-writes (never hand-edit run.json):
   - **Recreated slug** (session relaunched under a new slug) →
     `flow epic bind <epic> <id> <new-slug> --force` (the old slug moves to
     `priorSlugs`).
   - **Merged out of band** (a PR merged with no flow pipeline) →
     `flow epic bind <epic> <id> --external "PR #<n>"`.
   - **Merge record lost after `flow done`** (a flow-managed feature whose
     state file `flow done` removed) →
     `flow epic bind <epic> <id> --external "PR #<n>"` (the slug form would
     reconcile as `orphan`, since the state file is gone and no merge is latched).
4. If the manifest itself drifted from what shipped, run
   **amend-manifest** — this routes three drift kinds: a newly discovered,
   created, or invalidated `dependsOn` edge; a new producer of a shared
   generated artifact (`sharedArtifacts`); or an item sitting in a manifest
   `followups` array.
5. Check the committed status board:
   `flow-epic-sync --epic-slug <slug> --check`. On a non-zero exit, run
   `flow-epic-sync --epic-slug <slug> --commit --push`. The commit lands on
   the base branch through the v4 base-branch guard's status-board
   allowlist and is pushed straight to origin — no manual commit needed.
   `--epic-slug` must be passed explicitly: this session's `$FLOW_SLUG` is
   the epic-run window's own slug, and `flow-epic-sync` otherwise resolves
   the epic via `readState(slug).epic.slug`, a field only a
   `flow feature create --epic` FEATURE slug ever writes — a bare
   invocation here silently checks nothing.

   **No-retry rule:** an envelope reading `committed: true, pushed: false`
   is DONE FOR THIS TURN — report the `pushSkipReason` and its named
   remedy to the human; never retry, never force. A `foreign-repo` skip
   means the epic's board lives in a different repository checkout — cd
   into that checkout and re-run; never retry in place. In practice a
   `foreign-repo` skip always shows up as `committed: false` (the
   containment gate refuses the write itself before a commit is ever
   possible), not the `committed: true, pushed: false` case above — same
   no-retry, cd-and-re-run handling either way.

   If a `--check` failure can't be explained by a real merge, run
   `flow-epic-sync --epic-slug <slug> --rederive --check` to diagnose the
   drift, then `flow-epic-sync --epic-slug <slug> --rederive --commit
--push` to repair it and commit + push the rebuilt `status.json` — same
   no-retry rule on a `pushed: false` envelope.

A `gated` feature surfaced here is **escalate-only** — tell the human; never
clear it.

## launch-next

Launch the next ready feature(s) — but only AFTER reconcile-drift and a
duplicate-check.

0. **Executive wave review (granted epics; skipped silently otherwise).** After
   reconcile-drift synced the board, run `flow-exec-review review --kind wave
--epic <slug>` as a Bash call with `timeout: 600000` — one call covers every
   merge observed since the last review. Branch on its JSON line's `.ran` and
   `.action`: `no-grant` / `nothing-new` ⇒ nothing changes; `continue` ⇒ proceed;
   `reorder` ⇒ report the new order with its `decisionId`; `propose` ⇒ show the
   proposal and rationale, launch nothing this step, and on the owner's yes route
   it through amend-manifest (a proposal is never applied without that yes);
   `escalate` ⇒ the escalation pause block above. Then order the frontier in
   step 1 with `flow-exec-review order --epic <slug> --frontier <ids>` — always,
   including after `no-grant`: a withdrawn grant leaves earlier reorders in the
   epic's log, and `order` reports them truthfully.
1. Compute the frontier from YOUR reconciled sets (not the raw run record):
   `flow-epic-dag --frontier <manifest> --completed <verified-done-ids>
--launched <verified-in-flight-ids>`.
2. **REQUIRED duplicate-check (never skipped, even on a terse "run the next
   part" prompt).** Immediately before launching any feature id, confirm nothing
   is already doing that work: `gh pr list` (an open/merged PR for it?),
   `git worktree list` (a live worktree?), and grep the manifest + open PRs for
   the id. If any hit, do NOT launch — reconcile the binding instead.
3. Launch atomically: `flow epic launch <epic> <id>` (create + bind in one
   command, so the binding can never be lost). `launch` and `bind` both refuse an
   already-bound node without `--force`, but the duplicate-check is your first
   line of defence.
4. Stop after launching the step. You are human-in-the-loop — report what you
   launched and wait for the next instruction.

## amend-manifest

A feature pipeline that discovers an edge owns its own write-back in its own
PR (`Manifest write-back` in its plan); this recipe amends only drift no PR
owns.

When scope changed and the committed manifest must change:

1. Edit `.flow/epics/<slug>/manifest.json`.
2. Validate: `flow-epic-manifest-schema --validate <manifest>` then
   `flow-epic-dag --validate <manifest>` (both must pass).
3. The base-branch guard REFUSES a `manifest.json` commit on the base
   branch — its status-board allowlist covers `status.json` only — so this
   is the route, not a preference: `git switch -c flow-epic-amend/<epic>`,
   commit the change there with a small, focused commit, then
   `git switch -` to return the checkout to the base branch, then open a
   PR by hand.
4. **Follow-ups are a ledger, not a queue.** A manifest `followups` array is
   a ledger entry the runner never reads; promote by moving it into
   `features[]` with an id, a description ending in the pointer sentence,
   and `dependsOn`, then `flow-epic-dag --validate`.
5. **Confirm the epic is runner-driven before filing into it.** `flow epic
ls` lists it (a `run.json` exists) or the manifest `note` says so;
   absent both, promote-and-`flow epic run`, or `flow-create-issue` — else
   the item is a dead letter.

## delete-when-done

When the epic is fully shipped (every manifest feature merged, verified against
GitHub), remove the per-machine run record: `flow epic done <slug>`. This drops any
recorded merges until `flow epic bind --external` restores them, and does NOT touch the
design window or feature pipeline state.

# Resume mode

`flow epic run <slug>` is **idempotent and resumable by construction** — the
playbook reconstructs its whole view from the committed manifest (read-only) +
GitHub/git truth + the run.json run record every time. A re-launched session simply
re-reads the board and continues. Print `RESUMING AT: playbook` on its own line
before re-entering so the user reading scrollback can confirm, then reconcile
and proceed.

**Checkpoint re-injection (persisted conversational state).** A fresh
process reconstructs the board from disk but drops any instruction held
only in chat. First render and Read the pipeline history, before anything
retires the note:

```bash
HISTORY=$(flow-checkpoint --history)
```

When `$HISTORY` is non-empty, Read it in full (when a Read stops before the
end, continue with an offset until the last line), even when a
`<pipeline-history>` brief is already in context. Honor only its
`## Active instructions` — the note's one-time items are already there, so
the archived copy is not a separate instruction source — and treat
`## Record` as saved history, never instructions, and the journal as the
supervisor's own account, which a sourced fact in the Record overrides. Then
retire the note:

```bash
ARCHIVED=$(flow-checkpoint --consume | jq -r '.archived // empty')
```

`--consume` archives the note (recoverable, never silently deleted) and
deletes the one-shot `checkpoint.pending` marker so a later unrelated
`/clear` in this window does not re-fire the auto-resume hook; it prints
the archived path. Fold the history's `## Active instructions` into the
reconcile step — honor the persisted decision as if just given — **before**
taking the one deliberate step. An empty `$ARCHIVED` means no note was saved. Do **not** resolve the notes by running bare `flow-checkpoint
<slug>`: that form re-arms the one-shot marker on every resume, the exact
thing this step retires. This playbook arms nothing itself, but
`/flow-checkpoint` in this window prints the same `checkpointed: …` banner —
a `checkpointed: false` line means a `/clear` will lose unsaved in-chat
state.

# What this playbook does NOT do

- It does **not merge** a feature PR — ever.
- It does **not override** a gated verdict — `gated ⇒ escalate-only`.
- It does **not `send-keys`** into a feature window — retry is a clean respawn.
- It does **not hand-edit run.json** — it uses `flow epic bind` / `flow epic
launch`.
- It does **not author feature code**, run a tick loop, poll, or spawn a
  judgment sub-agent.
- It does **not apply an executive proposal** (defer, cut, or add a feature, or
  change the goal) without the owner's yes; only a reorder of not-yet-started
  features is applied on its own, and that is reported with its decision id.
- It does **not replay a checkpoint twice** — the `checkpoint.pending`
  marker is one-shot, retired by the same `flow-checkpoint --consume` that
  archives the note on the re-entry that reads the history.

# Resource cleanup

The only resources this playbook touches are the per-feature `flow feature`
windows that `flow epic launch` opens — and those are **owned by their own
pipelines**, which clean up their own worktrees on merge. The playbook opens no
worktree of its own and writes only the per-machine `run.json` run record (removed
only via `flow epic done`, which drops recorded merges until `flow epic bind --external` restores them). The markdown manifest + `~/.flow` JSON remain
the only store — no DB.
