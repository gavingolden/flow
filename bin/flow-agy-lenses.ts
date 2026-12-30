#!/usr/bin/env bun
/**
 * Delegated review lenses for `/flow-pr-review`: runs the review lenses a
 * recorded recall check cleared (or the user opted in via `delegate.lenses`)
 * on Claude Opus through the user's idle Google AI Ultra quota (agy) instead
 * of as Claude Task agents, and tells the supervisor which lenses it could
 * NOT deliver so it Task-spawns exactly those. No lens is ever silently
 * dropped: delegated ∪ fallback == the requested `--lenses`. A requested lens
 * the full run no longer routes to agy (the cooldown armed or the config
 * changed since `--plan-only`) is a `fallback` lens carrying its route reason.
 *
 * Modeled on `bin/flow-gemini-lens.ts` (the additive Gemini lens): pre-clean,
 * write-only-on-success, branch on `ran` / a schema-valid payload (never the
 * exit code — agy can exit 0 with an empty body), a `Deps` seam for tests.
 *
 *   flow-agy-lenses --worktree <dir> --skill-dir <flow-pr-review skill dir>
 *                   --lenses <csv> [--plan-only] [--slug <slug>] [--config <path>]
 *
 * `--plan-only` prints `{routes}` and exits with NO agy call (instant): the
 * supervisor uses it to Task-spawn the `task`-routed lenses in parallel with
 * the agy wave, then passes ONLY the agy-routed lenses to the full run. It
 * also records the routes (empty `delegated`/`fallback`) so a cooldown or
 * Fable keep reaches telemetry even when no lens goes to agy. The full run prints
 * `{model, routes, delegated, fallback, cooldownArmed, budgetSec, limitsSec}` and writes the same
 * record (merged across waves of one review) to `.flow-tmp/agy-lenses-result.json`.
 *
 * Prompt inputs come from the on-disk review-prep artifacts. `paths.fetch` is
 * deliberately NEVER read: it carries reviewer comments, and showing those to
 * a lens breaks Step 3's anti-anchoring rule. The PR title/body/base branch
 * come from one `gh pr view`; the repo checklist from the BASE branch via
 * `git show origin/<base>`, never the working tree.
 *
 * Exit codes: 0 on every graceful path (callers branch on the envelope); 2 on
 * a usage error.
 */

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  decodeLensArtifact,
  classifyUnusableLensRun,
  projectLensFindings,
  AGENT_FINDINGS_JSON_SCHEMA,
  lensSchemaFor,
} from "./lib/agy-lens-core";
import {
  armCooldown,
  quotaResetMs,
  readCooldown,
  shouldArmCooldown,
} from "./lib/agy-cooldown";
import {
  classifyAgyFailure,
  isContentFilterText,
} from "./lib/agy-failure-class";
import { keepRefusalEvidence } from "./lib/agy-refusal-cache";
import { agyLensesScratchDir, rmdirIfEmpty } from "./lib/helper-scratch";
import { flowCacheDir } from "./lib/paths";
import {
  coverageText,
  EMBED_MAX_BYTES,
  fitDiffToBytes,
  type DiffFiles,
} from "./lib/diff-parts";
import {
  mergeAgyLensesRecord,
  parseAgyLensesRecord,
  type AgyLensesRecord,
  type AgyLensesStdout,
  type DelegatedLensResult,
  type FallbackLensResult,
} from "./lib/agy-lenses-record";
import {
  DELEGATABLE_LENSES,
  resolveDelegateModel,
  resolveDelegatedLenses,
  type DelegatableLens,
} from "./lib/delegate-models";
import { classifyDelegateSkip } from "./lib/delegate-skip-class";
import { godurToSec, resolveDelegateTimeout } from "./lib/delegate-timeouts";
import {
  HELPER_BUDGET_CAP_MS,
  lensWaveBudget,
  planLensRoutes,
  REROUTE_SLACK_MS,
  rerouteTask,
  rerouteTimeout,
  shouldReroute,
  type LensRoute,
  type LensWaveBudget,
} from "./lib/delegated-lens-plan";
import { buildDelegatedLensPrompt } from "./lib/lens-prompt";
import {
  defaultReadConfigFile,
  type ReadConfigFile,
} from "./lib/models-config";
import { resolveRouting } from "./lib/model-routing-table";
import { readConfigModels } from "./lib/read-config-models";
import { resolveSlugAmbient } from "./lib/session-identity";
import { readState, type PipelineState } from "./lib/state";
import {
  run as runFanoutCli,
  type EntryResult,
  type FanoutResult,
  type ManifestEntry,
} from "./flow-delegate-fanout";
import { route as routeStaticAnalysis } from "./flow-pr-agent-lens";

