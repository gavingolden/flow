import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  GUARD_DEADLINE_EXIT,
  GUARD_DEADLINE_MARKER,
  GUARD_SPAWN_FAILED_EXIT,
  GUARD_SPAWN_FAILED_MARKER,
} from "./lib/agy-guard";
import {
  AGY_GUARD_PATH,
  AGY_SAFETY_PREAMBLE,
  agyBackstopMs,
  agyDeadlineMs,
  agyRunCwd,
  artifactPathFor,
  buildAgyArgv,
  classifyAgyOutcome,
  parseArgs,
  readAgyJsonOutcome,
  run,
  stderrTail,
  withSafetyPreamble,
  type AgyJsonOutcome,
  type Args,
  type Deps,
  translateGuardResult,
} from "./flow-delegate";

describe("parseArgs", () => {
  it("requires exactly one prompt source (rejects neither)", () => {
    expect(parseArgs([])).toEqual({
      error: "exactly one of --prompt or --prompt-file is required",
    });
  });

  it("rejects both prompt sources at once", () => {
    expect(parseArgs(["--prompt", "x", "--prompt-file", "/p"])).toEqual({
      error: "exactly one of --prompt or --prompt-file is required",
    });
  });

  it("rejects unknown flags", () => {
    expect(parseArgs(["--prompt", "x", "--bogus", "y"])).toEqual({
      error: "unknown flag: --bogus",
    });
  });

  it("rejects a value-flag with no value", () => {
    expect(parseArgs(["--prompt"])).toEqual({
      error: "--prompt requires a value",
    });
  });

  it("rejects a value-flag immediately followed by another flag", () => {
    // The second arm of the guard (`value.startsWith("--")`): without it,
    // `--model --prompt` would swallow `--prompt` as the model value.
    expect(parseArgs(["--model", "--prompt"])).toEqual({
      error: "--model requires a value",
    });
  });

  it("parses --prompt with defaults", () => {
    expect(parseArgs(["--prompt", "hello"])).toEqual({
      prompt: "hello",
      promptFile: undefined,
      model: undefined,
      timeout: "5m",
      skipPermissions: false,
      addDirs: [],
      out: undefined,
      task: "default",
    });
  });

  it("parses a full --prompt-file arg set", () => {
    expect(
      parseArgs([
        "--prompt-file",
        "/p.txt",
        "--model",
        "Gemini 3.1 Pro (High)",
        "--timeout",
        "10m",
        "--skip-permissions",
        "--add-dir",
        "/a",
        "--add-dir",
        "/b",
        "--out",
        "/tmp/r.md",
        "--task",
        "plan",
      ]),
    ).toEqual({
      prompt: undefined,
      promptFile: "/p.txt",
      model: "Gemini 3.1 Pro (High)",
      timeout: "10m",
      skipPermissions: true,
      addDirs: ["/a", "/b"],
      out: "/tmp/r.md",
      task: "plan",
    });
  });

  it("treats --skip-permissions as a valueless boolean flag", () => {
    const args = parseArgs(["--skip-permissions", "--prompt", "x"]) as Args;
    expect(args.skipPermissions).toBe(true);
    expect(args.prompt).toBe("x");
  });

  it("parses --output-format, --json-schema, and --structured-fallback", () => {
    const args = parseArgs([
      "--prompt",
      "x",
      "--output-format",
      "json",
      "--json-schema",
      "/schema.json",
    ]) as Args;
    expect(args.outputFormat).toBe("json");
    expect(args.jsonSchema).toBe("/schema.json");
    expect(args.structuredFallback).toBeUndefined();

    const fallbackArgs = parseArgs([
      "--prompt",
      "x",
      "--structured-fallback",
      "/schema.json",
    ]) as Args;
    expect(fallbackArgs.structuredFallback).toBe("/schema.json");
    expect(fallbackArgs.jsonSchema).toBeUndefined();
  });

  it("rejects an --output-format value outside the text|json enum", () => {
    expect(parseArgs(["--prompt", "x", "--output-format", "yaml"])).toEqual({
      error: `--output-format must be "text" or "json"`,
    });
  });

  it("rejects --json-schema together with --structured-fallback", () => {
    expect(
      parseArgs([
        "--prompt",
        "x",
        "--json-schema",
        "/a.json",
        "--structured-fallback",
        "/b.json",
      ]),
    ).toEqual({
      error: "--json-schema and --structured-fallback are mutually exclusive",
    });
  });
});

describe("withSafetyPreamble", () => {
  it("joins the preamble and the caller prompt with exactly '\\n\\n---\\n\\n'", () => {
    expect(withSafetyPreamble("do research")).toBe(
      `${AGY_SAFETY_PREAMBLE}\n\n---\n\ndo research`,
    );
  });
});

describe("buildAgyArgv", () => {
  const argsFor = (extra: string[] = []) =>
    parseArgs(["--prompt", "do research", ...extra]) as Args;

  it("puts the prompt as the FINAL argv token, after -p, prefixed with the safety preamble", () => {
    const argv = buildAgyArgv(
      argsFor(["--model", "Gemini 3.1 Pro (High)"]),
      "do research",
    );
    expect((argv[argv.length - 1] as string).endsWith("do research")).toBe(
      true,
    );
    expect(
      (argv[argv.length - 1] as string).startsWith(AGY_SAFETY_PREAMBLE),
    ).toBe(true);
    expect(argv[argv.length - 2]).toBe("-p");
  });

  it("always includes --sandbox and --print-timeout <timeout>", () => {
    const argv = buildAgyArgv(argsFor(["--timeout", "10m"]), "do research");
    expect(argv).toContain("--sandbox");
    const ti = argv.indexOf("--print-timeout");
    expect(ti).toBeGreaterThanOrEqual(0);
    expect(argv[ti + 1]).toBe("10m");
  });

  it("omits --model when not requested and includes it when given", () => {
    expect(buildAgyArgv(argsFor(), "do research")).not.toContain("--model");
    const argv = buildAgyArgv(
      argsFor(["--model", "Gemini 3.1 Pro (High)"]),
      "do research",
    );
    expect(argv[argv.indexOf("--model") + 1]).toBe("Gemini 3.1 Pro (High)");
  });

  it("omits --dangerously-skip-permissions by default, includes it with --skip-permissions", () => {
    expect(buildAgyArgv(argsFor(), "do research")).not.toContain(
      "--dangerously-skip-permissions",
    );
    expect(
      buildAgyArgv(argsFor(["--skip-permissions"]), "do research"),
    ).toContain("--dangerously-skip-permissions");
  });

  it("forwards each --add-dir", () => {
    const argv = buildAgyArgv(
      argsFor(["--add-dir", "/a", "--add-dir", "/b"]),
      "do research",
    );
    const count = argv.filter((t) => t === "--add-dir").length;
    expect(count).toBe(2);
    expect(argv).toContain("/a");
    expect(argv).toContain("/b");
  });

  it("the agy flags are byte-identical to today's when no new flags are passed, and the prompt is wrapped", () => {
    const argv = buildAgyArgv(
      argsFor(["--model", "Gemini 3.1 Pro (High)", "--timeout", "10m"]),
      "do research",
    );
    // Every flag ahead of the trailing -p is unchanged — no stray flag
    // crept in — while the prompt itself now carries the safety preamble.
    expect(argv.slice(0, -1)).toEqual([
      "--sandbox",
      "--print-timeout",
      "10m",
      "--model",
      "Gemini 3.1 Pro (High)",
      "-p",
    ]);
    expect((argv[argv.length - 1] as string).endsWith("do research")).toBe(
      true,
    );
    expect(
      (argv[argv.length - 1] as string).startsWith(AGY_SAFETY_PREAMBLE),
    ).toBe(true);
  });

  it("appends --output-format before the trailing -p", () => {
    const argv = buildAgyArgv(
      argsFor(["--output-format", "json"]),
      "do research",
    );
    const ofIndex = argv.indexOf("--output-format");
    expect(ofIndex).toBeGreaterThanOrEqual(0);
    expect(argv[ofIndex + 1]).toBe("json");
    expect(argv[argv.length - 2]).toBe("-p");
    expect((argv[argv.length - 1] as string).endsWith("do research")).toBe(
      true,
    );
  });

  it("appends --json-schema before the trailing -p", () => {
    const argv = buildAgyArgv(
      argsFor(["--json-schema", "/schema.json"]),
      "do research",
    );
    const jsIndex = argv.indexOf("--json-schema");
    expect(jsIndex).toBeGreaterThanOrEqual(0);
    expect(argv[jsIndex + 1]).toBe("/schema.json");
    expect(argv[argv.length - 2]).toBe("-p");
    expect((argv[argv.length - 1] as string).endsWith("do research")).toBe(
      true,
    );
  });

  it("--structured-fallback contributes no agy flag", () => {
    const argv = buildAgyArgv(
      argsFor(["--structured-fallback", "/schema.json"]),
      "do research",
    );
    expect(argv).not.toContain("--structured-fallback");
    expect(argv).not.toContain("/schema.json");
  });
});

