/**
 * The Google-plan and fixed-step rows of `flow config models`. Pure over an
 * injected config reader: every value comes from the same describer or
 * constant the runtime uses, so the view cannot disagree with a real run.
 * Imports no top-level `bin/*.ts` helper (a lib module must not); the
 * blind-judge defaults come from `./deliberate-defaults`, shared with
 * flow-deliberate.
 */

import {
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  DEFAULT_TIMEOUT_SEC,
} from "./deliberate-defaults";
import {
  collectDelegateModelWarnings,
  describeDelegateModel,
  DELEGATED_SCOUT_TIMEOUT,
  type DelegateSurface,
} from "./delegate-models";
import {
  collectDelegateTimeoutWarnings,
  describeDelegateTimeout,
  GEMINI_LENS_RETRY_TIMEOUT,
  godurToSec,
  type DelegateTimeoutSurface,
} from "./delegate-timeouts";
import {
  describeResearchModels,
  describeResearchTimeout,
  researchGiveUpSec,
} from "./research-defaults";
import { judgeGiveUpSec, maxElapsedSec } from "./delegate-step-limits";
import { giveUpSec } from "./review-bg-state";
import {
  HELPER_BUDGET_CAP_MS,
  lensWaveBudget,
  REROUTE_SLACK_MS,
} from "./delegated-lens-plan";
import { readEffortsConfig } from "./efforts-config";
import {
  readDefaultModel,
  readPhaseModel,
  type ReadConfigFile,
} from "./models-config";
import { resolveManagerModelEffort } from "./epic-manager-model";
import { EXEC_TIMEOUT_SEC } from "./exec-review-shared";
import {
  CRITIC_EFFORT,
  CRITIC_MODEL,
  CRITIC_TIMEOUT_SEC,
} from "./ui-critique-run";
import { JUDGE_EFFORT, JUDGE_MODEL, JUDGE_TIMEOUT_SEC } from "./explain-judge";
import { FALLBACK_EFFORT, FALLBACK_MODEL } from "./plan-review-fallback";

export type GoogleStepRow = {
  kind: "google";
  phase: string;
  /** `off (Claude sub-agent)` when the step is not delegated. */
  model: string;
  modelSource: string;
  /** Google-plan models carry their tier in the model name. */
  effort: string;
  effortSource: string;
  /** The config key that sets the model, or null when none is per-step. */
  modelKey: string | null;
  limit: string;
  limitSource: string;
  /** The config key that sets the limit, or null when it is fixed. */
  limitKey: string | null;
  /** Seconds the waiter allows before giving up, when the step has one. */
  giveUpSec: number | null;
};

export type FixedStepRow = {
  kind: "fixed";
  phase: string;
  model: string;
  modelSource: string;
  effort: string;
  effortSource: string;
  limit: string;
  limitSource: string;
  reason: string;
};

const OFF = "off (Claude sub-agent)";
const TIER_IN_NAME = "tier in the model name";
const TIER_SOURCE = "model name";
const fmtSec = (s: number): string => (s % 60 === 0 ? `${s / 60}m` : `${s}s`);

function model(
  surface: DelegateSurface,
  read: ReadConfigFile,
): { model: string; modelSource: string } {
  const d = describeDelegateModel(surface, read);
  return d.value === null
    ? { model: OFF, modelSource: d.source }
    : { model: d.value, modelSource: d.source };
}

function step(
  phase: string,
  surface: DelegateSurface,
  timeout: DelegateTimeoutSurface,
  read: ReadConfigFile,
  giveUp: ((limitSec: number) => number) | null,
): GoogleStepRow {
  const t = describeDelegateTimeout(timeout, read);
  return {
    kind: "google",
    phase,
    ...model(surface, read),
    effort: TIER_IN_NAME,
    effortSource: TIER_SOURCE,
    modelKey: `delegate.models.${surface}`,
    limit: t.value,
    limitSource: t.source,
    limitKey: `delegate.timeouts.${timeout}`,
    giveUpSec: giveUp ? giveUp(godurToSec(t.value)) : null,
  };
}

