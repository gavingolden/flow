import { spawnSync } from "node:child_process";

function gitOut(args: string[], cwd: string): string | null {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000,
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** Best-effort: any failure reads as "nothing unpushed". */
export function hasUnpushedCommit(worktree: string | undefined): boolean {
  if (!worktree) return false;
  const branch = gitOut(["branch", "--show-current"], worktree);
  if (!branch) return false;
  // Not @{u}: pipeline branches can track origin/main.
  const ahead = gitOut(
    ["rev-list", "--count", `origin/${branch}..HEAD`],
    worktree,
  );
  return Number(ahead) > 0;
}
