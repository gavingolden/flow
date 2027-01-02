# Hard rules — detail

The elaboration of each hard rule in `SKILL.md`, moved unchanged. The bold rule sentence stays in `SKILL.md`; what followed it on the same line or in the lines after is here, under a heading naming the rule. This skill's verification list is parked at the end verbatim.

Contents: Sub-agent rule: the rest of the flat-fan-out rationale · Load the Task tool at each spawn site · Detail of exemption 1 · Detail of exemption 2 · Detail of exemption 3 · Detail of exemption 4 · Detail of exemption 5 · Detail of exemption 6 · Detail of exemption 7 · Detail of exemption 8 · Gemini cross-model lens note · Step-3 cross-model plan review note · Step-3 blind method survey note · Headless Claude note · Never bypass the helper scripts · AskUserQuestion: the one named form · Auto-created GitHub issues · Never edit code in the main repo worktree · Never rename or switch branches · Scratch files under .flow-tmp · PR images: native upload only · Before and after pictures · Anchor tmux self-queries on TMUX_PANE · Verification (this skill)

## Sub-agent rule: the rest of the flat-fan-out rationale

> Each is anchored on its step heading name rather than its number
> so it survives future renumbering. Same narrow-and-named contract as the
> `/flow-pr-review` auto-push and `/flow-pipeline` auto-merge exemptions
> in `.claude/rules/flow-supervisor-contracts.md`. If a future skill needs the same license, add it here
> by name rather than generalising the rule. Each exemption spawns its
> named `agents/flow-*.md` definition via a file-exists guard, addressing
> a plugin-root definition by the plugin-qualified `flow-module-core:<agent>`
> name (a bare agent name fails Task-tool resolution outright on a
> plugin-root install), falling back to `general-purpose` with a loud
> `NOTICE — agent-fallback:` line when the definition is not installed.

## Load the Task tool at each spawn site

> Each of the eight spawn
> procedures below must instruct the supervisor to load the Task tool
> schema via `ToolSearch query="select:Task"` *before* invoking Task (or
> its alias `Agent`). Where neither is surfaced top-level by the harness
> (aliases of the same one-shot subagent-spawn primitive), an unguarded
> invocation silently falls through to in-line execution — the regression
> PR #124 introduced and this preamble prevents. On missing schema,
> escalate `NEEDS HUMAN: task-tool-unavailable: <exemption-name>` rather
> than falling back to in-line execution. See each exemption's spawn procedure
> for the canonical "Load the Task tool before spawning" paragraph and
> `# Failure paths` for the escalation script.

## Detail of exemption 1

> Step 8's up to seven review agents (the seventh, `product`,
> brief-gated) + one diff-only intent-guess agent,
> spawned together ([references/exemption-contracts.md](../../../../references/exemption-contracts.md)).

## Detail of exemption 2

> Step 3's one discovery agent (`flow-discovery`), writing
> `.flow-tmp/plan.md` + `.flow-tmp/pr-description-draft.md`; plus, when a
> product brief resolves, one blind product critic (`flow-product-critic`,
> tools Read/Write, never repository code) spawned by step 3 after the
> wrapper returns, writing `.flow-tmp/product-critique.md` — same
> exemption, no nesting; full contract in
> [references/exemption-contracts.md](../../../../references/exemption-contracts.md).

## Detail of exemption 3

> Step 5's one scout agent (`flow-scout`; wider-scope path
> only — ≤3 affected files skip it), writing `.flow-tmp/scout.md`; full
> contract in [references/exemption-contracts.md](../../../../references/exemption-contracts.md).

## Detail of exemption 4

> Step
> 8's one fix-applier agent (`flow-fix-applier`) for the per-finding
> address loop + commit/push, writing `.flow-tmp/fix-applier-result.json`;
> full contract in [references/exemption-contracts.md](../../../../references/exemption-contracts.md).

## Detail of exemption 5

> Step
> 10's one resolver agent (`flow-merge-resolver`) for the base-branch
> merge + per-file resolution + push (per-pipeline branch only), writing
> `.flow-tmp/merge-resolver-result.json`; full contract in
> [references/exemption-contracts.md](../../../../references/exemption-contracts.md) and
> `../flow-merge-resolver-instructions/SKILL.md`. `maxTurns: 80`; partial-result continuation per `references/partial-result-continuation.md`.

## Detail of exemption 6

