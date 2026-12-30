#!/usr/bin/env bun
/**
 * Resolves /flow-pr-review Step 3's review scope (`full | delta`), writes
 * the capped diff for that scope, evaluates the lens gates
 * (bin/lib/review-lens-gates.ts), writes synthetic artifacts for gated
 * lenses so the consolidator's six-mandatory-artifact contract stays
 * intact, and writes `review-scope.json` (its `started_at` doubles as the
 * telemetry attribution window). Prints `NOTICE — review-scope:` /
 * `NOTICE — lens-gated:` lines the wrapper echoes verbatim. Optional lenses
 * (`bin/lib/review-lens-gates.ts`'s `OPTIONAL_LENSES`) are gated on a
 * precondition, never content: no synthetic artifact is written for them
 * and no `lens-gated` notice fires when they're off, so the synthetic-
 * artifact set and NOTICE lines a repo missing the precondition (e.g. no
 * product brief) sees stay byte-identical to before the optional lens
 * existed. `review-scope.json` itself is NOT byte-identical — it always
 * carries the lens's `gates.<lens>` verdict and (for `product`)
 * `product_brief`, whether or not the lens ran.
 *
 * Delta scoping requires: a prior marker SHA, that marker an ancestor of
 * HEAD, the prior review clean, delta scope enabled, no forced-full, and
 * the delta diff under DELTA_RATIO_THRESHOLD of the full PR diff — else
 * scope falls back to `full` with a specific reason. There is no `none`
 * scope; the marker-equals-HEAD no-new-commits skip is the Gatekeeper's
 * job (see references/review-scope.md).
 *
 * The diff keeps every changed file (long files are shortened one by one);
 * `diff_files` counts them against GitHub's full list and `diff_parts`
 * indexes them. A gap does not change the exit code: review setup stops on it.
 *
 * Usage:
 *   flow-review-scope --pr <n> --worktree <dir>
 *     [--static-analysis <path>] [--out <path>] [--diff-out <path>]
 *     [--no-gates] [--force-full] [--config <path>] [--json]
 *   flow-review-scope --read-coverage --worktree <dir>
 *     prints which diff parts no reviewer read; writes nothing
 *
 * Exit codes: 0 graceful, 2 bad args, 1 gh/git failure.
 */

import * as fs from "node:fs";
import { currentHome } from "./lib/paths";
import * as path from "node:path";
import type { AgentName } from "./flow-pr-agent-lens";
import { capDiff, DEFAULT_MAX_LINES, splitIntoBlocks } from "./flow-pr-diff";
import {
  changedFilesNoun,
  countCoverage,
  splitDiffParts,
  unquotePath,
  type DiffFiles,
  type DiffPart,
} from "./lib/diff-parts";
import { defaultLocalGit } from "./lib/pr-diff-source";
import { loadReviewerOutputs, readCoverage } from "./lib/read-coverage";
import {
  fetchFullDiff,
  listPrFiles,
  unlistedFileCount,
  withUnlisted,
} from "./lib/review-scope-diff";
import {
  evaluateGates,
  hasNewBareImports,
  MANIFEST_GLOBS,
  matchesAny,
  OPTIONAL_LENSES,
  type GateVerdict,
} from "./lib/review-lens-gates";
import {
  composeSpawnSet,
  resolveTier,
  type ReviewTier,
} from "./lib/review-tier";
import type { AnalysisResult } from "./flow-pr-static-analysis/types";
import { resolveProductBrief, type ProductBrief } from "./flow-product-brief";

export const DELTA_RATIO_THRESHOLD = 0.75;

export type ReviewScope = {
  version: 1;
  started_at: string;
  scope: "full" | "delta";
  reason: string;
  base_sha: string | null;
  head_sha: string;
  pr_files: string[];
  delta_files: string[];
  delta_ratio: number | null;
  gates: Record<AgentName, GateVerdict>;
  gates_enabled: boolean;
  delta_enabled: boolean;
  forced_full: boolean;
  product_brief:
    | { found: true; scope: "repo" | "user"; path: string }
    | { found: false };
  tier: ReviewTier;
  tier_reasons: string[];
  /** Changed files the diff delivers, compared name by name. */
  diff_files: DiffFiles;
  /** Whole-file line ranges of diff.txt, each small enough for one read. */
  diff_parts: DiffPart[];
};

