import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CLAUDE_AI_BIN_WARNING_PREFIX,
  classifyStrictValidate,
} from "./plugin-validate-report";

const BIN = {
  path: "bin",
  message: `${CLAUDE_AI_BIN_WARNING_PREFIX}, though Claude Code loads it.`,
};

function report(over: Record<string, unknown> = {}) {
  return JSON.stringify({
    manifest: { errors: [], warnings: [] },
    contents: [{ path: "bin", errors: [], warnings: [BIN] }],
    ...over,
  });
}

describe(classifyStrictValidate, () => {
  it("should pass exit 0 without parsing stdout", () => {
    expect(classifyStrictValidate({ stdout: "not json", exitCode: 0 })).toEqual(
      { ok: true, tolerated: [] },
    );
  });

  it("should tolerate the bin-only warning on exit 1", () => {
    const v = classifyStrictValidate({ stdout: report(), exitCode: 1 });
    expect(v).toEqual({ ok: true, tolerated: [BIN] });
  });

  it("should fail on an extra manifest warning, naming it", () => {
    const v = classifyStrictValidate({
      stdout: report({
        manifest: {
          errors: [],
          warnings: [{ path: "bogusField", message: "Unknown field" }],
        },
      }),
      exitCode: 1,
    });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.detail).toContain("bogusField");
  });

  it("should fail on a contents error", () => {
    const v = classifyStrictValidate({
      stdout: report({
        contents: [
          { path: "skills", errors: [{ path: "skills/x", message: "bad" }] },
        ],
      }),
      exitCode: 1,
    });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.detail).toContain("error skills/x: bad");
  });

  it("should fail on a bin path with a different message", () => {
    const v = classifyStrictValidate({
      stdout: report({
        contents: [
          { warnings: [{ path: "bin", message: "something else entirely" }] },
        ],
      }),
      exitCode: 1,
    });
    expect(v.ok).toBe(false);
  });

  it("should fail on the claude.ai wording at a non-bin path", () => {
    const v = classifyStrictValidate({
      stdout: report({
        contents: [
          {
            warnings: [
              {
                path: "skills",
                message: `${CLAUDE_AI_BIN_WARNING_PREFIX} (reworded tail)`,
              },
            ],
          },
        ],
      }),
      exitCode: 1,
    });
    expect(v.ok).toBe(false);
  });

  it("should never tolerate the claude.ai wording as an error", () => {
    const v = classifyStrictValidate({
      stdout: report({
        contents: [
          {
            errors: [
              { path: "bin", message: `${CLAUDE_AI_BIN_WARNING_PREFIX}.` },
            ],
          },
        ],
      }),
      exitCode: 1,
    });
    expect(v.ok).toBe(false);
  });

  it("should fail on empty stdout with an upgrade hint", () => {
    const v = classifyStrictValidate({ stdout: "", exitCode: 1 });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.detail).toContain("could not parse");
    expect(!v.ok && v.detail).toContain("upgrade Claude Code");
  });

  it("should fail when the report names nothing to explain the exit", () => {
    const v = classifyStrictValidate({
      stdout: JSON.stringify({ manifest: { errors: [], warnings: [] } }),
      exitCode: 1,
    });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.detail).toContain("names no error or warning");
  });

  it("should ignore directory.findings", () => {
    const v = classifyStrictValidate({
      stdout: report({
        directory: {
          findings: [{ severity: "error", path: "x", message: "nope" }],
        },
      }),
      exitCode: 1,
    });
    expect(v.ok).toBe(true);
  });

  it("should truncate long messages to 200 chars", () => {
    const v = classifyStrictValidate({
      stdout: report({
        manifest: { warnings: [{ path: "p", message: "x".repeat(500) }] },
      }),
      exitCode: 1,
    });
    expect(!v.ok && v.detail).toContain(`p: ${"x".repeat(200)}`);
    expect(!v.ok && v.detail).not.toContain("x".repeat(201));
  });
});

const claudeMissing =
  spawnSync("sh", ["-c", "command -v claude"], { stdio: "pipe" }).status !== 0;
const REAL_CLI_TIMEOUT_MS = 60_000;

describe("real claude plugin validate --strict --json", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0))
      fs.rmSync(d, { recursive: true, force: true });
  });

  function validate(extra: Record<string, unknown>) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-validate-"));
    dirs.push(base);
    const plugin = path.join(base, "plugin");
    fs.mkdirSync(path.join(plugin, ".claude-plugin"), { recursive: true });
    fs.mkdirSync(path.join(plugin, "bin"));
    fs.writeFileSync(
      path.join(plugin, ".claude-plugin", "plugin.json"),
      JSON.stringify({
        name: "probe-plugin",
        version: "1.0.0",
        description: "fixture",
        author: { name: "test" },
        ...extra,
      }),
    );
    fs.writeFileSync(
      path.join(plugin, "bin", "hello"),
      "#!/bin/sh\necho hi\n",
      {
        mode: 0o755,
      },
    );
    const home = path.join(base, "home");
    fs.mkdirSync(home);
    const r = spawnSync(
      "claude",
      ["plugin", "validate", "--strict", "--json", plugin],
      {
        env: { ...process.env, HOME: home, CI: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
        timeout: 45_000,
      },
    );
    return classifyStrictValidate({
      stdout: r.stdout ?? "",
      exitCode: r.status ?? -1,
    });
  }

  it.skipIf(claudeMissing)(
    "should accept a bin-carrying plugin",
    () => {
      expect(validate({}).ok).toBe(true);
    },
    REAL_CLI_TIMEOUT_MS,
  );

  it.skipIf(claudeMissing)(
    "should reject an unknown plugin.json field naming it",
    () => {
      const v = validate({ bogusField: 1 });
      expect(v.ok).toBe(false);
      expect(!v.ok && v.detail).toContain("bogusField");
    },
    REAL_CLI_TIMEOUT_MS,
  );
});
