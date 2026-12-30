#!/usr/bin/env bun
/**
 * Renders the supervisor's gate-summary block — the colon-delimited
 * template every `/flow-pipeline` end-state and pending-checkpoint
 * site prints to hand control back to the user.
 *
 * Why: the supervisor hands control back at ~12 distinct sites (every
 * terminal end-state, every NEEDS HUMAN escalation, the
 * plan-pending-review checkpoint, conflict-class merge failure). Each
 * used to emit a differently-shaped
 * block of ad-hoc prose. The user had to read the whole tail of
 * scrollback and infer whether any manual action was required and what
 * it was, separately for each shape. This helper renders one canonical
 * block — `STATUS:` / `PR:` / `WHY:` / `NEXT ACTION:` / optional
 * `CLEANUP:` / optional `FOLLOW-UPS:` / sentinel — so every site looks
 * the same.
 *
 * The follow-ups slot is named generically (not `DEFERRED:`) because
 * the captured block describes follow-ups in BOTH directions: noted
 * but deferred (gated / needs-human paths, captured via
 * `flow-followups run --note-only`) and already-executed (merged path,
 * captured via `flow-followups run`). `flow-followups.formatVerdict`
 * carries its own header prefix that disambiguates the two ("LOCAL
 * FOLLOW-UPS:" vs "LOCAL FOLLOW-UPS (deferred — PR not yet merged):"),
 * so the slot label only names the section.
 *
 * The final line of stdout is ALWAYS the sentinel: `MERGED` /
 * `GATED: <url>` / `NEEDS HUMAN: <reason>` / `cancelled` — preserving
 * the `# End conditions` table contract for `flow-stop-guard` and any
 * scrollback regex. Sentinel lines are NEVER passed through
 * `bin/lib/link.ts` — a downstream parser reads them verbatim.
 * `awaiting-approval` has no sentinel; its final two lines are the
 * worktree + plan-file path bullets, rendered as OSC 8 hyperlinks on a
 * TTY (`bin/lib/link.ts`) or bare paths otherwise. No trailing
 * punctuation either way — the OSC 8 form has an explicit end marker so
 * this is now a fallback, not the mechanism, for terminals/modes without
 * hyperlink support: plain-mode URL auto-detection still greedily eats
 * adjacent punctuation and breaks the click target.
 *
 * The per-reason NEXT_ACTION_BY_REASON mapping is the single source of
 * truth for NEEDS HUMAN escalation responses: a closed list of classes.
 * `--reason` is `<class>` or `<class>: <detail>`; a name off the list (or
 * none) renders under `unclassified` with its text kept as the detail, so
 * the render never fails on the reason. A lint
 * (`bin/escalation-reason-lint.test.ts`) keeps every name flow's skills
 * and helpers emit on the list.
 *
 * Usage:
 *   flow-gate-summary --status <merged|gated|needs-human|awaiting-approval|cancelled>
 *                     [--pr-url <url>]
 *                     [--why <one-line reason>]
 *                     [--reason <needs-human-tag>]
 *                     [--validation-items-file <path>]
 *                     [--after-merge-items-file <path>]
 *                     [--needs-install-file <path>]   (gate verdict's `.needsInstall` JSON list)
 *                     [--deferred-file <path>]
 *                     [--signoff-file <path>]   (gate verdict's `.uiSignoff` JSON; gated only)
 *                     [--worktree <path>]
 *                     [--plan-file <path>]
 *                     [--echo-prose]   (awaiting-approval only; no-op elsewhere)
 *                     [--cleanup]      (renders the terminal-state reap verdict from state.reap)
 *
 * Empty / missing --validation-items-file and --deferred-file are
 * silently suppressed (same convention as `flow-followups.formatVerdict`'s
 * empty-return). The call site does not need to test-then-call.
 *
 * Exit codes:
 *   0 — block rendered to stdout.
 *   2 — bad CLI args.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { renderEchoRecap } from "./lib/echo-recap";
import {
  nowIso,
  pausedPhase,
  readState,
  type PipelinePhase,
  type ReapRecord,
} from "./lib/state";
import { resolveSlugFromEnv } from "./lib/session-identity";
import { finalizePhase } from "./lib/phase-advance";
import {
  closeVerdict,
  isOpenItem,
  windowLine,
  type CloseVerdict,
} from "./lib/close-verdict";
import { recordLastPause } from "./lib/pause-capture";
import {
  classifyAllShellOn,
  findFlowMergeGuardAskEntry,
  personalAskEntryMessage,
} from "./lib/merge-allow-rule";
import { userSettingsPath } from "./lib/claude-user-settings";
import { recordEvent } from "./lib/telemetry";
import {
  CLEAR_ADVICE_THRESHOLD_TOKENS,
  sessionContextTokens,
} from "./lib/session-context";
import { hasUnpushedCommit } from "./lib/unpushed-commit";
import { defaultProjectsRoot } from "./lib/session-discovery";
import { collectRunAttribution } from "./lib/run-attribution";
import {
  appendRunAttribution,
  mergeWithPrior,
  readLatestRunAttributions,
} from "./lib/run-attribution-record";
import {
  armCheckpoint,
  checkpointBodyPath,
  probeFreshness,
  renderArmBanner,
} from "./flow-checkpoint";
import { isValidSlug } from "./lib/slug";
import {
  type GateStatus,
  logLiveNoteIfUnlogged,
  recordGateOutcome,
} from "./lib/checkpoint-history";
import { resolveLens, type OutputLens } from "./lib/output-lens";
import {
  TLDR_MAX_WORDS,
  buildManualAction,
  buildNeedsAttention,
  installStaleFrom,
  needsInstallIndex,
  stripBullet,
  needsInstallLabel,
  parseNeedsInstall,
  type NeedsInstallEntry,
  buildUntracked,
  clampTldr,
} from "./lib/gate-summary-rows";
import {
  evidenceForItem,
  readSignoff,
  uiReviewLine,
  withEvidenceLines,
} from "./lib/gate-summary-signoff";
import type { UiSignoff } from "./lib/ui-signoff-evidence";
import {
  linkPath,
  linkUrl,
  applyLinkModeOptOut,
  resolveLinkMode,
  type LinkMode,
} from "./lib/link";

export type Status =
  | "merged"
  | "gated"
  | "needs-human"
  | "awaiting-approval"
  | "cancelled";

/**
 * The four terminal-state reap verdicts `--cleanup` can render, resolved by
 * `resolveCleanupInput` from `~/.flow/state/<slug>.json`. `record` is the
 * fresh happy path (ok or unclean, both carry a `ReapRecord`); `stale` is a
 * record that predates this render's own `updatedAt` (see the KNOWN
 * STALENESS GAP comment on `renderCleanup`); `missing-record` is a pipeline
 * state file with no `reap` field at all; `no-state` is no resolvable slug
 * or no state file for it.
 */
export type CleanupInput =
  | { kind: "record"; record: ReapRecord }
  | { kind: "stale"; record: ReapRecord }
  | { kind: "missing-record" }
  | { kind: "no-state" };

export type GateSummaryInputs = {
  status: Status;
  prUrl?: string;
  /**
   * The pipeline slug, rendered into the GATED manual-merge command
   * (`flow-merge-guard merge <pr> --slug <slug>`). Absent or invalid renders
   * the literal `<slug>` placeholder.
   */
  slug?: string;
  why?: string;
  reason?: string;
  /** A ci-fix-exhausted stop whose branch holds an unpushed commit. */
  unpushedFix?: boolean;
  validationItems?: string[];
  /** Verified `After merge:` items the gate excluded (gate verdict `.afterMerge`). */
  afterMergeItems?: string[];
  /** Unmarked items needing this branch installed (gate verdict `.needsInstall`). */
  needsInstallItems?: NeedsInstallEntry[];
  /** The gate verdict's `uiSignoff`; renders evidence lines under GATED items. */
  signoff?: UiSignoff;
  deferredBlock?: string;
  worktree?: string;
  planFile?: string;
  echoProse?: boolean;
  /** Measured context tokens of the live session (awaiting-approval only). */
  contextTokens?: number;
  cleanup?: CleanupInput;
  /** One sentence, already clamped to TLDR_MAX_WORDS — see `clampTldr`. */
  tldr?: string;
  /**
   * Optional and defaults to `"dev"` at this pure-function layer — the
   * CLI (`run()`) is where `resolveLens` applies the real flag > config >
   * `"pm"` precedence and where every SKILL.md call site passes `--lens`
   * explicitly, so this default only governs a direct `render()` call
   * (e.g. every pre-existing test in `flow-gate-summary.test.ts`) that
   * omits `lens` — it must keep reproducing today's shape unchanged.
   */
  lens?: OutputLens;
  /** Pre-rendered `flow-untracked render --format gate --unfiled-only` lines. */
  untrackedBlock?: string;
  /** The one composed count line, e.g. "12 findings fixed, 2 deferred". */
  countsLine?: string;
  /**
   * Optional and defaults to autodetect (`resolveLinkMode()`) at this pure
   * layer — mirrors `lens` above. `run()` resolves it once from
   * `--link-mode` (or the TTY autodetect) and threads it in; a direct
   * `render()` call (every pre-existing test) that omits it gets
   * `resolveLinkMode()`'s own default, which is `"plain"` when
   * `process.stdout.isTTY` is undefined (the vitest environment), so
   * existing byte-exact assertions are unaffected.
   */
  linkMode?: LinkMode;
  /**
   * One extra line rendered under a NEEDS HUMAN pause only (the other
   * statuses ignore it). `run()` derives it for `merge-permission-denied`
   * when the user's settings lack the merge allow rule; a direct `render()`
   * call omits it and gets no line.
   */
  mergeRuleHint?: string;
  /**
   * The close-readiness verdict for this render's target phase. `run()`
   * computes it from state (the merged block renders while state is still
   * `merging`, so it passes the `--status` phase); absent for an unreadable
   * state or a direct `render()` call, in which case no WINDOW row renders and
   * merged/cancelled keep their literal NEXT ACTION.
   */
  verdict?: CloseVerdict;
};

const VALID_STATUSES: ReadonlySet<string> = new Set([
  "merged",
  "gated",
  "needs-human",
  "awaiting-approval",
  "cancelled",
]);