export type Args = {
  worktree: string;
  skillDir: string;
  lenses: DelegatableLens[];
  planOnly: boolean;
  slug?: string;
  config?: string;
  /** Retry route for a lens Anthropic safeguards stopped; see safeguards-stop-retry.md. */
  forceRoute?: "safeguards-retry";
};

const USAGE =
  "usage: flow-agy-lenses --worktree <dir> --skill-dir <flow-pr-review skill dir> --lenses <csv> [--plan-only] [--slug <slug>] [--config <path>] [--force-route safeguards-retry]";

export function parseArgs(argv: string[]): Args | { error: string } {
  const out: Partial<Args> & { lensesCsv?: string } = { planOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--plan-only") {
      out.planOnly = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      return { error: `${flag} requires a value` };
    }
    switch (flag) {
      case "--worktree":
        out.worktree = value;
        break;
      case "--skill-dir":
        out.skillDir = value;
        break;
      case "--lenses":
        out.lensesCsv = value;
        break;
      case "--slug":
        out.slug = value;
        break;
      case "--config":
        out.config = value;
        break;
      case "--force-route":
        if (value !== "safeguards-retry") {
          return {
            error: `--force-route accepts only 'safeguards-retry', got '${value}'`,
          };
        }
        out.forceRoute = value;
        break;
      default:
        return { error: `unknown flag: ${flag}` };
    }
    i++;
  }
  if (out.worktree === undefined) return { error: "--worktree is required" };
  if (out.skillDir === undefined) return { error: "--skill-dir is required" };
  if (out.lensesCsv === undefined) return { error: "--lenses is required" };
  const lenses: DelegatableLens[] = [];
  for (const name of out.lensesCsv.split(",").map((s) => s.trim())) {
    if (name === "") continue;
    const known = DELEGATABLE_LENSES.find((l) => l === name);
    if (known === undefined) {
      return {
        error: `unknown lens '${name}' — expected one of: ${DELEGATABLE_LENSES.join(", ")}`,
      };
    }
    if (!lenses.includes(known)) lenses.push(known);
  }
  if (lenses.length === 0) return { error: "--lenses names no lens" };
  return {
    worktree: out.worktree,
    skillDir: out.skillDir,
    lenses,
    planOnly: out.planOnly ?? false,
    slug: out.slug,
    config: out.config,
    forceRoute: out.forceRoute,
  };
}

export type PrMeta = {
  number: number;
  title: string;
  body: string;
  baseRefName: string;
};

export type Deps = {
  readConfig: ReadConfigFile;
  resolveSlug: () => string | null;
  loadState: (slug: string) => PipelineState | null;
  // null when the file is absent or unreadable.
  readFile: (path: string) => string | null;
  writeFile: (path: string, contents: string, mode?: number) => void;
  removeFile: (path: string) => void;
  removeDir: (dir: string) => void;
  mkdirp: (dir: string, mode?: number) => void;
  listDir: (dir: string) => string[];
  // Where a refused lens's prompt and raw output are kept after the scratch
  // cleanup; tests inject a tmpdir because flowCacheDir() is the real cache.
  refusalCacheDir: string;
  ghPrView: (pr: number, cwd: string) => PrMeta | null;
  gitShow: (spec: string, cwd: string) => string | null;
  runFanout: (
    manifest: ManifestEntry[],
    opts: { concurrency: number; manifestPath: string; outPath: string },
  ) => Promise<FanoutResult>;
  readCooldown: () => { live: boolean; until?: string };
  armCooldown: (classes: string[], resetMs: number | null) => void;
  writeOut: (line: string) => void;
  now: () => number;
};

const tmp = (worktree: string, name: string) =>
  join(worktree, ".flow-tmp", name);
const scratch = (worktree: string, name: string) =>
  join(agyLensesScratchDir(worktree), name);

function fileConfigReader(path: string): ReadConfigFile {
  return () => {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return undefined;
    }
  };
}

// The Task path's model for a lens, so a Fable session is detectable. A
// resolved "" is the uncapped-inherit case (bug-detection): the session model
// from state, when there is one.
function taskModelResolver(
  read: ReadConfigFile,
  state: PipelineState | null,
): (lens: DelegatableLens) => string | null {
  const config = readConfigModels(read);
  const rows = resolveRouting({ state, config });
  return (lens) => {
    const row = rows.find((r) => r.phase === `review-lens:${lens}`);
    if (row?.model) return row.model;
    return state?.model ?? null;
  };
}

