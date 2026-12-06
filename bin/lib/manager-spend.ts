/**
 * The daily spend ledger. The one ledger is a manager decision log
 * (`exec.costUsd` on executive lines, `decision.costUsd` on decision lines);
 * the single home and each per-repo home are read the same way. The bounds
 * that stop a runaway are: $3 a call, 5 exchanges a pause, 30 commitments, and
 * $300 a day per repo (`manager.dailyBudgetUsd`). The daily figure is a
 * backstop. The first skip of a local day logs one `limit-alert` line and
 * fires one `flow-notify --status waiting`.
 *
 * The manager session's own spend is not capped here.
 */

import * as fs from "node:fs";
import { withFileLockSync } from "./lock";
import { orchestratorWindowName } from "./manage";
import { readManagerConfig } from "./manager-config";
import { managerHome } from "./manager-home";
import {
  logLockPath,
  logPath,
  parseLogLines,
  type ManagerLogEntry,
} from "./manager-log";
import type { ReadConfigFile } from "./modules-config";

/** The window the executive's single-home alert points the owner to. */
const ALERT_WINDOW = "manager";
const ALL_REPOS = "all";
const NAMED_SPENDERS = 5;

function localDay(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function readEntries(home: string): ManagerLogEntry[] {
  try {
    return parseLogLines(fs.readFileSync(logPath(home), "utf8"));
  } catch {
    return [];
  }
}

function spendToday(
  entries: ManagerLogEntry[],
  now: Date,
): { total: number; byName: Map<string, number> } {
  const day = localDay(now);
  const byName = new Map<string, number>();
  let total = 0;
  for (const e of entries) {
    const t = new Date(e.ts);
    if (Number.isNaN(t.getTime()) || localDay(t) !== day) continue;
    for (const c of [e.exec?.costUsd, e.decision?.costUsd]) {
      if (typeof c !== "number" || !Number.isFinite(c) || c <= 0) continue;
      total += c;
      const who = e.slug ?? e.epic ?? e.repo;
      byName.set(who, (byName.get(who) ?? 0) + c);
    }
  }
  return { total, byName };
}

/** Sum of today's spend in USD over entries the caller already read. */
export function dailySpendFrom(entries: ManagerLogEntry[], now: Date): number {
  return spendToday(entries, now).total;
}

/** Sum of today's (local date) executive and decision spend in USD. */
export function dailySpendUsd(now: Date, home: string = managerHome()): number {
  return spendToday(readEntries(home), now).total;
}

export function budgetReached(
  now: Date,
  deps: { read?: ReadConfigFile; home?: string } = {},
): { reached: boolean; spentUsd: number; capUsd: number } {
  const capUsd = readManagerConfig(deps.read).dailyBudgetUsd;
  const spentUsd = dailySpendUsd(now, deps.home);
  return { reached: spentUsd >= capUsd, spentUsd, capUsd };
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * Logs one `limit-alert` line and notifies the repo's window, once per reset of
 * the commitment count (`resetAt`) and once per local day for the budget. The
 * check and the append share the log lock, so two concurrent callers cannot
 * both alert. Returns true only for the call that sent it.
 */
export function alertLimitOnce(a: {
  at: "commitment" | "budget";
  home: string;
  repo: string;
  now: Date;
  notify: (args: string[]) => void;
  text: string;
  resetAt: string;
}): boolean {
  const key = `${a.at}:${a.at === "budget" ? localDay(a.now) : a.resetAt}`;
  fs.mkdirSync(a.home, { recursive: true });
  const sent = withFileLockSync(logLockPath(a.home), () => {
    const done = readEntries(a.home).some(
      (e) => e.kind === "limit-alert" && e.key === key,
    );
    if (done) return false;
    const entry: ManagerLogEntry = {
      ts: a.now.toISOString(),
      kind: "limit-alert",
      repo: a.repo,
      key,
      reason: a.text,
    };
    fs.appendFileSync(logPath(a.home), `${JSON.stringify(entry)}\n`);
    return true;
  });
  if (sent) {
    const window =
      a.repo === ALL_REPOS ? ALERT_WINDOW : orchestratorWindowName(a.repo);
    a.notify(["--status", "waiting", "--slug", window, "--reason", a.text]);
  }
  return sent;
}

/** The executive's once-a-day budget alert on the single home, naming the pipelines that spent it. */
export function alertBudgetOnce(
  now: Date,
  notify: (args: string[]) => void,
  home: string = managerHome(),
  read?: ReadConfigFile,
): boolean {
  const cap = readManagerConfig(read).dailyBudgetUsd;
  const { total, byName } = spendToday(readEntries(home), now);
  const top = [...byName.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, NAMED_SPENDERS)
    .map(([name, c]) => `${name} ${usd(c)}`)
    .join(", ");
  const spent = `${usd(total)} spent: ${top || "no named pipeline"}`;
  return alertLimitOnce({
    at: "budget",
    home,
    repo: ALL_REPOS,
    now,
    notify,
    text: `executive reviews hit today's ${usd(cap)} limit (${spent}); further reviews wait for you`,
    resetAt: "",
  });
}
