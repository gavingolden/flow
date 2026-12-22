import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyLensNegatives,
  collectLensNegatives,
  isPrBodyFinding,
  normalizeFinding,
  normalizeParsedFindings,
  validateAgentFindings,
  validateConsolidatorResult,
} from "./agent-finding-schema";

const SCHEMA_SCRIPT = path.resolve(__dirname, "agent-finding-schema.ts");

function runCli(args: string[]): {
  status: number;
  stdout: string;
  stderr: string;
} {
  const result = spawnSync("bun", [SCHEMA_SCRIPT, ...args], {
    encoding: "utf8",
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function withTmpFile(contents: string, fn: (filePath: string) => void): void {
  const dir = mkdtempSync(path.join(tmpdir(), "agent-finding-schema-test-"));
  const filePath = path.join(dir, "artifact.json");
  writeFileSync(filePath, contents, "utf8");
  try {
    fn(filePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function withTmpDir(
  files: Record<string, unknown>,
  fn: (dirPath: string) => void,
): void {
  const dir = mkdtempSync(path.join(tmpdir(), "agent-finding-schema-dir-"));
  for (const [name, contents] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), JSON.stringify(contents), "utf8");
  }
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Contract tests for the per-agent finding artifact and the
 * Consolidator-Validator artifact. The Step 3.5 consolidator subagent
 * reads six per-agent JSON files, validates each via
 * `validateAgentFindings`, then writes a merged + filtered + validated
 * artifact at `.flow-tmp/consolidator-result.json` (validated via
 * `validateConsolidatorResult` before the atomic mv). These tests pin
 * the shape of each so a future schema drift can't silently break the
 * consolidator's branch logic.
 */

const VALID_AGENT_FINDINGS: unknown = {
  findings: [
    {
      file: "src/lib/store.ts",
      line: 42,
      end_line: 45,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "Null deref on missing state",
      body: "When `$state` is undefined the dereference at line 42 throws...",
    },
    {
      file: "src/lib/util.ts",
      line: 10,
      label: "praise",
      confidence: 95,
      subject: "Pure helper is easy to test",
      body: "The new helper at util.ts:10 has no side effects.",
    },
  ],
};

const VALID_CONSOLIDATOR_RESULT: unknown = {
  consolidated_findings: [
    {
      file: "src/lib/store.ts",
      line: 42,
      end_line: 45,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "Null deref on missing state",
      body: "When `$state` is undefined the dereference at line 42 throws...",
    },
  ],
  dropped_by_validation: [
    {
      finding_id: "security:src/test/fixtures.ts:5:issue",
      original_finding: {
        file: "src/test/fixtures.ts",
        line: 5,
        label: "issue",
        decoration: "blocking",
        confidence: 90,
        subject: "Hardcoded API key",
        body: "Looks like an API key on line 5",
      },
      reason: "false-positive: cited line is in test fixture",
    },
  ],
  rejected_alternatives: [
    "Considered dropping all <90-confidence findings; rolled back because that would suppress legitimate praise.",
  ],
  anti_patterns_found: [
    "Two agents flagged the same line with different issue classes; dedup window should cluster them.",
  ],
  summary:
    "Consolidated 17 findings from 6 agents into 14 surfaced + 3 dropped during second-opinion validation; bug-detection contributed the highest-confidence cluster, while one off-pattern dedup observation was logged.",
};

describe("validateAgentFindings — happy paths", () => {
  it("accepts a well-formed per-agent output with one issue and one praise", () => {
    const result = validateAgentFindings(VALID_AGENT_FINDINGS);
    expect(result.ok).toBe(true);
  });

  it("accepts an empty findings array (agent found nothing noteworthy)", () => {
    const result = validateAgentFindings({ findings: [] });
    expect(result.ok).toBe(true);
  });

  it("accepts a finding without end_line (optional field)", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "nitpick",
          decoration: "if-minor",
          confidence: 85,
          subject: "x",
          body: "y",
        },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it("accepts a praise finding with the decoration key entirely absent", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "praise",
          confidence: 95,
          subject: "Clean helper",
          body: "The new helper is easy to test.",
        },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it("accepts a praise finding with decoration set to null", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "praise",
          decoration: null,
          confidence: 95,
          subject: "Clean helper",
          body: "The new helper is easy to test.",
        },
      ],
    });
    expect(result.ok).toBe(true);
  });
});

describe("validateAgentFindings — rejections", () => {
  it("rejects a non-object input", () => {
    expect(validateAgentFindings(null).ok).toBe(false);
    expect(validateAgentFindings([]).ok).toBe(false);
    expect(validateAgentFindings("string").ok).toBe(false);
    expect(validateAgentFindings(42).ok).toBe(false);
  });

  it("rejects an artifact missing the 'findings' top-level key", () => {
    const result = validateAgentFindings({ foo: "bar" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("findings");
  });

  it("rejects when 'findings' is an object instead of an array", () => {
    const result = validateAgentFindings({ findings: { not: "array" } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("findings");
  });

  it("rejects a finding where confidence is a string instead of a number", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "issue",
          decoration: "blocking",
          confidence: "92",
          subject: "x",
          body: "y",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("confidence");
  });

  it("rejects a finding with an unknown label", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "warning",
          decoration: "blocking",
          confidence: 92,
          subject: "x",
          body: "y",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("label");
  });

  it("rejects a finding with an unknown decoration", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "issue",
          decoration: "critical",
          confidence: 92,
          subject: "x",
          body: "y",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("decoration");
  });

  it("rejects a praise finding with an invalid enum decoration value", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "praise",
          decoration: "critical",
          confidence: 95,
          subject: "x",
          body: "y",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("decoration");
  });

  it("rejects a praise finding with a non-string decoration", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "praise",
          decoration: 42,
          confidence: 95,
          subject: "x",
          body: "y",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("decoration");
  });

  it("rejects a non-praise finding with the decoration key absent", () => {
    const result = validateAgentFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "issue",
          confidence: 92,
          subject: "x",
          body: "y",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("decoration");
  });

  it("rejects a finding missing 'file'", () => {
    const result = validateAgentFindings({
      findings: [
        {
          line: 1,
          label: "issue",
          decoration: "blocking",
          confidence: 92,
          subject: "x",
          body: "y",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("file");
  });
});

describe("validateConsolidatorResult — happy paths", () => {
  it("accepts a well-formed consolidator result", () => {
    const result = validateConsolidatorResult(VALID_CONSOLIDATOR_RESULT);
    expect(result.ok).toBe(true);
  });

  it("accepts a result with empty consolidated_findings (every per-agent file was empty)", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.consolidated_findings = [];
    fixture.dropped_by_validation = [];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(true);
  });

  it("accepts a result with empty rejected_alternatives and anti_patterns_found", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.rejected_alternatives = [];
    fixture.anti_patterns_found = [];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(true);
  });

  it("accepts a result whose consolidated_findings holds a praise finding with no decoration", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.consolidated_findings = [
      {
        file: "src/lib/util.ts",
        line: 10,
        label: "praise",
        confidence: 95,
        subject: "Pure helper is easy to test",
        body: "The new helper at util.ts:10 has no side effects.",
      },
    ];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(true);
  });
});