> The one edit-applier agent (`flow-edit-applier`) `/flow-coder` spawns when
> `/flow-new-feature` step 5, `/flow-verify` step 3, or `/flow-refactoring` step 3
> takes its wider-scope path — or the `/flow-pipeline` supervisor's interactive
> code-change redirect path fires (see the "Mid-flight code-change redirects"
> section and `references/redirect-handling.md`) — writing
> `.flow-tmp/coder-result.json`; full contract in
> [references/exemption-contracts.md](../../../../references/exemption-contracts.md) and `skills/pipeline/flow-coder/SKILL.md`.

## Detail of exemption 7

> `/flow-pr-review` Step 3.5's one consolidator-validator agent
> (`flow-consolidator`; default Sonnet, no model override), writing
> `.flow-tmp/consolidator-result.json`; full contract in [references/exemption-contracts.md](../../../../references/exemption-contracts.md).

## Detail of exemption 8

> Step 6's one browser-drive agent (`flow-ui-driver`), spawned only on a
> `ran:true`/`bootstrap` `flow-ui-validate` verdict (never on an
> `mcp-not-available` / `browser-profile-busy` skip), for the per-route ×
> per-viewport `chrome-devtools` drive, writing
> `.flow-tmp/ui-driver-result.json`; resolves `config.models.uiDriver //
> "sonnet"` — config-only, never inherited; full contract in
> [references/exemption-contracts.md](../../../../references/exemption-contracts.md).

## Gemini cross-model lens note

> When the supervisor invokes `/flow-pr-review` in step 8
> and the consumer has opted into `review.gemini`, `/flow-pr-review` Step 3
> runs ONE additional cross-model reviewer (Gemini) via `flow-delegate`
> (agy) as a Bash subprocess (`flow-gemini-lens`), ALONGSIDE exemption
> #1's seven-agent Multi-Agent Review Task fan-out. It spawns no Task, so
> the eight-exemption count above is unchanged — this is a sibling note in
> the same F2 "not an eighth exemption" shape as the "Load the Task tool at
> each spawn site" guard above, NOT an `#8` exemption block. The lens is
> config-gated, default off, and a graceful skip on any failure (it never
> hard-fails the review). Documented bidirectionally in `.claude/rules/flow-supervisor-contracts.md`
> `## Don'ts` and `skills/pipeline/flow-pr-review/SKILL.md` Step 3.

## Step-3 cross-model plan review note

> When the consumer has opted into `review.gemini` and plan.md
> carries a `## Decision analysis` section, step 3 runs ONE cross-model plan
> reviewer (AGY / Gemini) via `flow-delegate` as a Bash subprocess
> (`flow-plan-review`) to pressure-test the PRD's consequential decisions
> before the plan-pending-review gate. It spawns no Task, so the
> eight-exemption count above is unchanged — a sibling note in the same F2
> "not an eighth exemption" shape as the Gemini-lens note above, NOT an `#8`
> exemption block. It reuses the SAME `review.gemini` gate key, is default
> off, and gracefully skips on any failure (it never blocks the plan gate).
> Documented bidirectionally in `.claude/rules/flow-supervisor-contracts.md` `## Don'ts` and this file's
> step 3.

## Step-3 blind method survey note

> Before forced research and
> discovery, step 3 runs two model-pinned agy judges over a goal-only
> brief (`flow-blind-survey`) via `flow-delegate-fanout` as a Bash
> subprocess. It spawns no Task — a sibling note in the same F2 shape as
> the two notes above, NOT an `#8` exemption. Gated on `state.interview`
> non-empty; gracefully skips on any failure. Documented bidirectionally
> in `.claude/rules/flow-supervisor-contracts.md` `## Don'ts` and `references/blind-survey.md`.

## Headless Claude note

