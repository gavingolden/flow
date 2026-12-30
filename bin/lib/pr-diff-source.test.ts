import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import {
  defaultLocalGit,
  localPrDiff,
  parsePrFiles,
  parsePrRefs,
  prFilesArgs,
  type LocalGit,
} from "./pr-diff-source";

const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
);

let repo: string;

function sh(...args: string[]): string {
  return execFileSync("git", ["-C", repo, ...args], {
    env: gitEnv,
    encoding: "utf8",
  }).trim();
}

function write(name: string, body: string): void {
  fs.writeFileSync(path.join(repo, name), body);
}

function commit(message: string): string {
  sh("add", "-A");
  sh("commit", "-q", "-m", message);
  return sh("rev-parse", "HEAD");
}

let base: string;
let head: string;

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), "flow-pr-diff-source-"));
  execFileSync("git", ["init", "-q", repo], { env: gitEnv });
  sh("config", "user.name", "Test");
  sh("config", "user.email", "test@example.invalid");
  sh("config", "diff.noprefix", "true");
  write("old-name.txt", "one\ntwo\nthree\nfour\n");
  write("doomed.txt", "bye\n");
  base = commit("base");
  sh("mv", "old-name.txt", "new-name.txt");
  fs.rmSync(path.join(repo, "doomed.txt"));
  write("café.txt", "latte\n");
  head = commit("head");
  write("beyond.txt", "not part of the pull request\n");
  commit("local only");
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

const git: LocalGit = (args, cwd) => defaultLocalGit(args, cwd);

describe("localPrDiff", () => {
  it("diffs exactly base...head with pinned prefixes and raw names", () => {
    const result = localPrDiff({ worktree: repo, pr: 1, base, head, git });

    expect(result.ok).toBe(true);
    const diff = result.ok ? result.diff : "";
    expect(diff).toContain("rename from old-name.txt");
    expect(diff).toContain("rename to new-name.txt");
    expect(diff).toContain("diff --git a/doomed.txt b/doomed.txt");
    expect(diff).toContain("diff --git a/café.txt b/café.txt");
    expect(diff).not.toContain("beyond.txt");
  });

  it("reports ok:false when the head commit is missing and cannot be fetched", () => {
    const result = localPrDiff({
      worktree: repo,
      pr: 1,
      base,
      head: "f".repeat(40),
      git,
    });

    expect(result.ok).toBe(false);
    const reason = result.ok ? "" : result.reason;
    expect(reason).toContain("fffffff could not be fetched from origin");
    expect(reason).not.toContain("\n");
  });

  it("refuses commit ids that are not hex", () => {
    const result = localPrDiff({
      worktree: repo,
      pr: 1,
      base: "--upload-pack=x",
      head,
      git,
    });

    expect(result.ok).toBe(false);
  });
});

describe("parsing", () => {
  it("returns null for non-JSON or incomplete refs", () => {
    expect(parsePrRefs("a.ts\n")).toBeNull();
    expect(parsePrRefs("{}")).toBeNull();
    expect(parsePrRefs("null")).toBeNull();
  });

  it("reads the two commits and the file count", () => {
    const sha = "a".repeat(40);
    const json = JSON.stringify({
      baseRefOid: sha,
      headRefOid: sha,
      changedFiles: 3,
    });
    expect(parsePrRefs(json)).toEqual({
      base: sha,
      head: sha,
      changedFiles: 3,
    });
  });

  it("parses a multi-page file list", () => {
    const pages = ["a.ts\nb.ts\n", "dir/c d.ts\n"].join("");
    expect(parsePrFiles(pages)).toEqual(["a.ts", "b.ts", "dir/c d.ts"]);
    expect(prFilesArgs(7)).toContain("--paginate");
  });
});
