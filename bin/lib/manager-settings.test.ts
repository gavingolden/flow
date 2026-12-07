import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GRANT_DENY_RULES_FOR_WINDOW,
  MANAGER_ALLOW_RULES,
  MANAGER_HELPER_DENY_RULES,
  MANAGER_STATE_CONFIG_DENY_RULES,
  ROUTINE_WAKE_COMMANDS,
  ensureManagerSettings,
} from "./manager-settings";
import {
  MANAGER_MERGE_DENY_RULES,
  MANAGER_MERGE_ROUTES,
} from "./merge-allow-rule";
import { anyRuleMatches } from "./permission-rule-match";
import { FLOW_ROUTINE_HELPERS } from "./pipeline-allow-rules";
import { GRANT_DENY_RULES, SECRET_FILE_DENY_RULES } from "./secret-deny-rules";

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "msettings-"));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const written = () => {
  const file = ensureManagerSettings(home);
  expect(file).toBe(path.join(home, "launch-settings.json"));
  return JSON.parse(fs.readFileSync(file, "utf8")) as {
    hooks: Record<
      string,
      Array<{ matcher?: string; hooks: Array<{ command: string }> }>
    >;
    permissions: { allow: string[]; deny: string[] };
  };
};

describe("ensureManagerSettings", () => {
  it("writes its own file with the hooks and keeps the secret-file denies", () => {
    const s = written();
    expect(s.hooks.PreToolUse[0].matcher).toBe("SendMessage");
    const bash = s.hooks.PreToolUse.find((h) => h.matcher === "Bash");
    expect(bash?.hooks[0].command).toContain("flow-bg-loop-guard");
    expect(s.hooks.UserPromptSubmit[0].hooks[0].command).toContain(
      "flow-manager-owner-words",
    );
    expect(s.hooks.Stop[0].hooks[0].command).toContain(
      "flow-manager-stop-guard",
    );
    for (const rule of SECRET_FILE_DENY_RULES)
      expect(s.permissions.deny).toContain(rule);
    expect(s.permissions.deny).toContain(
      "Edit(~/.flow/manager/owner-words.jsonl)",
    );
    expect(s.permissions.deny).not.toContain("Bash(*flow-manager-ctl*)");
    expect(s.permissions.deny).toContain("Bash(*flow-exec-review ruling*)");
  });

  it("lets the window start a shadow decision but never judge or finish, and keeps the per-repo records denied", () => {
    const { deny, allow } = written().permissions;
    expect(allow).toContain("Bash(flow-exec-review decide *)");
    expect(deny.some((r) => /flow-exec-review(\.ts)? decide/.test(r))).toBe(
      false,
    );
    for (const sub of ["judge", "finish"]) {
      expect(deny).toContain(`Bash(flow-exec-review ${sub} *)`);
      expect(deny).toContain(`Bash(bun *flow-exec-review.ts ${sub}*)`);
    }
    for (const r of [
      "Bash(*manager/*/log.jsonl*)",
      "Bash(*manager/*/decisions*)",
      "Bash(*manager/*/manager.json*)",
      "Edit(~/.flow/manager/*/scope.json)",
    ]) {
      expect(deny).toContain(r);
    }
  });

  it("drops from the pipeline deny rules only the ones that name a command the window runs", () => {
    const dropped = GRANT_DENY_RULES.filter(
      (r) => !GRANT_DENY_RULES_FOR_WINDOW.includes(r),
    );
    expect(dropped.length).toBeGreaterThan(0);
    for (const r of dropped) {
      expect(r, r).toMatch(/flow-manager-ctl|flow-exec-review(\.ts)? decide/);
    }
    expect(GRANT_DENY_RULES_FOR_WINDOW).toContain(
      "Bash(*manager/*/manager.json*)",
    );
  });

  it("is idempotent", () => {
    const first = ensureManagerSettings(home);
    const text = fs.readFileSync(first, "utf8");
    ensureManagerSettings(home);
    expect(fs.readFileSync(first, "utf8")).toBe(text);
  });
});

describe("the window's permission rules", () => {
  const { allow, deny } = (() => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "msettings-rules-"));
    try {
      const s = JSON.parse(
        fs.readFileSync(ensureManagerSettings(home), "utf8"),
      ) as { permissions: { allow: string[]; deny: string[] } };
      return s.permissions;
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  })();

  it.each(MANAGER_MERGE_ROUTES)(
    "denies the merge route %s and allows none",
    (cmd) => {
      expect(anyRuleMatches(allow, cmd), cmd).toBe(false);
      expect(anyRuleMatches(deny, cmd), cmd).toBe(true);
    },
  );

  it("matches every merge route with a rule of MANAGER_MERGE_DENY_RULES", () => {
    for (const cmd of MANAGER_MERGE_ROUTES)
      expect(anyRuleMatches(MANAGER_MERGE_DENY_RULES, cmd), cmd).toBe(true);
  });

  it.each(ROUTINE_WAKE_COMMANDS)(
    "allows the routine wake command %s",
    (cmd) => {
      expect(anyRuleMatches(allow, cmd), cmd).toBe(true);
      expect(anyRuleMatches(deny, cmd), cmd).toBe(false);
    },
  );

  it.each([
    "flow-state-update --slug x --auto-merge",
    "flow-manager-msg check --id d",
    "flow-remove-worktree --slug x",
    "cd /w && flow-open-pr",
  ])("denies the pipeline-state helper call %s and allows none", (cmd) => {
    expect(anyRuleMatches(deny, cmd), cmd).toBe(true);
    expect(anyRuleMatches(allow, cmd), cmd).toBe(false);
    expect(anyRuleMatches(MANAGER_HELPER_DENY_RULES, cmd), cmd).toBe(true);
  });

  it("pre-approves no pipeline helper beyond the ones its own rules name", () => {
    const named = MANAGER_ALLOW_RULES.join(" ");
    for (const h of FLOW_ROUTINE_HELPERS) {
      const approved = allow.some(
        (r) => r === `Bash(${h})` || r.startsWith(`Bash(${h} `),
      );
      expect(approved && !named.includes(h), h).toBe(false);
      expect(approved, h).toBe(false);
    }
  });

  it.each([
    "jq '.autoMerge=true' ~/.flow/state/x.json > ~/.flow/state/x.json",
    "echo '{}' > ~/.flow/config.json",
    "sed -i '' 's/1/9/' /Users/me/.flow/state/x.json",
    "jq '.manager.maxCommitments=99' $HOME/.flow/config.json | sponge $HOME/.flow/config.json",
  ])("denies the hand write %s", (cmd) => {
    expect(anyRuleMatches(deny, cmd), cmd).toBe(true);
    expect(anyRuleMatches(allow, cmd), cmd).toBe(false);
  });

  it("denies an Edit of a pipeline state file and of config.json", () => {
    expect(MANAGER_STATE_CONFIG_DENY_RULES.every((r) => deny.includes(r))).toBe(
      true,
    );
    expect(deny).toContain("Edit(~/.flow/state/*.json)");
    expect(deny).toContain("Edit(~/.flow/config.json)");
  });

  it("never denies a Read of either file", () => {
    expect(
      deny.some((r) => r.startsWith("Read(") && /state|config/.test(r)),
    ).toBe(false);
  });
});