type PrepInputs = {
  pr: number;
  agentPromptsMd: string;
  conventionalCommentsMd: string;
  meta: PrMeta;
  repoChecklistMd: string | null;
  commitMessages: string;
  diff: string;
  diffCopy: "whole" | "shortened";
  intentComments: string;
  changedFiles: string[];
  reviewScope: string;
  reviewStartedAt: string | null;
  tension: boolean;
  staticAnalysis: unknown;
  productBrief: { path: string | null; text: string | null };
};

function deltaScopeText(scope: Record<string, unknown>): string {
  const base7 = String(scope.base_sha ?? "").slice(0, 7);
  const head7 = String(scope.head_sha ?? "").slice(0, 7);
  const files = Array.isArray(scope.delta_files)
    ? (scope.delta_files as string[])
    : [];
  const counted = scope.diff_files as DiffFiles | undefined;
  const count = counted ? `\n${coverageText(counted)}.` : "";
  return `Delta re-entry: the diff below covers only ${base7}..${head7} (${files.length} files). Read every listed file in full; findings must still cite PR-touched lines. If a delta hunk changes a contract used by unchanged PR files, report it as a finding — do not assume the earlier review covered it.\n${files.join("\n")}${count}`;
}

function fullScopeText(scope: Record<string, unknown>): string {
  const files = scope.diff_files as DiffFiles | undefined;
  return files ? `Full PR diff: ${coverageText(files)}.` : "Full PR diff.";
}