describe("agyRunCwd", () => {
  it("is undefined when --skip-permissions is not set, regardless of --add-dir", () => {
    expect(agyRunCwd({ skipPermissions: false, addDirs: [] })).toBeUndefined();
    expect(
      agyRunCwd({ skipPermissions: false, addDirs: ["/a"] }),
    ).toBeUndefined();
  });

  it("is undefined when --skip-permissions is set but an --add-dir grant is present", () => {
    expect(
      agyRunCwd({ skipPermissions: true, addDirs: ["/a"] }),
    ).toBeUndefined();
  });

  it("pins a freshly-created, empty scratch directory when --skip-permissions is set with no --add-dir", () => {
    const cwd = agyRunCwd({ skipPermissions: true, addDirs: [] });
    expect(cwd).toBeDefined();
    expect(existsSync(cwd as string)).toBe(true);
    expect(readdirSync(cwd as string)).toEqual([]);
    rmSync(cwd as string, { recursive: true, force: true });
  });
});

describe("artifactPathFor", () => {
  it("defaults to .flow-tmp/delegate-<task>.md", () => {
    expect(artifactPathFor(parseArgs(["--prompt", "x"]) as Args)).toBe(
      ".flow-tmp/delegate-default.md",
    );
    expect(
      artifactPathFor(parseArgs(["--prompt", "x", "--task", "plan"]) as Args),
    ).toBe(".flow-tmp/delegate-plan.md");
  });

  it("honors an explicit --out", () => {
    expect(
      artifactPathFor(
        parseArgs(["--prompt", "x", "--out", "/tmp/r.md"]) as Args,
      ),
    ).toBe("/tmp/r.md");
  });
});

describe("classifyAgyOutcome", () => {
  it("classifies a json-mode print-timeout (exit 1, empty stderr, envelope error) as agy-timeout", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr: "",
        outcome: { status: "ERROR", error: "timeout waiting for response" },
      }),
    ).toBe("agy-timeout");
  });

  it("classifies a text-mode stderr timeout as agy-timeout", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr: "Error: timeout waiting for response",
        outcome: {},
      }),
    ).toBe("agy-timeout");
  });

  const SCHEMA_REJECTIONS = [
    'Error: invalid --json-schema: failed to read schema file "/x/schema.json": open /x/schema.json: no such file or directory',
    "Error: invalid --json-schema: schema is not valid JSON: unexpected end of JSON input",
  ];

  it.each(SCHEMA_REJECTIONS)(
    "classifies agy's flag rejection on stderr as agy-schema-rejected: %s",
    (msg) => {
      expect(
        classifyAgyOutcome({ exitCode: 1, stderr: msg, outcome: {} }),
      ).toBe("agy-schema-rejected");
    },
  );

  it.each(SCHEMA_REJECTIONS)(
    "classifies agy's flag rejection in the json envelope error as agy-schema-rejected: %s",
    (msg) => {
      expect(
        classifyAgyOutcome({
          exitCode: 1,
          stderr: "",
          outcome: { status: "ERROR", error: msg },
        }),
      ).toBe("agy-schema-rejected");
    },
  );

  it("keeps a timeout ahead of a schema rejection in the same text", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr:
          "Error: timeout waiting for response (invalid --json-schema: x)",
        outcome: {},
      }),
    ).toBe("agy-timeout");
  });

  it("classifies CANCELED (exit 0) as agy-canceled", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 0,
        stderr: "",
        outcome: { status: "CANCELED" },
      }),
    ).toBe("agy-canceled");
  });

  it("classifies a generic nonzero exit as agy-error", () => {
    expect(
      classifyAgyOutcome({ exitCode: 1, stderr: "boom", outcome: {} }),
    ).toBe("agy-error");
  });

  it("classifies exit 0 with SUCCESS status as ran", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 0,
        stderr: "",
        outcome: { status: "SUCCESS" },
      }),
    ).toBe("ran");
  });

  it("classifies exit 0 with an absent status as ran", () => {
    expect(classifyAgyOutcome({ exitCode: 0, stderr: "", outcome: {} })).toBe(
      "ran",
    );
  });

  it("checks timeout before auth so a widened auth regex can never shadow it", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr: "please sign in — timeout waiting for response",
        outcome: {},
      }),
    ).toBe("agy-timeout");
  });

  it("classifies exit 0 with a non-timeout ERROR status as agy-error (the status, not the exit code, is the signal)", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 0,
        stderr: "",
        outcome: { status: "ERROR", error: "quota exhausted" },
      }),
    ).toBe("agy-error");
  });

  it("classifies a json-mode envelope auth failure (empty stderr) as agy-not-authenticated", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr: "",
        outcome: { status: "ERROR", error: "authentication failed" },
      }),
    ).toBe("agy-not-authenticated");
  });

  const RETIRED_MODEL_TEXT =
    "error: invalid model selection: model Claude Opus 4.6 (Thinking) is not recognized as a known model or custom model in settings";

  it("classifies agy's retired-model stderr as agy-model-unavailable", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr: RETIRED_MODEL_TEXT,
        outcome: {},
      }),
    ).toBe("agy-model-unavailable");
  });

  it("classifies the retired-model text in the json envelope error field as agy-model-unavailable", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr: "",
        outcome: { status: "ERROR", error: RETIRED_MODEL_TEXT },
      }),
    ).toBe("agy-model-unavailable");
  });

  it("checks timeout before model-unavailable so a timeout signature still wins", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr: `${RETIRED_MODEL_TEXT}\nError: timeout waiting for response`,
        outcome: {},
      }),
    ).toBe("agy-timeout");
  });

  it("leaves an unrelated 'model ... not found' error as agy-error", () => {
    expect(
      classifyAgyOutcome({
        exitCode: 1,
        stderr: "error: model weights file not found",
        outcome: {},
      }),
    ).toBe("agy-error");
  });

  it("classifies an otherwise-clean run with an empty artifact as agy-empty-artifact, not ran (#627/#712)", () => {
    expect(
      classifyAgyOutcome({ exitCode: 0, stderr: "", outcome: {} }, false),
    ).toBe("agy-empty-artifact");
  });

  it("defaults artifactHasContent to true when omitted, so every pre-existing call site keeps classifying as ran", () => {
    expect(classifyAgyOutcome({ exitCode: 0, stderr: "", outcome: {} })).toBe(
      "ran",
    );
  });

  it("never reaches the empty-artifact check when an earlier failure signal already matched", () => {
    // exitCode 1 alone is enough to classify as agy-error, regardless of
    // artifactHasContent — the flag is consulted ONLY on the otherwise-ran
    // path.
    expect(
      classifyAgyOutcome({ exitCode: 1, stderr: "boom", outcome: {} }, false),
    ).toBe("agy-error");
  });
});

