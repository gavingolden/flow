/**
 * Approximates https://code.claude.com/docs/en/permissions for tests: compound
 * commands split on && || ; | |& & and newlines, a rule applies when any
 * subcommand matches, leading VAR=value assignments and common wrappers are
 * stripped, and a rule ending in " *" also matches the bare prefix.
 */
export function subcommands(cmd: string): string[] {
  return cmd
    .split(/&&|\|\||\|&|[;|&\n]/)
    .map((c) => {
      let t = c.trim();
      for (;;) {
        const n = t
          .replace(/^[A-Za-z_]\w*=\S*\s+/, "")
          .replace(/^timeout\s+\d+\s+/, "")
          .replace(/^(?:time|nice|nohup|stdbuf|command|builtin|noglob)\s+/, "");
        if (n === t) return t;
        t = n;
      }
    })
    .filter(Boolean);
}

export function ruleMatches(rule: string, sub: string): boolean {
  const m = /^Bash\((.*)\)$/.exec(rule);
  if (!m) return false;
  const glob = (p: string) =>
    new RegExp(
      `^${p
        .split("*")
        .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*")}$`,
    );
  const p = m[1];
  if (glob(p).test(sub)) return true;
  return (
    p.endsWith(" *") && !p.slice(0, -2).includes("*") && sub === p.slice(0, -2)
  );
}

export const anyRuleMatches = (
  rules: readonly string[],
  cmd: string,
): boolean =>
  subcommands(cmd).some((sub) => rules.some((r) => ruleMatches(r, sub)));
