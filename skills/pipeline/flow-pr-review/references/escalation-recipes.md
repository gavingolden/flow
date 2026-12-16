# Escalation Recipes

This file carries the worked heredoc + validate + `mv` recipes
for the bail-out paths in `/flow-pr-review`'s wrapper. Each recipe writes
`<worktree>/.flow-tmp/pr-review-result.json` with `status: "escalated"`
and the per-tag `completed_steps[]` / `missed_steps[]` arrays the
supervisor's branch-on-status logic reads at `/flow-pipeline` step 8.
The blocks are kept distinct (not templated) because the
per-tag arrays differ in load-bearing ways — see each recipe's intro
for what fires it. The last section, `review-setup-incomplete`, is
written by a helper, not by a recipe.

All recipes must wrap their write with the read-before-overwrite
guard documented in
[result-artifact-write-protocol.md](result-artifact-write-protocol.md):
if `pr-review-result.json` already exists with `status: "escalated"`
(written by a subagent with a more specific tag), the wrapper's
generic escalation must NOT overwrite it. Each heredoc below should
be preceded by the guard's `[ "$(jq -r '.status' "$RESULT_PATH"
2>/dev/null || true)" = "escalated" ] && exit 0` check.

## `task-tool-unavailable: pr-review-multi-agent-review`

Raised by Step 3's preamble when `ToolSearch query="select:Task"`
returns neither `"name": "Task"` nor `"name": "Agent"`. Steps 1 and 2
ran before the bail; Steps 3 onward did not.

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
cat > "$RESULT_PATH.tmp" <<'EOF'
{
  "status": "escalated",
  "completed_steps": ["1", "2"],
  "missed_steps": ["3", "4", "5", "6", "7", "7.5", "8", "8c", "9", "10", "11", "12", "13"],
  "escalation_tag": "task-tool-unavailable: pr-review-multi-agent-review",
  "summary": "Bailed at the Multi-Agent Review spawn-site preamble — neither Task nor Agent surfaced top-level in this session; supervisor must restart in a session where the alias is available."
}
EOF
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `task-tool-unavailable: pr-review-fix-applier`

Raised by the Fix-Applier Spawn-procedure preamble when
`ToolSearch query="select:Task"` returns neither `"name": "Task"` nor
`"name": "Agent"`. Steps 1 through 5 ran before the bail; the
Fix-Applier-owned Steps 6/7/7.5/8 and downstream did not.

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
cat > "$RESULT_PATH.tmp" <<'EOF'
{
  "status": "escalated",
  "completed_steps": ["1", "2", "3", "4", "5"],
  "missed_steps": ["6", "7", "7.5", "8", "8c", "9", "10", "11", "12", "13"],
  "escalation_tag": "task-tool-unavailable: pr-review-fix-applier",
  "summary": "Bailed at the Fix-Applier spawn-site preamble — neither Task nor Agent surfaced top-level in this session; supervisor must restart in a session where the alias is available."
}
EOF
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `fix-applier-missing-artifact`

Raised by Step 8's post-spawn completeness check when the artifact is
missing or invalid (not merely `test -s "$ARTIFACT_PATH"`). A
`status: "partial"` artifact first routes to the partial-result
continuation (SKILL Spawn procedure item 4) and escalates here only when
the continuation also leaves it missing, invalid, or still `partial`.
Steps 1 through 5 plus the Step 8 spawn ran; Steps 8c onward did not.

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
cat > "$RESULT_PATH.tmp" <<'EOF'
{
  "status": "escalated",
  "completed_steps": ["1", "2", "3", "4", "5", "8"],
  "missed_steps": ["8c", "9", "10", "11", "12", "13"],
  "escalation_tag": "fix-applier-missing-artifact",
  "summary": "Fix-Applier subagent returned but the artifact at .flow-tmp/fix-applier-result.json is missing, invalid, or still status: partial. Wrapper bailed at Step 8's completeness check; supervisor must restart."
}
EOF
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `agent-stalled: pr-review-fix-applier`

Raised when the Fix-Applier subagent's Task result reports
`Agent stalled: no progress for 600s (stream watchdog did not
recover)`. Per `flow-pipeline/references/partial-result-continuation.md`'s
Stall branch: send exactly one `SendMessage` resume attempt; if refused,
or the artifact still isn't `status: "complete"` afterward, consume the
partial artifact, route never-started findings through loss accounting
(`flow-untracked add`) rather than finishing the work inline, then run
`flow-pre-commit --json` once — a red tree with never-started findings
escalates below, a green tree proceeds without escalating.

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
cat > "$RESULT_PATH.tmp" <<'EOF'
{
  "status": "escalated",
  "completed_steps": ["1", "2", "3", "4", "5", "8"],
  "missed_steps": ["8c", "9", "10", "11", "12", "13"],
  "escalation_tag": "agent-stalled: pr-review-fix-applier",
  "summary": "Fix-Applier subagent stalled (stream watchdog, no progress for 600s). One SendMessage resume attempt failed to produce a status: complete artifact; the tree is still red after consuming the partial artifact."
}
EOF
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `task-tool-unavailable: pr-review-consolidator-validator`