describe("readAgyJsonOutcome", () => {
  const deps = (readFile: (p: string) => string): Deps =>
    ({
      agyOnPath: () => true,
      runAgy: () => ({ exitCode: 0, stderr: "" }),
      readFile,
      fileExists: () => true,
      mkdirp: () => {},
      now: () => 0,
      writeOut: () => {},
      artifactHasContent: () => true,
      noteOutsideCall: () => {},
    }) as Deps;

  it("lifts status/error from a well-formed envelope", () => {
    const d = deps(() =>
      JSON.stringify({
        status: "ERROR",
        error: "timeout waiting for response",
      }),
    );
    expect(readAgyJsonOutcome(d, "/out.json")).toEqual<AgyJsonOutcome>({
      status: "ERROR",
      error: "timeout waiting for response",
    });
  });

  it("returns {} for an unreadable path", () => {
    const d: Deps = {
      agyOnPath: () => true,
      runAgy: () => ({ exitCode: 0, stderr: "" }),
      readFile: () => {
        throw new Error("ENOENT");
      },
      fileExists: () => true,
      mkdirp: () => {},
      now: () => 0,
      writeOut: () => {},
      artifactHasContent: () => true,
      noteOutsideCall: () => {},
    };
    expect(readAgyJsonOutcome(d, "/out.json")).toEqual({});
  });

  it("returns {} for unparseable JSON", () => {
    const d = deps(() => "not json");
    expect(readAgyJsonOutcome(d, "/out.json")).toEqual({});
  });

  it("returns {} for a non-object top level", () => {
    const d = deps(() => JSON.stringify([1, 2, 3]));
    expect(readAgyJsonOutcome(d, "/out.json")).toEqual({});
  });
});

describe("stderrTail", () => {
  it("returns '' for empty or whitespace-only input", () => {
    expect(stderrTail("")).toBe("");
    expect(stderrTail("   \n\t  ")).toBe("");
  });

  it("returns short text unchanged", () => {
    expect(stderrTail("boom")).toBe("boom");
  });

  it("caps at the default 2000 bytes, tail-most", () => {
    // Spaces every few chars keep this below the 32-char opaque-run
    // redaction threshold, so the cap is exercised in isolation.
    const long = Array.from({ length: 700 }, (_, i) => `w${i}`).join(" ");
    const withMarker = `${long} END`;
    const tail = stderrTail(withMarker);
    expect(tail.length).toBe(2000);
    expect(tail.endsWith("END")).toBe(true);
  });

  it("honors an explicit cap override", () => {
    const long = "w1 w2 w3 w4 w5 w6 END";
    expect(stderrTail(long, 10)).toBe(long.slice(long.length - 10));
  });

  it("redacts before capping", () => {
    expect(stderrTail("token: sk-abcdefghijklmnopqrstuvwxyz012345")).toContain(
      "[REDACTED]",
    );
  });
});

function makeDeps(overrides: Partial<Deps> = {}): Deps & {
  calls: {
    agy: Array<{ argv: string[]; outPath: string; cwd?: string }>;
    out: string[];
    mkdirp: string[];
  };
} {
  const calls = {
    agy: [] as Array<{ argv: string[]; outPath: string; cwd?: string }>,
    out: [] as string[],
    mkdirp: [] as string[],
  };
  return {
    agyOnPath: () => true,
    runAgy: (argv, outPath, cwd) => {
      calls.agy.push({ argv, outPath, cwd });
      return { exitCode: 0, stderr: "" };
    },
    readFile: (p) => `FILE_CONTENT_OF:${p}`,
    fileExists: () => true,
    mkdirp: (d) => {
      calls.mkdirp.push(d);
    },
    now: () => 0,
    writeOut: (line) => {
      calls.out.push(line);
    },
    artifactHasContent: () => true,
    noteOutsideCall: () => {},
    calls,
    ...overrides,
  };
}

const envelope = (deps: { calls: { out: string[] } }) =>
  JSON.parse(deps.calls.out[0] as string);