export function resolveScope(input: {
  headSha: string;
  markerSha: string | null;
  isAncestor: boolean;
  priorStatus: string | null;
  prFiles: string[];
  changedSinceMarker: string[];
  fullDiffLines: number;
  deltaDiffLines: number;
  deltaEnabled: boolean;
  forceFull: boolean;
}): Pick<
  ReviewScope,
  "scope" | "reason" | "base_sha" | "delta_files" | "delta_ratio"
> {
  const full = (
    reason: string,
    base_sha: string | null = null,
  ): Pick<
    ReviewScope,
    "scope" | "reason" | "base_sha" | "delta_files" | "delta_ratio"
  > => ({
    scope: "full",
    reason,
    base_sha,
    delta_files: [],
    delta_ratio: null,
  });

  if (input.forceFull) return full("forced full (widen)", input.markerSha);
  if (!input.deltaEnabled) return full("delta scope disabled", input.markerSha);
  if (input.markerSha === null) return full("no prior marker");
  if (input.markerSha === input.headSha) {
    return full(
      "marker equals HEAD (Gatekeeper owns the no-new-commits skip)",
      input.markerSha,
    );
  }
  if (!input.isAncestor) {
    return full("marker not an ancestor of HEAD", input.markerSha);
  }
  if (input.priorStatus !== "clean") {
    return full(
      `prior review not clean (${input.priorStatus ?? "none"})`,
      input.markerSha,
    );
  }
  if (input.fullDiffLines === 0) {
    return full("delta ≥ 75% of PR diff", input.markerSha);
  }
  const ratio = input.deltaDiffLines / input.fullDiffLines;
  if (ratio >= DELTA_RATIO_THRESHOLD) {
    return full("delta ≥ 75% of PR diff", input.markerSha);
  }

  const prFileSet = new Set(input.prFiles);
  const delta_files = input.changedSinceMarker.filter((f) => prFileSet.has(f));
  if (delta_files.length === 0) {
    return full("no PR files changed since marker", input.markerSha);
  }
  return {
    scope: "delta",
    reason: "delta re-entry",
    base_sha: input.markerSha,
    delta_files,
    delta_ratio: ratio,
  };
}

export function syntheticGatedArtifact(reason: string): {
  findings: [];
  rejected_alternatives: [];
  anti_patterns_found: [];
  gated: { reason: string };
} {
  return {
    findings: [],
    rejected_alternatives: [],
    anti_patterns_found: [],
    gated: { reason },
  };
}

export function renderNotices(scope: ReviewScope): string[] {
  const notices: string[] = [];
  if (scope.scope === "full") {
    notices.push(`NOTICE — review-scope: full (${scope.reason})`);
  } else {
    const base7 = (scope.base_sha ?? "").slice(0, 7);
    const head7 = scope.head_sha.slice(0, 7);
    const pct =
      scope.delta_ratio !== null ? Math.round(scope.delta_ratio * 100) : 0;
    notices.push(
      `NOTICE — review-scope: delta ${base7}..${head7} (${scope.delta_files.length} files, ${pct}% of PR diff)`,
    );
  }
  notices.push(
    `NOTICE — review-tier: ${scope.tier} — ${scope.tier_reasons.join("; ")}`,
  );
  if (scope.diff_files) {
    const { delivered, expected, shortened, source } = scope.diff_files;
    notices.push(
      `NOTICE — review-files: ${delivered} of ${expected} ${changedFilesNoun(scope.diff_files)} in the diff (${shortened} shortened), ${scope.diff_parts.length} part(s), from ${source === "local" ? "the local clone" : "GitHub"}`,
    );
  }
  for (const [lens, verdict] of Object.entries(scope.gates)) {
    if ((OPTIONAL_LENSES as readonly string[]).includes(lens)) continue;
    if (!verdict.run) {
      notices.push(`NOTICE — lens-gated: ${lens} skipped (${verdict.reason})`);
    }
  }
  if (scope.gates.product?.run && scope.product_brief.found) {
    notices.push(
      `NOTICE — product-lens: on (brief: ${scope.product_brief.scope})`,
    );
  }
  return notices;
}