/**
 * Terminal-phase mapping for the write `run()` performs as a side effect
 * of a successful render — see `TERMINAL_PHASE_EMITTERS` in
 * `./lib/phase-advance`, which names this file as the emitter for every
 * phase it tracks (`merged`/`gated`/`needs-human`/`cancelled`). The lint
 * deliberately scopes to just those four phases: `flow-epic-create`
 * legitimately writes `phase: cancelled` too, for epic-orchestration
 * flows outside this map. `awaiting-approval` is not terminal, so it maps
 * to `null` (no write).
 */
const TERMINAL_PHASE_BY_STATUS: Record<Status, PipelinePhase | null> = {
  merged: "merged",
  gated: "gated",
  "needs-human": "needs-human",
  "awaiting-approval": null,
  cancelled: "cancelled",
};

// The recovery step every reason whose remediation is "wait/fix upstream,
// then continue" resolves to. `flow feature resume <slug>` alone refuses
// while the paused pipeline window is still open (bin/lib/feature.ts's
// worktree-guard on a live session) — the dead end both cross-model
// reviewers and the blind critic flagged at plan review. Naming a single
// exported constant, rather than inlining the sentence per-reason, means
// every reason using it drifts together rather than silently diverging.
export const CONTINUE_OR_RESUME_STEP =
  "reply done in the pipeline window (after a /clear if you like), or close the window first, then run flow feature resume <slug>";

// Per-reason NEXT ACTION mapping: the closed list of NEEDS HUMAN classes.
// Keys are the reason tags documented in references/failure-recovery.md's
// cap table (plus the inline ones across SKILL.md) and the general classes
// no flow step names. A new cap-table reason adds its own entry here first; a
// general class is added by promoting a recurring `unclassified` detail
// (references/failure-recovery.md).
// Multi-action recipes carry an embedded newline: `<header>\n  1. <step>\n  2.
// <step>` — see `pushNextAction` below and `references/pause-output-contract.md`
// `## Step contract` for the shape rule. A recipe with only one discrete
// action (one copy-pasteable command or one decision) stays a plain
// single-line string; it is never padded into a one-item numbered list.
export const NEXT_ACTION_BY_REASON: Record<string, string> = {
  "triage-ambiguous": `Restate the request so its kind of change is clear.
  1. Attach (flow attach <slug>).
  2. Restate the request with a clearer intent (feature / bug / refactor / docs / infra / chore).`,
  "worktree-create-failed": `Clear the blocker, clean up this launch, and relaunch.
  1. Inspect the flow-new-worktree stderr in scrollback for disk space or branch-name collisions.
  2. Once resolved, run flow done <slug> to clean up the failed launch.
  3. Re-launch with flow feature create "<description>"`,
  "wrong-repo": `Relaunch in the right repository; this request belongs to a different one.
  1. flow done <slug>
  2. cd <the right checkout> && flow feature create "<description>"`,
  "prompt-contradiction": `Restate the request so its claims match the repository.
  1. flow attach <slug>
  2. Restate the claim the evidence contradicted, or say which side is right.`,
  "plan-missing": `Relaunch planning with a more specific description.
  1. Attach (flow attach <slug>).
  2. Re-run /flow-pipeline with a more specific description, or invoke /flow-product-planning manually in the worktree.`,
  "pr-missing": `Fix GitHub access so the pull request can open, then reply done in the pipeline window.
  1. Check gh auth status, branch protection, and network reachability.
  2. ${CONTINUE_OR_RESUME_STEP}`,
  "scout-missing": `Reply in the pipeline window to re-run implementation.
  1. Attach (flow attach <slug>).
  2. Re-invoke /flow-new-feature directly so the scout subagent runs again.`,
  "approval-ambiguous":
    "Attach (flow attach <slug>) and reply approve, redirect <new direction>, or cancel.",
  "implement-failed": `Check what implementation produced, then redirect it with a fix hint.
  1. Attach (flow attach <slug>).
  2. Inspect <worktree>/.flow-tmp/ for skill output.
  3. Redirect /flow-new-feature with a fix hint.`,
  "verify-exhausted": `Read the failure log, then reply in the pipeline window with a fix hint.
  1. Attach (flow attach <slug>).
  2. Redirect /flow-verify with the failure hint from <worktree>/.flow-tmp/verify-failure-N.log`,
  "browser-retry-pending": `Reply retry in the pipeline window to re-run the open browser checks, then the merge gate.
  1. Attach (flow attach <slug>).
  2. Reply retry, or close the window first, then run flow feature resume <slug>`,
  "ci-hang": `Check the stalled CI run, then reply done in the pipeline window.
  1. Attach (flow attach <slug>).
  2. Inspect GitHub Actions for the stalled check.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "pr-blocked": `Satisfy the branch-protection rule, then reply done in the pipeline window.
  1. Satisfy the protection rule on GitHub.
  2. ${CONTINUE_OR_RESUME_STEP}`,
  "ci-fix-exhausted": `Read the last CI failure, then send a targeted fix hint.
  1. Attach (flow attach <slug>).
  2. Inspect the last CI failure log.
  3. Redirect /flow-new-feature mode=fix with a targeted fix hint.`,
  // Lookup key only, never a --reason value: ci-fix-exhausted with an unpushed commit.
  "ci-fix-unpushed": `Reply push in the pipeline window to send the commit to CI.
  1. Attach (flow attach <slug>) and reply push.
  2. Or close the window first, then run flow feature resume <slug>, then reply push.`,
  "review-fix-exhausted": `Review the unresolved findings, then send a fix.
  1. Attach (flow attach <slug>).
  2. Inspect the unresolved /flow-pr-review findings on the PR.
  3. Redirect /flow-new-feature mode=fix`,
  "review-failed": `Check the review output, then re-run the review.
  1. Attach (flow attach <slug>).
  2. Inspect <worktree>/.flow-tmp/pr-review-result.json (if present).
  3. Re-invoke /flow-pr-review <PR>`,
  "review-partial": `Reply in the pipeline window to resume the review where it stopped.
  1. Attach (flow attach <slug>).
  2. Inspect <worktree>/.flow-tmp/pr-review-result.json's .missed_steps
  3. Re-invoke /flow-pr-review <PR> --resume-from <step>`,
  "gh-error": `Fix GitHub access for the failed command, then reply done in the pipeline window.
  1. Attach (flow attach <slug>).
  2. Check gh auth status and network reachability.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "pr-closed-without-merge":
    "Decide: reopen the PR (gh pr reopen <pr>) or run flow done <slug> to clean up",
  "pr-closed-mid-flight":
    "Decide: reopen the PR (gh pr reopen <pr>) or run flow done <slug> to clean up",
  "test-steps-section-missing": `Add a Test Steps section to the PR description, then reply done in the pipeline window.
  1. Attach (flow attach <slug>).
  2. Edit the PR body to add a ## Test Steps section.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "gate-override-without-confirmation": `Validate the open Test Steps yourself, or confirm the merge override.
  1. Either validate the Test Steps and merge the PR on GitHub yourself,
  2. Or reply with a fresh, explicit instruction to merge this gated PR anyway, so the supervisor can confirm and record the override.`,
  "merge-permission-denied": `Reply merge #<pr> in the pipeline window to re-check the gate, merge and clean up.
  1. Attach (flow attach <slug>).
  2. Reply merge #<pr>, or close the window first, then run flow feature resume <slug>`,
  "merge-refused": `Fix what the merge guard named, then reply done in the pipeline window.
  1. Attach (flow attach <slug>).
  2. Read the reason above and fix it (the PR open and this pipeline's own, auto-merge allowed, CI settled).
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "merge-failed": `Resolve the conflicts yourself, or let the pipeline retry the merge.
  1. Inspect <worktree>/.flow-tmp/merge-resolver-result.json (if present).
  2. Resolve conflicts manually, then ${CONTINUE_OR_RESUME_STEP} (re-runs the step 9 gate, then merges), OR merge the PR on GitHub yourself.`,
  "merge-resolver-missing-artifact": `Resolve the conflicts yourself, or let the pipeline retry the merge.
  1. Inspect <worktree>/.flow-tmp/ for partial resolver state.
  2. Resolve conflicts manually, then ${CONTINUE_OR_RESUME_STEP} (re-runs the step 9 gate, then merges), OR merge the PR on GitHub yourself.`,
  "merge-resolver-spawn-denied": `Merge the base branch in by hand, then merge the PR.
  1. Run cd <worktree> && git fetch origin <base> && git merge origin/<base>
  2. STOP and resolve every conflict marker in your editor before committing.
  3. Once resolved, run git add <resolved-files>, git commit, git push
  4. If the push is rejected non-fast-forward, origin/<pr-branch> advanced (not the base) -- run git fetch origin <pr-branch> && git merge origin/<pr-branch>, then push again; do NOT force.
  5. Then ${CONTINUE_OR_RESUME_STEP} (re-runs the step 9 gate, then merges), OR merge the PR on GitHub yourself.`,
  "verify-loop-missing-artifact": `Run the checks yourself, fix what fails, then reply done in the pipeline window.
  1. Inspect <worktree>/.flow-tmp/ for partial verify-loop state.
  2. Run (cd <worktree> && flow-pre-commit --json) and fix any failures manually.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "branch-mismatch":
    "Inspect git reflog and git worktree list before any further git commands; do NOT auto-recover",
  "terminal-regression": `Check the other pipeline's saved state before changing anything.
  1. Inspect ~/.flow/state/<slug>.json
  2. If the victim is genuinely terminal, restore it with flow-state-update --phase <merged|gated|...> --force --slug <victim-slug>; do NOT auto-recover.`,
  "cross-branch-operation-attempted": `Check which working copy the failed command targeted, then fix it by hand.
  1. Inspect git worktree list and the failed command's stderr.
  2. Resolve manually.`,
  // Not CONTINUE_OR_RESUME_STEP: restarting claude ends this window's
  // session, so there is no window left to reply `done` in — the only
  // recovery route is closing the window and running `flow feature resume`.
  "task-tool-unavailable": `Restart Claude so it can start helper agents, then resume.
  1. Restart claude (or upgrade the CLI) so the Task tool is surfaced top-level.
  2. Once resolved, close the pipeline window first, then run flow feature resume <slug>`,
  "state-missing-on-resume": "Run flow feature create <description> afresh.",
  "worktree-missing-on-resume":
    "Decide: recreate the worktree manually (git worktree add) or run flow done <slug> to clean up",
  "flow-setup-upgrade-failed":
    "Run flow install --upgrade manually from the canonical install root and inspect its output",
  "fix-applier-missing-artifact": `Check whether the review fixes landed, then re-run the review.
  1. Inspect git log on the feature branch and the PR body's Local Follow-ups section.
  2. Then re-invoke /flow-pr-review`,
  "pr-review-missing-artifact": `Check the partial review output, then re-run the review.
  1. Attach (flow attach <slug>).
  2. Inspect <worktree>/.flow-tmp/ for partial state.
  3. Re-invoke /flow-pr-review <PR>`,
  "coder-failed": `Check the code-edit output, then re-run the step.
  1. Attach (flow attach <slug>).
  2. Inspect <worktree>/.flow-tmp/coder-result.json (if present).
  3. Re-invoke the caller skill.`,
  "coder-safeguards-stop": `Read the request IDs, fix any padded guidance file, then resume.
  1. Read the request IDs in <worktree>/.flow-tmp/safeguards-retries.jsonl.
  2. If a padded guidance file is named, run flow-safeguards compact --in-place <file> in that repository and commit.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "consolidator-safeguards-stop": `Reply done to re-run only the review's combining step; every review result is saved.
  1. Optional: to report the stop, find its request IDs in <worktree>/.flow-tmp/safeguards-retries.jsonl.
  2. ${CONTINUE_OR_RESUME_STEP}`,
  "smoketest-needs-creds": `Make the test-user credentials available, then reply done in the pipeline window.
  1. Run flow-ui-login check --manifest .flow/ui-validation.json — it prints names only. If a variable shows present: false, set it in your shell env or the worktree .env.
  2. If both show present: true, a refusal that repeats usually means a deny or ask rule in your own Claude settings matches flow-ui-login or the chrome-devtools fill tool. Remove that rule, then retry. Nothing is lost: the UI check is skipped, and the PR and its other checks are intact.
  3. A pipeline started before the upgrade picks up the new pre-approval only after flow feature resume <slug>; reply done alone will not bring it in.
  4. ${CONTINUE_OR_RESUME_STEP}`,
  "state-file-missing-on-start": `Check whether this pipeline's saved state exists; relaunch it only if it is missing.
  1. Check ~/.flow/state/<slug>.json
  2. If it is missing, never work inline on the base branch — re-run flow feature create "<description>"`,
  "agent-stalled": `Check what the stalled review agent finished, then re-run the review.
  1. Attach (flow attach <slug>).
  2. Inspect git log on the feature branch for the fixes that landed, and the PR body's Local Follow-ups section.
  3. Re-invoke /flow-pr-review <PR>`,
  "consolidator-missing-artifact": `Reply done: with all reviewer results saved only combining re-runs, else the whole review.
  1. If the reason shown is a usage limit, sign-in or outdated flow helper, fix that first.
  2. ${CONTINUE_OR_RESUME_STEP}`,
  "consolidator-schema-failure": `Check which review output is malformed, then re-run the review.
  1. Attach (flow attach <slug>).
  2. Inspect each per-agent output in <worktree>/.flow-tmp/ and the consolidator's candidate file for the malformed one.
  3. Re-invoke /flow-pr-review <PR>`,
  "gh-unavailable": `Fix GitHub access so CI status can be read, then reply done in the pipeline window.
  1. Attach (flow attach <slug>).
  2. Check gh auth status and network reachability.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "intent-drift": `Decide whether the change still matches your request, then reply in the pipeline window.
  1. Attach (flow attach <slug>).
  2. Read the guessed purpose and the actual request in the WHY line and the review summary.
  3. Reply with a redirect that says what the change should do, or cancel to stop the pipeline.`,
  "interview-loop": `Restate the request with the missing answers so planning can finish.
  1. Attach (flow attach <slug>).
  2. Read <worktree>/.flow-tmp/interview-questions.md for what planning still needs.
  3. Reply with the answers, or restate the request with a more specific description.`,
  "request-file-missing": `Relaunch the request; the launcher's request file did not arrive.
  1. Run flow done <slug> to clean up this launch.
  2. Re-launch with flow feature create "<description>"`,
  "review-fix-verify-failed": `Read the verify failure, then reply in the pipeline window with a fix hint.
  1. Attach (flow attach <slug>).
  2. Inspect the failing checks in <worktree>/.flow-tmp/fix-applier-result.json (commits[].verify_status).
  3. Redirect /flow-new-feature mode=fix with a targeted fix hint.`,
  "review-setup-incomplete": `Check the review setup output, then re-run the review.
  1. Attach (flow attach <slug>).
  2. Read <worktree>/.flow-tmp/pr-review-result.json for what setup could not get (the PR metadata, the diff, or a changed file missing from the diff).
  3. Fix the cause (GitHub access, a deleted branch), then re-invoke /flow-pr-review <PR>, or check a missing file yourself and merge by hand`,
  "review-coverage-incomplete": `Read the unread files the result names, then re-run the review.
  1. Attach (flow attach <slug>).
  2. Read <worktree>/.flow-tmp/pr-review-result.json for the files no reviewer read.
  3. Re-invoke /flow-pr-review <PR>, or check those files yourself and merge by hand`,
  "owner-pause": `Reply in the pipeline window when you are ready to continue; nothing failed.
  1. Read the pause above: you asked the pipeline to stop here.
  2. ${CONTINUE_OR_RESUME_STEP}`,
  "owner-decision": `Read the question above, then reply with your decision in the pipeline window.
  1. Read the question and the detail in the WHY line.
  2. Reply with your decision; nothing is lost. Or close the window first, then run flow feature resume <slug>`,
  "credentials-needed": `Make the missing credential available, then reply done in the pipeline window.
  1. Read the WHY line for which key, token or secret is missing or was refused.
  2. Set it in your shell environment or the worktree .env file.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "permission-denied": `Run the refused action yourself or adjust the rule, then reply done in the pipeline window.
  1. Read the WHY line for the action a permission rule refused.
  2. Run that action yourself, or change the rule in your Claude settings that refused it.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "local-environment-broken": `Fix what is broken on this machine, then reply done in the pipeline window.
  1. Read the WHY line and the last failing command above to find it (a local database, git config, a sleeping machine).
  2. Fix it and re-run that command.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "blocked-on-dependency": `Resolve the PR or pipeline this one waits on, then reply done in the pipeline window.
  1. Read the WHY line for which PR or pipeline this one waits on.
  2. Merge it or finish it.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  "flow-install-broken": `Fix the install from the canonical checkout, then resume the pipeline.
  1. In the canonical checkout, run flow install --upgrade from its root.
  2. Confirm the missing skill or helper from the WHY line is back.
  3. ${CONTINUE_OR_RESUME_STEP}`,
  unclassified: `Read what happened in the WHY line, then fix it or reply with a direction.
  1. Read the WHY line and the last failing command above.
  2. Fix it, then ${CONTINUE_OR_RESUME_STEP}
  3. Or, to steer it instead, reply with a direction in the pipeline window.`,
};

