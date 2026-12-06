#!/usr/bin/env bun
/**
 * flow-manager-msg — a pipeline's receipt check for an orchestrator message.
 *
 *   check   --from <name> --id <decision id> --stamp <stamp> [--slug <s>]
 *   covered [--slug <s>]
 *
 * Both print one JSON line and exit 0, a refusal included; a usage error
 * writes one plain line to stderr and exits 2. `check` never runs in an
 * orchestrator window (`FLOW_MANAGER=1`) or without a pipeline slug: that
 * window must not mark a decision applied or add conditions to a plan the
 * pipeline never received. All logic is in lib/manager-msg-check.ts.
 */

import { checkMessage, covered } from "./lib/manager-msg-check";
import { coverDeps, msgDeps, type MsgOptions } from "./lib/manager-msg-deps";
import { resolveSlugFromEnv } from "./lib/session-identity";

const USAGE = `usage: flow-manager-msg check --from <name> --id <decision id> --stamp <stamp> [--slug <s>]
       flow-manager-msg covered [--slug <s>]`;

export type MsgCliDeps = {
  env?: NodeJS.ProcessEnv;
  out?: (s: string) => void;
  err?: (s: string) => void;
  options?: MsgOptions;
};

function flags(
  args: string[],
  valued: string[],
): Record<string, string> | string {
  const out: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]?.startsWith("--") ? args[i].slice(2) : "";
    if (!valued.includes(name)) return `unknown argument: ${args[i]}`;
    const value = args[i + 1];
    if (value === undefined) return `--${name} requires a value`;
    out[name] = value;
  }
  return out;
}

export function run(argv: string[], deps: MsgCliDeps = {}): number {
  const env = deps.env ?? process.env;
  const out = deps.out ?? ((s: string) => process.stdout.write(s));
  const err = deps.err ?? ((s: string) => process.stderr.write(s));
  const usage = (msg: string) => {
    err(`flow-manager-msg: ${msg}\n${USAGE}\n`);
    return 2;
  };
  const [sub, ...rest] = argv;
  if (sub !== "check" && sub !== "covered") {
    return usage(
      sub ? `unknown subcommand: ${sub}` : "a subcommand is required",
    );
  }
  const f = flags(
    rest,
    sub === "check" ? ["from", "id", "stamp", "slug"] : ["slug"],
  );
  if (typeof f === "string") return usage(f);
  const slug = f.slug ?? resolveSlugFromEnv(env);
  const options = { env, ...deps.options };

  if (sub === "covered") {
    if (!slug)
      return usage("no slug given and no FLOW_SLUG in the environment");
    out(`${JSON.stringify(covered(slug, coverDeps(slug, options)))}\n`);
    return 0;
  }
  if (env.FLOW_MANAGER === "1" || env.FLOW_MANAGER_REPO) {
    return usage("check does not run in an orchestrator window");
  }
  const ambient = resolveSlugFromEnv(env);
  if (f.slug && ambient && f.slug !== ambient) {
    return usage(`--slug ${f.slug} is not this pipeline (${ambient})`);
  }
  if (!slug) return usage("no slug given and no FLOW_SLUG in the environment");
  if (!f.from || !f.id || !f.stamp) {
    return usage("check requires --from, --id and --stamp");
  }
  const result = checkMessage(
    { slug, from: f.from, id: f.id, stamp: f.stamp },
    msgDeps(slug, options),
  );
  out(`${JSON.stringify(result)}\n`);
  return 0;
}

if (import.meta.main) {
  process.exit(run(process.argv.slice(2)));
}