export function buildGoogleStepRows(
  read: ReadConfigFile,
  config: unknown,
): GoogleStepRow[] {
  const research = describeResearchModels(config);
  const researchLimit = describeResearchTimeout(config);
  const researchRow = (
    phase: string,
    m: { model: string; source: string },
  ): GoogleStepRow => ({
    kind: "google",
    phase,
    model: m.model,
    modelSource: m.source,
    effort: TIER_IN_NAME,
    effortSource: TIER_SOURCE,
    modelKey: null,
    limit: researchLimit.value,
    limitSource: researchLimit.source,
    limitKey: "research.timeout",
    giveUpSec: researchGiveUpSec(godurToSec(researchLimit.value)),
  });

  // Read-only: describe, never resolve (resolve writes stderr notices and
  // fills process-global warn-once sets).
  const sec = (surface: DelegateTimeoutSurface): number =>
    godurToSec(describeDelegateTimeout(surface, read).value);
  const reviewers = { r1: sec("planReview"), r2: sec("planReviewSecond") };
  const judgeA = sec("blindSurvey");
  const judgeB = sec("blindSurveySecond");
  const lensSec = sec("claudeLenses");
  const wave = lensWaveBudget({ lensSec, rerouteSec: sec("lensReroute") });
  const waveSec = Math.min(wave.budgetMs, HELPER_BUDGET_CAP_MS) / 1000;
  const capMin = HELPER_BUDGET_CAP_MS / 60000;
  const lensCut = wave.primaryMs < lensSec * 1000;
  const rerouteCut = wave.rerouteCapMs > wave.budgetMs - REROUTE_SLACK_MS;

  return [
    step("review-lens (Gemini)", "reviewLens", "reviewLens", read, (s) =>
      giveUpSec("gemini-lens", s),
    ),
    step("intent-guess (Gemini)", "intentGuess", "intentGuess", read, (s) =>
      giveUpSec("gemini-intent-guess", s),
    ),
    (() => {
      const r = step("lens-reroute", "lensReroute", "lensReroute", read, null);
      return {
        ...r,
        limitSource: rerouteCut
          ? `${r.limitSource}; the ${capMin}-minute wave budget leaves the re-run less once the first call has run`
          : r.limitSource,
        giveUpSec: waveSec,
      };
    })(),
    researchRow("research-gather", research.gather),
    researchRow("research-refute", research.refute),
    researchRow("research-refute-fallback", research.refuteFallback),
    {
      ...step("plan-review-1", "planReview", "planReview", read, null),
      giveUpSec: maxElapsedSec("standard", reviewers),
    },
    {
      ...step(
        "plan-review-2",
        "planReviewSecond",
        "planReviewSecond",
        read,
        null,
      ),
      giveUpSec: maxElapsedSec("deep", reviewers),
    },
    {
      ...step("blind-survey-1", "blindSurvey", "blindSurvey", read, null),
      giveUpSec: judgeGiveUpSec(judgeA, judgeB),
    },
    {
      ...step(
        "blind-survey-2",
        "blindSurveySecond",
        "blindSurveySecond",
        read,
        null,
      ),
      giveUpSec: judgeGiveUpSec(judgeA, judgeB),
    },
    (() => {
      const r = step(
        "claude-lenses (delegated)",
        "claudeLenses",
        "claudeLenses",
        read,
        null,
      );
      return {
        ...r,
        limit: lensCut ? fmtSec(Math.floor(wave.primaryMs / 1000)) : r.limit,
        limitSource: lensCut
          ? `${r.limitSource}; cut to fit the ${capMin}-minute wave budget`
          : r.limitSource,
        giveUpSec: waveSec,
      };
    })(),
    {
      kind: "google",
      phase: "scout (delegated)",
      ...model("scout", read),
      effort: TIER_IN_NAME,
      effortSource: TIER_SOURCE,
      modelKey: "delegate.models.scout",
      limit: DELEGATED_SCOUT_TIMEOUT,
      limitSource: "fixed: inside one foreground 10-minute tool call",
      limitKey: null,
      giveUpSec: null,
    },
  ];
}