describe("run", () => {
  it("returns 2 (usage error) when no prompt source is given", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(run([], makeDeps())).toBe(2);
    errSpy.mockRestore();
  });

  it("returns 2 when --prompt-file does not exist", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      run(
        ["--prompt-file", "/nope.txt"],
        makeDeps({ fileExists: () => false }),
      ),
    ).toBe(2);
    errSpy.mockRestore();
  });

  it("gracefully skips (exit 0) without spawning when agy is not on PATH", () => {
    const deps = makeDeps({ agyOnPath: () => false });
    expect(run(["--prompt", "hi"], deps)).toBe(0);
    expect(envelope(deps)).toMatchObject({
      ran: false,
      skipReason: "agy-not-found",
    });
    expect(deps.calls.agy).toHaveLength(0);
  });

  describe("--json-schema pre-check", () => {
    const schemaArgs = ["--prompt", "hi", "--json-schema", "/s/schema.json"];

    it.each([
      ["a missing file", { fileExists: () => false }, "not found"],
      [
        "an unreadable file",
        {
          readFile: (): string => {
            throw new Error("EACCES");
          },
        },
        "cannot read",
      ],
      [
        "malformed JSON",
        { readFile: (): string => "{not json" },
        "not valid JSON",
      ],
    ] as const)(
      "skips with agy-schema-rejected (exit 0) without spawning agy for %s",
      (_name, overrides, cause) => {
        const deps = makeDeps(overrides);
        expect(run(schemaArgs, deps)).toBe(0);
        expect(envelope(deps)).toMatchObject({
          ran: false,
          skipReason: "agy-schema-rejected",
        });
        expect(envelope(deps).stderrTail).toContain("/s/schema.json");
        expect(envelope(deps).stderrTail).toContain(cause);
        expect(deps.calls.agy).toHaveLength(0);
      },
    );

    it("keeps a long real-world schema path readable in the stderr tail", () => {
      const longPath =
        "/Users/someone/code/me/flow-worktrees.noindex/flow-some-long-slug/.flow-tmp/scratch/gemini-lens/agent-output-gemini.json/schema.json";
      const deps = makeDeps({ fileExists: () => false });
      run(["--prompt", "hi", "--json-schema", longPath], deps);
      expect(envelope(deps).stderrTail).toContain(longPath);
    });

    it("still reaches agy when the schema file is valid JSON", () => {
      const deps = makeDeps({ readFile: () => '{"type":"object"}' });
      expect(run(schemaArgs, deps)).toBe(0);
      expect(deps.calls.agy).toHaveLength(1);
    });
  });

  it("pins runAgy's cwd to a scratch dir when --skip-permissions is passed with no --add-dir", () => {
    const deps = makeDeps();
    run(["--prompt", "hi", "--skip-permissions"], deps);
    expect(deps.calls.agy).toHaveLength(1);
    expect(deps.calls.agy[0]?.cwd).toBeDefined();
    expect(deps.calls.agy[0]?.cwd).not.toBe(process.cwd());
  });

  it("does not pin runAgy's cwd when --skip-permissions is passed WITH --add-dir", () => {
    const deps = makeDeps();
    run(
      ["--prompt", "hi", "--skip-permissions", "--add-dir", "/some/dir"],
      deps,
    );
    expect(deps.calls.agy).toHaveLength(1);
    expect(deps.calls.agy[0]?.cwd).toBeUndefined();
  });

  it("does not pin runAgy's cwd when --skip-permissions is absent", () => {
    const deps = makeDeps();
    run(["--prompt", "hi"], deps);
    expect(deps.calls.agy).toHaveLength(1);
    expect(deps.calls.agy[0]?.cwd).toBeUndefined();
  });

  it("gracefully skips with skipReason agy-error on a nonzero agy exit", () => {
    const deps = makeDeps({ runAgy: () => ({ exitCode: 1, stderr: "boom" }) });
    expect(run(["--prompt", "hi"], deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "agy-error",
      failureClass: "unknown",
      task: "default",
      model: null,
      durationMs: 0,
      exitCode: 1,
      stderrTail: "boom",
    });
  });

  it("records the elapsed time and the requested model on a dispatched failure", () => {
    let t = 1000;
    const deps = makeDeps({
      now: () => {
        const v = t;
        t += 2500;
        return v;
      },
      runAgy: () => ({
        exitCode: 0,
        stderr: "",
      }),
      readFile: () =>
        JSON.stringify({
          status: "ERROR",
          error: "Your previous response was blocked by content safety filters",
        }),
    });
    run(
      [
        "--prompt",
        "hi",
        "--output-format",
        "json",
        "--model",
        "Claude Opus 5.5 (High)",
      ],
      deps,
    );
    const env = envelope(deps);
    expect(env).toMatchObject({
      ran: false,
      skipReason: "agy-error",
      failureClass: "content-filtered",
      model: "Claude Opus 5.5 (High)",
    });
    expect(typeof env.durationMs).toBe("number");
    expect(env.durationMs).toBeGreaterThan(0);
  });

  it("maps a --print-timeout kill's stderr signature to agy-timeout, not agy-error", () => {
    const deps = makeDeps({
      runAgy: () => ({
        exitCode: 1,
        stderr: "Error: timeout waiting for response",
      }),
    });
    expect(run(["--prompt", "hi"], deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "agy-timeout",
      failureClass: "timeout",
      task: "default",
      model: null,
      durationMs: 0,
      exitCode: 1,
      stderrTail: "Error: timeout waiting for response",
    });
  });

  it("classifies the guard's deadline result (exit 124 + marker) as agy-timeout", () => {
    expect(
      classifyAgyOutcome({
        exitCode: GUARD_DEADLINE_EXIT,
        stderr: GUARD_DEADLINE_MARKER,
        outcome: {},
      }),
    ).toBe("agy-timeout");
    const deps = makeDeps({
      runAgy: () => ({
        exitCode: GUARD_DEADLINE_EXIT,
        stderr: GUARD_DEADLINE_MARKER,
      }),
    });
    expect(run(["--prompt", "hi"], deps)).toBe(0);
    expect(envelope(deps)).toMatchObject({
      ran: false,
      skipReason: "agy-timeout",
      failureClass: "timeout",
      exitCode: GUARD_DEADLINE_EXIT,
    });
  });

  it("passes the guard deadline (timeout + 30 s) to runAgy as the 4th argument", () => {
    const seen: Array<number | undefined> = [];
    const deps = makeDeps({
      runAgy: (_argv, _out, _cwd, deadlineMs) => {
        seen.push(deadlineMs);
        return { exitCode: 0, stderr: "" };
      },
    });
    run(["--prompt", "hi", "--timeout", "10m"], deps);
    expect(seen).toEqual([630_000]);
  });

  it("computes the deadline and the outer backstop", () => {
    expect(agyDeadlineMs("10m")).toBe(630_000);
    expect(agyDeadlineMs("not-a-duration")).toBe(330_000);
    expect(agyBackstopMs(agyDeadlineMs("9m"))).toBe(580_000);
  });

  it("rounds a fractional timeout to an integer deadline the guard accepts", () => {
    for (const t of ["1.33m", "4.4h", "1.1m", "2.5s"]) {
      expect(Number.isInteger(agyDeadlineMs(t))).toBe(true);
    }
    expect(agyDeadlineMs("1.33m")).toBe(79_800 + 30_000);
  });

  it("translateGuardResult throws the guard's stderr on a spawn failure (-> spawn-failed)", () => {
    const stderr = `${GUARD_SPAWN_FAILED_MARKER}: ENOENT\n`;
    expect(() =>
      translateGuardResult({
        exitCode: GUARD_SPAWN_FAILED_EXIT,
        stderr,
        exitedDueToTimeout: false,
      }),
    ).toThrow(GUARD_SPAWN_FAILED_MARKER);
  });

  it("translateGuardResult does not treat exit 127 without the marker as a spawn failure", () => {
    expect(
      translateGuardResult({
        exitCode: GUARD_SPAWN_FAILED_EXIT,
        stderr: "agy: not found\n",
        exitedDueToTimeout: false,
      }),
    ).toEqual({
      exitCode: GUARD_SPAWN_FAILED_EXIT,
      stderr: "agy: not found\n",
    });
  });

  it("translateGuardResult appends the deadline marker after a backstop kill", () => {
    const out = translateGuardResult({
      exitCode: null,
      stderr: "partial",
      exitedDueToTimeout: true,
    });
    expect(out.exitCode).toBe(1);
    expect(out.stderr).toBe(`partial\n${GUARD_DEADLINE_MARKER}\n`);
  });

  it("points AGY_GUARD_PATH at the real guard script", () => {
    expect(existsSync(AGY_GUARD_PATH)).toBe(true);
  });

  it("omits stderrTail entirely when agy's stderr is empty", () => {
    const deps = makeDeps({ runAgy: () => ({ exitCode: 1, stderr: "" }) });
    run(["--prompt", "hi"], deps);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "agy-error",
      failureClass: "unknown",
      task: "default",
      model: null,
      durationMs: 0,
      exitCode: 1,
    });
  });

  it("classifies a json-mode print-timeout (exit 1, empty stderr, envelope error) as agy-timeout", () => {
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 1, stderr: "" }),
      readFile: () =>
        JSON.stringify({
          status: "ERROR",
          error: "timeout waiting for response",
        }),
    });
    expect(run(["--prompt", "hi", "--output-format", "json"], deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "agy-timeout",
      failureClass: "timeout",
      task: "default",
      model: null,
      durationMs: 0,
      exitCode: 1,
      agyStatus: "ERROR",
      agyError: "timeout waiting for response",
    });
  });

  it("caps an oversized agyStatus the same way agyError/stderrTail are capped", () => {
    const longStatus = "unexpected status prose ".repeat(10);
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 1, stderr: "" }),
      readFile: () =>
        JSON.stringify({ status: longStatus, error: "quota exhausted" }),
    });
    run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(envelope(deps).agyStatus).toHaveLength(64);
  });

  it("does not consult the json envelope when --output-format is omitted (text-mode SUCCESS/absent status still ran:true)", () => {
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 0, stderr: "" }),
      readFile: () => JSON.stringify({ status: "SUCCESS" }),
    });
    const code = run(["--prompt", "hi"], deps);
    expect(code).toBe(0);
    expect(envelope(deps).ran).toBe(true);
  });

  it("maps a json-mode CANCELED status (exit 0) to agy-canceled", () => {
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 0, stderr: "" }),
      readFile: () => JSON.stringify({ status: "CANCELED" }),
    });
    expect(run(["--prompt", "hi", "--output-format", "json"], deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "agy-canceled",
      failureClass: "canceled",
      task: "default",
      model: null,
      durationMs: 0,
      exitCode: 0,
      agyStatus: "CANCELED",
    });
  });

  it("passes json-mode SUCCESS straight through to ran:true", () => {
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 0, stderr: "" }),
      readFile: () => JSON.stringify({ status: "SUCCESS" }),
    });
    const code = run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(code).toBe(0);
    expect(envelope(deps).ran).toBe(true);
  });

  it("redacts and caps agyError the same way as stderrTail", () => {
    // Spaces every few chars keep the padding below the 32-char opaque-run
    // redaction threshold (see the stderrTail cap test above), so only the
    // trailing api_key assignment is redacted.
    const padding = Array.from({ length: 700 }, (_, i) => `A${i}`).join(" ");
    const longSecret = `${padding} api_key=sk-abcdefghijklmnopqrstuvwxyz012345`;
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 1, stderr: "" }),
      readFile: () => JSON.stringify({ status: "ERROR", error: longSecret }),
    });
    run(["--prompt", "hi", "--output-format", "json"], deps);
    const env = envelope(deps);
    expect(env.agyError.length).toBeLessThanOrEqual(2000);
    expect(env.agyError).not.toContain("sk-abcdefghijklmnopqrstuvwxyz012345");
  });

  it("caps stderrTail at 2000 bytes, keeping the tail-most (not head-most) slice", () => {
    // Spaces every few chars keep this below the 32-char opaque-run
    // redaction threshold, so the cap is exercised in isolation.
    const head = Array.from({ length: 700 }, (_, i) => `A${i}`).join(" ");
    const long = `${head} TAIL-MARKER`;
    const deps = makeDeps({ runAgy: () => ({ exitCode: 1, stderr: long }) });
    run(["--prompt", "hi"], deps);
    const env = envelope(deps);
    expect(env.stderrTail.length).toBe(2000);
    expect(env.stderrTail.endsWith("TAIL-MARKER")).toBe(true);
    expect(env.stderrTail.startsWith("A0")).toBe(false);
  });

  it("redacts token-shaped substrings in stderrTail", () => {
    const deps = makeDeps({
      runAgy: () => ({
        exitCode: 1,
        stderr: "auth failed: api_key=sk-abcdefghijklmnopqrstuvwxyz012345",
      }),
    });
    run(["--prompt", "hi"], deps);
    expect(envelope(deps).stderrTail).not.toContain(
      "sk-abcdefghijklmnopqrstuvwxyz012345",
    );
    expect(envelope(deps).stderrTail).toContain("[REDACTED]");
  });

  it("keeps stdout a single JSON.parse-able line even when stderr carries newlines", () => {
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 1, stderr: "line one\nline two\nboom" }),
    });
    run(["--prompt", "hi"], deps);
    expect(deps.calls.out).toHaveLength(1);
    expect(() => JSON.parse(deps.calls.out[0] as string)).not.toThrow();
  });

  it("returns 2 (usage error) when reading --prompt-file throws (EACCES/EISDIR)", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = makeDeps({
      readFile: () => {
        throw new Error("EISDIR: illegal operation on a directory");
      },
    });
    expect(run(["--prompt-file", "/some/dir"], deps)).toBe(2);
    expect(deps.calls.agy).toHaveLength(0);
    errSpy.mockRestore();
  });

  it("returns 2 (usage error) when mkdirp on the output dir throws", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = makeDeps({
      mkdirp: () => {
        throw new Error("EACCES: permission denied, mkdir");
      },
    });
    expect(run(["--prompt", "hi", "--out", "/nope/out.md"], deps)).toBe(2);
    expect(deps.calls.agy).toHaveLength(0);
    errSpy.mockRestore();
  });

  it("gracefully skips (exit 0, spawn-failed) when runAgy throws a spawn failure", () => {
    const deps = makeDeps({
      runAgy: () => {
        throw new Error("spawn agy ENOMEM");
      },
    });
    expect(run(["--prompt", "hi"], deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "spawn-failed",
      failureClass: "spawn-failed",
      task: "default",
      stderrTail: "spawn agy ENOMEM",
    });
  });

  it("maps an auth-flavored agy failure to agy-not-authenticated", () => {
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 1, stderr: "Please log in" }),
    });
    run(["--prompt", "hi"], deps);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "agy-not-authenticated",
      failureClass: "auth",
      task: "default",
      model: null,
      durationMs: 0,
      exitCode: 1,
      stderrTail: "Please log in",
    });
  });

  it("classifies a clean exit with a 0-byte artifact as ran:false/agy-empty-artifact, not a silent ran:true (#627/#712)", () => {
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 0, stderr: "" }),
      artifactHasContent: () => false,
    });
    expect(run(["--prompt", "hi"], deps)).toBe(0);
    expect(envelope(deps)).toEqual({
      ran: false,
      skipReason: "agy-empty-artifact",
      failureClass: "empty-artifact",
      task: "default",
      model: null,
      durationMs: 0,
      exitCode: 0,
    });
  });

  it("classifies a whitespace-only artifact the same way as a genuinely empty one", () => {
    // A deps.artifactHasContent implementing the documented contract
    // (">=1 non-whitespace byte") against a whitespace-only artifact must
    // downgrade to agy-empty-artifact end-to-end, same as a 0-byte file.
    const whitespaceOnlyArtifact = "   \n\t  ";
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 0, stderr: "" }),
      readFile: () => whitespaceOnlyArtifact,
      artifactHasContent: () => whitespaceOnlyArtifact.trim().length > 0,
    });
    expect(run(["--prompt", "hi"], deps)).toBe(0);
    expect(envelope(deps).ran).toBe(false);
    expect(envelope(deps).skipReason).toBe("agy-empty-artifact");
  });

  it("never writes a delegate.call telemetry event to the real HOME (recordEvent resolves under vitest's sandbox $HOME)", () => {
    const sandboxHome = process.env.HOME as string;
    const telemetryPath = path.join(
      sandboxHome,
      ".flow",
      "telemetry",
      "events.jsonl",
    );
    try {
      const deps = makeDeps();
      run(["--prompt", "hi"], deps);
      // The sandbox HOME (set in vitest.setup.ts) is where a real
      // recordEvent call resolves its default logPath — confirming the
      // event landed there, not the developer's actual ~/.flow, is the
      // whole point of the sandbox swap.
      expect(existsSync(telemetryPath)).toBe(true);
      const lines = readFileSync(telemetryPath, "utf8")
        .split("\n")
        .filter((l) => l.length > 0);
      expect(lines.length).toBeGreaterThanOrEqual(1);
      const last = JSON.parse(lines[lines.length - 1] as string);
      expect(last.event).toBe("delegate.call");
    } finally {
      rmSync(path.join(sandboxHome, ".flow", "telemetry"), {
        recursive: true,
        force: true,
      });
    }
  });

  it("never stores stdout_tail on a successful run's telemetry event (no completion payloads)", () => {
    const sandboxHome = process.env.HOME as string;
    const telemetryPath = path.join(
      sandboxHome,
      ".flow",
      "telemetry",
      "events.jsonl",
    );
    try {
      const deps = makeDeps({ readFile: () => "some model completion text" });
      run(["--prompt", "hi"], deps);
      const lines = readFileSync(telemetryPath, "utf8")
        .split("\n")
        .filter((l) => l.length > 0);
      const last = JSON.parse(lines[lines.length - 1] as string);
      expect(last.attrs.ran).toBe(true);
      expect(last.attrs.stdout_tail).toBeUndefined();
    } finally {
      rmSync(path.join(sandboxHome, ".flow", "telemetry"), {
        recursive: true,
        force: true,
      });
    }
  });

  it("stores stdout_tail on a failing run's telemetry event when the artifact is small (diagnostic, not a completion)", () => {
    const sandboxHome = process.env.HOME as string;
    const telemetryPath = path.join(
      sandboxHome,
      ".flow",
      "telemetry",
      "events.jsonl",
    );
    try {
      const deps = makeDeps({
        runAgy: () => ({ exitCode: 1, stderr: "boom" }),
        readFile: () => "small diagnostic error text",
      });
      run(["--prompt", "hi"], deps);
      const lines = readFileSync(telemetryPath, "utf8")
        .split("\n")
        .filter((l) => l.length > 0);
      const last = JSON.parse(lines[lines.length - 1] as string);
      expect(last.attrs.ran).toBe(false);
      expect(last.attrs.stdout_tail).toBe("small diagnostic error text");
    } finally {
      rmSync(path.join(sandboxHome, ".flow", "telemetry"), {
        recursive: true,
        force: true,
      });
    }
  });

  it("omits stdout_tail on a failing run when the artifact is too large to plausibly be diagnostic text", () => {
    const sandboxHome = process.env.HOME as string;
    const telemetryPath = path.join(
      sandboxHome,
      ".flow",
      "telemetry",
      "events.jsonl",
    );
    try {
      const deps = makeDeps({
        runAgy: () => ({ exitCode: 1, stderr: "boom" }),
        readFile: () => "x".repeat(2001),
      });
      run(["--prompt", "hi"], deps);
      const lines = readFileSync(telemetryPath, "utf8")
        .split("\n")
        .filter((l) => l.length > 0);
      const last = JSON.parse(lines[lines.length - 1] as string);
      expect(last.attrs.ran).toBe(false);
      expect(last.attrs.stdout_tail).toBeUndefined();
    } finally {
      rmSync(path.join(sandboxHome, ".flow", "telemetry"), {
        recursive: true,
        force: true,
      });
    }
  });

  it("runs agy with the prompt LAST and reports ran:true on success", () => {
    const deps = makeDeps();
    expect(
      run(
        ["--prompt", "do research", "--model", "Gemini 3.1 Pro (High)"],
        deps,
      ),
    ).toBe(0);
    expect(envelope(deps)).toMatchObject({
      ran: true,
      exitCode: 0,
      model: "Gemini 3.1 Pro (High)",
      artifactPath: ".flow-tmp/delegate-default.md",
    });
    expect(deps.calls.agy).toHaveLength(1);
    const argv = deps.calls.agy[0]!.argv;
    expect((argv[argv.length - 1] as string).endsWith("do research")).toBe(
      true,
    );
    expect(deps.calls.mkdirp).toEqual([".flow-tmp"]);
  });

  it("reports model:null in the envelope when --model is omitted", () => {
    const deps = makeDeps();
    run(["--prompt", "hi"], deps);
    expect(envelope(deps).model).toBeNull();
  });

  it("reads --prompt-file and passes its content as the prompt", () => {
    const deps = makeDeps();
    run(["--prompt-file", "/p.txt"], deps);
    const argv = deps.calls.agy[0]!.argv;
    expect(
      (argv[argv.length - 1] as string).endsWith("FILE_CONTENT_OF:/p.txt"),
    ).toBe(true);
  });

  it("honors --out for both the envelope artifactPath and the agy redirect target", () => {
    const deps = makeDeps();
    run(["--prompt", "hi", "--out", "/tmp/out.md"], deps);
    expect(envelope(deps).artifactPath).toBe("/tmp/out.md");
    expect(deps.calls.agy[0]!.outPath).toBe("/tmp/out.md");
  });
});

