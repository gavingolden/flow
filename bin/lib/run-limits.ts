/**
 * The limits a detached helper applied to its own run, written next to the
 * run's output so the supervisor's give-up follows the real limit instead of
 * recomputing it from a config that may have changed since launch.
 *
 * The write is atomic (tmp then rename, as `writeAtomic` in
 * `review-bg-state.ts`) because a waiter reads the file while the helper may
 * still be starting. The supervisor's runbooks read it with `jq` and fall back to
 * the largest give-up the 60-minute bounds allow when it is absent.
 */

import { renameSync, writeFileSync } from "node:fs";

export type RunLimits = {
  limitsSec: Record<string, number>;
  giveUpSec: number;
};

export type RunLimitsIO = {
  writeFile: (path: string, text: string) => void;
  rename: (from: string, to: string) => void;
};

const fsIO: RunLimitsIO = { writeFile: writeFileSync, rename: renameSync };

export function writeRunLimits(
  path: string,
  v: RunLimits,
  io: RunLimitsIO = fsIO,
): void {
  const tmp = `${path}.${process.pid}.tmp`;
  io.writeFile(tmp, `${JSON.stringify(v)}\n`);
  io.rename(tmp, path);
}
