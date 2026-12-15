import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NEXT_ACTION_BY_REASON } from "./flow-gate-summary";

/**
 * Every escalation name flow's skills and helpers emit must be a listed class
 * (a key of NEXT_ACTION_BY_REASON), or its real recipe is lost to the
 * `unclassified` catch-all. Extracts names from `NEEDS HUMAN: <name>`,
 * `"escalation_tag": "<name>"`, `flow-gate-summary ... --reason <name>` and
 * `flow-notify ... --tag <name>`; other helpers' `--reason` flags
 * (flow-manager-ctl, flow-ui-critique, ...) are not escalation names.
 */

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

type Cited = { name: string; file: string; line: number };

const NAME_TOKEN = /^[A-Za-z][A-Za-z0-9_-]*$/;
const SPACED_HEAD = /^[a-z][a-z0-9-]*[ \t]+[A-Za-z][\w-]*(?:[ \t]+[\w-]+)*$/;
const TRAILING_PUNCT = /[`"'.,;:)*]+$/;

// A cited value counts only when its head (before the first colon) is a
// literal name; `<placeholder>`, `$VAR` and `$(...)` are the caller's to fill.
// Mirrors parseReason's head rule: a name followed by a space-separated word
// before the first colon is one unlisted head, not a listed name plus detail.
function headName(value: string): string | null {
  const head = value.split(":")[0].replace(TRAILING_PUNCT, "").trim();
  if (NAME_TOKEN.test(head)) return head;
  return SPACED_HEAD.test(head) ? head : null;
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

const oddBackticks = (s: string): boolean =>
  (s.match(/`/g)?.length ?? 0) % 2 === 1;

// Joins `\` continuations and a backtick span wrapped onto the next line, so a
// command split across lines is read as one. Returns each logical line with
// the physical line it starts on.
function logicalLines(text: string): { text: string; line: number }[] {
  const rows = text.split("\n");
  const out: { text: string; line: number }[] = [];
  const isFence = (r: string) => /^\s*(```|~~~)/.test(r);
  let inFence = false;
  for (let i = 0; i < rows.length; i++) {
    let joined = rows[i];
    const start = i + 1;
    const fenceRow = isFence(joined);
    if (fenceRow) inFence = !inFence;
    let proseJoins = 0;
    while (!fenceRow && i + 1 < rows.length) {
      if (/\\\s*$/.test(joined)) {
        joined = `${joined.replace(/\\\s*$/, "")} ${rows[++i].trim()}`;
      } else if (
        !inFence &&
        proseJoins < 4 &&
        oddBackticks(joined) &&
        rows[i + 1].trim() !== "" &&
        !isFence(rows[i + 1])
      ) {
        proseJoins++;
        joined = `${joined} ${rows[++i].trim()}`;
      } else {
        break;
      }
    }
    out.push({ text: joined, line: start });
  }
  return out;
}

// The text of one helper invocation inside a logical line: from the helper
// name to the closing backtick of its span or the next other helper call
// (a nested `<(flow-...)` stays inside).
function invocations(lineText: string, helper: string): string[] {
  const found: string[] = [];
  let from = 0;
  for (;;) {
    const at = lineText.indexOf(helper, from);
    if (at < 0) break;
    from = at + helper.length;
    if (/[\w-]/.test(lineText[at - 1] ?? " ")) continue;
    if (/[\w-]/.test(lineText[from] ?? " ")) continue;
    let end = lineText.length;
    const rest = lineText.slice(from);
    const next =
      /(?<!\()(?<![\w/-])flow-[a-z][a-z-]*(?![a-z-])(?!\.(?:ts|md|json)\b)/g;
    const other = next.exec(rest);
    if (other) end = from + other.index;
    if (oddBackticks(lineText.slice(0, at))) {
      const close = lineText.indexOf("`", from);
      if (close >= 0) end = Math.min(end, close);
    }
    found.push(lineText.slice(from, end));
  }
  return found;
}

