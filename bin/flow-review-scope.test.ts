import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DELTA_RATIO_THRESHOLD,
  parseArgs,
  renderNotices,
  resolveScope,
  run,
  syntheticGatedArtifact,
  type GhRunner,
  type GitRunner,
  type ReviewScope,
} from "./flow-review-scope";

const bunOnPath = spawnSync("bun", ["--version"]).status === 0;
const gitOnPath = spawnSync("git", ["--version"]).status === 0;
const here =
  import.meta.dirname ?? fileURLToPath(new URL(".", import.meta.url));
const SCRIPT_PATH = path.join(here, "flow-review-scope.ts");

const BASE_INPUT = {
  headSha: "head1234",
  markerSha: null as string | null,
  isAncestor: false,
  priorStatus: null as string | null,
  prFiles: ["a.ts"],
  changedSinceMarker: [] as string[],
  fullDiffLines: 100,
  deltaDiffLines: 0,
  deltaEnabled: true,
  forceFull: false,
};

/** BASE_INPUT plus the "clean prior review, eligible for delta" preconditions
 * every delta-path test case starts from — factored out so those five test
 * bodies aren't each retyping the same three fields. */
function makeDeps(overrides: Partial<typeof BASE_INPUT> = {}) {
  return {
    ...BASE_INPUT,
    markerSha: "abc1234",
    isAncestor: true,
    priorStatus: "clean",
    ...overrides,
  };
}

describe("resolveScope", () => {
  it("returns full 'no prior marker' when markerSha is null", () => {
    const r = resolveScope({ ...BASE_INPUT, markerSha: null });
    expect(r.scope).toBe("full");
    expect(r.reason).toBe("no prior marker");
  });

  it("returns full 'marker equals HEAD (Gatekeeper owns the no-new-commits skip)' when marker === head", () => {
    const r = resolveScope({ ...BASE_INPUT, markerSha: "head1234" });
    expect(r.scope).toBe("full");
    expect(r.reason).toBe(
      "marker equals HEAD (Gatekeeper owns the no-new-commits skip)",
    );
  });

  it("returns full 'marker not an ancestor of HEAD' when isAncestor is false", () => {
    const r = resolveScope({
      ...BASE_INPUT,
      markerSha: "abc1234",
      isAncestor: false,
    });
    expect(r.scope).toBe("full");
    expect(r.reason).toBe("marker not an ancestor of HEAD");
  });

  it("returns full 'prior review not clean (escalated)' when priorStatus !== 'clean'", () => {
    const r = resolveScope(makeDeps({ priorStatus: "escalated" }));
    expect(r.scope).toBe("full");
    expect(r.reason).toBe("prior review not clean (escalated)");
  });

  it("returns full 'delta scope disabled' when deltaEnabled false", () => {
    const r = resolveScope(makeDeps({ deltaEnabled: false }));
    expect(r.scope).toBe("full");
    expect(r.reason).toBe("delta scope disabled");
  });

  it("returns full 'forced full (widen)' when forceFull", () => {
    const r = resolveScope(makeDeps({ forceFull: true }));
    expect(r.scope).toBe("full");
    expect(r.reason).toBe("forced full (widen)");
  });

  it("returns full 'delta ≥ 75% of PR diff' when the ratio meets DELTA_RATIO_THRESHOLD", () => {
    const r = resolveScope(
      makeDeps({ fullDiffLines: 100, deltaDiffLines: 80 }),
    );
    expect(r.scope).toBe("full");
    expect(r.reason).toBe("delta ≥ 75% of PR diff");
    expect(80 / 100).toBeGreaterThanOrEqual(DELTA_RATIO_THRESHOLD);
  });

  it("returns full 'no PR files changed since marker' when the delta/PR-file intersection is empty", () => {
    const r = resolveScope(
      makeDeps({
        prFiles: ["a.ts"],
        changedSinceMarker: ["unrelated.ts"],
        fullDiffLines: 100,
        deltaDiffLines: 0,
      }),
    );
    expect(r.scope).toBe("full");
    expect(r.reason).toBe("no PR files changed since marker");
    expect(r.delta_files).toEqual([]);
  });

  it("returns delta with delta_files = intersection and delta_ratio otherwise", () => {
    const r = resolveScope(
      makeDeps({
        prFiles: ["a.ts", "b.ts"],
        changedSinceMarker: ["a.ts", "c.ts"],
        fullDiffLines: 100,
        deltaDiffLines: 10,
      }),
    );
    expect(r.scope).toBe("delta");
    expect(r.delta_files).toEqual(["a.ts"]);
    expect(r.delta_ratio).toBeCloseTo(0.1);
  });
});

// Carries no file count, so the notice-order cases see no review-files line.
function scopeFixture(overrides: Partial<ReviewScope> = {}): ReviewScope {
  const fixture: Omit<ReviewScope, "diff_files" | "diff_parts"> = {
    version: 1,
    started_at: "2026-01-01T00:00:00.000Z",
    scope: "delta",
    reason: "delta re-entry",
    base_sha: "abcdefg1234",
    head_sha: "1234567abcd",
    pr_files: ["a.ts"],
    delta_files: ["a.ts"],
    delta_ratio: 0.1,
    gates: {
      "bug-detection": { run: true, reason: "always-on lens" },
      security: { run: true, reason: "not docs-only" },
      "pattern-consistency": { run: true, reason: "always-on lens" },
      performance: { run: false, reason: "docs-only diff (1 files)" },
      "supply-chain": {
        run: false,
        reason: "no manifest/lockfile among 1 changed files",
      },
      "test-coverage": { run: false, reason: "docs-only diff (1 files)" },
      product: { run: false, reason: "no product brief resolved" },
    },
    gates_enabled: true,
    delta_enabled: true,
    forced_full: false,
    product_brief: { found: false },
    tier: "standard",
    tier_reasons: [],
    ...overrides,
  };
  return fixture as ReviewScope;
}

