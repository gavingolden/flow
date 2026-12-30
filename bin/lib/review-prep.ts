/**
 * Composes `/flow-pr-review` Step 2's fetch + Step 3's Preparation items
 * 2-6 into one call. Every payload comes from an EXISTING helper run BY
 * SUBPROCESS, never re-implemented — see each `runStep` call below for the
 * exact command (`flow-fetch-pr-review`'s `advancePhase("reviewing", ...)`
 * side effect is why it, not a re-derivation, makes Step 8's phase write
 * unskippable; `flow-review-scope`'s `review-scope.json` is READ back
 * untouched, never rewritten; static-analysis capture is stdout-only —
 * merging stderr in would corrupt the JSON envelope).
 *
 * Each sub-step runs in its own try/catch and appends a named `skips[]`
 * entry rather than aborting the others. Only sub-steps that break scope
 * computation itself (PR fetch/metadata, review-scope diff/changed-file
 * list, a changed file missing from the diff) are `critical: true`. `completeness` is `"partial"` on ANY skip.
 * Any critical skip makes this helper write the escalated
 * `review-setup-incomplete` result artifact itself and the review stops at
 * Step 2 — a non-critical hiccup never does. Prior-round inputs (consolidator
 * output, the old result, a failed scope pass's
 * `review-scope.json` / `diff.txt`) are cleared so none can be read as
 * this round's. The Gemini run's files are the exception: `flow-review-bg
 * start` clears them on its own path, and setup clears the whole run
 * whenever it does not start the helpers, so a same-head re-run can adopt
 * the live run.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { homedir } from "node:os";
import { isGeminiLensEnabled } from "../flow-gemini-lens";
import type { DiffFiles } from "./diff-parts";
import {
  validatePrReviewResult,
  type PrReviewResult,
} from "./pr-review-result-schema";
import { stopAndClearRun, writeSkippedState } from "./review-bg";

export type ExecResult = { stdout: string; stderr: string; exitCode: number };
export type ExecFn = (argv: string[], opts?: { cwd?: string }) => ExecResult;

export type ReviewPrepSkip = {
  step: string;
  reason: string;
  critical: boolean;
};

export type ReviewPrep = {
  pr: number;
  state: string;
  draft: boolean;
  additions: number;
  deletions: number;
  changed_files: number;
  size_band: "small" | "large" | "very-large";
  scope: "full" | "delta";
  delta_files: string[];
  prompt_interpretation_tension: boolean;
  completeness: "full" | "partial";
  critical_skips: string[];
  paths: {
    fetch: string;
    commits: string;
    static_analysis: string;
    review_scope: string;
    diff: string;
    intent_comments: string;
    result: string;
  };
  notices: string[];
  skips: ReviewPrepSkip[];
  tier?: unknown;
  tier_reasons?: unknown;
  diff_files?: DiffFiles;
};

export type ReviewPrepOptions = {
  pr: number;
  worktree: string;
  exec?: ExecFn;
  readFile?: (p: string) => string | null;
  writeFile?: (p: string, content: string) => void;
  deleteFile?: (p: string) => void;
  // Raw ~/.flow/config.json text, for the `review.gemini` gate.
  readConfig?: () => string;
  // Stops a live Gemini watchdog, then clears its run; tests inject a fake.
  stopBgRun?: (worktree: string) => void;
};

const COMMITS_JQ =
  '.commits[] | "\\(.oid[0:7]) \\(.messageHeadline)\\n\\(.messageBody)\\n---"';

function defaultExec(argv: string[], opts?: { cwd?: string }): ExecResult {
  const r = Bun.spawnSync(argv, {
    cwd: opts?.cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    stdout: r.stdout?.toString() ?? "",
    stderr: r.stderr?.toString() ?? "",
    exitCode: r.exitCode ?? 1,
  };
}

function defaultReadFile(p: string): string | null {
  try {
    return fs.readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

function defaultWriteFile(p: string, content: string): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, p);
}

function defaultReadConfig(): string {
  return fs.readFileSync(path.join(homedir(), ".flow", "config.json"), "utf8");
}

function defaultDeleteFile(p: string): void {
  try {
    fs.rmSync(p, { force: true });
  } catch {
    // best-effort — a missing file is not an error here
  }
}

const SETUP_INCOMPLETE_MISSED_STEPS = [
  "2",
  "3",
  "3.5",
  "4",
  "5",
  "6",
  "7",
  "7.5",
  "8",
  "8c",
  "9",
  "10",
  "11",
  "12",
  "13",
];

const STEP_LABELS: Record<string, string> = {
  fetch: "fetching the PR",
  review_scope: "working out what changed",
  diff_coverage: "checking that every changed file is in the diff",
};

const NAMED_MISSING_FILES = 5;

/** Throws when the scope file says a changed file is not in the diff. */
function assertEveryFileInDiff(files: DiffFiles | undefined): void {
  const missing = files?.missing ?? [];
  if (missing.length === 0) return;
  const named = missing.slice(0, NAMED_MISSING_FILES).join(", ");
  const rest = missing.length - NAMED_MISSING_FILES;
  throw new Error(
    `missing from the diff: ${named}${rest > 0 ? ` and ${rest} more` : ""}`,
  );
}

