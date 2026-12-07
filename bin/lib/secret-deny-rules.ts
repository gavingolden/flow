/**
 * Secret-file read guard: the deny rules `bin/lib/feature.ts`'s
 * `ensureLaunchSettings` writes into flow's own launch-settings file, and
 * `bin/lib/claude-headless.ts`'s `buildChildArgv` folds onto
 * `--disallowedTools`. Both surfaces are flow-launched sessions only — see
 * `references/consumer-repo-contract.md` `## Secret-file read guard` for why
 * these never ship into a consumer repo's `.claude/settings.json` or the
 * user's global settings.
 *
 * A named list, not an `.env*` glob: a glob deny can't be carved back out,
 * and `flow-ui-validate`'s bootstrap inference (`bin/flow-ui-validate.ts`'s
 * `inferAuth`) deliberately still reads `.env.example` for credential NAMES.
 */

export const SECRET_FILE_DENY_RULES: readonly string[] = [
  "Read(//**/.env)",
  "Read(//**/.env.local)",
  "Read(//**/.env.*.local)",
  "Read(//**/.env.development)",
  "Read(//**/.env.production)",
  "Read(//**/.env.test)",
  "Read(//**/.env.staging)",
  "Read(//**/.env.prod)",
  "Read(//**/.env.dev)",
  "Read(//**/.env.stage)",
  "Read(//**/.env.preview)",
  "Read(//**/.env.ci)",
  "Read(//**/.env.qa)",
  "Read(//**/.env.vault)",
  "Read(//**/.env.keys)",
  "Read(//**/.dev.vars)",
  "Read(//**/.envrc)",
];

/**
 * Pre-approves `flow-ui-login check`/`test-account` only — one rule per
 * subcommand, never a blanket `flow-ui-login *`, so a future subcommand is
 * never silently pre-approved. The auto-mode classifier still sees, and can
 * still deny, every other `flow-ui-login` invocation.
 */
export const FLOW_UI_LOGIN_ALLOW_RULES: readonly string[] = [
  "Bash(flow-ui-login check *)",
  "Bash(flow-ui-login test-account *)",
];

/**
 * Blanket `flow-create-issue *`: the helper has no hidden subcommand, files
 * only to the current repo (it also provisions its labels via `gh label
 * create --force`), and is idempotent on title. Only effective on a
 * standalone call — a `$(…)`-wrapped call is approved against the whole
 * subcommand and never matches.
 *
 * Accepted risk: the rubric check on the body (exit 3) is structure-only —
 * it requires the value-block labels and constrains no other content — and
 * `--title` / `--body-file` are free. So a flow-launched session (including a
 * fix-applier reading untrusted PR text) can publish arbitrary text to the
 * current repo's issue tracker without an auto-mode classifier review. The
 * payload is limited to data already in the agent's context (the credential
 * deny rules still block reading `.env`-family files) — which now includes
 * the two test-account values `flow-ui-login test-account` prints. That
 * helper reads only the two variable names in the COMMITTED
 * `.flow/ui-validation.json` and refuses non-localhost targets, so a steered
 * agent cannot point it at real secrets without a visible commit; we accept
 * the remaining narrow path (seeded local test-account values reaching an
 * issue body) in exchange for review deferrals not being refused.
 */
export const FLOW_CREATE_ISSUE_ALLOW_RULES: readonly string[] = [
  "Bash(flow-create-issue *)",
];

export const commandDenyRules = (cmd: string): string[] => [
  `Bash(${cmd} *)`,
  `Bash(*/${cmd})`,
  `Bash(*/${cmd} *)`,
  `Bash(env *${cmd})`,
  `Bash(env *${cmd} *)`,
  `Bash(bun *${cmd}.ts*)`,
];

/**
 * `commandDenyRules` builds its `bun` pattern for a bare command name, which
 * never matches `bun bin/flow-exec-review.ts <sub>`; these three subcommands
 * need the script-name form spelled out. Prefix rules only, so a `grep` that
 * mentions the command text stays allowed.
 */
export const execReviewDenyRules = (sub: string): string[] => {
  const cmd = `flow-exec-review ${sub}`;
  return [
    `Bash(${cmd} *)`,
    `Bash(*/${cmd})`,
    `Bash(*/${cmd} *)`,
    `Bash(env *${cmd})`,
    `Bash(env *${cmd} *)`,
    `Bash(bun *flow-exec-review.ts ${sub}*)`,
  ];
};

/**
 * Keeps a flow-launched session from installing a Playwright browser itself:
 * flow's own pinned-build install (bin/lib/playwright-browsers.ts) is the only
 * download. Prefix rules only — no leading wildcard — so reading or searching
 * for the command text (`grep "npx playwright install" skills`) stays allowed.
 */