export function buildFixedStepRows(read: ReadConfigFile): FixedStepRow[] {
  const manager = resolveManagerModelEffort({ read });
  const judgeModel = readDefaultModel(read);
  const managerModelSet = readPhaseModel("manager", read) !== undefined;
  const managerEffortSet = readEffortsConfig(read).manager !== undefined;
  return [
    {
      kind: "fixed",
      phase: "blind-judge",
      model: judgeModel ?? DEFAULT_MODEL,
      modelSource: judgeModel
        ? "config (models.default)"
        : `built-in (${DEFAULT_MODEL})`,
      effort: DEFAULT_EFFORT,
      effortSource: "built-in",
      limit: fmtSec(DEFAULT_TIMEOUT_SEC),
      limitSource: "built-in",
      reason:
        "a flow-deliberate flag overrides each; no config key (candidate follow-up)",
    },
    {
      kind: "fixed",
      phase: "ui-design-critic",
      model: CRITIC_MODEL,
      modelSource: "fixed",
      effort: CRITIC_EFFORT,
      effortSource: "fixed",
      limit: fmtSec(CRITIC_TIMEOUT_SEC),
      limitSource: "fixed",
      reason: "capped at $3 per run; no config key (candidate follow-up)",
    },
    {
      kind: "fixed",
      phase: "explanation-judge",
      model: JUDGE_MODEL,
      modelSource: "fixed",
      effort: JUDGE_EFFORT,
      effortSource: "fixed",
      limit: fmtSec(JUDGE_TIMEOUT_SEC),
      limitSource: "fixed",
      reason: "capped at $0.25 per run; no config key (candidate follow-up)",
    },
    {
      kind: "fixed",
      phase: "plan-review-fallback",
      model: FALLBACK_MODEL,
      modelSource: "fixed",
      effort: FALLBACK_EFFORT,
      effortSource: "fixed",
      limit: "rest of reviewer 2's slot",
      limitSource: "derived from delegate.timeouts.planReviewSecond",
      reason: "runs only when the Google plan cannot serve reviewer 2",
    },
    {
      kind: "fixed",
      phase: "epic-manager",
      model: manager.model,
      modelSource: managerModelSet
        ? "config (models.manager)"
        : `built-in (${manager.model})`,
      effort: manager.effort,
      effortSource: managerEffortSet
        ? "config (efforts.manager)"
        : `built-in (${manager.effort})`,
      limit: fmtSec(EXEC_TIMEOUT_SEC),
      limitSource: "fixed",
      reason: "decision-call limit is not configurable",
    },
    {
      kind: "fixed",
      phase: "gemini-lens retry",
      model: "same as review-lens (Gemini)",
      modelSource: "delegate.models.reviewLens",
      effort: "tier in the model name",
      effortSource: "model name",
      limit: GEMINI_LENS_RETRY_TIMEOUT,
      limitSource: "fixed",
      reason:
        "the diff-only retry after a refused tool call or an exhausted output budget; not configurable",
    },
  ];
}

/** Every config notice the Google-plan steps would print at run time, in one list. */
export function collectStepWarnings(
  read: ReadConfigFile,
  config: unknown,
): string[] {
  const warnings = [
    ...collectDelegateModelWarnings(read),
    ...collectDelegateTimeoutWarnings(read),
  ];
  const t = describeResearchTimeout(config);
  if (t.warning !== undefined) warnings.push(t.warning);
  describeResearchModels(config, (line) =>
    warnings.push(line.replace(/^flow-research-run: /, "")),
  );
  return warnings;
}