// One entry per NEXT_ACTION_BY_REASON key, listing the EXACT
// copy-pasteable command substrings each recipe's prose contains (or
// `[]` when the recipe is command-free). `bin/gate-summary-recipe-lint.test.ts`
// asserts every declared string is a verbatim substring of its recipe
// and that it shell-parses after placeholder substitution — this is
// the sibling-export shape rather than widening NEXT_ACTION_BY_REASON
// itself, so the render loop in flow-gate-summary.test.ts (which
// iterates Object.keys(NEXT_ACTION_BY_REASON) against a plain string
// value) stays untouched.
export const RECIPE_COMMANDS: Record<string, readonly string[]> = {
  "triage-ambiguous": ["flow attach <slug>"],
  "worktree-create-failed": [
    "flow done <slug>",
    'flow feature create "<description>"',
  ],
  "wrong-repo": ["flow done <slug>", 'flow feature create "<description>"'],
  "prompt-contradiction": ["flow attach <slug>"],
  "plan-missing": ["flow attach <slug>"],
  "pr-missing": ["gh auth status", "flow feature resume <slug>"],
  "scout-missing": ["flow attach <slug>"],
  "approval-ambiguous": ["flow attach <slug>"],
  "implement-failed": ["flow attach <slug>"],
  "verify-exhausted": ["flow attach <slug>"],
  "browser-retry-pending": ["flow attach <slug>", "flow feature resume <slug>"],
  "ci-hang": ["flow attach <slug>", "flow feature resume <slug>"],
  "pr-blocked": ["flow feature resume <slug>"],
  "ci-fix-exhausted": ["flow attach <slug>"],
  "ci-fix-unpushed": ["flow attach <slug>", "flow feature resume <slug>"],
  "review-fix-exhausted": ["flow attach <slug>"],
  "review-failed": ["flow attach <slug>"],
  "review-partial": ["flow attach <slug>"],
  "gh-error": [
    "flow attach <slug>",
    "gh auth status",
    "flow feature resume <slug>",
  ],
  "pr-closed-without-merge": ["gh pr reopen <pr>", "flow done <slug>"],
  "pr-closed-mid-flight": ["gh pr reopen <pr>", "flow done <slug>"],
  "test-steps-section-missing": [
    "flow attach <slug>",
    "flow feature resume <slug>",
  ],
  "gate-override-without-confirmation": [],
  "merge-permission-denied": [
    "flow attach <slug>",
    "flow feature resume <slug>",
  ],
  "merge-refused": ["flow attach <slug>", "flow feature resume <slug>"],
  "merge-failed": ["flow feature resume <slug>"],
  "merge-resolver-missing-artifact": ["flow feature resume <slug>"],
  "merge-resolver-spawn-denied": [
    "cd <worktree> && git fetch origin <base> && git merge origin/<base>",
    "git add <resolved-files>",
    "git commit",
    "git push",
    "git fetch origin <pr-branch> && git merge origin/<pr-branch>",
    "flow feature resume <slug>",
  ],
  "verify-loop-missing-artifact": ["flow feature resume <slug>"],
  "branch-mismatch": ["git reflog", "git worktree list"],
  "terminal-regression": [
    "flow-state-update --phase <merged|gated|...> --force --slug <victim-slug>",
  ],
  "cross-branch-operation-attempted": ["git worktree list"],
  "task-tool-unavailable": ["flow feature resume <slug>"],
  "state-missing-on-resume": ["flow feature create <description>"],
  "worktree-missing-on-resume": ["git worktree add", "flow done <slug>"],
  "flow-setup-upgrade-failed": ["flow install --upgrade"],
  "fix-applier-missing-artifact": ["git log"],
  "pr-review-missing-artifact": ["flow attach <slug>"],
  "coder-failed": ["flow attach <slug>"],
  "coder-safeguards-stop": [
    "flow-safeguards compact --in-place",
    "flow feature resume <slug>",
  ],
  "consolidator-safeguards-stop": ["flow feature resume <slug>"],
  "smoketest-needs-creds": ["flow feature resume <slug>"],
  "state-file-missing-on-start": ['flow feature create "<description>"'],
  "agent-stalled": ["flow attach <slug>", "git log"],
  "consolidator-missing-artifact": ["flow feature resume <slug>"],
  "consolidator-schema-failure": ["flow attach <slug>"],
  "gh-unavailable": [
    "flow attach <slug>",
    "gh auth status",
    "flow feature resume <slug>",
  ],
  "intent-drift": ["flow attach <slug>"],
  "interview-loop": ["flow attach <slug>"],
  "request-file-missing": [
    "flow done <slug>",
    'flow feature create "<description>"',
  ],
  "review-fix-verify-failed": ["flow attach <slug>"],
  "review-setup-incomplete": ["flow attach <slug>"],
  "review-coverage-incomplete": ["flow attach <slug>"],
  "owner-pause": ["flow feature resume <slug>"],
  "owner-decision": ["flow feature resume <slug>"],
  "credentials-needed": ["flow feature resume <slug>"],
  "permission-denied": ["flow feature resume <slug>"],
  "local-environment-broken": ["flow feature resume <slug>"],
  "blocked-on-dependency": ["flow feature resume <slug>"],
  "flow-install-broken": [
    "flow install --upgrade",
    "flow feature resume <slug>",
  ],
  unclassified: ["flow feature resume <slug>"],
};

