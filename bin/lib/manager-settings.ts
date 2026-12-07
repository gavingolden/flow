/**
 * The orchestrator window's own `claude --settings` file. It is built from an
 * explicit list of what the window runs, never from the pipeline helper list:
 * the window pre-approves only its own commands and denies every route to a
 * merge and every helper that changes a pipeline's state.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBgLoopGuardCommand } from "./feature";
import { MANAGER_MERGE_DENY_RULES } from "./merge-allow-rule";
import { managerFile, writeTextAtomic } from "./manager-home";
import { installedHelperPath } from "./paths";
import {
  GRANT_DENY_RULES,
  PLAYWRIGHT_INSTALL_DENY_RULES,
  SECRET_FILE_DENY_RULES,
  commandDenyRules,
  execReviewDenyRules,
} from "./secret-deny-rules";

/** Sample commands the window runs on every wake; each must match an allow rule and no deny rule. */
export const ROUTINE_WAKE_COMMANDS: readonly string[] = [
  "flow-manager-wait --ensure",
  "flow-manager-wait",
  "flow-manager-ctl brief --slug some-slug",
  "flow-exec-review decide --kind plan --slug some-slug",
  "flow-exec-review decide --kind interview --slug some-slug",
  "flow-manager-ctl outbox",
  "flow-manager-ctl status",
  "flow-manager-ctl ack",
];

/**
 * No rule for `flow-merge-guard` check mode: a rule that matches `<PR>` also
 * matches `merge` and `--record-override`, so check mode stays with the owner's
 * auto mode.
 */
export const MANAGER_ALLOW_RULES: readonly string[] = [
  "Bash(flow-manager-wait)",
  "Bash(flow-manager-wait *)",
  "Bash(flow-manager-ctl *)",
  "Bash(flow-exec-review decide *)",
  "Bash(flow ls)",
  "Bash(flow ls *)",
  "SendMessage",
];

/** Pipeline helpers whose effects belong to the pipeline's own session. */
export const MANAGER_HELPER_DENY_RULES: readonly string[] = [
  "flow-state-update",
  "flow-remove-worktree",
  "flow-open-pr",
  "flow-inject-evidence",
  "flow-pr-attach",
  "flow-manager-msg",
].map((h) => `Bash(*${h}*)`);

/**
 * A pipeline's state file holds its phase and `autoMerge`; `~/.flow/config.json`
 * holds the `manager.*` limits. Neither is the window's to write by hand. Only
 * edit tools and Bash are denied: a Read stays possible, and the helpers the
 * window runs read both files in their own process.
 */
export const MANAGER_STATE_CONFIG_DENY_RULES: readonly string[] = [
  "Edit(~/.flow/state/*.json)",
  "Bash(*.flow/state/*.json*)",
  "Edit(~/.flow/config.json)",
  "Bash(*.flow/config.json*)",
];

/**
 * The deny rules a pipeline session carries that the window does not: it runs
 * `flow-manager-ctl` itself and may start a decision with `flow-exec-review
 * decide`. Listed by exact rule text, so a later rule that merely mentions
 * either command stays denied for the window.
 */
const WINDOW_RUNS: ReadonlySet<string> = new Set([
  ...commandDenyRules("flow-manager-ctl"),
  ...execReviewDenyRules("decide"),
]);

export const GRANT_DENY_RULES_FOR_WINDOW: readonly string[] =
  GRANT_DENY_RULES.filter((r) => !WINDOW_RUNS.has(r));

function hookScript(helper: string): string {
  const installed = installedHelperPath(helper);
  if (fs.existsSync(installed)) return installed;
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", `${helper}.ts`);
}

/** Writes `<home>/launch-settings.json` and returns its path. */
export function ensureManagerSettings(home: string): string {
  const settingsPath = managerFile("launch-settings.json", home);
  const hook = (helper: string) => ({
    type: "command",
    command: hookScript(helper),
  });
  const settings = {
    hooks: {
      UserPromptSubmit: [{ hooks: [hook("flow-manager-owner-words")] }],
      PreToolUse: [
        {
          matcher: "SendMessage",
          hooks: [hook("flow-manager-send-guard")],
        },
        {
          matcher: "Bash",
          hooks: [{ type: "command", command: resolveBgLoopGuardCommand() }],
        },
      ],
      Stop: [{ hooks: [hook("flow-manager-stop-guard")] }],
    },
    permissions: {
      deny: [
        ...SECRET_FILE_DENY_RULES,
        ...GRANT_DENY_RULES_FOR_WINDOW,
        ...PLAYWRIGHT_INSTALL_DENY_RULES,
        "Bash(*flow-exec-review ruling*)",
        ...MANAGER_MERGE_DENY_RULES,
        ...MANAGER_HELPER_DENY_RULES,
        ...MANAGER_STATE_CONFIG_DENY_RULES,
      ],
      allow: [...MANAGER_ALLOW_RULES],
    },
  };
  const text = `${JSON.stringify(settings, null, 2)}\n`;
  try {
    if (fs.readFileSync(settingsPath, "utf8") === text) return settingsPath;
  } catch {
    // absent: write it
  }
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  writeTextAtomic(settingsPath, text);
  return settingsPath;
}