// Throws on a missing critical input; the caller turns that into a per-wave
// `agy-prep-failed` fallback for every agy-routed lens.
function loadInputs(args: Args, deps: Deps): PrepInputs {
  const need = (path: string): string => {
    const text = deps.readFile(path);
    if (text === null) throw new Error(`missing ${path}`);
    return text;
  };
  const prep = JSON.parse(need(tmp(args.worktree, "review-prep.json")));
  const paths = prep.paths as Record<string, string>;
  const scope = JSON.parse(deps.readFile(paths.review_scope) ?? "{}") as Record<
    string,
    unknown
  >;
  const meta = deps.ghPrView(prep.pr, args.worktree);
  if (meta === null) throw new Error("gh pr view failed");
  const fullDiff = need(paths.diff);
  // Each lens prompt travels as one command argument.
  const diff = fitDiffToBytes(fullDiff, EMBED_MAX_BYTES, prep.pr);
  const changedFiles = Array.isArray(scope.pr_files)
    ? (scope.pr_files as string[])
    : (diff.match(/^diff --git a\/(\S+)/gm) ?? []).map((l) =>
        l.replace(/^diff --git a\//, ""),
      );
  let staticAnalysis: unknown = null;
  try {
    staticAnalysis = JSON.parse(need(paths.static_analysis));
  } catch {
    staticAnalysis = null;
  }
  const brief = scope.product_brief as
    | { found?: boolean; path?: string }
    | undefined;
  const briefPath = brief?.found === true ? (brief.path ?? null) : null;
  return {
    pr: prep.pr,
    agentPromptsMd: need(join(args.skillDir, "references", "agent-prompts.md")),
    conventionalCommentsMd: need(
      join(args.skillDir, "references", "conventional-comments.md"),
    ),
    meta,
    repoChecklistMd: deps.gitShow(
      `origin/${meta.baseRefName}:.flow/review-checklist.md`,
      args.worktree,
    ),
    commitMessages: deps.readFile(paths.commits) ?? "(none)",
    diff,
    diffCopy: diff === fullDiff ? "whole" : "shortened",
    intentComments: deps.readFile(paths.intent_comments) ?? "(none)",
    changedFiles,
    reviewScope:
      scope.scope === "delta" ? deltaScopeText(scope) : fullScopeText(scope),
    reviewStartedAt:
      typeof scope.started_at === "string" ? scope.started_at : null,
    tension: prep.prompt_interpretation_tension === true,
    staticAnalysis,
    productBrief: {
      path: briefPath,
      text: briefPath === null ? null : deps.readFile(briefPath),
    },
  };
}

function staticFacts(sa: unknown, lens: DelegatableLens): string {
  if (sa === null) {
    return "(static analysis was not available this run — reason from the diff alone)";
  }
  try {
    return JSON.stringify(routeStaticAnalysis(sa as never, lens));
  } catch {
    return "(static analysis could not be routed for this lens — reason from the diff alone)";
  }
}

// An environment skip never spent quota, so it must never arm the cooldown.
// This check stays first: flow-delegate stamps agy-not-found with
// failureClass "unknown", which is an arming class. Anything dispatched takes
// the delegate's own classification, else is re-derived from its diagnostics.
function failureClass(skipReason: string, e: Partial<EntryResult>): string {
  if (classifyDelegateSkip(skipReason) === "environment") return "environment";
  if (e.failureClass !== undefined) return e.failureClass;
  return classifyAgyFailure({
    skipReason,
    stderrTail: e.stderrTail,
    agyError: e.agyError,
    agyStatus: e.agyStatus,
  });
}

// What one lens contributed: exactly one of `delegated` / `fallback`, plus the
// PRIMARY run's failure class and diagnostic text (the cooldown only ever
// sees the primary rung; a Gemini re-run failure never counts).
type LensOutcome = {
  delegated?: DelegatedLensResult;
  fallback?: FallbackLensResult;
  cls?: string;
  refused: boolean;
  failureTexts: string[];
};

// Classifies one fan-out entry for one lens: a delegated result (and the
// `agent-output-<lens>.json` write) on success, else a fallback.
function classifyEntry(
  deps: Deps,
  args: Args,
  lens: DelegatableLens,
  e: EntryResult | undefined,
  rawPath: string,
  model: string,
  diffCopy: PrepInputs["diffCopy"],
): LensOutcome {
  const fail = (
    reason: string,
    cls: string,
    refused = false,
    failureTexts: string[] = [],
  ): LensOutcome => ({
    fallback: { lens, reason, skipClass: classifyDelegateSkip(reason) },
    cls,
    refused,
    failureTexts,
  });
  if (e === undefined) return fail("agy-fanout-failed", "environment");
  if (!e.ran) {
    const skipReason = e.skipReason ?? "agy-skip";
    const cls = failureClass(skipReason, e);
    // A quota hit gets its own reason so the Step 12 report can say so
    // instead of a generic "the Google-plan run failed".
    const reason =
      cls === "quota-exhausted" || cls === "rate-limited"
        ? "agy-quota-exhausted"
        : cls === "content-filtered"
          ? "agy-content-filtered"
          : skipReason;
    return fail(reason, cls, cls === "content-filtered", [
      e.agyError ?? "",
      e.stderrTail ?? "",
    ]);
  }
  let raw = "";
  try {
    raw = deps.readFile(e.artifactPath ?? rawPath) ?? "";
  } catch {
    raw = "";
  }
  const decoded = decodeLensArtifact(raw);
  if (!decoded.ok) {
    const unusable = classifyUnusableLensRun(raw, e);
    // A refusal can arrive as the reply itself; tools-denied still wins.
    const refusal = unusable !== "tools-denied" && isContentFilterText(raw);
    return fail(
      refusal ? "agy-content-filtered" : `agy-${unusable}`,
      refusal ? "content-filtered" : "empty-artifact",
      refusal,
    );
  }
  try {
    deps.writeFile(
      tmp(args.worktree, `agent-output-${lens}.json`),
      JSON.stringify(
        { ...projectLensFindings(decoded.value), diff_copy: diffCopy },
        null,
        2,
      ),
    );
  } catch {
    return fail("agy-finalize-failed", "environment");
  }
  return {
    delegated: {
      lens,
      findingCount: decoded.value.findings.length,
      decodedVia: decoded.via,
      durationSec: Math.round(e.durationSeconds ?? (e.durationMs ?? 0) / 1000),
      model,
    },
    refused: false,
    failureTexts: [],
  };
}

async function runDelegated(
  args: Args,
  deps: Deps,
  variant: string,
  agyLenses: DelegatableLens[],
  helperStartMs: number,
  budget: LensWaveBudget,
  primaryTimeout: string,
): Promise<{
  delegated: DelegatedLensResult[];
  fallback: FallbackLensResult[];
  classes: string[];
  failureTexts: string[];
  startedAt: string | null;
}> {
  const rerouteModel = resolveDelegateModel(
    "lensReroute",
    deps.readConfig,
  ) as string;
  const delegated: DelegatedLensResult[] = [];
  const fallback: FallbackLensResult[] = [];
  const classes: string[] = [];
  const failureTexts: string[] = [];
  const failAll = (reason: string, startedAt: string | null) => {
    for (const lens of agyLenses) {
      fallback.push({
        lens,
        reason,
        skipClass: classifyDelegateSkip(reason),
      });
      classes.push("environment");
    }
    return { delegated, fallback, classes, failureTexts, startedAt };
  };

  let inputs: PrepInputs;
  try {
    inputs = loadInputs(args, deps);
  } catch {
    return failAll("agy-prep-failed", null);
  }

  const primarySchema = lensSchemaFor(variant);
  const schemaPath = scratch(args.worktree, "agy-lenses.schema.json");
  const rerouteSchemaPath = scratch(args.worktree, "agy-reroute.schema.json");
  const scratchFiles = [schemaPath, rerouteSchemaPath];
  try {
    deps.mkdirp(agyLensesScratchDir(args.worktree));
    deps.writeFile(schemaPath, JSON.stringify(primarySchema.schema));
    deps.writeFile(
      rerouteSchemaPath,
      JSON.stringify(AGENT_FINDINGS_JSON_SCHEMA),
    );
  } catch {
    for (const p of scratchFiles) deps.removeFile(p);
    rmdirIfEmpty(agyLensesScratchDir(args.worktree), deps.removeDir);
    return failAll("agy-prep-failed", inputs.reviewStartedAt);
  }

  const writePrompt = (
    lens: DelegatableLens,
    promptPath: string,
    scratchpadField: boolean,
  ): void => {
    const checklistMd = deps.readFile(
      join(args.skillDir, "references", "checklists", `${lens}.md`),
    );
    if (checklistMd === null) throw new Error("missing checklist");
    deps.writeFile(
      promptPath,
      buildDelegatedLensPrompt({
        lens,
        agentPromptsMd: inputs.agentPromptsMd,
        checklistMd,
        conventionalCommentsMd: inputs.conventionalCommentsMd,
        repoChecklistMd: inputs.repoChecklistMd,
        prNumber: inputs.pr,
        prTitle: inputs.meta.title,
        prBody: inputs.meta.body,
        commitMessages: inputs.commitMessages,
        changedFiles: inputs.changedFiles,
        diff: inputs.diff,
        staticAnalysisFacts: staticFacts(inputs.staticAnalysis, lens),
        intentComments: inputs.intentComments,
        reviewScope: inputs.reviewScope,
        promptInterpretationTension: inputs.tension,
        productBriefPath: inputs.productBrief.path,
        productBriefText: inputs.productBrief.text,
        worktree: args.worktree,
        scratchpadField,
      }),
    );
  };

  // One single-entry fan-out. Each rung owns its manifest / fanout-out /
  // prompt / raw files so concurrent lens chains never share a scratch path.
  const fanOne = async (
    task: string,
    model: string,
    timeout: string,
    jsonSchema: string,
    promptPath: string,
    rawPath: string,
  ): Promise<EntryResult | undefined> => {
    const manifestPath = scratch(args.worktree, `${task}.manifest.json`);
    const fanoutOut = scratch(args.worktree, `${task}.fanout.json`);
    scratchFiles.push(promptPath, rawPath, manifestPath, fanoutOut);
    try {
      const result = await deps.runFanout(
        [
          {
            task,
            model,
            promptFile: promptPath,
            timeout,
            addDirs: [args.worktree],
            out: rawPath,
            outputFormat: "json",
            jsonSchema,
          },
        ],
        { concurrency: 1, manifestPath, outPath: fanoutOut },
      );
      return result.entries[0];
    } catch {
      return undefined;
    }
  };

  const runChain = async (lens: DelegatableLens): Promise<LensOutcome> => {
    const task = `agy-lens-${lens}`;
    const promptPath = scratch(args.worktree, `${task}.prompt`);
    const rawPath = scratch(args.worktree, `${task}.raw`);
    try {
      writePrompt(lens, promptPath, primarySchema.scratchpadField);
    } catch {
      scratchFiles.push(promptPath);
      return {
        fallback: {
          lens,
          reason: "agy-prep-failed",
          skipClass: classifyDelegateSkip("agy-prep-failed"),
        },
        cls: "environment",
        refused: false,
        failureTexts: [],
      };
    }
    const entry = await fanOne(
      task,
      variant,
      primaryTimeout,
      schemaPath,
      promptPath,
      rawPath,
    );
    const primary = classifyEntry(
      deps,
      args,
      lens,
      entry,
      rawPath,
      variant,
      inputs.diffCopy,
    );
    if (!primary.refused) return primary;

    // Evidence first: the re-run must never delay or lose the refusal record.
    keepRefusalEvidence(
      {
        dir: deps.refusalCacheDir,
        lens,
        promptPath,
        rawPath,
        now: new Date(deps.now()),
      },
      deps,
    );
    const reason = primary.fallback?.reason ?? "agy-content-filtered";
    if (!shouldReroute(variant, reason)) return primary;
    const stillFallback = (rerouteOutcome: string): LensOutcome => ({
      ...primary,
      fallback: { ...primary.fallback!, rerouteOutcome },
    });

    const timeout = rerouteTimeout(deps.now() - helperStartMs, budget);
    if (timeout === null) return stillFallback("skipped-no-time");
    const rerouteTaskName = rerouteTask(lens);
    const reroutePrompt = scratch(args.worktree, `${rerouteTaskName}.prompt`);
    try {
      writePrompt(lens, reroutePrompt, true);
    } catch {
      scratchFiles.push(reroutePrompt);
      return stillFallback("agy-prep-failed");
    }
    const rerouteRaw = scratch(args.worktree, `${rerouteTaskName}.raw`);
    const rerouteEntry = await fanOne(
      rerouteTaskName,
      rerouteModel,
      timeout,
      rerouteSchemaPath,
      reroutePrompt,
      rerouteRaw,
    );
    const rerun = classifyEntry(
      deps,
      args,
      lens,
      rerouteEntry,
      rerouteRaw,
      rerouteModel,
      inputs.diffCopy,
    );
    if (rerun.delegated !== undefined) {
      return {
        ...primary,
        fallback: undefined,
        delegated: {
          ...rerun.delegated,
          reroutedFrom: "agy-content-filtered",
        },
      };
    }
    return stillFallback(rerun.fallback?.reason ?? "agy-skip");
  };

  // The bug reviewer must read every part, which a shortened copy cannot
  // show: it goes back to Claude, which reads the diff by part. No class is
  // recorded, so the skip never affects the cooldown.
  const offPlan = (lens: DelegatableLens) =>
    lens === "bug-detection" && inputs.diffCopy === "shortened";
  if (agyLenses.some(offPlan)) {
    const reason = "agy-diff-shortened";
    fallback.push({
      lens: "bug-detection",
      reason,
      skipClass: classifyDelegateSkip(reason),
    });
  }
  const outcomes = await Promise.all(
    agyLenses.filter((l) => !offPlan(l)).map((lens) => runChain(lens)),
  );
  for (const o of outcomes) {
    if (o.delegated !== undefined) delegated.push(o.delegated);
    if (o.fallback !== undefined) fallback.push(o.fallback);
    if (o.cls !== undefined) classes.push(o.cls);
    failureTexts.push(...o.failureTexts);
  }
  for (const p of scratchFiles) deps.removeFile(p);
  rmdirIfEmpty(agyLensesScratchDir(args.worktree), deps.removeDir);
  return {
    delegated,
    fallback,
    classes,
    failureTexts,
    startedAt: inputs.reviewStartedAt,
  };
}

function isReviewGeminiOn(config: unknown): boolean {
  if (typeof config !== "object" || config === null) return false;
  const review = (config as Record<string, unknown>).review;
  if (typeof review !== "object" || review === null) return false;
  return (review as Record<string, unknown>).gemini === true;
}

// The wave's limits, resolved once from `delegate.timeouts.claudeLenses` and
// `lensReroute`. A forced safeguards-retry makes ONE Gemini call whose limit
// is `lensReroute`, capped like the wave so the helper ends inside its
// background call.
function resolveLensLimits(
  deps: Deps,
  forced: boolean,
): { budget: LensWaveBudget; primaryTimeout: string } {
  const lensStr = resolveDelegateTimeout("claudeLenses", deps.readConfig);
  const rerouteStr = resolveDelegateTimeout("lensReroute", deps.readConfig);
  const lensSec = godurToSec(lensStr);
  const rerouteSec = godurToSec(rerouteStr);
  const secs = (ms: number) => `${Math.floor(ms / 1000)}s`;
  if (forced) {
    const ms = Math.min(
      rerouteSec * 1000,
      HELPER_BUDGET_CAP_MS - REROUTE_SLACK_MS,
    );
    return {
      budget: {
        primaryMs: ms,
        rerouteCapMs: rerouteSec * 1000,
        budgetMs: ms + REROUTE_SLACK_MS,
      },
      primaryTimeout: ms === rerouteSec * 1000 ? rerouteStr : secs(ms),
    };
  }
  const budget = lensWaveBudget({ lensSec, rerouteSec });
  if (
    lensSec * 1000 + rerouteSec * 1000 + 2 * REROUTE_SLACK_MS >
    HELPER_BUDGET_CAP_MS
  ) {
    const capMin = HELPER_BUDGET_CAP_MS / 60000;
    const outcome =
      budget.primaryMs < lensSec * 1000
        ? `the lens limit is cut to ${Math.floor(budget.primaryMs / 1000)}s and the re-run gets what is left.`
        : `the lens limit stays ${lensStr}, but the re-run gets only what is left of the budget after the first call.`;
    console.error(
      `flow-agy-lenses: delegate.timeouts.claudeLenses (${lensStr}) + lensReroute (${rerouteStr}) exceed the ${capMin}-minute wave budget; ${outcome}`,
    );
  }
  return {
    budget,
    primaryTimeout:
      budget.primaryMs === lensSec * 1000 ? lensStr : secs(budget.primaryMs),
  };
}

export async function run(argv: string[], deps: Deps): Promise<number> {
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    console.error(`flow-agy-lenses: ${parsed.error}`);
    console.error(USAGE);
    return 2;
  }
  const helperStartMs = deps.now();

  // The safeguards retry runs the named lenses on the Gemini model even when
  // delegation is off, but only for an owner who opted into Gemini review
  // (`review.gemini === true`, the same gate the Gemini lens uses): a lens
  // that cannot go to Gemini is returned as a fallback, which the caller
  // records as a skip, never as a same-input Claude Task. A live cooldown is
  // honoured for the same reason.
  const forced = parsed.forceRoute === "safeguards-retry";
  const geminiOptIn = !forced || isReviewGeminiOn(deps.readConfig());
  const variant = forced
    ? geminiOptIn
      ? (resolveDelegateModel("lensReroute", deps.readConfig) as string)
      : null
    : resolveDelegateModel("claudeLenses", deps.readConfig);
  const slug = parsed.slug ?? deps.resolveSlug();
  const state = slug ? deps.loadState(slug) : null;
  const routes: LensRoute[] = geminiOptIn
    ? planLensRoutes({
        lenses: parsed.lenses,
        variant,
        delegated: forced
          ? parsed.lenses
          : resolveDelegatedLenses(deps.readConfig),
        taskModelFor: forced
          ? () => null
          : taskModelResolver(deps.readConfig, state),
        cooldownLive: deps.readCooldown().live,
      })
    : parsed.lenses.map(
        (lens): LensRoute => ({
          lens,
          route: "task",
          reason: "gemini-lens-disabled",
        }),
      );

  if (parsed.planOnly) {
    persistRecord(parsed, deps, {
      review_started_at: readStartedAt(parsed, deps),
      model: variant,
      routes,
      delegated: [],
      fallback: [],
      cooldownArmed: false,
    });
    deps.writeOut(JSON.stringify({ routes }));
    return 0;
  }

  // Resolved after the --plan-only return: a plan-only call makes no wave, so it
  // must not print wave-budget notices.
  const limits = resolveLensLimits(deps, forced);
  const agyLenses = routes.filter((r) => r.route === "agy").map((r) => r.lens);
  // A requested lens that no longer routes to agy must reach the supervisor as
  // a fallback lens: it Task-spawns only `fallback`, so omitting it here would
  // drop the lens from the review.
  const rerouted: FallbackLensResult[] = routes.flatMap((r) =>
    r.route === "task"
      ? [
          {
            lens: r.lens,
            reason: r.reason,
            skipClass: classifyDelegateSkip(r.reason),
          },
        ]
      : [],
  );
  // Pre-clean: a stale agent-output from an earlier run on this reused
  // worktree must never be consumed as this run's lens output.
  for (const lens of agyLenses) {
    deps.removeFile(tmp(parsed.worktree, `agent-output-${lens}.json`));
  }

  let delegated: DelegatedLensResult[] = [];
  let fallback: FallbackLensResult[] = rerouted;
  let cooldownArmed = false;
  let startedAt: string | null = null;
  if (agyLenses.length > 0 && variant !== null) {
    const r = await runDelegated(
      parsed,
      deps,
      variant,
      agyLenses,
      helperStartMs,
      limits.budget,
      limits.primaryTimeout,
    );
    delegated = r.delegated;
    fallback = [...rerouted, ...r.fallback];
    startedAt = r.startedAt;
    // Every agy-routed lens failing for a quota-spending reason is the
    // signature of exhausted or throttled quota; hold the next reviews on
    // Claude for a while. Content-filter refusals are excluded by
    // shouldArmCooldown, and a lens only a Gemini re-run recovered is not a
    // primary success.
    if (
      !forced &&
      delegated.every((d) => d.reroutedFrom !== undefined) &&
      shouldArmCooldown(r.classes)
    ) {
      try {
        deps.armCooldown(r.classes, quotaResetMs(r.failureTexts));
        cooldownArmed = true;
      } catch {
        cooldownArmed = false;
      }
    }
  }

  const record: AgyLensesRecord = {
    review_started_at: startedAt ?? readStartedAt(parsed, deps),
    model: variant,
    routes,
    delegated,
    fallback,
    cooldownArmed,
  };
  persistRecord(parsed, deps, record);
  const envelope: AgyLensesStdout = {
    model: variant,
    routes,
    delegated,
    fallback,
    cooldownArmed,
    budgetSec: limits.budget.budgetMs / 1000,
    limitsSec: {
      lens: limits.budget.primaryMs / 1000,
      reroute: limits.budget.rerouteCapMs / 1000,
    },
  };
  deps.writeOut(JSON.stringify(envelope));
  return 0;
}

