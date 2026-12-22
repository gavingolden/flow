import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assembleConsolidatorResult,
  DROP_REASONS,
  loadCandidates,
  slimCandidate,
  validateDecisions,
  type Candidate,
} from "./consolidator-assemble";
import { validateConsolidatorResult } from "./agent-finding-schema";

const SCHEMA_SCRIPT = path.resolve(__dirname, "agent-finding-schema.ts");
const MANDATORY = [
  "bug-detection",
  "security",
  "pattern-consistency",
  "performance",
  "supply-chain",
  "test-coverage",
];

function code(over: Record<string, unknown> = {}) {
  return {
    file: "src/a.ts",
    line: 10,
    label: "issue",
    decoration: "blocking",
    confidence: 90,
    subject: "x".repeat(120),
    body: "long reviewer body text",
    ...over,
  };
}

let dir: string;

function put(lens: string, artifact: unknown): void {
  writeFileSync(
    `${dir}/agent-output-${lens}.json`,
    JSON.stringify(artifact),
    "utf8",
  );
}

function lensOut(findings: unknown[], extra: Record<string, unknown> = {}) {
  return {
    findings,
    rejected_alternatives: [],
    anti_patterns_found: [],
    ...extra,
  };
}

function seedMandatory(): void {
  for (const lens of MANDATORY) put(lens, lensOut([]));
}

function runCli(args: string[]) {
  const r = spawnSync("bun", [SCHEMA_SCRIPT, ...args], { encoding: "utf8" });
  return {
    status: r.status ?? -1,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
  };
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "consolidator-assemble-test-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function loaded() {
  const r = loadCandidates(dir);
  if (!r.ok) throw new Error(r.reason);
  return r;
}

describe("loadCandidates", () => {
  it("should keep >=80 non-praise and all praise, count below-threshold, and id findings", () => {
    seedMandatory();
    put(
      "security",
      lensOut([
        code(),
        code({ line: 11, confidence: 79 }),
        code({ line: 12, label: "praise", confidence: 10, decoration: null }),
        {
          target: "pr-body",
          section: "Why",
          label: "issue",
          decoration: "non-blocking",
          confidence: 85,
          subject: "s",
          body: "b",
        },
        {
          target: "pr-body",
          label: "issue",
          decoration: "non-blocking",
          confidence: 85,
          subject: "s",
          body: "b",
        },
      ]),
    );
    const r = loaded();
    expect(r.belowThreshold).toBe(1);
    expect(r.candidates.map((c) => c.finding_id)).toEqual([
      "security:src/a.ts:10:issue",
      "security:src/a.ts:12:praise",
      "security:pr-body:Why:issue",
      "security:pr-body:body:issue",
    ]);
    expect(r.lensesRead).toHaveLength(6);
  });

  it("should suffix :<idx> on a within-agent id collision", () => {
    seedMandatory();
    put("security", lensOut([code(), code({ subject: "again" })]));
    expect(loaded().candidates.map((c) => c.finding_id)).toEqual([
      "security:src/a.ts:10:issue",
      "security:src/a.ts:10:issue:1",
    ]);
  });

  it("should treat a gated lens artifact as valid and an invalid optional lens as skipped", () => {
    seedMandatory();
    put("performance", lensOut([], { gated: { reason: "docs-only" } }));
    put("gemini", { findings: "not-an-array" });
    const r = loaded();
    expect(r.candidates).toEqual([]);
    expect(r.lensesRead).not.toContain("gemini");
  });

  it("should record a lens-skip and not fail when a mandatory lens has a skip record", () => {
    seedMandatory();
    rmSync(`${dir}/agent-output-supply-chain.json`);
    writeFileSync(
      `${dir}/lens-skip-supply-chain.json`,
      JSON.stringify({
        lens: "supply-chain",
        reason: "safeguards-stop",
        request_ids: ["req_1"],
      }),
    );
    expect(loaded().lensSkipped).toEqual([
      {
        lens: "supply-chain",
        reason: "safeguards-stop",
        request_ids: ["req_1"],
      },
    ]);
  });

  it.each([
    ["other", "Usage limit reached", "other"],
    ["unknown", null, "unknown"],
    ["something-else", null, "unknown"],
  ])("should read a %s skip reason as %s / %s", (reason, detail, expected) => {
    seedMandatory();
    rmSync(`${dir}/agent-output-security.json`);
    writeFileSync(
      `${dir}/lens-skip-security.json`,
      JSON.stringify({ lens: "security", reason, detail, request_ids: [] }),
    );
    expect(loaded().lensSkipped).toEqual([
      {
        lens: "security",
        reason: expected,
        ...(detail === null ? {} : { detail }),
        request_ids: [],
      },
    ]);
  });

  it("should fail with consolidator-missing-artifact when a mandatory lens is absent", () => {
    seedMandatory();
    rmSync(`${dir}/agent-output-security.json`);
    const r = loadCandidates(dir);
    expect(r).toMatchObject({
      ok: false,
      tag: "consolidator-missing-artifact",
    });
  });

  it("should fail with consolidator-schema-failure on an invalid mandatory lens", () => {
    seedMandatory();
    put("security", { findings: [{ label: "issue" }] });
    expect(loadCandidates(dir)).toMatchObject({
      ok: false,
      tag: "consolidator-schema-failure",
    });
  });
});