describe("validateConsolidatorResult — required-key omissions", () => {
  it.each([
    "consolidated_findings",
    "dropped_by_validation",
    "rejected_alternatives",
    "anti_patterns_found",
    "summary",
  ])("rejects a result missing the '%s' top-level key", (key) => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    delete fixture[key];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain(key);
  });
});

describe("validateConsolidatorResult — wrong-type rejections", () => {
  it("rejects a non-object input", () => {
    expect(validateConsolidatorResult(null).ok).toBe(false);
    expect(validateConsolidatorResult([]).ok).toBe(false);
    expect(validateConsolidatorResult("x").ok).toBe(false);
  });

  it("rejects when consolidated_findings is not an array", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.consolidated_findings = { not: "array" };
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("consolidated_findings");
  });

  it("rejects when dropped_by_validation is not an array", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.dropped_by_validation = "not an array";
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("dropped_by_validation");
  });

  it("rejects when a dropped_by_validation entry is missing finding_id", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.dropped_by_validation = [
      {
        original_finding: { foo: "bar" },
        reason: "false-positive",
      },
    ];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("finding_id");
  });

  it("rejects when a dropped_by_validation entry has a non-object original_finding", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.dropped_by_validation = [
      {
        finding_id: "security:src/x.ts:1:issue",
        original_finding: "not-an-object",
        reason: "false-positive",
      },
    ];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("original_finding");
  });

  it("rejects when a dropped_by_validation entry has an empty reason", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.dropped_by_validation = [
      {
        finding_id: "security:src/x.ts:1:issue",
        original_finding: { foo: "bar" },
        reason: "",
      },
    ];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("reason");
  });

  it("rejects when a consolidated_findings entry is not a plain object (null)", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.consolidated_findings = [null];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("consolidated_findings");
  });

  it("rejects when rejected_alternatives contains a non-string entry", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.rejected_alternatives = [{ obj: true }];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("rejected_alternatives");
  });

  it("rejects when anti_patterns_found contains a non-string entry", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.anti_patterns_found = [42];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("anti_patterns_found");
  });

  it("rejects when summary is an empty string", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.summary = "";
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("summary");
  });

  it("rejects when a consolidated finding has malformed shape", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.consolidated_findings = [
      {
        file: "src/x.ts",
        line: 1,
        label: "issue",
        decoration: "blocking",
        confidence: "not-a-number",
        subject: "x",
        body: "y",
      },
    ];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("confidence");
  });
});

describe("normalizeFinding — label/decoration coercion", () => {
  it("strips a single surrounding-paren pair from decoration", () => {
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "issue",
      decoration: "(blocking)",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.decoration).toBe("blocking");
  });

  it.each([
    "bug-detection",
    "security",
    "pattern-consistency",
    "performance",
    "supply-chain",
    "test-coverage",
    "consistency",
    "testing",
    "add-a-test",
    "doc-fix",
  ])("coerces lens-name label '%s' to suggestion", (label) => {
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label,
      decoration: "blocking",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.label).toBe("suggestion");
  });

  it("leaves an already-valid label untouched", () => {
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.label).toBe("issue");
  });

  it("leaves a genuinely-unknown label untouched (still fails validation)", () => {
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "xyzzy",
      decoration: "blocking",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.label).toBe("xyzzy");
    const result = validateAgentFindings({ findings: [out] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("label");
  });

  it("strips '(critical)' to 'critical' which still fails validation", () => {
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "issue",
      decoration: "(critical)",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.decoration).toBe("critical");
    const result = validateAgentFindings({ findings: [out] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("decoration");
  });

  it("strips exactly one paren pair — '((blocking))' -> '(blocking)' still fails", () => {
    // Pins the one-pass-only guarantee documented at
    // agent-finding-schema.ts:110-111: a double-paren wrap of a *valid*
    // token must not be unwrapped to the bare token. A future change to a
    // `while` loop would unwrap to "blocking" and pass — this trips that.
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "issue",
      decoration: "((blocking))",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.decoration).toBe("(blocking)");
    const result = validateAgentFindings({ findings: [out] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("decoration");
  });

  it("strips '()' to '' which still fails validation (length>=2 guard boundary)", () => {
    // '()' is length 2 and both guards pass, so it strips to '' — a
    // present-but-empty decoration that fails the enum on a different path
    // than the absent-decoration case. The single-char '(' below proves
    // the length>=2 guard leaves length-1 input untouched.
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "issue",
      decoration: "()",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.decoration).toBe("");
    const result = validateAgentFindings({ findings: [out] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("decoration");
  });

  it("leaves a single-char '(' untouched (length>=2 guard)", () => {
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "issue",
      decoration: "(",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.decoration).toBe("(");
  });

  it("trims surrounding whitespace on decoration — '  blocking  ' -> 'blocking'", () => {
    // stripOneParenPair calls .trim() unconditionally (agent-finding-schema.ts:113),
    // so it rescues whitespace-padded agent output even with no parens. A
    // future refactor dropping the .trim() would silently stop accepting
    // ' blocking ' — these two cases trip that.
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "issue",
      decoration: "  blocking  ",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.decoration).toBe("blocking");
    const result = validateAgentFindings({ findings: [out] });
    expect(result.ok).toBe(true);
  });

  it("trims whitespace outside parens — '  (blocking)  ' -> 'blocking'", () => {
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "issue",
      decoration: "  (blocking)  ",
      confidence: 92,
      subject: "x",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.decoration).toBe("blocking");
    const result = validateAgentFindings({ findings: [out] });
    expect(result.ok).toBe(true);
  });

  it("is idempotent — running twice equals running once", () => {
    const input = {
      file: "src/x.ts",
      line: 1,
      label: "consistency",
      decoration: "(blocking)",
      confidence: 92,
      subject: "x",
      body: "y",
    };
    const once = normalizeFinding(input);
    const twice = normalizeFinding(once);
    expect(twice).toEqual(once);
  });

  it("does not mutate the input object", () => {
    const input = {
      file: "src/x.ts",
      line: 1,
      label: "consistency",
      decoration: "(blocking)",
      confidence: 92,
      subject: "x",
      body: "y",
    };
    const snapshot = structuredClone(input);
    normalizeFinding(input);
    expect(input).toEqual(snapshot);
  });

  it("preserves praise decoration-optionality after label coercion", () => {
    // Label is already a valid 'praise'; absent decoration must stay valid.
    const out = normalizeFinding({
      file: "src/x.ts",
      line: 1,
      label: "praise",
      confidence: 95,
      subject: "x",
      body: "y",
    });
    const result = validateAgentFindings({ findings: [out] });
    expect(result.ok).toBe(true);
  });
});

