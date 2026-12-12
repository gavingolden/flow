import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run, type FlowReviewModelDeps } from "./flow-review-model";
import type { ReadConfigFile } from "./lib/models-config";
import { evaluateGates } from "./lib/review-lens-gates";
import type { PipelineState } from "./lib/state";

const reader =
  (raw: unknown): ReadConfigFile =>
  () =>
    raw;

const st = (partial: Partial<PipelineState>): PipelineState =>
  ({
    slug: "s",
    phase: "planning",
    repo: "/r",
    updatedAt: "",
    ...partial,
  }) as PipelineState;

function capture(): {
  deps: Pick<FlowReviewModelDeps, "stdout" | "stderr">;
  out: string[];
  err: string[];
} {
  const out: string[] = [];
  const err: string[] = [];
  return {
    deps: { stdout: (s) => out.push(s), stderr: (s) => err.push(s) },
    out,
    err,
  };
}

function runWith(
  argv: string[],
  opts: {
    config?: unknown;
    state?: PipelineState | null;
  } = {},
): { code: number; out: string[]; err: string[] } {
  const { deps, out, err } = capture();
  const code = run(argv, {
    ...deps,
    read: reader(opts.config ?? {}),
    loadState: () => opts.state ?? null,
    resolveSlug: () => "s",
  });
  return { code, out, err };
}

