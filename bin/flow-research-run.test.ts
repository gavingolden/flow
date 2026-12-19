import { describe, expect, it, vi } from "vitest";
import {
  boundFindings,
  buildManifest,
  DEFAULT_TIMEOUT,
  type Deps,
  type EntryOutcome,
  type FanoutAggregate,
  interpretFanout,
  parseArgs,
  resolveModels,
  resolveTimeout,
  run,
} from "./flow-research-run";
import { DELEGATE_MODEL_DEFAULTS } from "./lib/delegate-models";
import { godurToSec } from "./lib/delegate-timeouts";

const ran = (text: string): EntryOutcome => ({ text, ran: true });
const skipped = (
  skipReason: string,
  deniedActions?: string[],
): EntryOutcome => ({
  text: "",
  ran: false,
  skipReason,
  ...(deniedActions ? { deniedActions } : {}),
});
// The B1 regression shape: agy ran (ran:true, no skipReason) but a tool was
// denied and the run came back empty — the exact combination that used to
// print "No web-grounded findings were returned." indistinguishably from a
// genuinely clean empty result.
const ranDenied = (deniedActions: string[]): EntryOutcome => ({
  text: "",
  ran: true,
  deniedActions,
});

describe("parseArgs", () => {
  it("requires --task, --out, --status-file", () => {
    expect(parseArgs([])).toEqual({ error: "--task is required" });
    expect(parseArgs(["--task", "x"])).toEqual({ error: "--out is required" });
    expect(parseArgs(["--task", "x", "--out", "f.md"])).toEqual({
      error: "--status-file is required",
    });
  });

  it("--print-models makes --task/--out/--status-file optional", () => {
    expect(parseArgs(["--print-models"])).toMatchObject({ printModels: true });
    expect(parseArgs(["--print-models", "--config", "/c.json"])).toMatchObject({
      printModels: true,
      config: "/c.json",
    });
    expect(parseArgs(["--task", "x"])).toEqual({ error: "--out is required" });
  });

  it("rejects a value-flag with no value", () => {
    expect(parseArgs(["--task"])).toEqual({
      error: "--task requires a value",
    });
  });

  it("parses a full arg set and defaults --config", () => {
    const args = parseArgs([
      "--task",
      "add CSV export",
      "--out",
      "/wt/.flow-tmp/research-findings.md",
      "--status-file",
      "/wt/.flow-tmp/research-status.json",
    ]);
    expect(args).toMatchObject({
      task: "add CSV export",
      out: "/wt/.flow-tmp/research-findings.md",
      statusFile: "/wt/.flow-tmp/research-status.json",
    });
    expect((args as { config: string }).config).toMatch(
      /\.flow\/config\.json$/,
    );
  });
});

describe("buildManifest", () => {
  it("produces exactly 2 entries (gather + refute) carrying model and resolved timeout", () => {
    const m = buildManifest("add CSV export", {
      gatherModel: "Gemini 3.1 Pro (High)",
      refuteModel: "Claude Opus 5.5 (Medium)",
      timeout: DEFAULT_TIMEOUT,
    });
    expect(m).toHaveLength(2);
    for (const entry of m) {
      expect(typeof entry.model).toBe("string");
      expect(entry.model.length).toBeGreaterThan(0);
      expect(entry.timeout).toBe(DEFAULT_TIMEOUT);
      expect(entry.prompt).toContain("add CSV export");
    }
    expect(m[0]!.model).toBe("Gemini 3.1 Pro (High)");
    expect(m[1]!.model).toBe("Claude Opus 5.5 (Medium)");
  });

  it("opts both entries into skipPermissions:true and outputFormat:json, with no addDirs", () => {
    const m = buildManifest("add CSV export", {
      gatherModel: "Gemini 3.1 Pro (High)",
      refuteModel: "Claude Opus 5.5 (Medium)",
      timeout: DEFAULT_TIMEOUT,
    });
    for (const entry of m) {
      expect(entry.skipPermissions).toBe(true);
      expect(entry.outputFormat).toBe("json");
      expect((entry as { addDirs?: string[] }).addDirs).toBeUndefined();
    }
  });

  it("frames the gather prompt around web search + cited URLs + confidence", () => {
    const [gather] = buildManifest("X", {
      gatherModel: "Gemini 3.1 Pro (High)",
      refuteModel: "Claude Opus 5.5 (Medium)",
      timeout: DEFAULT_TIMEOUT,
    });
    expect(gather!.prompt).toMatch(/web search/i);
    expect(gather!.prompt).toMatch(/cited source URLs/i);
    expect(gather!.prompt).toMatch(/confidence/i);
  });

  it("frames the refute prompt adversarially (refute / critically assess)", () => {
    const [, refute] = buildManifest("X", {
      gatherModel: "Gemini 3.1 Pro (High)",
      refuteModel: "Claude Opus 5.5 (Medium)",
      timeout: DEFAULT_TIMEOUT,
    });
    expect(refute!.prompt).toMatch(/refute/i);
    expect(refute!.prompt).toMatch(/critically assess/i);
  });
});