describe("slimCandidate", () => {
  it("should drop bodies and truncate subject to 80 chars", () => {
    const slim = slimCandidate({
      ...code(),
      finding_id: "a:b:1:issue",
      agent_source: "a",
      suggestion: "s",
    } as Candidate);
    expect(slim.body).toBeUndefined();
    expect(slim.suggestion).toBeUndefined();
    expect((slim.subject as string).length).toBe(80);
    expect(slim.file).toBe("src/a.ts");
  });
});

describe("validateDecisions", () => {
  function cands(): Candidate[] {
    seedMandatory();
    put("security", lensOut([code(), code({ line: 11 })]));
    put(
      "bug-detection",
      lensOut([
        {
          target: "pr-body",
          label: "issue",
          decoration: "non-blocking",
          confidence: 90,
          subject: "s",
          body: "b",
        },
      ]),
    );
    return loaded().candidates;
  }
  const A = "security:src/a.ts:10:issue";
  const B = "security:src/a.ts:11:issue";
  const P = "bug-detection:pr-body:body:issue";

  it("should accept a duplicate drop whose of is kept", () => {
    expect(
      validateDecisions(
        { drop: [{ finding_id: B, reason: "duplicate", of: A }] },
        cands(),
      ).ok,
    ).toBe(true);
  });

  it.each([
    [
      "unknown id",
      { drop: [{ finding_id: "nope", reason: "duplicate", of: A }] },
    ],
    [
      "duplicate without of",
      { drop: [{ finding_id: B, reason: "duplicate" }] },
    ],
    [
      "duplicate of a dropped finding",
      {
        drop: [
          { finding_id: B, reason: "duplicate", of: A },
          { finding_id: A, reason: "test-fixture" },
        ],
      },
    ],
    [
      "out-of-diff on pr-body",
      { drop: [{ finding_id: P, reason: "out-of-diff" }] },
    ],
    [
      "test-fixture on pr-body",
      { drop: [{ finding_id: P, reason: "test-fixture" }] },
    ],
    ["unknown top-level key note", { drop: [], note: "free text" }],
    [
      "unknown entry key",
      { drop: [{ finding_id: A, reason: "test-fixture", note: "x" }] },
    ],
    ["bad reason", { drop: [{ finding_id: A, reason: "because" }] }],
    [
      "overlong cross_file_widen",
      { drop: [], cross_file_widen: "x".repeat(161) },
    ],
    [
      "low-specificity-praise on a non-praise finding",
      { drop: [{ finding_id: A, reason: "low-specificity-praise" }] },
    ],
    [
      "duplicate across a code and a pr-body finding",
      { drop: [{ finding_id: B, reason: "duplicate", of: P }] },
    ],
  ])("should reject %s", (_name, raw) => {
    expect(validateDecisions(raw, cands()).ok).toBe(false);
  });

  it("should treat a null of and a null or blank cross_file_widen as omitted", () => {
    for (const widen of [null, "", "   "]) {
      const r = validateDecisions(
        {
          drop: [{ finding_id: A, reason: "test-fixture", of: null }],
          cross_file_widen: widen,
        },
        cands(),
      );
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.value.cross_file_widen).toBeUndefined();
        expect(r.value.drop[0].of).toBeUndefined();
      }
    }
  });

  it("should expose the closed reason list", () => {
    expect(DROP_REASONS).toContain("claim-does-not-hold");
  });
});

