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
  type DecisionMeta,
} from "./decision-store";
import { judgeRoot } from "./exec-review-docs";
import { finishDecision } from "./exec-review-finish";
import { logPayload, type JudgeRecord } from "./exec-review-outcome";
import { withFinishLock } from "./exec-review-reap";
import {
  execHeadlessArgv,
  readHeadlessResult,
  resolveExecModel,
  type ExecReviewDeps,
} from "./exec-review-shared";
import { claimManagerLogKey } from "./manager-log";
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
    { cwd: state ? judgeRoot(state) : home },
  );
  const text =
    envelope.ran === true
      ? readHeadlessResult(envelope, out, deps.readFile)
      : null;
  const parsed = text === null ? null : parseStructured(text, {});
  const judge = {
    exitCode: envelope.ran === true ? 0 : 1,
    costUsd: envelope.total_cost_usd ?? null,
    ms: deps.now().getTime() - started,
    verdictReturned: parsed?.ok === true,
    timedOut: envelope.skipReason === "claude-timeout",
  };
  // The check, both files and the transition share one hold of the finish lock, so an outside finish cannot record an outcome between them.
  const landed = withFinishLock(
    home,
    id,
    () => {
      if (readDecisionMeta(home, id)?.state !== "running") return false;
      if (parsed?.ok) {
        deps.writeFile(
          path.join(dir, DECISION_FILES.verdict),
          JSON.stringify(parsed.value),
        );
      }
      deps.writeFile(
        path.join(dir, DECISION_FILES.judge),
        JSON.stringify(judge),
      );
      return (
        transitionDecision(home, id, ["running"], { state: "landed" }) !== null
      );
    },
    { timeoutMs: 30_000, pollMs: 25 },
  );
  if (!landed) {
    recordLateCost(home, meta, judge, state?.epic?.slug, deps);
    return 0;
  }
  finishDecision({ repo: meta.repo, decisionId: id }, deps);
  return 0;
}

/** The call returned after its decision was ended from outside: only its cost is left to record, once, on a line the exchange and call counts ignore. */
function recordLateCost(
  home: string,
  meta: DecisionMeta,
  judge: JudgeRecord,
  epic: string | undefined,
  deps: ExecReviewDeps,
): void {
  if (typeof judge.costUsd !== "number" || !(judge.costUsd > 0)) return;
  claimManagerLogKey(
    meta.slug,
    {
      ts: deps.now().toISOString(),
      kind: "decision-cost",
      repo: meta.repo,
      slug: meta.slug,
      ...(epic ? { epic } : {}),
      key: `decision-cost:${meta.id}`,
      decision: logPayload({
        home,
        meta,
        i: {
          action: "no-verdict",
          normalized: null,
          reason:
            "the call returned after its decision was ended from outside; only its cost is recorded",
          recommendation: "",
        },
        judge,
        raw: null,
      }),
    },
    { home },
  );
}
