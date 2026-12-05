/**
 * One racing starter for `exec-review-start-race.test.ts`: waits for a shared
 * instant, tries to start one decision through the real start lock, and prints
 * the result kind. The spawn is a stub, so nothing is launched.
 * Usage: bun <this> <stateDir> <managerHome> <repo> <decisionId> <startAtMs> <budgetUsd>
 */

import { startJudge } from "./exec-review-queue";
import { defaultExecDeps } from "./exec-review-shared";
import { repoManagerHome } from "./manager-home";

const [stateDir, managerHome, repo, id, startAt, budget] =
  process.argv.slice(2);

const deps = {
  ...defaultExecDeps(),
  stateDir,
  managerHome,
  readConfig: () => ({ manager: { dailyBudgetUsd: Number(budget) } }),
  spawnDetached: () => ({ pid: 4242 }),
};

while (Date.now() < Number(startAt)) {
  // spin to the shared start instant
}
const result = startJudge(repoManagerHome(repo, managerHome), id, deps);
process.stdout.write(`${result.kind}\n`);
