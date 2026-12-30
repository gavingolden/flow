/**
 * The one source for a PR's changed-file list and for a diff built from the
 * local clone when GitHub refuses or truncates its own. Nothing here runs at
 * import time.
 */

import { spawnSync } from "node:child_process";

export type LocalGit = (
  args: string[],
  cwd: string,
) => { stdout: string; stderr?: string; exitCode: number };

export type PrRefs = { base: string; head: string; changedFiles: number };

const SHA = /^[0-9a-f]{7,64}$/i;
const GIT_TIMEOUT_MS = 60_000;
const GIT_MAX_BUFFER = 512 * 1024 * 1024;

export function prFilesArgs(pr: number): string[] {
  return [
    "api",
    "--paginate",
    `repos/{owner}/{repo}/pulls/${pr}/files?per_page=100`,
    "--jq",
    ".[].filename",
  ];
}

export function parsePrFiles(stdout: string): string[] {
  return stdout.split("\n").filter((line) => line.trim() !== "");
}

export function prRefsArgs(pr: number): string[] {
  return [
    "pr",
    "view",
    String(pr),
    "--json",
    "baseRefOid,headRefOid,changedFiles",
  ];
}

export function parsePrRefs(stdout: string): PrRefs | null {
  try {
    const parsed = JSON.parse(stdout);
    const { baseRefOid, headRefOid, changedFiles } = parsed ?? {};
    if (!SHA.test(baseRefOid) || !SHA.test(headRefOid)) return null;
    if (typeof changedFiles !== "number") return null;
    return { base: baseRefOid, head: headRefOid, changedFiles };
  } catch {
    return null;
  }
}

export function firstLine(text: string | undefined): string {
  return (text ?? "").trim().split("\n")[0] ?? "";
}

export function localPrDiff(input: {
  worktree: string;
  pr: number;
  base: string;
  head: string;
  git: LocalGit;
}): { ok: true; diff: string } | { ok: false; reason: string } {
  const { worktree, pr, base, head, git } = input;
  if (!SHA.test(base) || !SHA.test(head)) {
    return { ok: false, reason: "the pull request's commit ids are not valid" };
  }
  const has = (sha: string): boolean =>
    git(["cat-file", "-e", `${sha}^{commit}`], worktree).exitCode === 0;

  for (const [sha, ref] of [
    [base, base],
    [head, `refs/pull/${pr}/head`],
  ]) {
    if (has(sha)) continue;
    const fetched = git(
      ["fetch", "--quiet", "--no-tags", "origin", ref],
      worktree,
    );
    if (has(sha)) continue;
    const detail = firstLine(fetched.stderr);
    return {
      ok: false,
      reason: `commit ${sha.slice(0, 7)} could not be fetched from origin${detail ? `: ${detail}` : ""}`,
    };
  }

  // Pinned so the user's git config cannot change the format the parsers read.
  const result = git(
    [
      "-c",
      "core.quotePath=false",
      "-c",
      "diff.noprefix=false",
      "-c",
      "diff.mnemonicPrefix=false",
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "-M",
      `${base}...${head}`,
    ],
    worktree,
  );
  if (result.exitCode !== 0) {
    return {
      ok: false,
      reason: `git diff failed${result.stderr ? `: ${firstLine(result.stderr)}` : ""}`,
    };
  }
  return { ok: true, diff: result.stdout };
}

/** `localPrDiff` from the finished reply to a `prRefsArgs` call. */
export function localDiffFromRefs(
  view: { stdout: string; exitCode: number },
  o: { worktree: string; pr: number; git: LocalGit },
): ReturnType<typeof localPrDiff> & { refs: PrRefs | null } {
  const refs = view.exitCode === 0 ? parsePrRefs(view.stdout) : null;
  if (!refs) {
    const reason = "could not read the pull request's commits";
    return { ok: false, reason, refs };
  }
  return { ...localPrDiff({ ...o, base: refs.base, head: refs.head }), refs };
}

export const defaultLocalGit: LocalGit = (args, cwd) => {
  const r = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
  });
  return {
    stdout: r.stdout ?? "",
    stderr: r.stderr || r.error?.message || "",
    exitCode: r.status ?? 1,
  };
};