describe("normalizeFinding — file/line recovery from prose prefix", () => {
  it("recovers file and line from a leading '<path>:<line>' prefix in subject", () => {
    const out = normalizeFinding({
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42 — pure helper is easy to test",
      body: "nice",
    }) as Record<string, unknown>;
    expect(out.file).toBe("src/foo.ts");
    expect(out.line).toBe(42);
  });

  it("falls back to the body prefix when the subject has no recoverable prefix", () => {
    const out = normalizeFinding({
      label: "praise",
      confidence: 95,
      subject: "Pure helper is easy to test",
      body: "bin/lib/x.ts:10 — no side effects",
    }) as Record<string, unknown>;
    expect(out.file).toBe("bin/lib/x.ts");
    expect(out.line).toBe(10);
  });

  it("prefers the subject prefix over a body prefix", () => {
    const out = normalizeFinding({
      label: "praise",
      confidence: 95,
      subject: "src/a.ts:1 — from subject",
      body: "src/b.ts:2 — from body",
    }) as Record<string, unknown>;
    expect(out.file).toBe("src/a.ts");
    expect(out.line).toBe(1);
  });

  it("does not clobber a present non-empty file", () => {
    const out = normalizeFinding({
      file: "src/real.ts",
      line: 7,
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42 — text",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.file).toBe("src/real.ts");
    expect(out.line).toBe(7);
  });

  it("recovers file but does not clobber a present numeric line", () => {
    const out = normalizeFinding({
      line: 99,
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42 — text",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.file).toBe("src/foo.ts");
    expect(out.line).toBe(99);
  });

  it("does not recover from a prose lead that is not a path (no '/' or '.')", () => {
    const out = normalizeFinding({
      label: "praise",
      confidence: 95,
      subject: "TODO:42 fix this later",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.file).toBeUndefined();
  });

  it("recovers start line only from a '<path>:<start>-<end>' range prefix (end_line not parsed)", () => {
    const out = normalizeFinding({
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42-45 — range tail is intentionally ignored",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.file).toBe("src/foo.ts");
    expect(out.line).toBe(42);
    expect(out.end_line).toBeUndefined();
  });

  it("does not recover when digits run into letters (the \\b boundary rejects ':42abc')", () => {
    const out = normalizeFinding({
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42abc — malformed line token",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.file).toBeUndefined();
  });

  it("recovers from a present-but-empty file (file: '' triggers recovery like an absent key)", () => {
    const out = normalizeFinding({
      file: "",
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42 — empty file string is not 'present'",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.file).toBe("src/foo.ts");
    expect(out.line).toBe(42);
  });

  it("recovers file and start line from a '<path>:<line>:<col>' triple prefix (col dropped)", () => {
    const out = normalizeFinding({
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42:10 — trailing :col is one token too many",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.file).toBe("src/foo.ts");
    expect(out.line).toBe(42);
  });

  it("is idempotent — recovering twice equals recovering once", () => {
    const input = {
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42 — text",
      body: "y",
    };
    const once = normalizeFinding(input);
    const twice = normalizeFinding(once);
    expect(twice).toEqual(once);
  });

  it("does not mutate the input object", () => {
    const input = {
      label: "praise",
      confidence: 95,
      subject: "src/foo.ts:42 — text",
      body: "y",
    };
    const snapshot = structuredClone(input);
    normalizeFinding(input);
    expect(input).toEqual(snapshot);
  });

  it("makes a prose-located praise finding pass validation after the normalize walker", () => {
    const out = normalizeParsedFindings({
      findings: [
        {
          label: "praise",
          confidence: 95,
          subject: "src/foo.ts:42 — pure helper is easy to test",
          body: "nice",
        },
      ],
    });
    const result = validateAgentFindings(out);
    expect(result.ok).toBe(true);
  });

  it("still rejects a finding with no recoverable location anywhere (after normalize)", () => {
    const out = normalizeParsedFindings({
      findings: [
        {
          label: "issue",
          decoration: "blocking",
          confidence: 92,
          subject: "something is wrong",
          body: "no location here",
        },
      ],
    });
    const result = validateAgentFindings(out);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("file");
  });
});

describe("normalizeParsedFindings — shape-aware walker", () => {
  it("normalizes each entry of a per-agent findings[] array", () => {
    const out = normalizeParsedFindings({
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "consistency",
          decoration: "(blocking)",
          confidence: 92,
          subject: "x",
          body: "y",
        },
      ],
    }) as Record<string, unknown>;
    const findings = out.findings as Record<string, unknown>[];
    expect(findings[0].label).toBe("suggestion");
    expect(findings[0].decoration).toBe("blocking");
  });

  it("normalizes each entry of a consolidated_findings[] array", () => {
    const out = normalizeParsedFindings({
      consolidated_findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "testing",
          decoration: "(non-blocking)",
          confidence: 92,
          subject: "x",
          body: "y",
        },
      ],
    }) as Record<string, unknown>;
    const findings = out.consolidated_findings as Record<string, unknown>[];
    expect(findings[0].label).toBe("suggestion");
    expect(findings[0].decoration).toBe("non-blocking");
  });

  it("normalizes both arrays independently when an object carries both keys", () => {
    const out = normalizeParsedFindings({
      findings: [
        {
          file: "a.ts",
          line: 1,
          label: "doc-fix",
          decoration: "(blocking)",
          confidence: 90,
          subject: "a",
          body: "a",
        },
      ],
      consolidated_findings: [
        {
          file: "b.ts",
          line: 2,
          label: "add-a-test",
          decoration: "(if-minor)",
          confidence: 91,
          subject: "b",
          body: "b",
        },
      ],
    }) as Record<string, unknown>;
    const findings = out.findings as Record<string, unknown>[];
    const consolidated = out.consolidated_findings as Record<string, unknown>[];
    expect(findings[0].label).toBe("suggestion");
    expect(findings[0].decoration).toBe("blocking");
    expect(consolidated[0].label).toBe("suggestion");
    expect(consolidated[0].decoration).toBe("if-minor");
  });

  it("returns non-object input untouched (null)", () => {
    expect(normalizeParsedFindings(null)).toBe(null);
  });

  it("passes through an object whose 'findings' value is not an array unchanged", () => {
    // A non-array `findings` is not walked — it flows through so the
    // downstream validator can emit its own "must be an array" error
    // rather than this walker throwing.
    const input = { findings: "x" };
    const out = normalizeParsedFindings(input) as Record<string, unknown>;
    expect(out.findings).toBe("x");
  });
});

describe("agent-finding-schema CLI — `--validate <path>`", () => {
  it("exits 2 with usage on stderr when --validate flag is missing", () => {
    const result = runCli([]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage:");
    expect(result.stdout).toBe("");
  });

  it("exits 2 with usage on stderr when --validate is given without a path argument", () => {
    const result = runCli(["--validate"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage:");
    expect(result.stdout).toBe("");
  });

  it("exits 1 with read failure on stderr when the target path does not exist", () => {
    const missingPath = path.join(
      tmpdir(),
      "agent-finding-missing-" + Date.now() + ".json",
    );
    const result = runCli(["--validate", missingPath]);
    expect(result.status).toBe(1);
    const parsed = JSON.parse(result.stderr.trim());
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toContain("read failed");
    expect(parsed.path).toBe(missingPath);
  });

  it("exits 1 with JSON parse failure on stderr when the file contains malformed JSON", () => {
    withTmpFile("{ not valid json", (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(1);
      const parsed = JSON.parse(result.stderr.trim());
      expect(parsed.ok).toBe(false);
      expect(parsed.reason).toContain("JSON parse failed");
      expect(parsed.path).toBe(filePath);
    });
  });

  it("exits 0 with {ok: true} on stdout for a well-formed per-agent finding artifact", () => {
    withTmpFile(JSON.stringify(VALID_AGENT_FINDINGS), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(result.stderr).toBe("");
    });
  });

  it("exits 0 with {ok: true} for a per-agent artifact whose praise finding omits decoration", () => {
    const artifact = {
      findings: [
        {
          file: "src/lib/util.ts",
          line: 10,
          label: "praise",
          confidence: 95,
          subject: "Pure helper is easy to test",
          body: "The new helper at util.ts:10 has no side effects.",
        },
      ],
    };
    withTmpFile(JSON.stringify(artifact), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(result.stderr).toBe("");
    });
  });

  it("exits 0 for a per-agent file whose praise finding has its location only in subject prose", () => {
    const artifact = {
      findings: [
        {
          label: "praise",
          confidence: 95,
          subject: "src/lib/util.ts:10 — pure helper is easy to test",
          body: "The new helper has no side effects.",
        },
      ],
    };
    withTmpFile(JSON.stringify(artifact), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(result.stderr).toBe("");
    });
  });

  it("exits 0 with {ok: true} on stdout for a well-formed consolidator result artifact", () => {
    withTmpFile(JSON.stringify(VALID_CONSOLIDATOR_RESULT), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(result.stderr).toBe("");
    });
  });

  it("exits 1 with schema validation reason on stderr for a shape-invalid per-agent input", () => {
    withTmpFile(JSON.stringify({ findings: "not an array" }), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(1);
      const parsed = JSON.parse(result.stderr.trim());
      expect(parsed.ok).toBe(false);
      expect(parsed.reason).toContain("findings");
      expect(parsed.path).toBe(filePath);
    });
  });

  it("exits 1 with schema validation reason on stderr for a shape-invalid consolidator input", () => {
    withTmpFile(
      JSON.stringify({ consolidated_findings: [], summary: "" }),
      (filePath) => {
        const result = runCli(["--validate", filePath]);
        expect(result.status).toBe(1);
        const parsed = JSON.parse(result.stderr.trim());
        expect(parsed.ok).toBe(false);
        expect(parsed.reason).toBeDefined();
        expect(parsed.path).toBe(filePath);
      },
    );
  });

  it("exits 0 for a per-agent file with parenthesized decoration and lens-name label (coerced)", () => {
    const artifact = {
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "consistency",
          decoration: "(blocking)",
          confidence: 92,
          subject: "x",
          body: "y",
        },
      ],
    };
    withTmpFile(JSON.stringify(artifact), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(result.stderr).toBe("");
    });
  });

  it("exits 1 with a label-related reason for a per-agent file with a genuinely-unknown label", () => {
    const artifact = {
      findings: [
        {
          file: "src/x.ts",
          line: 1,
          label: "xyzzy",
          decoration: "blocking",
          confidence: 92,
          subject: "x",
          body: "y",
        },
      ],
    };
    withTmpFile(JSON.stringify(artifact), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(1);
      const parsed = JSON.parse(result.stderr.trim());
      expect(parsed.ok).toBe(false);
      expect(parsed.reason).toContain("label");
      expect(parsed.path).toBe(filePath);
    });
  });

  it("exits 0 for a consolidator file whose consolidated_findings carry coercible drift", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.consolidated_findings = [
      {
        file: "src/x.ts",
        line: 1,
        label: "testing",
        decoration: "(non-blocking)",
        confidence: 92,
        subject: "x",
        body: "y",
      },
    ];
    withTmpFile(JSON.stringify(fixture), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(result.stderr).toBe("");
    });
  });

  it("dispatches by JSON shape — 'consolidated_findings' key picks the consolidator validator", () => {
    // A degenerate input that has 'consolidated_findings' but is otherwise
    // missing required keys must route to the consolidator validator and
    // surface a consolidator-shaped error rather than an agent-findings
    // error.
    withTmpFile(JSON.stringify({ consolidated_findings: [] }), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(1);
      const parsed = JSON.parse(result.stderr.trim());
      expect(parsed.ok).toBe(false);
      // The consolidator validator reports the first missing key.
      expect(parsed.reason).toMatch(
        /dropped_by_validation|rejected_alternatives|anti_patterns_found|summary/,
      );
    });
  });
});

