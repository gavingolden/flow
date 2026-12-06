export const WAIT_HELP =
  "usage: flow-manager-wait [--ensure] [--interval <s=5>] [--settle <s=10>] [--heartbeat <s>] [--stop-when-idle] [--max-sec <s=0>]";

export type WaitArgs = {
  ensure: boolean;
  intervalSec: number;
  settleSec: number;
  heartbeatSec?: number;
  stopWhenIdle: boolean;
  maxSec: number;
};

export function parseArgs(argv: string[]): WaitArgs | { error: string } {
  const out: WaitArgs = {
    ensure: false,
    intervalSec: 5,
    settleSec: 10,
    stopWhenIdle: false,
    maxSec: 0,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--help" || flag === "-h") return { error: "help" };
    if (flag === "--ensure") out.ensure = true;
    else if (flag === "--stop-when-idle") out.stopWhenIdle = true;
    else if (
      flag === "--interval" ||
      flag === "--settle" ||
      flag === "--heartbeat" ||
      flag === "--max-sec"
    ) {
      const v = argv[++i];
      const n = v === undefined ? NaN : Number(v);
      const floor = flag === "--max-sec" || flag === "--settle" ? 0 : 1;
      if (!Number.isInteger(n) || n < floor) {
        return { error: `${flag} needs an integer >= ${floor}, got '${v}'` };
      }
      if (flag === "--interval") out.intervalSec = n;
      else if (flag === "--settle") out.settleSec = n;
      else if (flag === "--heartbeat") out.heartbeatSec = n;
      else out.maxSec = n;
    } else return { error: `unknown flag: ${flag}` };
  }
  return out;
}
