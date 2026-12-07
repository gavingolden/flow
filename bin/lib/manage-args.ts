import { validHeartbeatSec } from "./manager-config";
import { ALLOWED_SCOPE_KINDS, formatScope, parseScope } from "./manager-scope";
import {
  EFFORT_LEVELS,
  MODEL_ALIASES,
  type EffortLevel,
  type ModelAlias,
} from "./state";

export function parseHeartbeat(s: string): number | null {
  const m = /^(\d+)(s|m|h)?$/.exec(s.trim());
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === "h" ? 3600 : m[2] === "m" ? 60 : 1);
  return validHeartbeatSec(n) ? n : null;
}

export type ManageArgs = {
  words?: string;
  repo?: string;
  scopes: string[];
  model?: ModelAlias;
  effort?: EffortLevel;
  heartbeatSec?: number;
  stopWhenIdle: boolean;
  watch: boolean;
  stop: boolean;
};

export function parseManageArgs(
  args: string[],
): ManageArgs | { error: string } {
  const out: ManageArgs = {
    scopes: [],
    stopWhenIdle: false,
    watch: false,
    stop: false,
  };
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--stop") out.stop = true;
    else if (a === "--watch") out.watch = true;
    else if (a === "--stop-when-idle") out.stopWhenIdle = true;
    else if (a === "--repo") {
      const v = args[++i];
      if (!v || v.startsWith("--"))
        return { error: "--repo needs a repo name" };
      out.repo = v;
    } else if (a === "--scope") {
      const v = args[++i];
      const s = v === undefined ? null : parseScope(v);
      if (!s) return { error: `--scope needs ${ALLOWED_SCOPE_KINDS}` };
      out.scopes.push(formatScope(s));
    } else if (a === "--model") {
      const v = args[++i];
      if (!(MODEL_ALIASES as readonly string[]).includes(v ?? "")) {
        return { error: `--model must be one of ${MODEL_ALIASES.join("|")}` };
      }
      out.model = v as ModelAlias;
    } else if (a === "--effort") {
      const v = args[++i];
      if (!(EFFORT_LEVELS as readonly string[]).includes(v ?? "")) {
        return { error: `--effort must be one of ${EFFORT_LEVELS.join("|")}` };
      }
      out.effort = v as EffortLevel;
    } else if (a === "--heartbeat") {
      const n = parseHeartbeat(args[++i] ?? "");
      if (n === null) {
        return {
          error:
            "--heartbeat needs a duration of at least 60 seconds, like 900, 15m or 1h",
        };
      }
      out.heartbeatSec = n;
    } else if (a.startsWith("--")) return { error: `unknown flag: ${a}` };
    else positional.push(a);
  }
  if (positional.length > 1) {
    return { error: "quote what to cover as one argument" };
  }
  if (positional[0]?.trim()) out.words = positional[0].trim();
  return out;
}
