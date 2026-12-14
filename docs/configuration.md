# Configuring flow

Everything you can tune after `flow install`: which modules are linked, which Claude models run which phases, and the knobs in `~/.flow/config.json`.

- [Install flags and module selection](#install-flags-and-module-selection)
- [Subagent memory, preloaded instructions, turn budgets, and cache TTL](#subagent-memory-preloaded-instructions-turn-budgets-and-cache-ttl)
- [The standalone skills home](#the-standalone-skills-home)
- [Plugin materialization](#plugin-materialization)
- [Staying up to date](#staying-up-to-date)
- [Per-phase models](#per-phase-models)
- [chrome-devtools MCP registration](#chrome-devtools-mcp-registration)
- [config.json reference](#configjson-reference)

## Install flags and module selection

`flow install` symlinks a **selected set of modules** — the pipeline core plus whichever stack/integration skills you pick — into place. `core` (the pipeline itself) is always installed; everything else (Svelte, Tailwind/shadcn, Supabase, Cloudflare Pages, GitHub Copilot review, and the AI-Ultra research tooling) is opt-in. Run it from an interactive terminal and it asks once per optional module; run it non-interactively (CI, a script) and it installs `core` only, printing a one-line notice naming how to widen the selection. Skip the Q&A with a flag:

```sh
bun bin/flow install --modules stack-svelte,stack-tailwind-shadcn   # exactly the modules you name (core is always folded in)
bun bin/flow install --all                                          # every module
bun bin/flow install --core-only                                    # core only, no prompt
```

The resolved selection persists to `~/.flow/config.json`'s `modules` array, so `flow install --upgrade` never re-asks. To change your selection later, re-run `flow install` with one of the flags above — narrowing prunes the now-deselected symlinks, widening adds the new ones.

`flow install` also registers a `SessionStart` hook in `~/.claude/settings.json` (used by the checkpoint/auto-resume flow); skip it with `flow install --no-hooks`.

**Unattended merges under auto mode.** A passed pipeline merges itself through `flow-merge-guard merge <pr>`, which re-checks the Test Steps, CI and the PR's ownership before it runs the squash merge. Unattended merges and gate overrides work out of the box in flow-launched sessions: the rules (`Bash(flow-merge-guard merge *)`, `Bash(flow-merge-guard * --record-override)` and `Bash(flow-merge-guard * --record-override *)`, all in `permissions.allow`) live in flow's generated launch settings and apply only to sessions flow launches, so the pipeline's own "merge anyway?" confirmation is the only prompt for a gate override. Recording an override is refused, with nothing written, unless the PR is the pipeline's own and the pipeline is `gated` (or `gating` straight after the gate re-check from `gated`); a merge made on an override posts a comment on the PR saying so. flow never writes permission rules into your personal Claude settings (`flow install` does merge its hooks into that file, as above). Because an "ask" rule beats an "allow" rule, any personal `Bash(flow-merge-guard …)` entry in `permissions.ask` brings a prompt back — a merge-covering one makes every unattended merge stop for approval, a `--record-override` one re-asks after the confirmation; `flow doctor` ("pipeline permissions") and every `flow feature create` / `resume` launch name the entry and the real file, and the fix is to delete it. Setting `autoMode.classifyAllShell` in your personal settings makes auto mode ignore Bash allow rules, so a passed run pauses with `merge-permission-denied` and one reply, `merge #<pr>`, finishes the merge and cleanup (`flow doctor` notes this). A pipeline launched before the upgrade keeps its old settings until `flow feature resume <slug>` relaunches it.

Routine pipeline helpers are pre-approved the same way, so auto mode does not stall an unattended run on them:

- **What is allowed:** each routine helper the pipeline calls (`flow-state-update`, `flow-new-worktree`, `flow-playwright-ensure`, `flow-ci-check`, `flow-remove-worktree`, the comment helpers `flow-post-findings` (including `flow-post-findings dedupe <pr>`) and `flow-reply-pr-comments`, `flow-annotate-pr`, `flow-plan-review-wait`, and the rest listed in `bin/lib/pipeline-allow-rules.ts`) gets a `Bash(<helper>)` and a `Bash(<helper> *)` allow rule, named one by one — never a `Bash(flow-*)` wildcard. `flow-spawn` is allowed only for the two fixed waiter lines: `flow-spawn --class default -- flow-ci-wait …` and `flow-spawn --class default -- flow-plan-review-wait …`.
- **What stays gated:** `flow-spawn`'s other launches — the detached `PID=$(flow-spawn --detach …)` passes (method survey, research) and the UI app launch; a denial skips that optional pass by name instead of stopping the run. Also `flow-merge-guard`'s hand-run check mode, `flow reap --yes`, and `kill`/`rm`. Agent-typed `npx playwright install` / `npm exec playwright install` / `bunx playwright install` / `pnpm exec playwright install` / `yarn playwright install` are denied outright in flow-launched sessions; flow installs the pinned browser itself.
- **Accepted risk:** opening the PR and updating its description (`flow-open-pr`, `flow-review-finalize`, `flow-followups`' `gh` path) are pre-approved routine steps. The two comment helpers publish text to GitHub without classifier review; inside a pipeline each refuses any PR that is not the pipeline's own. `flow-pre-commit` and `flow-new-worktree` run repo-defined scripts (`npm run <check>`, `npm install` lifecycle scripts), so a `package.json` script an agent has edited runs without classifier review. `flow-new-worktree` and `flow-playwright-ensure` also run the repo's own Playwright CLI to download the pinned Chromium build from Playwright's servers when the repo uses Playwright. The Gemini lens and intent guess spend Google quota through `flow-review-prep`'s launch of `flow-review-bg` (`review.gemini` gated, one lens call plus its 2-minute retry and one intent-guess call per review, each stopped at its give-up time) without a classifier pass over each call. `flow-ui-critique` spends model quota without classifier review, bounded by its $3 per-call cap and its own once-per-phase refusal. `flow-ui-capture` runs the target repo's Playwright (repo code) and types the seeded test-account credentials into a local login form; it applies `flow-ui-login test-account`'s guards (committed manifest, localhost-only targets) first and passes values only through the child's environment. Nothing mechanical stops a model that skips the "merge anyway?" form on its own gated PR; the override disclosure comment makes such a merge visible.
- **Call shape:** a rule matches a standalone helper call; a `$(…)` wrapper never matches, and a `cd <dir> &&` prefix or an `&&` chain of helpers may still reach the auto-mode classifier, so the pipeline calls one helper per Bash call.
- **Existing sessions:** a pipeline launched before the upgrade picks up the new rules when `flow feature resume <slug>` relaunches it.

**Permission rule decisions.** The canonical record of every rule flow's launch settings carry ("reviewed" means the auto-mode classifier still decides the call):

| Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Who calls it                                                                                                                                                             | Step                                       | Decision                        | Rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secret-file `Read(…)` deny rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | none; they block reading secret files                                                                                                                                    | every step                                 | keep (deny)                     | Credential reads are a different concern; a deny returns at once and never prompts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Bash(flow-ui-login check *)`, `Bash(flow-ui-login test-account *)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | UI-smoke driver, review UI evidence                                                                                                                                      | 6 verify, 8 review                         | allow                           | One rule per subcommand, never a blanket                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Bash(flow-create-issue *)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | review deferrals, post-merge candidate sweep                                                                                                                             | 8 review, 10 merge                         | allow                           | Files only to the current repo, idempotent on title                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `Bash(flow-merge-guard merge *)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | supervisor                                                                                                                                                               | 10 merge                                   | allow                           | The helper re-checks Test Steps, CI, `autoMerge` and PR ownership before merging                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Bash(flow-merge-guard * --record-override)` and `… --record-override *)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | supervisor, after a "yes" on the "merge anyway?" form                                                                                                                    | 9 gate override                            | allow (was ask)                 | The form is the conscious confirmation; the helper refuses another pipeline's slug, a PR that is not the pipeline's own, and any phase but `gated` (or `gating` straight after the gate re-check from `gated`)                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `flow-merge-guard <pr>` check mode                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | no documented step                                                                                                                                                       | —                                          | reviewed                        | Not on any designed path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Routine helpers (bare + wildcard pair each)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | supervisor and sub-skills                                                                                                                                                | every step                                 | allow                           | Each helper's own argument validation is the guard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `flow-post-findings`, `flow-reply-pr-comments`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `/flow-new-feature`, `/flow-pr-review`, supervisor recovery                                                                                                              | 5b annotations, 8 review                   | allow (routine)                 | Inside a pipeline each refuses any PR that is not the pipeline's own; re-posting skips findings already on the PR, `dedupe` removes the caller's own exact duplicates                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `flow-pr-attach`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `/flow-new-feature`, supervisor, `/flow-pr-review`                                                                                                                       | 5 PR authoring, 6 verify, 8 review         | allow (routine)                 | Inside a pipeline it refuses any PR or worktree that is not the pipeline's own; uploads images natively and never writes them to the repo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `flow-annotate-pr`, `flow-plan-review-wait`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `/flow-new-feature`; supervisor, epic designer                                                                                                                           | 5b annotations; 3 plan review              | allow (routine)                 | Neither writes to GitHub nor spends model quota                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `Bash(flow-review-bg wait *)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `/flow-pr-review` supervisor (`start` and `supervise` run inside `flow-review-prep` and `flow-spawn`, so they carry no rule)                                             | 8 review                                   | allow (narrow, per subcommand)  | `wait` only reads `.flow-tmp/review-bg.json` and the helpers' envelopes and never launches anything; the Google quota is spent by the launch in `flow-review-prep`, behind the `review.gemini` gate, and `supervise` rebuilds every path from the worktree layout and refuses without a matching running state file                                                                                                                                                                                                                                                                                                                         |
| `flow-ui-critique`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `/flow-verify`; `/flow-pr-review` (`review-8c` phase)                                                                                                                    | 6 verify; 8c review                        | allow (routine)                 | The one routine helper that spends model quota: $3 per critic call (`--max-budget-usd`), and the helper itself refuses a second call for the same phase and any call once the loop has completed, except the single `review-8c` sign-off phase, so a looping caller cannot re-spend                                                                                                                                                                                                                                                                                                                                                         |
| `flow-ui-capture`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `/flow-verify`                                                                                                                                                           | 6 verify                                   | allow (routine)                 | Runs the target repo's Playwright against the launched local app and types the seeded test-account credentials under `flow-ui-login test-account`'s guards (committed manifest, localhost-only); no model spend                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `flow-epic-self-mark`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `/flow-pipeline` step 9 and step 10; `/flow-epic-create` step 5 (`--seed`); the merge resolver (`--resolve-conflict`); the stop-guard remedy; `flow-open-pr`, in-process | 5 implement, 9 gate, 10 merge; epic create | allow (routine)                 | Pushes only the pipeline's own non-base branch with `git push origin HEAD` (never forced, never the base branch) and commits one board path, `.flow/epics/<epic>/status.json`, touching only the pipeline's own row. The helper enforces it: inside a pipeline (`$FLOW_SLUG` set) it refuses a `--slug` that is not its own and the explicit `--epic-slug/--feature/--pr` form for any feature but its own binding (the explicit form stays usable from a plain terminal), and it refuses to push unless every unpushed commit touches only the board path                                                                                  |
| `GRANT_DENY_RULES`: `Bash(*flow grant * --autonomy high*)`, `Bash(*flow grant * --relay*)` and the `flow epic grant` forms of both (each with the `--autonomy=high`, flag-first and `env` forms), `Bash(*flow-manager-ctl ruling*)`, `Bash(*manager/grants.json*)`, `Bash(*manager/rulings*)`, `Bash(*manager/log.jsonl*)`, `Bash(*manager/scope.json*)`, `Bash(*owner-words*)`, `Edit(~/.flow/manager/grants.json)`, `Edit(~/.flow/manager/log.jsonl)`, `Edit(~/.flow/manager/rulings/**)`, `Edit(~/.flow/manager/scope.json)`, `Edit(~/.flow/manager/owner-words.jsonl)`, `Edit(~/.flow/state/managers/**)`, the per-repo forms `Bash(*manager/*/log.jsonl*)`, `*/decisions*`, `*/threads*`, `*/standing*`, `*/owner-words*`, `*/first-seen*`, `*/scope.json*`, `*/manager.json*` with their `Edit(~/.flow/manager/*/…)` twins, and the `decide`, `judge` and `finish` forms of `flow-exec-review` (18 rules) | none; they block a flow-launched session from granting the executive autonomy or forging a manager ruling                                                                | every step                                 | keep (deny)                     | A guard, not a proof: the command itself also refuses a non-TTY or `CLAUDECODE` caller, a forged grant still shows on first use in the PR stamp and the log, and a hand-written ruling is refused unless the log holds its `ruling-written` line. Withdrawing (`--autonomy off`) and `--list` are never denied; a flow-launched pipeline is denied the whole `flow-manager-ctl` helper and Bash/Edit access to `proposals.json` and `handles.json` (a planted proposal id or handle would feed the owner-words matcher); the manager window drops only the `flow-manager-ctl` deny and the `decide` deny (`judge` and `finish` stay denied) |
| `Bash(flow-exec-review order *)`, `… stamp-check *)`; the manager window adds `… decide *)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `/flow-epic-run` (`order`), the supervisor (`stamp-check`), the manager window (`decide`)                                                                                | 3 plan, 4 approval, 5 implement            | allow (one rule per subcommand) | `decide` spends model quota without classifier review, bounded by $3 per call and the per-repo daily limit; `charter` writes your brief and is deliberately left classifier-reviewed, so there is no blanket `flow-exec-review *`                                                                                                                                                                                                                                                                                                                                                                                                           |
| `flow-manager-msg` (bare and wildcard pair)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | every pipeline: `check` on a manager message, `covered` in the plan step                                                                                                 | 3 plan, 4 approval                         | allow                           | `check` refuses to run in a manager window or without a pipeline slug, and everything it applies comes from the repo's own logged decision, never from the message body                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SendMessage`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | the manager window                                                                                                                                                       | every wake                                 | allow                           | Gated by the `flow-manager-send-guard` PreToolUse hook, which refuses everything but the text a logged decision prepared (17 refusal ids)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Bash(flow-manager-wait)`, `Bash(flow-manager-wait *)`, `Bash(flow-manager-ctl *)`, `Bash(flow-exec-review decide *)`, `Bash(flow ls)`, `Bash(flow ls *)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | the manager window                                                                                                                                                       | every wake                                 | allow                           | The window's routine wake commands; only `decide` spends model quota, bounded by $3 per call and the per-repo daily limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `MANAGER_MERGE_DENY_RULES`: `Bash(*flow-merge-guard merge*)`, `Bash(*flow-merge-guard*--record-override*)`, `Bash(*gh pr merge*)`, `Bash(*gh api*merge*)`, `Bash(*git push*)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | the manager window                                                                                                                                                       | none                                       | deny                            | The window never merges or pushes; the wildcard forms also catch an `env -u FLOW_MANAGER` prefix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `MANAGER_HELPER_DENY_RULES`: `Bash(*<helper>*)` for `flow-state-update`, `flow-remove-worktree`, `flow-open-pr`, `flow-inject-evidence`, `flow-pr-attach` and `flow-manager-msg`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | the manager window                                                                                                                                                       | none                                       | deny                            | These helpers act for a pipeline's own session; the window reaches a pipeline only by a send                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `MANAGER_STATE_CONFIG_DENY_RULES`: `Edit(~/.flow/state/*.json)`, `Bash(*.flow/state/*.json*)`, `Edit(~/.flow/config.json)`, `Bash(*.flow/config.json*)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | the manager window                                                                                                                                                       | none                                       | deny                            | The window cannot hand-edit a pipeline's state file (`autoMerge`, phase) or raise the `manager.*` limits in `config.json`; a Read stays possible and the helpers it runs read both files in their own process                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `flow-spawn --class default -- flow-ci-wait *` and `… -- flow-plan-review-wait *`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | supervisor, epic designer                                                                                                                                                | 7 CI wait; 3 plan review                   | allow (exact prefix)            | The wrapped helper is a fixed literal that is already routine                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Other `flow-spawn` launches (`PID=$(flow-spawn --detach …)`, UI app launch)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | supervisor, discovery, `/flow-pr-review`, UI-smoke driver                                                                                                                | 3 plan, 6 verify, 8 review                 | reviewed                        | A `$(…)` call never matches a rule, and a wildcard before the wrapped command would approve any command; a denial is a named skip of that optional pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `PLAYWRIGHT_INSTALL_DENY_RULES`: `Bash(npx playwright install *)`, `Bash(npm exec playwright install *)`, `Bash(bunx playwright install *)`, `Bash(pnpm exec playwright install *)`, `Bash(yarn playwright install *)`, plus the `npx -y`/`npx --yes`/`npx @playwright/test`, `pnpm`/`pnpm dlx`, `bun x` and `node_modules/.bin` prefix forms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | none; they block a flow-launched session from downloading a browser itself                                                                                               | every step                                 | keep (deny)                     | flow's own pinned-build install (`flow-new-worktree`, `flow-playwright-ensure`) is the only browser download; prefix rules with no leading wildcard, so searching for the command text stays allowed                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Headless children's `--disallowedTools` (`git push`, `gh pr merge/create/close`, `gh release`, `rm -rf node_modules*`) and secret denies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `flow-claude-headless` children                                                                                                                                          | leaf reviews and judgment calls            | keep (deny)                     | Leaf children never push, merge or open PRs; a deny returns at once and never stalls                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| PreToolUse `sed`/`awk` doc-read guard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | every flow-launched session                                                                                                                                              | any                                        | keep (deny)                     | Turns a would-be protected-file prompt into an instant deny naming the Read tool                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

`flow-deliberate` and `flow-explain-judge` stay reviewed because a denial costs them nothing; a denied critique would silently drop the feature on the unattended runs it exists for.

## Subagent memory, preloaded instructions, turn budgets, and cache TTL

flow's core agent definitions (`agents/core/*.md`) use three Claude Code subagent features. Each is opt-out at the Claude Code layer, not the flow layer — flow pins the value; Claude Code's own settings/env-var overrides win.

- **`memory: local`** (flow-discovery, flow-scout) — writes a per-agent `MEMORY.md` note under `.claude/agent-memory-local/<agent>/`, resolved **cwd-relative** to the worktree the agent was spawned in (confirmed by a live probe — see `docs/subagent-features-probe.md`). `flow-new-worktree` symlinks that path to a per-repo cache dir under `~/.flow/cache/` so the note survives worktree removal; `flow-remove-worktree` salvages a real (non-symlinked) directory back into the cache before removal. **Memory is a hint to verify against the live tree, never evidence** — every note ends with `observed: <short sha>`, and a note whose sha isn't an ancestor of the current `HEAD` gets re-verified or deleted before use.
- **`skills:`** (flow-scout, flow-fix-applier, flow-edit-applier, flow-merge-resolver, flow-consolidator, flow-ui-driver) — preloads that agent's own `flow-<agent>-instructions` skill directly into its context at spawn time, instead of the spawn prompt telling it to `Read` a `references/*.md` file. This keeps the instructions off the supervisor's own transcript (the spawn prompt only carries a short sentinel-check line) while skipping a wasted `Read` round trip in the subagent's own context. Uses the **bare skill directory name** — confirmed by the live probe; the sub-agents page documents no plugin-qualified form.
- **`maxTurns:`** (flow-edit-applier: 240, flow-fix-applier: 200, flow-merge-resolver: 80, flow-ui-driver: 200) — bounds each agent's own turn budget. Hitting it returns the Task result marked **partial** with a recoverable `agentId`; the owning exemption sends one bounded `SendMessage` continuation (`skills/pipeline/flow-pipeline/references/partial-result-continuation.md`) asking the agent to write its artifact from where it stopped, never to restart. This is a continuation inside the owning Task-tool exemption, not a new spawn site.

**Version floors.** `skills:` preload and `memory:` need Claude Code ≥ 2.1.242; `maxTurns:` partial-result markers need ≥ 2.1.246. On an older install the `skills:` / `memory:` / `maxTurns:` fields are present in the agent file but inert — flow degrades safely (no crash), just without the feature. The per-spawn sub-agent `effort` argument (`efforts.*`, `flow-spawn-effort`) needs ≥ 2.1.292; on an older build flow omits it and the agent files' `effort: medium` fallback applies instead.

**Cache lifetime and billing.** flow pins no cache lifetime on any agent: the sub-agents run at Claude Code's own default. Per [Claude Code's prompt-caching page](https://code.claude.com/docs/en/prompt-caching) (verified 2026-10-04), on a Claude subscription within plan usage the main conversation gets a 1-hour TTL and otherwise 5 minutes; sub-agents get 5 minutes unless you choose a TTL; a 1-hour cache write bills at a higher rate than a 5-minute one; and the page publishes no weighting of 1-hour writes against plan usage. flow measured both lifetimes against its own transcripts and dropped its earlier per-agent 1-hour pins because a 5-minute lifetime was cheaper at list price (see [docs/token-spend-analysis.md](token-spend-analysis.md) and `docs/eval/cache-lifetime-baseline-2026-10.md`).

**Overrides that win over flow's values.** Claude Code's own settings/env vars take precedence over flow's per-agent values: `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` (or `autoMemoryEnabled: false` in settings) makes `memory: local` inert. `flow install` prints a one-line notice when it detects that override active in your `~/.claude/settings.json` or environment, so a silently-inert feature doesn't go unnoticed.

**These fields only reach sessions started after `flow install --upgrade`** — run it twice for a newly-registered skill file to actually resolve (a known one-invocation-behind quirk of the registry fast-forward), and note that a pipeline session already running when you upgrade keeps its pre-upgrade agent definitions for the rest of that session.

## The standalone skills home

flow links its skills AND agents into a **standalone skills home** at `~/.flow/claude-home/.claude/skills/`, not the global `~/.claude/skills/`/`~/.claude/agents/`. Both nest inside their owning module's plugin root — `~/.flow/claude-home/.claude/skills/flow-module-<id>/skills/<name>` and `.../flow-module-<id>/agents/<name>.md` — rather than a flat top-level directory. A plain `claude` session anywhere on your machine therefore carries **zero** flow skills or agents — only sessions launched through the flow launcher see them. The launcher's `--plugin-dir` wiring is what actually loads flow's skills-dir plugin roots (bare `--add-dir ~/.flow/claude-home` alone does not — see the limitation below); bare `flow`, and every pipeline/epic seed session, wire this in automatically. If you installed a pre-move version, one `flow install --upgrade` migrates both your skills and your agents to the new home and removes the old `~/.claude/skills/`/`~/.claude/agents/` links; run it **with no active pipelines** — removing a skill or agent from a location a running session already loaded hot-unloads it mid-session (Claude Code live change detection), and the agent migration additionally SKIPS pruning the old `~/.claude/agents/` location outright (a stderr warning, links left in place) whenever any recorded `~/.flow/state/*.json` sits in a non-terminal phase, so the stale links persist there until the next clean install — a cosmetic leftover, not a live resolution path: today's spawn-site guards only probe the plugin-root path, never `~/.claude/agents/`, so a resumed session already on pre-collapse skill text is the only case where those links still get read. Hooks in `~/.claude/settings.json` are unaffected by either move.

**`--add-dir`-only limitation (no `flow` launcher).** Hand-running `claude --add-dir ~/.flow/claude-home` without going through the `flow`/`flow feature create` launcher no longer loads flow's skills or agents — the launcher wires in session setup beyond the bare `--add-dir` flag. The flow launcher (bare `flow`, or a pipeline/epic seed session) is the only supported entry point for a session that needs flow's skills/agents.

### Per-pipeline private skill copies

A pipeline launched inside flow's own checkout runs its supervisor on a private real-file copy of flow's skills and agents at `~/.flow/overlays/<slug>/` instead of the shared skills home above, so its skill edits can be synced in place for a resumed or reloaded session without touching the shared install. `flow feature create --skills-from <checkout> "<description>"` builds the same copy from any flow checkout (for example a worktree, to exercise a branch end to end). The copy is rewritten in place by `/flow-pipeline` step 5.5 (`flow-skill-overlay sync --slug <slug> --from <checkout>`), and stale copies are pruned at the next `flow feature create` launch. A running Claude Code session serves the skill text it started with (verified on 2.1.284), so a sync reaches a resumed session, a session where you type `/reload-plugins`, or a fresh `--skills-from` launch — use `--skills-from` to exercise edited and new skills, and edited agents, end to end. A brand-new agent still runs as a generic agent until it is installed. A `--skills-from` copy stays pinned to the checkout it was built from; only the automatic flow-self copy re-syncs from the pipeline's worktree. A finished pipeline's copy is pruned at the next launch; a gated or needs-human pipeline keeps its copy. Each copy is a new folder, so since Claude Code 2.1.326 it asks "Adding a new directory" once per launch until you trust `~/.flow/overlays` once (`cd ~/.flow/overlays && claude`, choose "Yes, I trust this folder", then `/exit`). The `--slug` state overlays are unrelated.

## Plugin materialization

Alongside the symlinks above, `flow install` also materializes one Claude Code **skills-dir plugin root** per SELECTED module, at `~/.flow/claude-home/.claude/skills/flow-module-<id>/`. Each root carries a `.claude-plugin/plugin.json` manifest plus a `skills/` directory and an `agents/` directory symlinking in every skill/agent that module owns — but only when that module actually owns skill or agent rows; a helper-only module (e.g. `copilot`) legitimately declares neither and gets no `skills/`/`agents/` directory. When the module ships helpers or validators it also gets a `bin/` directory symlinking them in. The same module-selection rules as everything else govern it: `core` is mandatory, every other module is opt-in, and `--all` is still strictly opt-in and never inferred at any layer.

A flow-owned root's expected contents are exactly `.claude-plugin/`, `bin/`, `agents/`, and — once the manifest declares it — `skills/`; anything else inside a flow-owned root is reported as install drift by `flow ls`, `flow version`, and the post-repair check in `flow install`, naming the root and the offending path. Managed symlinks that are missing, dangling, or stale are reported the same way, and `flow install --upgrade` repairs them; a real entry it flagged — a file or a directory, since the expected-children check is name-based and filters neither out — is never removed automatically and must be removed by hand, but a foreign live `bin/` symlink IS removed automatically by the next `flow install --upgrade` run. A `bin/` symlink is reported when it resolves outside the flow source tree — a foreign executable that, because each plugin root's `bin/` is appended to the END of the session PATH, wins PATH lookup for its name only when nothing earlier on PATH already resolves that name, until the next `flow install --upgrade`; flow's own `bin/` symlinks, which resolve inside that tree, are never reported. A flow-managed `bin/` entry itself can never shadow an earlier PATH entry — flow's helpers are all `flow-`-prefixed and collide with nothing.

The root is named `flow-module-<id>`, not `flow-<id>` — a plugin literally named `flow-research` would collide with the real `flow-research` skill directory already living in the same skills-home namespace.

`claude plugin details flow-module-<id>@skills-dir` is the per-module token-cost inventory this materialization exists to unlock: it now reports real `Skills (N)`/`Agents (N)` counts and per-component token estimates for every module — both the skill move AND the agent move have landed. As a bonus property (not a guaranteed feature — verify it still holds on your Claude Code version before relying on it), per-project `enabledPlugins` accepts `<name>@skills-dir` keys, e.g.:

```sh
claude plugin disable flow-module-core@skills-dir --scope project
```

## Staying up to date

To come current, run `flow install --upgrade`: it self-pulls (fast-forwards your canonical checkout to `origin`), re-materializes both the symlinks and the plugin roots above, and reports what changed, so a non-contributor needs only that one command. `flow install --upgrade` is idempotent — re-running it against unchanged content leaves every symlink and plugin root byte-identical. flow also surfaces a non-blocking staleness notice at `flow ls` and `flow version` when your checkout is behind origin, naming the exact upgrade command to run. Opt out by setting the nested `checkFor` key under `update` (i.e. `{ "update": { "checkFor": "off" } }`) to `"off"` in `~/.flow/config.json` (or exporting `FLOW_UPDATE_CHECK=off`). A reserved `update.autoUpgrade` flag (default off, not yet executing) is parsed for a future opt-in that upgrades automatically.

**Rollback.** The git checkout is flow's single version store for both the session surface and the CLI — there is no marketplace `autoUpdate` skew to worry about. To roll back:

```sh
cd <flow-checkout> && git checkout <earlier ref> && flow install --upgrade
```

`flow install --upgrade` re-derives every symlink and plugin root from whatever is checked out, so this is safe to run repeatedly in either direction.

## Per-phase models

A pipeline runs many distinct Claude phases — planning, implementation, review, the fix-applier/consolidator tail, merge-conflict resolution — plus the epic-design and epic-run supervisors. You can concentrate an expensive model (e.g. the newly-released **Fable**) on the high-leverage reasoning phases and run cheaper models on the mechanical ones, controlled per-run (flags) or globally (config). Verify has no phase model knob: `/flow-pipeline` step 6 invokes `/flow-verify` in-process on the supervisor's own session model, not a spawned sub-agent. Run `flow config models` to see the resolved model AND reasoning effort for every phase/sub-agent, with the source each one resolved from.

**Per-run flags** — `flow feature create --model-planning fable --model-fix-applier haiku "add X"` routes Fable to planning and Haiku to the fix-applier tail for that pipeline, leaving every other phase on the session default. Epic knobs: `flow epic create --model-planning <alias>` (the epic design phase shares the feature planning knob), and `flow epic run --model <alias> [--effort <level>]` (the /flow-epic-run playbook supervisor session); `flow epic launch <epic> <id> [--model <alias>] [--effort <level>]` applies the same per-launch overrides without mutating the committed manifest; `flow epic manage <slug> [--model <alias>] [--effort <level>]` runs the zero-token sequencer, whose own model/effort resolve flag > `config.models.manager` / `config.efforts.manager` > opus/high (typed flags also fill a feature's missing manifest hint; `manager` appears in the fixed-steps table of `flow config models`).

**Global config** — set a house style once in `~/.flow/config.json`:

```json
{
  "models": {
    "default": "sonnet",
    "planning": "fable",
    "implement": "sonnet",
    "review": "sonnet",
    "fixApplier": "sonnet",
    "consolidator": "sonnet",
    "mergeResolver": "sonnet",
    "scout": "sonnet",
    "coder": "sonnet",
    "uiDriver": "sonnet"
  }
}
```

| key             | phase                                      | flag                     |
| --------------- | ------------------------------------------ | ------------------------ |
| `default`       | whole-session default (consumed at launch) | `--model`                |
| `planning`      | planning / epic design                     | `--model-planning`       |
| `implement`     | implementation (scout + coder)             | `--model-implement`      |
| `review`        | multi-agent PR review                      | `--model-review`         |
| `fixApplier`    | PR-review fix-applier                      | `--model-fix-applier`    |
| `consolidator`  | PR-review consolidator-validator           | `--model-consolidator`   |
| `mergeResolver` | merge-conflict resolver                    | `--model-merge-resolver` |
| `scout`         | implementation scout (finer grain)         | _(config only, no flag)_ |
| `coder`         | implementation edit-applier (finer grain)  | _(config only, no flag)_ |
| `uiDriver`      | /flow-verify UI-smoke browser driver       | _(none — config-only)_   |

**Precedence** (highest wins):

- **Session model** — `--model` > `config.models.default` > Claude's default. Read once at launch and passed to `claude --model`.
- **Per-phase model** — `--model-<phase>` > `config.models.<phase>` > inherited session model.
- **Per-review-lens model** — `config.models.reviewLenses.<lens>` > `--model-review` > `config.models.review` > session model capped at opus (`bug-detection` instead inherits the session model uncapped — Fable on Fable sessions — and the `product` lens falls back to a built-in `opus` on every session, Sonnet included). The eight keys are the seven review lenses (`bug-detection`, `security`, `pattern-consistency`, `performance`, `supply-chain`, `test-coverage`, `product`) plus `intent-guess`. Config-only, no CLI flag — the same fine-grain shape `scout`/`coder` use. Every key is absent by default, so a lens's model is unchanged until you set one.
- **Five deliberate asymmetries** — (1) **fix-applier** defaults to `sonnet`, **not** the session model (mechanical apply-commit-push work that must not silently inherit Opus/Fable): `--model-fix-applier` > `config.models.fixApplier` > `sonnet`. (2) **scout / coder** are config-only fine-grain that layer _above_ `--model-implement`: `config.models.scout|coder` > `--model-implement` > `config.models.implement` > inherited. (3) **review lenses / consolidator** inherit the session model **capped at opus**: a session model at or below opus in list price is inherited unchanged, but an alias priced above it (today only `fable`) falls back to `opus`, so an accidentally-expensive session can never reach seven expensive review spawns at once. It is a rank-ordering rule (`MODEL_PRICE_RANK`), not a named-model special case, so a future expensive alias is covered the day it gets a rank. Bug-detection is the exception: a pre-registered recall check found Fable re-found 8.7% of known review findings against Opus 5.5's 3.9% (p = 0.0065), so it inherits uncapped. Measured at medium effort that is $2.50 against $0.71 a review (+$1.79); real reviews run at the session's effort and ran longer than the test harness's, so the real premium is not measured and may be higher. Set `models.reviewLenses.bug-detection` to `"opus"` to opt back (this also raises Sonnet sessions to Opus). (4) **uiDriver** falls back to a literal `sonnet` AND is the only routed site with no per-run CLI flag at all: `config.models.uiDriver` > `sonnet`, with no per-phase flag and no `state.json` field. (5) **the product lens** falls back to a literal `opus`, not the session-capped rule: a Sonnet session is raised to `opus` and a Fable session is held to it, while `config.models.reviewLenses.product`, `--model-review` and `config.models.review` still win. The trade-off: Opus 5.5 lists at twice Sonnet's price ($4/$20 against $2/$10 per MTok in/out), so a Sonnet session now pays roughly twice per product review (an estimate from list price at equal tokens, not a measurement). The move off Fable on Fable sessions was not quality-benchmarked — the recall check covered bug-detection only — so the product reviewer may now miss findings Fable would catch. The $0.55 a review on Opus 5.5 (against $1.10 on Fable) in `docs/eval/fable-vs-opus-subagents.md` was measured before the medium pin, with each session at its own effort.
- **Per-sub-agent effort.** Each routed spawn resolves its own effort at spawn time (the `flow-spawn-effort` helper, Claude Code 2.1.292+): `CLAUDE_CODE_EFFORT_LEVEL` > `config.efforts.<key>` > the built-in role default > the session's effort. The per-role keys are the same names as `models.*` — `planning`, `productCritic`, `scout`, `coder`, `fixApplier`, `uiDriver`, `consolidator`, `mergeResolver`, `manager`, and `reviewLenses.<lens>` — with no `review` / `implement` group keys (they warn as unsupported). The built-in defaults: `fixApplier` and `uiDriver` run at `medium` **capped at the session's effort** (a `low` session stays `low`), and the product lens runs at `medium` regardless of the session; every other row follows the session. A configured `efforts.*` value is never capped by the session. `CLAUDE_CODE_EFFORT_LEVEL` (including from the `env` block of a settings file) overrides every sub-agent and beats both the config and the built-ins — `flow config models` shows a banner when it is set in your shell environment (a settings-file value overrides too but is not detected there). Available levels depend on the model: a configured `xhigh` / `max` on a model without it may be rejected by Claude Code. On a Claude Code build before 2.1.292, or if a spawn site omits the argument, the `effort: medium` fallback in the fix-applier, UI-driver and product-reviewer agent files applies instead, and the other roles follow the session. Medium lowers the product reviewer's effort on sessions launched at high or max (it may reason less deeply there) and raises it on low ones; the effect on product-finding quality was not measured.
- **The product critic** (the step-3 plan-time critique) resolves `config.models.productCritic` > the planning model (`--model-planning` > `config.models.planning`) > inherited, and `config.efforts.productCritic` > the session's effort. Unset behaves as before.
- **The blind judge** (`flow-deliberate`, a Bash fan-out over `flow-claude-headless`, so it is reachable from a sub-agent that may not spawn a nested Task) resolves `--model` > `config.models.default` > `opus`, with `--effort high`, `--max-budget-usd 2`, and `--max-turns 15` by default. There is deliberately **no** `models.deliberate` key: a judgment call should run whatever model the user already trusts by default, and a dedicated key earns its place only once someone wants to diverge.
- **The epic manager and executive** share one model source: an explicit `--model` / `--effort` on the manager's launch (recorded in `~/.flow/state/managers/<epic>/manager.json`) > `config.models.manager` / `config.efforts.manager` > `opus` / `high`. The decision helper's judge call reads only that resolved pair; the owner grant carries no model or effort.
- **The explanation judge is pinned** to `sonnet` / `--effort low` / `--max-budget-usd 0.25` (`flow-explain-judge`) — no config key, no flag. `flow config models` lists it, and every other fixed step, in its fixed-steps table with the reason it is fixed.
- **The plan-review fallback reviewer is pinned** to `opus` / `--effort high` / `--max-budget-usd 3` / `--max-turns 25` — no model key; `review.planReviewClaudeFallback: false` turns it off. It is billed to the machine's Claude Code login (the plan allowance) unless an Anthropic API key is set.

Aliases are `opus`, `haiku`, `sonnet`, `fable`; flow forwards the alias verbatim to `claude --model`. An invalid alias in a flag exits non-zero writing no state; an invalid value in `config.models.*` emits a best-effort warning at create time and falls back.

## chrome-devtools MCP registration

flow's browser-driven UI-validation passes need the `chrome-devtools-mcp` MCP server registered once per machine (outside flow's control — this is a `~/.claude.json` MCP registration, not a `~/.flow/config.json` key). The line below is the server's own **foreground launch command** — running it directly hangs a terminal and registers nothing. To actually register it, either add an `mcpServers` entry to `~/.claude.json`:

```json
{
  "mcpServers": {
    "chrome-devtools": {
      "command": "npx",
      "args": ["-y", "chrome-devtools-mcp@latest", "--isolated"]
    }
  }
}
```

or use the `claude mcp add` user-scope form:

```sh
claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest --isolated
```

The server command itself (what either registration path above ultimately runs):

```sh
npx -y chrome-devtools-mcp@latest --isolated
```

`--isolated` gives each session its own auto-cleaned throwaway Chrome profile instead of the single shared default one — this is what fixes the cross-process profile LOCK between parallel pipelines (`The browser is already running for ~/.cache/chrome-devtools-mcp/chrome-profile`). It does **not**, by itself, prevent a leaked browser process: the throwaway profile is documented as cleaned up only _after_ the browser is closed, so a browser that's never closed leaves its temp profile in place indefinitely too.

Add `--headless=new` (not the legacy `--headless`) if you never want a Dock icon for the automation browser. Caveat: headless rendering isn't guaranteed pixel-identical to headful (font rasterisation, animation timing, viewport bounds can all differ), so `/flow-pr-review`'s visual-appearance pass may shift under `--headless=new`.

**Cleaning up an existing backlog.** `flow reap --include-strays` sweeps sessionless browser processes and sessionless chrome-devtools-mcp server processes left behind by crashed/killed sessions (the shape-heuristic selection `flow-browser-teardown --orphans` used to run standalone, now deprecated in favor of this composed command) — the browser rows it recognizes are a positive allowlist of profile shapes (the chrome-devtools-mcp cache profile, its `--isolated` temp profile, and the go-rod temp-profile shape); a row whose profile doesn't match one of those shapes is emitted report-only and is **never** signalled, even with `--yes`. Run it without `--yes` first to preview, then `flow reap --yes --include-strays` to act. For browsers and MCP servers it uses SIGTERM only — never a harder signal, which would orphan Chrome instead of closing it. The same flags also stop orphaned agy runs (an `agy` process whose parent is the system, carrying flow's delegate prompt preamble in its full command line, and older than its own `--print-timeout` plus 30 s): those escalate to SIGKILL after a 5 s grace because a polite stop alone leaves agy hung, with the process's start time re-checked before each signal. `flow reap` also lists leftover processes per pipeline worktree — unrecorded orphans (parent gone, no terminal, same user) whose working directory is inside that pipeline's worktree and whose launching Bash-tool shell has exited — and `--yes --include-strays` stops them (SIGTERM, then SIGKILL after a 5 s grace, start time re-checked) only for a pipeline whose session has ended; a live pipeline's leftovers are listed as "left to the live pipeline", and busy orphans outside every worktree are listed, never signalled. Browser and MCP-server shapes are excluded from this section (SIGTERM-only, above). Running pipelines apply the same ownership rule themselves: a throttled after-Bash-call check (at most once a minute) and the turn-end hook stop only CPU-busy leftover groups (at least 2 minutes old, at least 25% of a core summed across the group), and `flow-browser-teardown --reap --record` stops every leftover at a terminal state and names the count in the CLEANUP row. A PreToolUse guard (`flow-bg-loop-guard`) refuses a Bash command that backgrounds an endless loop, backgrounds a job and then cleans up with `$(jobs -p)` (empty in the Bash tool's zsh), polls with no deadline (a `while`/`until` loop that sleeps with no bound, `gh pr checks --watch`, `gh run watch`, or `tail -f` outside a `timeout <n>`), or can wait on stdin forever (a reader such as `grep` or `cat` whose only file arguments are `$(…)` substitutions, in a command that also holds a `<`); it applies foreground or background, because a foreground call that passes its `timeout` is moved to the background rather than killed. The Bash tool's `timeout` parameter therefore does not bound a poll; a `timeout <n>` command wrapper does. It runs in pipeline, epic and manager sessions, and in any session in flow's own checkout through the committed `.claude/settings.json`. `flow-stress --cpu <n> --max-sec <s> -- <cmd>` is the supported way to add CPU contention to a test.

**Bounded waits (`flow-wait`).** `flow-wait --max-sec <1-28800> [--every <s=15>] [--state <slug> [--phase <p>[,<p>…]]] [--window @<id>] [-- <condition command…>]` waits until a pipeline reaches a phase or a condition command exits 0, and always ends. Give at least one of `--phase` (with `--state`) or a condition. It prints one JSON line (`{"outcome","elapsedSec","phase"?}`) and exits 0 `met`, 2 bad arguments, 3 `timeout`, 4 `state-gone` (the state file disappeared; one never seen gets a 30 s creation grace), 5 `window-gone` (`--window` names a window id you supplied; with no tmux it keeps waiting), 6 `phase-terminal` (the pipeline reached a finished phase you did not ask for), 7 `parent-gone` (the `claude` session that started the wait is gone). The condition runs through `sh -c` in its own process group with stdin from `/dev/null`, at most 60 s per check, and the whole group is stopped when the wait is signalled. `flow-ci-wait` is the CI waiter and `flow-manager-wait` is the manager's own; do not start the latter elsewhere.

**Background shells and `flow done`.** `flow done` stops Claude Code background shells in other open sessions that watch only the pipelines it closes: a shell is stopped when it is at least a minute old and every flow path in its command is the closed pipeline's own state file (`<slug>.json` or `<slug>.request.md`, directly under the state directory) or recorded worktree, by exact path (`foo` never matches `foo-bar`), with `~`, `$HOME` and a literal `NAME=value` assignment expanded. Slug words and PR numbers are never matched, a shell that also names a pipeline that stays open is left alone, and a command in which any statement runs a `flow` helper (including inside `$(…)`) is never touched. The confirm prompt names the count, one dim line per shell is printed (its session, window, age, the path it watched and a preview), and a sweep error never stops the close. A background wait that ends with SIGTERM (exit 143) right after `flow done` means its pipeline was closed.

**Guarding plain `claude` sessions.** `flow install` merges only its own Stop and SessionStart hooks into `~/.claude/settings.json`; the loop guard stays an opt-in snippet because it would refuse commands in every session on the machine. To guard sessions outside flow's launches, add this to the global settings yourself (it exits at once inside a pipeline or manager session, which already run the guard):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "[ -n \"${FLOW_PIPELINE:-}${FLOW_MANAGER:-}\" ] && exit 0; command -v flow-bg-loop-guard >/dev/null 2>&1 && exec flow-bg-loop-guard; exit 0"
          }
        ]
      }
    ]
  }
}
```

**Probing background-shell behaviour with no model calls.** Run a throwaway tmux server on its own socket (`tmux -L <socket>`), start `claude` in it, and start a long command with the `!` bash mode; press Ctrl+B twice (Ctrl+B Ctrl+B inside tmux) to move it to the background. Then close the window, send SIGTERM or SIGKILL to `claude`, or `/exit`, and check from outside which of the shell's processes survive. Nothing in that loop calls a model.

**Registry-driven reap.** `flow-browser-teardown --reap [--slug <s>] [--dry-run] [--json] [--record]` verifies and signals every row recorded in the [process registry](#process-registry) below (`~/.flow/state/procs/<slug>.jsonl`) — a different surface from `--orphans` above, which selects by process-table shape heuristics rather than by a recorded row. Two class policies apply: a `default`-class row gets SIGTERM to its whole process group, a bounded grace wait, then a force-kill of the group if it's still alive; an `mcp-server`-class row gets SIGTERM to its pid only — never the group, and never escalated (that class's SIGTERM-only rule is the same one the paragraph above states, scoped here explicitly to the `mcp-server` class since `--reap`'s `default` class does escalate). A row whose recorded start time no longer matches the live process is skipped without any signal at all, and a `default`-class row whose leader has died while its group is still alive is reported as `skipped-dead-leader` rather than as a clean `already-dead` — the group is leaking and a human should see it. One `--reap` pass admits no new row after a 30-second aggregate wall-clock budget, but that budget is an admission check, not a hard cap: a row admitted just under the deadline still runs its full class policy (up to ~7s more for a `default`-class row's grace-then-force-kill sequence), so the registry phase's real worst case is ~37s, not 30s. And a `deadline-exceeded` mcp-server row does not count as registry-covered, so a registry pass that exhausts its budget still falls through to the ancestry fallback's ~12s poll — an absolute worst case of ~30s + ~7s + ~12s ≈ 49s for the newly-blocking terminal-state wait, not ~42s. Rows not reached in time report `deadline-exceeded` instead of being silently dropped. Run with `--dry-run` first — it sends no signal and is the recommended first invocation. `--reap` is wired into every `/flow-pipeline` terminal state (`MERGED`, `GATED`, `NEEDS HUMAN`, `cancelled`): the supervisor runs `flow-browser-teardown --reap --record` as a standalone step (never `&&`-chained) immediately before that terminal state's `flow-gate-summary` render.

**`--record` and the CLEANUP row.** `--record` (meaningful only alongside `--reap`; a no-op under `--dry-run`, which never writes) durably writes the reap verdict to `~/.flow/state/<slug>.json` as `state.reap` — `{at, status: "ok"|"unclean", summary, ran, problems?}` — a plain state write, not a phase transition (`updatedAt` is not bumped). `flow-gate-summary --cleanup` reads it and renders a `CLEANUP:` row in the gate-summary block: `reap ok` on a clean record, `REAP UNCLEAN` (plus a re-run hint) when the verdict recorded a leak, `REAP NOT RECORDED` when the terminal-state pipeline's own reap never ran or never recorded (e.g. a pre-this-feature pipeline, or `--record` was skipped), or `REAP NOT RECORDED (stale)` when the record on disk predates the current render's own state write. A gate-summary block with no `CLEANUP:` row at all means the site never passed `--cleanup` — distinct from `REAP NOT RECORDED`, which means `--cleanup` was passed but found nothing current to report.

`flow reap` (registered rows, plus shape-heuristic strays under `--include-strays`) is **not** the same sweep as `flow done --orphans`: `flow reap` sweeps **processes**, `flow done --orphans` sweeps stale pipeline **state files**.

`flow reap --worktrees` cleans up **worktree folders** instead: finished worktrees (the branch's PR is merged or closed, every commit is already in the PR's head on GitHub, and nothing is uncommitted) and leftover worktree folders (beside the main checkout or inside `flow-worktrees.noindex`) that hold only empty directories or caches (`node_modules`, `.vite`, `.svelte-kit`, `.flow-tmp`). It previews by default; `--yes` removes (the folder through `flow-remove-worktree`, and the branch too when the PR merged), and `--json` prints the result. A folder is kept, with the reason in plain words, when it is locked, is the copy of flow that is running, has no branch or no PR, has an open PR, has uncommitted changes, has a real `.env*` or `.claude/settings.local.json` that differs from the main checkout's, has commits that are not on GitHub, belongs to a running pipeline, has a program or Docker container using it, is under an hour old, contains the folder the command was started from, or holds files flow does not recognize; if GitHub, running programs or Docker cannot be checked (Docker hung or failing, as opposed to not installed or not running, which cannot be hiding a container), the affected folders are kept. Files git ignores inside a removed folder (installed packages, build output, scratch notes) are deleted with it. The same sweep starts by itself, detached and silent, from `flow feature create` at most once an hour; set `cleanup.worktrees` to `false` in `~/.flow/config.json` to turn that off. Each removal is logged before it runs, with its repo, branch, PR number and head commit, in `~/.flow/logs/worktree-sweep.jsonl`; the last real (non-preview) result is `~/.flow/state/worktree-sweep/last.json` (a preview never overwrites it), which `flow doctor` renders (a "never run" or over-7-days-old result is itself a warning, whether or not the automatic sweep is on).

## Process registry

`~/.flow/state/procs/<slug>.jsonl` is an append-only JSONL log of processes launched under a given pipeline slug — one JSON row per launch, each carrying `pgid`, `pid`, `startEpoch`, `slug`, `class` (`default` or `mcp-server`), `argv`, `argvTruncated` (present and `true` only when `argv` was cut to stay under the per-row byte cap — absent otherwise), `recordedAt`, `sessionPid`, and `sessionStartEpoch`. `startEpoch` is nullable: `null` means the pid's start time could not be read at record time, which the design treats as "never signal" — a row that can't prove which process it is describes is never eligible for the liveness match a future reap would require.

Launch a command through the registry with `flow-spawn --slug <slug> -- <cmd> [args...]`; it runs the command in its own process group, records one row, and passes through its stdio and exit code. Launch a verified UI app with `flow-spawn --detach --stdout <path> --stderr <path> --slug <slug> --cwd <dir> --from-envelope <verdict file>`: it reads `meta.launch` and `meta.env` from a `flow-ui-validate` verdict file, runs the launch detached via `sh -c` in its own process group (with `meta.env` merged over the inherited environment and never recorded in the row), and prints the pid. Inspect a slug's recorded rows with `flow-spawn --list <slug> [--json]`.

Three sites launch through the wrapper today, each recorded with `class: "default"`:

- `flow-pre-commit`'s verify-gate check commands (each `npm run <script>` / `actionlint` / `go` invocation)
- the backgrounded `flow-ci-wait` waiter, armed on a `flow-ci-check` (the one-shot CI/Copilot decider) `waiting` verdict (`/flow-pipeline` step 7)
- the ui-smoke pass's dev-server launch

`flow-pre-commit` only wraps when a pipeline slug resolves (`FLOW_SLUG` is set), so a consumer repo, a git hook, or a CI run is byte-identical to before — no synthetic `untracked-*.jsonl` files accumulate there. The session's chrome-devtools-mcp browser server is harness-owned and cannot be wrapped this way; it stays on the process-ancestry fallback `flow-browser-teardown` already uses.

`flow-spawn --list` reads this registry for inspection, and `flow-browser-teardown --reap --record` (see above) consumes it at every `/flow-pipeline` terminal state — no longer exercised only by hand. `flow reap` (above) is the host-wide orphan-reaping consumer of this registry; a durable record still remains available for a future bulk-teardown-of-a-pipeline's-whole-process-tree feature to consume.

## config.json reference

`~/.flow/config.json` is created by `flow install` and read at launch. The keys in use today:

| key                               | what it controls                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `modules`                         | the persisted module selection from `flow install` (see above)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `models.*`                        | per-phase model routing (see [Per-phase models](#per-phase-models)), including `models.manager` for `flow epic manage` and the epic executive                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `models.reviewLenses.*`           | per-review-lens model routing for the seven review lenses (incl. `product`, which falls back to a pinned `opus`, and `bug-detection`, which inherits the session model uncapped) plus `intent-guess`, layered above `models.review` (see [Per-phase models](#per-phase-models)); an unknown lens name or non-alias value emits a best-effort warning at create time and is ignored                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `efforts.*`                       | per-sub-agent effort routing: `planning`, `productCritic`, `scout`, `coder`, `fixApplier`, `uiDriver`, `consolidator`, `mergeResolver`, `manager`, plus a nested `efforts.reviewLenses.<lens>` (each one of `low` / `medium` / `high` / `xhigh` / `max`), resolved at each spawn above the built-in role default and below `CLAUDE_CODE_EFFORT_LEVEL` (see [Per-phase models](#per-phase-models)); needs Claude Code 2.1.292+; an invalid level, unknown key or lens, or a `review` / `implement` group key emits a best-effort warning at create time and is ignored                                                                                                                                                                                                                                                                                                                                                                            |
| `delegate.models.*`               | per-surface agy delegate-model routing (see [Delegate models](#delegate-models))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `delegate.lenses`                 | which Claude review lenses run on the Google plan (agy) instead of Claude once `delegate.models.claudeLenses` is set; a lens that fails there falls back to Claude (see [Delegate models](#delegate-models))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `delegate.timeouts.*`             | per-step agy limit for eight steps, bounded `1m`-`60m`; `flow config models` lists them (see [Delegate timeouts](#delegate-timeouts))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `update.checkFor`                 | staleness-notice behaviour; set `"off"` to silence (or export `FLOW_UPDATE_CHECK=off`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `update.autoUpgrade`              | reserved future opt-in for automatic upgrades (default off, parsed but not yet executing)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `research.discovery`              | opt-in for web-grounded discovery research on every pipeline (`flow feature create --research` forces it per run)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `research.model`                  | the agy model variant for the forced-research gather pass; unset falls through to `delegate.models.researchGather`, then the built-in default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `research.refuteModel`            | the agy model variant for the forced-research adversarial refute pass; unset falls through to `delegate.models.researchRefute`, then the built-in default — a cross-model diversity guard silently substitutes a fallback when this collides with the resolved gather model                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `research.maxCalls`               | the maximum number of agy calls the forced-research runner may spend (default `12`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `research.timeout`                | how long the forced-research runner waits for the gather/refute fan-out (default `"20m"`, bounded `1m`-`60m` like `delegate.timeouts.*`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `research.deepResearchFallback`   | whether a stalled forced-research run retries on paid Claude credits instead of the cheaper delegated path (default `true`, slower, and spends credits); strict `false` disables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `bots.copilot`                    | a bare login string, or `{ login?, globs?: { alwaysReview?, neverAlone? } }` — custom Copilot reviewer login and/or path-glob overrides layered over flow's built-in glob sets                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `bots.copilot.login`              | derived view, not settable — the effective reviewer login `bots.copilot` resolves to (default `copilot-pull-request-reviewer`); set via `bots.copilot`, not this path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `bots.copilotAutoReview`          | tri-state override for "is Copilot review configured on this repo"; unset defers to auto-detect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `bots.copilotClaimDeadlineSec`    | global override for how long flow waits for Copilot to claim a requested review before giving up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `bots.copilotSkipWait`            | boolean, default `false` — skip requesting/waiting on Copilot review entirely                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `epic.maxParallel`                | how many epic pipelines may run concurrently (default `3`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `manager.heartbeatSec`            | how often a manager's waiter checks its in-scope PRs for merges made outside flow, in seconds (default `900`, integer of at least `60`; a lower or invalid value reads as the default)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `manager.dailyBudgetUsd`          | per repo, the most the decision helper's judgment calls may spend per local day, in US dollars (default `300`, any positive number); a backstop, not a budget: reaching it refuses further decision calls for that repo for the day and sends one alert                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `manager.maxExchangesPerPause`    | the most messages the manager sends, plus decision calls made, at one pause before it escalates to you (default `5`, positive integer; an advisory judge call counts as a call, an automatic plan-check redirect counts only as the message sent, not as a call; reset when the pipeline moves past the pause, or a prompt of yours names it or answers its escalation)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `manager.maxCommitments`          | the most pipelines the manager approves or launches between your prompts that are not questions (default `30`, positive integer)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `manager.parkedAfterDays`         | a pause already older than this many days when the manager first sees it is left to you until a prompt of yours names the pipeline (default `7`, positive integer)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `source`                          | the flow checkout this install's helpers were symlinked from (written by `flow install`/`flow setup`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `launch.effort`                   | string, default the Claude Code default effort (today's behaviour when absent) — default for `flow feature create --effort`, and for `flow epic create` / `flow epic run`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `launch.autoMerge`                | boolean, default unset (today's rubric-driven behaviour when absent) — default for `flow feature create --auto-merge`/`--no-auto-merge`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `launch.waitForCopilot`           | boolean, default unset (today's auto-detect-skip behaviour when absent) — default for `flow feature create --wait-for-copilot`/`--no-wait-for-copilot`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `launch.forceResearch`            | boolean, default `false` (today's relevance-gated behaviour when absent) — default for `flow feature create --research`/`--no-research`; a DIFFERENT grain than `research.discovery` above — this one bypasses the relevance gate outright rather than opting into it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `launch.interviewMode`            | `"force"` \| `"skip"` \| unset, default unset (today's judgment-gate behaviour when absent) — default for `flow feature create --interview`/`--no-interview`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `launcher`                        | set with `flow config launcher set tmux` — makes the tmux launcher your default instead of the plain shell                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `output.lens`                     | `"pm"` (default) or `"dev"` — see [Output lens](#output-lens) below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `review.gemini`                   | opt-in for the cross-model Gemini review lens (default `false`); strict `true` enables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `review.lensGates`                | content-gates `/flow-pr-review`'s six content lenses against the changed-file set, static-analysis signals, and a diff-content check for new bare-specifier imports/requires via `flow-review-scope` (default `true`); strict `false` disables — every content lens always runs; the seventh `product` lens is gated on a product brief resolving (see Product brief below), not by this key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `review.deltaScope`               | scopes a fix-loop re-entry's review to `last-reviewed..HEAD` when the prior run was clean and the marker is an ancestor of HEAD (default `true`); strict `false` disables — every entry reviews the full PR diff                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `review.product`                  | boolean, default `true` — set `false` to skip both the plan-time product critic and the product review lens while keeping the brief committed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `review.planReviewClaudeFallback` | boolean, default `true` — set `false` to turn off the Claude Code fallback that re-runs a deep plan review's second reviewer when agy cannot serve it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `product.judge`                   | enables the advisory code-blind-reader explanation judge (`flow-explain-judge`) at the PR-body site (default `true`); strict `false` disables — every call skips with `judge-disabled`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `cleanup.worktrees`               | boolean, default `true` — whether `flow feature create` starts the automatic background cleanup of finished worktrees and leftover folders (at most once an hour); strict `false` disables it. `flow reap --worktrees` still previews and runs it by hand                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ui.critique`                     | enables the automatic design review for every UI pull request (default `true`); strict `false` disables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `playwright.installBrowsers`      | whether worktree creation downloads the Chromium build the repo's Playwright version pins when it is missing (default `true`); strict `false` disables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `power.keepAwake`                 | whether flow keeps the Mac from idle-sleeping, on mains power or battery, while a pipeline is working (default `true`); strict `false` or `FLOW_KEEP_AWAKE=0` disables. macOS only: holds one `caffeinate -i -s` process per working pipeline (PreventUserIdleSystemSleep, which also works on battery, plus PreventSystemSleep, mains only), never keeping the display awake; on battery this spends charge while a pipeline works, and closing the lid or a low battery still sleeps the Mac. Released when the pipeline pauses for you or finishes, when its Claude session exits, or once `power.keepAwakeMaxMinutes` passes with no activity (a working pipeline renews it every 15 minutes, or every quarter of the limit when that is shorter). To see whether flow is why the Mac is awake, `pmset -g assertions` lists both assertions under the holder's `caffeinate` pid, and `ps -o args= -p <pid>` shows the watched supervisor pid |
| `power.keepAwakeMaxMinutes`       | positive whole minutes, clamped to 30–1440; any other value falls back to 120 — how long a pipeline's sleep hold lasts after its last activity; a working pipeline renews it every 15 minutes (every quarter of the limit when that is shorter), so a stalled one stops holding the Mac awake 105–120 min after it stops at the default. `pmset -g assertions` shows the value as `for <minutes × 60> secs`. Renewal on activity needs a flow-launched session (`flow feature create` / `flow feature resume`); a hand-run `/flow-pipeline` session renews only on phase changes, so a phase longer than the limit can lose the hold. It bounds flow's own hold only; Claude Code's separate per-turn hold is not affected.                                                                                                                                                                                                                      |

### Playwright in the target repo

The automatic design review photographs its review targets through the target repo's own Playwright (`flow-ui-capture`); flow ships no Playwright. When the repo declares `@playwright/test` or `playwright` (or has a root `playwright.config.*`) and the Chromium build its installed version pins is missing, worktree creation installs it once with the repo's own Playwright CLI (capped at 300 s, printed and recorded as a `playwright.install` event; `playwright.installBrowsers: false` turns this off), and the merge-resolver runs `flow-playwright-ensure` after a lockfile-conflict reinstall. When the package or its browser is still missing, the verify step prints a loud warning and the PR's `## UI review` section repeats it: run `npm i -D @playwright/test && npx playwright install chromium` (or only `npx playwright install chromium` when the package is present) in the target repo. The agent relays that command and never runs it itself (flow does the install). The capture reuses each page's API responses across viewports, reloads a page once on its desktop load on a 429/503 (all waits and reloads share a 60 s budget per run), and screenshots still rate-limited are left out of the design review unless the page requested that URL 5 or more times (the app's own request storm). Without Playwright the review falls back to the chrome-devtools browser driver; with neither, the review does not run and the PR carries an unchecked `DECISION:` item naming the reason.

The five `launch.*` keys above are resolved once, at `flow feature create`
(and `flow epic create` / `flow epic run` for `launch.effort`) launch time,
onto the pipeline's `~/.flow/state/<slug>.json` — editing
`~/.flow/config.json` changes the default for the NEXT pipeline you
launch, never a pipeline already running. Run `flow config launch` to see
the value and source of each of these for your next launch; add `--slug
<name>` to see what a running pipeline started with. Run `flow config all`
to see every resolved config.json setting — models, launch defaults, and
every other key above — in one view.

Each `/flow-pr-review` run appends one JSON line to
`~/.flow/telemetry/review-lenses.jsonl` (per-lens tokens/findings,
jq-readable, no rotation in v1) — see `flow-review-telemetry`. Rows from
version 3 (PR #896) take each lens's tokens from its transcript with a
per-class breakdown and count each message's final output; older rows used a
different unit and must not be summed with them. The change is a documented
break in spend history. At the audit's price table, counting final output
moves all transcripts since 2026-09-04 from $8,692 to $9,131 (+5.0%) and lens
runs from $789.52 to $930.09 (+17.8%): $140.57, 15.1% of the actual lens
dollars, was missing. Rows from version 4 add each lens's `effort`: the
level with the most turns in the lens transcript, `null` for a delegated agy
lens or a transcript that records no effort.
Rows from version 5 add each lens's `skip_class` and a top-level
`intent_guess` record, and a missing Gemini lens now carries its real skip
reason instead of `no artifact`.

Separately, a handful of helpers append one JSON line per event to
`~/.flow/telemetry/events.jsonl` (`bin/lib/telemetry.ts`'s `recordEvent`),
covering ten event names: `delegate.call` (one per `flow-delegate`
invocation), `deliberate.call` (one per `flow-deliberate` blind
second-opinion consult — carries the call's `total_cost_usd`, the
anchor-derived `confidence`, and whether the judge's declared confidence was
demoted, plus the `effort` the consult ran at (the headless
envelope's, else the requested one); emitted on skips too, so judge spend and judge silence are both
visible — the jq recipes deriving the judge's override rate from this event,
and the kill criterion they feed, are in
[deliberation-assessment.md](deliberation-assessment.md)), `phase.transition` (one per `flow-state-update` `--phase`
write, OR per `bin/lib/phase-advance.ts` phase advance — `phase-advance.ts`
is the SOLE emitter for six phases in the implement→merge half of the
pipeline, so reading only `flow-state-update` call sites undercounts this
event), `verify.attempt` (one per `flow-pre-commit` run, scopes/verdict/
failing-check-names, the `reused_checks` count and `slept` (true when a failed
check spanned a system sleep and was re-run) only, never output
text), `run.terminal` (one per
`flow-gate-summary` render that reaches a terminal status), and
`explain.judge` (one per `flow-explain-judge` invocation; verdict/
skipReason/model/effort/cost only — NEVER the judged text), and
`exec.review` (one per decision the helper finishes, refuses or only watches —
attributes `kind` (`plan` or `interview`) and `action` (`approve`, `redirect`,
`answer`, `ask`, `escalate`, `refused`, `watched` or `no-verdict`), and numeric
`packet_chars`, `cost_usd`, `ms` and `verdict_returned`; never a pipeline name,
the plan or the charter), and `plan-review.fallback` (one per reviewer-2 Claude
Code fallback attempt in a deep plan review — carries its cost and the agy
reason it replaced), `manager.wake` (one per waiter exit that returns a wake,
including the immediate re-emit of a wake the manager has not acknowledged,
whose settle time is 0: attributes are `events` (how many), `kinds` and
`settleMs` — never a slug), and `manager.heartbeat` (one per heartbeat
check of in-scope pipelines' PRs: how many pipelines it looked at and how many
had merged out of band), `manager.send` (one per message the manager window tries to send a pipeline: `kind`, `by` (`manager` or `owner`), `allowed` and `refusal` (the refusal id, or `none`) only, never a pipeline, repo or message text), and `playwright.install` (one per worktree creation or `flow-playwright-ensure` run that installed, failed to install, or found the pinned Playwright browser missing with downloads turned off: outcome, reason, revision and durationMs only). Every event
carries the same `slug` / `pr` / `repo` / `session_id` correlation
quadruple (`resolveCorrelation` in `bin/lib/telemetry.ts`) so a reader can
reconstruct one pipeline run by filtering on any one of the four. A fifth
top-level field, `session_effort`, records the emitting agent's resolved
effort at emit time, read from `CLAUDE_EFFORT` — Claude Code's resolved level
even when flow passed no `--effort`, and a sub-agent's own level for helpers
run from a sub-agent (for example `verify.attempt` from the edit-applier)
(verified on Claude Code 2.1.319); `null` when absent. It samples effort only
at helper calls, so the attribution row stays the authoritative per-turn
source. The value is recorded verbatim (any non-empty string of at most 16
characters), so a level a newer Claude Code adds is not dropped, and the event
schema stays version 1 (additive, nullable). The log
rotates by whole-slug-block compaction — `bin/lib/telemetry-rotate.ts`
drops the oldest complete slug's lines once the file exceeds 32 MiB, and
separately drops any slug block whose newest line is older than 180 days,
but only as part of a compaction pass triggered by the 32 MiB size check —
the age prune never fires on its own on a file that stays under the size
cap, however old its lines get. Neither prune ever truncates a slug's
block mid-way. No agent-authored telemetry emission surface exists: every
event is emitted by a helper at an existing chokepoint, and a signal an
agent would otherwise have to remember to emit is instead DERIVED from an
event a helper already writes.

Each terminal `flow-gate-summary` render (merged, gated, needs-human,
cancelled) also appends one row to `~/.flow/telemetry/run-attribution.jsonl`
(`bin/lib/run-attribution-record.ts`; no rotation in v1). It is derived from
Claude Code's own session and sub-agent transcripts, so it records what
actually ran: every supervisor session and every sub-agent spawn with its
model, ordered model+effort runs (a mid-session `/effort` or `/model` switch
shows as a new run), turns, tokens and list-price cost (priced turn by turn at
each turn's own model; `cost_usd: null` for an unpriced model), a
`totals.by_model_effort` rollup, and the pipeline's `delegate.call` /
`deliberate.call` / `explain.judge` events as `delegated[]` (a headless call
carries its recorded `total_cost_usd`; agy delegate calls spend subscription
quota and stay `null`). An effort a transcript does not record is `"unknown"`,
never a guess; `totals.unattributed_effort_turns` counts them. The latest row
per slug wins, and a later render merges with the prior row by session id so
sessions Claude Code has since pruned are kept. `sessions[].session_id` is
also the join key to `events.jsonl`: it recovers events logged with a null
`slug` after a `/clear` (the slug rides in `attrs.unmatched_slug`; a leaked foreign session
carrying the slug is counted too, until a follow-up can tell them apart).
`flow ls --cost` uses the same collector and falls back to the row once the
session logs are pruned. Its totals therefore changed: sub-agent spend,
post-`/clear` sessions and current-model prices (the table in
`bin/lib/cost-pricing.ts`, 1-hour cache writes at their own rate) are now
counted, so a figure noted before this change is not comparable. `state.json`'s
`effort` is unchanged: it is what flow passed at launch, not what ran.

Worked `jq` one-liners:

```sh
# Reconstruct one pipeline run's full event timeline.
jq -c 'select(.slug == "csv-export")' ~/.flow/telemetry/events.jsonl

# Derive the plan-review redirect count (a LOWER BOUND on total revision
# passes — the step-3 auto-bundle pass re-enters `planning` without ever
# writing `plan-pending-review`, so it never emits the phase.transition
# this counts).
jq -c 'select(.event == "phase.transition" and .attrs.from == "plan-pending-review" and .attrs.to == "planning")' \
  ~/.flow/telemetry/events.jsonl | wc -l

# How often a manager's waiter woke the session each day, and why.
jq -r 'select(.event == "manager.wake") | [.ts[0:10], (.attrs.kinds | join("+"))] | @tsv' \
  ~/.flow/telemetry/events.jsonl | sort | uniq -c

# Heartbeat checks that found a pipeline merged outside flow.
jq -c 'select(.event == "manager.heartbeat" and .attrs.mergedOutOfBand > 0)' \
  ~/.flow/telemetry/events.jsonl

# Which model ran at which effort for one pipeline (latest row wins).
jq -c 'select(.slug == "<slug>") | .totals.by_model_effort' \
  ~/.flow/telemetry/run-attribution.jsonl | tail -1

# A crashed run never reaches a terminal render, so it leaves no attribution
# row — read its per-event effort trail instead. The `unmatched_slug` arm keeps
# events written after a `/clear` (stored with a null slug).
jq -c 'select(.slug == "<slug>" or .attrs.unmatched_slug == "<slug>")
  | [.ts, .event, .session_id, .session_effort]' \
  ~/.flow/telemetry/events.jsonl
```

**Unwired pause sites.** `flow-explain-judge` is wired into exactly one
site today (the PR-body `## Why`/`## User-facing changes` pair at Step 5's
PR-open block). Five other candidate sites stay deliberately unwired
pending a recorded ablation delta: the step-3 plan-summary TLDR block, and
the AWAITING APPROVAL / GATED / MERGED / NEEDS HUMAN TLDR-and-WHY strings,
plus the `triaged-no-change` answer written via `flow-state-update
--answer-stdin`. Wiring any of them is gated on recording that delta first:

```sh
bun bin/flow-eval.ts run --suite pm-explanation-quality --ablation with-without --out .flow-tmp/eval
```

The plain shell stays the default launcher unless you opt in: per run with `flow feature create --tmux "<desc>"`, or globally with `flow config launcher set tmux`.

## Clickable output

flow renders absolute file paths, PR URLs, and issue URLs as real click
targets — an OSC 8 hyperlink on a terminal, a markdown link in assistant
prose — via `bin/lib/link.ts`, rather than a bare string you have to
hand-copy.

**tmux users:** tmux strips OSC 8 hyperlink sequences by default, so a
rendered link shows as plain text (or stray escape bytes) inside a tmux
pane unless you opt in:

```sh
set -as terminal-features ",*:hyperlinks"
```

**Opting out:** set `FLOW_NO_HYPERLINKS` (any value) to disable
hyperlink rendering and fall back to bare text — `NO_COLOR` already
suppresses it too, since a no-color terminal is usually also one without
hyperlink support. Machine-read output (the `flow-gate-summary`
sentinels, `flow-open-pr`'s bare-URL stdout, `flow-create-issue`'s JSON)
is never linkified regardless of either setting.

## Output lens

`output.lens` (`bin/lib/output-lens.ts`) controls how much detail flow's
terminal blocks and PR-facing renders show. `pm` (the default) hides
phase timings, the full review narrative, `rejected:` / `anti-patterns:`
reasoning, and the `## Foreclosed Paths` prose behind `<details>` or the
`dev` lens, leaving
only the six-slot decision surface (`pause-output-contract.md`). `dev`
widens the same helper renders back toward today's fuller shape — the
pause-block _slot set_ is identical under both lenses, but per-render-site
detail (e.g. which rows are populated) can still diverge between lenses;
it is not a guaranteed byte-for-byte restoration of every render.
Absent key is silent `pm`; a wrong-typed or unknown value warns on
stderr and falls back to `pm`. Set it with:

```sh
jq '.output.lens = "dev"' ~/.flow/config.json > /tmp/flow-config.json && mv /tmp/flow-config.json ~/.flow/config.json
```

Per-helper `--lens pm|dev` always wins over the config value. In chat,
saying "give me the technical version" expands one reply to the `dev`
shape without touching config.

## Product brief

`~/.flow/product.md` is the **user-level** product brief — a short markdown
statement of what you optimize for, applied to every repo you own. A repo's
own `.flow/product.md` wins over it; with neither present, flow behaves
exactly as it does without a brief.

It is not a `config.json` key: precedence is fixed at repo-then-user, and
there is no override. Read it with:

```sh
flow-product-brief
```

which prints one JSON line — `{"found":true,"scope":"repo"|"user",
"path":"<abs>","text":"<contents>"}` or `{"found":false}` — and always exits 0. `scope` tells you which of the two files answered. The full field
vocabulary and the conventions for writing one are in
`templates/references/delegation.md` ("Product brief") and
`references/consumer-repo-contract.md` ("Product brief").

`flow install` seeds `~/.flow/product.md` from
`templates/product.md.template` when no user-level brief exists, so a fresh
install resolves a working brief in every repo. The seed only ever happens
when the file is absent and never overwrites an edited one; deleting the
file re-seeds it on the next install. The one exception is the
`## Deciding on my behalf` section below: an existing brief that lacks it
gets that section appended once by `flow install`. The supported way to turn the product
critic and the product review lens off while keeping a brief is
`"review": { "product": false }`.

**No secrets, ever.** A resolved brief's full text is quoted verbatim into
the cross-model plan-review prompt and sent to the external provider — and
the user-level file applies to every repo you run flow in, with no
per-repo opt-out. Keep it to standing priorities and vocabulary.

## Decision helper

`flow-exec-review decide --kind plan|interview --slug <slug>` judges one
pipeline pause as your product's chief executive would, and prepares a reply
for it. The repo's manager window runs it once per pause and sends exactly
the message it prepares, never text of its own (see
[Manager](#manager)). The window reads a prepared message with
`flow-manager-ctl outbox`, and the send guard allows a send only when the text
matches a logged decision; a pipeline accepts it only through
`flow-manager-msg check`.

**Three steps.**

1. **Prepare** (`decide`) refuses before any spend when a check below fails;
   otherwise it writes the decision's folder and packet, starts the judge in the
   background and returns at once. It never waits for the judge or for you. At
   most four judgments run at the same time; the rest wait in a queue. The
   start rule, the daily limit and the start itself are checked together under
   one lock per repo, so two starters at once cannot pass either limit. The
   daily limit lets a call start only while today's spend plus $3 for it, for
   every running judgment and for every one earlier in the queue, plus each
   finished one not yet recorded at its recorded cost ($3 when none is
   recorded), stays within the limit, so with room for one more call the
   earliest queued judgment always starts. A queued judgment is refused as
   `budget-reached`, with a budget alert, once today's actual spend leaves no
   room for one more call. The check at `decide` counts only today's spend
   plus the arriving call: a judgment that fits waits queued behind the running
   ones instead of being refused. Every `decide` also starts
   any queued judgment that can now start, and so does a start that fails, so a
   judgment is never left waiting with nothing running. A start that fails in
   three queue passes in a row is escalated to you with its error; a pass that
   does not fail starts the count over. Two judgments run in
   turn only when their plans share a file. A queued judgment is dropped without
   a call, and logged as refused with `pause-changed`, when its turn comes and
   the pipeline has left that pause or its plan or questions changed while it
   waited; the next `decide` judges the current version, including a `decide`
   that finds a waiting judgment of the old version, which it drops itself. A
   judgment whose preparation was interrupted (the `decide` that began it died
   before finishing) is dropped as soon as the process preparing it is gone
   (after 30 minutes when that process still seems alive) and logged as refused
   with `prepare-interrupted`, with nothing judged or spent, so it no longer
   holds up plans that share its files; the next `decide` starts a fresh one. A
   pipeline state file caught mid-write makes the pass skip that judgment
   instead of refusing it; the next pass tries again. One still unreadable two
   minutes after its last save, or deleted, is refused so it cannot hold up
   other judgments.
   When the repo's manager is in watch mode (`flow manage --watch`), Prepare builds the packet and logs it as `watched` without any model call.
2. **Judge** (`flow-exec-review judge`, started by Prepare, never typed by hand)
   is one `flow-claude-headless` call with read-only tools (Read, Grep, Glob),
   capped at $3, that reads `references/executive-review.md` and the packet. It
   is never retried: a call that returns no usable verdict is escalated to you.
3. **Finish** (`finish`, run by the judge when it ends) checks the verdict
   against fixed rules, writes the message or the escalation, adds one line to
   the manager log and sends one `exec.review` event. An approve stands only at
   high confidence, on a door you can undo, with no one-way action named, with
   evidence that points at a file that exists and every settle item settled;
   otherwise it becomes an escalation. A judge that names an error it cannot
   fix clearly and reversibly is also escalated, and so is any verdict whose
   plan or questions changed during the call: no message is prepared for a
   version the judge did not see. A call ended by hand while it was running
   still has its cost counted once, when it returns; until then it does not
   count toward the daily limit, so each judgment you end by hand mid-call can
   take the day up to $3 past it. A judgment whose process is gone ends with no
   verdict; one whose process is still alive is left to the call's own time
   limit and ended only after three times that limit, when the process is no
   longer the judge (its number was reused) or is hung; one left half-finished after its
   verdict landed is concluded by the next Prepare or Finish.

**Where a decision is kept.** `~/.flow/manager/<repo>/decisions/<decision id>/`
holds `packet.md` (what the judge read), `verdict.json` (its raw answer),
`judge.json` (exit status, cost, time and whether a verdict came back),
`message.md` or `escalation.md` (what would be sent, or why it is yours), and
`siblings/` (copies of the sibling pipelines' plans taken when the packet was
built, so the record shows what the judge could see).

**Checks that refuse before any spend.** The pipeline must be stopped at a plan
or a question of the kind asked about. A plan must also pass six checks of its
own, and every one of them runs, so one escalation lists every failure at once:
the outside-model review ran, covered the plan and is not older than it; the file
and line references resolve; the plan's own checker finds no gaps; no open
question only you can settle; the plan matches your request; no step runs
something that cannot be undone. Separately, the limits: a pause that was already
older than `manager.parkedAfterDays` when the helper first saw it is yours until
you name the pipeline; `manager.maxExchangesPerPause` and `manager.maxCommitments`
(below); and `manager.dailyBudgetUsd`. A missing or over-long charter refuses too.

The escalation is fixed text, written by code and never by a model. Its first
three lines carry the pipeline's slug, what failed and the default reply; then
each failed check gets a title, what it means, the plan's own words and the
replies you can give at that pause. A default is always one of those replies and
never contains a `?`. When every failed check is one the pipeline can fix itself
(its outside review, its file citations, its plan checker, a missing
recommendation or vetting verdict, an unreadable plan file), Prepare writes one prepared redirect naming
every fix instead (no judge call, nothing spent) and the manager window tells
you in one line. That automatic redirect is capped at one per pipeline and pause
between your replies; a question of yours does not count as a reply. A second
failure escalates and says it was already sent back once. A review that cannot
run (no outside model installed) or cannot run right now (model quota) always
escalates. When the only failures are ones you must rule on (the plan recommends
a scope change, a defer or a reject, or its own vetting verdict is push back),
the judge still runs once as advice: its read is added to the escalation, never
sent to the pipeline, and it counts as one exchange at the pause. When the
budget or the commitment limit stops it, you get the fixed text plus one line
saying the judge could not run. Every refusal is logged with the check that
stopped it; a refusal from the plan's own checks also writes `escalation.md`.

**One-way screens.** A task contract, acceptance command or test step that runs
a one-way action (production, a shared database, a destructive migration, spend)
stops a plan: it is refused as `one-way-action`. The same words in prose are
only logged. A plan task that touches infrastructure or workflow paths is
logged at the pause too, and never stops it; migration paths are not matched
at plan time, because they are judged by the lines a change adds.

**The settings** (all under `manager` in `~/.flow/config.json`; see the key
table):

| Key                            | Default | What it limits                                                                         |
| ------------------------------ | ------- | -------------------------------------------------------------------------------------- |
| `manager.dailyBudgetUsd`       | `300`   | Dollars the judge calls may spend per repo per local day                               |
| `manager.maxExchangesPerPause` | `5`     | Messages the manager sends, plus decision calls made, at one pause before it escalates |
| `manager.maxCommitments`       | `30`    | Pipelines the manager approves or launches between your prompts that are not questions |
| `manager.parkedAfterDays`      | `7`     | A pause already older than this when the helper first sees it is left to you           |

The daily limit is per repo and is a backstop against a runaway, not a budget.
It does not cover the orchestrator window's own turns: those are not decision
calls, so they fall outside it and outside every other limit here.
`manager.maxCommitments` counts the pipelines the manager's window has
launched or approved since your last prompt that was not a question.
`manager.maxExchangesPerPause` counts the messages it sends at one pause plus
the decision calls made there: a sixth call at one pause refuses until you name
the pipeline, answer its escalation, or the pipeline moves past the pause.

**The charter.** The `## Deciding on my behalf` section of your **user-level**
`~/.flow/product.md` is how you write down how you decide: ten points, the
hard rules (never merge on its own instruction, never override a gated
verdict, never touch production or shared resources, never type into a
pipeline's window), and a `### Standing corrections` list. `flow install`
appends the section once to a brief that lacks it and records
`~/.flow/state/charter-seeded`, so a section you delete stays deleted. The
executive always reads this section from the user-level file, even in a repo
that has its own `.flow/product.md`, and `flow-product-brief` strips it from
what product reviewers receive. The section must stay under 8000 characters;
a missing or over-long section makes every decision refuse. Add a correction with
`flow-exec-review charter --add "<line>" [--decision <id>]`.

**The grant.** `flow grant <scope> --autonomy high` writes one entry per scope
to `~/.flow/manager/grants.json`; `--autonomy off` withdraws it. A scope is
`pipeline:<slug>`, `epic:<slug>` or `repo:<name>` (the widest is one repo; there
is no `all`). `--expires <n>h|d|w` makes the grant lapse, and `--delegate-ui`
adds the `subjective` class (`high` only; recorded but inactive: delegated
UI sign-off is parked, so UI taste items stay with the owner). When several live grants cover a
pipeline, the most specific one (pipeline over epic over repo) names the
reported scope and expiry, while the allowed classes are the union of every
live covering grant. An `epic:` grant also logs the already-merged features as
a baseline. `flow grant --list` prints live grants, then expired
ones. `flow epic grant <epic> ...` is an alias for `flow grant epic:<epic> ...`.
The grant no longer starts an executive review, forces no cross-model plan
review and relays no answers: whether a plan gets a cross-model review follows
the repo's manager coverage (`flow-manager-msg covered`), and the
manager carries your typed answers with `owner-reply`. The command and its
entries stay until `f3-retire-rulings` removes them. `flow grant <scope> --relay`
writes a grant with only the `relay` class; `--autonomy high` implies `relay`. `high` and `--relay` work only from a plain terminal
outside any Claude session (they exit 2 and write nothing under a non-TTY stdin
or `CLAUDECODE`); `off` and `--list` work anywhere. The grant has no model or effort flag: the model comes from the
manager/executive model source described under
[Per-phase models](#per-phase-models).

**The manager.** It runs `flow-exec-review decide --kind plan|interview`
once for each pause in its scope, at up to $3 a call, and sends only the message
that decision prepared. See [Manager](#manager).

Every decision is a line in the repo's own log, `~/.flow/manager/<repo>/log.jsonl`,
next to its `decisions/` folders. `flow-manager-prune` does not touch that log
or those folders yet: it rolls up only the shared `~/.flow/manager/log.jsonl`
the sequencer writes to, and rewrites `~/.flow/manager/status.md`.

## Desktop notices

With `FLOW_NOTIFY=1`, a pipeline's own phase write announces each pause that waits on you once (plan approval, interview, clarification, a requested checkpoint clear, a no-change triage), with a desktop notice, even when no manager or epic sequencer is watching. It reads `FLOW_NOTIFY` from the pipeline's own environment (the same opt-in its end-of-run notices read), and `flow feature create` forwards it into the pipeline window, so a value set only for `flow manage` does not turn it on. Export it in the shell that runs `flow feature create`; `flow ls` prints a reminder when pipelines are waiting and it is off. `flow ls --waits` reports the time spent waiting in each pause.

## Manager

`flow manage ["<what to cover>"] [--repo <name>] [--watch] [--scope <scope>]... [--model <alias>] [--effort <level>] [--heartbeat <dur>] [--stop-when-idle]` opens one tmux window per repo, named `manager-<repo>` (tmux only), running a long-lived Claude session in that repo's main checkout with `FLOW_MANAGER=1` and `FLOW_MANAGER_REPO=<repo>`; `flow manage --repo <name> --stop` closes it (and an old global window named `manager`), and `flow attach manager-<repo>` goes to it. The repo is the one you are in, else `--repo <name>`, else the one repo your words name; with none of those it lists the repos it knows and exits 2. Its model and effort resolve like the epic manager's (flag, then `models.manager` / `efforts.manager`, then opus/high), and the `/flow-manage` skill runs it. It spawns no sub-agents, never merges, never ticks a Test Step, and reaches a pipeline only by `SendMessage`, which `flow-manager-send-guard` allows only for text a logged decision prepared.

**Drive and watch.** It drives by default: it runs `flow-exec-review decide` once per pause and sends each prepared message, within the limits below, and prints those ceilings on the first start. `--watch` starts it (or switches a running one) to watching only: it sends a note at most. Run `flow manage` again to change the words, the mode or the scope; that never opens a second window. Only you can switch a watching window back to drive or widen its scope: from a plain terminal with `flow manage`, or by typing it in the manager's window. A question typed in that window ("what's waiting?") does not count as saying so: the window needs a line that is not a question since its last wake (the same rule that keeps a question from resetting the commitment count), and refuses `mode drive` or a wider scope until it has one.

**Starting it.** `flow manage` waits up to 90s for the manager to check in, then prints `manager for <repo> started (<mode>)`. If Claude Code asks whether you trust the repo's checkout, or to add `~/.flow/claude-home`, `flow manage` names the question and exits 2; answer it in the window (`flow attach manager-<repo>`). If Claude Code asks to add `~/.flow/claude-home`, press ↓ to "Yes, add it", then Enter; trust `~/.flow/claude-home` once (`cd ~/.flow/claude-home && claude`, choose "Yes, I trust this folder", then `/exit`) so it stops. See [launch-reliability.md](launch-reliability.md) for the trust and folder questions. The other non-zero outcomes are: not checked in after 90s (it may still be starting — re-run `flow manage` to check, press Enter if `/flow-manage` sits in the input box, or close it with `flow manage --stop`); `claude` exited before checking in; and re-running while a never-started window is open (exit 2, "has not started yet").

**What it covers.** The default scope is `repo:<name>`; there is no `all`. `--scope` takes `pipeline:<slug>`, `epic:<slug>` or `repo:<name>` and covers this repo's pipelines only. A launch that carries `--scope` replaces the saved scope and a bare launch keeps it. `repo:` and `epic:` entries cover pipelines launched later; an entry naming a pipeline covers only that one. An out-of-scope pipeline never wakes the manager and never appears in its waiter output. Focus notes weigh what to do inside the scope and never widen it.

**Options.** `--stop-when-idle` stops the manager once every in-scope pipeline waits on you or has finished; an empty scope never counts as idle. `--heartbeat` (default `manager.heartbeatSec`, 900, at least 60) sets how often the waiter checks in-scope PRs for merges made outside flow. With `FLOW_NOTIFY=1` (macOS) it also sends a desktop notice when an in-scope pipeline needs you and once when a limit or the daily budget stops it.

**The keys and what resets each count.** The `manager.*` keys live in `~/.flow/config.json`, next to the model and effort keys:

| Key                                 | Default    | What it limits                                                                                                                                                                                                                                                                                                   |
| ----------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manager.maxExchangesPerPause`      | `5`        | Messages sent plus decision calls made at one pause (an advisory judge call counts as a call; an automatic plan-check redirect counts only as the message sent, not as a call); resets when the pipeline moves past the pause, or a prompt of yours names the pipeline or answers its escalation                 |
| `manager.maxCommitments`            | `30`       | Pipelines launched or approved since your last prompt that is not a question; resets on any prompt of yours typed in the manager's window that is not a question (it has no question mark and its first word is not one of what, why, how, which, who, when, where, is, are, did, does, can, show, status, list) |
| `manager.dailyBudgetUsd`            | `300`      | Per repo, a backstop on the day's decision-call spend; reaching it stops decisions until tomorrow                                                                                                                                                                                                                |
| `manager.parkedAfterDays`           | `7`        | A pause already older than this when first seen is left to you until a prompt of yours names the pipeline                                                                                                                                                                                                        |
| `models.manager`, `efforts.manager` | opus, high | The manager window's model and effort, and the decision call's                                                                                                                                                                                                                                                   |

Four named constants are not keys: the median run cost (46.42 dollars, which turns the commitment ceiling into the dollar figure the first start prints), the per-call limit (3 dollars), judgments at the same time (4) and the packet size (90,000 characters). When a count or the budget is reached the helper tells you once with a notification, and the window keeps waking and tracking without acting.

**Not a decision call.** The window's own turns are not decision calls, so they fall outside the daily budget and every other limit above. To read what they cost, use the method in [token-spend-analysis.md](token-spend-analysis.md).

**Sends.** A send is logged when the guard allows it, before delivery, so a message that never arrives still counts as sent. `flow-manager-ctl outbox` lists a sent message with no reply after 15 minutes, and `flow-manager-ctl status` prints the status table with the limits line first and each pipeline's run cost. A pipeline accepts a message only through `flow-manager-msg check` (see `skills/pipeline/flow-pipeline/references/manager-messages.md`), and `flow-manager-msg covered` tells the plan step whether this repo's manager is driving it.

**Files** under `~/.flow/manager/<repo>/`, one home per repo:

| File                                                    | What it holds                                                                                                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scope.json`                                            | scope entries, a per-entry `origins` map (`flag` / `words`) and `focus` notes; written by `flow manage` and `flow-manager-ctl scope`                       |
| `manager.json`                                          | the live manager's launch record (window, mode, model, heartbeat, `--stop-when-idle`); present while it runs                                               |
| `waiter.json`, `waiter-seen.json`, `waiter-cursor.json` | the waiter's pid and last-alive time; the last phase seen per pipeline; how far it has read the log and the reply threads, so only changes wake the window |
| `wake.json`                                             | events the window has not acknowledged; cleared by `flow-manager-ctl ack`, re-emitted by a fresh waiter after a crash or `/clear`                          |
| `log.jsonl`, `decisions/`                               | the decision log, and one folder per decision holding its packet, verdict and the prepared `message.md` or `escalation.md`                                 |
| `threads/`                                              | each pipeline's replies to the window, one file per pause                                                                                                  |
| `standing.jsonl`                                        | the standing instructions, holds and escalations the window recorded from your words; printed back, word for word, after a `/clear`                        |
| `owner-words.jsonl`                                     | prompts you typed in the manager window (never a peer message or a flow seed), appended only by its `UserPromptSubmit` hook                                |
| `status.md`                                             | the pipeline table, owner-needed first                                                                                                                     |

The window cannot read the decision folders with its shell (they are denied to it and sit outside its working folders), so `flow-manager-ctl outbox` prints a prepared message for it, byte for byte. Nothing prunes these homes yet: `flow-manager-prune` needs a retention decision first (issue #1114).

A pipeline's last pause block is saved by its Stop hook to `~/.flow/state/checkpoints/<slug>/last-pause.json`, so the manager shows it without reading a transcript.

## Delegate models

`delegate.models.<surface>` (`bin/lib/delegate-models.ts`) routes the agy
(Google AI Ultra, via `flow-delegate`) model used by each cross-model
delegate surface — distinct from `models.*` above, which routes the
**Claude Code** model for pipeline phases. Value grammar: an agy variant
**display-name** string, e.g. `"Gemini 4 Carbon (Medium)"` (the form
`flow-delegate` accepts on `--model`, not the slug form `agy models`
emits). For the six Gemini steps, defaults come from the smoke record
[Carbon 4 smoke, 2026-11](eval/carbon-4-smoke-2026-11.md): steps whose
smoke passed (intent guess, research gather, blind survey, plan reviewer 1)
default to Carbon (Medium). The Gemini review lens (High) and its
refused-review re-run (Medium) kept Argon until `agy models` stopped offering
it; the [2026-12-06 addendum](eval/carbon-4-smoke-2026-11.md) moved them to
Carbon on that withdrawal. The Claude-held steps keep their structural
defaults. Google-plan effort is the tier in the model name (`(High)`,
`(Medium)`), not a separate setting. Absent key = today's default for that surface; a present but
wrong-typed value warns on stderr and falls back to the default; never
throws.

| surface                  | what it drives                                                                                                                                                                            | default today                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `intentGuess`            | `/flow-pr-review` cross-model intent guess                                                                                                                                                | `Gemini 4 Carbon (Medium)`   |
| `reviewLens`             | `/flow-pr-review` Gemini review lens                                                                                                                                                      | `Gemini 4 Carbon (High)`     |
| `lensReroute`            | `/flow-pr-review` Gemini re-run of a Claude review lens the content filter refused; a Claude value is ignored with a warning and the default is used                                      | `Gemini 4 Carbon (Medium)`   |
| `researchGather`         | forced-research gather pass                                                                                                                                                               | `Gemini 4 Carbon (Medium)`   |
| `researchRefute`         | forced-research adversarial refute pass                                                                                                                                                   | `Claude Opus 5.5 (Medium)`   |
| `researchRefuteFallback` | forced-research fact-check fallback: second refute voter, and the stand-in refuter when `researchRefute` equals `researchGather`                                                          | `Claude Sonnet 5.5 (Medium)` |
| `planReview`             | `/flow-pipeline` step 3 plan review, reviewer 1                                                                                                                                           | `Gemini 4 Carbon (Medium)`   |
| `planReviewSecond`       | `/flow-pipeline` step 3 plan review, deep-tier reviewer 2; falls back to Claude Code (`opus`, high effort) when agy cannot serve it                                                       | `Claude Opus 5.5 (High)`     |
| `blindSurvey`            | `/flow-pipeline` step 3 blind method survey, judge A                                                                                                                                      | `Gemini 4 Carbon (Medium)`   |
| `blindSurveySecond`      | `/flow-pipeline` step 3 blind method survey, judge B; when equal to `blindSurvey` the helper falls back to the other pinned default and warns                                             | `Claude Opus 5.5 (High)`     |
| `scout`                  | `/flow-new-feature` Step 1b scout: tried first on agy when set, with the Claude Task scout as the fallback; `null` keeps the Claude Task scout only                                       | `null` (delegation off)      |
| `claudeLenses`           | `/flow-pr-review` Claude review lenses run on agy instead of a Task agent (only the lenses in `delegate.lenses`; a failed lens falls back to the Task agent); `null` turns delegation off | `null` (delegation off)      |

**Namespace disambiguation — `models.scout` vs `delegate.models.scout`:**
these two keys share the `scout` suffix but mean opposite things and use
disjoint value grammars. `models.scout` (see [Per-phase
models](#per-phase-models)) is a **Claude Code model alias**
(`opus`/`haiku`/`sonnet`/`fable`) for the Step-1b scout **Task subagent**,
and it IS wired. `delegate.models.scout` is an **agy variant display-name
string**: when set, `flow-agy-scout` tries the scout on that agy variant
first (Google AI Ultra quota), and the Claude Task subagent runs as the
fallback whenever the agy run does not return a complete report, while
the Google plan is cooling down (see `delegate.lenses` below), or when the
key is `null` (the default). Setting one has no effect on the other.

**`delegate.lenses`** lists which review lenses run on agy instead of
Claude once `delegate.models.claudeLenses` names a variant: an array of
lens names from `bug-detection`, `security`, `pattern-consistency`,
`performance`, `supply-chain`, `test-coverage`, `product`. Unknown entries
(including `intent-guess`, which is never delegated) warn once and are
dropped; a wrong-typed value warns once and falls back to the default (no
lens delegated). A delegated lens that returns an unusable result — or any
lens while the Google plan is cooling down — runs as a Claude Task agent
instead, so no lens is ever dropped. The cooldown is armed when every
Google-plan lens run of an earlier review failed for a quota, rate-limit,
timeout, or empty or unknown reason, or when a delegated scout run hit a
quota or rate limit. A content-filter refusal (the model
declined to review the change) never arms it, unless a sibling lens hit a real
quota or rate limit in the same review.

Recommended only for `bug-detection` for now: in the October 2026 recall
check the Ultra plan's Claude allowance ran out after about 23 Opus-High
lens runs in one five-hour window, and a lens that fails there waits for
the whole delegated wave before its Claude run starts, up to 8 minutes.
That limits bursts of reviews, not obviously monthly volume. The other
lenses and the scout are unmeasured. See [the recall
record](eval/agy-delegation-recall-2026-10.md).

## Delegate timeouts

`delegate.timeouts.<surface>` (`bin/lib/delegate-timeouts.ts`) sets the
`--print-timeout` godur string `flow-delegate` passes to each
cross-model delegate call — distinct from `delegate.models.*` above, which
routes the _model_, not the _timeout budget_, for these same surfaces.
Value grammar: a Go-duration string, one or more `<number><unit>` pairs
where unit is `ns`/`us`/`µs`/`ms`/`s`/`m`/`h` (e.g. `"8m"`, `"90s"`,
`"2m30s"`). Absent key = today's default for that surface; a present but
malformed/wrong-typed value warns and falls back to the default; never
throws. Eight keys exist, from `delegate.timeouts.reviewLens` to
`delegate.timeouts.blindSurveySecond` and `delegate.timeouts.lensReroute`.
`flow config models` shows each step's limit, where it came from and
when its waiter gives up.

| surface             | what it drives                                                                          | default |
| ------------------- | --------------------------------------------------------------------------------------- | ------- |
| `reviewLens`        | `/flow-pr-review` Gemini review lens                                                    | `20m`   |
| `intentGuess`       | `/flow-pr-review` cross-model intent guess                                              | `10m`   |
| `planReview`        | plan reviewer 1 (also the epic design review)                                           | `15m`   |
| `planReviewSecond`  | plan reviewer 2                                                                         | `15m`   |
| `blindSurvey`       | method-survey judge A                                                                   | `10m`   |
| `blindSurveySecond` | method-survey judge B                                                                   | `6m`    |
| `claudeLenses`      | each delegated Claude review lens                                                       | `8m`    |
| `lensReroute`       | the Gemini re-run of a review Claude refused, and the re-run after a safety-filter stop | `20m`   |

`research.timeout` (default `20m`) is the same kind of limit for the
forced-research runner and follows the same bounds.

**1-minute to 60-minute bound.** A value outside `1m`-`60m` is clamped to the
nearest bound with one warning, so a typo like `"200m"` cannot hold a
pipeline for hours. The review lens and the intent guess run in the
background under `flow-review-bg`, whose watchdog gives up at the limit plus
7 minutes (lens) or 5 minutes (guess). The plan review records its limits
when it starts, so `--check` gives up at the recorded limits plus 5 minutes
even if the config changes mid-run. The survey helper and the research
runner write their resolved limits and give-up to `<artifact>.limits.json`,
which the supervisor's wait reads, so a clamped or invalid configured value
never leaves the waiter computing from the raw config. The delegated-lens
wave (and the safeguards retry) runs as one 60-minute background call whose
budget is the `claudeLenses` limit plus the `lensReroute` limit plus 100 s of
slack, capped at 58 minutes.

The defaults are sized per step from production telemetry: each keeps its
earlier value unless a recorded successful call would be cut by it. Only the
review lens (10m to 20m; Carbon High slowest 882 s) and the refused-review
re-run (a fixed 8m to 20m; Carbon Medium review-shaped slowest 1127 s)
rose; see the [2026-12-06 addendum](eval/carbon-4-smoke-2026-11.md). The
sizing rule is in
[`eval/argon-latency-probe/README.md`](eval/argon-latency-probe/README.md);
the 60-minute bound amends that rule's 20-minute cap. The delegated scout's
8-minute limit and the Gemini lens's 2-minute diff-only retry stay fixed.

`flow-review-bg start` (with `--config <file>`, or the default
`~/.flow/config.json` without it) makes the watchdog and both helpers read
`review.gemini`, `delegate.timeouts.*` and `delegate.models.*` from one frozen
copy of that file taken on every start, so a shorter limit there — or an edit to the
file mid-run — can never let the watchdog give up on a check still inside its
own limit. A `--config` outside the worktree (other than the default
`~/.flow/config.json`) is refused at start: both checks skip as
`gemini-config-untrusted`.

## tmux status-bar bindings (opt-in)

flow's `@flow-repo` / `@flow-phase` / `@flow-phase-short` / `@flow-epic` /
`@flow-pr` / `@flow-attn` tmux window options are publish-only mirrors — flow writes them
on its own windows, but no flow code reads them back; the only user is your
own tmux status-bar format. Bind them yourself, e.g.:

```sh
set -g window-status-format '#{@flow-repo} #{@flow-phase-short}'
```

`@flow-pr` carries the pipeline's PR number as bare digits (no leading
`#`), and is empty until the pipeline has opened a PR.

`@flow-phase-short` is close-aware at finished feature windows: `merged?`
or `cancel?` means the window still holds undecided items, and plain
`merged` / `cancel` means nothing is open (a clean window is safe for
`flow done`). `@flow-phase-short` is display text only: a `?` also appears on
some self-running waits such as `ci?`, and is absent on some windows that need
you such as `gated`, `human` and `no-chg`. Style windows by `@flow-attn`
instead. The values are plain ASCII and fit the
7-column badge slot, so they render as text in a status bar or tree with no
config change. The badge exists only under the tmux launcher; on the plain
launcher the turn-end hook line and `flow ls`'s `CLOSE?` column carry the
same verdict.

`@flow-attn` is a closed three-value attention tier flow publishes beside the
phase badge. Match it with `==`, for example `#{==:#{@flow-attn},needs}`:

| Value   | Meaning                                                                                                                |
| ------- | ---------------------------------------------------------------------------------------------------------------------- |
| `needs` | The pipeline needs you: a plan or question to answer, a PR to sign off, a stalled run, or undecided items after merge. |
| `close` | Finished with nothing open; safe for `flow done`.                                                                      |
| `run`   | Not known to need you: running, or crashed (`flow ls` shows `(crashed)`).                                              |

| Window kind                    | Tier                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| feature                        | From the same close verdict as `flow ls`'s `CLOSE?` column.                                                   |
| epic design                    | `needs` at `needs-human` or design review pending; `close` at `epic-approved` / `cancelled`; `run` otherwise. |
| epic run, manager, epic manage | Empty: untiered.                                                                                              |

An empty or unset value means the window is untiered, or has not been
republished since you upgraded. A window is republished when it is created or
resumed (`flow feature resume`, `flow epic create --resume`, whether the window
is re-created or respawned), at each phase change, and whenever a feature or
epic design window ends a turn at a waiting or finished phase, so any reply in
a pre-upgrade window picks the tier up. Until a window is republished, `flow
ls`'s `CLOSE?` column is the source of truth for which windows need you.
`@flow-attn` only labels windows, so you can colour
or flag them; it never changes their order, and a new phase cannot land
untiered. For example:

```sh
set -g window-status-format '#{?#{==:#{@flow-attn},needs},#[fg=yellow]!#[default] ,}#{@flow-repo} #{@flow-phase-short}'
```

After publishing these options flow issues a best-effort `tmux
refresh-client -S`, so a phase change repaints your status bar
immediately rather than waiting for the session's `status-interval` to
come round. It is fire-and-forget: a detached or headless run has no
client to refresh, and that failure is discarded — the options are still
published either way, and the publish-only/additive contract above is
unchanged.

`@flow-kind` is published on every flow window too, with one of four
values (`feature` / `epic-design` / `epic-run` / `manager`), and you're welcome to
bind it into your status-bar format the same way. It is one of two
sanctioned exceptions to the publish-only rule above: it is also read
back by the `SessionStart:clear` hook (`resolveKindFromPane`) to resolve
which pipeline kind a resumed session belongs to. Two caveats: (1) when
`state.kind` is absent, the reconcile SKIPS the write rather than blanking
the option — blanking would break `SessionStart:clear` auto-resume, so a
window can retain a stale `@flow-kind` value in that case; (2) the
launch-time kind publish targets the window's active pane, so a user who
splits a flow window may see the badge land on the wrong pane until the
next reconcile. The other sanctioned exception is
`@flow-slug`, read back only as a `flow ls`/`attach`/`done` window-join
key, never as identity — see `AGENTS.md`'s "Two sanctioned reads." Every
other option above stays publish-only.

flow never writes `~/.tmux.conf` or any other part of your tmux config.

For a ready-made tree view over every pipeline, see [tmux.md](tmux.md#see-every-pipeline-at-once).