describe("flow-review-model", () => {
  it("an explicit models.reviewLenses.<lens> wins over everything else", () => {
    const { code, out } = runWith(["bug-detection"], {
      config: {
        models: {
          review: "sonnet",
          reviewLenses: { "bug-detection": "haiku" },
        },
      },
      state: st({ modelReview: "opus", model: "fable" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["haiku"]);
  });

  it("state.modelReview wins over config.models.review", () => {
    const { code, out } = runWith(["security"], {
      config: { models: { review: "sonnet" } },
      state: st({ modelReview: "opus" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);
  });

  it("config.models.review wins over the session model", () => {
    const { code, out } = runWith(["performance"], {
      config: { models: { review: "haiku" } },
      state: st({ model: "fable" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["haiku"]);
  });

  it("a fable session model resolves to opus with a source naming the cap (accidental-fable guard)", () => {
    const { code, out } = runWith(["pattern-consistency"], {
      state: st({ model: "fable" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);

    const jsonResult = runWith(["pattern-consistency", "--json"], {
      state: st({ model: "fable" }),
    });
    const parsed = JSON.parse(jsonResult.out[0]);
    expect(parsed).toEqual({
      lens: "pattern-consistency",
      model: "opus",
      source: expect.stringContaining("capped"),
    });
  });

  it("bug-detection on a fable session prints nothing — the cap is lifted, the spawn inherits Fable", () => {
    const { code, out } = runWith(["bug-detection"], {
      state: st({ model: "fable" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual([]);

    const jsonResult = runWith(["bug-detection", "--json"], {
      state: st({ model: "fable" }),
    });
    expect(JSON.parse(jsonResult.out[0])).toEqual({
      lens: "bug-detection",
      model: "",
      source: "inherited",
    });
  });

  it("models.reviewLenses.bug-detection = opus opts back to opus on a fable session", () => {
    const { code, out } = runWith(["bug-detection"], {
      config: { models: { reviewLenses: { "bug-detection": "opus" } } },
      state: st({ model: "fable" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);
  });

  it("every other capped lens still resolves to opus on a fable session", () => {
    for (const lens of [
      "security",
      "pattern-consistency",
      "performance",
      "supply-chain",
      "test-coverage",
      "intent-guess",
    ]) {
      const { code, out } = runWith([lens], { state: st({ model: "fable" }) });
      expect(code, lens).toBe(0);
      expect(out, lens).toEqual(["opus"]);
    }
  });

  it("a sonnet session model resolves to sonnet, NOT escalated to opus (regression guard)", () => {
    const { code, out } = runWith(["test-coverage"], {
      state: st({ model: "sonnet" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["sonnet"]);
  });

  it("product resolves to opus on a fable session (pinned, not session-capped)", () => {
    const { code, out } = runWith(["product"], {
      state: st({ model: "fable" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);
  });

  it("product resolves to opus on a sonnet session (the cap would have returned sonnet)", () => {
    const { code, out } = runWith(["product"], {
      state: st({ model: "sonnet" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);
  });

  it("product with no config or state is opus, not an uncapped inherit", () => {
    const { code, out } = runWith(["product"], {});
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);
  });

  it("models.reviewLenses.product wins over the pinned opus", () => {
    const { code, out } = runWith(["product"], {
      config: { models: { reviewLenses: { product: "sonnet" } } },
      state: st({ model: "fable" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["sonnet"]);
  });

  it("state.modelReview and models.review win over the pinned opus for product", () => {
    expect(
      runWith(["product"], { state: st({ modelReview: "sonnet" }) }).out,
    ).toEqual(["sonnet"]);
    expect(
      runWith(["product"], { config: { models: { review: "haiku" } } }).out,
    ).toEqual(["haiku"]);
  });

  it("product --json names the pinned source", () => {
    const { code, out } = runWith(["product", "--json"], {
      state: st({ model: "fable" }),
    });
    expect(code).toBe(0);
    expect(JSON.parse(out[0])).toEqual({
      lens: "product",
      model: "opus",
      source: "built-in (opus)",
    });
  });

  it("every review-scope gate key is a lens flow-review-model resolves", () => {
    const keys = Object.keys(evaluateGates([], { enabled: true }));
    expect(keys).toContain("product");
    for (const k of keys) expect(runWith([k]).code, k).toBe(0);
  });

  it("absent config and absent state print nothing and exit 0", () => {
    const { code, out } = runWith(["supply-chain"], {});
    expect(code).toBe(0);
    expect(out).toEqual([]);
  });

  it("an unknown lens exits 2", () => {
    const { code, err } = runWith(["not-a-real-lens"], {});
    expect(code).toBe(2);
    expect(err.join("\n")).toMatch(/unknown lens/);
    expect(err.join("\n")).toContain("bug-detection");
    expect(err.join("\n")).toContain("intent-guess");
  });

  it("--json emits {lens, model, source}", () => {
    const { code, out } = runWith(["intent-guess", "--json"], {
      config: { models: { reviewLenses: { "intent-guess": "haiku" } } },
    });
    expect(code).toBe(0);
    expect(JSON.parse(out[0])).toEqual({
      lens: "intent-guess",
      model: "haiku",
      source: expect.stringContaining("reviewLenses"),
    });
  });

  it("consolidator is a valid lens argument, resolving the `consolidator` spawn site", () => {
    const { code, out } = runWith(["consolidator"], {
      config: { models: { consolidator: "haiku" } },
    });
    expect(code).toBe(0);
    expect(out).toEqual(["haiku"]);
  });

  it("consolidator with a fable session model resolves to opus (session-capped-opus fallback)", () => {
    const { code, out } = runWith(["consolidator"], {
      state: st({ model: "fable" }),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);
  });

  it("product-critic resolves models.productCritic first, then the planning model", () => {
    expect(
      runWith(["product-critic"], {
        config: { models: { productCritic: "haiku", planning: "sonnet" } },
        state: st({ modelPlanning: "opus" }),
      }).out,
    ).toEqual(["haiku"]);
    expect(
      runWith(["product-critic"], {
        config: { models: { planning: "sonnet" } },
        state: st({ modelPlanning: "opus" }),
      }).out,
    ).toEqual(["opus"]);
    expect(
      runWith(["product-critic"], {
        config: { models: { planning: "sonnet" } },
      }).out,
    ).toEqual(["sonnet"]);
  });

  it("product-critic with no config or state prints nothing and exits 0", () => {
    const { code, out } = runWith(["product-critic"], {});
    expect(code).toBe(0);
    expect(out).toEqual([]);
  });

  it("consolidator with no config/state prints nothing and exits 0 (session-capped-opus fallback never fires sans a fable session model)", () => {
    const { code, out } = runWith(["consolidator"], {});
    expect(code).toBe(0);
    expect(out).toEqual([]);
  });
});

describe("flow-review-model CLI seams (real argv parse, real file reads)", () => {
  const scratchDirs: string[] = [];
  afterEach(() => {
    for (const dir of scratchDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  function scratchDir(): string {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), "flow-review-model-cli-"),
    );
    scratchDirs.push(dir);
    return dir;
  }

  it("--config <path> reads a real file on disk", () => {
    const dir = scratchDir();
    const configPath = path.join(dir, "config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({ models: { reviewLenses: { security: "haiku" } } }),
    );
    const { deps, out } = capture();
    const code = run(
      [
        "security",
        "--config",
        configPath,
        "--state",
        path.join(dir, "missing-state.json"),
      ],
      deps,
    );
    expect(code).toBe(0);
    expect(out).toEqual(["haiku"]);
  });

  it("--config requires a value and exits 2 when omitted", () => {
    const { deps, err } = capture();
    const code = run(["security", "--config"], deps);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("--config requires a value");
  });

  it("--state <path> reads a real state file on disk", () => {
    const dir = scratchDir();
    const statePath = path.join(dir, "state.json");
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        slug: "s",
        phase: "review",
        repo: "/r",
        updatedAt: "",
        model: "fable",
      }),
    );
    const { deps, out } = capture();
    const code = run(["security", "--state", statePath], deps);
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);
  });

  it("--state requires a value and exits 2 when omitted", () => {
    const { deps, err } = capture();
    const code = run(["security", "--state"], deps);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("--state requires a value");
  });

  it("--slug requires a value and exits 2 when omitted", () => {
    const { deps, err } = capture();
    const code = run(["security", "--slug"], deps);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("--slug requires a value");
  });

  it("--slug <slug> with no --state resolves state via the injected loadState seam", () => {
    const { deps, out } = capture();
    const code = run(["security", "--slug", "my-slug"], {
      ...deps,
      loadState: (slug) => {
        expect(slug).toBe("my-slug");
        return {
          slug: "my-slug",
          phase: "review",
          repo: "/r",
          updatedAt: "",
          model: "fable",
        } as PipelineState;
      },
      read: reader({}),
    });
    expect(code).toBe(0);
    expect(out).toEqual(["opus"]);
  });

  it("an unknown option exits 2", () => {
    const { deps, err } = capture();
    const code = run(["security", "--bogus-flag"], deps);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("unknown option '--bogus-flag'");
  });

  it("--help prints usage and exits 0", () => {
    const { deps, out } = capture();
    const code = run(["--help"], deps);
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("usage: flow-review-model");
  });
});