export const PLAYWRIGHT_INSTALL_DENY_RULES: readonly string[] = [
  "npx playwright install",
  "npm exec playwright install",
  "bunx playwright install",
  "pnpm exec playwright install",
  "yarn playwright install",
  "npx -y playwright install",
  "npx --yes playwright install",
  "npx @playwright/test install",
  "npx -y @playwright/test install",
  "npx --yes @playwright/test install",
  "pnpm playwright install",
  "pnpm dlx playwright install",
  "pnpm dlx @playwright/test install",
  "bun x playwright install",
  "bun x @playwright/test install",
  "./node_modules/.bin/playwright install",
  "node_modules/.bin/playwright install",
].map((cmd) => `Bash(${cmd} *)`);

/**
 * Keeps a flow-launched session from granting the executive autonomy or
 * forging a manager ruling: denies the high-autonomy and `--relay` grant
 * commands (`flow grant` and its `flow epic grant` alias; space and `=` forms,
 * and an `env` launderer), the manager's ruling writer (`flow-manager-ctl
 * ruling`), any Bash touching the grant file, the rulings, the decision log,
 * the manager scope or the owner-words ledger (and a per-repo home's log,
 * decisions, threads, standing records, owner-prompt record, first-seen
 * file, scope and launch record), the decision helper's `decide` / `judge` / `finish` subcommands, and
 * edits of those files (a
 * forged `grant` line would move the wave-review baseline; a forged ruling
 * plus its `ruling-written` line would pass the verifier). The manager
 * helpers are denied as commands and the trust files by their `manager/` path,
 * so repo files of the same name stay readable and testable and the sequencer's
 * `~/.flow/state/managers/**`. An `Edit(path)` rule covers every
 * built-in file-editing tool (Write included); a `Write(path)` rule never
 * matches. A guard, not a proof — the CLI
 * itself also refuses a non-TTY or `CLAUDECODE` caller; a forged grant still
 * shows on first use in the PR stamp and the log line. `--autonomy off` and
 * `--list` are deliberately not denied.
 */
export const GRANT_DENY_RULES: readonly string[] = [
  "Bash(*flow epic grant * --autonomy high*)",
  "Bash(*flow epic grant * --autonomy=high*)",
  "Bash(*flow epic grant --autonomy high*)",
  "Bash(*flow epic grant --autonomy=high*)",
  "Bash(env * flow epic grant *)",
  "Bash(*flow grant * --autonomy high*)",
  "Bash(*flow grant * --autonomy=high*)",
  "Bash(*flow grant --autonomy high*)",
  "Bash(*flow grant --autonomy=high*)",
  "Bash(env * flow grant *)",
  "Bash(*flow grant * --relay*)",
  "Bash(*flow grant --relay*)",
  "Bash(*flow epic grant * --relay*)",
  "Bash(*flow epic grant --relay*)",
  "Bash(*manager/grants.json*)",
  "Bash(*manager/rulings*)",
  "Bash(*manager/log.jsonl*)",
  "Bash(*manager/scope.json*)",
  "Bash(*manager/owner-words*)",
  "Bash(*manager/proposals.json*)",
  "Bash(*manager/handles.json*)",
  "Bash(*manager/*/log.jsonl*)",
  "Bash(*manager/*/decisions*)",
  "Bash(*manager/*/threads*)",
  "Bash(*manager/*/standing*)",
  "Bash(*manager/*/owner-words*)",
  "Bash(*manager/*/first-seen*)",
  "Bash(*manager/*/scope.json*)",
  "Bash(*manager/*/manager.json*)",
  ...commandDenyRules("flow-manager-ctl"),
  ...commandDenyRules("flow-manager-owner-words"),
  ...execReviewDenyRules("decide"),
  ...execReviewDenyRules("judge"),
  ...execReviewDenyRules("finish"),
  "Edit(~/.flow/manager/grants.json)",
  "Edit(~/.flow/manager/log.jsonl)",
  "Edit(~/.flow/manager/rulings/**)",
  "Edit(~/.flow/manager/scope.json)",
  "Edit(~/.flow/manager/proposals.json)",
  "Edit(~/.flow/manager/handles.json)",
  "Edit(~/.flow/manager/owner-words.jsonl)",
  "Edit(~/.flow/manager/*/log.jsonl)",
  "Edit(~/.flow/manager/*/decisions/**)",
  "Edit(~/.flow/manager/*/threads/**)",
  "Edit(~/.flow/manager/*/standing.jsonl)",
  "Edit(~/.flow/manager/*/owner-words.jsonl)",
  "Edit(~/.flow/manager/*/first-seen.json)",
  "Edit(~/.flow/manager/*/scope.json)",
  "Edit(~/.flow/manager/*/manager.json)",
  "Edit(~/.flow/state/managers/**)",
];
