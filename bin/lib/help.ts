/**
 * Single source of truth for `flow`'s top-level and per-verb help text.
 *
 * Every verb's CLI shim must call `argsContainHelp(args)` before parsing
 * args or producing side-effects. The check existed only at the verb
 * position before — `flow feature create --help` slugified `--help` to `help` and
 * spawned a phantom pipeline. The helpers here close that gap.
 */

const HELP_FLAGS = new Set(["--help", "-h"]);

export function isHelpFlag(arg: string | undefined): boolean {
  return arg !== undefined && HELP_FLAGS.has(arg);
}

export function argsContainHelp(args: string[]): boolean {
  // Stop scanning at `--` (POSIX end-of-options) so a literal `-h` or
  // `--help` inside a `flow feature create <description>` body — e.g. `flow feature create -- fix
  // the -h crash` — isn't mistaken for a help flag and doesn't suppress the
  // pipeline. Without this, `argsContainHelp(["fix", "-h", "crash"])` would
  // return true and short-circuit a real run.
  for (const a of args) {
    if (a === "--") return false;
    if (HELP_FLAGS.has(a)) return true;
  }
  return false;
}

export const HELP_TOP = `flow — end-to-end pipelines for Claude Code

Usage:
  flow                                  (on a TTY) launch an interactive Claude session
                                        with the installed flow skills loaded
                                        (claude --add-dir ~/.flow/claude-home);
                                        run 'flow help' for this help
  flow install [--upgrade] [--force] [--source <path>] [--no-completions] [--no-hooks] [--no-pull-canonical] [--repair-settings] [--install-deps] [--modules <csv>|--all|--core-only]
                                        install skills, agents, helpers globally
                                        (--source overrides the install root,
                                        e.g. for /flow-pipeline step 5.5 in a worktree;
                                        --no-completions skips rc-file editing;
                                        --no-hooks skips the Stop-hook merge into ~/.claude/settings.json;
                                        --no-pull-canonical skips pulling the canonical source before symlinking;
                                        --repair-settings backs up and rewrites ~/.claude/settings.json when malformed;
                                        --install-deps installs missing source-root runtime deps before symlinking;
                                        --modules selects a comma-separated module-id list (core always folded in);
                                        --all selects every module; --core-only selects core alone;
                                        the three are mutually exclusive; absent any of them, an interactive
                                        terminal is asked once per optional module and a non-interactive run
                                        defaults to core only)
  flow feature create [--tmux|--no-tmux] [--auto-merge|--no-auto-merge] [--wait-for-copilot|--no-wait-for-copilot] [--research|--no-research] [--interview|--no-interview] [--copilot-review <auto|always|never>] [--effort <low|medium|high|xhigh|max>] [--autocompact <size>] [--model <opus|haiku|sonnet|fable>] [--model-<phase> <alias>] [--slug <slug>] [--skills-from <checkout>] <description>
                                        start a new pipeline (plain launcher by default; --tmux opts into a tmux window)
                                        (--no-auto-merge stops at gated regardless of rubric; --auto-merge puts the
                                        rubric back in charge (cancels launch.autoMerge: false);
                                        --wait-for-copilot forces the full 10-min Copilot wait; --no-wait-for-copilot
                                        puts the auto-detect skip back in charge;
                                        --research forces web-grounded discovery research on, bypassing the relevance
                                        gate and the research.discovery config opt-in; --no-research only turns that
                                        force off — research.discovery still applies;
                                        --interview forces the intent interview on, --no-interview skips it
                                        (mutually exclusive; absent falls back to flow's own per-run judgment gate
                                        and config.json's launch.interviewMode);
                                        --copilot-review controls Copilot review opt-in, default auto;
                                        --effort sets the Claude Code reasoning-effort level for the claude session;
                                        --autocompact sets its auto-compact window (auto, or at least 100k such as 600k or 1M);
                                        --model sets the whole-session Claude model alias;
                                        --skills-from runs the supervisor on a private copy of that checkout's skills;
                                        --model-<phase> overrides just one phase — planning/implement/review/verify/
                                        fix-applier/consolidator/merge-resolver; see 'flow help feature';
                                        --slug uses an explicit slug instead of deriving one from the description;
                                        hard-fails if that slug's window already exists)
  flow feature resume <name> [<name> ...]  resume one or more crashed pipelines (>=2 prompts to confirm; -y/--yes bypasses)
  flow epic <create|run|status|bind|launch|ls|done|manage|grant> design and run an epic
  flow manage ["<what to cover>"] [--repo <name>] [--watch] [--scope <scope>]... [--stop]
                                        open one repo's manager window; it drives by default,
                                        --watch only watches
  flow grant <scope> --autonomy high|off [--delegate-ui] [--expires <n>h|d|w]
  flow grant <scope> --relay [--expires <n>h|d|w]
                                        record a grant; it forces no review and relays no answers
                                        now (the repo's manager does both; removed later)
                                        (scope: pipeline:<slug>, epic:<slug> or repo:<name>);
                                        'flow grant --list' shows live and expired grants
  flow config all [--slug <name>] [--json]
                                        show every resolved config.json setting across three
                                        timing-labelled sections (models, launch, settings);
                                        bare 'flow config' with no subcommand is a synonym for this
  flow config models [--slug <name>] [--json]
                                        show the model, effort and time limit of every step —
                                        Claude sub-agents, Google-plan steps and fixed steps
                                        (--slug overlays a pipeline's per-run overrides; --json
                                        emits machine-readable rows)
  flow config launcher [get | set <plain|tmux>]
                                        get/set the recorded launcher backend (flow install
                                        asks once on interactive installs)
  flow config launch [--slug <name>] [--json]
                                        show the resolved launch-time behaviour defaults
                                        (effort/autoMerge/waitForCopilot/forceResearch/interviewMode/
                                        disabledFeatures/autoCompactWindow)
                                        and where each resolved from
  flow ls [--cost [--detail]] [--all-repos] [--all|-a] [--waits [--since <YYYY-MM-DD>]]
                                        list this repo's pipelines (--all-repos/--all/-a for
                                        every repo; cost adds $ column; --waits reports time
                                        spent waiting in each pause)
  flow attach [<name>]                  attach to a pipeline window — single window only  (alias: a)
  flow done <name> [<name> ...]         close one or more pipeline windows
  flow done --merged                    close every merged or cancelled window
  flow done --orphans                   close every state file whose tmux window is gone
  flow done --merged --orphans          compose: close terminal-state OR orphaned pipelines
  flow reap [--slug <s>] [--yes]        report (and with --yes, clean up) processes left by dead pipelines
  flow reap --worktrees [--yes]         preview (or with --yes, remove) finished worktrees and leftover folders
  flow doctor [--json]                  check your flow setup and print a fix for each problem
  flow prompt [<slug>]                  print a pipeline's originating request
  flow completion <bash|zsh>            print a shell completion script to stdout

  flow --version                        print the installed flow version
  flow --help                           this help
  flow help <verb>                      print verb-specific usage

Run 'flow install' once after cloning the flow source. Pipelines run in
your terminal by default (opt into a tmux window with --tmux); the
supervisor skill (/flow-pipeline) drives each one.
Shell completions install automatically into ~/.zshrc / ~/.bashrc /
~/.bash_profile via 'flow install' — opt out with --no-completions.`;

