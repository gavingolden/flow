# Getting started with flow

Your first pipeline, from install to merged PR. Every console transcript in this doc is contrived and clearly marked as such — flow's real output is more verbose.

## Install

Follow the Quickstart in the [README](../README.md#quickstart): clone, `npm install`, `bun bin/flow install`, then run `flow doctor` to confirm the install is sound — it prints the exact command that fixes each problem it finds, and `bun <flow checkout>/bin/flow doctor` works when `flow` itself is not on your `PATH`. `flow ls` should also print an empty pipeline list (or a repo-scoped one, if you're standing in a repo with pipelines already running). Module selection, upgrades, and every config knob are covered in [configuration.md](configuration.md).

## Your first pipeline

`cd` into any project that is a git repo with a GitHub remote, and describe the change you want:

```sh
flow feature create "add CSV export"
```

Claude Code launches as a foreground process in your terminal (the plain shell is the default; tmux is a separate opt-in — see [the tmux guide](tmux.md)). The supervisor triages the request, drafts a plan, and — because this is feature work — pauses for your approval before it writes any code. Type `approved`, type a redirection to reshape the plan, or type `cancel` to stop.

Expect more than one pause. Before the planning pause, a feature request stops to show the goal flow read and a menu of two to four solutions that needs your pick (twice when the request could mean two things; trivial, urgent and epic-launched requests skip it); any other request gets the adaptive intent interview's clarifying questions only when your description leaves something load-bearing unspecified. The interview is on by default; `flow feature create --no-interview` skips it for a single run, and [configuration.md](configuration.md) carries the authoritative default and the config key.

The transcript below is **illustrative — not exact output**:

```text
$ flow feature create "add CSV export"

[plan] feature detected — drafting plan, pausing for approval
  Plan: add a CSV exporter behind a flag, with tests.
    Task 1: exporter module + unit tests
    Task 2: wire the --csv flag into the report command
  approve? > approved

[implement] worktree ready at ../flow-worktrees.noindex/myrepo-add-csv-export
[implement] applying edits ... running verify ... ok
[ci]       PR #142 opened — waiting for checks ............... green
[review]   multi-agent review + Copilot ... 2 findings fixed
[gate]     Test Steps all checked → auto-merge

MERGED
```

Everything happens in a dedicated git worktree in `flow-worktrees.noindex/<repo>-<slug>` beside your checkout, so your own checkout is never touched and parallel pipelines stay isolated; the `.noindex` name only keeps Spotlight from indexing the worktrees while your main checkout stays searchable. Non-feature changes (a bugfix, a docs tweak) usually skip the plan-approval pause, but nothing runs start to finish untouched by guarantee: the intent interview can pause any intent, so can a method checkpoint when flow's survey of approaches disagrees with the one you asked for, and a plan whose approach diverges from what you asked for still stops for your approval.

## Reading the run

Every pipeline ends by printing one of four terminal states:

| terminal state          | what it means                                                                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MERGED`                | the PR merged. Done.                                                                                                                                 |
| `GATED: <url>`          | the run finished but the merge gate wasn't clear (an unchecked Test Steps item, or you passed `--no-auto-merge`). Open the URL and merge when ready. |
| `NEEDS HUMAN: <reason>` | the supervisor hit something it can't resolve alone — read the reason and step in.                                                                   |
| `cancelled`             | you cancelled the run at one of its pauses.                                                                                                          |

To check on runs — including pipelines launched from other terminals but scoped to this repo by default — use:

```sh
flow ls               # this repo's pipelines and their current phase
flow ls --all-repos   # every repo's pipelines
flow ls --cost        # add per-pipeline spend (--detail for a breakdown)
flow ls --waits         # how long you take to answer, per pause type
```

After the table, `flow ls` prints **Waiting on you** (the pipelines paused for your answer, longest wait first, each with what it needs) and **Watchers** (the manager waiter and any epic sequencer you started, marked `stopped` when its process is gone). A pipeline that needs a resume stays in the recovery footer instead. `flow ls --waits` replaces the table with the median time spent waiting in each kind of pause; add `--since <YYYY-MM-DD>` to start from a date. That is time in the pause, so a pause you ended with a cancel counts too.

## Resuming

The plain launcher holds your terminal until the run ends. If you close that terminal or the process dies, nothing is lost — state lives at `~/.flow/state/<slug>.json` plus the worktree plus the PR. Re-launch with:

```sh
flow feature resume add-csv-export
```

The transcript below is **illustrative — not exact output**:

```text
$ flow ls
  add-csv-export     feature review    not running
  fix-login-redirect feature ci        running

$ flow feature resume add-csv-export
RESUMING AT: review (PR #142, 2 findings open)
[review] multi-agent review + Copilot ... resolving findings ...
```

`flow feature resume` refuses if the pipeline is actually still running. Under the tmux launcher you rarely need it at all: detach with `Ctrl-b d` and come back with `flow attach <name>` — the run never stopped. Lost track of what a pipeline was launched to do? The window shows the originating request under the Claude banner when it starts (and again after `/clear` or a compaction, unless the pipeline has finished, which stays clear), and `flow prompt [<slug>]` prints it back verbatim from another terminal.

> [!TIP]
> **Long run filling up the context?** Whenever a pipeline stops and waits for you, flow saves the question it asked and prints a `flow: ✓ safe to /clear` line under the reply (or `flow: ✗ do not /clear yet`, with the reason, when the save failed). Say "checkpoint this" (the `/flow-checkpoint` skill) to flush more conversational state to disk on demand. After you clear, a `SessionStart` hook auto-resumes the pipeline in the fresh session and re-injects the checkpoint. A `/clear` without a prior checkpoint clears normally. This also works inside an epic-design window (`flow epic create`) and an epic-run window (`flow epic run`). A `/clear` at a paused `needs-human` escalation resumes to the pending step in a feature or epic-design window: the supervisor shows what is waiting on you, and continues there when you reply `done`. It also works after the pipeline has finished: at a terminal phase (`merged`, `cancelled`, `epic-approved`) a `/clear` still carries your checkpoint over into the fresh session as context — it just does not resume the pipeline, since there is nothing left to resume. An epic-run window resumes from any phase — it shares the epic's `state.json`, which tracks the _design_ lifecycle, so it normally sits at `epic-approved` while the run itself is perfectly live. At plan review, a plain `approve` builds at once; reply `approve, then clear` to stop for a fresh context first.

## Cleaning up

When a run reaches a terminal state, close it out:

```sh
flow done add-csv-export   # close one finished pipeline (tmux: closes its window)
flow done --merged         # sweep merged/cancelled pipelines
flow done --orphans        # clean up state left behind by dead runs
```

`GATED: <url>` and `NEEDS HUMAN: <reason>` runs aren't swept by `--merged` — close those individually with `flow done <slug>` once you've dealt with them.

`flow done` cleans up pipeline **windows and state files**. Leftover **processes** from a crashed/killed session are a separate sweep:

```sh
flow reap                          # report-only: what would be cleaned up
flow reap --yes                    # act on verified registry rows
flow reap --yes --include-strays   # also sweep shape-heuristic browser/mcp-server strays
flow reap --worktrees              # preview removing finished worktrees and leftover folders (--yes to act)
```

See [configuration.md](configuration.md#process-registry) for the full registry + `--reap` contract.

## Next steps

- **Tune models and config** — route expensive models to planning and cheap ones to verify: [configuration.md](configuration.md)
- **Run pipelines in parallel / walk away** — the opt-in tmux launcher: [tmux guide](tmux.md)
- **Bigger than one PR?** — `flow epic create` designs a multi-pipeline epic and `flow epic run` drives it; see `flow help`
- **Working on flow itself** — [CONTRIBUTING.md](../CONTRIBUTING.md)
