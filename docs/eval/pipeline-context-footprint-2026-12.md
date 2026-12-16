# Pipeline context footprint, December 2026

What a flow pipeline carries in its Claude Code session, where that grows, and
what could be cut. Two scripts produced the figures:
`docs/eval/pipeline-context-footprint.ts` (reads local transcripts) and
`docs/eval/lean-session-probe.ts` (starts two headless sessions, one with
every launch switch). Where a figure was estimated while planning and the
scripts measured something different, the script figure is the one used and
the text says so.

## Method

`bun docs/eval/pipeline-context-footprint.ts --since 2026-11-09 --format md`
read the local transcripts of every flow and econ-data pipeline session with at
least 20 requests since 2026-11-09: 168 sessions. Token figures are the usage
recorded on each request (cached and fresh input together), not a bytes ÷ 4
estimate. The planning pass counted 126 pipelines over 2026-11-08 to
2026-12-09; its figures were estimates and the script's replace them below.
The script's tables are a snapshot of the local transcripts as of the run date,
2026-12-15; a later re-run will move them as sessions are added or pruned.

Growth is split by size: each request's token growth is divided across the
tool results, notices and messages that arrived since the previous request,
in proportion to their length. A skill load is the context of the request
after the skill body arrived minus the request that called it. Compactions and
skill loads are counted the same way `supervisor-skill-payload-parse.ts`
counts them, and the test pins that the two agree.

## Baseline

| Measure     | Median tokens |
| ----------- | ------------- |
| First turn  | 65,384        |
| First pause | 137,494       |

The planning pass measured a median 59,844 in flow and 65,571 in econ-data for
the first turn and 124,364 and 125,440 for the first pause over fewer, older
sessions; the first turn moves about 5K with the Claude Code version, and the
script's window includes the newest versions.

## First request

The probe's two arms, each a two-turn headless session in an empty directory
against the real home folder (the second turn is where connector definitions
arrive). Token counts are the last request's cached plus fresh input.

| Measure             | No switches                                                                           | All four switches    |
| ------------------- | ------------------------------------------------------------------------------------- | -------------------- |
| Last-request tokens | 29,019                                                                                | 20,064 (8,955 fewer) |
| Tools               | 92                                                                                    | 63                   |
| Servers             | chrome-devtools, claude.ai Claude Docs, claude.ai Google Docs, claude.ai Google Drive | chrome-devtools      |
| Skills              | 36                                                                                    | 19                   |

Removed: the `Workflow` tool, the three MCP-resource helper tools
(`ListMcpResourcesTool`, `ReadMcpResourceDirTool`, `ReadMcpResourceTool`), 25
connector tools, 15 `anthropic-skills:` skills and the bundled `deep-research`
and `workflow-authoring` skills. No tool flow uses went missing (`missingRequired`
is empty). The Artifact tool is absent from both headless arms, so the probe
could not show it leaving; in the pipeline transcripts it is on the first
request of 109 of 168 pipeline sessions.

The planning pass also split the first request by component (this pipeline's
own first request, 64,437 tokens): tool definitions 40%, skill catalogue 18%,
instruction files 17%, Claude Code system prompt 10%, permission rules 5%,
agent catalogue 5%. That split was measured by hand on one request and is a
planning-time figure.

## Growth by source

Mean tokens added per pipeline, from the script's output:

| Source           | Turn 1 to first pause | Whole pipeline |
| ---------------- | --------------------- | -------------- |
| step-doc         | 15,238                | 35,990         |
| skill-body       | 18,253                | 65,523         |
| other-reference  | 4,700                 | 14,898         |
| run-artifact     | 12,771                | 35,141         |
| command-output   | 12,446                | 53,129         |
| agent-return     | 262                   | 2,730          |
| assistant-output | 10,292                | 75,883         |
| harness-notice   | 6,292                 | 29,784         |
| user-text        | 0                     | 7,614          |
| other            | 1,374                 | 4,824          |

## Skill loads

Context after minus context before each in-process skill load, from the
script's output:

| Skill                 | Loads | Mean tokens added |
| --------------------- | ----- | ----------------- |
| flow-pipeline         | 171   | 10,248            |
| flow-ui-ux            | 13    | 5,568             |
| flow-product-planning | 94    | 12,875            |
| flow-new-feature      | 80    | 21,486            |
| flow-coder            | 96    | 14,853            |
| flow-verify           | 96    | 11,685            |
| flow-pr-review        | 90    | 40,941            |
| flow-tailwind-shadcn  | 4     | 8,594             |
| flow-svelte           | 5     | 9,654             |
| flow-testing-svelte   | 4     | 6,257             |
| flow-checkpoint       | 6     | 6,064             |
| flow-testing          | 3     | 2,937             |
| flow-file-issue       | 3     | 2,726             |
| chrome-browser        | 2     | 2,167             |