// Rule-3 escape hatch: tags whose prose trips the high-recall
// command-word detector (a COMMAND_WORDS token appears somewhere in
// the prose) but carry no copy-pasteable command — every entry names
// the benign token that tripped the detector so the escape hatch stays
// auditable rather than a silent bypass. Currently empty: no recipe's
// prose trips the detector without also declaring a command.
export const RECIPE_COMMANDS_NONE: readonly string[] = [];

// Verbs a recipe's first line (its imperative headline) may open with.
// `bin/gate-summary-recipe-lint.test.ts` pins every headline's first word
// against this list; extend it deliberately when a new headline needs a
// new verb, rather than loosening the spec.
export const HEADLINE_VERBS: readonly string[] = [
  "Add",
  "Attach",
  "Check",
  "Clear",
  "Confirm",
  "Decide",
  "Fix",
  "Inspect",
  "Make",
  "Merge",
  "Read",
  "Re-run",
  "Relaunch",
  "Reply",
  "Resolve",
  "Restart",
  "Restate",
  "Resume",
  "Review",
  "Run",
  "Satisfy",
  "Validate",
];

// Per-reason WHY default: the one-line diagnosis a NEEDS HUMAN render shows
// when the call site passed no --why. Keyed exactly like
// NEXT_ACTION_BY_REASON (parity is spec-pinned). Impact first, no internal
// jargon — the recipe headline says what to do, this says what went wrong.
export const WHY_BY_REASON: Record<string, string> = {
  "triage-ambiguous":
    "The request could be read as more than one kind of change, so planning did not start.",
  "worktree-create-failed":
    "flow could not create this pipeline's working copy, so there is nothing to resume.",
  "wrong-repo":
    "The request names surfaces and domain terms that do not exist in this repository, so planning did not start.",
  "prompt-contradiction":
    "A concrete claim in the request conflicts with what the repository shows, so planning did not start.",
  "plan-missing":
    "Planning ended without writing a plan, so implementation cannot start.",
  "pr-missing": "The pull request could not be opened on GitHub.",
  "scout-missing":
    "The codebase scan that precedes implementation produced no report.",
  "approval-ambiguous":
    "Your reply at plan review did not clearly approve, redirect, or cancel.",
  "implement-failed": "Implementation stopped without a usable result.",
  "verify-exhausted":
    "The automated checks still fail after every automatic fix attempt.",
  "browser-retry-pending":
    "Some browser checks did not run because the app's environment was not ready; nothing is lost.",
  "ci-hang": "CI has not finished in the expected time and may be stuck.",
  "pr-blocked":
    "Branch protection blocks the merge (a failing required check, a missing required review, CODEOWNERS, or linear history), and waiting will not clear it.",
  "ci-fix-exhausted": "CI still fails after three failed CI fixes in a row.",
  "ci-fix-unpushed":
    "flow stopped at its own limit of three failed CI fixes in a row; this is not a Claude Code permission block. This branch has a commit that is not pushed yet; nothing is lost.",
  "review-fix-exhausted":
    "Review findings remain after every automatic fix round.",
  "review-failed": "The code review stopped with an error.",
  "review-partial": "The code review stopped partway through.",
  "gh-error": "A GitHub command failed.",
  "pr-closed-without-merge": "The PR was closed without being merged.",
  "pr-closed-mid-flight":
    "The PR was closed while the pipeline was still working on it.",
  "test-steps-section-missing":
    "The PR description has no Test Steps section, so flow cannot tell whether it is safe to merge on its own.",
  "gate-override-without-confirmation":
    "The PR still has unchecked Test Steps, and the merge guard will not merge it without your fresh confirmation.",
  "merge-permission-denied":
    "The permission system refused the merge although every check passed; nothing was merged and nothing is lost.",
  "merge-refused":
    "The merge guard refused the merge because a precondition it re-checks did not hold; nothing was merged and nothing is lost.",
  "merge-failed":
    "The automatic merge-conflict resolver could not finish the merge.",
  "merge-resolver-missing-artifact":
    "The merge-conflict resolver ended without reporting a result.",
  "merge-resolver-spawn-denied":
    "A permission rule stopped flow from starting its merge-conflict resolver.",
  "verify-loop-missing-artifact":
    "The automatic check-and-fix loop ended without reporting a result.",
  "branch-mismatch":
    "The working copy is on a different branch than this pipeline expects.",
  "terminal-regression":
    "flow blocked a change that would have moved a finished pipeline back to unfinished, likely because 'flow feature create' ran inside another pipeline's window.",
  "cross-branch-operation-attempted":
    "flow refused a command that would have acted on another pipeline's working copy.",
  "task-tool-unavailable": "This session could not start a helper agent.",
  "state-missing-on-resume":
    "This pipeline's saved state is missing, so it cannot be resumed.",
  "worktree-missing-on-resume":
    "This pipeline's working copy no longer exists.",
  "flow-setup-upgrade-failed": "Upgrading flow's installed helpers failed.",
  "fix-applier-missing-artifact":
    "The review-fix step ended without reporting a result.",
  "pr-review-missing-artifact":
    "The code review ended without writing its result.",
  "coder-failed": "The helper agent that applies code edits failed.",
  "coder-safeguards-stop":
    "The code-edit agent had two safety stops, including on one automatic retry without its guidance reads.",
  "consolidator-safeguards-stop":
    "A safety stop ended the review's combining step and it could not recover by itself; every review result is saved.",
  "smoketest-needs-creds":
    "The UI check could not use the test-user credentials: they were not found, or a permission check refused access.",
  "state-file-missing-on-start":
    "The launch likely stopped before it saved the pipeline's state.",
  "agent-stalled":
    "A helper agent stopped making progress and did not recover after one resume attempt.",
  "consolidator-missing-artifact":
    "A review agent ended without writing its result.",
  "consolidator-schema-failure":
    "The review's consolidation step found malformed output, so the review cannot continue.",
  "gh-unavailable":
    "CI status could not be read from GitHub for 20 minutes, so the pipeline cannot tell whether CI passed.",
  "intent-drift":
    "The review found the change contradicts what you asked for, so it needs your judgment before review continues.",
  "interview-loop":
    "Planning asked its questions twice and still wrote no plan.",
  "request-file-missing":
    "The launcher's request file did not arrive, so the pipeline has no request to work on.",
  "review-fix-verify-failed":
    "The checks still fail after the review's fixes were applied.",
  "review-setup-incomplete":
    "The review could not get the PR or every changed file, so it did not start.",
  "review-coverage-incomplete":
    "No reviewer read some changed files, so the review is not clean.",
  "owner-pause":
    "You asked the pipeline to stop here; nothing failed and nothing is lost.",
  "owner-decision":
    "The plan or build needs your decision before it can go on; nothing failed.",
  "credentials-needed":
    "A key, token or secret the pipeline needs is missing or was refused.",
  "permission-denied":
    "A permission rule refused an action the pipeline needed.",
  "local-environment-broken":
    "Something on this machine outside the change blocks the checks or the push.",
  "blocked-on-dependency":
    "This pipeline waits on another PR or pipeline to finish first.",
  "flow-install-broken":
    "A flow skill or helper this pipeline needs is missing from the install.",
  unclassified: "This stop does not match a listed class",
};

// The class a reason falls under when it names none of NEXT_ACTION_BY_REASON's
// keys (or none at all): it renders, is recorded, and is counted as unlisted.
export const CATCH_ALL_REASON = "unclassified";

// Classes for stops no flow step names; `references/phases/failure-paths.md`
// ("Naming the stop") lists them for the model that writes `--reason`.
export const GENERAL_REASON_CLASSES: readonly string[] = [
  "owner-pause",
  "owner-decision",
  "credentials-needed",
  "permission-denied",
  "local-environment-broken",
  "blocked-on-dependency",
  "flow-install-broken",
  CATCH_ALL_REASON,
];

export type ParsedReason = {
  cls: string;
  detail: string | null;
  listed: boolean;
};

// Longest `reason_detail` written to telemetry (a stderr paste would
// otherwise push the row past serializeEvent's soft cap).
const REASON_DETAIL_MAX = 200;

const collapseLines = (s: string): string => s.replace(/\s+/g, " ").trim();

/**
 * Resolves `--reason` (`<class>` or `<class>: <detail>`) to a listed class.
 * The head before the first ':' is trimmed and lowercased; Object.hasOwn keeps
 * prototype keys (`constructor`, `__proto__`) from resolving as listed. Any
 * other text, or none, is `unclassified` with the text kept as the detail.
 * Never throws: an escalation must land on the first call.
 */
export function parseReason(raw: string | undefined): ParsedReason {
  const text = collapseLines(raw ?? "");
  if (!text) return { cls: CATCH_ALL_REASON, detail: null, listed: false };
  const colonIdx = text.indexOf(":");
  const head = (colonIdx >= 0 ? text.slice(0, colonIdx) : text)
    .trim()
    .toLowerCase();
  if (
    head !== "ci-fix-unpushed" &&
    Object.hasOwn(NEXT_ACTION_BY_REASON, head)
  ) {
    const rest = colonIdx >= 0 ? text.slice(colonIdx + 1).trim() : "";
    return { cls: head, detail: rest || null, listed: true };
  }
  return { cls: CATCH_ALL_REASON, detail: text, listed: false };
}

