/**
 * The detached body of one judgment: one `flow-claude-headless` call with
 * read-only tools, a `judge.json` that is always written, a `verdict.json`
 * only when the reply holds a JSON object, then Finish in the same process.
 * No retry: a call with no verdict is escalated by Finish.
 */

import * as path from "node:path";
import {
  DECISION_FILES,
  decisionDir,
  readDecisionMeta,
  transitionDecision,
} from "./decision-store";
import { finishDecision } from "./exec-review-finish";
import {
  execHeadlessArgv,
  readHeadlessResult,
  resolveExecModel,
  type ExecReviewDeps,
} from "./exec-review-shared";
import { parseStructured } from "./structured-response";
import { readState } from "./state";

export {
  canStart,
  isStale,
  MAX_CONCURRENT_JUDGMENTS,
  startJudge,
} from "./exec-review-queue";

const RESULT_FILE = "judge-result.json";

export function runJudge(
  home: string,
  id: string,
  deps: ExecReviewDeps,
): number {
  const meta = readDecisionMeta(home, id);
  if (meta === null || meta.state !== "running") return 0;
  const dir = decisionDir(home, id);
  const state = readState(meta.slug, deps.stateDir);
  const { model, effort } = resolveExecModel(state?.epic?.slug, deps);
  const out = path.join(dir, RESULT_FILE);
  const started = deps.now().getTime();
  const envelope = deps.spawnHeadless(
    execHeadlessArgv({
      promptPath: path.join(dir, DECISION_FILES.packet),
      out,
      decisionId: id,
      model,
      effort,
      addDirs: [home],
    }),
    { cwd: state?.worktree ?? home },
  );
  if (readDecisionMeta(home, id)?.state !== "running") return 0;
  const text =
    envelope.ran === true
      ? readHeadlessResult(envelope, out, deps.readFile)
      : null;
  const parsed = text === null ? null : parseStructured(text, {});
  if (parsed?.ok) {
    deps.writeFile(
      path.join(dir, DECISION_FILES.verdict),
      JSON.stringify(parsed.value),
    );
  }
  deps.writeFile(
    path.join(dir, DECISION_FILES.judge),
    JSON.stringify({
      exitCode: envelope.ran === true ? 0 : 1,
      costUsd: envelope.total_cost_usd ?? null,
      ms: deps.now().getTime() - started,
      verdictReturned: parsed?.ok === true,
      timedOut: envelope.skipReason === "claude-timeout",
    }),
  );
  if (transitionDecision(home, id, ["running"], { state: "landed" }) === null) {
    return 0;
  }
  finishDecision({ repo: meta.repo, decisionId: id }, deps);
  return 0;
}