// --- CLI / run() ---

export type GhRunner = (args: string[]) => {
  stdout: string;
  exitCode: number;
  stderr?: string;
};
export type GitRunner = (
  args: string[],
  cwd: string,
) => { stdout: string; exitCode: number };

export type RunDeps = {
  gh: GhRunner;
  git: GitRunner;
  readFile: (p: string) => string | null;
  writeFile: (p: string, content: string) => void;
  now: () => Date;
  homeDir: string;
  productBrief: (cwd: string) => ProductBrief;
};

export type ParsedArgs =
  | {
      pr: number;
      worktree: string;
      staticAnalysis?: string;
      out?: string;
      diffOut?: string;
      noGates: boolean;
      forceFull: boolean;
      config?: string;
      json: boolean;
    }
  | { readCoverage: true; worktree: string }
  | { error: string };

function parseReadCoverageArgs(argv: string[]): ParsedArgs {
  const rest = argv.filter((a) => a !== "--read-coverage");
  if (rest.length !== 2 || rest[0] !== "--worktree") {
    return { error: "--read-coverage takes exactly --worktree <dir>" };
  }
  return { readCoverage: true, worktree: rest[1] };
}

export function parseArgs(argv: string[]): ParsedArgs {
  if (argv.includes("--read-coverage")) return parseReadCoverageArgs(argv);
  let pr: number | undefined;
  let worktree: string | undefined;
  let staticAnalysis: string | undefined;
  let out: string | undefined;
  let diffOut: string | undefined;
  let noGates = false;
  let forceFull = false;
  let config: string | undefined;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--no-gates") {
      noGates = true;
      continue;
    }
    if (flag === "--force-full") {
      forceFull = true;
      continue;
    }
    if (flag === "--json") {
      json = true;
      continue;
    }
    const value = argv[i + 1];
    switch (flag) {
      case "--pr": {
        if (value === undefined) return { error: "--pr requires a value" };
        const n = Number.parseInt(value, 10);
        if (Number.isNaN(n) || n <= 0)
          return { error: `invalid --pr value: ${value}` };
        pr = n;
        i++;
        break;
      }
      case "--worktree":
        if (value === undefined)
          return { error: "--worktree requires a value" };
        worktree = value;
        i++;
        break;
      case "--static-analysis":
        if (value === undefined)
          return { error: "--static-analysis requires a value" };
        staticAnalysis = value;
        i++;
        break;
      case "--out":
        if (value === undefined) return { error: "--out requires a value" };
        out = value;
        i++;
        break;
      case "--diff-out":
        if (value === undefined)
          return { error: "--diff-out requires a value" };
        diffOut = value;
        i++;
        break;
      case "--config":
        if (value === undefined) return { error: "--config requires a value" };
        config = value;
        i++;
        break;
      default:
        return { error: `unknown flag: ${flag}` };
    }
  }

  if (pr === undefined) return { error: "--pr is required" };
  if (worktree === undefined) return { error: "--worktree is required" };
  return {
    pr,
    worktree,
    staticAnalysis,
    out,
    diffOut,
    noGates,
    forceFull,
    config,
    json,
  };
}

function countLines(diff: string): number {
  if (!diff) return 0;
  const lines = diff.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

/** Added/removed line counts from a unified diff, excluding the `+++`/`---` file headers. */
function countAdditionsDeletions(diff: string): {
  additions: number;
  deletions: number;
} {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) additions++;
    else if (line.startsWith("-")) deletions++;
  }
  return { additions, deletions };
}