The planning pass's direct measurements (pipeline core 7,860 tokens, planning
11,624 to 12,631, implement 19,821, edit 12,504, verify 11,469, review 54,716)
were taken on single loads; the script's means span every load in 168
sessions, including repeat loads, so the two sets differ and the script's
figures are the ones to use.

## Compactions

| Measure                                | Value   |
| -------------------------------------- | ------- |
| Compactions                            | 68      |
| Pipelines that compacted               | 53      |
| Median size before                     | 367,997 |
| Median size Claude Code reported after | 56,084  |
| Median size of the next request        | 145,021 |

Claude Code's reported size after compacting understates the next request by a
large margin, because it restores skills afterwards: each restored skill is
about 20,000 characters (the script prints each compaction's restored skills
and their lengths in its JSON). The script found no compaction after
2026-12-08, so the planning premise (the owner's `/autocompact 1m` on
2026-12-08 moved both pipeline models to a 1M window) still holds. The
planning pass counted 20 compactions across 17 of 30 pipelines between
2026-12-02 and 2026-12-08, under the 400K window.

## What a trim can and cannot do

Pipelines that would still reach the 367K trigger if the given number of
tokens came off every request, among all 168 sessions (the script counts
sessions whose uncompacted peak still reaches the trigger, so it includes
pipelines that ran under the 1M window and never compacted):

| Tokens saved per pipeline | Pipelines still compacting |
| ------------------------- | -------------------------- |
| 25,000                    | 83                         |
| 40,000                    | 81                         |
| 60,000                    | 77                         |
| 100,000                   | 64                         |
| 130,000                   | 49                         |

A 25K to 40K trim barely moves the count; only a window change does. The
planning pass, restricted to the 17 pipelines that compacted under the 400K
window, found the same shape (a 40K trim avoided none of them).

## Window model

Modeled, not measured, and a planning-time figure: each pipeline's recorded
growth replayed under each trigger, restarting at the measured 167K after a
compaction, cache reads priced at 0.05 to 0.1 times and writes at 2 times,
output and helper agents excluded.