/** `cls` or `cls: detail` — the sentinel and history text. */
export function formatReason(p: ParsedReason): string {
  return p.detail ? `${p.cls}: ${p.detail}` : p.cls;
}

type Args = {
  status: Status;
  prUrl?: string;
  why?: string;
  reason?: string;
  tldr?: string;
  validationItemsFile?: string;
  afterMergeItemsFile?: string;
  needsInstallFile?: string;
  signoffFile?: string;
  deferredFile?: string;
  worktree?: string;
  planFile?: string;
  echoProse?: boolean;
  cleanup?: boolean;
  lens?: string;
  untrackedFile?: string;
  countsLine?: string;
  slug?: string;
  linkMode?: LinkMode;
};

const VALID_LINK_MODES: ReadonlySet<string> = new Set([
  "terminal",
  "markdown",
  "plain",
]);

export function parseArgs(argv: string[]): Args | { error: string } {
  const out: Partial<Args> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    // --echo-prose and --cleanup are boolean flags with no value; handle
    // them before the value-required guard so neither consumes the next
    // token.
    if (flag === "--echo-prose") {
      out.echoProse = true;
      continue;
    }
    if (flag === "--cleanup") {
      out.cleanup = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      return { error: `${flag} requires a value` };
    }
    switch (flag) {
      case "--status":
        if (!VALID_STATUSES.has(value)) {
          return {
            error: `--status must be one of ${[...VALID_STATUSES].join(", ")}, got '${value}'`,
          };
        }
        out.status = value as Status;
        break;
      case "--pr-url":
        out.prUrl = value;
        break;
      case "--why":
        out.why = value;
        break;
      case "--reason":
        out.reason = value;
        break;
      case "--tldr":
        out.tldr = value;
        break;
      case "--validation-items-file":
        out.validationItemsFile = value;
        break;
      case "--after-merge-items-file":
        out.afterMergeItemsFile = value;
        break;
      case "--needs-install-file":
        out.needsInstallFile = value;
        break;
      case "--deferred-file":
        out.deferredFile = value;
        break;
      case "--signoff-file":
        out.signoffFile = value;
        break;
      case "--worktree":
        out.worktree = value;
        break;
      case "--plan-file":
        out.planFile = value;
        break;
      case "--lens":
        out.lens = value;
        break;
      case "--untracked-file":
        out.untrackedFile = value;
        break;
      case "--counts-line":
        out.countsLine = value;
        break;
      case "--slug":
        if (!isValidSlug(value)) {
          return {
            error: `--slug requires a valid slug value (got: ${value})`,
          };
        }
        out.slug = value;
        break;
      case "--link-mode":
        if (!VALID_LINK_MODES.has(value)) {
          return {
            error: `--link-mode must be one of ${[...VALID_LINK_MODES].join(", ")}, got '${value}'`,
          };
        }
        out.linkMode = value as LinkMode;
        break;
      default:
        return { error: `unknown flag: ${flag}` };
    }
    i++;
  }
  if (!out.status) return { error: "--status is required" };
  return out as Args;
}

/**
 * Resolves the NEXT ACTION recipe for a NEEDS HUMAN escalation.
 *
 * `task-tool-unavailable:<site>` is a parameterised reason: the cap
 * table lists six sub-sites but the helper carries one entry, so the
 * head before the first ':' picks the mapping. The detail is NOT part
 * of the recipe — it is diagnosis, so the WHY row carries it. Unlisted
 * or missing reasons resolve to the `unclassified` recipe.
 */
function nextActionForReason(
  reason: string | undefined,
  unpushedFix?: boolean,
): string {
  return NEXT_ACTION_BY_REASON[recipeKey(parseReason(reason).cls, unpushedFix)];
}

function recipeKey(cls: string, unpushedFix?: boolean): string {
  return unpushedFix && cls === "ci-fix-exhausted" ? "ci-fix-unpushed" : cls;
}

/**
 * The imperative headline of a reason's recipe — its first line, without
 * numbered steps. `flow-notify` leads its message with this. `<slug>` /
 * `<pr>` substitution is the caller's job.
 */
export function nextActionHeadline(
  reason: string | undefined,
  unpushedFix?: boolean,
): string {
  return nextActionForReason(reason, unpushedFix).split("\n")[0];
}

/**
 * The per-reason WHY default for the reason's class (an unlisted or missing
 * reason is `unclassified`). `task-tool-unavailable:<site>` gains a
 * ` (spawn site: <site>)` suffix only when the detail is non-empty; an
 * `unclassified` reason with no detail says so, since there is nothing else
 * to read. The sentinel carries the normalized reason.
 */
export function whyForReason(reason: string | undefined): string {
  const { cls, detail } = parseReason(reason);
  const why = WHY_BY_REASON[cls];
  if (cls === "task-tool-unavailable" && detail) {
    return `${why} (spawn site: ${detail})`;
  }
  if (cls === CATCH_ALL_REASON && !detail) {
    return `${why}, and no detail was given; look at the last failing command above.`;
  }
  return why;
}

// The `WINDOW:` row sits directly above NEXT ACTION on the four terminal
// renders that carry a close verdict; omitted when no verdict was computed.
function pushWindowRow(
  lines: string[],
  verdict: CloseVerdict | undefined,
): void {
  const row = verdict ? windowLine(verdict) : "";
  if (row) lines.push(row);
}

// merged/cancelled NEXT ACTION from the verdict's steps: one step inline, two
// or more as numbered steps (Step contract), the last always `flow done <slug>`.
function stepsNextAction(
  verdict: CloseVerdict | undefined,
  fallback: string,
): string {
  const steps = verdict?.steps ?? [];
  if (steps.length === 0) return fallback;
  if (steps.length === 1) return steps[0];
  return [
    "Decide the open items, then close the window.",
    ...steps.map((s, i) => `  ${i + 1}. ${s}`),
  ].join("\n");
}

/**
 * Pushes the NEXT ACTION row onto `lines`. A single-line recipe renders
 * exactly as before: `NEXT ACTION: <text>`. A multi-line recipe (an
 * embedded-newline `<header>\n  1. <step>\n  2. <step>` string — see
 * `references/pause-output-contract.md` `## Step contract`) renders its
 * header on the `NEXT ACTION:` row and every subsequent line verbatim,
 * one per array entry, so the numbered steps land on their own lines
 * once `lines` is newline-joined.
 */
function pushNextAction(lines: string[], text: string): void {
  const parts = text.split("\n");
  lines.push(`NEXT ACTION: ${parts[0]}`);
  for (let i = 1; i < parts.length; i++) {
    lines.push(parts[i]);
  }
}

// Collapse newlines + trim. The renderer accepts free-form `why`
// strings (e.g. `gh pr view` stderr) and must keep them on a single
// row. Length is not truncated — terminals wrap. A supplied --why wins
// over the per-reason default in both lenses; under pm it renders only
// on NEEDS HUMAN (gated/merged/cancelled pm renders stay why-free).
function oneLine(s: string | undefined): string {
  if (!s) return "";
  return s.replace(/[\r\n]+/g, " ").trim();
}

function suppressed(content: string | undefined): boolean {
  if (content === undefined || content === null) return true;
  return content.trim() === "";
}

/** The awaiting-approval NEXT ACTION text: recommends a fresh start once context is large. */
export function approvalNextAction(contextTokens: number | undefined): string {
  if (
    contextTokens !== undefined &&
    contextTokens >= CLEAR_ADVICE_THRESHOLD_TOKENS
  ) {
    return `reply "approve, then clear" (recommended: this session already holds ~${Math.round(contextTokens / 1000)}k tokens; the approved plan carries over) / approve / redirect <new direction> / cancel`;
  }
  return 'reply approve (or "approve, then clear" for a fresh context) / redirect <new direction> / cancel';
}

export function render(inputs: GateSummaryInputs): string {
  switch (inputs.status) {
    case "merged":
      return renderMerged(inputs);
    case "gated":
      return renderGated(inputs);
    case "needs-human":
      return renderNeedsHuman(inputs);
    case "awaiting-approval":
      return renderAwaitingApproval(inputs);
    case "cancelled":
      return renderCancelled(inputs);
  }
}

// Prepends `TLDR: <text>` as the literal first line — Q16/Task-9: "first
// row on every status" (including awaiting-approval and cancelled),
// independent of lens. Absent `tldr` ⇒ no row (never required — a missing
// --tldr must never block a terminal render).
function pushTldr(lines: string[], tldr: string | undefined): void {
  const t = oneLine(tldr);
  if (t) lines.unshift(`TLDR: ${t}`);
}

function effectiveLens(inputs: GateSummaryInputs): OutputLens {
  return inputs.lens ?? "dev";
}

function effectiveLinkMode(inputs: GateSummaryInputs): LinkMode {
  // applyLinkModeOptOut keeps an EXPLICIT `--link-mode terminal` from
  // defeating NO_COLOR / FLOW_NO_HYPERLINKS — without it the override
  // would force escape bytes into a piped or redirected capture.
  return applyLinkModeOptOut(inputs.linkMode ?? resolveLinkMode());
}

function renderMerged(inputs: GateSummaryInputs): string {
  const mode = effectiveLinkMode(inputs);
  const lines: string[] = ["STATUS: MERGED"];
  if (inputs.prUrl) lines.push(`PR: ${linkUrl(inputs.prUrl, mode)}`);
  const pm = effectiveLens(inputs) === "pm";
  if (!pm) {
    const why = oneLine(inputs.why);
    if (why) lines.push(`WHY: ${why}`);
  }
  if (pm) {
    lines.push(...buildUntracked(inputs.untrackedBlock));
    if (inputs.countsLine) lines.push(oneLine(inputs.countsLine));
    lines.push(
      ...buildManualAction(inputs.afterMergeItems ?? [], undefined, {
        installStale: installStaleFrom(inputs.deferredBlock),
      }),
    );
  }
  pushCleanup(lines, inputs.cleanup, pm);
  if (!pm) {
    lines.push(
      ...buildManualAction(inputs.afterMergeItems ?? [], undefined, {
        installStale: installStaleFrom(inputs.deferredBlock),
      }),
    );
    appendFollowups(lines, inputs.deferredBlock);
  }
  pushWindowRow(lines, inputs.verdict);
  pushNextAction(
    lines,
    stepsNextAction(inputs.verdict, "none (post-merge cleanup already ran)"),
  );
  pushTldr(lines, inputs.tldr);
  lines.push("MERGED");
  return lines.join("\n");
}