describe("run — --output-format json envelope lift", () => {
  it("lifts durationSeconds and usage from the agy JSON artifact", () => {
    const deps = makeDeps({
      readFile: () =>
        JSON.stringify({
          duration_seconds: 12.5,
          usage: { input_tokens: 100, output_tokens: 20 },
        }),
    });
    run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(envelope(deps)).toMatchObject({
      ran: true,
      durationSeconds: 12.5,
      usage: { input_tokens: 100, output_tokens: 20 },
    });
  });

  it("leaves durationSeconds/usage absent and still reports ran:true on an unparseable artifact", () => {
    const deps = makeDeps({
      readFile: () => "not json at all",
    });
    const code = run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(code).toBe(0);
    const env = envelope(deps);
    expect(env.ran).toBe(true);
    expect(env.durationSeconds).toBeUndefined();
    expect(env.usage).toBeUndefined();
  });

  it("does not attempt an envelope lift when --output-format is omitted", () => {
    const deps = makeDeps();
    run(["--prompt", "hi"], deps);
    const env = envelope(deps);
    expect(env.durationSeconds).toBeUndefined();
    expect(env.usage).toBeUndefined();
  });
});

describe("run — deniedActions lift", () => {
  const DENIED_FIXTURE = readFileSync(
    path.join(__dirname, "fixtures", "agy", "denied-tools-envelope.json"),
    "utf8",
  );

  it("lifts deniedActions:['RunCommand'] from the archived fixture on the ran:true json path", () => {
    const deps = makeDeps({ readFile: () => DENIED_FIXTURE });
    const code = run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(code).toBe(0);
    expect(envelope(deps)).toMatchObject({
      ran: true,
      deniedActions: ["RunCommand"],
    });
  });

  it("lifts deniedActions on the non-ran path too (e.g. a CANCELED reproduction of the same denial)", () => {
    const deps = makeDeps({
      runAgy: () => ({ exitCode: 0, stderr: "" }),
      readFile: () =>
        JSON.stringify({
          status: "CANCELED",
          denied_actions: [{ action: "command", display_name: "RunCommand" }],
        }),
    });
    const code = run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(code).toBe(0);
    expect(envelope(deps)).toMatchObject({
      ran: false,
      skipReason: "agy-canceled",
      deniedActions: ["RunCommand"],
    });
  });

  it("omits deniedActions when denied_actions is absent from the artifact", () => {
    const deps = makeDeps({
      readFile: () => JSON.stringify({ status: "SUCCESS", response: "ok" }),
    });
    run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(envelope(deps).deniedActions).toBeUndefined();
  });

  it("omits deniedActions when denied_actions is null", () => {
    const deps = makeDeps({
      readFile: () =>
        JSON.stringify({ status: "SUCCESS", denied_actions: null }),
    });
    run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(envelope(deps).deniedActions).toBeUndefined();
  });

  it("omits deniedActions when denied_actions is an empty array", () => {
    const deps = makeDeps({
      readFile: () => JSON.stringify({ status: "SUCCESS", denied_actions: [] }),
    });
    run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(envelope(deps).deniedActions).toBeUndefined();
  });

  it("falls back to `action` when an entry lacks display_name", () => {
    const deps = makeDeps({
      readFile: () =>
        JSON.stringify({
          status: "SUCCESS",
          denied_actions: [{ action: "command" }],
        }),
    });
    run(["--prompt", "hi", "--output-format", "json"], deps);
    expect(envelope(deps).deniedActions).toEqual(["command"]);
  });
});

