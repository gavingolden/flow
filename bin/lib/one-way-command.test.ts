import { describe, expect, it } from "vitest";
import { commandTexts, commandsByLine } from "./one-way-command";

const spans = (...s: string[]) => s.map((x) => `- run \`${x}\` now`);

describe("commandTexts fenced blocks", () => {
  it("treats untagged, shell and SQL fences as commands", () => {
    for (const tag of ["", "sh", "bash", "zsh", "shell", "console", "sql"]) {
      const lines = ["```" + tag, "npm publish", "", "```"];
      expect(commandTexts(lines), tag).toEqual(["npm publish"]);
    }
  });

  it("does not treat a ts or json fence as commands, and resumes after it", () => {
    const lines = [
      "```ts",
      "const x = 'npm publish';",
      "```",
      "```json",
      '{"a": "gh pr merge 5"}',
      "```",
      "see `npm publish`",
    ];
    expect(commandTexts(lines)).toEqual(["npm publish"]);
  });
});

describe("commandTexts inline spans", () => {
  it.each([
    "npm publish",
    "FOO=1 npm publish",
    "! gh pr merge 5",
    "sudo rm -rf x",
    "./bin/x deploy",
    "bin/flow eval run x",
    "/usr/local/bin/wrangler deploy",
    "~/.flow/bin/flow-merge-guard merge 5",
    "node_modules/.bin/wrangler deploy",
    "env -u FLOW_SLUG -u TMUX_PANE npx vitest run a.test.ts",
    "env -u FLOW_SLUG FLOW_LIVE=1 bunx vitest",
    "flow-merge-guard merge 5",
    "DROP TABLE users",
  ])("reads %s as a command", (span) => {
    expect(commandTexts(spans(span))).toEqual([span]);
  });

  it.each([
    "bin/lib/a.ts",
    "~/.flow/bin/flow-merge-guard",
    "PreconditionId",
    "subscription",
    "Run the migration now",
    "npm",
  ])("reads %s as prose", (span) => {
    expect(commandTexts(spans(span))).toEqual([]);
  });

  it("aligns results with the input lines", () => {
    expect(commandsByLine(["plain", "use `gh pr merge 5`"])).toEqual([
      [],
      ["gh pr merge 5"],
    ]);
  });
});