// One standalone, gate-checked command: a cd/subshell/&& prefix would skip the
// Test Steps and CI gate that `flow-merge-guard merge` enforces.
const MERGE_REPLY_ALTERNATIVE = " (or reply `merge` in the pipeline window)";

function manualMergeCommand(inputs: GateSummaryInputs): string {
  const pr = (inputs.prUrl && extractPrNumber(inputs.prUrl)) || "<pr>";
  const slug =
    inputs.slug !== undefined && isValidSlug(inputs.slug)
      ? inputs.slug
      : "<slug>";
  return `flow-merge-guard merge ${pr} --slug ${slug}`;
}

function pushUiReviewLine(
  lines: string[],
  signoff: UiSignoff | undefined,
): void {
  const row = signoff ? uiReviewLine(signoff.uiReview) : null;
  if (row !== null) lines.push(`  ${oneLine(row)}`);
}

function renderGated(inputs: GateSummaryInputs): string {
  const mode = effectiveLinkMode(inputs);
  const lines: string[] = ["STATUS: GATED"];
  if (inputs.prUrl) lines.push(`PR: ${linkUrl(inputs.prUrl, mode)}`);
  const pm = effectiveLens(inputs) === "pm";
  const items = inputs.validationItems ?? [];
  if (pm) {
    const shown = items.map((i) => i.trim()).filter((i) => i.length > 0);
    lines.push(
      ...withEvidenceLines(
        buildNeedsAttention(
          items,
          inputs.prUrl,
          mode,
          inputs.needsInstallItems,
        ),
        1,
        shown,
        inputs.signoff,
        mode,
      ),
    );
    pushUiReviewLine(lines, inputs.signoff);
    const afterMerge = inputs.afterMergeItems ?? [];
    lines.push(
      ...buildManualAction(afterMerge, inputs.deferredBlock, {
        githubMergeNote: true,
      }),
    );
    lines.push(...buildUntracked(inputs.untrackedBlock));
    if (inputs.countsLine) lines.push(oneLine(inputs.countsLine));
    pushCleanup(lines, inputs.cleanup, pm);
    pushWindowRow(lines, inputs.verdict);
    lines.push(
      `NEXT ACTION: tick the items above, then: ${manualMergeCommand(inputs)}${MERGE_REPLY_ALTERNATIVE}`,
    );
  } else {
    const why = oneLine(inputs.why);
    if (why) lines.push(`WHY: ${why}`);
    pushWindowRow(lines, inputs.verdict);
    lines.push(
      `NEXT ACTION: tick each step once validated, then run: ${manualMergeCommand(inputs)}${MERGE_REPLY_ALTERNATIVE}`,
    );
    const devNeedsInstall = needsInstallIndex(inputs.needsInstallItems ?? []);
    for (const item of items) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      // Items may arrive pre-bulleted (e.g. read verbatim from a file
      // containing "- foo") or as bare text; normalise to the same
      // two-space indent + leading `- ` shape.
      const stripped = trimmed.replace(/^[-*]\s+/, "");
      const installEntry = devNeedsInstall.get(stripBullet(trimmed));
      lines.push(
        `  - ${stripped}${installEntry ? needsInstallLabel(installEntry) : ""}`,
      );
      const ev = evidenceForItem(inputs.signoff, stripped, mode);
      if (ev !== null) lines.push(`    ${ev}`);
    }
    pushUiReviewLine(lines, inputs.signoff);
    lines.push(
      ...buildManualAction(inputs.afterMergeItems ?? [], undefined, {
        githubMergeNote: true,
      }),
    );
    pushCleanup(lines, inputs.cleanup, pm);
    appendFollowups(lines, inputs.deferredBlock);
  }
  pushTldr(lines, inputs.tldr);
  const sentinel = inputs.prUrl ? `GATED: ${inputs.prUrl}` : "GATED:";
  lines.push(sentinel);
  return lines.join("\n");
}

// The WHY text shared by the render and checkpoint.md: the explicit --why else
// the per-reason default, plus the reason's detail in parentheses. Only an
// explicit --why can already hold the detail; the canned sentence never counts.
function whyWithDetail(
  why: string | undefined,
  reason: string | undefined,
  unpushedFix?: boolean,
): string {
  const explicit = oneLine(why);
  const parsed = parseReason(reason);
  // With a commit held back, the canned text leads and --why follows it: the
  // owner must not read flow's own cap as a permission block.
  const key = recipeKey(parsed.cls, unpushedFix);
  const base =
    key === parsed.cls
      ? explicit || whyForReason(reason)
      : [WHY_BY_REASON[key], explicit].filter(Boolean).join(" ");
  const { detail } = parsed;
  if (!detail) return base;
  if (explicit && explicit.toLowerCase().includes(detail.toLowerCase())) {
    return base;
  }
  const shown =
    parsed.cls === "task-tool-unavailable" ? `spawn site: ${detail}` : detail;
  return `${base} (${shown})`;
}

function renderNeedsHuman(inputs: GateSummaryInputs): string {
  const mode = effectiveLinkMode(inputs);
  const lines: string[] = ["STATUS: NEEDS HUMAN"];
  if (inputs.prUrl) lines.push(`PR: ${linkUrl(inputs.prUrl, mode)}`);
  const pm = effectiveLens(inputs) === "pm";
  // WHY is the diagnosis row, in both views: the site's --why, else the
  // per-reason default, then the reason's detail in parentheses unless an
  // explicit --why already holds it. A name not on the list shows as that
  // detail; the NEEDS HUMAN sentinel below carries the normalized reason.
  const parsedReason = parseReason(inputs.reason);
  const why = whyWithDetail(inputs.why, inputs.reason, inputs.unpushedFix);
  if (why) lines.push(`WHY: ${why}`);
  if (pm) {
    lines.push(...buildUntracked(inputs.untrackedBlock));
    if (inputs.countsLine) lines.push(oneLine(inputs.countsLine));
  }
  pushCleanup(lines, inputs.cleanup, pm);
  if (!pm) appendFollowups(lines, inputs.deferredBlock);
  pushWindowRow(lines, inputs.verdict);
  pushNextAction(lines, nextActionForReason(inputs.reason, inputs.unpushedFix));
  const hint = oneLine(inputs.mergeRuleHint);
  if (hint) lines.push(hint);
  pushTldr(lines, inputs.tldr);
  lines.push(`NEEDS HUMAN: ${formatReason(parsedReason)}`);
  return lines.join("\n");
}

function renderAwaitingApproval(inputs: GateSummaryInputs): string {
  const lines: string[] = [];
  const pm = effectiveLens(inputs) === "pm";
  const mode = effectiveLinkMode(inputs);
  // --echo-prose PREPENDS the delimited recap block above STATUS. At
  // awaiting-approval no reviewable artifact exists yet, so only the path
  // fields are populated; review/CI/count fields render `none`. The block is
  // the SAME marker pair flow-pipeline-summary uses; --echo-prose is a strict
  // no-op on the four sentinel-bearing statuses (handled by their own
  // renderers, which never read inputs.echoProse). Under `pm`, the
  // eight always-`none` rows carry no decision value (calibration
  // sample 1) — suppressed via `suppressNone`.
  if (inputs.echoProse) {
    // Mode divergence is INTENTIONAL here: the recap block is copied
    // into assistant prose (read by a human via chat, not a terminal),
    // so it stays on `renderEchoRecap`'s own markdown default — gate
    // summary's resolved terminal/plain `mode` is deliberately NOT
    // threaded down into it. The path bullets a few lines below, by
    // contrast, are read directly in the terminal and DO use this
    // render's resolved `mode`.
    const recap = renderEchoRecap({
      planFile: inputs.planFile,
      suppressNone: pm,
    });
    lines.push(recap, "");
  }
  lines.push("STATUS: AWAITING APPROVAL");
  const why = oneLine(inputs.why);
  if (why) lines.push(`WHY: ${why}`);
  lines.push(`NEXT ACTION: ${approvalNextAction(inputs.contextTokens)}`);
  // Carried-over untracked items (file #N / drop #N replies), pm lens
  // only — omitted entirely when there are none, unlike the terminal
  // renderers' `UNTRACKED: none` default, since a plan-pending-review
  // pause usually has nothing carried over and the row would be pure
  // noise on every ordinary run.
  if (pm) {
    const trimmed = (inputs.untrackedBlock ?? "").trim();
    if (trimmed !== "") lines.push(...buildUntracked(inputs.untrackedBlock));
  }
  // The two path bullets are the LAST lines of the block (no
  // sentinel), rendered as OSC 8 hyperlinks in terminal mode
  // (bin/lib/link.ts) or bare paths otherwise. No trailing punctuation
  // either way — the OSC 8 form has an explicit end marker, so this is
  // now the FALLBACK for plain/markdown modes, not the mechanism: most
  // terminals without hyperlink support still greedily extend URL
  // auto-detection through trailing dots and break the click target.
  // See flow-pipeline/SKILL.md's "Gate-stage echo-verbatim recap" /
  // plan-pending-review pause-output-contract section for the
  // canonical explanation (not a fixed line number — it drifts).
  if (inputs.worktree) lines.push(`  - ${linkPath(inputs.worktree, mode)}`);
  if (inputs.planFile) lines.push(`  - ${linkPath(inputs.planFile, mode)}`);
  pushTldr(lines, inputs.tldr);
  return lines.join("\n");
}

function renderCancelled(inputs: GateSummaryInputs): string {
  const lines: string[] = ["STATUS: CANCELLED"];
  const pm = effectiveLens(inputs) === "pm";
  if (!pm) {
    const why = oneLine(inputs.why);
    if (why) lines.push(`WHY: ${why}`);
  }
  // Listed so a `drop all` reply never touches an item the reader cannot
  // see; omitted when there are none (a cancel usually records nothing).
  if ((inputs.untrackedBlock ?? "").trim() !== "") {
    lines.push(...buildUntracked(inputs.untrackedBlock));
  }
  pushWindowRow(lines, inputs.verdict);
  pushNextAction(lines, stepsNextAction(inputs.verdict, "none"));
  // No appendFollowups call on this path — cleanup sits directly between
  // NEXT ACTION and the sentinel here, not before a FOLLOW-UPS block.
  pushCleanup(lines, inputs.cleanup, pm);
  pushTldr(lines, inputs.tldr);
  lines.push("cancelled");
  return lines.join("\n");
}