describe("run — --structured-fallback parse-validate-retry-once", () => {
  const SCHEMA_PATH = "/schema.json";
  const schemaText = JSON.stringify({
    required: ["ok"],
    properties: { ok: { type: "boolean" } },
  });

  it("reports structuredParse:'ok' with parseRetries:1 when the retry succeeds", () => {
    let artifactReads = 0;
    const deps = makeDeps({
      readFile: (p) => {
        if (p === SCHEMA_PATH) return schemaText;
        artifactReads++;
        return artifactReads === 1 ? "not json at all" : '{"ok":true}';
      },
    });
    const code = run(
      ["--prompt", "hi", "--structured-fallback", SCHEMA_PATH],
      deps,
    );
    expect(code).toBe(0);
    expect(envelope(deps)).toMatchObject({
      ran: true,
      structuredParse: "ok",
      parseRetries: 1,
    });
    // Initial call + exactly one retry.
    expect(deps.calls.agy).toHaveLength(2);
  });

  it("reports ran:true structuredParse:'failed' with parseRetries:1 when both parses fail", () => {
    const deps = makeDeps({
      readFile: (p) => (p === SCHEMA_PATH ? schemaText : "still not json"),
    });
    const code = run(
      ["--prompt", "hi", "--structured-fallback", SCHEMA_PATH],
      deps,
    );
    expect(code).toBe(0);
    expect(envelope(deps)).toMatchObject({
      ran: true,
      structuredParse: "failed",
      parseRetries: 1,
    });
    expect(deps.calls.agy).toHaveLength(2);
  });

  it("reports structuredParse:'ok' with parseRetries:0 when the first parse succeeds", () => {
    const deps = makeDeps({
      readFile: (p) => (p === SCHEMA_PATH ? schemaText : '{"ok":true}'),
    });
    run(["--prompt", "hi", "--structured-fallback", SCHEMA_PATH], deps);
    expect(envelope(deps)).toMatchObject({
      ran: true,
      structuredParse: "ok",
      parseRetries: 0,
    });
    expect(deps.calls.agy).toHaveLength(1);
  });

  it("inlines the schema into the prompt sent to agy, never as a --json-schema flag", () => {
    const deps = makeDeps({
      readFile: (p) => (p === SCHEMA_PATH ? schemaText : '{"ok":true}'),
    });
    run(["--prompt", "hi", "--structured-fallback", SCHEMA_PATH], deps);
    const argv = deps.calls.agy[0]!.argv;
    expect(argv).not.toContain("--json-schema");
    expect(argv[argv.length - 1]).toContain(schemaText.trim());
  });

  // Regression for the envelope-as-output bug: with --output-format json,
  // outPath holds the agy JSON envelope (`.response` / `.structured_output`),
  // not model prose. Before the fix, feeding the raw envelope to
  // parseStructured always failed validation, forcing a retry on every call.
  it("unwraps the agy envelope from the raw artifact in --output-format json mode", () => {
    const deps = makeDeps({
      readFile: (p) =>
        p === SCHEMA_PATH
          ? schemaText
          : JSON.stringify({ response: '{"ok":true}' }),
    });
    const code = run(
      [
        "--prompt",
        "hi",
        "--output-format",
        "json",
        "--structured-fallback",
        SCHEMA_PATH,
      ],
      deps,
    );
    expect(code).toBe(0);
    expect(envelope(deps)).toMatchObject({
      ran: true,
      structuredParse: "ok",
      parseRetries: 0,
    });
    expect(deps.calls.agy).toHaveLength(1);
  });

  it("prefers the envelope's structured_output over .response in json mode", () => {
    const deps = makeDeps({
      readFile: (p) =>
        p === SCHEMA_PATH
          ? schemaText
          : JSON.stringify({
              response: "not the structured payload",
              structured_output: { ok: true },
            }),
    });
    run(
      [
        "--prompt",
        "hi",
        "--output-format",
        "json",
        "--structured-fallback",
        SCHEMA_PATH,
      ],
      deps,
    );
    expect(envelope(deps)).toMatchObject({
      structuredParse: "ok",
      parseRetries: 0,
    });
  });
});