/**
 * True iff `.flow-tmp/plan.md` exists and carries an explicit
 * `**Stakes:** high` (or `- **Stakes:** high`) flag — plan.md's real
 * per-decision marker (see `## Decision analysis` entries, e.g.
 * `- **Stakes:** system` / `- **Stakes:** none`). A bare `/high[- ]stakes/i`
 * substring match would also fire on mentions and negations of the phrase
 * "high-stakes" in ordinary prose (this PR's own plan.md discusses the tier
 * feature by name) — matching the flag line itself avoids that.
 */
function readPlanHighStakes(
  readFile: (p: string) => string | null,
  worktree: string,
): boolean {
  const raw = readFile(path.join(worktree, ".flow-tmp", "plan.md"));
  if (raw === null) return false;
  return /^\s*-?\s*\*\*Stakes:\*\*\s*high\b/im.test(raw);
}

export function readTolerantBool(
  readFile: (p: string) => string | null,
  configPath: string,
  key: "lensGates" | "deltaScope" | "product",
): boolean {
  const raw = readFile(configPath);
  if (raw === null) return true;
  try {
    const parsed = JSON.parse(raw);
    return parsed?.review?.[key] !== false;
  } catch {
    return true;
  }
}

function atomicWrite(deps: RunDeps, filePath: string, content: string): void {
  const tmp = `${filePath}.tmp`;
  deps.writeFile(tmp, content);
  fs.renameSync(tmp, filePath);
}

/** Prints the read count from `.flow-tmp/`; writes nothing. */
function printReadCoverage(worktree: string, deps: RunDeps): number {
  const tmpDir = path.join(worktree, ".flow-tmp");
  const raw = deps.readFile(path.join(tmpDir, "review-scope.json"));
  let parts: unknown;
  try {
    parts = raw === null ? undefined : JSON.parse(raw)?.diff_parts;
  } catch {
    parts = undefined;
  }
  if (!Array.isArray(parts)) {
    process.stderr.write(
      "flow-review-scope: no review-scope.json with diff_parts to count against\n",
    );
    return 1;
  }
  const coverage = readCoverage({
    parts: parts as DiffPart[],
    outputs: loadReviewerOutputs(tmpDir),
  });
  process.stdout.write(`${JSON.stringify(coverage)}\n`);
  return 0;
}

/** The delta diff, in the format the coverage parser reads whatever git's config says. */
function deltaDiff(
  deps: RunDeps,
  worktree: string,
  markerSha: string,
  files: string[],
): { diff: string; failed: boolean } {
  const r = deps.git(
    [
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      `${markerSha}..HEAD`,
      "--",
      ...files,
    ],
    worktree,
  );
  const failed = r.exitCode !== 0 || r.stdout === "";
  return { diff: failed ? "" : r.stdout, failed };
}

/** Shortens per file only, then counts and indexes what reviewers will get. */
function deliveredDiff(input: {
  diffRaw: string;
  expectedFiles: string[];
  source: DiffFiles["source"];
  unlisted: number;
  pr: number;
}): { diff: string; diff_files: DiffFiles; diff_parts: DiffPart[] } {
  const diff = capDiff(input.diffRaw, DEFAULT_MAX_LINES, 0, input.pr);
  const shortened = splitIntoBlocks(input.diffRaw).blocks.filter(
    (b) => b.length > DEFAULT_MAX_LINES,
  ).length;
  const counted = countCoverage({
    diff,
    expectedFiles: input.expectedFiles,
    shortened,
    source: input.source,
  });
  return {
    diff,
    diff_files: withUnlisted(counted, input.unlisted),
    diff_parts: splitDiffParts(diff),
  };
}