function persistRecord(args: Args, deps: Deps, record: AgyLensesRecord): void {
  const resultPath = tmp(args.worktree, "agy-lenses-result.json");
  try {
    deps.mkdirp(join(args.worktree, ".flow-tmp"));
    deps.writeFile(
      resultPath,
      JSON.stringify(
        mergeAgyLensesRecord(
          parseAgyLensesRecord(deps.readFile(resultPath)),
          record,
        ),
        null,
        2,
      ),
    );
  } catch {
    // The envelope printed to stdout is the contract; the record only feeds
    // telemetry.
  }
}

function readStartedAt(args: Args, deps: Deps): string | null {
  try {
    const prep = JSON.parse(
      deps.readFile(tmp(args.worktree, "review-prep.json")) ?? "{}",
    );
    const scope = JSON.parse(deps.readFile(prep.paths.review_scope) ?? "{}");
    return typeof scope.started_at === "string" ? scope.started_at : null;
  } catch {
    return null;
  }
}

function spawnText(argv: string[], cwd: string): string | null {
  const r = Bun.spawnSync(argv, { cwd, stdout: "pipe", stderr: "ignore" });
  return r.exitCode === 0 ? new TextDecoder().decode(r.stdout) : null;
}

async function defaultRunFanout(
  manifest: ManifestEntry[],
  opts: { concurrency: number; manifestPath: string; outPath: string },
): Promise<FanoutResult> {
  writeFileSync(opts.manifestPath, JSON.stringify(manifest));
  let captured = "";
  const code = await runFanoutCli(
    [
      "--manifest",
      opts.manifestPath,
      "--concurrency",
      String(opts.concurrency),
      "--max-calls",
      String(manifest.length),
      "--out",
      opts.outPath,
    ],
    {
      // The fanout's aggregate JSON must never reach this helper's stdout:
      // the supervisor parses ONE envelope from it.
      writeOut: (line) => {
        captured = line;
      },
      progress: () => {},
    },
  );
  if (code !== 0) throw new Error(`flow-delegate-fanout exited ${code}`);
  return JSON.parse(captured) as FanoutResult;
}