describe("normalizeFinding — title->subject alias", () => {
  it("aliases a present title to subject when subject is absent", () => {
    const out = normalizeFinding({
      file: "src/foo.ts",
      line: 42,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      title: "Short description keyed as title",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.subject).toBe("Short description keyed as title");
  });

  it("does not clobber a present non-empty subject", () => {
    const out = normalizeFinding({
      file: "src/foo.ts",
      line: 42,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      title: "from title",
      subject: "from subject",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.subject).toBe("from subject");
  });

  it("aliases title to subject when subject is present-but-empty", () => {
    const out = normalizeFinding({
      file: "src/foo.ts",
      line: 42,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      title: "from title",
      subject: "",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.subject).toBe("from title");
  });

  it("is idempotent — aliasing twice equals aliasing once", () => {
    const input = {
      file: "src/foo.ts",
      line: 42,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      title: "keyed as title",
      body: "y",
    };
    const once = normalizeFinding(input);
    const twice = normalizeFinding(once);
    expect(twice).toEqual(once);
  });

  it("does not mutate the input object", () => {
    const input = {
      file: "src/foo.ts",
      line: 42,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      title: "keyed as title",
      body: "y",
    };
    const snapshot = structuredClone(input);
    normalizeFinding(input);
    expect(input).toEqual(snapshot);
  });

  it("seeds file/line recovery from a title-carried <path>:<line> prefix (alias runs before recovery)", () => {
    const out = normalizeFinding({
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      title: "src/foo.ts:42 — location keyed only in the title prose",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.subject).toBe(
      "src/foo.ts:42 — location keyed only in the title prose",
    );
    expect(out.file).toBe("src/foo.ts");
    expect(out.line).toBe(42);
  });

  it("makes a title-only finding pass validation after the normalize walker", () => {
    const out = normalizeParsedFindings({
      findings: [
        {
          file: "src/foo.ts",
          line: 42,
          label: "issue",
          decoration: "blocking",
          confidence: 92,
          title: "keyed as title, no subject",
          body: "y",
        },
      ],
    });
    const result = validateAgentFindings(out);
    expect(result.ok).toBe(true);
  });

  it("still fails validation when a finding has neither subject nor title", () => {
    const out = normalizeParsedFindings({
      findings: [
        {
          file: "src/foo.ts",
          line: 42,
          label: "issue",
          decoration: "blocking",
          confidence: 92,
          body: "no short description anywhere",
        },
      ],
    });
    const result = validateAgentFindings(out);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("subject");
  });
});

describe("normalizeFinding — line recovery/default when file present", () => {
  it("recovers line from a subject prose prefix when file present but line missing", () => {
    const out = normalizeFinding({
      file: "src/foo.ts",
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "src/foo.ts:88 — line keyed only in prose",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.line).toBe(88);
  });

  it("recovers line from a body prose prefix when file present, line missing, and subject has no prefix", () => {
    const out = normalizeFinding({
      file: "src/foo.ts",
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "no location in this subject",
      body: "src/foo.ts:99 — line keyed only in body prose",
    }) as Record<string, unknown>;
    expect(out.line).toBe(99);
  });

  it("defaults line to 1 when file present, line missing, and no prose location exists", () => {
    const out = normalizeFinding({
      file: "src/foo.ts",
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "no location in prose",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.line).toBe(1);
  });

  it("defaults a non-numeric line to 1 when file present and no prose location", () => {
    const out = normalizeFinding({
      file: "src/foo.ts",
      line: "nope",
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "no location in prose",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.line).toBe(1);
  });

  it("does not clobber a present numeric line", () => {
    const out = normalizeFinding({
      file: "src/foo.ts",
      line: 7,
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "src/foo.ts:88 — prose line ignored",
      body: "y",
    }) as Record<string, unknown>;
    expect(out.line).toBe(7);
  });

  it("is idempotent — defaulting twice equals defaulting once", () => {
    const input = {
      file: "src/foo.ts",
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "no location in prose",
      body: "y",
    };
    const once = normalizeFinding(input);
    const twice = normalizeFinding(once);
    expect(twice).toEqual(once);
  });

  it("does not mutate the input object", () => {
    const input = {
      file: "src/foo.ts",
      label: "issue",
      decoration: "blocking",
      confidence: 92,
      subject: "no location in prose",
      body: "y",
    };
    const snapshot = structuredClone(input);
    normalizeFinding(input);
    expect(input).toEqual(snapshot);
  });

  it("makes a line-omitted finding pass validation after the normalize walker", () => {
    const out = normalizeParsedFindings({
      findings: [
        {
          file: "src/coverage.ts",
          label: "todo",
          decoration: "non-blocking",
          confidence: 90,
          subject: "needs a test",
          body: "no line supplied",
        },
      ],
    });
    const result = validateAgentFindings(out);
    expect(result.ok).toBe(true);
  });
});

describe("agent-finding-schema CLI — title/line drift recovery", () => {
  it("exits 0 for a per-agent artifact whose finding is keyed `title` not `subject`", () => {
    const artifact = {
      findings: [
        {
          file: "src/lib/util.ts",
          line: 10,
          label: "issue",
          decoration: "blocking",
          confidence: 90,
          title: "keyed as title",
          body: "drift mode: title-for-subject",
        },
      ],
    };
    withTmpFile(JSON.stringify(artifact), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(result.stderr).toBe("");
    });
  });

  it("exits 0 for a per-agent artifact whose finding names a file but omits line", () => {
    const artifact = {
      findings: [
        {
          file: "src/lib/coverage.ts",
          label: "todo",
          decoration: "non-blocking",
          confidence: 90,
          subject: "needs a test",
          body: "drift mode: line omitted",
        },
      ],
    };
    withTmpFile(JSON.stringify(artifact), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(result.stderr).toBe("");
    });
  });
});

describe("classifyLensNegatives — tri-state read", () => {
  it("classifies an absent key as 'absent'", () => {
    expect(classifyLensNegatives({ findings: [] })).toEqual({
      rejected_alternatives: "absent",
      anti_patterns_found: "absent",
    });
  });

  it("classifies an empty array as 'empty'", () => {
    expect(
      classifyLensNegatives({
        findings: [],
        rejected_alternatives: [],
        anti_patterns_found: [],
      }),
    ).toEqual({ rejected_alternatives: "empty", anti_patterns_found: "empty" });
  });

  it("classifies a non-empty valid array as 'populated'", () => {
    expect(
      classifyLensNegatives({
        findings: [],
        rejected_alternatives: [
          { considered_approach: "a", why_rejected: "b" },
        ],
        anti_patterns_found: [
          { location: "x.ts:1", pattern: "p", recommendation: "r" },
        ],
      }),
    ).toEqual({
      rejected_alternatives: "populated",
      anti_patterns_found: "populated",
    });
  });

  it.each([
    ["a string", "not-an-array"],
    ["a number", 42],
    ["null", null],
    ["a plain object", { foo: "bar" }],
  ])(
    "classifies a present-but-non-array value (%s) as 'absent' without throwing",
    (_label, value) => {
      expect(() =>
        classifyLensNegatives({
          findings: [],
          rejected_alternatives: value,
          anti_patterns_found: value,
        }),
      ).not.toThrow();
      expect(
        classifyLensNegatives({
          findings: [],
          rejected_alternatives: value,
          anti_patterns_found: value,
        }),
      ).toEqual({
        rejected_alternatives: "absent",
        anti_patterns_found: "absent",
      });
    },
  );

  it("classifies a non-object top-level input as absent on both slots without throwing", () => {
    expect(() => classifyLensNegatives(null)).not.toThrow();
    expect(classifyLensNegatives(null)).toEqual({
      rejected_alternatives: "absent",
      anti_patterns_found: "absent",
    });
    expect(classifyLensNegatives("not an object")).toEqual({
      rejected_alternatives: "absent",
      anti_patterns_found: "absent",
    });
  });
});

describe("collectLensNegatives — tolerant per-entry collector", () => {
  it("keeps valid entries in both arrays and reports skipped: 0", () => {
    const result = collectLensNegatives({
      findings: [],
      rejected_alternatives: [
        { considered_approach: "tried X", why_rejected: "X regressed Y" },
      ],
      anti_patterns_found: [
        {
          location: "src/a.ts:10",
          pattern: "off-pattern",
          recommendation: "fix it",
        },
      ],
    });
    expect(result.rejected_alternatives).toEqual([
      { considered_approach: "tried X", why_rejected: "X regressed Y" },
    ]);
    expect(result.anti_patterns_found).toEqual([
      {
        location: "src/a.ts:10",
        pattern: "off-pattern",
        recommendation: "fix it",
      },
    ]);
    expect(result.skipped).toBe(0);
  });

  it("drops an entry missing a required string field and counts it as skipped", () => {
    const result = collectLensNegatives({
      findings: [],
      rejected_alternatives: [
        { considered_approach: "tried X" }, // missing why_rejected
        { considered_approach: "tried Y", why_rejected: "Y broke Z" },
      ],
      anti_patterns_found: [
        { location: "a.ts:1", pattern: "p" }, // missing recommendation
      ],
    });
    expect(result.rejected_alternatives).toEqual([
      { considered_approach: "tried Y", why_rejected: "Y broke Z" },
    ]);
    expect(result.anti_patterns_found).toEqual([]);
    expect(result.skipped).toBe(2);
  });

  it("recovers a bare-string rejected entry via normalization, but still drops null/array entries in either array without throwing", () => {
    const result = collectLensNegatives({
      findings: [],
      rejected_alternatives: [
        "not an object",
        null,
        { considered_approach: "tried X", why_rejected: "X regressed Y" },
      ],
      anti_patterns_found: [
        [1, 2, 3],
        { location: "a.ts:1", pattern: "p", recommendation: "fix" },
      ],
    });
    // A bare string in `rejected_alternatives` is recoverable —
    // normalizeNegativeEntry maps it to
    // {considered_approach: <string>, why_rejected: "(not stated by the lens)"}
    // — so it now survives instead of counting as skipped.
    expect(result.rejected_alternatives).toEqual([
      {
        considered_approach: "not an object",
        why_rejected: "(not stated by the lens)",
      },
      { considered_approach: "tried X", why_rejected: "X regressed Y" },
    ]);
    expect(result.anti_patterns_found).toEqual([
      { location: "a.ts:1", pattern: "p", recommendation: "fix" },
    ]);
    // null (rejected_alternatives) and [1,2,3] (anti_patterns_found) are
    // still unrecoverable non-object/non-string entries.
    expect(result.skipped).toBe(2);
  });

  it("drops an entry with a wrong-typed field", () => {
    const result = collectLensNegatives({
      findings: [],
      rejected_alternatives: [{ considered_approach: 42, why_rejected: "x" }],
      anti_patterns_found: [
        { location: "a.ts:1", pattern: "p", recommendation: 7 },
      ],
    });
    expect(result.rejected_alternatives).toEqual([]);
    expect(result.anti_patterns_found).toEqual([]);
    expect(result.skipped).toBe(2);
  });

  it("returns empty arrays and skipped: 0 when both keys are absent", () => {
    const result = collectLensNegatives({ findings: [] });
    expect(result).toEqual({
      rejected_alternatives: [],
      anti_patterns_found: [],
      skipped: 0,
    });
  });

  it("returns empty arrays without throwing on non-object input", () => {
    expect(collectLensNegatives(null)).toEqual({
      rejected_alternatives: [],
      anti_patterns_found: [],
      skipped: 0,
    });
  });
});

describe("validateAgentFindings — malformed negative keys never fail the artifact", () => {
  it("still validates with a malformed rejected_alternatives array", () => {
    const result = validateAgentFindings({
      findings: [],
      rejected_alternatives: [{ considered_approach: "missing why_rejected" }],
    });
    expect(result.ok).toBe(true);
  });

  it("still validates with a malformed anti_patterns_found array", () => {
    const result = validateAgentFindings({
      findings: [],
      anti_patterns_found: ["not even an object"],
    });
    expect(result.ok).toBe(true);
  });

  it("still validates when both negative keys are present-but-non-array", () => {
    const result = validateAgentFindings({
      findings: [],
      rejected_alternatives: "not an array",
      anti_patterns_found: 42,
    });
    expect(result.ok).toBe(true);
  });
});

describe("validateConsolidatorResult — optional lens pass-through keys", () => {
  it("validates when all three lens keys are absent (regression guard for the optional-keys deviation)", () => {
    const result = validateConsolidatorResult(VALID_CONSOLIDATOR_RESULT);
    expect(result.ok).toBe(true);
  });

  it("validates when all three lens keys are present with valid entries", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.lens_rejected_alternatives = [
      { considered_approach: "a", why_rejected: "b", lens: "security" },
    ];
    fixture.lens_anti_patterns_found = [
      {
        location: "src/a.ts:1",
        pattern: "p",
        recommendation: "r",
        lens: "bug-detection",
      },
    ];
    fixture.lens_negatives_missing = ["performance", "gemini"];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(true);
  });

  it("rejects a lens_rejected_alternatives entry missing the 'lens' tag", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.lens_rejected_alternatives = [
      { considered_approach: "a", why_rejected: "b" },
    ];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.reason).toContain("lens_rejected_alternatives");
  });

  it("rejects a lens_anti_patterns_found entry with a structurally-wrong field", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.lens_anti_patterns_found = [
      {
        location: "src/a.ts:1",
        pattern: "p",
        recommendation: 7,
        lens: "security",
      },
    ];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("lens_anti_patterns_found");
  });

  it("rejects lens_negatives_missing when it contains a non-string entry", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.lens_negatives_missing = [42];
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("lens_negatives_missing");
  });

  describe("lens_skipped", () => {
    const withSkipped = (value: unknown) => {
      const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
        string,
        unknown
      >;
      fixture.lens_skipped = value;
      return validateConsolidatorResult(fixture);
    };

    it("accepts a valid skip record", () => {
      expect(
        withSkipped([
          {
            lens: "security",
            reason: "safeguards-stop",
            request_ids: ["req_1"],
          },
        ]).ok,
      ).toBe(true);
    });

    it("accepts a named other cause with its detail, and an unknown one", () => {
      expect(
        withSkipped([
          {
            lens: "security",
            reason: "other",
            detail: "Usage limit reached",
            request_ids: [],
          },
          { lens: "performance", reason: "unknown", request_ids: [] },
        ]).ok,
      ).toBe(true);
    });

    it("rejects a wrong reason, non-string ids and a non-array", () => {
      const bad = [
        [{ lens: "security", reason: "stopped", request_ids: [] }],
        [{ lens: "security", reason: "other", detail: 1, request_ids: [] }],
        [{ lens: "security", reason: "safeguards-stop", request_ids: [1] }],
        { lens: "security" },
      ];
      for (const value of bad) {
        const result = withSkipped(value);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason).toContain("lens_skipped");
      }
    });
  });

  it("rejects lens_rejected_alternatives when it is not an array", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.lens_rejected_alternatives = "not an array";
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.reason).toContain("lens_rejected_alternatives");
  });
});

