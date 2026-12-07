# Epic design — modernize flow's supervisor architecture

**Closed 2026-12-06 with a no-go for f7 and f8.** Six of eight features
merged; `f7-workflow-observability-floor` and `f8-write-path-inline` are not
built. See the next section. Where it and older text disagree, it wins.

## Closure (2026-12-06) — no-go for f7 and f8

**What the owner decided** (driver window of epic
`re-evaluate-supervisor-roles-sit`, 2026-12-06): "close f7 and f8 as
suggestd". f8's own contract allowed this outcome: a recorded no-go that
leaves the prose supervisor whole.

**Why, in three measures.**

- **System value: low, with a real chance of negative.** The same mechanism
  was built and backed out. f6 (PR #789) was reverted in PR #807 after the
  suite cost rose from $5.61 to $20.86 (`phase-write-fidelity`) and from $3.44
  to $6.62 (`verify-loop-isolation`); the record is `docs/eval/f6/README.md`.
  The review lenses already run in parallel as sub-agents, so a
  `flow-review-stage` script would change who starts them, not what runs, and
  would add a second way of orchestrating to maintain.
- **Value to the owner: low.** Since 2026-10-01 the review-lens telemetry
  holds 272 review records, and 8 of the 56 `needs-human` stops that came from
  a real pipeline were a review lens being stopped. All 8 predate PR #1060
  (merged 2026-11-10), which turned that stop into a skipped lens; none has
  been recorded since. Nothing else the owner sees would change, and the
  manager built in `re-evaluate-supervisor-roles-sit` is changing how
  escalations reach the owner.
- **AI quality: unproven.** The prose supervisor scored 0.875 to 1.0 on the f1
  suites before the port (D6), so there is little to win. At least 4 of those
  8 stops were named as safeguards stops, which a script does not prevent; in
  the f6 live run three such stops crashed the script
  (`docs/workflow-spike/subagent-design-research.md`, "Live run defect
  class").

**What else weighed against.** The evidence dates from September 2026 on
Claude Code 2.1.263 and would have to be measured again with paid eval runs
before f8's gate could be applied; issues #810 and #811, which f7 and f8
pointed at, are closed; and six features of the manager epic were queued for
the same attention.

**What is carried forward.** One finding from the review stands on its own
and does not need a workflow script: escalation reason names are free text.
Since 2026-10-01, 43 of the 56 `needs-human` stops that came from a real
pipeline matched no recovery recipe in `bin/flow-gate-summary.ts`, so the
owner got the generic "attach and read the scrollback" line. (The log holds
75 such rows; 19 were written by one test run on 2026-11-08. The first
version of this note counted only 3 of those and so said 45 of 72 and 8 of
75.) That is its own pipeline, `fixed-escalation-reason-names`
(launched 2026-12-06, in no epic); f7's run index and Haiku triage are not
part of it.

**Numbers.** The telemetry figures are from `~/.flow/telemetry/` on the
owner's machine, across every repo it runs flow in, read on 2026-12-06; the
reproduce command and the full list are in
`~/.flow/audits/2026-12-06-escalation-reason-names/evidence.md`.

**Board.** `status.json` has no "not built" value, so the two rows stay out
of it; on the owner's machine both features are bound as external with a
"not built" reference, which is what makes `flow epic ls` count the epic done.

## 1. Problem & intent

**Goal:** Replace hand-rolled supervisor scaffolding with harness-native
primitives: eval-gated scaffold removals, native CI-wait wakeups,
env/state-only session identity, and a measured go/no-go on a deterministic
steps-5–10 workflow.

flow's supervisor was architected against the 2025 Claude Code harness:
~200k-token context windows, no nested subagents, no background-completion
events, no deterministic orchestration primitive. Each constraint got a
hand-rolled compensation — a 2,733-line prose state machine
(`skills/pipeline/flow-pipeline/SKILL.md`), a nine-exemption Task-tool
governance ledger, context-isolation subagents (verify-loop, haiku
gatekeeper), checkpoint-pending-clear state plumbing, a 1,851-line owned
poll loop (`bin/flow-ci-wait.ts`, the source of the false-ci-hang bug
class), and tmux-pane identity plumbing that predates the plain-shell
default launcher. The 2026 harness has since shipped the primitives those
compensations stood in for. The underlying need is **not** a rewrite — the
completed research review (pipeline `review-research-related-even-newer`)
confirmed the discovery → coder → multi-lens review split, the
artifact/state/reset architecture, the active-evaluator UI pass, and the
auto-merge rubric as keepers. The need is to retire, one measured step at a
time, the scaffolding whose motivating constraint no longer exists — and to
keep, with recorded evidence, the scaffolding that still earns its
complexity. flow's differentiators (the auto-merge gate rubric, cross-model
review, resource-teardown discipline) are preserved unchanged throughout.

## 2. Clarified requirements

Epic-level, EARS-shaped. Per-feature acceptance lives in each feature's
`acceptanceCriteria[]` in `manifest.json`.

- **R1** — WHEN a scaffold removal is proposed THE SYSTEM SHALL provide a
  repeatable, locally-runnable eval producing before/after scores, so every
  keep/remove verdict is measured rather than vibes-based (skips cleanly
  with a named notice where `claude` is absent, e.g. CI).
- **R2** — WHEN a stress-tested scaffold fails to earn its complexity under
  the eval THE SYSTEM SHALL remove it; WHEN it still earns its complexity
  THE SYSTEM SHALL record a keep-verdict with the measured evidence — never
  a silent retention.
- **R3** — WHEN a pipeline waits on CI/Copilot THE SYSTEM SHALL wait via
  harness-native primitives (background-completion notification,
  Monitor/ScheduleWakeup) and compute the verdict via a one-shot
  deterministic helper from live GitHub state plus timestamps persisted in
  `~/.flow/state/<slug>.json` — a suspended or slept host process SHALL NOT
  be able to produce a false `ci-hang`.
- **R4** — WHEN any helper or skill resolves pipeline identity (slug, kind,
  phase) outside the epic-orchestration surfaces that are tmux-only by hard
  constraint THE SYSTEM SHALL resolve from `FLOW_SLUG` / state.json only,
  never from a tmux pane option.
- **R5** — WHEN the workflow-port verdict is _go_ THE SYSTEM SHALL drive
  pipeline steps 5–10 from a deterministic workflow script while triage,
  plan review, and the merge gate remain human-in-the-loop supervisor
  turns; WHEN the verdict is _no-go_ THE SYSTEM SHALL retain the prose
  state machine for those steps and record why.

**Before → after behavioral contrast (epic-grain):**

| Surface                                                           | Before                                                          | After                                                                                            |
| ----------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Scaffold removals                                                 | argued in prose, decided by intuition                           | gated by a local eval harness with recorded before/after deltas                                  |
| Verify-loop isolation, haiku gatekeeper, checkpoint-pending-clear | permanent fixtures                                              | each holds a measured keep-verdict or is removed                                                 |
| CI/Copilot wait                                                   | 1,851-line helper-owned poll loop; suspension ⇒ false `ci-hang` | harness-native wait + one-shot `flow-ci-check` verdict from live state; suspension-immune        |
| Session identity                                                  | env-first but pane-option reads persist across ~17 helpers      | env/state-only everywhere except the documented tmux-only epic surfaces                          |
| Pipeline steps 5–10                                               | 2,733-line prose state machine + nine-exemption ledger          | deterministic workflow script (if spike + measurements say go), supervisor keeps the human gates |

**Lost:** the pane-option identity fallback outside epic surfaces (a
tmux-window recovery path when `FLOW_SLUG` is stripped from the env — after
this epic, a stripped env resolves to "no pipeline" rather than recovering
via the pane); flow-ci-wait's self-contained single-process wait (the wait
becomes a harness-session collaboration, so a detached `flow-ci-wait <PR>`
run outside a Claude session no longer loops — it becomes a one-shot
check); and, if the port lands, the step-5–10 prose narrative in the
supervisor transcript (progress moves to the workflow runtime's view).

## 3. High-level design

### Verified platform premises (re-verification record, 2026-08-19)

The epic prompt flagged five low-confidence claims sourced partly from
third-party blogs. Each was re-verified against primary sources
(code.claude.com/docs, platform.claude.com/docs) plus the live harness
before any feature below anchored on it. Outcomes:

| #   | Claim                                                          | Verdict                          | What actually holds                                                                                                                                                                                                                                                                                                                                                                                                                                     | Design consequence                                                                                                                                                                                                                                                                                      |
| --- | -------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Workflow tool (deterministic JS orchestration)                 | **CONFIRMED, narrowed**          | Dynamic Workflows are GA (code.claude.com/docs/en/workflows.md): a JS script orchestrates subagents, runs in the background, is resumable within a session (completed agents return cached results). NOT in the Agent SDK. Per-agent model/effort overrides and token budgets are **not documented** as workflow-level parameters — model routing stays in named-agent frontmatter (flow already has 16 named `agents/*.md` definitions, so this fits). | Feature E survives but split: a spike (f5) empirically settles the undocumented residue before the port (f6) is committed.                                                                                                                                                                              |
| 2   | Nested subagents: depth 5, observable                          | **CONFIRMED, corrected**         | Nesting is supported and tree-observable in the subagent panel, but the default cap is **3** (it moved 5 → 1 → 3 across v2.1.172 → v2.1.217 → v2.1.219+; env-overridable via `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`). flow's `docs/nested-subagents-assessment.md` cites the stale 5.                                                                                                                                                                   | The flat-fan-out policy's _platform_ rationale is confirmed gone; flow's own context-economy rationale (re-ratified in that assessment) still stands, so the ledger is not re-litigated wholesale — it dissolves only where f6 ports the sites into deterministic code. f2 corrects the stale citation. |
| 3   | Background completion re-invokes the session                   | **PARTIALLY CONFIRMED**          | Three distinct primitives, not one: (a) background tasks/agents surface a completion notification and land results in the transcript — no polling needed; (b) `ScheduleWakeup` re-invokes on a timer (clamped 60–3600s); (c) `Monitor` watches a condition/log. Machine sleep is handled: processes resume on wake and the supervisor reconnects rather than treating the gap as idle.                                                                  | Feature C restructured onto the real primitives: a dumb, restartable waiter whose exit wakes the session, plus a one-shot deterministic verdict helper. The 60s ScheduleWakeup floor supersedes flow-ci-wait's 30s early cadence — acceptable.                                                          |
| 4   | `claude plugin eval` stable enough to gate removals in CI      | **FAILS the bar (early access)** | The command exists (v2.1.198+) with JSON/report output, but is gated per-organization and not publicly documented; additionally flow's CI installs no `claude` at all, so _no_ claude-driven eval can be a CI gate today.                                                                                                                                                                                                                               | Feature A restructured: a **flow-owned** local eval harness (the `flow-plugin-contract-lint` pattern: maintainer-run, named skip in CI), with `claude plugin eval` recorded as the adoption path once GA. Do not anchor on the early-access gate.                                                       |
| 5   | Current models run multi-hour coherent sessions (window claim) | **CONFIRMED, with caveat**       | Current-generation models (incl. the model flow runs on) carry **1M-token** context windows at standard pricing; server-side auto-compaction exists on 4.6+ models. Caveat: context rot is a documented phenomenon — a big window is not free coherence.                                                                                                                                                                                                | The 200k-era sizing premise behind the isolation scaffolds is genuinely outdated, which justifies _stress-testing_ them (feature B) — but the rot caveat is exactly why removals are eval-gated rather than blanket.                                                                                    |

### ADR-shaped key decisions

Per the methodology, this list IS the Parnas volatile-decision list — each
decision is one feature boundary.

- **D1 — Measurement substrate.** _Context:_ removals need a gate;
  `claude plugin eval` is org-gated early access and flow's CI has no
  `claude` binary (verdict 4). _Decision:_ a flow-owned eval harness —
  headless scenario runs plus deterministic graders over the artifacts
  flow already emits (state.json, `.flow-tmp/*` result JSONs, transcripts)
  — local-first like `flow-plugin-contract-lint`, vitest remains the CI
  gate. _Consequences:_ the eval mechanics (runner, grader shape, scoring)
  are the volatile secret hidden behind a stable `flow-eval` CLI + report
  schema; swapping the backend to `claude plugin eval` later is a runner
  change, not a consumer change. → **f1-eval-harness**
- **D2 — Scaffold keep/remove policy.** _Context:_ three named scaffolds
  were sized for 200k windows (verdict 5): the verify-loop subagent
  isolation, the haiku gatekeeper, checkpoint-pending-clear. _Decision:_
  eval-gated, one-candidate-at-a-time stress-test — remove, measure the
  delta, keep-or-drop with recorded evidence; verdicts land in a committed
  table the port consumes. _Consequences:_ which scaffolds survive is
  volatile (it depends on measurements); the stable interface is the
  verdict record + the eval suites. → **f2-scaffold-stress-test**
- **D3 — CI-wait mechanism: separate waiting from deciding.** _Context:_
  `flow-ci-wait` owns both the wait (a sleep loop whose in-process elapsed
  clock inflates under suspension — the false-ci-hang class) and the
  verdict (a pure, well-tested decision matrix). Verdict 3 gives
  harness-native waiting. _Decision:_ split — a dumb, restartable,
  policy-free waiter runs in the background and its exit wakes the
  session; a one-shot `flow-ci-check` recomputes the verdict fresh from
  live GitHub state plus timestamps persisted in state.json. The pure
  matrix functions and their ~5,000 test lines move, not rewrite.
  _Consequences:_ suspension cannot fabricate `ci-hang` (elapsed derives
  from persisted wall-clock anchors — preferring immutable GitHub-side
  timestamps such as check-run `completed_at` / review `submitted_at` over
  any host clock — and the verdict is recomputed from truth at wake time);
  the CI/Copilot decision matrix stays deterministic and unit-tested.
  → **f3-ci-check-split**
- **D4 — Session-identity carrier.** _Context:_ `bin/lib/session-identity.ts`
  is already env-first, but pane-option reads persist across ~17 helpers
  and several skills, while plain shell is the default launcher.
  _Decision:_ env/state-only identity everywhere except the two
  epic-orchestration surfaces that are tmux-only by independent hard
  constraint (`resolveKindAmbient`'s documented contract); pane options
  become publish-only mirrors, deleted where nothing consumes them.
  _Consequences:_ one identity code path under both launchers; the
  epic-surface exception keeps its bidirectional producing/consuming-site
  comments. → **f4-env-state-identity**
- **D5 — Orchestration substrate for steps 5–10 (two-stage: evidence,
  then port).** _Context:_ verdict 1 confirms workflows but leaves
  flow-critical capabilities undocumented (invoking Bash helpers,
  plugin-qualified named-agent spawns, hand-back at a human gate,
  cross-session resume against state.json); the port is also mutually
  exclusive with keeping prose enforcement for those steps, and the epic
  prompt makes it contingent on B's measurements. _Decision:_ mirror the
  repo's `p6-distribution-eval` / `p6-distribution-impl` precedent — a
  throwaway spike ADR (f5) settles the undocumented capabilities
  empirically; the port (f6) consumes that ADR plus f2's verdicts and
  f1's no-regression gate, and is cancelled at the epic-run checkpoint on
  a no-go rather than force-run. _Consequences:_ the biggest-blast-radius
  feature carries a kill-switch grounded in evidence; the Task-tool
  exemption prose for ported sites dissolves into workflow code only if
  the port lands. → **f5-workflow-spike**, **f6-workflow-port**

- **D6 — Scope of the workflow substrate (post-f6 retrospective,
  2026-09-07).** _Context:_ f6 shipped (PR #789) and the maintainer's
  concern that the root agent is now "kept in the dark" prompted a
  measured + web-grounded re-check, recorded at
  `docs/workflow-spike/subagent-design-research.md`. Findings: (a) the f5
  go/no-go rubric tested platform capability only and never asked whether
  the substrate should carry the sequential write path; (b) a mechanical
  helper inside a cold `agent()` costs ~48k cache-write + ~46k cache-read
  tokens for one shell command (stage-B run, 5 agents, 241k tokens), an
  order of magnitude above a supervisor Bash call; (c) the external
  evidence (Cognition, MAST, Agentless, Anthropic's research-system post)
  supports parallel read-only fan-out and argues against sequential write
  handoffs across cold workers; (d) the pre-port prose scored 0.875–1.0 on
  the f1 suites, so the step-skip problem f6 was justified by was real but
  small; (e) a stage failure is diagnosable only from `journal.jsonl`
  today. _Decision:_ two-stage again, observability first — f7 gives every
  stage failure a predictable tag, index, and diagnosis; f8 then shrinks
  the substrate to the read-only review fan-out + gate read and returns
  implement/verify/CI-wait/merge to the supervisor inline, gated on a
  cost-per-pipeline eval metric against BOTH prior arms. _Consequences:_
  the typed result envelope, mechanical loop caps, and null-guard pattern
  survive as f6's durable wins; the visibility loss is bounded to the one
  phase the evidence says should be isolated; `flow-stage-b` is deleted.
  Issue #800 (extend the substrate to manual skills) is paused pending f8.
  → **f7-workflow-observability-floor**, **f8-write-path-inline**

  _Superseded in part (2026-09-08)._ The maintainer reverted PR #789 and
  PR #801 outright rather than shrinking the substrate in place: f8 was
  gated on f7 plus external issue #796 and was weeks out, while every
  pipeline in the interval kept paying the +272% (phase-write-fidelity,
  $5.61 → $20.86) and +92% (verify-loop-isolation, $3.44 → $6.62) suite
  cost recorded in `docs/eval/f6/README.md` — per scenario, +2% to +561%
  (`docs/eval/f6/{before,after}/*/summary.md`). Steps 5–10 run in the supervisor's own context
  again, restored byte-exactly from `8e00a43^`. Kept from f6 by hand:
  `flow-state-update --increment-loop` / `state.loops` (now wired into the
  restored step 7/8 caps, so the 3/2 budgets survive a compaction or a
  resume), the `advancePhase` terminal-exit carve-out plus
  `flow-merge-guard`'s conditional `merging` write, the two
  `flow-plugin-probe` workflow probes, and the whole `docs/eval/f6/`
  evidence record. D6's underlying finding stands — parallel read-only
  fan-out is the shape the evidence supports, sequential write handoffs
  across cold workers are not — so f7 and f8 survive with their direction
  inverted: they now describe **adding** a read-only review stage onto the
  prose supervisor, rather than shrinking an existing substrate down to
  one.

**Why these cuts (Parnas + Simon):** each feature hides exactly one
volatile decision; every edge is a produced/consumed artifact (eval suites,
a verdict table, a helper CLI, an ADR); f3 and f4 are deliberately
disconnected strands — they share no artifact with the measurement chain
and can land in parallel.

## 4. Feature decomposition

Six features. Each is one `flow feature create` pipeline / one PR-sized
vertical slice. Ids, titles, and edges match `manifest.json` exactly.

### f1-eval-harness · Flow-owned eval harness + baseline scaffold suites — **[MVP · walking-skeleton root]**

- **Secret hidden (D1):** how supervisor behavior is scored (runner,
  grader shape, scoring thresholds).
- **Depends on:** nothing (walking-skeleton root).
- **Produces:** the `flow-eval` runner + report schema; committed baseline
  suites for the three f2 candidates; the named-skip-when-no-claude
  contract (CI stays vitest).

### f2-scaffold-stress-test · Eval-gated stress-test of the three 200k-era scaffolds

- **Secret hidden (D2):** which scaffolds survive (a measurement outcome,
  not an architecture commitment).
- **Depends on:** **f1-eval-harness** — _edge artifact: the `flow-eval`
  runner + the three baseline suites and their recorded baseline scores._
- **Produces:** a committed keep/remove verdict table with before/after
  deltas; the removals themselves (one candidate per commit); the
  corrected nested-subagent depth-cap citation in
  `docs/nested-subagents-assessment.md`.

### f3-ci-check-split · Split flow-ci-wait into a harness-native wait + one-shot flow-ci-check

- **Secret hidden (D3):** how waiting happens (a swappable harness
  primitive) — decoupled from how verdicts are computed (the stable,
  tested matrix).
- **Depends on:** nothing (independent strand).
- **Produces:** the one-shot `flow-ci-check` helper + persisted-timestamp
  contract in state.json; the updated `polling-protocol.md`; the
  suspension-immunity regression test.

### f4-env-state-identity · Finish env/state-only session identity

- **Secret hidden (D4):** the identity carrier (env/state vs pane),
  settled once behind `session-identity.ts`.
- **Depends on:** nothing (independent strand).
- **Produces:** zero pane-option _reads_ outside the documented epic
  surfaces; publish-only mirror status (or deletion) for each tmux option;
  a grep-style structural lint keeping it that way.

### f5-workflow-spike · Throwaway workflow spike + go/no-go ADR for the steps-5–10 port

- **Secret hidden (D5, evidence half):** whether the workflow runtime
  actually supports flow's four load-bearing capabilities (Bash helper
  calls, plugin-qualified named-agent spawns, human-gate hand-back,
  resume against state.json).
- **Depends on:** nothing (evidence-gathering; runs in parallel with the
  measurement chain).
- **Produces:** a committed ADR with a go/no-go verdict and per-capability
  evidence; nothing user-shipping. Landed at `docs/workflow-spike/adr.md`
  (verdict: **go**).

### f6-workflow-port · Port pipeline steps 5–10 to a deterministic workflow script — **[contingent]**

- **Secret hidden (D5, commitment half):** the orchestration substrate for
  the mechanical middle of the pipeline.
- **Depends on:** **f5-workflow-spike** — \*edge artifact: the go/no-go ADR
  - spike script*; **f2-scaffold-stress-test** — *edge artifact: the
    verdict table naming which scaffolds survive into the ported steps (and,
    transitively through f2, the f1 eval suites as the no-regression
    gate)*; **f3-ci-check-split** — *edge artifact: the one-shot
    `flow-ci-check` helper the ported step 7 invokes.\*
- **Produces:** the committed workflow script; a slimmed
  `flow-pipeline/SKILL.md` (human-gate phases only); the ported sites'
  exemption prose dissolved into code. **Contingent:** cancelled at the
  epic-run checkpoint if f5 records no-go or f2's measurements undercut
  the port's premise — never force-run.

### f7-workflow-observability-floor · Observability floor for the read-only review stage f8 adds

- **Secret hidden (D6, precondition half):** how a failure inside a
  fanned-out review agent is named and located, before any such fan-out
  ships. A closed-enum error grammar for whatever carries the review
  stage, a per-run index (label → agentId → outcome tag → transcript
  path) rendered into the NEEDS HUMAN block, and a Haiku triage diagnosis
  fired only on a needs-human outcome. Emits its own review-stage
  completion event — issue #799's `workflow.result` has no surviving
  emitter after this revert, so the event is an f7 deliverable rather
  than a consumed dependency; sibling to #795.
- **Depends on:** nothing in the epic (the f6 substrate is reverted, so f7
  builds on the prose supervisor). External: none — #799 is cancelled or
  re-scoped with PR #806.
- **Produces:** the grammar enum + its lint, the run-index helper, and the
  triage hook — the failure-visibility surface f8's review stage needs on
  day one, and the measurement surface its comparison needs on both arms.
- **Pre-derived evidence:** `docs/workflow-spike/subagent-design-research.md`
  and `docs/eval/f6/README.md` (read first; re-verify only the "NOT
  settled" items).

### f8-write-path-inline · Add a read-only review stage on the prose base — **[eval-gated]**

- **Secret hidden (D6, commitment half):** whether the read-only review
  fan-out is worth a workflow substrate at all. Steps 5–10 already run
  inline in the supervisor (single writer, disk scratchpad, `state.json`
  anchor) after the 2026-09-08 revert, so the only decision left is
  whether to lift `/flow-pr-review`'s parallel read-only lenses plus the
  gate read into a `flow-review-stage` workflow script — the one shape
  D6's evidence supports. No mechanical helper may run inside a model
  agent; anything that is one shell command stays a supervisor Bash call.
- **Depends on:** **f7** — _edge artifact: the error grammar + index the
  eval comparison and the NEEDS HUMAN render rely on._ External: issue #796
  (workflow-entered scenarios measurable under `claude -p`); fall back to
  the `docs/eval/f6/live-run.md` protocol if it has not landed, and say so.
- **Produces:** either a `flow-review-stage` script plus a
  cost-per-pipeline eval metric and `docs/eval/f8/` with both arms, or a
  recorded no-go that leaves the prose supervisor whole.
- **Gate:** score ≥ the prose arm on every suite AND cost ≤ 1.5× the prose
  arm. A miss keeps the prose supervisor as-is and records why.
- **Pre-derived evidence:** same record as f7; the expected magnitudes are
  in its measurement table and are estimates until f8 measures them.

The walking-skeleton root is **f1**: it is the thin slice the epic's core
bet (measured removals) hangs off, and it de-risks the methodology before
any behavior changes ship. f3, f4, and f5 are legal disconnected strands.

## 5. Dependency DAG

```mermaid
graph TD
  f1[f1-eval-harness<br/>MVP · walking-skeleton root]
  f2[f2-scaffold-stress-test]
  f3[f3-ci-check-split]
  f4[f4-env-state-identity]
  f5[f5-workflow-spike]
  f6[f6-workflow-port<br/>contingent]
  f1 -->|eval runner + baseline suites| f2
  f2 -->|scaffold verdict table| f6
  f3 -->|flow-ci-check helper| f6
  f5 -->|go/no-go ADR| f6
  f7[f7-workflow-observability-floor]
  f8[f8-write-path-inline<br/>eval-gated]
  f6 -.->|retrospective D6| f7
  f7 -->|error grammar + run index| f8
```

## 6. Open Questions

- **`claude plugin eval` enablement.** The command is org-gated early
  access; flow's account may or may not obtain enablement during this
  epic. **Recommended:** build the flow-owned harness now (D1) and record
  a forward check at f1's planning — adopt `claude plugin eval` as a
  runner backend when it reaches GA; the report-schema seam makes that a
  swap, not a rewrite.
- **Eval token cost and determinism.** Headless scenario runs spend real
  tokens, and LLM-behavioral evals are noisy. **Recommended:** a small
  fixed scenario set per candidate, deterministic artifact graders over
  emitted JSON/state (not free-form LLM judgment), multiple runs only
  where variance demands it; maintainer-run local, mirroring
  `flow-plugin-contract-lint`'s CI-skip pattern. Seed the scenarios from
  historical, complex pipeline runs (the largest merged flow PRs and their
  recorded state/artifact trails) rather than hand-authored toy examples —
  a direct counter to the named plan risk that too-small scenarios
  green-light removals they cannot falsify.
- **Workflow availability in flow's exact environment.** Docs say GA on
  paid plans (a `/config` toggle on Pro); per-agent model overrides and
  token budgets are undocumented at the workflow layer. **Recommended:**
  f5 settles all of it empirically before f6 commits; model routing rides
  the existing named-agent frontmatter either way.
- **The nine-exemption ledger's fate.** With nesting supported and
  observable, the ledger's platform rationale is gone (verdict 2), but
  `docs/nested-subagents-assessment.md` re-ratified the flat policy on
  context-economy and auditability grounds. **Recommended:** do not
  re-litigate the ledger as its own feature — f6 dissolves the exemption
  prose only for the sites it ports; a standalone ledger rewrite was
  considered and rejected (it would be rework the moment f6 lands, and
  pure-prose governance weight is not epic-shaped on its own).
- **Scaffold candidate set is fixed at three.** Other isolations (e.g.
  the discovery subagent, `/flow-coder` routing) are deliberately out of
  this epic's candidate set. **Recommended:** yes — those isolations were
  re-confirmed as keepers by the research review's planner/generator/
  evaluator finding; further candidates ride the same harness later.
- **checkpoint-pending-clear interacts with recent work.** PR #640 (an
  orientation turn on `/clear` in finished windows) touches the same
  machinery. **Recommended:** f2 treats this candidate as keep-biased —
  the eval must specifically cover the post-`/clear` resume path before
  any removal.
- **ScheduleWakeup's 60s floor vs the 30s early poll cadence.**
  **Recommended:** accept the 60s floor; CI that finishes inside 60s just
  gets its verdict on the first wake — no correctness impact, only
  seconds of latency.
- **Prompt right-sizing.** This is genuinely epic-sized (six PR-sized
  features across four independent surfaces plus a contingent port), not
  an over-decomposed single feature.

## Decision analysis

**Fork: ship the port as one feature vs a spike + port pair.** Exclusive
branches. (a) A single `f-workflow-port` feature is one fewer pipeline,
but its planning phase would have to both settle undocumented platform
capabilities _and_ commit the highest-blast-radius change of the epic in
one PR — and a mid-implementation capability failure strands a
half-ported supervisor. (b) The spike + port pair puts a cheap, throwaway
evidence node in parallel with the measurement chain, gives the epic-run
checkpoint a real kill-switch (cancel f6 on a recorded no-go), and mirrors
the repo's own `p6-distribution-eval` → `p6-distribution-impl` precedent.
Downstream DAG consequence: (a) makes f6 the sole sink with three
unverified premises; (b) converts one premise into a consumed edge
artifact. **Verdict:** (b) — ranked strictly better; the extra pipeline is
the cost of not designing the port on unverified capability claims.

**Fork: stress-test the three scaffolds as one feature vs three.**
Exclusive branches. Three per-candidate features maximize review focus but
triple pipeline overhead for what are individually small deletions, and
they share one root cause (200k-era sizing) and one method (the f1
harness). One feature with a one-candidate-per-commit discipline keeps a
single coherent review object — the verdict table — matching how the repo
reviews evaluation-shaped work. **Verdict:** one feature (f2), with the
per-candidate commit + delta discipline written into its acceptance
criteria.

### Cross-model review (AGY)

Deep-tier review ran with one engaged reviewer (Gemini 3.1 Pro, 6/6
lenses); the second reviewer (Claude Opus 4.6) skipped on `agy-error`, so
the two-reviewer convergence rule does not apply — every point below was
weighed as single-reviewer input.

- **Accepted — seed eval scenarios from historical pipeline runs.**
  Revision: the "Eval token cost and determinism" open question now
  mandates seeding f1's scenarios from the largest merged flow PRs'
  recorded state/artifact trails, not hand-authored toy examples —
  directly countering the named plan risk.
- **Accepted — anchor elapsed math on GitHub-side timestamps.** Revision:
  D3's consequence now prefers immutable GitHub API timestamps (check-run
  `completed_at`, review `submitted_at`) over any host clock, hardening
  the suspension-immunity claim.
- **Overridden — use Promptfoo instead of a flow-owned `flow-eval`.**
  flow's evals grade its own emitted artifacts (state.json, `.flow-tmp`
  result JSONs), not prompt/response pairs; the stable CLI + report-schema
  seam already makes the runner backend swappable (to `claude plugin eval`
  at GA, or an off-the-shelf framework if one ever fits), so adopting a
  dependency now buys nothing the seam doesn't.
- **Overridden — delete all tmux pane options outright.** The publish-only
  mirrors have a real consumer outside identity resolution: the opt-in
  tmux launcher's status-line UX. D4 already deletes every option nothing
  consumes; deleting consumed ones would regress the tmux launcher for no
  identity gain.
- **Overridden — dissolve the whole nine-exemption ledger.** Deliberately
  rejected in Open Questions: the flat-fan-out policy was re-ratified on
  context-economy and auditability grounds independent of the platform
  constraint, and a standalone ledger rewrite becomes rework the moment
  f6 lands. f6 dissolves exemption prose exactly where it ports sites
  into code.
- **Overridden — `FLOW_WORKFLOW_ENABLED` legacy dual-path in f6.** R5
  makes the two substrates mutually exclusive, and a permanent env-gated
  dual path is the backwards-compat shim the repo bans; the spike ADR +
  the cancel-at-checkpoint contingency is the chosen risk control.
- **Overridden — cut f4 to a separate tech-debt epic.** f4 is a parallel
  strand that blocks nothing on the critical path, and env/state-only
  identity is a named goal of the epic prompt, not incidental hygiene.
- (The reviewer's missing-`## Cut list` note is off-contract for this
  artifact shape — `design.md` is deliberately Cut-list-exempt.)

## Recommendation

Proceed — with the two verification-driven restructures already applied
(A rebuilt off the org-gated `claude plugin eval` onto a flow-owned
harness; E split into spike + contingent port) and C re-anchored on the
three real primitives (background completion, Monitor, ScheduleWakeup)
rather than the blogs' single "re-invocation" claim.

## Plan risks

The weakest assumption is that a small, locally-run eval suite can detect
the _absence_ of scaffold value at all — if the three candidates' benefits
manifest only in rare long-tail sessions (deep context pressure, unusual
PR shapes), f2's before/after deltas will read "no regression" for
scaffolds that still matter, the removals will look measured while being
noise, and f6 will then port a supervisor whose safety margins were
quietly stripped — the pre-mortem for this decomposition is "the eval
harness green-lit removals its scenarios were too small to falsify."
