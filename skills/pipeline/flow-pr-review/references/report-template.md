# PR Review Report Template

Use this format for the structured report at the end of every PR review.

```
## PR Review Report — #<number>

### Summary

- **PR size**: +<additions> -<deletions> across <N> files
- **Files**: <read> of <expected> changed files read by at least one reviewer (<shortened> shortened)[; a shorter copy went to <names>] — from `flow-review-scope --read-coverage` and `review-scope.json` `.diff_files`; after a wrap-up, render it from the result artifact's `.diff_files`. With `since_last_review: true`, say "files changed since the last review" instead of "changed files"
- **Dropped leftovers** (only when `flow-review-finalize`'s `dropped_rows` is non-empty): `Dropped <N> marked no-action: #<id> "<title>" (<reason>), …; reply file #<id> to keep one`
- **Agents**: <ran> ran, <gated> gated (<names>) · scope: <kind>, <M> findings above 80 confidence, <P> praise observations
- **Cross-model (Gemini) lens**: `ran (<N> findings[, decoded via <decodedVia>][, degraded: diff-only (<degradedReason>)])` (the `decoded via` clause appears ONLY when `decodedVia` is not `structured-output`, so a silently-degrading model surface stays visible without adding noise to the happy path; the `degraded: diff-only` clause appears ONLY after the one bounded no-`--add-dir` fallback retry succeeded — the review still ran, but with no filesystem access, so it is a weaker pass than a normal run) / `not run (<skipReason>[, stderr: <stderrTail>]) — pre-dispatch gate or local precondition failed, no quota spent[; this round's second opinion is lost — re-run the review to get it]` (`skipClass: environment`) / `ran but unusable (<skipReason>[, exit <exitCode>][, agy: <agyError>][, stderr: <stderrTail>][; partial at <partialArtifactPath>]) — the cross-model call executed and spent quota but returned nothing the review could use` (`skipClass: ran-unusable`) — the `stderr: <stderrTail>` clause appears ONLY when `stderrTail` is present (it is already redacted and tail-capped at the source), so a generic/text-mode failure with no `agyError` still surfaces its actionable error text instead of collapsing to just `<skipReason>` and an exit code — `<skipReason>` includes `gemini-tools-denied` (agy denied a tool call — the archived reproduction denied `RunCommand`, a shell-out the prompt's read-rules block should have prevented the model from attempting) and `gemini-token-exhausted` (a thinking-token-dominated empty response — the model spent its budget reasoning and returned no text), alongside the prior generic `gemini-output-unparseable`, both self-diagnosing the CAUSE rather than just the symptom — and, as `not run` environment reasons, `agy-schema-rejected` (agy was handed a missing or malformed answer-format file; caught before any model call) and `delegate-usage-error` (the delegate rejected its inputs before any model call) — the bracketed `; this round's second opinion is lost — re-run the review to get it` clause appears ONLY for these two reasons — the background run adds `lens-timeout` and `gemini-not-awaited` (`ran-unusable`: the watchdog gave up, or the wait was skipped) and the `not run` environment reasons `gemini-not-launched`, `gemini-helper-missing`, `gemini-diff-unreadable`, `gemini-config-unwritable`, `gemini-config-untrusted` and `agy-cooldown` — reflects the `flow-gemini-lens` `{ran}` result (off by default; only "ran" when `review.gemini` is enabled and `agy` is available)
- **Lens engines** (only when `flow-agy-lenses` was available and `delegate.models.claudeLenses` is set): `<lens> ran on the Google plan (<that lens's agy model>)` for each delegated lens (a lens a Gemini re-run recovered reads `<lens> ran on the Google plan (<that lens's agy model>) after the Google-plan Claude model declined it (content filter)`), and `<lens> ran on Claude: <plain-language reason>` for each lens that fell back (translate the helper's reason per [delegated-lenses.md](delegated-lenses.md) — e.g. "the Google-plan Claude model declined it and the Gemini re-run <reason>", "Google-plan result came back empty", "Google plan cooling down after recent Google-plan failures"); omit the line entirely when no lens was delegated or fell back
- **Blocking issues**: <count>
- **Inline review comments addressed**: <count> (or "none" when the PR had none)

---

### Lens telemetry

`Tier: <tier> — <reasons>` — the risk tier `bin/lib/review-tier.ts`
resolved for this PR (from `review-scope.json`'s `tier` /
`tier_reasons`), one line above the pasted table below.

Paste `flow-review-telemetry print`'s stdout verbatim below — the scope
line plus a per-lens table (tokens, findings emitted/survived/acted/
deferred) read from `review-telemetry.json`. The table carries a
per-reviewer **Model** column (the model that actually ran that lens —
the agy model for a delegated lens — rendering `-` when unrecorded) — sourced from the helper's own output,
never authored by hand.

---

### Findings

Group findings by file. Within each file, order by line number. PR-body findings
(`target: "pr-body"`, no file) render in their own `#### PR description` group, by
section, after the file groups. Each finding MUST include
a **Status** line recording whether it was addressed in this run or deferred. Silent skips
are forbidden — every finding above the confidence threshold (or praise) appears here.

#### `path/to/file.ts`

The per-finding heading form is conditional on the label. For `praise`
findings — which carry no decoration (conventional-comments.md Rule 2) —
render `**praise: <subject>**` with no parenthesised decoration. For the
other five labels (`nitpick`, `suggestion`, `issue`, `todo`, `question`),
render `**<label> (<decoration>): <subject>**`.

**<label> (<decoration>): <subject>**  ← nitpick, suggestion, issue, todo, question
**praise: <subject>**  ← praise only
- **Line(s)**: L<start>–L<end>  ← PR-description findings: `- **Section**: <section, or "PR description">` instead
- **Agent**: <Bug Detection | Security | Pattern/Consistency | Performance | Supply-Chain | Test Coverage | Product>
- **Confidence**: <score>/100
- **Status**: ✅ **Addressed** — <1-line summary of the change, e.g. "renamed to findFromIndex"> · commit `<sha>`
  — OR —
- **Status**: ⏭️ **Deferred** — <1-sentence reason; bar criterion that applies (design decision needed; cross-cutting refactor; needs new test infrastructure)> · tracker entry: <`flow-create-issue` URL — e.g. https://github.com/owner/repo/issues/142 — or empty, with the deferral surfaced loudly here, when the repo has no GitHub Issues surface>
- **Details**: <explanation and suggestion, retained even after deferral so a future run can pick it up>

If no findings above threshold: "No significant issues found."

---

### Disposition Summary

Immediately after the Findings section, include a one-glance tally:

- **Addressed**: <N> (list file:line refs)
- **Deferred**: <N> (list file:line refs with short reason + tracker URL — `flow-create-issue` URL by default; when the repo has no GitHub Issues surface, the deferral is surfaced loudly here with no tracker URL)
- **Praise**: <N> (informational, no action required)

If Deferred is >0, this is the section the author scans to decide what to follow up on.
If Deferred is 0, say so explicitly: "All findings addressed in this run."

---

### Review Comments (<count> total)

For each existing inline review comment, include:
- **File / line**: `path/to/file.ts:42`
- **Reviewer**: who left the comment (e.g. "Copilot", a GitHub username)
- **Comment**: one-line summary of what they said
- **Action**: what you did — "Addressed: <description>" or "Skipped: <reason>"

If there were no review comments: "No review comments were found on this PR."

---

### Pre-Commit Checks

- format: pass/fail
- check: pass/fail
- lint: pass/fail (note any pre-existing warnings unrelated to the PR)
- test: pass/fail (<count> passed, <count> failed, <count> skipped)

---

### Test Steps (from PR description)

Mirror the PR body's checklist with verification status. One line per item.
Items promoted from author prose via 8c.ii append `(prose-promoted: <command>)`
so the audit trail names both the prose and the command the agent ran.

- [x] `<item as written>` — pass
- [x] `<item as written>` — pass (<count> passed, <count> skipped)
- [x] `<author prose>` — pass (prose-promoted: `<one-line shell command>`)
- [x] `<visual-appearance item>` — pass (a11y-snapshot evidence; screenshot `.flow-tmp/ui-evidence/<n>.png`)
- [ ] `<item as written>` — not run: <rubric category: subjective UX | visual-appearance | production-only | cross-browser | performance under realistic load | cost-prohibitive infra | browser unavailable>

For a ticked **visual-appearance** item run via the browser-validation
capability (Step 8c.iii), the a11y `take_snapshot` text is the **primary**
evidence injected via `flow-inject-evidence` as a `<details>` block; the
screenshot (`.flow-tmp/ui-evidence/<n>.png`) is attached via `--image` and
uploaded into the PR by `flow-review-finalize` — the snapshot stays the primary
evidence, and the upload keeps the PR body under GitHub's 65,536-char limit
(an image reference, not inline binary).

End the section with the **Automation-precedence audit line**:

```

Automation-precedence audit: ran N/M items (X prose-promoted, Y left manual: <reasons>)

```

Always emit the audit line, including when `M = 0`
(`Automation-precedence audit: ran 0/0 items (no Test Steps to verify)`). When
`Y = 0`, write `0 left manual` and omit the parenthetical reason list. See
`skills/pipeline/flow-pr-review/SKILL.md` Step 12 for the field semantics.

When Step 11e's `Fail (automatable)` branch fires and converts manual checklist
items into automated tests (default-on), emit a second adjacent line naming each
converted bullet:

```

- Auto-converted N items per rubric: <comma-separated list of converted bullets>

```

Omit the line when no items were auto-converted in this run (the audit line above
still fires unconditionally). See `skills/pipeline/flow-pr-review/SKILL.md` Step 12 for
the emit conditions and rubric-flaky-caveat fallback.

Worked example — both lines firing together on a run that ticked one runnable
item, prose-promoted one, left one manual, and auto-converted two manual items
into tests:

```

- [x] `unit tests pass` — pass (42 passed, 0 skipped)
- [x] `verify CLI flag handling` — pass (prose-promoted: `bun bin/foo --help`)
- [x] `verify runner.pid exists and matches printed PID` — auto-converted to test
- [x] `verify task ends needs-human after a phase throws` — auto-converted to test
- [ ] `confirm the toast feels right` — not run: subjective UX

Automation-precedence audit: ran 2/3 items (1 prose-promoted, 1 left manual: subjective UX)

- Auto-converted 2 items per rubric: "verify runner.pid exists and matches printed PID", "verify task ends needs-human after a phase throws"

```

If every item was ticked: "All items ticked — PR body updated."
If the section was missing: "No 'Test Steps' section to verify; flagged in 11b."
If the section had no unchecked items (auto-merge state per the rubric): "Test Steps section had no unchecked items — auto-merge state, no items to verify."

---

### PR Description Quality

- **Format**: Standardized / Non-standard / Missing
- **Intent clarity**:
  - Motivation stated: Pass / Fail
  - Scope is bounded: Pass / Fail
  - Claims are accurate: Pass / Fail
  - No misleading specifics: Pass / Fail
  - Testability: Pass / Fail (missing) / Fail (shallow — happy-path only)
- **Status**: No changes needed / Scenarios appended (pending confirmation) / Test section drafted (pending confirmation) / Updated (pending confirmation) / Drafted (was missing) / Manual items auto-converted (N items, redirect by replying)
- **Changes** (if updated): <1-2 sentence summary of what changed and which criteria drove it>

---

### Retrospective

Compare the multi-agent independent review findings against any existing reviewer comments.

- **Agent coverage**: <X> of <Y> reviewer findings were independently caught by agents
- **Gaps identified**: <count>
  - **<issue class>** — should have been caught by <agent name> — checklist updated: Yes/No
- **Learning note**: <1 sentence summarizing what this review taught the checklist>

If no gaps: "No gaps identified — all reviewer findings were independently caught."
If the PR had no inline review comments: "No reviewer comments to retrospect against."
```

## Size Warning Templates

Include these in the Summary section when applicable:

- 400-999 changed lines:
  `suggestion (non-blocking): This PR is on the large side (+<N> lines). Consider splitting future changes of this size into smaller, focused PRs for faster, more thorough reviews.`

- 1000+ changed lines:
  `issue (non-blocking): This PR is very large (+<N> lines). Large PRs receive slower, less thorough reviews and are harder to revert. Strongly consider splitting into smaller, atomic changes.`