describe("resolveModels (cross-model diversity guard)", () => {
  it("applies the frozen defaults when config is empty/garbage", () => {
    // The default refute model collides with the default gather model only
    // when gather itself resolves to the refute default; on an empty/garbage
    // config the two defaults differ, so the guard never fires here.
    const defaults = {
      gatherModel: DELEGATE_MODEL_DEFAULTS.researchGather,
      refuteModel: DELEGATE_MODEL_DEFAULTS.researchRefute,
      refuteFallbackModel: DELEGATE_MODEL_DEFAULTS.researchRefuteFallback,
    };
    expect(resolveModels({})).toEqual(defaults);
    expect(resolveModels(null)).toEqual(defaults);
  });

  it("honours explicit overrides when they differ", () => {
    expect(
      resolveModels({
        research: {
          model: "GPT-OSS 120B (Medium)",
          refuteModel: DELEGATE_MODEL_DEFAULTS.researchRefute,
        },
      }),
    ).toEqual({
      gatherModel: "GPT-OSS 120B (Medium)",
      refuteModel: DELEGATE_MODEL_DEFAULTS.researchRefute,
      refuteFallbackModel: DELEGATE_MODEL_DEFAULTS.researchRefuteFallback,
    });
  });

  it("delegate.models.researchGather alone sets the gather model", () => {
    const r = resolveModels({
      delegate: { models: { researchGather: "Gemini 4 Test (Low)" } },
    });
    expect(r.gatherModel).toBe("Gemini 4 Test (Low)");
    expect(r.refuteModel).toBe(DELEGATE_MODEL_DEFAULTS.researchRefute);
  });

  it("honours a delegate.models.researchRefuteFallback override as the collision stand-in", () => {
    const d = DELEGATE_MODEL_DEFAULTS.researchRefute!;
    const r = resolveModels({
      research: { model: d, refuteModel: d },
      delegate: { models: { researchRefuteFallback: "Fallback Test (Low)" } },
    });
    expect(r.refuteFallbackModel).toBe("Fallback Test (Low)");
    expect(r.refuteModel).toBe("Fallback Test (Low)");
  });

  it("a numeric research.model warns and falls back to the table default", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = resolveModels({ research: { model: 5 } });
      expect(r.gatherModel).toBe(DELEGATE_MODEL_DEFAULTS.researchGather);
      expect(warn.mock.calls.map((c) => String(c[0])).join("\n")).toContain(
        "research.model is present but not a string",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("a numeric delegate.models.researchGather warns and falls back to the table default", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = resolveModels({
        delegate: { models: { researchGather: 5 } },
      });
      expect(r.gatherModel).toBe(DELEGATE_MODEL_DEFAULTS.researchGather);
      expect(warn.mock.calls.map((c) => String(c[0])).join("\n")).toContain(
        "delegate.models.researchGather is present but not a string",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("warns and lets the legacy key win when research.model and delegate.models.researchGather are both set", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = resolveModels({
        research: { model: "Legacy (Low)" },
        delegate: { models: { researchGather: "Twin (Low)" } },
      });
      expect(r.gatherModel).toBe("Legacy (Low)");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain(
        "delegate.models.researchGather",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("falls back to the refute fallback when both resolve to the refute default", () => {
    // A gather===refute collision on the current refute default takes the
    // researchRefuteFallback branch.
    const d = DELEGATE_MODEL_DEFAULTS.researchRefute!;
    const r = resolveModels({ research: { model: d, refuteModel: d } });
    expect(r.gatherModel).toBe(d);
    expect(r.refuteModel).toBe(DELEGATE_MODEL_DEFAULTS.researchRefuteFallback);
    expect(r.refuteModel).not.toBe(r.gatherModel);
  });

  it("does not collide when gather is the refute fallback (defaultRefuteModel is Opus)", () => {
    const fallback = DELEGATE_MODEL_DEFAULTS.researchRefuteFallback!;
    const r = resolveModels({
      research: { model: fallback, refuteModel: fallback },
    });
    expect(r.refuteModel).toBe(DELEGATE_MODEL_DEFAULTS.researchRefute);
    expect(r.refuteModel).not.toBe(r.gatherModel);
  });
});

describe("interpretFanout", () => {
  it("returns agy-unavailable on an allSkipped aggregate", () => {
    expect(interpretFanout({ allSkipped: true, anyRan: false })).toEqual({
      ran: false,
      reason: "agy-unavailable",
    });
  });

  it("returns ran on a normal aggregate", () => {
    expect(interpretFanout({ allSkipped: false, anyRan: true })).toEqual({
      ran: true,
      reason: "ran",
    });
  });

  it("treats a malformed/empty aggregate as agy-unavailable", () => {
    expect(interpretFanout({}).ran).toBe(false);
  });

  it("returns agy-unavailable when the fanout explicitly reports nothing ran (anyRan:false)", () => {
    // Isolates the `anyRan !== false` tightening: `allSkipped:false` alone would
    // read as ran without that clause, and the `{}` case short-circuits on the
    // first clause without exercising it. Deleting `&& aggregate.anyRan !== false`
    // from interpretFanout must turn THIS case red.
    expect(interpretFanout({ allSkipped: false, anyRan: false })).toEqual({
      ran: false,
      reason: "agy-unavailable",
    });
  });

  it("keeps the lenient side: allSkipped:false with anyRan absent still ran", () => {
    expect(interpretFanout({ allSkipped: false })).toEqual({
      ran: true,
      reason: "ran",
    });
  });
});

describe("boundFindings", () => {
  it("includes the heading and a refute caveat", () => {
    const out = boundFindings(
      ran("some grounded claim [high]"),
      ran("this is uncertain"),
    );
    expect(out).toContain("## Research findings (web-grounded, forced)");
    expect(out).toContain("some grounded claim");
    expect(out).toMatch(/Adversarial cross-check.*caveat/i);
    expect(out).toContain("this is uncertain");
  });

  it("caps long gather text with a truncation marker", () => {
    const long = Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n");
    const out = boundFindings(ran(long), ran(""));
    expect(out).toContain("_[research findings truncated for brevity]_");
    expect(out).not.toContain("line 150");
  });

  it("handles empty gather text gracefully (genuinely ran but empty)", () => {
    const out = boundFindings(ran(""), ran(""));
    expect(out).toContain("## Research findings (web-grounded, forced)");
    expect(out).toContain("No web-grounded findings were returned");
  });

  it("emits a plain-language skip line for a ran:false gather with no old affirmations", () => {
    const out = boundFindings(skipped("agy-empty-artifact"), ran("caveat"));
    expect(out).toContain(
      "The web-search step did not return anything — it produced no output",
    );
    expect(out).not.toContain("No web-grounded findings were returned");
    expect(out).not.toContain("Adversarial cross-check produced no caveats");
  });

  it("reads a retired agy model in plain language, not as a raw token", () => {
    const gatherOut = boundFindings(
      skipped("agy-model-unavailable"),
      ran("caveat"),
    );
    expect(gatherOut).toContain("no longer offered by agy");
    expect(gatherOut).not.toContain("agy-model-unavailable");
    const refuteOut = boundFindings(
      ran("claim"),
      skipped("agy-model-unavailable"),
    );
    expect(refuteOut).toContain("no longer offered by agy");
    expect(refuteOut).not.toContain("agy-model-unavailable");
  });

  it("emits a plain-language skip line for a ran:false refute", () => {
    const out = boundFindings(ran("claim"), skipped("entry-missing"));
    expect(out).toContain(
      "The fact-checking step did not return anything — it never started",
    );
  });

  it("names the tool when deniedActions is present", () => {
    const out = boundFindings(
      skipped("agy-empty-artifact", ["web_search"]),
      ran("caveat"),
    );
    expect(out).toContain("it was not allowed to use web_search");
  });

  it("B1 regression: a ran:true, empty-text gather with deniedActions reads as a named refusal, never the old affirmation", () => {
    const out = boundFindings(ranDenied(["web_search"]), ran("caveat"));
    // The old affirmation only ever appeared as this bare, underscore- and
    // period-terminated sentence; once a denial is present it must always
    // be followed by an em-dash + reason instead.
    expect(out).not.toContain("No web-grounded findings were returned._");
    expect(out).toContain("No web-grounded findings were returned —");
    expect(out).toContain("it was not allowed to use web_search");
  });

  it("B1 regression: a ran:true, empty-text refute with deniedActions reads as a named refusal, never the silent 'no caveats' line", () => {
    const out = boundFindings(ran("some claim"), ranDenied(["run_command"]));
    expect(out).not.toMatch(/Adversarial cross-check produced no caveats\._/);
    expect(out).toContain("Adversarial cross-check produced no caveats —");
    expect(out).toContain("it was not allowed to use run_command");
  });
});

type Recorder = Deps & {
  files: Map<string, string>;
  out: string[];
  err: string[];
  renames: Array<{ from: string; to: string }>;
};

function makeDeps(
  runFanout: Deps["runFanout"],
  overrides: Partial<Deps> = {},
): Recorder {
  const files = new Map<string, string>();
  const out: string[] = [];
  const err: string[] = [];
  const renames: Array<{ from: string; to: string }> = [];
  const base: Deps = {
    readConfig: () => "{}",
    runFanout,
    readFile: (p) => {
      if (!files.has(p)) throw new Error(`ENOENT: ${p}`);
      return files.get(p)!;
    },
    writeFile: (p, c) => {
      files.set(p, c);
    },
    rename: (from, to) => {
      files.set(to, files.get(from)!);
      files.delete(from);
      renames.push({ from, to });
    },
    removeFile: (p) => {
      files.delete(p);
    },
    mkdirp: () => {},
    writeOut: (line) => out.push(line),
    writeErr: (line) => err.push(line),
  };
  return Object.assign(base, overrides, { files, out, err, renames });
}

const ARGV = [
  "--task",
  "add CSV export",
  "--out",
  "/wt/.flow-tmp/research-findings.md",
  "--status-file",
  "/wt/.flow-tmp/research-status.json",
];
const OUT = "/wt/.flow-tmp/research-findings.md";
const STATUS = "/wt/.flow-tmp/research-status.json";

describe("run — --print-models", () => {
  const fanout = () => ({ allSkipped: true, anyRan: false });
  const defaultsLine = {
    gather: DELEGATE_MODEL_DEFAULTS.researchGather,
    refute: DELEGATE_MODEL_DEFAULTS.researchRefute,
    refuteFallback: DELEGATE_MODEL_DEFAULTS.researchRefuteFallback,
  };

  it("prints defaults and exits 0 when the config file is missing", () => {
    const deps = makeDeps(fanout, {
      readConfig: () => {
        throw new Error("ENOENT");
      },
    });
    expect(run(["--print-models", "--config", "/none.json"], deps)).toBe(0);
    expect(JSON.parse(deps.out[0]!)).toEqual(defaultsLine);
    expect(deps.err).toEqual([]);
  });

  it("prints defaults silently for an empty or whitespace config", () => {
    for (const raw of ["", "  \n"]) {
      const deps = makeDeps(fanout, { readConfig: () => raw });
      expect(run(["--print-models", "--config", "/e.json"], deps)).toBe(0);
      expect(JSON.parse(deps.out[0]!)).toEqual(defaultsLine);
      expect(deps.err).toEqual([]);
    }
  });

  it("prints defaults with one warning and exits 0 for malformed JSON", () => {
    const deps = makeDeps(fanout, { readConfig: () => "{not json" });
    expect(run(["--print-models", "--config", "/m.json"], deps)).toBe(0);
    expect(JSON.parse(deps.out[0]!)).toEqual(defaultsLine);
    expect(deps.err).toHaveLength(1);
  });

  it("prints the resolved models from the injected config", () => {
    const deps = makeDeps(fanout, {
      readConfig: () =>
        JSON.stringify({
          delegate: { models: { researchGather: "Gemini 4 Test (Low)" } },
        }),
    });
    expect(run(["--print-models", "--config", "/c.json"], deps)).toBe(0);
    expect(JSON.parse(deps.out[0]!)).toEqual({
      ...defaultsLine,
      gather: "Gemini 4 Test (Low)",
    });
  });
});

describe("run — status file write", () => {
  it("writes the status file newline-terminated via a tmp file then rename", () => {
    const deps = makeDeps(() => ({ allSkipped: true, anyRan: false }));
    expect(run(ARGV, deps)).toBe(0);
    expect(deps.renames).toContainEqual({ from: `${STATUS}.tmp`, to: STATUS });
    expect(deps.files.has(`${STATUS}.tmp`)).toBe(false);
    const raw = deps.files.get(STATUS)!;
    expect(raw.endsWith("\n")).toBe(true);
    expect(JSON.parse(raw)).toMatchObject({ ran: false });
  });

  it("lifts the research limit to at least the 10-minute floor", () => {
    expect(godurToSec(DEFAULT_TIMEOUT)).toBeGreaterThanOrEqual(600);
  });
});

describe("resolveTimeout (validated research.timeout)", () => {
  const lines: string[] = [];
  const warn = (line: string) => lines.push(line);

  it("returns the default silently when unset", () => {
    lines.length = 0;
    expect(resolveTimeout({}, warn)).toBe(DEFAULT_TIMEOUT);
    expect(lines).toEqual([]);
  });

  it("passes a duration inside 1m-60m", () => {
    lines.length = 0;
    expect(resolveTimeout({ research: { timeout: "45m" } }, warn)).toBe("45m");
    expect(lines).toEqual([]);
  });

  it("falls back to the default with one warning on a non-duration", () => {
    lines.length = 0;
    expect(resolveTimeout({ research: { timeout: "soon" } }, warn)).toBe(
      DEFAULT_TIMEOUT,
    );
    expect(lines).toHaveLength(1);
  });

  it("clamps above 60m and below 1m with one warning each", () => {
    lines.length = 0;
    expect(resolveTimeout({ research: { timeout: "90m" } }, warn)).toBe("60m");
    expect(resolveTimeout({ research: { timeout: "30s" } }, warn)).toBe("1m");
    expect(lines).toHaveLength(2);
  });
});

describe("run — limits file and --print-timeout", () => {
  it("writes the limits the agy calls got, with a give-up 5 minutes past them", () => {
    const deps = makeDeps(() => ({ allSkipped: true, anyRan: false }), {
      readConfig: () => JSON.stringify({ research: { timeout: "90m" } }),
    });
    expect(run(ARGV, deps)).toBe(0);
    expect(JSON.parse(deps.files.get(`${STATUS}.limits.json`)!)).toEqual({
      limitsSec: { research: 3600 },
      giveUpSec: 3900,
    });
  });

  it("--print-timeout prints the validated limit and needs no task flags", () => {
    const deps = makeDeps(() => ({ allSkipped: true, anyRan: false }), {
      readConfig: () => JSON.stringify({ research: { timeout: "90m" } }),
    });
    expect(run(["--print-timeout", "--config", "/c.json"], deps)).toBe(0);
    expect(deps.out).toEqual(["60m"]);
  });

  it("--print-timeout prints the default for a missing config", () => {
    const deps = makeDeps(() => ({ allSkipped: true, anyRan: false }), {
      readConfig: () => {
        throw new Error("ENOENT");
      },
    });
    expect(run(["--print-timeout"], deps)).toBe(0);
    expect(deps.out).toEqual([DEFAULT_TIMEOUT]);
  });
});

describe("run — injected fanout stub", () => {
  it("writes status {ran:false,reason:agy-unavailable} and exits 0 when agy is down", () => {
    const deps = makeDeps(() => ({ allSkipped: true, anyRan: false }));
    expect(run(ARGV, deps)).toBe(0);
    expect(JSON.parse(deps.files.get(STATUS)!)).toEqual({
      active: true,
      ran: false,
      reason: "agy-unavailable",
    });
    // No findings file written on the skip path.
    expect(deps.files.has(OUT)).toBe(false);
  });

  it("writes findings + status {ran:true} and exits 0 on a successful aggregate", () => {
    const aggregate: FanoutAggregate = {
      allSkipped: false,
      anyRan: true,
      entries: [
        {
          task: "research-gather",
          ran: true,
          artifactPath: "/wt/.flow-tmp/g.md",
        },
        {
          task: "research-refute",
          ran: true,
          artifactPath: "/wt/.flow-tmp/r.md",
        },
      ],
    };
    const deps = makeDeps(() => aggregate);
    deps.files.set("/wt/.flow-tmp/g.md", "RFC 4180 requires quoting [high]");
    deps.files.set(
      "/wt/.flow-tmp/r.md",
      "but line terminators vary by importer",
    );
    expect(run(ARGV, deps)).toBe(0);
    expect(JSON.parse(deps.files.get(STATUS)!)).toEqual({
      active: true,
      ran: true,
      reason: "ran",
    });
    const findings = deps.files.get(OUT)!;
    expect(findings).toContain("## Research findings (web-grounded, forced)");
    expect(findings).toContain("RFC 4180 requires quoting");
    expect(findings).toContain("line terminators vary");
  });

  it("unwraps a json-envelope artifact (structured_output/response) to its response text", () => {
    const aggregate: FanoutAggregate = {
      allSkipped: false,
      anyRan: true,
      entries: [
        {
          task: "research-gather",
          ran: true,
          artifactPath: "/wt/.flow-tmp/g.md",
        },
        {
          task: "research-refute",
          ran: true,
          artifactPath: "/wt/.flow-tmp/r.md",
        },
      ],
    };
    const deps = makeDeps(() => aggregate);
    deps.files.set(
      "/wt/.flow-tmp/g.md",
      JSON.stringify({ response: "RFC 4180 requires quoting [high]" }),
    );
    deps.files.set(
      "/wt/.flow-tmp/r.md",
      JSON.stringify({ response: "line terminators vary by importer" }),
    );
    expect(run(ARGV, deps)).toBe(0);
    const findings = deps.files.get(OUT)!;
    expect(findings).toContain("RFC 4180 requires quoting");
    expect(findings).toContain("line terminators vary");
    expect(JSON.parse(deps.files.get(STATUS)!)).toMatchObject({
      reason: "ran",
    });
  });

  it("prefers structured_output over response when both are present in the json envelope", () => {
    const aggregate: FanoutAggregate = {
      allSkipped: false,
      anyRan: true,
      entries: [
        {
          task: "research-gather",
          ran: true,
          artifactPath: "/wt/.flow-tmp/g.md",
        },
        {
          task: "research-refute",
          ran: true,
          artifactPath: "/wt/.flow-tmp/r.md",
        },
      ],
    };
    const deps = makeDeps(() => aggregate);
    deps.files.set(
      "/wt/.flow-tmp/g.md",
      JSON.stringify({
        structured_output: "structured claim wins [high]",
        response: "should be ignored",
      }),
    );
    deps.files.set(
      "/wt/.flow-tmp/r.md",
      JSON.stringify({ response: "line terminators vary by importer" }),
    );
    expect(run(ARGV, deps)).toBe(0);
    const findings = deps.files.get(OUT)!;
    expect(findings).toContain("structured claim wins");
    expect(findings).not.toContain("should be ignored");
  });

  it("B1 regression: end-to-end, a ran:true gather entry whose json envelope has an empty response and non-empty denied_actions degrades status and names the tool, never the old affirmation", () => {
    const aggregate: FanoutAggregate = {
      allSkipped: false,
      anyRan: true,
      entries: [
        {
          task: "research-gather",
          ran: true,
          artifactPath: "/wt/.flow-tmp/g.md",
          deniedActions: ["web_search"],
        },
        {
          task: "research-refute",
          ran: true,
          artifactPath: "/wt/.flow-tmp/r.md",
        },
      ],
    };
    const deps = makeDeps(() => aggregate);
    // The exact envelope shape a tool-denied agy run leaves behind: a
    // non-empty artifact (so artifactHasContent is true upstream in
    // flow-delegate) with an empty response.
    deps.files.set(
      "/wt/.flow-tmp/g.md",
      JSON.stringify({ status: "SUCCESS", response: "" }),
    );
    deps.files.set("/wt/.flow-tmp/r.md", "no caveats to add");
    expect(run(ARGV, deps)).toBe(0);
    const findings = deps.files.get(OUT)!;
    expect(findings).not.toMatch(/No web-grounded findings were returned\./);
    expect(findings).toContain("it was not allowed to use web_search");
    expect(JSON.parse(deps.files.get(STATUS)!)).toMatchObject({
      ran: true,
      reason: "ran-degraded",
    });
  });

  it("writes ran-degraded status when one entry did not genuinely run, even without a skipReason", () => {
    const aggregate: FanoutAggregate = {
      allSkipped: false,
      anyRan: true,
      entries: [
        {
          task: "research-gather",
          ran: true,
          artifactPath: "/wt/.flow-tmp/g.md",
        },
        // no skipReason on the refute entry at all
        { task: "research-refute", ran: false },
      ],
    };
    const deps = makeDeps(() => aggregate);
    deps.files.set("/wt/.flow-tmp/g.md", "some claim");
    expect(run(ARGV, deps)).toBe(0);
    expect(JSON.parse(deps.files.get(STATUS)!)).toMatchObject({
      ran: true,
      reason: "ran-degraded",
    });
  });

  it("degrades to a graceful skip (exit 0) when the fanout runner throws", () => {
    const deps = makeDeps(() => {
      throw new Error("spawn failed");
    });
    expect(run(ARGV, deps)).toBe(0);
    expect(JSON.parse(deps.files.get(STATUS)!)).toEqual({
      active: true,
      ran: false,
      reason: "agy-unavailable",
    });
  });

  it("returns 2 on a missing required flag", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(run(["--task", "x"])).toBe(2);
    errSpy.mockRestore();
  });

  it("swaps in the fallback refuter when refute is the gather model written as a display name", () => {
    const r = resolveModels({
      research: {
        model: "gemini-4-carbon-medium",
        refuteModel: "Gemini 4 Carbon (Medium)",
      },
    });
    expect(r.refuteModel).toBe(DELEGATE_MODEL_DEFAULTS.researchRefuteFallback);
  });

  it("skips the stand-in when gather is a display name of the stand-in id", () => {
    const name = "Claude Sonnet 5.5 (Medium)";
    const r = resolveModels({ research: { model: name, refuteModel: name } });
    expect(r.refuteModel).toBe(DELEGATE_MODEL_DEFAULTS.researchRefute);
  });

  it("swaps in the fallback refuter when gather is a display name of the refute id", () => {
    const r = resolveModels({
      research: {
        model: "Claude Opus 5.5 (Medium)",
        refuteModel: "claude-opus-5-5-medium",
      },
    });
    expect(r.refuteModel).toBe(DELEGATE_MODEL_DEFAULTS.researchRefuteFallback);
  });
});