describe("run — outside-call notice hook", () => {
  const gone = () => ({
    exitCode: 1,
    stderr: "invalid model selection: 'X' is not recognized as a known model",
  });

  it("passes a failed call's task, model, skipReason and failureClass once", () => {
    const seen: unknown[] = [];
    const deps = makeDeps({
      runAgy: gone,
      noteOutsideCall: (c) => seen.push(c),
    });
    run(["--prompt", "hi", "--task", "plan-review", "--model", "m-1"], deps);
    expect(seen).toEqual([
      {
        task: "plan-review",
        model: "m-1",
        ran: false,
        skipReason: "agy-model-unavailable",
        failureClass: "model-unavailable",
      },
    ]);
  });

  it("passes the requested model even when the envelope carries none", () => {
    const seen: Array<{ model: string | null }> = [];
    const deps = makeDeps({
      agyOnPath: () => false,
      noteOutsideCall: (c) => seen.push(c),
    });
    run(["--prompt", "hi", "--model", "m-2"], deps);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.model).toBe("m-2");
  });

  it("passes ran:true for a success", () => {
    const seen: Array<{ ran: boolean }> = [];
    const deps = makeDeps({ noteOutsideCall: (c) => seen.push(c) });
    run(["--prompt", "hi", "--model", "m-1"], deps);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.ran).toBe(true);
  });

  it("leaves stdout and the exit code unchanged when the hook throws", () => {
    const quiet = makeDeps({ runAgy: gone });
    const loud = makeDeps({
      runAgy: gone,
      noteOutsideCall: () => {
        throw new Error("boom");
      },
    });
    const args = ["--prompt", "hi", "--model", "m-1"];
    expect(run(args, loud)).toBe(run(args, quiet));
    expect(loud.calls.out).toEqual(quiet.calls.out);
  });
});