function flagValues(invocation: string, flag: string): string[] {
  const values: string[] = [];
  const re = new RegExp(
    `(?<![\\w-])${flag}\\s+(?:"([^"]*)"|'([^']*)'|(\\S+))`,
    "g",
  );
  for (let m = re.exec(invocation); m; m = re.exec(invocation)) {
    values.push(m[1] ?? m[2] ?? m[3]);
  }
  return values;
}

export function extractEscalationNames(text: string, file: string): Cited[] {
  const cited: Cited[] = [];
  const add = (value: string, index: number | null, line?: number) => {
    const name = headName(value);
    if (name === null) return;
    cited.push({
      name,
      file,
      line: line ?? lineOf(text, index ?? 0),
    });
  };

  // `NEEDS HUMAN: <name>`; a single line break is joined only inside a
  // backtick span (the span opened earlier on the same line).
  const sentinel =
    /NEEDS HUMAN:([ \t]+|[ \t]*\r?\n[ \t]*)(\S+(?:[ \t]+[A-Za-z][\w-]*(?=[ \t]*:))?)/g;
  for (let m = sentinel.exec(text); m; m = sentinel.exec(text)) {
    if (m[1].includes("\n")) {
      const lineStart = text.lastIndexOf("\n", m.index) + 1;
      if (!oddBackticks(text.slice(lineStart, m.index))) continue;
    }
    add(m[2], m.index);
  }

  const tag = /"escalation_tag":\s*"([^"]*)"|\bescalation_tag:\s*"([^"]*)"/g;
  for (let m = tag.exec(text); m; m = tag.exec(text)) {
    add(m[1] ?? m[2], m.index);
  }

  for (const row of logicalLines(text)) {
    for (const inv of invocations(row.text, "flow-gate-summary")) {
      for (const v of flagValues(inv, "--reason")) add(v, null, row.line);
    }
    for (const inv of invocations(row.text, "flow-notify")) {
      for (const v of flagValues(inv, "--tag")) add(v, null, row.line);
    }
  }
  return cited;
}

function walk(dir: string, keep: (file: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, keep));
    else if (keep(full)) out.push(full);
  }
  return out;
}

function unlisted(cited: Cited[]): Cited[] {
  return cited.filter((c) => !Object.hasOwn(NEXT_ACTION_BY_REASON, c.name));
}

function describeOffenders(offenders: Cited[]): string {
  return offenders
    .map(
      (o) =>
        `${path.relative(REPO_ROOT, o.file)}:${o.line} cites '${o.name}', which is not a key of NEXT_ACTION_BY_REASON`,
    )
    .join("\n");
}