export function realDeps(config?: string): Deps {
  return {
    readConfig: config ? fileConfigReader(config) : defaultReadConfigFile,
    resolveSlug: () => resolveSlugAmbient(),
    loadState: (slug) => readState(slug),
    readFile: (p) => {
      try {
        return readFileSync(p, "utf8");
      } catch {
        return null;
      }
    },
    writeFile: (p, c, mode) =>
      writeFileSync(p, c, mode === undefined ? {} : { mode }),
    removeFile: (p) => void rmSync(p, { force: true }),
    removeDir: (d) => rmdirSync(d),
    mkdirp: (d, mode) => void mkdirSync(d, { recursive: true, mode }),
    listDir: (d) => readdirSync(d),
    refusalCacheDir: join(flowCacheDir(), "agy-refusals"),
    ghPrView: (pr, cwd) => {
      const out = spawnText(
        [
          "gh",
          "pr",
          "view",
          String(pr),
          "--json",
          "number,title,body,baseRefName",
        ],
        cwd,
      );
      if (out === null) return null;
      try {
        return JSON.parse(out) as PrMeta;
      } catch {
        return null;
      }
    },
    gitShow: (spec, cwd) => spawnText(["git", "show", spec], cwd),
    runFanout: defaultRunFanout,
    readCooldown: () => readCooldown(),
    armCooldown: (classes, resetMs) =>
      armCooldown(classes, undefined, undefined, resetMs),
    writeOut: (line) => console.log(line),
    now: () => Date.now(),
  };
}

// run() re-parses and owns the usage error (exit 2).
export function cliDeps(argv: string[]): Deps {
  const parsed = parseArgs(argv);
  return realDeps("error" in parsed ? undefined : parsed.config);
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  run(argv, cliDeps(argv)).then((code) => process.exit(code));
}
