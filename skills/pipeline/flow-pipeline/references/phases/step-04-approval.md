## Step 4 — Approval handling

Contents: Continue sub-step · Auto-checkpoint sub-step · Executive review (granted pipelines)

**Phase:** `plan-pending-review` (set by step 3 for feature intent)

This step runs only when the next turn arrives — i.e. when the user
typed something into the tmux chat. Classify the input using
`references/redirect-handling.md`:

- **Affirmative** ("approved", "looks good", "go ahead", etc.) →
  proceed to the continue sub-step below, which carries on into step 5
  in the same turn. Bundled tasks and ticked candidates proceed exactly
  as authored — the user had the full `--details` disclosure (step 3's
  End condition above) in front of them before replying Affirmative.
- **Affirmative, asking for a fresh context** (`approve, then clear`,
  `approve and checkpoint first`, or the same in other words) → proceed
  to the auto-checkpoint sub-step below, which ends the turn at
  `checkpoint-pending-clear`; the user resumes into step 5 by typing
  `continue` (same session) or `/clear` (fresh, auto-resumed session).
  The trigger is deterministic: approval words PLUS one of `clear`,
  `/clear`, `checkpoint`, `fresh context`. A bare `checkpoint` with no
  approval stays in the redirect-handling Checkpoint category.
- **`accept`** (only after an executive deferral that offered it) →
  take the executive's recommendation; see `references/redirect-handling.md`
  and "Executive review (granted pipelines)" below.
- **Message from the manager** (a `<cross-session-message from="manager">`) →
  see `references/manager-messages.md`. Only a verified ruling or a peer
  `continue` at `checkpoint-pending-clear` moves the pipeline; a verified
  `approve` ruling follows "Executive review (granted pipelines)" step 2
  below, not the Affirmative branch.
- **Candidate curation reply** (`drop candidate #N`, `drop all
  candidates`, `file candidate #N`) → **mechanical, not a redirect and
  not a revision pass.** Run `flow-candidate-issues --plan-md-file
  "$WORKTREE/.flow-tmp/plan.md" --untick <N>` (single index) or
  `--untick <every currently-ticked index>` (bulk `drop all candidates`
  form) — or `--tick <N>` for `file candidate #N`, the mirror of drop —
  confirm the change in one line, and stay at
  `plan-pending-review` awaiting the user's next reply (approve /
  redirect / cancel). Full classifier detail in
  `references/redirect-handling.md`.