describe("validateConsolidatorResult — scope_verdict", () => {
  it("accepts a consolidator result without scope_verdict", () => {
    const result = validateConsolidatorResult(VALID_CONSOLIDATOR_RESULT);
    expect(result.ok).toBe(true);
  });

  it("accepts scope_verdict {widen:true, reason:'...'}", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.scope_verdict = {
      widen: true,
      reason: "cross-file contract break",
    };
    const result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(true);
  });

  it("rejects scope_verdict with a non-boolean widen or missing reason", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.scope_verdict = { widen: "yes", reason: "x" };
    let result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("scope_verdict");

    fixture.scope_verdict = { widen: true };
    result = validateConsolidatorResult(fixture);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("scope_verdict");
  });

  it("accepts a synthetic gated agent artifact via validateAgentFindings", () => {
    const artifact = {
      findings: [],
      rejected_alternatives: [],
      anti_patterns_found: [],
      gated: { reason: "docs-only diff (1 files)" },
    };
    const result = validateAgentFindings(artifact);
    expect(result.ok).toBe(true);
  });
});

describe("agent-finding-schema CLI — widened per-agent success envelope", () => {
  it("carries negatives and skipped on the per-agent success path", () => {
    const artifact = {
      findings: [],
      rejected_alternatives: [
        { considered_approach: "a", why_rejected: "b" },
        { considered_approach: "missing field" },
      ],
      anti_patterns_found: [],
    };
    withTmpFile(JSON.stringify(artifact), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
      expect(parsed.negatives).toEqual({
        rejected_alternatives: "populated",
        anti_patterns_found: "empty",
      });
      expect(parsed.skipped).toBe(1);
    });
  });

  it("reports negatives: absent/absent and skipped: 0 when neither key is present", () => {
    withTmpFile(JSON.stringify(VALID_AGENT_FINDINGS), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.negatives).toEqual({
        rejected_alternatives: "absent",
        anti_patterns_found: "absent",
      });
      expect(parsed.skipped).toBe(0);
    });
  });

  it("leaves the consolidator-artifact envelope unchanged ({ok: true} only)", () => {
    withTmpFile(JSON.stringify(VALID_CONSOLIDATOR_RESULT), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed).toEqual({ ok: true });
    });
  });
});