describe("renderNotices", () => {
  it("emits the review-scope line first, the review-tier line second, then one lens-gated line per gated lens", () => {
    const notices = renderNotices(scopeFixture());
    expect(notices[0]).toMatch(
      /^NOTICE — review-scope: delta abcdefg\.\.1234567 /,
    );
    expect(notices[1]).toBe("NOTICE — review-tier: standard — ");
    const gated = notices.slice(2);
    expect(gated).toEqual([
      "NOTICE — lens-gated: performance skipped (docs-only diff (1 files))",
      "NOTICE — lens-gated: supply-chain skipped (no manifest/lockfile among 1 changed files)",
      "NOTICE — lens-gated: test-coverage skipped (docs-only diff (1 files))",
    ]);
  });

  it("renders the review-tier reasons joined with '; '", () => {
    const notices = renderNotices(
      scopeFixture({
        tier: "light",
        tier_reasons: ["every risk signal is low", "small diff"],
      }),
    );
    expect(notices[1]).toBe(
      "NOTICE — review-tier: light — every risk signal is low; small diff",
    );
  });
});

describe("syntheticGatedArtifact", () => {
  it("carries the three required negative-findings keys as empty arrays plus gated.reason", () => {
    const artifact = syntheticGatedArtifact("docs-only diff (1 files)");
    expect(artifact).toEqual({
      findings: [],
      rejected_alternatives: [],
      anti_patterns_found: [],
      gated: { reason: "docs-only diff (1 files)" },
    });
  });
});

describe("parseArgs", () => {
  it("returns error on missing --pr", () => {
    const r = parseArgs(["--worktree", "/tmp/x"]);
    expect("error" in r).toBe(true);
  });
});

function gitc(cwd: string, args: string[]) {
  return spawnSync(
    "git",
    ["-c", "user.email=t@t", "-c", "user.name=t", ...args],
    {
      cwd,
      encoding: "utf8",
    },
  );
}