describe("assembleConsolidatorResult", () => {
  const NEG = {
    lens_rejected_alternatives: [],
    lens_anti_patterns_found: [],
    lens_negatives_missing: [],
  };

  function twoCands(): Candidate[] {
    seedMandatory();
    put("security", lensOut([code(), code({ line: 11, file: "src/b.ts" })]));
    return loaded().candidates;
  }

  it("should drop a duplicate, validate, and keep negatives empty", () => {
    const c = twoCands();
    const res = assembleConsolidatorResult(
      c,
      {
        drop: [
          {
            finding_id: c[1].finding_id,
            reason: "duplicate",
            of: c[0].finding_id,
          },
        ],
      },
      NEG,
      [],
      3,
      null,
    );
    expect(validateConsolidatorResult(res).ok).toBe(true);
    expect(res.consolidated_findings).toHaveLength(1);
    expect(res.dropped_by_validation[0].reason).toBe(
      `duplicate of ${c[0].finding_id}`,
    );
    expect(res.rejected_alternatives).toEqual([]);
    expect(res.anti_patterns_found).toEqual([]);
    expect(res.summary).toContain("Kept 1 of 2");
    expect(res.summary).toContain("3 below the confidence threshold");
    expect(res.scope_verdict).toBeUndefined();
  });

  it("should widen on a delta scope when a kept finding is outside delta_files", () => {
    const c = twoCands();
    const res = assembleConsolidatorResult(c, { drop: [] }, NEG, [], 0, {
      scope: "delta",
      delta_files: ["src/a.ts"],
    });
    expect(res.scope_verdict).toMatchObject({ widen: true });
    expect(res.scope_verdict?.reason).toContain("src/b.ts");
  });

  it("should widen on cross_file_widen only on a delta scope", () => {
    const c = twoCands();
    const inDelta = { scope: "delta", delta_files: ["src/a.ts", "src/b.ts"] };
    expect(
      assembleConsolidatorResult(
        c,
        { drop: [], cross_file_widen: "callers in x.ts" },
        NEG,
        [],
        0,
        inDelta,
      ).scope_verdict,
    ).toEqual({ widen: true, reason: "callers in x.ts" });
    expect(
      assembleConsolidatorResult(
        c,
        { drop: [], cross_file_widen: "callers in x.ts" },
        NEG,
        [],
        0,
        { scope: "full" },
      ).scope_verdict,
    ).toBeUndefined();
    expect(
      assembleConsolidatorResult(c, { drop: [] }, NEG, [], 0, inDelta)
        .scope_verdict,
    ).toBeUndefined();
  });

  it("should not widen for a dropped or pr-body finding outside delta_files", () => {
    const c = twoCands();
    const scope = { scope: "delta", delta_files: ["src/a.ts"] };
    expect(
      assembleConsolidatorResult(
        c,
        { drop: [{ finding_id: c[1].finding_id, reason: "out-of-diff" }] },
        NEG,
        [],
        0,
        scope,
      ).scope_verdict,
    ).toBeUndefined();
    seedMandatory();
    put(
      "security",
      lensOut([
        {
          target: "pr-body",
          label: "issue",
          decoration: "non-blocking",
          confidence: 90,
          subject: "s",
          body: "b",
        },
      ]),
    );
    expect(
      assembleConsolidatorResult(
        loaded().candidates,
        { drop: [] },
        NEG,
        [],
        0,
        scope,
      ).scope_verdict,
    ).toBeUndefined();
  });

  it("should word a pr-body claim drop against the PR description", () => {
    seedMandatory();
    put(
      "security",
      lensOut([
        {
          target: "pr-body",
          label: "issue",
          decoration: "non-blocking",
          confidence: 90,
          subject: "s",
          body: "b",
        },
      ]),
    );
    const c = loaded().candidates;
    const res = assembleConsolidatorResult(
      c,
      {
        drop: [{ finding_id: c[0].finding_id, reason: "claim-does-not-hold" }],
      },
      NEG,
      [],
      0,
      null,
    );
    expect(res.dropped_by_validation[0].reason).toBe(
      "false-positive: claim does not hold against the PR description",
    );
  });
});