Raised by Step 3.5's spawn-site preamble when
`ToolSearch query="select:Task"` returns neither `"name": "Task"` nor
`"name": "Agent"`. Steps 1, 1.5 (metadata triage), and 2 (Fetch) ran
successfully; Step 3.5 bailed before fanning out the multi-agent
review, so Step 3 (and everything after) did not run.

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
cat > "$RESULT_PATH.tmp" <<'EOF'
{
  "status": "escalated",
  "completed_steps": ["1", "1.5", "2"],
  "missed_steps": ["3", "4", "5", "6", "7", "7.5", "8", "8c", "9", "10", "11", "12", "13"],
  "escalation_tag": "task-tool-unavailable: pr-review-consolidator-validator",
  "summary": "Bailed at the Step 3.5 Consolidator-Validator spawn-site preamble — neither Task nor Agent surfaced top-level in this session; supervisor must restart in a session where the alias is available."
}
EOF
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `consolidator-schema-failure`

Raised by Step 3.5's Consolidator-Validator subagent when
`flow-agent-finding-schema --validate <per-agent-path>` exits
1 on any of the six per-agent outputs (one of the upstream agents
produced malformed JSON), OR when the consolidator's own pre-`mv`
`validateConsolidatorResult` call on
`consolidator-result.json.tmp` exits 1 (the consolidator itself
produced malformed JSON in its candidate file). Steps 1, 1.5, 2, and
3 ran before the bail; Steps 3.5 onward did not.

This is an escalation write. The read-before-overwrite guard in
[result-artifact-write-protocol.md](result-artifact-write-protocol.md)
DOES apply: if a prior `status: "escalated"` is already on disk (a
subagent with a more specific tag), skip the write rather than
clobber the specific tag with this generic one. Overwriting a prior
`status: "clean"` remains correct.

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
cat > "$RESULT_PATH.tmp" <<'EOF'
{
  "status": "escalated",
  "completed_steps": ["1", "1.5", "2", "3"],
  "missed_steps": ["3.5", "4", "5", "6", "7", "7.5", "8", "8c", "9", "10", "11", "12", "13"],
  "escalation_tag": "consolidator-schema-failure",
  "summary": "Consolidator-Validator subagent failed schema validation — one of the six per-agent outputs (or the consolidator's own .tmp output) did not conform to bin/lib/agent-finding-schema.ts. Wrapper bailed at Step 3.5; supervisor must restart."
}
EOF
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `consolidator-missing-artifact`

Raised by Step 3.5's wrapper post-spawn existence check when
`test -s "$WORKTREE/.flow-tmp/consolidator-result.json"` fails (the
Consolidator-Validator subagent returned but its artifact is missing
or empty — the subagent crashed before writing). Steps 1, 1.5, 2, and
3 ran before the bail; Steps 3.5 onward did not.

This is an escalation write — same contract as
`consolidator-schema-failure` above. The read-before-overwrite guard
in [result-artifact-write-protocol.md](result-artifact-write-protocol.md)
DOES apply: if a prior `status: "escalated"` is already on disk
(written by the consolidator itself with a more specific tag like
`consolidator-schema-failure`), skip the write rather than overwrite
the specific tag with this generic one.

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
cat > "$RESULT_PATH.tmp" <<'EOF'
{
  "status": "escalated",
  "completed_steps": ["1", "1.5", "2", "3"],
  "missed_steps": ["3.5", "4", "5", "6", "7", "7.5", "8", "8c", "9", "10", "11", "12", "13"],
  "escalation_tag": "consolidator-missing-artifact",
  "summary": "Consolidator-Validator subagent returned but the artifact at .flow-tmp/consolidator-result.json is missing or empty. Wrapper bailed at Step 3.5's existence check; supervisor must restart."
}
EOF
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `consolidator-safeguards-stop`

Raised by Step 3.5 when the consolidator's one automatic retry (the
Consolidator shape in
[safeguards-stop-retry.md](../../flow-pipeline/references/safeguards-stop-retry.md))
is also stopped by Anthropic safeguards, or when a spawn that already ran
slim (marker present, e.g. after `done` or a widened re-run) is stopped,
which gets no further retry. Steps 1, 1.5, 2, and 3 ran
before the bail; Steps 3.5 onward did not, and every reviewer artifact
is saved. The summary names both request IDs when a retry ran, otherwise
only the first (`REQ_FIRST`, `REQ_RETRY`, both read from the last
`consolidator` record in `.flow-tmp/safeguards-retries.jsonl`, which is
written before this escalation). The next action is the
owner's `done` reply, which re-runs only Step 3.5
(`--resume-from 3.5`).