export const HELP_TEXT: Record<string, string> = {
  feature: `flow feature — start or resume a pipeline

Usage:
  flow feature create [--tmux|--no-tmux] [--auto-merge|--no-auto-merge] [--wait-for-copilot|--no-wait-for-copilot] [--research|--no-research] [--interview|--no-interview] [--copilot-review <auto|always|never>] [--effort <low|medium|high|xhigh|max>] [--autocompact <size>] [--model <opus|haiku|sonnet|fable>] [--model-<phase> <alias>] [--slug <slug>] [--skills-from <checkout>] <description>
  flow feature resume <name> [<name> ...] [--yes] [--tmux|--no-tmux]

Subcommands:
  create <description>  start a new pipeline. Default launcher is PLAIN (claude runs
                        in your current terminal); opt into tmux with --tmux, the
                        flow install question, or 'flow config launcher set tmux'
  resume <name> [<name> ...]
                        resume one or more crashed pipelines in their existing windows;
                        resumes sequentially, and with >=2 names previews the list and
                        confirms once (each name spawns a Claude Code session)

Options (create):
  --tmux / --no-tmux    per-run launcher override (mutually exclusive). Precedence:
                        flag > recorded state (resume) > config launcher > plain.
                        Without a TTY the plain launcher refuses; non-interactive/scripted
                        launches require --tmux
  --auto-merge / --no-auto-merge
                        --no-auto-merge stops at gated regardless of rubric; --auto-merge
                        puts the rubric back in charge, cancelling a launch.autoMerge: false
                        config default (mutually exclusive); also settable via
                        ~/.flow/config.json launch.autoMerge
  --wait-for-copilot / --no-wait-for-copilot
                        --wait-for-copilot forces the full 10-min Copilot wait;
                        --no-wait-for-copilot puts the auto-detect skip back in charge
                        (mutually exclusive); also settable via ~/.flow/config.json
                        launch.waitForCopilot
  --research / --no-research
                        --research forces web-grounded discovery research on, bypassing the
                        relevance gate and the research.discovery config opt-in;
                        --no-research only turns that force off — research.discovery still
                        applies (mutually exclusive); also settable via ~/.flow/config.json
                        launch.forceResearch
  --skills-from <checkout>
                        run this pipeline on the skills from a flow checkout (e.g. a branch's
                        worktree) instead of the installed ones — use it to test skill changes
                        end to end. Pipelines started inside flow's own checkout get a private
                        copy automatically
  --interview / --no-interview
                        force the intent interview on, or skip it (mutually exclusive).
                        Absent falls back to flow's own per-run judgment gate and
                        ~/.flow/config.json's launch.interviewMode
  --copilot-review <auto|always|never>
                        opt-in for Copilot review (default auto): 'always' always requests,
                        'never' never requests, 'auto' lets the hybrid classifier decide
  --effort <low|medium|high|xhigh|max>
                        Claude Code reasoning-effort level for the pipeline's claude session;
                        also settable via ~/.flow/config.json launch.effort
  --autocompact <size>  auto-compact window for the pipeline's claude session: auto, or at
                        least 100k such as 600k, 1M or 600000; unset passes nothing (also
                        settable via ~/.flow/config.json launch.autoCompactWindow)
  --model <opus|haiku|sonnet|fable>
                        whole-session Claude model alias (omit for the default; also settable via
                        ~/.flow/config.json models.default)
  --model-planning|--model-implement|--model-review|--model-fix-applier|--model-consolidator|--model-merge-resolver <alias>
                        override the model for just that phase (alias one of opus|haiku|sonnet|fable).
                        Precedence: --model-<phase> > config.models.<phase> > inherited session model.
                        fix-applier is the one exception — it defaults to sonnet, NOT the session model.
                        scout/coder are finer-grain config-only (config.models.scout|coder, no flag).
                        See README 'Per-phase models'.
  --slug <slug>         use an explicit slug instead of deriving one from the description;
                        hard-fails if that slug's window already exists

Options (resume):
  --yes, -y             skip the multi-resume confirmation preview
  --tmux / --no-tmux    per-run launcher override (default: the backend the
                        pipeline was created under, then config, then plain)`,

  epic: `flow epic — design and run an epic

Usage:
  flow epic create [--effort <low|medium|high|xhigh|max>] [--model <opus|haiku|sonnet|fable>] [--model-planning <alias>] "<prompt>"
  flow epic run <slug> [--model <alias>] [--effort <level>]
  flow epic status <slug> [--json]
  flow epic bind <epic-slug> <feature-id> <feature-slug> [--force]
  flow epic bind <epic-slug> <feature-id> --external "<ref>" [--force]
  flow epic launch <epic-slug> <feature-id> [--model <alias>] [--effort <level>] [--context-file <path>] [--force]
  flow epic ls [--all|-a] [--done] [--all-repos]
  flow epic done <slug> [--yes]
  flow epic manage <slug> [--model <alias>] [--effort <level>] [--autonomy observe]
  flow epic grant <epic-slug> --autonomy high|off

Subcommands:
  create "<prompt>"     design an epic — open a tmux window running /flow-epic-create.
                        Epic orchestration requires the tmux launcher: opt in with
                        --tmux, the flow install question, or 'flow config launcher set tmux'
                        (clarify → design → validate → open the design PR)
  run <slug>            open the /flow-epic-run playbook window: an LLM reconciles the
                        committed manifest against GitHub/git truth and takes one
                        deliberate step at a time (no tick loop, no sub-agents).
                        Also invocable directly as \`/flow-epic-run <slug>\` in any
                        existing Claude session
  status <slug>         render the live board (read-only): per-feature status,
                        launched slug + PR + phase, and the current frontier.
                        --json emits a machine-readable board framed as a
                        hypothesis to verify against GitHub/git
  bind <epic> <id> ...  repoint or adopt a feature's run.json binding safely:
                        \`<feature-slug>\` binds a live pipeline; \`--external
                        "<ref>"\` records a completed out-of-band feature
  launch <epic> <id>    atomically create + bind a feature (manifest read →
                        \`flow feature create\` → binding recorded)
  ls                    list this repo's committed epics unioned with the
                        per-machine run-state under ~/.flow/epics, with
                        per-state feature counts and overall status. By
                        default the listing is scoped to the current repo
                        and completed epics are hidden, each counted in its
                        own footer line; --done widens the done axis,
                        --all-repos widens the repo axis, and --all/-a drop
                        both. Outside a git repo, the default listing is
                        empty with a printed reason.
  done <slug>           remove the per-machine ~/.flow/epics/<slug>/ runtime
                        state; recorded merges are lost until \`flow epic bind\`
                        restores them (does NOT close the design window or
                        pipeline state — use \`flow done <slug>\` for those)
  manage <slug>         open tmux window manage-<slug> running the zero-token
                        sequencer: it launches each ready feature as soon as it
                        is safe (one at a time, via \`flow epic launch\`), shows
                        a live board of what needs you, and holds on any drift
                        with a pointer to /flow-epic-run reconcile-drift. tmux
                        only; makes no model calls and never merges. Ctrl-C (or
                        closing the window) stops it without touching launched
                        pipelines; a second start refuses and prints
                        \`flow attach manage-<slug>\`
  grant <epic> ...      alias for \`flow grant epic:<epic> ...\` (see 'flow help grant')

Options (create):
  --effort <low|medium|high|xhigh|max>
                        Claude Code reasoning-effort level for the epic-design session
  --model <opus|haiku|sonnet|fable>
                        whole-session Claude model alias for the epic-design session (omit for the default)
  --model-planning <alias>
                        model for just the design/planning phase (the epic design phase shares the
                        feature planning knob). Precedence: --model-planning > config.models.planning > inherited

Options (run):
  --model <alias>       whole-session Claude model alias for the /flow-epic-run supervisor session
  --effort <low|medium|high|xhigh|max>
                        Claude Code reasoning-effort level for the /flow-epic-run supervisor session

Options (launch):
  --model <opus|haiku|sonnet|fable>
                        per-launch model override — wins over the manifest's flowNewHints
                        for this one launch (never mutates the committed manifest)
  --effort <low|medium|high|xhigh|max>
                        per-launch reasoning-effort override — wins over the manifest's
                        flowNewHints for this one launch
  --context-file <path>
                        seed the owner's rulings and context (non-empty,
                        at most 16 KB) as a delimited block just before the epic
                        pointer; refused with exit 2 when the file is unusable

Options (manage):
  --model <opus|haiku|sonnet|fable>
                        model for features whose plan names none (also reserved for
                        the sequencer's future model calls; it makes none today).
                        Precedence: --model > config.models.manager > opus
  --effort <low|medium|high|xhigh|max>
                        effort for features whose plan names none (also reserved for
                        the sequencer's future model calls; it makes none today).
                        Precedence: --effort > config.efforts.manager > high
  --autonomy observe    the only supported value today

Options (bind / launch):
  --external "<ref>"    (bind) record a completed out-of-band feature (a PR/issue
                        that merged with no flow pipeline); no live slug
  --force               overwrite a differing existing binding (bind) / relaunch
                        an already-bound feature (launch); on bind also bypasses
                        the target-slug typo guard

Options (done):
  --yes, -y             skip the confirmation prompt`,

  config: `flow config — inspect flow configuration

Usage:
  flow config                            (same as 'flow config all')
  flow config all [--slug <name>] [--json]
  flow config models [--slug <name>] [--json]
  flow config launcher [get | set <plain|tmux>]
  flow config launch [--slug <name>] [--json]

Subcommands:
  all                   print all three sections below in one view — models,
                        launch, and every other config.json setting a live
                        reader covers but no dedicated subcommand shows.
                        Bare 'flow config' (no subcommand) is a synonym for
                        this

  models                print every step's model, effort and time limit in three
                        tables: the Claude sub-agents, the Google-plan (agy)
                        steps, and the fixed steps with the reason each is
                        fixed. A SOURCE column shows where each value resolved
                        from (per-run flag/state, global config, built-in
                        fallback, or inherited-session). A line above the
                        Claude table shows the session's effort and its source;
                        sub-agent EFFORT resolves at each spawn, like MODEL
                        ("= session" follows the session). Google-plan rows
                        show their limit, where it came from and when the
                        waiter gives up; --json rows carry a kind field
                        (claude, google, fixed)

  launcher              get/set the recorded launcher backend (plain or tmux).
                        flow install asks once on interactive installs and
                        records the answer here; set changes it later

  launch                print each launch-time behaviour default (effort,
                        auto-merge, Copilot wait, forced research, interview
                        mode, switched-off Claude Code features, auto-compact
                        window), with a SOURCE column showing whether it
                        resolved from a per-run flag/recorded state, from
                        ~/.flow/config.json's launch.<key>, or from the
                        built-in default

Options (all, models, launch):
  --slug <name>         overlay a specific pipeline's ~/.flow/state/<name>.json
                        per-run overrides on top of the global-defaults view;
                        a name with no state file exits non-zero (no table)
  --json                emit the rows as machine-readable JSON, with no color
                        or footer:
                        {phase, model, source, effort, effortSource} for models;
                        {setting, value, source} for launch;
                        {groups: [{group, timing, rows}]} for all — an
                        object, not a bare array, one group per section above

Read-only: reports routing, not spend — see 'flow ls --cost' for realized cost.`,

  ls: `flow ls — list active pipelines

Lists each pipeline with its repository, epic (— when not epic-launched),
phase, PR, and last activity. Scoped to the current repo by default; a
footer names how many pipelines from other repos were hidden. Outside a
git repo, the default listing fails OPEN — this differs from
'flow epic ls', which fails closed (empty) outside a repo — and shows
every pipeline with a printed note.

After the table, 'Waiting on you' lists the pipelines paused for your answer
(longest first) and 'Watchers' lists the manager waiter and epic sequencers
you started, saying 'stopped' when a watcher's process is gone.

Usage:
  flow ls [--cost [--detail]] [--all-repos] [--all|-a] [--waits [--since <YYYY-MM-DD>]]

Options:
  --cost                add a $ column summing supervisor-session cost
  --detail              break the cost down by model (requires --cost)
  --all-repos           include every repository's pipelines, not just this one
  --all, -a             drop every default filter (today that is the repo filter)
  --waits               print the median time pipelines spent waiting on you, by pause
                        (e.g. plan approval, interviews, clarifications, gated PRs, a
                        requested checkpoint clear) instead of the table; a pause that ended in a cancel counts too
  --since <YYYY-MM-DD>  only pauses that ended on or after this date (requires --waits)

Annotations (shown after the pipeline name):
  (done)          finished — close it with 'flow done <name>'
  (crashed)       the recorded supervisor process is gone mid-flight
  (no window)     state file with no tmux window (likely a crashed launch)
  (no state)      a tmux window flow does not own
  (wait-copilot)  waiting on a Copilot review pass before it can proceed
A terminal phase awaiting you ('gated', 'needs-human') carries no
annotation — the PHASE column is the signal.`,

  attach: `flow attach — attach to a pipeline window  (alias: a)

Usage:
  flow attach [<name>]

When <name> is omitted, attach into the 'flow' session for browsing; if
several windows exist the most-recently-active one is focused first.
With <name>, it must match a window in the 'flow' tmux session.

attach takes a single window only — a tmux client attaches to exactly one
window, so passing more than one <name> is an error (not a silent drop).`,

  done: `flow done — close a pipeline window and remove its state

Usage:
  flow done <name> [<name> ...]
  flow done --merged
  flow done --orphans
  flow done --merged --orphans

Options:
  --merged              close every pipeline whose phase is 'merged' or 'cancelled'
  --orphans             close every pipeline whose state file has no matching tmux window
  --yes, -y             skip the confirmation prompt
  --force               close even a merged, cancelled, gated or stalled window that
                        still holds undecided items (they are discarded)

A window with undecided items (untracked work or manual checks not yet filed,
dropped or marked done) is not closed silently: '--yes' refuses with the item
ids unless '--force' is given, and the multi-name, '--merged', '--orphans'
and '--merged --orphans' sweeps skip those windows and name them.

Pass two or more <name>s to close several pipelines in one confirm-once sweep
(an unknown name warns and forces a non-zero exit while the rest still close).
When both --merged and --orphans are passed, the sweep unions the two filters
and tags each preview row 'merged', 'orphan', or 'merged+orphan'.

Epic board: before anything is closed, a pipeline bound to an epic feature has
its phase and PR recorded on the epic board entry, so a merged feature
stays merged on the board after its state file is gone. If that record cannot
be written, the pipeline is kept open and the command exits 1; re-run it.

Best-effort side effect: closing a pipeline whose session is still alive also
SIGTERMs that session's own chrome-devtools-mcp browser server (via
'flow-browser-teardown --session-pid <pid>') so its shutdown() handler reaps
the leaked Chrome subprocess. A failed/missing teardown never blocks the
close. NOTE: 'flow done --orphans' sweeps stale pipeline STATE FILES here;
for processes, see 'flow reap'.`,

  doctor: `flow doctor — check your flow setup and print a fix for each problem

Usage:
  flow doctor [--json]

Read-only: inspects the install, your shell, the tools flow shells out
to, and leftovers from ended pipelines. It never changes anything and
never signals a process — every problem prints the command that fixes it,
and you run that yourself.

Checks, grouped in the report: Install (links, helpers an upgrade never
installed, runtime packages), Shell (a stale FLOW_SLUG, PATH), Tools (gh,
tmux, claude, agy, pipeline permissions),
Leftovers (what the last worktree cleanup kept, pipeline records that can
no longer resume, leaked processes). A live pipeline is never reported as dead for lacking a
tmux window.

Options:
  --json                emit {version, ok, counts, checks[]} instead of text

Exit codes:
  0                     nothing failed (warnings do not fail the run)
  1                     at least one check failed
  2                     usage error (unknown flag)

If 'flow' itself is not found (its bin directory is missing from PATH),
run the same check straight from your checkout:
  bun <flow checkout>/bin/flow doctor`,

  reap: `flow reap — report (and clean up) processes left by dead pipelines

Usage:
  flow reap [--slug <s>] [--yes] [--include-strays] [--json]
  flow reap --worktrees [--yes] [--json]

Report-only by default: without --yes, every row is inspected and
classified but nothing is signalled. --yes acts on registered process-
registry rows only — each one verified by pid+pgid+startEpoch identity
(bin/lib/reap.ts's frozen verifyRow ladder) before any signal, exactly
like 'flow-browser-teardown --reap'. A row whose recording session is
alive is NEVER signalled, no matter how stale it looks — the state
channel is the only channel that can positively establish a session is
dead; the flow-spawn wrapper's own pid can only veto, never confirm.

--include-strays additionally sweeps sessionless browser/mcp-server
processes selected by SHAPE HEURISTICS (ppid 1, argv signature, profile
shape) rather than a recorded registry row — no startEpoch
re-verification and no session check, materially weaker discipline than
the registry path. This is a SEPARATE gate from --yes: a bare --yes never
signals a stray on its own; both --yes and --include-strays are required.
The same gate covers orphaned flow-launched agy runs (parent is the system,
carrying flow's agy prompt preamble, past their own time limit): stopped
with SIGTERM, then SIGKILL after a 5s grace, with the process's start time
re-checked before each signal.

A "Leftover processes in pipeline worktrees" section lists, per pipeline,
unrecorded orphans (parent gone, no terminal, launching shell exited)
whose working directory is inside that pipeline's worktree. --yes
--include-strays stops them (SIGTERM, then SIGKILL after a 5s grace) only
for a pipeline whose session has ended; a live pipeline's leftovers are
listed as "left to the live pipeline". --slug scopes this section. Busy
orphans outside every worktree are listed, never signalled.

The report opens with a Summary: line (no leaked processes recorded, or
what needs attention). Pipelines with no recorded processes are hidden
behind one count line, and --yes removes their empty registries; --json
lists every pipeline.

Options:
  --slug <s>            scope the registry sweep and the worktree-leftover
                        section to one pipeline slug (default: every
                        registered slug on the host); the outside-every-
                        worktree list is hidden; shape-heuristic and agy
                        strays stay HOST-WIDE (no per-slug identity)
  --yes                 act on registered rows instead of only reporting
  --include-strays      also act on shape-heuristic strays and agy runs
                        (host-wide, never scoped by --slug) and on ended
                        pipelines' worktree leftovers (requires --yes to
                        actually signal anything; report-only alone)
  --worktrees           instead of processes, preview the cleanup of finished
                        worktrees (merged or closed PR, nothing uncommitted,
                        nothing running) and leftover worktree folders; --yes
                        removes them, --json prints the result. Cannot be
                        combined with --slug or --include-strays. The
                        automatic version (cleanup.worktrees in
                        ~/.flow/config.json, on by default) runs in the
                        background from 'flow feature create' at most hourly
  --json                emit machine-readable output ({registry, heuristic, agy,
                        worktreeOrphans, outsideOrphans})

Never passes --record and never writes to ~/.flow/state/<slug>.json — a
host-wide sweep touches OTHER pipelines' slugs, and recording into a
sibling's state file would corrupt that pipeline's own
'flow-gate-summary --cleanup' CLEANUP row.`,

  manage: `flow manage — one manager window per repo

Usage:
  flow manage ["<what to cover>"] [--repo <name>] [--watch] [--scope <scope>]...
              [--model <alias>] [--effort <level>] [--heartbeat <dur>] [--stop-when-idle]
  flow manage [--repo <name>] --stop

The manager is a long-lived Claude session in the tmux window
'manager-<repo>', started in that repo's main checkout. A background watcher
wakes it only when a pipeline in scope reaches a point that needs a decision (a
plan to review, a question, a checkpoint, a held PR), goes quiet for a week,
merges, or is closed outside flow. CI and other in-progress phases stay silent;
no model cost while nothing needs it. Needs tmux.

The repo is the one you are in, else --repo <name>, else the one repo your words
name. With none of those, flow manage lists the repos it knows and exits 2.

It drives by default: it answers paused pipelines within the ceilings it prints
on the first start. --watch starts it without sending anything, or switches a
running one to watching only. Run flow manage again to change the words or the
mode; that never opens a second window. Only you can switch a watching window
back to drive or widen its scope: from a plain terminal with flow manage, or by typing it in
the manager's window.

Scope (default: repo:<name>; there is no "all"):
  pipeline:<slug>   one pipeline
  epic:<slug>       every feature of one epic
  repo:<name>       every pipeline of this repo, as 'flow ls' names it

flow manage waits up to 90s for the manager to check in before it says it
started; if the open window never checked in, any re-run exits 2 with a 'has not
started yet' message.

Options:
  --repo <name>       the repo to cover (default: the repo you are in)
  --watch             start in watch mode, or switch a running window to it
  --scope <scope>     cover only this scope (repeatable; this repo's pipelines only)
  --model <alias>     manager model at start (default: config models.manager, then opus); reported, not applied, on an open manager
  --effort <level>    manager effort at start (default: config efforts.manager, then high); reported, not applied, on an open manager
  --heartbeat <dur>   how often the watcher checks GitHub, e.g. 900, 15m, 1h (min 60s)
  --stop-when-idle    wake the manager to wind down once only you can move any pipeline
  --stop              remove this repo's record and close its window (and an old global 'manager' window)`,

  grant: `flow grant — record an autonomy grant (it forces no review and relays no answers now)

Usage:
  flow grant <scope> --autonomy high|off [--delegate-ui] [--expires <n>h|d|w]
  flow grant <scope> --relay [--expires <n>h|d|w]
  flow grant --list

Scope (the widest is one repo; there is no "all"):
  pipeline:<slug>   one pipeline
  epic:<slug>       every feature of one epic
  repo:<name>       every pipeline of one repo, as 'flow ls' names it

Options:
  --autonomy high   write the grant (plain terminal only, never inside a Claude session)
  --autonomy off    withdraw the grant (allowed from anywhere)
  --relay           record a relay grant; the repo's manager carries your typed
                    answers without it (plain terminal only)
  --delegate-ui     recorded for a parked delegated UI sign-off; inactive today (high only)
  --expires <n>h|d|w
                    the grant lapses after n hours, days or weeks (high or --relay)
  --list            print live grants, then expired ones

The most specific live grant (pipeline over epic over repo) names the reported
scope; the allowed classes are the union of every live grant that covers the
pipeline. 'flow epic grant <epic> ...' is an alias for 'flow grant epic:<epic> ...'.`,

  prompt: `flow prompt [<slug>] — print a pipeline's originating request

Usage:
  flow prompt [<slug>]

Prints the verbatim request text a pipeline was launched with, bounded by
an HTML-comment marker pair, plus a one-line header naming the slug, repo,
and any non-default run-shaping flags ('flags: none' when every flag is at
its default).

Slug resolution: the first positional argument, else FLOW_SLUG from the
launch environment (set by both launcher backends) — call it bare from
inside a live pipeline's session. Neither available, the state file
missing/unreadable, or the request file missing/empty all exit non-zero
with a named reason on stderr and print nothing to stdout.`,

  install: `flow install — install skills, agents, helpers globally

Usage:
  flow install [--upgrade] [--force] [--source <path>] [--no-completions] [--no-hooks] [--no-pull-canonical] [--repair-settings] [--install-deps] [--modules <csv>|--all|--core-only]

Options:
  --upgrade              update existing symlinks to point at the current source
  --force                overwrite user-modified files at managed paths
  --source <path>        override the flow source root (e.g. /flow-pipeline step 5.5)
  --no-completions       skip rc-file editing for shell completions
  --no-hooks             skip the Claude Code Stop-hook merge into ~/.claude/settings.json
                         (use when you manage settings.json by hand)
  --no-pull-canonical    skip pulling the canonical source before symlinking
  --repair-settings      back up and rewrite ~/.claude/settings.json when malformed
  --install-deps         install missing source-root runtime dependencies before symlinking
                         (default is to report the missing package and exit non-zero)
  --modules <csv>        select exactly these module ids (core is always folded in)
  --all                  select every module (mutually exclusive with --modules/--core-only)
  --core-only            select core alone, skipping the Q&A (sugar for --modules core)
                         (absent all three, an interactive terminal is asked once per
                         optional module and a non-interactive run defaults to core only,
                         printing a one-line notice; the resolved selection persists to
                         ~/.flow/config.json and --upgrade never re-asks)

Interactive installs also ask ONE launcher question (default no): use tmux as
the pipeline launcher? The answer persists to ~/.flow/config.json (launcher);
change it later with 'flow config launcher set <plain|tmux>'. Non-interactive
installs and --upgrade never ask.`,

  completion: `flow completion — print a shell completion script to stdout

Usage:
  flow completion <bash|zsh>

Source the output in your shell rc to enable tab-completion. 'flow install'
installs completions automatically; this verb is the escape hatch for
read-only homedirs (NixOS, Guix) or explicit eval-based sourcing.`,

  version: `flow version — print the installed flow version

Usage:
  flow --version
  flow -v
  flow version`,
};