| Auto-compact window | Compactions per pipeline | Pipelines that compact | Supervisor input-side tokens vs 400K |
| ------------------- | ------------------------ | ---------------------- | ------------------------------------ |
| 400K (default)      | 0.84                     | 68%                    | baseline                             |
| 600K                | 0.15                     | 15%                    | +11% to +17%                         |
| 1M (owner's choice) | 0                        | 0%                     | +14% to +23%                         |

Two ways hold a window across model versions: the top-level
`autoCompactWindow` line in the owner's own Claude Code settings, and flow's
`launch.autoCompactWindow` (passed as `claude --autocompact`). flow sets no
window by default. With no flow window set, nothing protects pipelines from the
return to 400K when a new model version ships (a window saved with
`/autocompact` is saved per model version). The two fixes are flow's setting or
one line in Claude Code's own settings. This record's numbers favour 600K for
pipelines: it removes most compactions for about 11% to 17% more input-side
tokens, while 1M removes all of them for about 14% to 23% more. The 1M
window's modeled extra is larger than what the launch switches below save.

## Review skill re-read

From the script's output over 88 sessions that loaded the review skill:

| Measure                                                                      | Value                                |
| ---------------------------------------------------------------------------- | ------------------------------------ |
| Median context at the load                                                   | 306,809                              |
| Median requests after the load                                               | 76                                   |
| Median tokens the skill adds                                                 | 54,924                               |
| Ceiling: the whole skill re-read on every later request (mean cached tokens) | 3,801,134, $0.76 to $0.95 a pipeline |

The ceiling is $0.76 to $0.95 a pipeline (planning figure: about 4.0M cached
tokens, $0.81 to $1.01). Reaching it would mean a review that reads none of its
own instructions, so a realistic split saves about a quarter of that: an
inference, not a measurement. The same kind of estimate (most sections are read
anyway) was made for the discovery instructions and overturned when an eval
was run (`docs/token-spend-analysis.md`, the discovery row).

## Review-phase history

When the review skill loads, the session already holds a median 306,809 tokens
(planning figure: a median 315K in the 93 pipelines before 2026-12-02). The
script models a review phase started in a fresh session at that point with an
assumed 80,000-token floor. Per later request the saving is the smaller of the
review-load context and that request's own input, minus the floor, so a
compaction that already dropped the history is not subtracted again and no
request saves more than it consumed. "Cached tokens re-read" sums each
request's `cache_read_input_tokens` only, not fresh input or cache writes:

| Measure                                                                                   | Value                                 |
| ----------------------------------------------------------------------------------------- | ------------------------------------- |
| Cached tokens re-read after the load (mean)                                               | 30,664,247                            |
| Fresh start at the load, floor 80,000 (modeled, not measured; mean cached tokens avoided) | 16,801,946, $3.36 to $4.20 a pipeline |

The planning pass's modeled figure was 14.0M cached re-read tokens, about
$2.81 to $3.51 a pipeline; the script's mean is higher and replaces it. Both
rest on an assumed 80K floor and neither was measured live.

For a fresh review session:

- The saving is a few times the review-skill ceiling above.
- Every request after the load re-reads less.

Against it:

- Whatever does not cross the boundary is lost to the review phase, and
  nothing has measured what a fresh review session needs to be handed.
- It redesigns the session lifecycle (one session per pipeline today).

Nothing in this change alters the session lifecycle.

## Launch switches

The probe's JSON (the two arms above) summarized, one row per switch in
`launch.disabledFeatures`:

| Feature        | What the probe saw leave                                                         | Status                                                                               |
| -------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `workflows`    | the `Workflow` tool; the bundled `deep-research` and `workflow-authoring` skills | removed, measured                                                                    |
| `connectors`   | 3 claude.ai servers, 25 connector tools, the 3 MCP-resource helper tools         | removed, measured                                                                    |
| `syncedSkills` | 15 `anthropic-skills:` skills (the files stay on disk)                           | removed, measured                                                                    |
| `artifact`     | nothing: neither headless arm carried the Artifact tool                          | shipped on the documented behaviour, unmeasured until the re-check on real pipelines |

No switch was dropped: `unprovenSwitches` is empty. `artifact` is the one
unobserved switch. The account-synced plugins switch was left out because the
owner has no synced plugin (the `~/.claude/plugins/synced/` folder holds two
bookkeeping files and no `@synced` plugin is enabled).

The measured saving is 8,955 tokens on each request of a session carrying
connectors, the Workflow tool and synced skills. At the planning pass's median
146 requests a pipeline that is about 1.3M cached tokens, $0.26 to $0.33 a
pipeline at the committed price table's cache-read rate: `claude-opus-5-5`
$0.20 per million tokens and `claude-fable-5-1` $0.25 per million
(`PRICES`, `docs/eval/token-spend-audit.ts:16-24`; the table has no row for
Fable 5.2). The supervisor spent $1,869 at list price across 173 pipelines in
the same window (`bun docs/eval/supervisor-turns.ts --since 2026-11-09 --repos
flow,econ-data`), about $10.80 a pipeline, so the measured saving is about
2.4% to 3.1% of supervisor spend. The Artifact tool, if it leaves on real
pipelines, adds to that (planning estimate: about 13K tokens a request).

Not covered: epic-design and epic-run windows, the manager window, the bare
`flow` session and one-shot headless calls. Helper agents spawned inside a
pipeline session are unverified.

## Verdicts

- **Launch switches.** **Outcome:** shipped. Three switches removed what they
  name; `artifact` is shipped but unmeasured.
- **Trim the reads before the first pause.** **Outcome:** not worth it. The
  first-pause reads the pipeline makes (the plan step doc, the planning skill)
  total about 4K to 8K tokens of a pipeline's growth, under 2% of what a
  pipeline adds, and the lever table allows a lever only after a recorded
  recall check.
- **Split the review skill into a core plus on-demand reads.** **Outcome:**
  unmeasured. Measured ceiling $0.76 to $0.95 a pipeline; the owner decided to
  skip it; the no-split conclusion holds only while the 1M window does.
- **Start the review phase in a fresh session.** **Outcome:** unmeasured. The
  modeled saving is $3.36 to $4.20 a pipeline at an assumed 80K floor, it
  changes the one-session-per-pipeline design, and no fidelity check has been
  run.
- **A flow auto-compact window.** **Outcome:** shipped as an opt-in setting,
  unset by default.

## Re-check

After the next five pipelines on the new settings, re-run
`bun docs/eval/pipeline-context-footprint.ts --since <launch date>` and:

1. Confirm each shipped switch's target is gone from real first requests (the
   first-request tool lists in the script's output), including the Artifact
   tool.
2. Remove any switch that removed nothing.
3. Re-run `bun docs/eval/lean-session-probe.ts --json`; it should still show
   `missingRequired` and `unprovenSwitches` empty.