export async function run(argv: string[], deps: RunDeps): Promise<number> {
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    process.stderr.write(`flow-review-scope: ${parsed.error}\n`);
    return 2;
  }
  if ("readCoverage" in parsed) return printReadCoverage(parsed.worktree, deps);

  const worktree = parsed.worktree;
  const configPath =
    parsed.config ?? path.join(deps.homeDir, ".flow", "config.json");
  const gatesEnabledByConfig = readTolerantBool(
    deps.readFile,
    configPath,
    "lensGates",
  );
  const deltaEnabledByConfig = readTolerantBool(
    deps.readFile,
    configPath,
    "deltaScope",
  );
  const productEnabledByConfig = readTolerantBool(
    deps.readFile,
    configPath,
    "product",
  );
  const gatesEnabled = !parsed.noGates && gatesEnabledByConfig;
  const deltaEnabled = deltaEnabledByConfig;

  const headResult = deps.git(["rev-parse", "HEAD"], worktree);
  if (headResult.exitCode !== 0) {
    process.stderr.write("flow-review-scope: git rev-parse HEAD failed\n");
    return 1;
  }
  const headSha = headResult.stdout.trim();

  const markerPath = path.join(worktree, ".flow-tmp", "pr-review-last-sha");
  const markerRaw = deps.readFile(markerPath);
  const markerTrimmed = markerRaw !== null ? markerRaw.trim() : "";
  const markerSha = /^[0-9a-f]{7,40}$/.test(markerTrimmed)
    ? markerTrimmed
    : null;

  let isAncestor = false;
  if (markerSha) {
    const r = deps.git(
      ["merge-base", "--is-ancestor", markerSha, "HEAD"],
      worktree,
    );
    isAncestor = r.exitCode === 0;
  }

  const resultRaw = deps.readFile(
    path.join(worktree, ".flow-tmp", "pr-review-result.json"),
  );
  let priorStatus: string | null = null;
  if (resultRaw !== null) {
    try {
      const parsedResult = JSON.parse(resultRaw);
      priorStatus =
        typeof parsedResult?.status === "string" ? parsedResult.status : null;
    } catch {
      priorStatus = null;
    }
  }

  const fileList = listPrFiles(deps.gh, parsed.pr);
  if (fileList === null) {
    process.stderr.write("flow-review-scope: gh pr view failed\n");
    return 1;
  }
  const prFiles = fileList.files;

  const changedSinceMarker = markerSha
    ? deps
        .git(["diff", "--name-only", `${markerSha}..HEAD`], worktree)
        .stdout.split("\n")
        .map((l) => unquotePath(l.trim()))
        .filter(Boolean)
    : [];

  const full = fetchFullDiff({
    pr: parsed.pr,
    worktree,
    files: prFiles,
    gh: deps.gh,
    git: deps.git,
  });
  if (!full.ok) {
    process.stderr.write(`flow-review-scope: ${full.message}\n`);
    return 1;
  }
  const fullDiffRaw = full.diff;
  const fullDiffLines = countLines(fullDiffRaw);

  const prFileSet = new Set(prFiles);
  const deltaFileCandidates = changedSinceMarker.filter((f) =>
    prFileSet.has(f),
  );
  const delta =
    markerSha && deltaFileCandidates.length > 0
      ? deltaDiff(deps, worktree, markerSha, deltaFileCandidates)
      : { diff: "", failed: false };
  const deltaDiffRaw = delta.diff;
  const deltaDiffLines = countLines(deltaDiffRaw);

  let resolved = resolveScope({
    headSha,
    markerSha,
    isAncestor,
    priorStatus,
    prFiles,
    changedSinceMarker,
    fullDiffLines,
    deltaDiffLines,
    deltaEnabled,
    forceFull: parsed.forceFull,
  });
  // Never hand reviewers an empty delta: a failed delta diff widens to full.
  if (resolved.scope === "delta" && delta.failed) {
    resolved = {
      scope: "full",
      reason: "delta diff failed",
      base_sha: markerSha,
      delta_files: [],
      delta_ratio: null,
    };
  }

  const scopeFiles =
    resolved.scope === "delta" ? resolved.delta_files : prFiles;

  const staticAnalysisPath =
    parsed.staticAnalysis ??
    path.join(worktree, ".flow-tmp", "static-analysis.json");
  let staticAnalysis: AnalysisResult | undefined;
  const staticAnalysisRaw = deps.readFile(staticAnalysisPath);
  if (staticAnalysisRaw !== null) {
    try {
      staticAnalysis = JSON.parse(staticAnalysisRaw);
    } catch {
      staticAnalysis = undefined;
    }
  }

  const diffRaw = resolved.scope === "delta" ? deltaDiffRaw : fullDiffRaw;
  const newBareImports = hasNewBareImports(diffRaw);

  const productBrief = deps.productBrief(worktree);

  const gates = evaluateGates(scopeFiles, {
    enabled: gatesEnabled,
    newBareImports,
    productBrief,
  });
  // `review.product: false` is a config kill switch, distinct from "no
  // brief resolved" — it must never emit a `lens-gated` notice (optional
  // lenses never do) and must win over a brief that DID resolve.
  if (!productEnabledByConfig) {
    gates.product = { run: false, reason: "review.product=false" };
  }

  const hasManifestChange = scopeFiles.some((f) =>
    matchesAny(f, MANIFEST_GLOBS),
  );
  const { additions, deletions } = countAdditionsDeletions(diffRaw);
  const { tier, reasons: tierReasonsBase } = resolveTier({
    additions,
    deletions,
    files: scopeFiles,
    hasDependencyChange: hasManifestChange || newBareImports,
    planHighStakes: readPlanHighStakes(deps.readFile, worktree),
    // Not yet threaded through this CLI's inputs (no PR title/branch-commit
    // read on hand here) — the weak/asymmetric prefix signal simply never
    // fires rather than being guessed at.
    commitPrefix: null,
  });

  const hasDependencySignal = (staticAnalysis?.dependencies?.length ?? 0) > 0;
  // Read `meta.security.ran` rather than inferring from `security.length` —
  // "semgrep isn't installed" (ran=false) and "semgrep ran and found
  // nothing" (ran=true, length=0) both produce an empty findings array, and
  // only the former should skip the force-on backstop below.
  const securityRan = staticAnalysis?.meta?.security?.ran === true;
  const hasSecuritySignal =
    securityRan && (staticAnalysis?.security?.length ?? 0) > 0;
  const staticAnalysisHits: AgentName[] = [
    ...(hasDependencySignal ? (["supply-chain"] as const) : []),
    ...(hasSecuritySignal ? (["security"] as const) : []),
  ];
  const securityUnavailableReason =
    staticAnalysis !== undefined && !securityRan
      ? "static-analysis security lens did not run (semgrep unavailable or errored) — force-on backstop could not evaluate; verify security coverage manually"
      : null;

  // --force-full is the documented manual escape hatch for the tier (see
  // plan.md's rejected-alternative note ruling out a second override flag)
  // the same way it already forces scope=full instead of delta — it
  // bypasses tier-based DROPPING only; the content gate and the
  // static-analysis force-on above are untouched. `!gatesEnabled` (i.e.
  // --no-gates or review.lensGates:false) bypasses the tier drop too — it
  // is the umbrella "ignore all gating" escape hatch the existing
  // every-lens-on contract already relies on; passing "deep" here never
  // drops a lens (composeSpawnSet only drops on tier === "light").
  const composedGates = composeSpawnSet({
    gates,
    tier: parsed.forceFull || !gatesEnabled ? "deep" : tier,
    staticAnalysisHits,
  });

  const outPath =
    parsed.out ?? path.join(worktree, ".flow-tmp", "review-scope.json");

  const delivered = deliveredDiff({
    diffRaw,
    expectedFiles: scopeFiles,
    source: resolved.scope === "delta" ? "local" : full.source,
    unlisted: unlistedFileCount({
      pr: parsed.pr,
      gh: deps.gh,
      list: fileList,
      refs: full.refs,
    }),
    pr: parsed.pr,
  });

  const scope: ReviewScope = {
    version: 1,
    started_at:
      (parsed.forceFull
        ? widenedStartedAt(deps.readFile(outPath), headSha)
        : null) ?? deps.now().toISOString(),
    scope: resolved.scope,
    reason: resolved.reason,
    base_sha: resolved.base_sha,
    head_sha: headSha,
    pr_files: prFiles,
    delta_files: resolved.delta_files,
    delta_ratio: resolved.delta_ratio,
    gates: composedGates,
    gates_enabled: gatesEnabled,
    delta_enabled: deltaEnabled,
    forced_full: parsed.forceFull,
    product_brief: productBrief.found
      ? { found: true, scope: productBrief.scope, path: productBrief.path }
      : { found: false },
    tier,
    tier_reasons: securityUnavailableReason
      ? [...tierReasonsBase, securityUnavailableReason]
      : tierReasonsBase,
    diff_files:
      resolved.scope === "delta"
        ? { ...delivered.diff_files, since_last_review: true }
        : delivered.diff_files,
    diff_parts: delivered.diff_parts,
  };

  const diffOutPath =
    parsed.diffOut ?? path.join(worktree, ".flow-tmp", "diff.txt");
  atomicWrite(deps, diffOutPath, delivered.diff);

  // A lens due to run (or the optional product lens, which writes its own
  // artifact only when it has something to say) must never be read back from
  // an earlier round or a prior delta pass's "gated" placeholder: a check
  // that writes nothing would otherwise pass on someone else's verdict.
  for (const [lens, verdict] of Object.entries(scope.gates)) {
    const artifactPath = path.join(
      worktree,
      ".flow-tmp",
      `agent-output-${lens}.json`,
    );
    const optional = (OPTIONAL_LENSES as readonly string[]).includes(lens);
    if (verdict.run || optional) {
      fs.rmSync(artifactPath, { force: true });
      // A skip record from an earlier round must not excuse this round's lens.
      if (verdict.run) {
        fs.rmSync(path.join(worktree, ".flow-tmp", `lens-skip-${lens}.json`), {
          force: true,
        });
      }
    } else {
      atomicWrite(
        deps,
        artifactPath,
        JSON.stringify(syntheticGatedArtifact(verdict.reason)),
      );
    }
  }

  // A widen re-pass runs after Step 3.5 already read the delta pass's
  // consolidator-result.json; leaving it would let a crashed widened
  // consolidator pass the existence check on stale findings.
  if (parsed.forceFull) {
    fs.rmSync(path.join(worktree, ".flow-tmp", "consolidator-result.json"), {
      force: true,
    });
  }

  atomicWrite(deps, outPath, JSON.stringify(scope));

  // Under --json stdout is reserved for the envelope so callers can pipe it
  // straight into jq; the human-readable notices move to stderr.
  const notices = renderNotices(scope);
  const noticeStream = parsed.json ? process.stderr : process.stdout;
  for (const line of notices) noticeStream.write(`${line}\n`);
  if (parsed.json) process.stdout.write(`${JSON.stringify(scope)}\n`);

  return 0;
}