/**
 * Renders exactly one `CLEANUP:` line plus at most one indented follow-on
 * ("re-run: ..."). `renderAwaitingApproval` never calls this — --cleanup is
 * a strict no-op on that status, same discipline as --echo-prose being a
 * no-op elsewhere.
 *
 * `run()` (below) now finalizes `phase` itself, driven by this same
 * render call, so the render-before-write ordering holds for every
 * status this module terminalizes: the block is written to stdout first,
 * and `finalizePhase` only fires once that write succeeds (see the
 * broken-pipe early-return above). `stale` still fires legitimately when
 * `--cleanup`'s own snapshot (`state.reap.at`) predates `state.updatedAt`
 * for an unrelated reason (e.g. a stale reap record from a prior run).
 */
export function renderCleanup(cleanup: CleanupInput): string[] {
  const rerun = "  - re-run: flow-browser-teardown --reap --dry-run";
  switch (cleanup.kind) {
    case "record": {
      const r = cleanup.record;
      if (r.status === "ok") {
        return [`CLEANUP: reap ok — ${r.summary} (recorded ${r.at})`];
      }
      return [`CLEANUP: REAP UNCLEAN — ${r.summary} (recorded ${r.at})`, rerun];
    }
    case "stale":
      return [
        `CLEANUP: REAP NOT RECORDED (stale) — this render's reap did not run; the record shown is from an earlier attempt (${cleanup.record.at})`,
        rerun,
      ];
    case "missing-record":
      return [
        "CLEANUP: REAP NOT RECORDED — the terminal-state reap did not run; spawned processes may still be alive",
        rerun,
      ];
    case "no-state":
      return ["CLEANUP: unknown — no pipeline state file for this run"];
  }
}

/**
 * `pm`-lens collapse: one row, no timestamp, no re-run follow-on bullet —
 * the reader gets the verdict, not the audit trail (`dev` keeps
 * `renderCleanup`'s full multi-line shape unchanged).
 */
function renderCleanupPm(cleanup: CleanupInput): string {
  switch (cleanup.kind) {
    case "record": {
      const r = cleanup.record;
      return r.status === "ok"
        ? `CLEANUP: reap ok — ${r.summary}`
        : `CLEANUP: REAP UNCLEAN — ${r.summary}`;
    }
    case "stale":
      return "CLEANUP: REAP NOT RECORDED (stale) — this render's reap did not run";
    case "missing-record":
      return "CLEANUP: REAP NOT RECORDED — the terminal-state reap did not run";
    case "no-state":
      return "CLEANUP: unknown — no pipeline state file for this run";
  }
}

function pushCleanup(
  lines: string[],
  cleanup: CleanupInput | undefined,
  pm = false,
): void {
  if (!cleanup) return;
  if (pm) {
    lines.push(renderCleanupPm(cleanup));
  } else {
    lines.push(...renderCleanup(cleanup));
  }
}

function appendFollowups(
  lines: string[],
  deferredBlock: string | undefined,
): void {
  if (suppressed(deferredBlock)) return;
  // Embed the flow-followups block under a FOLLOW-UPS header.
  // The deferred file content is captured stdout from
  // `flow-followups run --note-only` (or `flow-followups run` on the
  // MERGED path); flow-followups.formatVerdict carries its own
  // 2-space indent on entry lines and a blank line after the header
  // row. Strip those so this slot owns the indentation: the helper
  // is the single source of truth for what stdout looks like under
  // the FOLLOW-UPS: header. Empty lines (and the original header
  // separator) are collapsed; entries land at a clean 2-space indent.
  lines.push("FOLLOW-UPS:");
  const body = (deferredBlock as string).replace(/\n+$/, "");
  for (const raw of body.split("\n")) {
    // Drop the formatVerdict 2-space prefix on entry lines so we can
    // re-prefix uniformly. Trim trailing whitespace to avoid emitting
    // whitespace-only lines (e.g. the blank header separator becomes
    // a no-op).
    const stripped = raw.replace(/^ {2}/, "").replace(/\s+$/, "");
    if (stripped.length === 0) continue;
    lines.push(`  ${stripped}`);
  }
}