> Any skill the supervisor loads — including
> consumer-repo skills invoked during implement — may run a fixed-model,
> fixed-effort `claude -p` ONLY through `flow-claude-headless`, which
> allowlists the child env (`FLOW_SLUG`/`TMUX_PANE` never leak, issue
> #618), caps spend, refuses to nest, and returns one envelope carrying
> `total_cost_usd`. It spawns no Task, so the eight-exemption count is
> unchanged. Documented bidirectionally in `.claude/rules/flow-supervisor-contracts.md` `## Don'ts` and
> `references/headless-claude.md`.

## Never bypass the helper scripts

> Always call
> `flow-new-worktree`, `flow-remove-worktree`,
> `flow-fetch-pr-review`, `flow-reply-pr-comments`, and
> `flow-followups` rather than reimplementing their behaviour with
> raw `git` / `gh` calls. The helpers handle edge cases (existing
> worktrees, branch collisions, review-comment ID mapping,
> allowlist enforcement on auto-run) that are easy to get wrong.

## AskUserQuestion: the one named form

> There is
> no candidate-issues form: discovery lists follow-up candidates in
> the plan, ticked (`- [x]`) only when their value-prop block clears the
> bar, and the plan-review checkpoint (step 3's `--details`
> disclosure, step 4's `drop candidate #N` / `drop all candidates` /
> `file candidate #N` / `defer task #N` replies) is the single curation
> surface — a mechanical
> reply-and-helper loop, never a form. Same narrow-and-named contract as
> the Task-tool exemptions above: `AskUserQuestion` is a different
> primitive (synchronous user prompt, not a sub-agent fan-out), but a
> small named set keeps the supervisor's user-prompt surface auditable.
> This form is the **only** authorised user-prompt surface — no other
> skill or step may call `AskUserQuestion`. If a future skill needs the
> same license, add it here by name rather than generalising the rule.

## Auto-created GitHub issues

> `flow-create-issue` may fire only from (a) `/flow-pr-review`'s Step 6
> deferral path (including the fix-applier's single consolidated issue when a PR
> merges mid-review — the same deferral path under a mandatory trigger), (b) `/flow-pr-review`'s Step 5 retrospective generic-gap
> capture, (c) `/flow-pipeline`'s Step 10 post-merge sweep (one issue per
> `- [x]` item in plan.md's `# Candidate follow-up issues` section), (d) a
> user-instructed `flow-untracked file <n>` reply, and (e) the
> `/flow-file-issue` skill's hand-filed path. A new fire site needs a named
> exemption in `.claude/rules/flow-supervisor-contracts.md` "Don'ts" first — same narrow-and-named contract
> as the auto-merge and Task-tool exemptions — because indiscriminate issue
> auto-creation pollutes user backlogs with low-confidence noise and races
> on `gh` rate limits.

## Never edit code in the main repo worktree

> Every code
> change happens inside the per-task worktree directory created by
> `flow-new-worktree` in step 2 (the absolute path the helper prints,
> exposed as `$WORKTREE` in this skill). The main worktree is
> read-only from this skill's perspective.

## Never rename or switch branches

> Branch renames and cross-branch switches
> are the failure mode that opened the door to the 2026-05-01
> worktree-contamination incident: a peer supervisor renamed this
> pipeline's branch and committed its own work into this worktree.
> The supervisor only operates on its own pipeline's branch, captured
> at step 2 from `flow-new-worktree`'s output. If a phase ever needs
> to switch branches, that's a sign of confusion — escalate
> `NEEDS HUMAN: cross-branch-operation-attempted` instead. The
> mechanical guard in `flow-state-update` will also refuse the next
> phase transition (`branch-mismatch`), but don't rely on the guard
> as a license to run the dangerous command in the first place.

## Scratch files under .flow-tmp

> Every
> transient file the supervisor or a sub-skill produces — PR body
> drafts, commit-message scratch, intermediate logs, mocked-input
> fixtures — lives at `$WORKTREE/.flow-tmp/<name>` rather than `/tmp/`.
> `/tmp` is shared across every parallel pipeline on the host and was
> the source of the Item 7 cross-pipeline body-file overwrite (PR opened
> with stale content from another window's prior session). The
> per-worktree path inherits the worktree's isolation guarantees for
> free. The directory is created lazily by whoever writes first
> (`mkdir -p "$WORKTREE/.flow-tmp"`); cleanup is automatic — `git
> worktree remove` (run by `flow-remove-worktree` after step 10's
> merge) deletes the whole worktree tree, scratch dir included. The path is registered
> in the worktree's per-checkout `.git/info/exclude` by
> `flow-new-worktree`, so it stays untracked without polluting the
> consumer repo's `.gitignore`.

## PR images: native upload only

> Any image an agent puts in a PR (a before/after gallery, a hand-built
> screenshot table) goes through GitHub's native attachments and nothing
> else.
>
> 1. Save each image under `$WORKTREE/.flow-tmp/pr-images/`.
> 2. Reference it from the PR body file by relative path, as
>    `![alt](.flow-tmp/pr-images/a.png)` or
>    `<img src=".flow-tmp/pr-images/a.png" width="260">`.
> 3. Run `flow-pr-attach --pr <n> --body-file <file>`. It uploads every
>    local image (batches of 50), rewrites each reference to the hosted
>    URL (an `<img>` tag keeps its `width`), and pushes the body once.
>
> **Forbidden:** an image-hosting branch, a gist, any outside image host,
> and committing an image to the repo. Why: a private repo's screenshots
> on a public host leak; deleting an image-hosting branch breaks the
> merged PR's pictures, so the branch can never go; and a
> commit-then-delete leaves the bytes in `refs/pull/N/head` forever.
>
> **Fallback:** exit `3` means the body was pushed but at least one image
> stayed local-only (a visible "screenshot not uploaded" placeholder shows
> on the PR), or a same-repo image link is still in the pushed body, so its
> branch must not be deleted yet. Fix the cause the stderr line names (an
> old `gh` needs `brew upgrade gh`), then re-run; never improvise a host. Same-repo
> `?raw=true` / `raw.githubusercontent.com` links are re-hosted
> automatically, and `flow-review-finalize` re-scans every pipeline PR body
> at review, so an image left on another outside host is named at the gate.
> A PR that auto-merged with placeholders loses nothing: fix the cause, then
> re-run `flow-pr-attach --pr <n> --body-file <file>` against that PR number
> (`gh pr edit` works on merged PRs) to put the pictures in.

### Before and after pictures

> When a PR changes what a reader sees on a rendered screen, its description
> shows each changed state on the base branch and on the PR. Judge by what is
> seen, not by file type: a server change that alters a page's words counts;
> terminal output does not. Step 9 runs this once, after the gate answers
> `auto-merge` or `gated` and before that answer is acted on. It is never a
> merge block, a Test Step, a pause or a gate change.
>
> **Always print one line**, `PR pictures: ` then `<n> state(s) added`,
> `<n> added, <m> not pictured (<reason>)`, `already up to date, <n> state(s)`,
> `not possible, <reason>` or `none, nothing on screen changed`. Save it to
> `.flow-tmp/pr-pictures.txt` and read that file back to repeat it in the
> closing message, beside any `PR screenshots:` line.
>
> 1. **States.** List each changed state from the diff and the plan; phone,
>    desktop or both, only where the change shows. Picture at most 6; when one
>    change repeats across screens, picture one and name the rest in a single
>    `Not pictured:` line.
> 2. **Base version.** Unpack it inside the worktree, where it finds the
>    installed packages:
>    `rm -rf .flow-tmp/base && mkdir -p .flow-tmp/base && git archive "$(git merge-base origin/<base> HEAD)" | tar -x -C .flow-tmp/base`.
>    Install in the copy when the lockfile differs, when the repo uses workspaces
>    and the diff touches one, or when the launch cannot find its packages. Link
>    the worktree's `.env` into it when the launch needs one; never read it.
> 3. **Shared data is off limits.** Neither version may write to a shared or
>    production database or service while pictures are taken. Tell where the app
>    points from the repo's docs, UI manifest or example settings, never from
>    `.env`; when that cannot tell, pass a local address inline at launch. If the
>    app points at a shared one, or may, and it cannot be stubbed or swapped for
>    a local one, do not start the app; write the `Not pictured:` line saying so.
> 4. **Start one version at a time**, never both. With
>    `.flow/ui-validation.json`, save a fresh `flow-ui-validate` verdict for each
>    and [launch it as the UI checks do](ui-smoke-pass.md#launch-and-drive), with
>    `--cwd` for the copy; without one, run
>    `flow-spawn --detach --stdout <log> --stderr <log> --cwd <dir> -- <dev command>`.
>    [Stop](ui-smoke-pass.md#teardown-servers-and-browser-symmetric) the first
>    version's whole process group and confirm its port is free before starting
>    the second.
> 5. **One script for both**, throwaway, under `.flow-tmp/`: the repo's own
>    Playwright, or, when it has none, the connected browser tools on a page in
>    your own `isolatedContext` (never install a browser). Same stubbed answers,
>    clock, size and theme, made-up data only;
>    when old and new code read different fields, each answer carries both. Stub
>    anything that costs money, sends something or takes a long wait, and refuse
>    its start request. For a page behind sign-in use the repo's faked session or
>    its local test account (`flow-ui-login`); never a real account, a picture of
>    a login form, or credentials in a file. Sign-in alone is no reason to skip.
>    A refused credential action means stop: try no other sign-in route, make no
>    more browser or teardown calls, and write the `Not pictured:` line; the
>    gate's `flow-browser-teardown --reap --record` cleans up.
> 6. **Crop as you shoot.** Photograph the smallest element that holds the change
>    and the label that gives it meaning (an element screenshot, or `clip`), the
>    same crop on both sides, at 2x density, into `.flow-tmp/pr-images/`. Open
>    the light pair once per state (the dark pair when only dark mode changed) and
>    check it shows the intended state and a visible difference; do not open the
>    other copies.
> 7. **Section.** Once every picture is taken, so an edit made meanwhile is not
>    lost, save the live description to a fresh file and add
>    `## What it looks like` straight after `## User-facing changes`. Its first
>    sentence names the base commit and the PR commit pictured and says the data
>    is made up; when the design review's own pairs are also there, it adds that
>    those show the page before the review's fixes, not the base branch. When
>    nothing was pictured, leave that sentence out. Then, per state, a bold
>    caption and a table, every image as
>    `<img src="…" alt="…" width="<css px>">`:
>    - up to 400 CSS px wide `| Before | After |`; wider, two one-column tables,
>      Before above After;
>    - dark versions, folded under `<details>` (blank line after `</summary>` and
>      `</details>`), only when the app has a dark theme and the change touches
>      colour, border, shadow, an image or an icon;
>    - a new or removed screen says so in the empty cell; a state that cannot be
>      staged gets `Not pictured: <state> — <reason>`.
> 8. **Upload with `flow-pr-attach`.** On a non-zero exit, follow the fallback
>    under "PR images" above, replace each picture that did not upload with a
>    `Not pictured:` line and push that description before going on.
> 9. **Clean up**, even after a failure (but see the refusal in step 5): stop
>    each app, `close_page` any page you opened and delete `.flow-tmp/base`.
>
> **Back at the gate later:** compare the PR commit named in the section with
> HEAD. Retake only a part that changed since, and update the commit; otherwise
> leave the section alone (the `already up to date` line). If a retake fails,
> keep the unchanged pictures and replace only the changed part with a
> `Not pictured:` line.

## Anchor tmux self-queries on TMUX_PANE

> When you need
> to read or target your own tmux window — pane id, window name,
> session name, sending keys to yourself, gating logic on "is this
> me?" — pass `-t "$TMUX_PANE"` to every `tmux` invocation.
> Untargeted queries like `tmux display-message -p '#S:#W'` or format
> strings like `#{session_name}` resolve against tmux's *current
> client* — whichever window the user most recently activated — which
> races across parallel pipelines and silently returns another
> supervisor's identity. `$TMUX_PANE` is set by tmux at process spawn
> and is immutable for the life of this process; it is the only safe
> self-anchor. Different failure family from the `git branch -m` rule
> above (it would not have prevented 2026-05-01) but adjacent — both
> are parallel-pipelines self-identification hazards.

# Verification (this skill)

After each phase transition:

- `~/.flow/state/<slug>.json` reflects the new `phase`, the populated
  `worktree` (post-step-2) and `pr` (post-step-5) fields, and a
  fresh `updatedAt`.
- `flow ls` (run from a terminal inside this pipeline's repo, or with
  `--all-repos` from anywhere else) shows the right phase **and PR
  number** for this pipeline's window.
- The supervisor never invoked the `Task` / `Agent` tool, **except**
  via the eight named exceptions in "Hard rules" above:
  `/flow-pr-review`'s "Independent Multi-Agent Review",
  `/flow-product-planning`'s "Independent Discovery Subagent",
  `/flow-new-feature`'s "Independent Scout Subagent",
  `/flow-pr-review`'s "Fix-Applier Subagent",
  step 10's "Merge-Conflict Resolver Subagent",
  `/flow-coder`'s "Independent Edit-Applier Subagent",
  `/flow-pr-review`'s "Independent Consolidator-Validator Subagent",
  and `/flow-verify`'s "Independent UI-Driver Subagent".
  No other skill or step may call Task.
- The supervisor never spawned a raw `claude -p` subprocess — only
  `flow-claude-headless` calls.

When the pipeline ends, scrollback contains exactly one of `MERGED`
/ `GATED: <url>` / `NEEDS HUMAN: <reason>` / `cancelled` on its own
line, and the corresponding `phase:` is in state.json.

When `FLOW_NOTIFY=1` is set in the supervisor's environment, every
terminal end-state (`merged`, `gated`, `needs-human`) is preceded
by a `flow-notify` call. The helper is a no-op when the env var is
unset, so the call is unconditional from the skill's perspective.