// A widen re-pass (`--force-full`) follows a same-head delta pass in one
// review; keeping that pass's started_at keeps both passes' lens transcripts
// inside the telemetry attribution window. A full prior scope, another head,
// or an unreadable file means an unrelated review: start a fresh window.
function widenedStartedAt(
  existing: string | null,
  headSha: string,
): string | null {
  if (!existing) return null;
  try {
    const prior = JSON.parse(existing) as Partial<ReviewScope>;
    if (
      prior.head_sha === headSha &&
      prior.scope === "delta" &&
      typeof prior.started_at === "string" &&
      !Number.isNaN(Date.parse(prior.started_at))
    ) {
      return prior.started_at;
    }
  } catch {
    // malformed prior file — fall through to a fresh window
  }
  return null;
}

const defaultGh: GhRunner = (args) => {
  const r = Bun.spawnSync(["gh", ...args], { stdout: "pipe", stderr: "pipe" });
  return {
    stdout: r.stdout.toString(),
    exitCode: r.exitCode ?? 1,
    stderr: r.stderr.toString(),
  };
};

const defaultDeps: RunDeps = {
  gh: defaultGh,
  git: defaultLocalGit,
  readFile: (p) => {
    try {
      return fs.readFileSync(p, "utf8");
    } catch {
      return null;
    }
  },
  writeFile: (p, content) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  },
  now: () => new Date(),
  get homeDir() {
    return currentHome();
  },
  productBrief: (cwd) => resolveProductBrief({ cwd }),
};

if (import.meta.main) {
  run(process.argv.slice(2), defaultDeps).then((code) => process.exit(code));
}