describe("CLI --candidates / --assemble", () => {
  it("should write the candidates file and print the count", () => {
    seedMandatory();
    put("security", lensOut([code()]));
    const out = `${dir}/cands.json`;
    const r = runCli(["--candidates", dir, "--out", out]);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, count: 1 });
    const file = JSON.parse(readFileSync(out, "utf8"));
    expect(file.candidates[0].body).toBe("long reviewer body text");
    expect(file.lens_anti_patterns_found).toBeUndefined();
    runCli(["--candidates", dir, "--out", out, "--slim"]);
    expect(
      JSON.parse(readFileSync(out, "utf8")).candidates[0].body,
    ).toBeUndefined();
  });

  it("should slim --candidates when the safeguards-stopped marker exists", () => {
    seedMandatory();
    put("security", lensOut([code()]));
    writeFileSync(`${dir}/consolidator-safeguards-stopped`, "");
    const out = `${dir}/cands.json`;
    expect(runCli(["--candidates", dir, "--out", out]).status).toBe(0);
    const file = JSON.parse(readFileSync(out, "utf8"));
    expect(file.candidates[0].body).toBeUndefined();
    expect(file.lens_anti_patterns_found).toBeUndefined();
  });

  it("should pass lens negatives and lens skips through --assemble, ignoring an invalid optional lens", () => {
    seedMandatory();
    rmSync(`${dir}/agent-output-supply-chain.json`);
    writeFileSync(
      `${dir}/lens-skip-supply-chain.json`,
      JSON.stringify({
        lens: "supply-chain",
        reason: "safeguards-stop",
        request_ids: ["req_1"],
      }),
    );
    put(
      "security",
      lensOut([code()], {
        rejected_alternatives: [
          { considered_approach: "a", why_rejected: "b" },
        ],
        anti_patterns_found: [
          { location: "src/a.ts:1", pattern: "p", recommendation: "r" },
        ],
      }),
    );
    put("gemini", { findings: "not-an-array" });
    writeFileSync(`${dir}/d.json`, JSON.stringify({ drop: [] }));
    const out = `${dir}/consolidator-result.json`;
    expect(
      runCli(["--assemble", dir, "--decisions", `${dir}/d.json`, "--out", out])
        .status,
    ).toBe(0);
    const res = JSON.parse(readFileSync(out, "utf8"));
    expect(res.lens_rejected_alternatives).toEqual([
      { considered_approach: "a", why_rejected: "b", lens: "security" },
    ]);
    expect(res.lens_anti_patterns_found).toHaveLength(1);
    expect(res.lens_negatives_missing).not.toContain("gemini");
    expect(res.lens_skipped).toEqual([
      {
        lens: "supply-chain",
        reason: "safeguards-stop",
        request_ids: ["req_1"],
      },
    ]);
  });

  it("should carry both lens negative channels only on a non-slim delta scope", () => {
    seedMandatory();
    put(
      "security",
      lensOut([], {
        rejected_alternatives: [
          { considered_approach: "a", why_rejected: "b" },
        ],
        anti_patterns_found: [
          { location: "a.ts", pattern: "p", recommendation: "r" },
        ],
      }),
    );
    writeFileSync(
      `${dir}/review-scope.json`,
      JSON.stringify({ scope: "delta", delta_files: ["a.ts"] }),
    );
    const out = `${dir}/cands.json`;
    expect(runCli(["--candidates", dir, "--out", out]).status).toBe(0);
    const file = JSON.parse(readFileSync(out, "utf8"));
    expect(file.lens_anti_patterns_found).toHaveLength(1);
    expect(file.lens_rejected_alternatives).toHaveLength(1);
    runCli(["--candidates", dir, "--out", out, "--slim"]);
    const slim = JSON.parse(readFileSync(out, "utf8"));
    expect(slim.lens_anti_patterns_found).toBeUndefined();
    expect(slim.lens_rejected_alternatives).toBeUndefined();
    writeFileSync(`${dir}/consolidator-safeguards-stopped`, "");
    runCli(["--candidates", dir, "--out", out]);
    const marked = JSON.parse(readFileSync(out, "utf8"));
    expect(marked.lens_anti_patterns_found).toBeUndefined();
    expect(marked.lens_rejected_alternatives).toBeUndefined();
  });

  it("should print a typed tag and write nothing when a mandatory lens is missing", () => {
    const out = `${dir}/cands.json`;
    const r = runCli(["--candidates", dir, "--out", out]);
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout)).toMatchObject({
      ok: false,
      tag: "consolidator-missing-artifact",
    });
    expect(existsSync(out)).toBe(false);
  });

  it("should assemble a validating artifact via --assemble", () => {
    seedMandatory();
    put("security", lensOut([code(), code({ line: 11 })]));
    const decisions = `${dir}/decisions.json`;
    writeFileSync(
      decisions,
      JSON.stringify({
        drop: [
          {
            finding_id: "security:src/a.ts:11:issue",
            reason: "duplicate",
            of: "security:src/a.ts:10:issue",
          },
        ],
      }),
    );
    const out = `${dir}/consolidator-result.json`;
    const r = runCli([
      "--assemble",
      dir,
      "--decisions",
      decisions,
      "--out",
      out,
    ]);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, kept: 1, dropped: 1 });
    expect(runCli(["--validate", out]).status).toBe(0);
    expect(existsSync(`${out}.tmp`)).toBe(false);
  });

  it("should exit 1 and write no artifact on invalid decisions", () => {
    seedMandatory();
    put("security", lensOut([code()]));
    const decisions = `${dir}/decisions.json`;
    writeFileSync(
      decisions,
      JSON.stringify({
        drop: [{ finding_id: "ghost", reason: "test-fixture" }],
      }),
    );
    const out = `${dir}/consolidator-result.json`;
    const r = runCli([
      "--assemble",
      dir,
      "--decisions",
      decisions,
      "--out",
      out,
    ]);
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout)).toMatchObject({
      ok: false,
      tag: "consolidator-schema-failure",
    });
    expect(existsSync(out)).toBe(false);
  });

  it("should exit 2 on a usage error", () => {
    expect(runCli(["--assemble", dir]).status).toBe(2);
    expect(runCli(["--candidates", dir]).status).toBe(2);
  });
});