export function printTopHelp(): void {
  console.log(HELP_TOP);
}

export function printVerbHelp(verb: string): number {
  const text = HELP_TEXT[verb];
  if (!text) {
    console.error(`flow help: unknown verb '${verb}'`);
    console.error(`run 'flow --help' for available verbs.`);
    return 1;
  }
  console.log(text);
  return 0;
}

/**
 * `flow help` (no args) → top-level help.
 * `flow help <verb>`    → that verb's usage block.
 * `flow help <unknown>` → error, exit 1.
 *
 * Self-references (`help`, `--help`, `-h`) collapse to top-level. Aliases
 * (`a` → `attach`, `-v` / `--version` → `version`) canonicalize to the
 * verb name registered in `HELP_TEXT`. Lives here (not `bin/flow`) so the
 * canonicalization + dispatch is unit-testable without spawning Bun.
 */
export function runHelpVerb(args: string[]): number {
  if (args.length === 0) {
    printTopHelp();
    return 0;
  }
  const target = args[0];
  if (target === "help" || target === "--help" || target === "-h") {
    printTopHelp();
    return 0;
  }
  const canonical =
    target === "a"
      ? "attach"
      : target === "-v" || target === "--version"
        ? "version"
        : target;
  return printVerbHelp(canonical);
}