// Real-subprocess spec for the graceful-skip-on-absent-agy path. Unlike the
// unit test above (which stubs `agyOnPath: () => false`), this spawns the built
// helper as an actual process so it exercises the un-injected `defaultAgyOnPath`
// (`which agy`) — the one seam the dependency injection never covers. Replaces
// the former manual Test Step #3.
describe("flow-delegate (subprocess, agy absent from PATH)", () => {
  const HELPER = path.resolve(__dirname, "flow-delegate.ts");
  // A PATH that contains `which`/`bun` (resolve bun absolutely below) but not
  // the dir holding `agy` on a dev machine (~/.local/bin), so `which agy`
  // misses and the helper takes the agy-not-found skip.
  const SKIP_PATH = "/usr/local/bin:/usr/bin:/bin";

  // Resolve bun absolutely from the inherited PATH; vitest itself runs on node.
  const bunPath =
    spawnSync("which", ["bun"], { encoding: "utf8" }).stdout.trim() || "bun";

  // Guard against the (unlikely) case where this machine has `agy` inside one
  // of SKIP_PATH's dirs — then the assertion below would be unsound, so skip.
  const agyInSkipPath =
    spawnSync("sh", ["-c", "which agy"], {
      encoding: "utf8",
      env: { ...process.env, PATH: SKIP_PATH },
    }).status === 0;

  it.skipIf(agyInSkipPath)(
    "exits 0 with {ran:false,skipReason:'agy-not-found'} when agy is off PATH",
    () => {
      const telemetryDir = path.join(
        process.env.HOME as string,
        ".flow",
        "telemetry",
      );
      rmSync(telemetryDir, { recursive: true, force: true });
      const r = spawnSync(bunPath, ["run", HELPER, "--prompt", "x"], {
        encoding: "utf8",
        env: { ...process.env, PATH: SKIP_PATH, FLOW_NOTIFY: "0" },
      });
      expect(r.status).toBe(0);
      expect(JSON.parse(r.stdout.trim())).toMatchObject({
        ran: false,
        skipReason: "agy-not-found",
      });
      const log = readFileSync(path.join(telemetryDir, "events.jsonl"), "utf8");
      expect(log).toContain('"skip_reason":"agy-not-found"');
    },
  );
});

// Committed single-chokepoint invariant: the safety preamble in
// buildAgyArgv is only load-bearing if there is exactly one prompt-bearing
// `agy` spawn site in bin/ to prefix. Modeled on the same
// readdirSync -> filter -> readFileSync -> content-predicate mechanism as
// bin/flow-pre-commit.test.ts's "guard: shipped bin/lib executable modules
// are tracked 100755" — deliberately NOT a `grep -r` shell-out. grep
// behaviour on NUL-bearing files (bin/flow-plan-review.ts and
// bin/flow-candidate-issues.test.ts both contain a deliberate raw NUL byte,
// see bin/flow-plan-review.ts's computeDecisionHash) is
// environment-dependent: a skip-binary grep (e.g. `ugrep`, or any grep
// invoked with `-I`) drops matches in those files silently, while BSD
// `grep -l` (verified: /usr/bin/grep, BSD grep 2.6.0-FreeBSD) DOES report
// them — binary classification there only suppresses the printed matching
// line, not the file-level match — and GNU grep can differ again. An
// invariant guard committed to CI must not depend on which grep happens to
// be on PATH. readFileSync(path, "utf8") decodes both files correctly (the
// NUL is valid UTF-8) regardless of environment.
describe("guard: exactly one prompt-bearing agy spawn site in bin/", () => {
  const binDir = __dirname;
  // bin/, bin/lib/, and bin/flow-pr-static-analysis/ are scanned — the real
  // shipped source dirs under bin/. bin/fixtures/ is deliberately EXCLUDED:
  // bin/fixtures/model-bench/*/src/ holds deliberately-fake .ts fixture
  // source that must never count toward this invariant.
  // .test.ts files are EXCLUDED from the scan — this file itself contains
  // the matched literal inside a string below, which would otherwise make
  // the count 2 and this guard permanently red.
  const scanDirs = [
    binDir,
    path.join(binDir, "lib"),
    path.join(binDir, "flow-pr-static-analysis"),
  ];
  const sourceFiles = scanDirs.flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .map((name) => path.relative(binDir, path.join(dir, name))),
  );
  // A regex, not an exact-string literal: it must match both the sync
  // `Bun.spawnSync(` and the async `Bun.spawn(` forms and tolerate
  // prettier-style whitespace/newline reflow inside the call. The agy
  // spawn is routed through the guard (bin/lib/agy-guard.ts), so the one
  // prompt-bearing site is now the call whose argv starts
  // `[process.execPath, AGY_GUARD_PATH`. The guard itself spawns
  // `command[0]` generically (no "agy" literal), so it never counts.
  // Promptless probes (flow-model-bench.ts's `["agy", "--version"]`,
  // flow-delegate.ts's `["which", "agy"]`) match neither pattern.
  const AGY_SPAWN_PATTERN =
    /Bun\.spawn(?:Sync)?\(\s*\[\s*process\.execPath\s*,\s*AGY_GUARD_PATH\b/;
  // The pre-guard shape: a bare prompt-bearing `agy` spawn that would
  // bypass both the guard and the single-site invariant.
  const UNGUARDED_AGY_SPAWN_PATTERN =
    /Bun\.spawn(?:Sync)?\(\s*\[\s*"agy"\s*,\s*\.\.\.\w+/;
  const promptBearingAgySpawnSites = sourceFiles.filter((name) =>
    AGY_SPAWN_PATTERN.test(readFileSync(path.join(binDir, name), "utf8")),
  );

  it("discovers a plausible non-zero number of bin/ source files to scan", () => {
    // Sanity check that the scan actually found files; a regex/path bug
    // that silently matched nothing would make the guard below vacuous.
    // Asserted per-directory, not just on the total. bin/flow-pr-static-analysis/
    // legitimately has only 4 source files (cli.ts, lenses.ts, parsers.ts,
    // types.ts), so it gets its own low-but-nonzero threshold rather than
    // the blanket >20 the other two dirs can clear — a blanket >20 would be
    // wrong for it, but asserting nothing at all would let a scan that
    // silently matches zero files there go unnoticed.
    expect(
      sourceFiles.filter((f) => !f.includes(path.sep)).length,
    ).toBeGreaterThan(20);
    expect(
      sourceFiles.filter((f) => f.startsWith(`lib${path.sep}`)).length,
    ).toBeGreaterThan(20);
    expect(
      sourceFiles.filter((f) =>
        f.startsWith(`flow-pr-static-analysis${path.sep}`),
      ).length,
    ).toBeGreaterThanOrEqual(4);
  });

  it("matches the guarded prompt-bearing agy spawn pattern exactly once, in flow-delegate.ts", () => {
    expect(promptBearingAgySpawnSites).toEqual(["flow-delegate.ts"]);
  });

  it("has no unguarded prompt-bearing agy spawn anywhere in bin/", () => {
    const unguarded = sourceFiles.filter((name) =>
      UNGUARDED_AGY_SPAWN_PATTERN.test(
        readFileSync(path.join(binDir, name), "utf8"),
      ),
    );
    expect(unguarded).toEqual([]);
  });
});