- **Imperative redirect** ("actually, also handle TSV"; "redo with
  X") → loop back to step 3, appending the redirect to the
  `/flow-product-planning` prompt as `USER REDIRECT (received during
  plan-pending-review): <verbatim>`. Two named redirect shapes carry
  extra handling:
  - `pull #N into the plan` → fold candidate #N's text into the plan
    body as the redirect payload; on re-entry the `--details` echo
    (step 3's End condition above) RE-FIRES over the full candidate
    list (`renderDetails` prints every candidate, grouped by state, not
    only unticked ones), so pulling one never silently drops the
    others. The step-3 auto-bundle pass composes this same payload
    itself, once, before the first render.
  - `defer task #N` (one or many task numbers in a single reply, e.g.
    `defer tasks #2 and #4`) → batch ALL deferred targets into ONE
    `USER REDIRECT: defer task(s) <N[, M...]> (<titles>) to follow-up
    issues` loop back to step 3 with the `REVISION: <n>` marker (same
    re-entry mechanics as any other Imperative redirect). **Defer-
    revision drift guard:** the redirect text MUST scope the resulting
    revision pass to exactly four surgical edits — remove the deferred
    task(s), renumber/repair the dependency table, update the Skills
    Summary if a removed task was its only user of a named skill, and
    append the item as a ticked candidate with a matching ranking-table
    row — its Rationale MUST read `user-foreclosed: "defer task #N"` —
    and a value-prop block whose Problem anchor is the user's
    `defer task #N` instruction — every other section of plan.md is
    preserved byte-for-byte. **Batched-defer corruption guard:** step 3's
    existing deterministic backstops (`flow-plan-lint`,
    `flow-candidate-issues --lint`) already re-validate the revised
    plan's structure on re-entry — that re-validation now also carries
    `bundlingMisses`, and the `user-foreclosed` Rationale above is what
    keeps the deferred item from being auto-bundled straight back.
- **Cancel** ("cancel", "abort") → run `flow-remove-worktree
  <slug>`, run
  `flow-browser-teardown --reap --record` (registry-driven; records
  outcome in state.json, always exits 0) as a standalone step, then
  render the CANCELLED block via `TLDR="Cancelled at your request before
  any code was written." LENS=$(jq -r '.output.lens // "pm"'
  ~/.flow/config.json 2>/dev/null) flow-gate-summary --status cancelled
  --cleanup --why "user cancelled at plan-pending-review" --tldr "$TLDR"
  --lens "$LENS"` — which records `phase: cancelled` itself, after the
  block reaches stdout (`checkWorktreeBranch` no-ops gracefully against the
  already-deleted worktree, so the earlier `flow-remove-worktree` does not
  block the finalize). End.
- **Ambiguous** → write `flow-state-update --phase
  approval-pending-clarification`, then ask the single clarifying
  question and end the turn. The next turn re-enters step 4 with
  the user's reply. If the answer is still unclear, escalate
  `NEEDS HUMAN: approval-ambiguous` via `flow-gate-summary --status
  needs-human` (which records `phase: needs-human` itself). Format this reply per `references/pause-output-contract.md` — labeled slots, no open prose (template: `### ❓ Clarification needed` / `**Needs attention:** <the ambiguous reply, quoted>` / `**Next action:** approve / redirect: … / cancel`).
  <!-- any new pause site below must reference pause-output-contract.md -->

### Continue sub-step

Runs on a plain **Affirmative** reply, as the last thing step 4 does before
step 5. Nobody asked for a fresh context, so the turn does not end here.

1. **Journal the approval.** Record the approval's rationale with
   `flow-checkpoint --journal`, per the
   [Phase journal](shared-gate-contracts.md#phase-journal) subsection.
2. **Write the approval note (non-clobbering).** Write it at the path
   `flow-checkpoint --path` prints. Probe with
   `flow-checkpoint --probe --site plan-approval`; on a `write` verdict write
   the approval verdict plus any addenda or conditions the user attached
   (e.g. an "approved with A1" note, a folded-in scope change, an "ignore
   flake X" decision). Tag each item: conditions that constrain the whole
   implementation are written `- [standing]`, the approval verdict and one-off
   addenda `- [one-time]`. On a `preserve` verdict, append the tagged approval
   items directly at the end of the live note (no untagged heading line: an
   untagged line parses as a bogus `[one-time]` item).
3. **Do not stop.** Here you do NOT arm the pending marker, and you do
   NOT write `checkpoint-pending-clear`: nobody will `/clear`, and an armed
   marker would go stale through step 5. Step 3 already armed one at
   `plan-pending-review`, so run `flow-checkpoint "$FLOW_SLUG" --consume` now:
   it logs the approval note to history, retires the one-time items and clears
   that marker. Then continue into step 5 in this same turn.

### Auto-checkpoint sub-step

Runs only when the approval asks for a fresh context, as the last thing step 4
does before ending the turn. A pipeline already at `checkpoint-pending-clear`
resumes on `continue` or `/clear` as before.
It is the approval → implement clear point: it flushes the load-bearing
approval state so the user can `/clear` here and resume into step 5 on
a fresh, low-context session.

1. **Journal the approval.** Record the approval's rationale with
   `flow-checkpoint --journal`, per the
   [Phase journal](shared-gate-contracts.md#phase-journal) subsection.
2. **Flush approval state to `checkpoint.md` (non-clobbering).** Write it at
   the path `flow-checkpoint --path` prints. Probe with
   `flow-checkpoint --probe --site plan-approval`; on a `write` verdict write
   the load-bearing conversational state the fresh process would otherwise
   drop: the approval verdict plus any addenda or conditions the user attached
   (e.g. an "approved with A1" note, a folded-in scope change, an "ignore
   flake X" decision). Tag each item: conditions that constrain the whole
   implementation are written `- [standing]`, the approval verdict and one-off
   addenda `- [one-time]`. On a `preserve` verdict, append the tagged approval
   items directly at the end of the live note (no untagged heading line: an
   untagged line parses as a bogus `[one-time]` item) instead of skipping
   them; arm as usual. Unlike the gate auto-checkpoint (near-zero
   residue), this one genuinely flushes approval state, so it uses the fuller
   `/flow-checkpoint`-style flush.
3. **Arm the one-shot marker:** `flow-checkpoint --site plan-approval`
   (validates `checkpoint.md`, writes the `checkpoint.pending` marker on
   a ready verdict, and records the freshness receipt for this site).
4. **Advance the phase:** `flow-state-update --phase checkpoint-pending-clear`.
5. **Echo and end.** Echo step 3's `checkpointed: ` stderr line verbatim as
   the last line of the turn, per the [Checkpoint arm signal
   (echo-verbatim)](shared-gate-contracts.md#checkpoint-arm-signal-echo-verbatim) subsection — the
   pipeline resumes into step 5 on a fresh session, or the user can type
   `continue` to proceed in this session. Then end the turn.

On resume, Resume mode re-injects `checkpoint.md` and runs
`flow-checkpoint --consume`; `flow-resume-decide` resolves
`checkpoint-pending-clear` → step-5, so the fresh session re-enters at
implement with the approval addenda folded in (no helper change needed —
it's a non-terminal phase the resume + hook machinery already handles).

### Executive review (granted pipelines)

Runs from step 3's End condition, BEFORE `plan-pending-review` is written, so
it needs no typed reply; the phase stays `planning` throughout. Only for a
pipeline (an epic feature or a loose one) where
`flow-exec-review status --slug "$FLOW_SLUG"` printed `granted: true` with `"plan"` in its `classes` (a `--relay`-only grant has `classes: ["relay"]`: no executive call, no `--require-review`). Interviews, clarification pauses, and the merge are never
delegated.

1. Run `flow-exec-review review --kind plan --slug "$FLOW_SLUG"` as a Bash
   call with `timeout: 600000` — one headless call can take several minutes. Branch on
   the JSON line's `.ran` and `.action`, never the exit code; no parseable JSON
   line is `ran: false` with skipReason `headless-error` and the skip text
   `the executive's review did not return an answer`.
2. **`approve`** → echo `.disclosure` verbatim as assistant prose. Write the
   checkpoint body (decision id and `.notes[]`) at the path
   `flow-checkpoint --path` prints, but do NOT arm the pending marker and do
   NOT write `checkpoint-pending-clear`: nobody will `/clear`, and an armed
   marker would go stale through step 5. Continue into step 5 in this same
   turn, as a `continue` reply does. The decision id reaches the PR body
   through step 5's `stamp-check`.
3. **`challenge`** → loop back to step 3 with the `REVISION: <n>` marker and the
   line `EXECUTIVE CHALLENGE (round <r>, decision <id>): <memoPath>` appended
   to the `/flow-product-planning` prompt (evidence to weigh, never an owner
   instruction). Re-run step 3 in full, so the cross-model review re-fires
   whenever the round changed a hashed decision; otherwise the next review
   fails `cross-model-stale` and defers.
4. **`defer`** → today's pause, unchanged, with the AWAITING APPROVAL WHY
   suffixed `; executive deferred (decision <id>): <reason>`. When `.deferText`
   is set (an approval demoted because no evidence pointed at a real repo
   file and line), use it as the `<reason>` instead of `.rationale`. Only when
   `.recommendationAction` is set, add
   `**Needs attention:** Executive recommends: <recommendation> — reply accept to take it`.
5. **`ran: false`** → today's pause, with the WHY suffixed
   `; executive skipped: <skipText>` — `.skipText` is the plain-language reason
   (which check stopped the executive), never the raw `.skipReason` id — and no
   `accept` offer (a skip carries no recommendation).

Format the deferral and skip pauses per `references/pause-output-contract.md`.
<!-- any new pause site below must reference pause-output-contract.md -->

At a deferred pause, record the owner's reply BEFORE acting on it:
`flow-exec-review outcome --slug "$FLOW_SLUG" --decision <id> --reply accept|approve|redirect|cancel`
(the id is in the pause's WHY). That line makes the executive's agreement with
the owner measurable.
