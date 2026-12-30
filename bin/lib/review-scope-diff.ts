/**
 * Where review scope's changed-file list and full diff come from: GitHub
 * first, the local clone when GitHub refuses or comes up short.
 */

import { countCoverage, type DiffFiles } from "./diff-parts";
import {
  localPrDiff,
  parsePrFiles,
  parsePrRefs,
  prFilesArgs,
  prRefsArgs,
  type LocalGit,
  type PrRefs,
} from "./pr-diff-source";

type Gh = (args: string[]) => {
  stdout: string;
  exitCode: number;
  stderr?: string;
};

// GitHub's file list stops at 3,000; `gh pr view --json files` stops at 100.
const PAGINATED_CEILING = 3000;
const PR_VIEW_CEILING = 100;

export type PrFileList = { files: string[]; ceiling: number };

export function listPrFiles(gh: Gh, pr: number): PrFileList | null {
  const paged = gh(prFilesArgs(pr));
  const files = paged.exitCode === 0 ? parsePrFiles(paged.stdout) : [];
  if (files.length > 0) return { files, ceiling: PAGINATED_CEILING };
  const view = gh([
    "pr",
    "view",
    String(pr),
    "--json",
    "files",
    "--jq",
    ".files[].path",
  ]);
  if (view.exitCode !== 0) return null;
  return { files: parsePrFiles(view.stdout), ceiling: PR_VIEW_CEILING };
}

function firstLine(text: string | undefined): string {
  return (text ?? "").trim().split("\n")[0] ?? "";
}

export type FullDiff =
  | {
      ok: true;
      diff: string;
      source: DiffFiles["source"];
      refs: PrRefs | null;
    }
  | { ok: false; message: string };

export function fetchFullDiff(input: {
  pr: number;
  worktree: string;
  files: string[];
  gh: Gh;
  git: LocalGit;
}): FullDiff {
  const { pr, worktree, files, gh, git } = input;
  const remote = gh(["pr", "diff", String(pr)]);
  const lacking = (diff: string): number =>
    countCoverage({
      diff,
      expectedFiles: files,
      shortened: 0,
      source: "github",
    }).missing.length;
  const remoteOk = remote.exitCode === 0;
  if (remoteOk && lacking(remote.stdout) === 0) {
    return { ok: true, diff: remote.stdout, source: "github", refs: null };
  }

  const view = gh(prRefsArgs(pr));
  const refs = view.exitCode === 0 ? parsePrRefs(view.stdout) : null;
  const local = refs
    ? localPrDiff({ worktree, pr, base: refs.base, head: refs.head, git })
    : {
        ok: false as const,
        reason: "could not read the pull request's commits",
      };
  if (local.ok && (!remoteOk || lacking(local.diff) < lacking(remote.stdout))) {
    return { ok: true, diff: local.diff, source: "local", refs };
  }
  if (remoteOk) {
    return { ok: true, diff: remote.stdout, source: "github", refs };
  }
  const detail = firstLine(remote.stderr);
  const reason = local.ok ? "" : local.reason;
  return {
    ok: false,
    message: `gh pr diff failed${detail ? `: ${detail}` : ""}; local diff failed: ${reason}`,
  };
}

/** How many files the PR changes that the list never named. */
export function unlistedFileCount(input: {
  pr: number;
  gh: Gh;
  list: PrFileList;
  refs: PrRefs | null;
}): number {
  let refs = input.refs;
  if (!refs && input.list.files.length >= input.list.ceiling) {
    const view = input.gh(prRefsArgs(input.pr));
    refs = view.exitCode === 0 ? parsePrRefs(view.stdout) : null;
  }
  return refs ? Math.max(0, refs.changedFiles - input.list.files.length) : 0;
}

export function withUnlisted(files: DiffFiles, unlisted: number): DiffFiles {
  if (unlisted === 0) return files;
  return {
    ...files,
    expected: files.expected + unlisted,
    missing: [...files.missing, `${unlisted} more files GitHub did not list`],
  };
}
