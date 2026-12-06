/**
 * One real process for `exec-review-prepare-race.test.ts`, with nothing
 * launched and no real home directory: a `prepare` that stalls inside its
 * snapshot, or a queue `pass` whose clock runs ahead. Each waits for a shared
 * instant and prints one JSON line.
 * Usage: bun <this> prepare <stateDir> <managerHome> <homeDir> <slug> <startAtMs> <stallMs>
 *        bun <this> pass <stateDir> <managerHome> <homeDir> <repo> <startAtMs> <clockSkewMs>
 */

import * as fs from "node:fs";
import { decisionsRoot, listDecisions } from "./decision-store";
import { reapStale } from "./exec-review-finish";
import { prepareDecision } from "./exec-review-plan";
import { defaultExecDeps, type ExecReviewDeps } from "./exec-review-shared";
import { repoManagerHome } from "./manager-home";

const [mode, stateDir, managerHome, homeDir, target, startAt, extra] =
  process.argv.slice(2);

const deps: ExecReviewDeps = {
  ...defaultExecDeps(),
  stateDir,
  managerHome,
  homeDir,
  readConfig: () => undefined,
  recordEvent: () => {},
  notify: () => {},
  spawnDetached: () => ({ pid: 4242 }),
  preconditions: {
    fileExists: () => true,
    lineCount: () => 1000,
    lint: () => [],
  },
};

while (Date.now() < Number(startAt)) {
  // spin to the shared start instant
}

if (mode === "prepare") {
  // The pipeline carries a PR, so the snapshot calls fetchPr: stall there, after the decision exists and before its snapshot is recorded.
  deps.fetchPr = () => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(extra));
    return null;
  };
  const r = prepareDecision({ slug: target, kind: "plan", watch: false }, deps);
  process.stdout.write(`${JSON.stringify(r)}\n`);
} else {
  const home = repoManagerHome(target, managerHome);
  const deadline = Date.now() + 10_000;
  const skew = Number(extra);
  const waiting = () =>
    fs.existsSync(decisionsRoot(home)) &&
    listDecisions(home).some((d) => d.snapshotAt === undefined);
  // Run the pass while a decision is waiting on its snapshot.
  while (Date.now() < deadline && !waiting()) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  const sawWindow = waiting();
  const reaped = reapStale(home, {
    ...deps,
    now: () => new Date(Date.now() + skew),
  });
  const states = listDecisions(home).map((d) => [d.id, d.state]);
  process.stdout.write(`${JSON.stringify({ sawWindow, reaped, states })}\n`);
}