const scratchDirs: string[] = [];
afterEach(() => {
  for (const dir of scratchDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe.skipIf(!bunOnPath || !gitOnPath)("run() end-to-end", () => {
  function makeRepo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-review-scope-"));
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "a.ts"), "export const a = 1;\n");
    fs.mkdirSync(path.join(dir, ".flow-tmp"), { recursive: true });
    gitc(dir, ["add", "-A"]);
    gitc(dir, ["commit", "-q", "-m", "commit A"]);
    const shaA = gitc(dir, ["rev-parse", "HEAD"]).stdout.trim();
    fs.writeFileSync(path.join(dir, ".flow-tmp", "pr-review-last-sha"), shaA);
    fs.writeFileSync(
      path.join(dir, ".flow-tmp", "pr-review-result.json"),
      JSON.stringify({ status: "clean" }),
    );
    fs.appendFileSync(path.join(dir, "a.ts"), "export const b = 2;\n");
    gitc(dir, ["add", "-A"]);
    gitc(dir, ["commit", "-q", "-m", "commit B touching a.ts"]);
    scratchDirs.push(dir);
    return dir;
  }

  it("writes review-scope.json with scope delta, diff.txt containing only the B hunk, and synthetic artifacts for gated lenses", async () => {
    const dir = makeRepo();
    const filler = Array.from({ length: 40 }, (_, i) => ` filler line ${i}`);
    const fakeDiff = [
      "diff --git a/a.ts b/a.ts",
      "index 111..222 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1 +1,2 @@",
      " export const a = 1;",
      "+export const b = 2;",
      "diff --git a/other.ts b/other.ts",
      "index 333..444 100644",
      "--- a/other.ts",
      "+++ b/other.ts",
      "@@ -1,40 +1,40 @@",
      ...filler,
      // Only present in the FULL diff, never in the actual delta (a.ts-only)
      // git diff below — proves hasNewBareImports scans the delta diff, not
      // the full PR diff, when scope resolves to "delta".
      '+import picomatch from "picomatch";',
      "",
    ].join("\n");
    const gh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view") {
        return { stdout: "a.ts\n", exitCode: 0 };
      }
      if (args[0] === "pr" && args[1] === "diff") {
        return { stdout: fakeDiff, exitCode: 0 };
      }
      return { stdout: "", exitCode: 1 };
    };
    const git = (args: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      readFile: (p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p, content) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      homeDir: dir,
      productBrief: () => ({ found: false }),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.scope).toBe("delta");
    expect(scope.gates["supply-chain"].run).toBe(false);
    const diffText = fs.readFileSync(
      path.join(dir, ".flow-tmp", "diff.txt"),
      "utf8",
    );
    expect(diffText).toContain("export const b = 2;");
    expect(diffText).not.toContain("filler line 0");
    expect(diffText).not.toContain("diff --git a/other.ts");
    const artifact = JSON.parse(
      fs.readFileSync(
        path.join(dir, ".flow-tmp", "agent-output-supply-chain.json"),
        "utf8",
      ),
    );
    expect(artifact.gated).toBeDefined();
  });

  it("a failed gh pr diff carries gh's first stderr line into the failure message", async () => {
    const dir = makeRepo();
    const gh = (args: string[]) =>
      args[1] === "diff"
        ? {
            stdout: "",
            exitCode: 1,
            stderr:
              "HTTP 406: Sorry, the diff exceeded the maximum number of lines (20000)\nsecond line",
          }
        : { stdout: "a.ts\n", exitCode: 0 };
    const git = (a: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const writes: string[] = [];
    const orig = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((c: string | Uint8Array) => {
      writes.push(String(c));
      return true;
    }) as typeof process.stderr.write;
    let code: number;
    try {
      code = await run(["--pr", "5", "--worktree", dir], {
        gh,
        git,
        readFile: (p) => {
          try {
            return fs.readFileSync(p, "utf8");
          } catch {
            return null;
          }
        },
        writeFile: (p, content) => fs.writeFileSync(p, content),
        now: () => new Date("2026-01-01T00:00:00.000Z"),
        homeDir: dir,
        productBrief: () => ({ found: false }),
      });
    } finally {
      process.stderr.write = orig;
    }
    expect(code).toBe(1);
    const out = writes.join("");
    expect(out).toContain(
      "flow-review-scope: gh pr diff failed: HTTP 406: Sorry, the diff exceeded",
    );
    expect(out).not.toContain("second line");
  });

  describe("started_at across a --force-full widen re-pass", () => {
    const PRIOR_START = "2025-12-31T23:00:00.000Z";
    const NOW = "2026-01-01T00:00:00.000Z";

    async function startedAtAfter(opts: {
      args: string[];
      prior: { scope: string; head: "same" | "other"; raw?: string } | null;
    }): Promise<string> {
      const dir = makeRepo();
      const head = gitc(dir, ["rev-parse", "HEAD"]).stdout.trim();
      const scopePath = path.join(dir, ".flow-tmp", "review-scope.json");
      if (opts.prior) {
        fs.writeFileSync(
          scopePath,
          opts.prior.raw ??
            JSON.stringify({
              started_at: PRIOR_START,
              scope: opts.prior.scope,
              head_sha: opts.prior.head === "same" ? head : "0".repeat(40),
            }),
        );
      }
      const gh = (args: string[]) => {
        if (args[0] === "pr" && args[1] === "view")
          return { stdout: "a.ts\n", exitCode: 0 };
        if (args[0] === "pr" && args[1] === "diff")
          return { stdout: "", exitCode: 0 };
        return { stdout: "", exitCode: 1 };
      };
      const git = (args: string[], cwd: string) => {
        const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
        return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
      };
      const code = await run(["--pr", "5", "--worktree", dir, ...opts.args], {
        gh,
        git,
        readFile: (p) => {
          try {
            return fs.readFileSync(p, "utf8");
          } catch {
            return null;
          }
        },
        writeFile: (p, content) => {
          fs.mkdirSync(path.dirname(p), { recursive: true });
          fs.writeFileSync(p, content);
        },
        now: () => new Date(NOW),
        homeDir: dir,
        productBrief: () => ({ found: false }),
      });
      expect(code).toBe(0);
      return JSON.parse(fs.readFileSync(scopePath, "utf8")).started_at;
    }

    it("keeps started_at when --force-full follows a same-head delta scope", async () => {
      expect(
        await startedAtAfter({
          args: ["--force-full"],
          prior: { scope: "delta", head: "same" },
        }),
      ).toBe(PRIOR_START);
    });

    it("gets a fresh started_at when the same-head prior scope was full", async () => {
      expect(
        await startedAtAfter({
          args: ["--force-full"],
          prior: { scope: "full", head: "same" },
        }),
      ).toBe(NOW);
    });

    it("gets a fresh started_at when the prior scope is for a different head", async () => {
      expect(
        await startedAtAfter({
          args: ["--force-full"],
          prior: { scope: "delta", head: "other" },
        }),
      ).toBe(NOW);
    });

    it("gets a fresh started_at with no existing review-scope.json", async () => {
      expect(
        await startedAtAfter({ args: ["--force-full"], prior: null }),
      ).toBe(NOW);
    });

    it("gets a fresh started_at when the existing file is malformed", async () => {
      expect(
        await startedAtAfter({
          args: ["--force-full"],
          prior: { scope: "delta", head: "same", raw: "{not json" },
        }),
      ).toBe(NOW);
    });

    it("never reuses started_at without --force-full", async () => {
      expect(
        await startedAtAfter({
          args: [],
          prior: { scope: "delta", head: "same" },
        }),
      ).toBe(NOW);
    });
  });

  describe("stale output deletion per scope pass", () => {
    async function runScope(dir: string, args: string[]): Promise<number> {
      const gh = (a: string[]) => {
        if (a[0] === "pr" && a[1] === "view")
          return { stdout: "a.ts\n", exitCode: 0 };
        return { stdout: "", exitCode: 0 };
      };
      const git = (a: string[], cwd: string) => {
        const r = spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" });
        return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
      };
      return run(["--pr", "5", "--worktree", dir, ...args], {
        gh,
        git,
        readFile: (p) => {
          try {
            return fs.readFileSync(p, "utf8");
          } catch {
            return null;
          }
        },
        writeFile: (p, content) => {
          fs.mkdirSync(path.dirname(p), { recursive: true });
          fs.writeFileSync(p, content);
        },
        now: () => new Date("2026-01-01T00:00:00.000Z"),
        homeDir: dir,
        productBrief: () => ({ found: false }),
      });
    }
    const artifact = (dir: string, lens: string) =>
      path.join(dir, ".flow-tmp", `agent-output-${lens}.json`);

    it("stale output: a lens marked run:true loses its earlier-round agent-output file", async () => {
      const dir = makeRepo();
      fs.writeFileSync(artifact(dir, "security"), '{"stale":true}');
      expect(await runScope(dir, ["--no-gates"])).toBe(0);
      const scope = JSON.parse(
        fs.readFileSync(
          path.join(dir, ".flow-tmp", "review-scope.json"),
          "utf8",
        ),
      );
      expect(scope.gates.security.run).toBe(true);
      expect(fs.existsSync(artifact(dir, "security"))).toBe(false);
    });

    it("stale output: a lens marked run:false still gets its synthetic placeholder", async () => {
      const dir = makeRepo();
      fs.writeFileSync(artifact(dir, "supply-chain"), '{"stale":true}');
      expect(await runScope(dir, [])).toBe(0);
      const scope = JSON.parse(
        fs.readFileSync(
          path.join(dir, ".flow-tmp", "review-scope.json"),
          "utf8",
        ),
      );
      expect(scope.gates["supply-chain"].run).toBe(false);
      const placeholder = JSON.parse(
        fs.readFileSync(artifact(dir, "supply-chain"), "utf8"),
      );
      expect(placeholder.gated).toBeDefined();
      expect(placeholder.stale).toBeUndefined();
    });

    it("stale skip record: a lens due to run loses its lens-skip file, a lens not running keeps it", async () => {
      const dir = makeRepo();
      const skip = (lens: string) =>
        path.join(dir, ".flow-tmp", `lens-skip-${lens}.json`);
      fs.writeFileSync(skip("bug-detection"), "{}");
      fs.writeFileSync(skip("supply-chain"), "{}");
      expect(await runScope(dir, [])).toBe(0);
      const scope = JSON.parse(
        fs.readFileSync(
          path.join(dir, ".flow-tmp", "review-scope.json"),
          "utf8",
        ),
      );
      expect(scope.gates["bug-detection"].run).toBe(true);
      expect(scope.gates["supply-chain"].run).toBe(false);
      expect(fs.existsSync(skip("bug-detection"))).toBe(false);
      expect(fs.existsSync(skip("supply-chain"))).toBe(true);
    });

    it("an unticked skip decision survives a later round in which that reviewer does not run", async () => {
      const dir = makeRepo();
      const skip = path.join(dir, ".flow-tmp", "lens-skip-supply-chain.json");
      fs.writeFileSync(
        skip,
        JSON.stringify({
          lens: "supply-chain",
          reason: "unknown",
          request_ids: [],
          head_sha: "abc1234def",
        }),
      );
      const decide = (body: string) => {
        fs.writeFileSync(path.join(dir, "body.md"), body);
        return spawnSync(
          "bun",
          [
            path.join(here, "flow-safeguards.ts"),
            "decision-items",
            "--body-file",
            "body.md",
            skip,
          ],
          { cwd: dir, encoding: "utf8" },
        ).stdout;
      };
      const body = decide("## Test Steps\n\n- [ ] one\n");
      expect(await runScope(dir, [])).toBe(0);
      const later = decide(body);
      expect(later).toBe(body);
      expect(later).toContain(
        "- [ ] DECISION: accept that the supply-chain reviewer was skipped",
      );
    });

    it("stale output: a --force-full widen deletes the delta pass's placeholder for a now-running lens", async () => {
      const dir = makeRepo();
      expect(await runScope(dir, [])).toBe(0);
      expect(fs.existsSync(artifact(dir, "supply-chain"))).toBe(true);
      expect(await runScope(dir, ["--force-full", "--no-gates"])).toBe(0);
      const scope = JSON.parse(
        fs.readFileSync(
          path.join(dir, ".flow-tmp", "review-scope.json"),
          "utf8",
        ),
      );
      expect(scope.gates["supply-chain"].run).toBe(true);
      expect(fs.existsSync(artifact(dir, "supply-chain"))).toBe(false);
    });

    it("stale output: a --force-full widen deletes the delta pass's consolidator-result.json, a plain pass keeps it", async () => {
      const dir = makeRepo();
      const consolidator = path.join(
        dir,
        ".flow-tmp",
        "consolidator-result.json",
      );
      fs.writeFileSync(consolidator, "{}");
      expect(await runScope(dir, [])).toBe(0);
      expect(fs.existsSync(consolidator)).toBe(true);
      expect(await runScope(dir, ["--force-full"])).toBe(0);
      expect(fs.existsSync(consolidator)).toBe(false);
    });

    it("stale output: the optional product lens loses a stale artifact even when it is not due to run", async () => {
      const dir = makeRepo();
      fs.writeFileSync(artifact(dir, "product"), '{"stale":true}');
      expect(await runScope(dir, [])).toBe(0);
      expect(fs.existsSync(artifact(dir, "product"))).toBe(false);
    });
  });

  it("keeps stdout to the JSON envelope under --json (notices go to stderr)", () => {
    const dir = makeRepo();
    const r = spawnSync(
      "bun",
      [SCRIPT_PATH, "--pr", "5", "--worktree", dir, "--json"],
      {
        encoding: "utf8",
        env: { ...process.env, HOME: dir, PATH: process.env.PATH ?? "" },
      },
    );
    if (r.status !== 0) return; // gh unavailable in this environment — exit path covered elsewhere
    expect(() => JSON.parse(r.stdout)).not.toThrow();
    expect(r.stdout).not.toContain("NOTICE —");
    expect(r.stderr).toContain("NOTICE — review-scope:");
    expect(r.stderr).toContain("NOTICE — review-tier:");
  });

  it("exits 2 on missing --pr", async () => {
    const dir = makeRepo();
    const code = await run(["--worktree", dir], {
      gh: () => ({ stdout: "", exitCode: 0 }),
      git: () => ({ stdout: "", exitCode: 0 }),
      readFile: () => null,
      writeFile: () => {},
      now: () => new Date(),
      homeDir: dir,
      productBrief: () => ({ found: false }),
    });
    expect(code).toBe(2);
  });

  it("with --no-gates marks every lens run:true", async () => {
    const dir = makeRepo();
    const gh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view")
        return { stdout: "a.ts\n", exitCode: 0 };
      return { stdout: "", exitCode: 0 };
    };
    const git = (args: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const code = await run(["--pr", "5", "--worktree", dir, "--no-gates"], {
      gh,
      git,
      readFile: (p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p, content) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date(),
      homeDir: dir,
      productBrief: () => ({ found: false }),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    for (const [lens, verdict] of Object.entries(scope.gates) as [
      string,
      { run: boolean },
    ][]) {
      if (lens === "product") continue; // optional lens: gated on brief presence, never on --no-gates
      expect(verdict.run).toBe(true);
    }
  });

  it("resolves the product brief and gates the product lens on, with a NOTICE and no synthetic artifact", async () => {
    const dir = makeRepo();
    const gh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view")
        return { stdout: "a.ts\n", exitCode: 0 };
      if (args[0] === "pr" && args[1] === "diff")
        return { stdout: "", exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };
    const git = (args: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const briefPath = path.join(dir, ".flow", "product.md");
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      readFile: (p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p, content) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date(),
      homeDir: dir,
      productBrief: () => ({
        found: true,
        scope: "repo",
        path: briefPath,
        text: "brief text",
      }),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.gates.product).toEqual({
      run: true,
      reason: "product brief resolved (repo)",
    });
    expect(scope.product_brief).toEqual({
      found: true,
      scope: "repo",
      path: briefPath,
    });
    expect(
      fs.existsSync(path.join(dir, ".flow-tmp", "agent-output-product.json")),
    ).toBe(false);
    const notices = renderNotices(scope);
    expect(notices).toContain("NOTICE — product-lens: on (brief: repo)");
  });

  // Captured by the "no product brief" case below, then asserted byte-identical
  // (deep-equal, not a substring negative) against the "review.product:false"
  // case further down — both are supposed to produce the exact same notice set.
  let noBriefNotices: string[] = [];

  it("with no product brief, gates the product lens off silently: no synthetic artifact, no lens-gated notice", async () => {
    const dir = makeRepo();
    const gh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view")
        return { stdout: "a.ts\n", exitCode: 0 };
      if (args[0] === "pr" && args[1] === "diff")
        return { stdout: "", exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };
    const git = (args: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      readFile: (p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p, content) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date(),
      homeDir: dir,
      productBrief: () => ({ found: false }),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.gates.product).toEqual({
      run: false,
      reason: "no product brief resolved",
    });
    expect(scope.product_brief).toEqual({ found: false });
    expect(
      fs.existsSync(path.join(dir, ".flow-tmp", "agent-output-product.json")),
    ).toBe(false);
    const notices = renderNotices(scope);
    expect(notices.some((n) => n.includes("product"))).toBe(false);
    noBriefNotices = notices;
  });

  it("with review.product:false, gates the product lens off even when a brief resolves, and emits no notice", async () => {
    const dir = makeRepo();
    fs.mkdirSync(path.join(dir, ".flow"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".flow", "config.json"),
      JSON.stringify({ review: { product: false } }),
    );
    const gh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view")
        return { stdout: "a.ts\n", exitCode: 0 };
      if (args[0] === "pr" && args[1] === "diff")
        return { stdout: "", exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };
    const git = (args: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const briefPath = path.join(dir, ".flow", "product.md");
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      readFile: (p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p, content) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date(),
      homeDir: dir,
      productBrief: () => ({
        found: true,
        scope: "repo",
        path: briefPath,
        text: "brief text",
      }),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.gates.product).toEqual({
      run: false,
      reason: "review.product=false",
    });
    expect(scope.product_brief.found).toBe(true);
    expect(
      fs.existsSync(path.join(dir, ".flow-tmp", "agent-output-product.json")),
    ).toBe(false);
    const notices = renderNotices(scope);
    expect(notices.some((n) => n.includes("product"))).toBe(false);
    // Exact deep-equal against the "no brief" case's notice list, not just a
    // substring negative — the "stays byte-identical" claim (flow-review-scope.ts
    // module doc) is about the emitted NOTICE lines, and this proves it rather
    // than merely proving the word "product" is absent.
    expect(notices).toEqual(noBriefNotices);
  });

  it("with review.lensGates:false and review.deltaScope:false in config.json falls back to full scope and disables every gate", async () => {
    const dir = makeRepo();
    fs.mkdirSync(path.join(dir, ".flow"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".flow", "config.json"),
      JSON.stringify({ review: { lensGates: false, deltaScope: false } }),
    );
    const gh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view")
        return { stdout: "a.ts\n", exitCode: 0 };
      if (args[0] === "pr" && args[1] === "diff")
        return { stdout: "", exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };
    const git = (args: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      readFile: (p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p, content) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date(),
      homeDir: dir,
      productBrief: () => ({ found: false }),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.scope).toBe("full");
    expect(scope.reason).toBe("delta scope disabled");
    for (const [lens, verdict] of Object.entries(scope.gates) as [
      string,
      { run: boolean; reason: string },
    ][]) {
      if (lens === "product") continue; // optional lens: gated on brief presence, never on `enabled`
      expect(verdict.run).toBe(true);
      expect(verdict.reason).toBe("gates disabled");
    }
    expect(scope.gates.product).toEqual({
      run: false,
      reason: "no product brief resolved",
    });
  });

  it("with review.lensGates:'no' (non-strict-false) keeps gates enabled — the tolerant read", async () => {
    const dir = makeRepo();
    fs.mkdirSync(path.join(dir, ".flow"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".flow", "config.json"),
      JSON.stringify({ review: { lensGates: "no" } }),
    );
    const gh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view")
        return { stdout: "a.ts\n", exitCode: 0 };
      if (args[0] === "pr" && args[1] === "diff")
        return { stdout: "", exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };
    const git = (args: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      readFile: (p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p, content) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date(),
      homeDir: dir,
      productBrief: () => ({ found: false }),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.gates["test-coverage"].reason).not.toBe("gates disabled");
  });

  it('runs supply-chain with the bare-import reason when the diff adds a bare `import x from "leftpad"` line and no manifest changed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-review-scope-"));
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "a.ts"), "export const a = 1;\n");
    fs.mkdirSync(path.join(dir, ".flow-tmp"), { recursive: true });
    gitc(dir, ["add", "-A"]);
    gitc(dir, ["commit", "-q", "-m", "commit A"]);
    scratchDirs.push(dir);
    const fakeDiff = [
      "diff --git a/a.ts b/a.ts",
      "index 111..222 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1 +1,2 @@",
      " export const a = 1;",
      '+import x from "leftpad";',
      "",
    ].join("\n");
    const gh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view")
        return { stdout: "a.ts\n", exitCode: 0 };
      if (args[0] === "pr" && args[1] === "diff")
        return { stdout: fakeDiff, exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };
    const git = (args: string[], cwd: string) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      readFile: (p) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p, content) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date(),
      homeDir: dir,
      productBrief: () => ({ found: false }),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.scope).toBe("full");
    expect(scope.gates["supply-chain"]).toEqual({
      run: true,
      reason: "new bare-specifier import in diff",
    });
  });

  /** A fresh repo with no prior marker (scope resolves "full") and a tiny
   * one-line diff on a single non-manifest file — every tier signal is low,
   * so resolveTier lands on "light" absent an override. */
  function makeSmallDiffRepo(): {
    dir: string;
    gh: GhRunner;
    git: GitRunner;
  } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-review-scope-"));
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "a.ts"), "export const a = 1;\n");
    fs.mkdirSync(path.join(dir, ".flow-tmp"), { recursive: true });
    gitc(dir, ["add", "-A"]);
    gitc(dir, ["commit", "-q", "-m", "commit A"]);
    scratchDirs.push(dir);
    const fakeDiff = [
      "diff --git a/a.ts b/a.ts",
      "index 111..222 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1 +1,2 @@",
      " export const a = 1;",
      "+export const b = 2;",
      "",
    ].join("\n");
    const gh: GhRunner = (args) => {
      if (args[0] === "pr" && args[1] === "view")
        return { stdout: "a.ts\n", exitCode: 0 };
      if (args[0] === "pr" && args[1] === "diff")
        return { stdout: fakeDiff, exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };
    const git: GitRunner = (args, cwd) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
    };
    return { dir, gh, git };
  }

  function makeDefaultDeps(dir: string) {
    return {
      readFile: (p: string) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p: string, content: string) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date(),
      homeDir: dir,
      // The tier suite predates the product lens; a brief never resolves
      // here so these cases stay pinned to the six content lenses.
      productBrief: () => ({ found: false }) as const,
    };
  }

  it("carries tier and tier_reasons on the written artifact", async () => {
    const { dir, gh, git } = makeSmallDiffRepo();
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      ...makeDefaultDeps(dir),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.tier).toBe("light");
    expect(Array.isArray(scope.tier_reasons)).toBe(true);
    expect(scope.tier_reasons.length).toBeGreaterThan(0);
  });

  it("drops security and performance on a light-tier PR with a tier reason, while keeping test-coverage", async () => {
    const { dir, gh, git } = makeSmallDiffRepo();
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      ...makeDefaultDeps(dir),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.tier).toBe("light");
    expect(scope.gates.security.run).toBe(false);
    expect(scope.gates.security.reason).toContain("light review tier");
    expect(scope.gates.performance.run).toBe(false);
    expect(scope.gates.performance.reason).toContain("light review tier");
    expect(scope.gates["test-coverage"].run).toBe(true);
  });

  it("keeps a static-analysis-hit lens on even on a light-tier PR", async () => {
    const { dir, gh, git } = makeSmallDiffRepo();
    fs.writeFileSync(
      path.join(dir, ".flow-tmp", "static-analysis.json"),
      JSON.stringify({
        security: [
          {
            file: "a.ts",
            line: 1,
            rule_id: "secret",
            message: "leaked key",
            confidence: 90,
            source: "semgrep",
          },
        ],
        types: [],
        lint: [],
        dependencies: [],
        meta: {
          security: { ran: true, duration_ms: 0 },
          types: { ran: true, duration_ms: 0 },
          lint: { ran: true, duration_ms: 0 },
          dependencies: { ran: true, duration_ms: 0 },
          pr: 5,
          min_confidence: 0,
          duration_ms: 0,
        },
      }),
    );
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      ...makeDefaultDeps(dir),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.tier).toBe("light");
    expect(scope.gates.security).toEqual({
      run: true,
      reason: "static-analysis signal forces this lens on",
    });
  });

  it("--force-full ignores the tier — every content-gate-passing lens runs", async () => {
    const { dir, gh, git } = makeSmallDiffRepo();
    const code = await run(["--pr", "5", "--worktree", dir, "--force-full"], {
      gh,
      git,
      ...makeDefaultDeps(dir),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    // tier is still reported for telemetry even though --force-full bypasses
    // its effect on the composed spawn set.
    expect(scope.tier).toBe("light");
    expect(scope.gates.security.run).toBe(true);
    expect(scope.gates.performance.run).toBe(true);
  });

  it('a plan.md mentioning "high-stakes" in prose (not the flag line) does NOT force deep tier', async () => {
    const { dir, gh, git } = makeSmallDiffRepo();
    fs.writeFileSync(
      path.join(dir, ".flow-tmp", "plan.md"),
      "## Decision analysis\n\nThis PR adds the high-stakes tier feature described above; it is not itself high-stakes.\n",
    );
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      ...makeDefaultDeps(dir),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.tier).toBe("light");
  });

  it("a plan.md with an explicit `**Stakes:** high` flag line forces deep tier", async () => {
    const { dir, gh, git } = makeSmallDiffRepo();
    fs.writeFileSync(
      path.join(dir, ".flow-tmp", "plan.md"),
      "## Decision analysis\n\n- **Stakes:** high — a wrong call here breaks prod auth.\n",
    );
    const code = await run(["--pr", "5", "--worktree", dir], {
      gh,
      git,
      ...makeDefaultDeps(dir),
    });
    expect(code).toBe(0);
    const scope = JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );
    expect(scope.tier).toBe("deep");
  });
});