/** The escalated result written when a critical setup step failed. */
export function setupIncompleteResult(skips: ReviewPrepSkip[]): PrReviewResult {
  const critical = skips.filter((s) => s.critical);
  const named = critical
    .map(
      (s) =>
        `${STEP_LABELS[s.step] ?? s.step} failed (${s.reason.split("\n")[0]})`,
    )
    .join("; ");
  const tooLarge = critical.some((s) =>
    /HTTP 406|diff exceeded|too.?large/i.test(s.reason),
  );
  // The failure may be local (git, the worktree), so the generic next step
  // must not blame GitHub.
  const next = tooLarge
    ? "GitHub refused the diff as too large and the local copy could not be read either: check that the base branch and the pull request's commits are fetched, then re-run the review."
    : critical.some((s) => s.step === "diff_coverage")
      ? "Re-run the review, or check those files and merge by hand."
      : "Re-run the review; if it fails the same way, check that gh is signed in and the worktree is intact.";
  return {
    status: "escalated",
    completed_steps: ["1", "1.5"],
    missed_steps: [...SETUP_INCOMPLETE_MISSED_STEPS],
    escalation_tag: "review-setup-incomplete",
    summary: `Review setup could not finish: ${named}. Nothing is lost — no review was posted and the PR is unchanged. ${next}`,
  };
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function sizeBand(totalLines: number): ReviewPrep["size_band"] {
  if (totalLines >= 1000) return "very-large";
  if (totalLines >= 400) return "large";
  return "small";
}

/** Isolates one sub-step: a thrown error becomes a named, tiered `skips[]` entry. */
function runStep(
  skips: ReviewPrepSkip[],
  step: string,
  critical: boolean,
  fn: () => void,
): void {
  try {
    fn();
  } catch (err) {
    skips.push({ step, reason: errMessage(err), critical });
  }
}

export async function runReviewPrep(
  opts: ReviewPrepOptions,
): Promise<ReviewPrep> {
  const exec = opts.exec ?? defaultExec;
  const readFile = opts.readFile ?? defaultReadFile;
  const writeFile = opts.writeFile ?? defaultWriteFile;
  const deleteFile = opts.deleteFile ?? defaultDeleteFile;
  const dir = path.join(opts.worktree, ".flow-tmp");
  const prStr = String(opts.pr);

  const paths = {
    fetch: path.join(dir, "pr-review-fetch.md"),
    commits: path.join(dir, "pr-commits.md"),
    static_analysis: path.join(dir, "static-analysis.json"),
    review_scope: path.join(dir, "review-scope.json"),
    diff: path.join(dir, "diff.txt"),
    intent_comments: path.join(dir, "intent-comments.md"),
    result: path.join(dir, "pr-review-result.json"),
  };

  const skips: ReviewPrepSkip[] = [];
  const notices: string[] = [];
  // "UNKNOWN" — never "" — so a critical fetch skip can't be silently read
  // as "not CLOSED/MERGED" by the closed/merged pre-flight (SKILL.md Step 2
  // item 1 checks `.state == "closed"` / `"merged"`; an empty string passes
  // that check even though metadata was never actually fetched).
  let state = "UNKNOWN";
  let draft = false;
  let additions = 0;
  let deletions = 0;
  let changed_files = 0;
  let scope: ReviewPrep["scope"] = "full";
  let delta_files: string[] = [];
  let tier: unknown;
  let tier_reasons: unknown;
  let diffFiles: DiffFiles | undefined;
  let prompt_interpretation_tension = false;

  // Prior-round outputs a lens/consolidator step reads back must not
  // survive into this round. pr-review-result.json is deliberately NOT
  // cleared here: flow-review-scope reads its prior `clean` status to
  // allow a delta scope, so it is removed right after the scope step.
  // The Gemini run's files are deliberately NOT cleared here: a same-head
  // re-run adopts the live background run, and clearing them would delete a
  // finished result. `flow-review-bg start` clears them on its own path, and
  // the background_helpers sub-step below clears the whole run whenever it
  // does not start the helpers.
  deleteFile(path.join(dir, "consolidator-result.json"));
  deleteFile(path.join(dir, "consolidator-candidates.json"));
  deleteFile(path.join(dir, "consolidator-decisions.json"));
  deleteFile(path.join(dir, "consolidator-safeguards-stopped"));
  deleteFile(path.join(dir, "bundle-check.json"));
  deleteFile(path.join(dir, "bundle-check.prior.json"));

  runStep(skips, "fetch", true, () => {
    const fetchResult = exec(["flow-fetch-pr-review", prStr]);
    if (fetchResult.exitCode !== 0) {
      throw new Error(fetchResult.stderr || "flow-fetch-pr-review failed");
    }
    writeFile(paths.fetch, fetchResult.stdout);

    const metaResult = exec([
      "gh",
      "pr",
      "view",
      prStr,
      "--json",
      "state,isDraft,additions,deletions,changedFiles",
    ]);
    if (metaResult.exitCode !== 0) {
      throw new Error(metaResult.stderr || "gh pr view (metadata) failed");
    }
    const meta = JSON.parse(metaResult.stdout);
    if (typeof meta.state !== "string" || meta.state === "") {
      throw new Error("gh pr view (metadata) returned no PR state");
    }
    state = meta.state;
    draft = Boolean(meta.isDraft);
    additions = Number(meta.additions) || 0;
    deletions = Number(meta.deletions) || 0;
    changed_files = Number(meta.changedFiles) || 0;
  });

  runStep(skips, "commits", false, () => {
    const r = exec([
      "gh",
      "pr",
      "view",
      prStr,
      "--json",
      "commits",
      "-q",
      COMMITS_JQ,
    ]);
    if (r.exitCode !== 0)
      throw new Error(r.stderr || "gh pr view (commits) failed");
    writeFile(paths.commits, r.stdout);
  });

  runStep(skips, "static_analysis", false, () => {
    // Stdout-only — progress lines go to stderr; merging them in would
    // corrupt the JSON envelope this reads back.
    const r = exec(["flow-pr-static-analysis", prStr]);
    if (r.exitCode !== 0) {
      // A stale artifact from a PRIOR run must not survive a failed
      // re-run — a lens reading it back would silently review last
      // time's findings as if they were current, weakening the gate
      // this artifact feeds without any visible signal.
      deleteFile(paths.static_analysis);
      notices.push(
        "NOTICE — static-analysis: fetch failed, no static-analysis.json this run; " +
          "lenses that gate on it run un-pre-digested",
      );
      throw new Error(r.stderr || "flow-pr-static-analysis failed");
    }
    writeFile(paths.static_analysis, r.stdout);
  });

  runStep(skips, "review_scope", true, () => {
    try {
      const r = exec([
        "flow-review-scope",
        "--pr",
        prStr,
        "--worktree",
        opts.worktree,
        "--json",
      ]);
      if (r.exitCode !== 0)
        throw new Error(r.stderr || "flow-review-scope failed");
      for (const line of r.stderr.split("\n")) {
        if (line.startsWith("NOTICE")) notices.push(line);
      }
      // Pass-through, not parse-through: read the artifact flow-review-scope
      // already wrote and re-emit its fields untouched — never rewrite it.
      const raw = readFile(paths.review_scope);
      if (raw === null)
        throw new Error(
          "review-scope.json missing after flow-review-scope run",
        );
      const parsed = JSON.parse(raw);
      scope = parsed.scope === "delta" ? "delta" : "full";
      delta_files = Array.isArray(parsed.delta_files) ? parsed.delta_files : [];
      if ("tier" in parsed) tier = parsed.tier;
      if ("tier_reasons" in parsed) tier_reasons = parsed.tier_reasons;
      if (Array.isArray(parsed.diff_files?.missing))
        diffFiles = parsed.diff_files;
    } catch (err) {
      // A failed scope pass can leave a prior round's scope/diff behind;
      // later steps would read them as this round's verdict.
      deleteFile(paths.review_scope);
      deleteFile(paths.diff);
      throw err;
    } finally {
      deleteFile(paths.result);
    }
  });

  // Its own step: throwing inside review_scope would delete the scope file.
  runStep(skips, "diff_coverage", true, () => assertEveryFileInDiff(diffFiles));

  runStep(skips, "intent_comments", false, () => {
    const r = exec(["flow-fetch-intent-comments", prStr]);
    if (r.exitCode !== 0)
      throw new Error(r.stderr || "flow-fetch-intent-comments failed");
    writeFile(paths.intent_comments, r.stdout);
  });

  runStep(skips, "gatekeeper", false, () => {
    const raw = readFile(path.join(dir, "gatekeeper-result.json"));
    if (raw === null) return;
    const parsed = JSON.parse(raw);
    prompt_interpretation_tension = Boolean(
      parsed.prompt_interpretation_tension,
    );
  });

  const criticalSkips = skips.filter((s) => s.critical).map((s) => s.step);

  const clearBgRun = () => (opts.stopBgRun ?? stopAndClearRun)(opts.worktree);
  if (state.toUpperCase() !== "OPEN" || criticalSkips.length > 0) {
    clearBgRun();
  } else {
    try {
      const r = exec(["flow-review-bg", "start", "--worktree", opts.worktree]);
      if (r.exitCode !== 0) {
        clearBgRun();
        skips.push({
          step: "background_helpers",
          reason: r.stderr || "flow-review-bg start failed",
          critical: false,
        });
      }
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (
        e.code !== "ENOENT" &&
        !/not found in \$PATH/i.test(errMessage(err))
      ) {
        clearBgRun();
        skips.push({
          step: "background_helpers",
          reason: errMessage(err),
          critical: false,
        });
      } else {
        notices.push(
          "NOTICE — background-helpers: flow-review-bg not installed (Gemini checks skipped)",
        );
        let raw = "";
        try {
          raw = (opts.readConfig ?? defaultReadConfig)();
        } catch {
          raw = "";
        }
        if (isGeminiLensEnabled(raw)) {
          writeSkippedState(opts.worktree, "gemini-helper-missing");
        } else {
          clearBgRun();
        }
      }
    }
  }
  if (criticalSkips.length > 0) {
    const escalated = setupIncompleteResult(skips);
    const checked = validatePrReviewResult(escalated);
    if (!checked.ok) {
      throw new Error(`setup-incomplete result invalid: ${checked.reason}`);
    }
    writeFile(paths.result, JSON.stringify(escalated, null, 2) + "\n");
  }

  const result: ReviewPrep = {
    pr: opts.pr,
    state,
    draft,
    additions,
    deletions,
    changed_files,
    size_band: sizeBand(additions + deletions),
    scope,
    delta_files,
    prompt_interpretation_tension,
    completeness: skips.length > 0 ? "partial" : "full",
    critical_skips: criticalSkips,
    paths,
    notices,
    skips,
  };
  if (diffFiles !== undefined) result.diff_files = diffFiles;
  if (tier !== undefined) result.tier = tier;
  if (tier_reasons !== undefined) result.tier_reasons = tier_reasons;
  return result;
}