describe("agent-finding-schema CLI — `--collect-lens-negatives <dir>`", () => {
  it("happy path over all six canonical artifacts", () => {
    const artifact = (n: number) => ({
      findings: [],
      rejected_alternatives: [
        { considered_approach: `approach ${n}`, why_rejected: `reason ${n}` },
      ],
      anti_patterns_found: [
        {
          location: `f${n}.ts:1`,
          pattern: `pattern ${n}`,
          recommendation: `fix ${n}`,
        },
      ],
    });
    withTmpDir(
      {
        "agent-output-bug-detection.json": artifact(1),
        "agent-output-security.json": artifact(2),
        "agent-output-pattern-consistency.json": artifact(3),
        "agent-output-performance.json": artifact(4),
        "agent-output-supply-chain.json": artifact(5),
        "agent-output-test-coverage.json": artifact(6),
      },
      (dir) => {
        const result = runCli(["--collect-lens-negatives", dir]);
        expect(result.status).toBe(0);
        const parsed = JSON.parse(result.stdout.trim());
        expect(parsed.lens_rejected_alternatives).toHaveLength(6);
        expect(parsed.lens_anti_patterns_found).toHaveLength(6);
        expect(parsed.lens_negatives_missing).toEqual([]);
        for (const entry of parsed.lens_rejected_alternatives) {
          expect(typeof entry.lens).toBe("string");
          expect(entry.lens.length).toBeGreaterThan(0);
        }
      },
    );
  });

  it("contributes lens-tagged product negatives when agent-output-product.json is present (absence-is-silent is covered separately below)", () => {
    const artifact = {
      findings: [],
      rejected_alternatives: [
        {
          considered_approach: "synthesize a template",
          why_rejected: "drifts from the brief",
        },
      ],
      anti_patterns_found: [
        {
          location: "skills/foo/SKILL.md:1",
          pattern: "mechanism-first prose",
          recommendation: "lead with user impact",
        },
      ],
    };
    withTmpDir(
      {
        "agent-output-bug-detection.json": {
          findings: [],
          rejected_alternatives: [],
          anti_patterns_found: [],
        },
        "agent-output-product.json": artifact,
      },
      (dir) => {
        const result = runCli(["--collect-lens-negatives", dir]);
        expect(result.status).toBe(0);
        const parsed = JSON.parse(result.stdout.trim());
        expect(parsed.lens_rejected_alternatives).toEqual([
          {
            considered_approach: "synthesize a template",
            why_rejected: "drifts from the brief",
            lens: "product",
          },
        ]);
        expect(parsed.lens_anti_patterns_found).toEqual([
          {
            location: "skills/foo/SKILL.md:1",
            pattern: "mechanism-first prose",
            recommendation: "lead with user impact",
            lens: "product",
          },
        ]);
        // product's absence from disk is skipped SILENTLY, same as any
        // other optional lens — it must not appear in lens_negatives_missing.
        expect(parsed.lens_negatives_missing).toEqual([]);
      },
    );
  });

  it("skips a missing artifact file silently", () => {
    withTmpDir(
      {
        "agent-output-bug-detection.json": {
          findings: [],
          rejected_alternatives: [
            { considered_approach: "a", why_rejected: "b" },
          ],
          anti_patterns_found: [],
        },
      },
      (dir) => {
        const result = runCli(["--collect-lens-negatives", dir]);
        expect(result.status).toBe(0);
        const parsed = JSON.parse(result.stdout.trim());
        expect(parsed.lens_rejected_alternatives).toHaveLength(1);
        // Only bug-detection's slots are non-absent; every other
        // canonical lens file is simply absent from disk, which is
        // skipped SILENTLY — it must not appear in lens_negatives_missing.
        expect(parsed.lens_negatives_missing).toEqual([]);
      },
    );
  });

  it("appends '<lens> (N unreadable)' when a non-absent slot yields zero valid entries", () => {
    withTmpDir(
      {
        "agent-output-security.json": {
          findings: [],
          rejected_alternatives: [{ considered_approach: "only one field" }],
          anti_patterns_found: [],
        },
      },
      (dir) => {
        const result = runCli(["--collect-lens-negatives", dir]);
        expect(result.status).toBe(0);
        const parsed = JSON.parse(result.stdout.trim());
        expect(parsed.lens_rejected_alternatives).toEqual([]);
        expect(parsed.lens_negatives_missing).toEqual([
          "security (1 unreadable)",
        ]);
      },
    );
  });

  it("renders the valid entry AND omits the unreadable marker when a non-absent slot mixes one valid and one unmappable entry", () => {
    // Regression for `anyEntries` gating in `accumulateLensFile`: a lens
    // slot with >= 1 valid entry must render that entry AND must NOT also
    // append a `(N unreadable)` residual marker — that marker is reserved
    // for the all-skipped case (`!anyEntries && collected.skipped > 0`).
    withTmpDir(
      {
        "agent-output-security.json": {
          findings: [],
          rejected_alternatives: [
            { considered_approach: "used eval()", why_rejected: "RCE risk" },
            { considered_approach: "only one field" },
          ],
          anti_patterns_found: [],
        },
      },
      (dir) => {
        const result = runCli(["--collect-lens-negatives", dir]);
        expect(result.status).toBe(0);
        const parsed = JSON.parse(result.stdout.trim());
        expect(parsed.lens_rejected_alternatives).toEqual([
          {
            considered_approach: "used eval()",
            why_rejected: "RCE risk",
            lens: "security",
          },
        ]);
        expect(parsed.lens_negatives_missing).toEqual([]);
      },
    );
  });

  it("still supports --validate envelopes unchanged alongside the new sub-mode", () => {
    withTmpFile(JSON.stringify(VALID_AGENT_FINDINGS), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout.trim());
      expect(parsed.ok).toBe(true);
    });
  });
});

