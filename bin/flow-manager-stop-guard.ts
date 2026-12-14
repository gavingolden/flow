#!/usr/bin/env bun
/**
 * Claude Code Stop hook for a manager window's settings. The window hears
 * about pipelines only through its background `flow-manager-wait`; a turn that
 * ends with no live waiter leaves it deaf until the owner types. So when
 * `FLOW_MANAGER=1` and the per-repo `waiter.json` does not name a live waiter that started
 * at or after this manager launched, the turn end is blocked (exit 2) with
 * "re-arm the waiter first".
 *
 * It also blocks a turn whose final message lacks the lines of the latest
 * `flow-manager-ctl status` print (`status-printed.json`, written only from the
 * manager window): the owner reads that message, so the mode, the live count
 * and the pipelines that left the table must be in it. A missing or unreadable
 * snapshot never blocks. When both reasons apply, one combined message.
 *
 * One block per turn: when Claude Code reports `stop_hook_active` the model was
 * already told, and a second block would loop forever on a waiter that cannot
 * start (the owner sees `status.md` go stale instead).
 */

import { readHookStdin } from "./lib/hook-stdin";
import { windowHome } from "./lib/manager-home";
import { readManagerRecord } from "./lib/manager-record";
import { markVerified, readPrinted } from "./lib/manager-status-departures";
import { readWaiter, waiterLive } from "./lib/manager-waiter";

export const REARM_MESSAGE =
  "re-arm the waiter first: run `flow-manager-wait --ensure`, and if it prints start-needed start `flow-manager-wait` with run_in_background, then end your turn.";

export const REPRINT_MESSAGE =
  "print the `flow-manager-ctl status` output verbatim as the last thing in your final message — missing: ";

type StopInput = {
  stop_hook_active?: boolean;
  last_assistant_message?: string;
};

const squash = (t: string) => t.replace(/\s+/g, " ").trim();

export function shouldBlock(
  input: StopInput,
  env: NodeJS.ProcessEnv,
  deps: {
    home?: string;
    root?: string;
    now?: () => number;
    kill?: (pid: number, signal: 0) => void;
  } = {},
): string | null {
  if (env.FLOW_MANAGER !== "1") return null;
  const home = deps.home ?? windowHome(env, deps.root);
  if (!home) return null;
  const record = readManagerRecord(home);
  if (!record) return null;
  const printed = readPrinted(home);
  let missing: string | undefined;
  if (printed && !printed.verified) {
    const said = squash(input.last_assistant_message ?? "");
    missing = printed.mustShow.find((l) => !said.includes(squash(l)));
    if (missing === undefined) markVerified(home);
  }
  if (input.stop_hook_active === true) return null;
  const waiter = readWaiter(home);
  const live = waiterLive(waiter, (deps.now ?? Date.now)(), deps.kill);
  const started = Date.parse(waiter?.startedAt ?? "");
  const rearm = !(live && started >= Date.parse(record.startedAt));
  const reprint = missing === undefined ? null : `${REPRINT_MESSAGE}${missing}`;
  const reasons = [rearm ? REARM_MESSAGE : null, reprint].filter(
    (r): r is string => r !== null,
  );
  return reasons.length > 0 ? reasons.join(" Also: ") : null;
}

export async function main(
  stdin: () => Promise<string>,
  env: NodeJS.ProcessEnv = process.env,
  deps: Parameters<typeof shouldBlock>[2] = {},
  err: (s: string) => void = (s) => process.stderr.write(s),
): Promise<number> {
  let input: StopInput = {};
  try {
    input = JSON.parse(await stdin()) as typeof input;
  } catch {
    // an unreadable payload is treated as a first stop
  }
  const reason = shouldBlock(input, env, deps);
  if (reason === null) return 0;
  err(`${reason}\n`);
  return 2;
}

if (import.meta.main) {
  main(() => readHookStdin()).then((code) => process.exit(code));
}
