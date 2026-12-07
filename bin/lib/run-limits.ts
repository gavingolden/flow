/**
 * The limits a detached helper applied to its own run, written next to the
 * run's output so the supervisor's give-up follows the real limit instead of
 * recomputing it from a config that may have changed since launch.
 *
 * The write is atomic (tmp then rename, as `writeAtomic` in
 * `review-bg-state.ts`) because a waiter reads the file while the helper may
 * still be starting. `readGiveUpSec` never throws: an absent or malformed
 * file returns the caller's fallback, so a missing write never gives up on a
 * healthy run.
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";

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

export function readGiveUpSec(path: string, fallbackSec: number): number {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      giveUpSec?: unknown;
    };
    const sec = parsed.giveUpSec;
    return typeof sec === "number" && Number.isFinite(sec) && sec > 0
      ? sec
      : fallbackSec;
  } catch {
    return fallbackSec;
  }
}