export function extractPrNumber(url: string): string | null {
  // GitHub PR URLs end with /pull/<n>; also match /pr/<n> for test
  // shorthand and other Git hosts. Tolerant of trailing slash and an
  // optional fragment / query string. Returns null when no numeric
  // tail is present (the render falls back to literal `<pr>`).
  const m = url.match(/\/(?:pull|pr)\/(\d+)(?:[\/?#].*)?$/);
  return m ? m[1] : null;
}

function readFileOrEmpty(filePath: string | undefined): string {
  if (!filePath) return "";
  // Missing file → suppress silently. Same convention as
  // formatVerdict's empty-return; lets call sites pass
  // `--deferred-file "$WORKTREE/.flow-tmp/followups-block.txt"`
  // unconditionally without first stat-ing the path.
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function parseValidationItems(raw: string): string[] {
  if (!raw.trim()) return [];
  return raw
    .split("\n")
    .map((ln) => ln.replace(/\r$/, ""))
    .filter((ln) => ln.trim().length > 0);
}

/**
 * Resolves `--cleanup`'s `CleanupInput` from the already-resolved run slug +
 * durable state. Both timestamp parses are guarded — an unparseable
 * timestamp on either side degrades to `record` (fresh), never to a false
 * stale alarm. Takes `slug` as an argument (rather than re-resolving it
 * itself) so one `run()` invocation can never use two different slugs for
 * `--cleanup` and the terminal phase write below.
 */
function resolveCleanupInput(
  slug: string | null,
  stateDir: string | undefined,
): CleanupInput {
  if (slug === null) return { kind: "no-state" };
  const state = readState(slug, stateDir);
  if (state === null) return { kind: "no-state" };
  if (!state.reap) return { kind: "missing-record" };
  const recordAt = Date.parse(state.reap.at);
  const updatedAt = Date.parse(state.updatedAt);
  if (
    !Number.isNaN(recordAt) &&
    !Number.isNaN(updatedAt) &&
    recordAt < updatedAt
  ) {
    return { kind: "stale", record: state.reap };
  }
  return { kind: "record", record: state.reap };
}

/**
 * The conditional line for a `merge-permission-denied` pause. flow's launch
 * settings already carry the merge rule, so the cause is either a personal
 * `permissions.ask` entry that makes every merge stop for approval, or a pipeline
 * launched before flow shipped the rule. Read-only; never tells the owner to
 * paste a rule.
 */
function mergeRuleHintFor(
  reason: string | undefined,
  env: NodeJS.ProcessEnv,
  homeDir: string,
  slug?: string | null,
  prUrl?: string,
): string | undefined {
  if (parseReason(reason).cls !== "merge-permission-denied") {
    return undefined;
  }
  const pr = (prUrl && extractPrNumber(prUrl)) || "<pr>";
  const settingsPath = userSettingsPath(env, homeDir);
  const { entry, resolvedPath, coversMerge } =
    findFlowMergeGuardAskEntry(settingsPath);
  if (entry !== undefined && coversMerge) {
    return `Your Claude settings have ${personalAskEntryMessage(entry, true)} (${resolvedPath}; \`flow doctor\` checks it). Reply \`merge #${pr}\` to finish this one.`;
  }
  if (classifyAllShellOn(settingsPath)) {
    return `Your Claude settings turn on \`autoMode.classifyAllShell\` (${settingsPath}), which makes auto mode ignore every Bash allow rule, so relaunching will not help; reply \`merge #${pr}\` to finish this one.`;
  }
  return `If this pipeline was launched before flow shipped its own merge rule, \`flow feature resume ${slug || "<slug>"}\` relaunches it with the rule; replying \`merge #${pr}\` also finishes it.`;
}

// Appends ` — reply done #N` to an after-merge line that matches an open
// seeded ledger item (`flow-untracked seed-merge` titles them `after merge: …`).
function replyHintAfterMerge(
  items: string[],
  state: ReturnType<typeof readState>,
): string[] {
  const open = (state?.untracked ?? []).filter(
    (i) => i.source === "after-merge" && isOpenItem(i),
  );
  if (open.length === 0) return items;
  return items.map((raw) => {
    const text = stripBullet(raw.trim())
      .replace(/^After merge:\s*/i, "")
      .trim();
    const hit = open.find((i) => i.title === `after merge: ${text}`);
    return hit ? `${raw.replace(/\s+$/, "")} — reply done #${hit.id}` : raw;
  });
}

export function run(
  argv: string[],
  opts?: {
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    stateDir?: string;
    read?: Parameters<typeof resolveLens>[1];
    /** Test seams for the run-attribution row and the awaiting-approval context read (default: real ~/.claude, ~/.flow). */
    projectsRoot?: string;
    attributionLogPath?: string;
  },
): number {
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    process.stderr.write(`flow-gate-summary: ${parsed.error}\n`);
    process.stderr.write(
      "usage: flow-gate-summary --status <merged|gated|needs-human|awaiting-approval|cancelled>\n" +
        "                         [--pr-url <url>] [--why <text>] [--reason <tag>] [--tldr <text>]\n" +
        "                         [--validation-items-file <path>] [--deferred-file <path>]\n" +
        "                         [--after-merge-items-file <path>]\n" +
        "                         [--needs-install-file <path>]  (gate verdict's needsInstall JSON list)\n" +
        "                         [--signoff-file <path>]\n" +
        "                         [--worktree <path>] [--plan-file <path>] [--echo-prose]\n" +
        "                         [--cleanup] [--lens <pm|dev>] [--untracked-file <path>]\n" +
        "                         [--counts-line <text>] [--slug <slug>]\n" +
        "                         [--link-mode <terminal|markdown|plain>]\n",
    );
    return 2;
  }
  // Parsed once: the class, detail and listed flag feed the render, sentinel,
  // history, checkpoint and telemetry. Other statuses keep the reason as given.
  const needsHuman = parsed.status === "needs-human";
  const parsedReason = parseReason(parsed.reason);
  const reasonText = needsHuman ? formatReason(parsedReason) : parsed.reason;
  // Resolved ONCE for the whole run — threaded into both --cleanup and the
  // terminal phase write below, so a hand-run render from inside another
  // pipeline's pane can't have --cleanup read one slug's state while the
  // phase write targets a different one.
  const resolvedSlug =
    parsed.slug ?? resolveSlugFromEnv(opts?.env ?? process.env);
  const validationRaw = readFileOrEmpty(parsed.validationItemsFile);
  const validationItems = parseValidationItems(validationRaw);
  const afterMergeItems = parseValidationItems(
    readFileOrEmpty(parsed.afterMergeItemsFile),
  );
  const needsInstallItems = parseNeedsInstall(
    readFileOrEmpty(parsed.needsInstallFile),
    (m) => process.stderr.write(m + "\n"),
  );
  const deferredBlock = readFileOrEmpty(parsed.deferredFile);
  const signoff = readSignoff(readFileOrEmpty(parsed.signoffFile)) ?? undefined;
  const cleanup = parsed.cleanup
    ? resolveCleanupInput(resolvedSlug, opts?.stateDir)
    : undefined;
  const lens = resolveLens(parsed.lens, opts?.read);
  let tldr = parsed.tldr;
  if (tldr !== undefined) {
    const clamped = clampTldr(tldr);
    if (clamped.truncated) {
      process.stderr.write(
        `flow-gate-summary: --tldr truncated to ${TLDR_MAX_WORDS} words (got ${clamped.words})\n`,
      );
    }
    tldr = clamped.text;
  }
  const untrackedBlock = readFileOrEmpty(parsed.untrackedFile);
  const targetPhaseForVerdict = TERMINAL_PHASE_BY_STATUS[parsed.status];
  const verdictState =
    resolvedSlug !== null && targetPhaseForVerdict !== null
      ? readState(resolvedSlug, opts?.stateDir)
      : null;
  const verdict =
    verdictState !== null && targetPhaseForVerdict !== null
      ? closeVerdict(verdictState, {
          phase: targetPhaseForVerdict,
          gatedChecks: validationItems.filter((i) => i.trim() !== "").length,
        })
      : undefined;
  const unpushedFix =
    needsHuman &&
    parsedReason.cls === "ci-fix-exhausted" &&
    hasUnpushedCommit(verdictState?.worktree);
  const block = render({
    status: parsed.status,
    prUrl: parsed.prUrl,
    slug: resolvedSlug ?? undefined,
    why: parsed.why,
    reason: reasonText,
    unpushedFix,
    tldr,
    validationItems,
    afterMergeItems: replyHintAfterMerge(afterMergeItems, verdictState),
    needsInstallItems,
    signoff,
    deferredBlock,
    verdict,
    worktree: parsed.worktree,
    planFile: parsed.planFile,
    echoProse: parsed.echoProse,
    contextTokens:
      parsed.status === "awaiting-approval"
        ? (sessionContextTokens(
            opts?.env ?? process.env,
            opts?.projectsRoot ?? defaultProjectsRoot(),
          ) ?? undefined)
        : undefined,
    cleanup,
    lens,
    untrackedBlock,
    countsLine: parsed.countsLine,
    linkMode: parsed.linkMode,
    mergeRuleHint: mergeRuleHintFor(
      reasonText,
      opts?.env ?? process.env,
      opts?.homeDir ?? os.homedir(),
      resolvedSlug,
      parsed.prUrl,
    ),
  });
  try {
    process.stdout.write(block + "\n");
  } catch (err) {
    // Broken pipe or other stdout write failure: the block (and its
    // sentinel) never actually reached the reader, so do NOT finalize —
    // finalizing here would leave state terminal with nothing printed,
    // silencing flow-stop-guard's nudge on the exact failure the
    // render-before-write safety property exists to catch.
    process.stderr.write(
      `flow-gate-summary: failed writing to stdout (${(err as Error).message}); not finalizing phase.\n`,
    );
    return 1;
  }

  const targetPhase = TERMINAL_PHASE_BY_STATUS[parsed.status];
  if (targetPhase !== null) {
    const prNumber = parsed.prUrl ? extractPrNumber(parsed.prUrl) : null;
    // `resolveSlug: () => null` pins the fallback to "refuse" rather than
    // "widen to the pane": an unresolvable `resolvedSlug` here (no --slug,
    // no FLOW_SLUG) must never fall through to `resolveSlugAmbient()`'s
    // tmux pane read, which could terminalize an unrelated pipeline's
    // state from a hand-run render inside another pane. Mirrors the
    // `!stateless` guard in `bin/flow-ci-check.ts` around its `advancePhase`
    // call.
    const result = finalizePhase(targetPhase, {
      slug: resolvedSlug,
      resolveSlug: () => null,
      expectPr: prNumber !== null ? Number(prNumber) : null,
      dir: opts?.stateDir,
    });
    if (!result.advanced) {
      process.stderr.write(
        `flow-gate-summary: not finalizing phase to '${targetPhase}' (${result.reason})\n`,
      );
    }
    // The block is Bash tool output, not assistant text, so the turn-end hook
    // would otherwise see no status block for this turn. Record it ourselves
    // (source "gate") so the hook can treat it as this turn's block.
    // A re-render at the phase already reached (resume, a declined override)
    // is this turn's block too, so it is recorded as well.
    const sameRun =
      result.reason === "already-terminal" &&
      (prNumber === null ||
        verdictState?.pr === undefined ||
        verdictState.pr === Number(prNumber));
    if ((result.advanced || sameRun) && resolvedSlug !== null) {
      recordLastPause(resolvedSlug, targetPhase, block, opts?.stateDir, {
        source: "gate",
      });
    }
    // Best-effort history record of the outcome (plus a snapshot of the run's
    // artifacts while the worktree still exists). Gated on `result.advanced`
    // so a resume re-render or a slug/PR-mismatched hand-run never duplicates
    // or invents a gate event; no stdout, no exit-code effect.
    if (result.advanced && resolvedSlug !== null) {
      recordGateOutcome(
        resolvedSlug,
        {
          status: parsed.status as GateStatus,
          tldr,
          prUrl: parsed.prUrl,
          reason: reasonText,
        },
        readState(resolvedSlug, opts?.stateDir)?.worktree,
        opts?.stateDir,
      );
    }
    // Best-effort run.terminal telemetry — one record per terminal render
    // that actually reached the reader (the broken-pipe `return 1` above
    // already bailed before this point, so it can never double-log or
    // log a block the caller never saw). Never suppresses or reorders the
    // sentinel already written to stdout.
    try {
      const detail = needsHuman ? parsedReason.detail : null;
      recordEvent("run.terminal", {
        status: parsed.status,
        reason: needsHuman ? parsedReason.cls : (parsed.reason ?? null),
        reason_detail:
          detail !== null && detail.length > REASON_DETAIL_MAX
            ? `${detail.slice(0, REASON_DETAIL_MAX - 1)}…`
            : detail,
        ...(needsHuman ? { reason_listed: parsedReason.listed } : {}),
        pr_url: parsed.prUrl ?? null,
        cleanup: cleanup ?? null,
      });
    } catch {
      // swallowed — telemetry must never affect this CLI's exit code.
    }

    // Durable run-attribution row, keyed on the gate summary's own resolved
    // slug (event correlation drops the slug after a /clear). Prints nothing.
    try {
      const attrState =
        resolvedSlug === null ? null : readState(resolvedSlug, opts?.stateDir);
      if (resolvedSlug !== null && attrState) {
        const logPath = opts?.attributionLogPath;
        const prior = readLatestRunAttributions({
          logPath,
          slugs: new Set([resolvedSlug]),
        }).get(resolvedSlug);
        const fresh = collectRunAttribution(attrState, {
          projectsRoot: opts?.projectsRoot,
        });
        appendRunAttribution(
          {
            ...mergeWithPrior(
              fresh,
              prior ?? null,
              attrState.phaseLog?.[0]?.at,
            ),
            ts: new Date().toISOString(),
            status: parsed.status,
          },
          { logPath },
        );
      }
    } catch {
      // swallowed — telemetry must never affect this CLI's exit code.
    }

    // Task 7: every NEEDS HUMAN render that actually recorded a NEW pause
    // (never a re-render at an already-needs-human pipeline, and never a
    // gated/merged/cancelled render) arms the terminal checkpoint itself,
    // so a /clear survives the escalation regardless of which of the ~13
    // render sites triggered it — the sole hand-written arm line this
    // replaces lived in SKILL.md's canonical failure-paths block, which
    // only covered one of those sites. Wrapped in try/catch and gated on
    // `result.advanced` so a failure here (or a re-render) can never
    // change the exit code, stdout, or the phase write above.
    try {
      if (
        parsed.status === "needs-human" &&
        result.advanced &&
        resolvedSlug !== null
      ) {
        const armState = readState(resolvedSlug, opts?.stateDir);
        if (armState) {
          const freshness = probeFreshness(
            armState,
            "terminal",
            opts?.stateDir,
          );
          if (freshness.verdict === "write") {
            const reasonForBody = reasonText;
            const why = whyWithDetail(parsed.why, reasonText, unpushedFix);
            const body =
              [
                `Pipeline escalated to NEEDS HUMAN (${reasonForBody}) at ${nowIso()}.`,
                `Why: ${why}`,
                `Next action: ${nextActionForReason(reasonText, unpushedFix)}`,
                `Paused at phase: ${pausedPhase(armState.phaseLog) ?? "unknown"}`,
              ].join("\n") + "\n";
            const bodyPath = checkpointBodyPath(resolvedSlug, opts?.stateDir);
            // The write below replaces checkpoint.md: log an unlogged note first.
            logLiveNoteIfUnlogged(resolvedSlug, armState.phase, opts?.stateDir);
            fs.mkdirSync(path.dirname(bodyPath), { recursive: true });
            fs.writeFileSync(bodyPath, body);
          }
          const arm = armCheckpoint(resolvedSlug, "terminal", opts?.stateDir);
          process.stderr.write(arm.banner + "\n");
        }
      }
    } catch (err) {
      // The exit code and stdout stay swallowed — arming the checkpoint
      // must never affect this CLI's exit code or stdout (same discipline
      // as the telemetry block above). But a throw here (EACCES, ENOSPC, a
      // read-only $HOME) means armCheckpoint never ran and no banner ever
      // reached stderr — the one failure mode the false banner exists to
      // announce per the "Never mute an arm call's stderr" rule. Emit the
      // false banner ourselves, best-effort.
      try {
        process.stderr.write(
          renderArmBanner({
            armed: false,
            reason: `arm-failed: ${String(err).replace(/\n/g, " ").slice(0, 200)}`,
          }) + "\n",
        );
      } catch {
        // best-effort
      }
    }
  }
  return 0;
}

if (import.meta.main) {
  process.exit(run(process.argv.slice(2)));
}