describe("PR-description findings (target: pr-body)", () => {
  const prBodyFinding = {
    target: "pr-body",
    section: "Test Steps",
    label: "suggestion",
    decoration: "non-blocking",
    confidence: 80,
    subject: "Test Step assumes the reader opened the code",
    body: "Step 2 says 'run the helper' without naming the command.",
  };

  it("validates a pr-body finding with no file/line, also through the --validate CLI", () => {
    const artifact = { findings: [prBodyFinding] };
    expect(validateAgentFindings(artifact).ok).toBe(true);
    withTmpFile(JSON.stringify(artifact), (filePath) => {
      const result = runCli(["--validate", filePath]);
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout.trim()).ok).toBe(true);
    });
  });

  it("strips a stray file/line/end_line on normalize, then validates", () => {
    const normalized = normalizeFinding({
      ...prBodyFinding,
      file: "src/foo.ts",
      line: 314,
      end_line: 316,
    }) as Record<string, unknown>;
    expect(normalized).not.toHaveProperty("file");
    expect(normalized).not.toHaveProperty("line");
    expect(normalized).not.toHaveProperty("end_line");
    expect(validateAgentFindings({ findings: [normalized] }).ok).toBe(true);
  });

  it("recovers no file/line from a prose prefix on a pr-body finding", () => {
    const normalized = normalizeFinding({
      ...prBodyFinding,
      subject: "src/foo.ts:42 — step is vague",
    }) as Record<string, unknown>;
    expect(normalized).not.toHaveProperty("file");
    expect(normalized).not.toHaveProperty("line");
  });

  it("rejects an unknown target and names the field", () => {
    const r = validateAgentFindings({
      findings: [{ ...prBodyFinding, target: "elsewhere" }],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("target");
  });

  it("rejects an empty section and names the field", () => {
    const r = validateAgentFindings({
      findings: [{ ...prBodyFinding, section: "" }],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("section");
  });

  it("rejects, without normalization, a pr-body finding that carries file", () => {
    const r = validateAgentFindings({
      findings: [{ ...prBodyFinding, file: "src/foo.ts" }],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("must not carry file/line/end_line");
  });

  it("accepts a pr-body finding inside consolidated_findings", () => {
    const fixture = structuredClone(VALID_CONSOLIDATOR_RESULT) as Record<
      string,
      unknown
    >;
    fixture.consolidated_findings = [
      { ...prBodyFinding, finding_id: "product:pr-body:Test Steps:suggestion" },
    ];
    expect(validateConsolidatorResult(fixture).ok).toBe(true);
  });

  it("normalizeFinding drops a null target and a null section", () => {
    const code = normalizeFinding({
      file: "a.ts",
      line: 1,
      label: "issue",
      decoration: "non-blocking",
      subject: "s",
      body: "b",
      confidence: 90,
      target: null,
    }) as Record<string, unknown>;
    expect("target" in code).toBe(false);
    const pr = normalizeFinding({ ...prBodyFinding, section: null }) as Record<
      string,
      unknown
    >;
    expect("section" in pr).toBe(false);
    expect(pr.target).toBe("pr-body");
  });

  it("isPrBodyFinding is true only for target pr-body objects", () => {
    expect(isPrBodyFinding(prBodyFinding)).toBe(true);
    expect(isPrBodyFinding({ ...prBodyFinding, target: "code" })).toBe(false);
    expect(isPrBodyFinding({ file: "a.ts", line: 1 })).toBe(false);
    expect(isPrBodyFinding(null)).toBe(false);
    expect(isPrBodyFinding("pr-body")).toBe(false);
  });
});