This is an escalation write — same contract as
`consolidator-missing-artifact` above. The read-before-overwrite guard
in [result-artifact-write-protocol.md](result-artifact-write-protocol.md)
DOES apply, so a more specific tag already on disk is never overwritten.

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
LOG="$WORKTREE/.flow-tmp/safeguards-retries.jsonl"
REQ_FIRST=$(jq -rs '[.[]|select(.site=="consolidator")]|last|.firstRequestId // ""' "$LOG" 2>/dev/null)
REQ_RETRY=$(jq -rs '[.[]|select(.site=="consolidator")]|last|.retryRequestId // ""' "$LOG" 2>/dev/null)
REQ_FIRST=${REQ_FIRST:-unknown}
if [ -n "$REQ_RETRY" ]; then
  SUMMARY="Anthropic safeguards stopped the review's combining step twice (requests $REQ_FIRST and $REQ_RETRY), including one automatic retry; every reviewer result is saved in .flow-tmp. Reply done to re-run only the combining step."
else
  SUMMARY="Anthropic safeguards stopped the review's combining step (request $REQ_FIRST) with no automatic retry left; every reviewer result is saved in .flow-tmp. Reply done to re-run only the combining step."
fi
jq -n \
  --arg summary "$SUMMARY" \
  '{
    status: "escalated",
    completed_steps: ["1", "1.5", "2", "3"],
    missed_steps: ["3.5", "4", "5", "6", "7", "7.5", "8", "8c", "9", "10", "11", "12", "13"],
    escalation_tag: "consolidator-safeguards-stop",
    summary: $summary
  }' > "$RESULT_PATH.tmp"
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `intent-drift`

Raised by Step 3.6's "Intent-mismatch resolution" sub-step when the
`fundamental` rung of the ladder fires — the diff-only intent-guess
agent's `guessed_purpose` (optionally corroborated by
`intent-guess-gemini.json`'s cross-model agreement) directly contradicts
the actual-intent source (verbatim user description + triage's ultimate
goal on a pipeline-launched review, or the PR body's `## Why` on a
standalone invocation). Steps 1 through 3.6 ran before the bail; Step 4
onward did not — this is a review-time escalation, not a merge-time one,
so it never touches the PR's Test Steps or gate state.

This is an escalation write — same read-before-overwrite guard as
`consolidator-schema-failure` above: skip the write if a prior
`status: "escalated"` with a more specific tag is already on disk.

`GUESSED_PURPOSE`, `JUSTIFICATION`, and `ACTUAL_REQUEST` are set by Step
3.6 immediately before this recipe runs: the first two from
`intent-guess.json`'s `guessed_purpose` / `justification` fields, the
third from the resolved actual-intent source described above. All three
are free-form prose (LLM output or a verbatim user request), so this is
the one recipe in the file that interpolates untrusted text — build the
JSON with `jq -n --arg` rather than a heredoc so quotes, newlines, and
`$(...)` sequences in that text can't break the write or execute:

```bash
RESULT_PATH="$WORKTREE/.flow-tmp/pr-review-result.json"
[ "$(jq -r '.status' "$RESULT_PATH" 2>/dev/null || true)" = "escalated" ] && exit 0
jq -n \
  --arg summary "Step 3.6's intent-mismatch resolution reached the fundamental rung: guessed purpose '$GUESSED_PURPOSE' (justification: '$JUSTIFICATION') contradicts the actual request '$ACTUAL_REQUEST'. Human judgment needed before review can proceed." \
  '{
    status: "escalated",
    completed_steps: ["1", "1.5", "2", "3", "3.5", "3.6"],
    missed_steps: ["4", "5", "6", "7", "7.5", "8", "8c", "9", "10", "11", "12", "13"],
    escalation_tag: "intent-drift",
    summary: $summary
  }' > "$RESULT_PATH.tmp"
flow-pr-review-result-schema --validate "$RESULT_PATH.tmp" \
  && mv "$RESULT_PATH.tmp" "$RESULT_PATH"
```

## `review-setup-incomplete`

Raised by `flow-review-prep` itself, not by prose in the wrapper, when any
critical setup step failed — the PR fetch/metadata or the review-scope
diff/changed-file list (the summary's non-empty `.critical_skips`).
There is no bash recipe for the agent to run: the helper writes the
escalated `pr-review-result.json` before it returns (tag
`review-setup-incomplete`, `completed_steps` `["1", "1.5"]`, Steps 2
onward missed), after clearing the prior round's scope, diff, gemini, and
consolidator outputs so nothing stale can be read as this round's.
Step 2's pre-flight prints the result's `.summary` and stops.

What the user sees: `NEEDS HUMAN: review-setup-incomplete`, each failed
step in plain words with the first line of its reason, a "nothing is
lost" line (no review was posted), and one next step — split the PR when
GitHub refused the diff as too large, otherwise re-run the review (and
check `gh` sign-in and the worktree if it fails the same way).

Why it stops instead of running all code checks anyway: the only
fallback diff source is the same GitHub call that just failed, so the
checks would run with no diff and could report a clean review of nothing.
