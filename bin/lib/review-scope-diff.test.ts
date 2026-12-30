import { describe, expect, it } from "vitest";
import {
  fetchFullDiff,
  listPrFiles,
  unlistedFileCount,
  withUnlisted,
} from "./review-scope-diff";

const block = (name: string) =>
  `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-a\n+b\n`;
const reply = (stdout: string, exitCode = 0) => ({ stdout, exitCode });
const refs = (changedFiles: number) =>
  JSON.stringify({
    baseRefOid: "a".repeat(40),
    headRefOid: "b".repeat(40),
    changedFiles,
  });

const fetch = (remote: string, local: string) =>
  fetchFullDiff({
    pr: 1,
    worktree: "/w",
    files: ["a.ts", "b.ts"],
    gh: (args) => reply(args[1] === "diff" ? remote : refs(2)),
    git: (args) => reply(args.includes("diff") ? local : ""),
  });

describe("fetchFullDiff when GitHub's diff comes up short", () => {
  it("uses the local diff when it covers more files", () => {
    const r = fetch(block("a.ts"), block("a.ts") + block("b.ts"));
    expect(r).toMatchObject({ ok: true, source: "local" });
  });

  it("keeps GitHub's diff when the local one covers no more", () => {
    const r = fetch(block("a.ts"), block("b.ts"));
    expect(r).toMatchObject({ ok: true, source: "github" });
  });
});

describe("files GitHub did not list", () => {
  it("counts those past the 100-name fallback list as missing", () => {
    const names = Array.from({ length: 100 }, (_, i) => `f${i}.ts`);
    const gh = (args: string[]) => {
      if (args[0] === "api") return reply("", 1);
      return reply(args.includes("files") ? names.join("\n") : refs(130));
    };
    const list = listPrFiles(gh, 1)!;

    const unlisted = unlistedFileCount({ pr: 1, gh, list, refs: null });
    const counted = withUnlisted(
      {
        expected: 100,
        delivered: 100,
        shortened: 0,
        missing: [],
        source: "github",
      },
      unlisted,
    );

    expect(unlisted).toBe(30);
    expect(counted.expected).toBe(130);
    expect(counted.missing).toEqual(["30 more files GitHub did not list"]);
  });
});
