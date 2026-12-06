/**
 * `<home>/manager.json`: an orchestrator's launch record. Distinct from the
 * epic sequencer's `~/.flow/state/managers/<epic>/manager.json` (a different
 * schema in a different directory) — never read or prune that one. Its
 * presence is the "an orchestrator is live" signal; `flow manage --stop`
 * removes it. The owner's `flow manage --watch` and the window's `ack` write
 * the same file, so every change goes through {@link updateManagerRecord}.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { withFileLockSync } from "./lock";
import { managerFile, managerLockPath, writeJsonAtomic } from "./manager-home";
import {
  EFFORT_LEVELS,
  MODEL_ALIASES,
  type EffortLevel,
  type ModelAlias,
} from "./state";

export type ManagerMode = "drive" | "watch";

export type ManagerRecord = {
  version: 2;
  repo: string;
  repoPath: string;
  window: string;
  mode: ManagerMode;
  words?: string;
  startedAt: string;
  model: ModelAlias;
  effort: EffortLevel;
  heartbeatSec: number;
  stopWhenIdle?: boolean;
  lastSeenAt?: string;
  lastAckAt?: string;
  /** When a resume line was last typed into a window whose waiter had died. */
  lastRearmAt?: string;
};

export function managerRecordPath(home: string): string {
  return managerFile("manager.json", home);
}

const optionalString = (v: unknown): boolean =>
  v === undefined || typeof v === "string";

/** Tolerant: a missing file, an invalid shape or an older version reads as null. */
export function readManagerRecord(home: string): ManagerRecord | null {
  try {
    const v = JSON.parse(
      fs.readFileSync(managerRecordPath(home), "utf8"),
    ) as ManagerRecord;
    if (
      v?.version === 2 &&
      typeof v.repo === "string" &&
      typeof v.repoPath === "string" &&
      typeof v.window === "string" &&
      (v.mode === "drive" || v.mode === "watch") &&
      optionalString(v.words) &&
      typeof v.startedAt === "string" &&
      (MODEL_ALIASES as readonly string[]).includes(v.model) &&
      (EFFORT_LEVELS as readonly string[]).includes(v.effort) &&
      typeof v.heartbeatSec === "number" &&
      (v.stopWhenIdle === undefined || typeof v.stopWhenIdle === "boolean") &&
      optionalString(v.lastSeenAt) &&
      optionalString(v.lastAckAt) &&
      optionalString(v.lastRearmAt)
    ) {
      return v;
    }
    return null;
  } catch {
    return null;
  }
}

/** Every per-repo record found directly under the manager root, by repo name. */
export function listManagerRecords(
  root: string,
): Array<{ home: string; record: ManagerRecord }> {
  let names: string[];
  try {
    names = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
  const out: Array<{ home: string; record: ManagerRecord }> = [];
  for (const name of names) {
    const home = path.join(root, name);
    const record = readManagerRecord(home);
    if (record) out.push({ home, record });
  }
  return out;
}

export function writeManagerRecord(r: ManagerRecord, home: string): void {
  writeJsonAtomic(managerRecordPath(home), r);
}

/** Locked read-modify-write; null when there is no record to change. */
export function updateManagerRecord(
  home: string,
  fn: (r: ManagerRecord) => ManagerRecord,
): ManagerRecord | null {
  return withFileLockSync(managerLockPath("manager.json", home), () => {
    const cur = readManagerRecord(home);
    if (!cur) return null;
    const next = fn(cur);
    writeManagerRecord(next, home);
    return next;
  });
}