describe.skipIf(!bunOnPath)("bare CLI invocation", () => {
  it("is executable", () => {
    expect(fs.statSync(SCRIPT_PATH).mode & 0o111).not.toBe(0);
  });
});

describe.skipIf(!gitOnPath)("run() delivers every changed file", () => {
  const git: GitRunner = (args, cwd) => {
    const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
    return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
  };

  function repo(): { dir: string; base: string; head: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-scope-files-"));
    scratchDirs.push(dir);
    gitc(dir, ["init", "-q"]);
    const commit = (name: string, body: string): string => {
      fs.writeFileSync(path.join(dir, name), body);
      gitc(dir, ["add", name]);
      gitc(dir, ["commit", "-q", "-m", name]);
      return gitc(dir, ["rev-parse", "HEAD"]).stdout.trim();
    };
    const base = commit("base.ts", "export const a = 1;\n");
    const head = commit("a.ts", "export const b = 2;\n");
    fs.mkdirSync(path.join(dir, ".flow-tmp"));
    return { dir, base, head };
  }

  function depsFor(dir: string, gh: GhRunner, gitRunner = git) {
    return {
      gh,
      git: gitRunner,
      readFile: (p: string) => {
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      writeFile: (p: string, content: string) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      },
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      homeDir: dir,
      productBrief: () => ({ found: false as const }),
    };
  }

  const scopeOf = (dir: string): ReviewScope =>
    JSON.parse(
      fs.readFileSync(path.join(dir, ".flow-tmp", "review-scope.json"), "utf8"),
    );

  const block = (file: string, lines: number) =>
    [
      `diff --git a/${file} b/${file}`,
      `--- a/${file}`,
      `+++ b/${file}`,
      `@@ -0,0 +1,${lines} @@`,
      ...Array.from({ length: lines }, (_, i) => `+line ${i}`),
    ].join("\n") + "\n";

  async function capture(
    fn: () => Promise<number>,
  ): Promise<{ code: number; out: string }> {
    const writes: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((c: string | Uint8Array) => {
      writes.push(String(c));
      return true;
    }) as typeof process.stdout.write;
    try {
      return { code: await fn(), out: writes.join("") };
    } finally {
      process.stdout.write = orig;
    }
  }

  it("keeps all 192 files of a diff over 5,000 lines", async () => {
    const { dir } = repo();
    const files = Array.from({ length: 192 }, (_, i) => `src/f${i}.ts`);
    const diff = files.map((f) => block(f, 40)).join("");
    const gh: GhRunner = (args) => {
      if (args[0] === "api")
        return { stdout: `${files.join("\n")}\n`, exitCode: 0 };
      if (args[1] === "diff") return { stdout: diff, exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };

    const { code, out } = await capture(() =>
      run(["--pr", "5", "--worktree", dir], depsFor(dir, gh)),
    );

    expect(code).toBe(0);
    const scope = scopeOf(dir);
    const written = fs.readFileSync(
      path.join(dir, ".flow-tmp", "diff.txt"),
      "utf8",
    );
    expect(written.match(/^diff --git /gm)).toHaveLength(192);
    expect(scope.diff_files.delivered).toBe(192);
    expect(scope.diff_files.missing).toEqual([]);
    expect(out).toContain(
      `NOTICE — review-files: 192 of 192 changed files in the diff (0 shortened), ${scope.diff_parts.length} part(s), from GitHub`,
    );
  });

  const refused =
    (base: string, head: string, files: string[]): GhRunner =>
    (args) => {
      if (args[0] === "api")
        return { stdout: `${files.join("\n")}\n`, exitCode: 0 };
      if (args[1] === "diff")
        return { stdout: "", exitCode: 1, stderr: "HTTP 406: too large" };
      return {
        stdout: JSON.stringify({
          baseRefOid: base,
          headRefOid: head,
          changedFiles: files.length,
        }),
        exitCode: 0,
      };
    };

  it("builds the diff from the local clone when GitHub answers 406", async () => {
    const { dir, base, head } = repo();

    const { code, out } = await capture(() =>
      run(
        ["--pr", "5", "--worktree", dir],
        depsFor(dir, refused(base, head, ["a.ts"])),
      ),
    );

    expect(code).toBe(0);
    expect(scopeOf(dir).diff_files).toMatchObject({
      source: "local",
      delivered: 1,
      missing: [],
    });
    expect(out).toContain("from the local clone");
  });

  it("lists a file that is in neither diff and still exits 0", async () => {
    const { dir, base, head } = repo();

    const { code } = await capture(() =>
      run(
        ["--pr", "5", "--worktree", dir],
        depsFor(dir, refused(base, head, ["a.ts", "ghost.ts"])),
      ),
    );

    expect(code).toBe(0);
    expect(scopeOf(dir).diff_files.missing).toEqual(["ghost.ts"]);
  });

  it("keeps a non-ASCII file name in a re-review and marks the count's scope", async () => {
    const { dir, head } = repo();
    for (const name of ["a.ts", "café.ts"]) {
      fs.writeFileSync(path.join(dir, name), "export const c = 3;\n");
      gitc(dir, ["add", name]);
    }
    gitc(dir, ["commit", "-q", "-m", "delta"]);
    fs.writeFileSync(path.join(dir, ".flow-tmp", "pr-review-last-sha"), head);
    fs.writeFileSync(
      path.join(dir, ".flow-tmp", "pr-review-result.json"),
      '{"status":"clean"}',
    );
    const files = ["a.ts", "café.ts", "base.ts"];
    const gh: GhRunner = (args) => {
      if (args[0] === "api")
        return { stdout: `${files.join("\n")}\n`, exitCode: 0 };
      if (args[1] === "diff")
        return {
          stdout:
            block("a.ts", 4) + block("café.ts", 4) + block("base.ts", 400),
          exitCode: 0,
        };
      return { stdout: "", exitCode: 1 };
    };

    const { out } = await capture(() =>
      run(["--pr", "5", "--worktree", dir], depsFor(dir, gh)),
    );

    expect(scopeOf(dir)).toMatchObject({
      scope: "delta",
      delta_files: expect.arrayContaining(["a.ts", "café.ts"]),
      diff_files: {
        expected: 2,
        delivered: 2,
        missing: [],
        source: "local",
        since_last_review: true,
      },
    });
    expect(out).toContain("2 of 2 files changed since the last review");
  });

  it("widens to full scope when the delta diff fails", async () => {
    const { dir, base } = repo();
    fs.writeFileSync(path.join(dir, ".flow-tmp", "pr-review-last-sha"), base);
    fs.writeFileSync(
      path.join(dir, ".flow-tmp", "pr-review-result.json"),
      '{"status":"clean"}',
    );
    const diff = block("a.ts", 4) + block("base.ts", 40);
    const gh: GhRunner = (args) => {
      if (args[0] === "api") return { stdout: "a.ts\nbase.ts\n", exitCode: 0 };
      if (args[1] === "diff") return { stdout: diff, exitCode: 0 };
      return { stdout: "", exitCode: 1 };
    };
    const failingDelta: GitRunner = (args, cwd) =>
      args[0] === "diff" && !args.includes("--name-only")
        ? { stdout: "", exitCode: 128 }
        : git(args, cwd);

    await capture(() =>
      run(["--pr", "5", "--worktree", dir], depsFor(dir, gh, failingDelta)),
    );

    expect(scopeOf(dir)).toMatchObject({
      scope: "full",
      reason: "delta diff failed",
      diff_files: { delivered: 2 },
    });
  });

  it("--read-coverage prints the unread parts and writes nothing", async () => {
    const { dir } = repo();
    const tmp = path.join(dir, ".flow-tmp");
    fs.writeFileSync(
      path.join(tmp, "review-scope.json"),
      JSON.stringify({
        diff_parts: [
          { part: 1, start_line: 1, end_line: 5, files: ["a.ts"] },
          { part: 2, start_line: 6, end_line: 9, files: ["b.ts"] },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(tmp, "agent-output-bug-detection.json"),
      '{"findings":[],"parts_read":[1]}',
    );
    const before = fs.readdirSync(tmp);

    const { code, out } = await capture(() =>
      run(
        ["--read-coverage", "--worktree", dir],
        depsFor(dir, () => ({ stdout: "", exitCode: 1 })),
      ),
    );

    expect(code).toBe(0);
    expect(JSON.parse(out)).toMatchObject({
      read: 1,
      unread_parts: [2],
      unread_files: ["b.ts"],
    });
    expect(fs.readdirSync(tmp)).toEqual(before);
  });
});