describe("escalation reason lint", () => {
  it("every escalation name cited in skills/**/*.md and references/**/*.md is a listed class", () => {
    const files = ["skills", "references"].flatMap((dir) =>
      walk(path.join(REPO_ROOT, dir), (f) => f.endsWith(".md")),
    );
    const cited = files.flatMap((f) =>
      extractEscalationNames(fs.readFileSync(f, "utf8"), f),
    );
    // Non-zero guard: an extractor that silently finds nothing proves nothing.
    expect(cited.length).toBeGreaterThan(40);
    const offenders = unlisted(cited);
    expect(offenders, describeOffenders(offenders)).toEqual([]);
  });

  it("every escalation_tag literal in non-test bin/**/*.ts is a listed class", () => {
    const files = walk(
      path.join(REPO_ROOT, "bin"),
      (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
    );
    const cited = files.flatMap((f) =>
      extractEscalationNames(fs.readFileSync(f, "utf8"), f),
    );
    expect(cited.map((c) => c.name)).toContain("review-setup-incomplete");
    const offenders = unlisted(cited);
    expect(offenders, describeOffenders(offenders)).toEqual([]);
  });

  describe("extraction", () => {
    it("reads a plain sentinel and a colon-detail sentinel", () => {
      expect(
        extractEscalationNames(
          "escalate `NEEDS HUMAN: coder-failed` then `NEEDS HUMAN: task-tool-unavailable: new-feature-scout`",
          "x.md",
        ).map((c) => c.name),
      ).toEqual(["coder-failed", "task-tool-unavailable"]);
    });

    it("joins a single line break inside a backtick span", () => {
      const cited = extractEscalationNames(
        "escalate `NEEDS HUMAN:\npr-review-missing-artifact` now",
        "x.md",
      );
      expect(cited.map((c) => c.name)).toEqual(["pr-review-missing-artifact"]);
    });

    it("skips placeholders and shell variables", () => {
      expect(
        extractEscalationNames(
          'NEEDS HUMAN: <reason>\nflow-gate-summary --reason "$TAG" --status needs-human\nflow-notify --tag "<reason>"',
          "x.md",
        ),
      ).toEqual([]);
    });

    it("reads --reason only on flow-gate-summary and --tag only on flow-notify", () => {
      const cited = extractEscalationNames(
        [
          "flow-gate-summary --status needs-human \\",
          "  --reason merge-failed --why x",
          'flow-notify --status needs-human --reason "$TLDR" --tag "gh-error: boom"',
          'flow-manager-ctl --reason "not an escalation name"',
          'flow-ui-critique record --reason "<detail code>"',
        ].join("\n"),
        "x.md",
      );
      expect(cited.map((c) => c.name)).toEqual(["merge-failed", "gh-error"]);
    });

    it("joins a wrapped flow-gate-summary span in prose", () => {
      const cited = extractEscalationNames(
        "render via `flow-gate-summary --status needs-human --reason\nmerge-failed` and stop",
        "x.md",
      );
      expect(cited.map((c) => c.name)).toEqual(["merge-failed"]);
    });

    it("reads escalation_tag in JSON and TypeScript literals", () => {
      const cited = extractEscalationNames(
        '"escalation_tag": "agent-stalled: pr-review-fix-applier"\nconst r = { escalation_tag: "review-setup-incomplete" };',
        "x.ts",
      );
      expect(cited.map((c) => c.name)).toEqual([
        "agent-stalled",
        "review-setup-incomplete",
      ]);
    });

    it("stops a flow-gate-summary call at another helper's --reason", () => {
      const cited = extractEscalationNames(
        "`flow-gate-summary --status needs-human --reason merge-failed` then flow-manager-ctl --reason not-a-class",
        "x.md",
      );
      expect(cited.map((c) => c.name)).toEqual(["merge-failed"]);
    });

    it("does not stop at a file-name mention of the helper", () => {
      const cited = extractEscalationNames(
        "flow-gate-summary --status needs-human --reason merge-failed (see flow-gate-summary.ts)",
        "x.md",
      );
      expect(cited.map((c) => c.name)).toEqual(["merge-failed"]);
    });

    it("reads a flag on the sixth line of a backslash-continued fenced call", () => {
      const cited = extractEscalationNames(
        [
          "```bash",
          "flow-gate-summary \\",
          "  --status needs-human \\",
          "  --pr-url x \\",
          "  --why y \\",
          "  --tldr z \\",
          "  --reason not-a-class",
          "```",
        ].join("\n"),
        "x.md",
      );
      expect(unlisted(cited).map((c) => c.name)).toEqual(["not-a-class"]);
    });

    it("[negative] a name followed by a spaced detail is one unlisted head", () => {
      const cited = extractEscalationNames(
        "`NEEDS HUMAN: worktree-create-failed fatal: boom`",
        "x.md",
      );
      expect(unlisted(cited).map((c) => c.name)).toEqual([
        "worktree-create-failed fatal",
      ]);
    });

    it("[negative] a fabricated sentinel name fails the list check", () => {
      const cited = extractEscalationNames("NEEDS HUMAN: not-a-class", "x.md");
      expect(unlisted(cited).map((c) => c.name)).toEqual(["not-a-class"]);
    });

    it("[negative] a wrapped sentinel naming an unlisted class fails the list check", () => {
      const cited = extractEscalationNames(
        "see `NEEDS HUMAN:\nnot-a-class` above",
        "x.md",
      );
      expect(unlisted(cited).map((c) => c.name)).toEqual(["not-a-class"]);
    });

    it("[negative] a line break outside a backtick span is not joined", () => {
      expect(
        extractEscalationNames("then NEEDS HUMAN:\nsomething else", "x.md"),
      ).toEqual([]);
    });
  });
});
