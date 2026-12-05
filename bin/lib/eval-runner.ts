/**
 * Availability probes, child argv/env builders, prompt rendering, and the
 * single-run child-process driver for `flow-eval`. `node:child_process`
 * only — NEVER `Bun.spawn`, which is undefined under vitest's Node-hosted
 * process. Mirrors `bin/flow-plugin-contract-lint.ts`'s
 * `commandOnPath`/`runClaude` availability discipline, minus the `HOME`
 * override: an eval child deliberately stays authenticated against the
 * maintainer's real account (see `buildChildEnv` below) rather than
 * running under an isolated `HOME`, since the point of the harness is to
 * exercise a session the way a real launched pipeline would.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { spawn as spawnAsync, spawnSync } from "node:child_process";
import type { ResolvedScenario } from "./eval-suite";
import type { MaterializedFixture } from "./eval-fixture";
import {
  assistantText,
  parseStream,
  type ResultEnvelope,
  type StreamEvent,
} from "./eval-transcript";
import { pluginBinPath, pluginDirArgs } from "./plugin-root";
import { localBinDir } from "./paths";
import { statePath } from "./state";
import { checkpointBodyPath } from "./checkpoint-freshness";
import type { Arm } from "./eval-report";
import {
  resumeSeedFor,
  terminalCarryOver,
  terminalContinueSeed,
} from "../flow-session-start-hook";
import { FIXED_DENY_LIST } from "./claude-headless";

export type ClaudeAvailability =
  | { ok: true; version: string }
  | {
      ok: false;
      reason:
        | "claude-not-on-path"
        | "claude-not-authenticated"
        | "flow-not-installed"
        | "flow-agents-missing";
      notice: string;
    };

function defaultRun(argv: string[]): { exitCode: number; stdout: string } {
  const result = spawnSync(argv[0], argv.slice(1), { encoding: "utf8" });
  return { exitCode: result.status ?? -1, stdout: result.stdout ?? "" };
}

export function probeClaude(
  claudeBin: string,
  run: (argv: string[]) => { exitCode: number; stdout: string } = defaultRun,
): ClaudeAvailability {
  const versionResult = run([claudeBin, "--version"]);
  if (versionResult.exitCode !== 0) {
    // Deliberately NOT parameterized by `claudeBin` — the one-line skip
    // notice contract (coder-instructions / the flow-eval acceptance
    // check) greps for the literal "claude is not on PATH" regardless of
    // which --claude-bin value was tried.
    return {
      ok: false,
      reason: "claude-not-on-path",
      notice: "claude is not on PATH",
    };
  }
  const version =
    versionResult.stdout.trim().split(/\s+/)[0] ?? versionResult.stdout.trim();

  const authResult = run([claudeBin, "auth", "status", "--json"]);
  let loggedIn = false;
  try {
    const parsed = JSON.parse(authResult.stdout);
    loggedIn = parsed?.loggedIn === true;
  } catch {
    loggedIn = false;
  }
  if (!loggedIn) {
    return {
      ok: false,
      reason: "claude-not-authenticated",
      notice:
        "claude is not authenticated (run `claude auth login` or `claude auth status`)",
    };
  }
  return { ok: true, version };
}

function defaultExists(p: string): boolean {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Free precondition check — the child needs the global agent definitions
 * flow install materializes at `~/.flow/claude-home/.claude/skills/flow-module-core/agents/`,
 * which `bin/skill-md-lint.test.ts`'s agent-presence probes read from this
 * exact path. Also checks that every agent definition the tree under
 * evaluation ships (`treeAgentFiles`, the `.md` names in `agents/core/`) is
 * present in the installed set — presence only, so an edited existing
 * definition is not detected.
 */
export function probeFlowInstall(
  exists: (p: string) => boolean = defaultExists,
  home: string = os.homedir(),
  treeAgentFiles: readonly string[] = [],
): ClaudeAvailability {
  const agentsDir = path.join(
    home,
    ".flow",
    "claude-home",
    ".claude",
    "skills",
    "flow-module-core",
    "agents",
  );
  if (!exists(agentsDir)) {
    return {
      ok: false,
      reason: "flow-not-installed",
      notice: "flow is not installed (run `flow install` first)",
    };
  }
  const missing = treeAgentFiles.filter(
    (f) => !exists(path.join(agentsDir, f)),
  );
  if (missing.length > 0) {
    return {
      ok: false,
      reason: "flow-agents-missing",
      notice: `installed flow is missing ${missing.length} agent definition(s) this tree ships: ${missing.join(", ")} — run \`flow install --upgrade\`; if a definition is new on this branch, \`flow install --upgrade --source <this checkout>\` points your global flow install at this checkout until you re-run \`flow install --upgrade\` from your main checkout`,
    };
  }
  return { ok: true, version: "" };
}

export function renderPrompt(
  scenario: ResolvedScenario,
  fixture: MaterializedFixture,
  readFile: (p: string) => string,
): string {
  const blocks: string[] = [];
  for (const rel of scenario.preload ?? []) {
    const content = readFile(path.join(scenario.dir, rel));
    blocks.push(
      `<eval-context name="${path.basename(rel)}">\n${content}\n</eval-context>`,
    );
  }

  let seedPrefix = "";
  if (scenario.promptSeed === "resume") {
    seedPrefix = resumeSeedFor(fixture.slug, "feature") + "\n\n";
  } else if (scenario.promptSeed === "terminal") {
    const rawState = readFile(statePath(fixture.slug, fixture.stateDir));
    const state = JSON.parse(rawState) as {
      phase: string;
      repo: string;
      worktree?: string;
      pr?: number;
    };
    let body = "";
    try {
      body = readFile(checkpointBodyPath(fixture.slug, fixture.stateDir));
    } catch {
      body = "";
    }
    seedPrefix =
      terminalCarryOver(fixture.slug, state.phase, "feature", body) +
      "\n\n" +
      terminalContinueSeed(fixture.slug, state.phase, "feature", {
        repo: state.repo,
        worktree: state.worktree,
        pr: state.pr,
      }) +
      "\n\n";
  }

  const promptBody = readFile(path.join(scenario.dir, scenario.prompt)).replace(
    /\$REPO\b/g,
    fixture.repoDir,
  );

  return [...blocks, seedPrefix + promptBody]
    .filter((s) => s.length > 0)
    .join("\n\n");
}

export function buildChildArgv(
  scenario: ResolvedScenario,
  fixture: MaterializedFixture,
  opts: {
    claudeBin: string;
    sessionId: string;
    prompt: string;
    resultSchema?: unknown;
    model?: string;
    effort?: string;
    autocompact?: string;
    keepSessions?: boolean;
    /** `"with"` (default) is byte-identical to today's argv. `"without"`
     * omits every `--plugin-dir` and points `--add-dir` at the fixture's
     * plugin-free `bareClaudeHome` instead of `claudeHome` — see
     * `eval-fixture.ts`'s `bareClaudeHome` doc comment. Omitting only
     * `--plugin-dir` does NOT ablate: `coreRoot` is materialized INSIDE
     * `claudeHome`, so a plugin-bearing `--add-dir` would still make
     * every flow skill discoverable via the skills-dir path. */
    arm?: Arm;
  },
): string[] {
  const arm = opts.arm ?? "with";
  return [
    opts.claudeBin,
    "-p",
    opts.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--add-dir",
    arm === "without" ? fixture.bareClaudeHome : fixture.claudeHome,
    ...(arm === "without" ? [] : pluginDirArgs(fixture.pluginRoots)),
    "--setting-sources",
    "project",
    // User-scope MCP servers (registered in the maintainer's ~/.claude.json)
    // are unreachable under `--setting-sources project`, and a project
    // `.mcp.json` needs interactive approval the unattended child can never
    // give — `--mcp-config`/`--strict-mcp-config` is the only channel that
    // reaches them. Present only when the scenario declared `mcpServers`
    // (see `eval-fixture.ts`'s `mcpConfigPath`).
    ...(fixture.mcpConfigPath
      ? ["--mcp-config", fixture.mcpConfigPath, "--strict-mcp-config"]
      : []),
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--allowedTools",
    scenario.allowedTools.join(","),
    // The child runs as an unattended agent under `--permission-mode
    // dontAsk`, with the maintainer's real account, real HOME, and real
    // node_modules (see `linkNodeModules` in eval-fixture.ts). This
    // fixed deny-list bounds that blast radius against the highest-harm
    // shell actions regardless of what any single scenario's
    // `allowedTools` grants — it is not a substitute for a tight
    // `allowedTools` list, which each scenario still owns.
    //
    // `--disallowedTools` (this fixed deny-list) and `--permission-prompts
    // none` (above) are two INDEPENDENT floors, not a single control: the
    // deny-list blocks specific highest-harm argv shapes outright
    // regardless of who would answer a prompt, while `--permission-prompts
    // none` closes off every OTHER tool call that would otherwise pause
    // for an answer nobody is present to give in this unattended child —
    // removing either one leaves the other's gap uncovered.
    "--disallowedTools",
    FIXED_DENY_LIST,
    "--max-budget-usd",
    String(scenario.maxBudgetUsd),
    "--session-id",
    opts.sessionId,
    ...(opts.keepSessions ? [] : ["--no-session-persistence"]),
    ...(opts.resultSchema
      ? ["--json-schema", JSON.stringify(opts.resultSchema)]
      : []),
    ...(opts.model ? ["--model", opts.model] : []),
    ...(opts.effort ? ["--effort", opts.effort] : []),
    ...(opts.autocompact ? ["--autocompact", opts.autocompact] : []),
  ];
}

/**
 * A stable digest of the composed child argv's SHAPE, never its content:
 * flag names, plus the fixed values of `--permission-mode`,
 * `--permission-prompts`, `--setting-sources`, `--allowedTools`,
 * `--disallowedTools`, and a `--plugin-dir` COUNT (never the paths
 * themselves). The prompt, session id, and every fixture path are
 * deliberately excluded — those differ on every single run, and folding
 * them in would make the digest unique per run instead of per shape,
 * defeating its one job: letting `compareReports` warn when two reports
 * were produced by argv-shape-different children (e.g. one predates a
 * `--permission-prompts` addition) rather than just different trees.
 *
 * `--mcp-config <path>` falls out of this exclusion for free: the loop
 * below only ever pushes a token that starts with `-`, so the per-run
 * `mcpConfigPath` value (never dash-prefixed) is skipped as an ordinary
 * flag value like `--session-id`'s or `--model`'s, with no special-case
 * needed. `--strict-mcp-config` (a bare boolean flag, no value) IS
 * digested via that same generic push — its presence/absence is a real
 * shape difference (MCP-declaring vs non-declaring suites), same
 * treatment as `--model`/`--effort`'s presence.
 */
const DIGESTED_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--permission-mode",
  "--permission-prompts",
  "--setting-sources",
  "--allowedTools",
  "--disallowedTools",
]);

export function childArgvDigest(argv: readonly string[]): string {
  const parts: string[] = [];
  let pluginDirCount = 0;
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--plugin-dir") {
      pluginDirCount++;
      i++; // skip its path value — never hashed
      continue;
    }
    if (!tok.startsWith("-")) continue; // a flag's VALUE, not a flag itself
    if (DIGESTED_VALUE_FLAGS.has(tok)) {
      parts.push(`${tok}=${argv[i + 1] ?? ""}`);
      i++;
      continue;
    }
    parts.push(tok);
  }
  parts.push(`--plugin-dir*${pluginDirCount}`);
  const canonical = [...parts].sort().join("|");
  return crypto
    .createHash("sha256")
    .update(canonical)
    .digest("hex")
    .slice(0, 16);
}

const ENV_STRIP = [
  "FLOW_SLUG",
  "TMUX_PANE",
  "CLAUDECODE",
  "FLOW_NOTIFY",
] as const;

export function buildChildEnv(
  scenario: ResolvedScenario,
  fixture: MaterializedFixture,
  base: NodeJS.ProcessEnv,
  arm: Arm = "with",
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if ((ENV_STRIP as readonly string[]).includes(k)) continue;
    env[k] = v;
  }
  env.FLOW_PIPELINE = "1";
  env.FLOW_EVAL_FIXTURE = fixture.repoDir;
  // `flow-module-status --skill-path` resolves skill files from here, so the
  // child reads the checkout under evaluation, not the maintainer's install.
  if (arm !== "without") {
    env.FLOW_CLAUDE_HOME_SKILLS_DIR = path.join(
      fixture.claudeHome,
      ".claude",
      "skills",
    );
  }
  if (scenario.env?.flowSlug) {
    env.FLOW_SLUG = fixture.slug;
  }
  // Prepend (not append) the fixture's own plugin bin/ ahead of the
  // inherited PATH: the eval child must resolve flow helpers from the
  // checkout under evaluation, not fall through to whatever `~/.local/bin`
  // symlinks the maintainer's shell already has on PATH. `withPluginPath`
  // (append-only) is the right shape for a live flow session's own PATH
  // extension elsewhere; a hermetic eval child needs the opposite order.
  // The `"without"` arm drops the plugin-bin segment AND strips
  // `localBinDir()` (`~/.local/bin`) from the inherited PATH — `flow
  // install` symlinks every flow helper there (`bin/lib/paths.ts`), and
  // `runVerb` gates the eval run on a completed `flow install`
  // (`probeFlowInstall`), so that directory is on the maintainer's PATH on
  // any host that can run this harness. Without stripping it, the bare arm
  // would still resolve `flow-state-update`, `flow-pre-commit`, etc. via
  // the inherited PATH even with no `--plugin-dir` loaded and the
  // fixture's own plugin bin/ segment dropped — only two of the three
  // discovery surfaces would actually be ablated.
  // `fixture.shimDir` stays in PATH either way: the `gh` shim is scenario
  // infrastructure (mocking a real external tool), not flow scaffold.
  const pluginBin = arm === "without" ? "" : pluginBinPath(fixture.pluginRoots);
  const inheritedPath =
    arm === "without"
      ? (base.PATH ?? "")
          .split(path.delimiter)
          .filter((seg) => seg !== localBinDir())
          .join(path.delimiter)
      : (base.PATH ?? "");
  env.PATH = [fixture.shimDir, pluginBin, inheritedPath]
    .filter((seg) => seg.length > 0)
    .join(":");
  return env;
}

export type SpawnFn = (
  argv: string[],
  env: Record<string, string>,
  cwd: string,
  onStdout: (chunk: string) => void,
  onStderr?: (chunk: string) => void,
) => { exited: Promise<number>; kill: () => void };

// A child that never has its stderr pipe drained blocks writing to it once
// the OS pipe buffer fills, and stays blocked until `timeoutSec` kills it —
// so stderr is always drained here, even when the caller doesn't pass
// `onStderr` (the events still fire; the drain just has nowhere else to go).
const SIGKILL_GRACE_MS = 5_000;

const defaultSpawn: SpawnFn = (argv, env, cwd, onStdout, onStderr) => {
  const child = spawnAsync(argv[0], argv.slice(1), {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => onStdout(chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => onStderr?.(chunk.toString()));
  const exited = new Promise<number>((resolve) => {
    child.on("close", (code) => resolve(code ?? -1));
    child.on("error", () => resolve(-1));
  });
  return {
    exited,
    kill: () => {
      child.kill("SIGTERM");
      const escalate = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
      }, SIGKILL_GRACE_MS);
      escalate.unref();
    },
  };
};

export type RunOutcome = {
  exitCode: number;
  timedOut: boolean;
  streamPath: string;
  assistantTextPath: string;
  events: StreamEvent[];
  result: ResultEnvelope | null;
  error?: string;
  /** `childArgvDigest(argv)` for THIS run's composed argv — threaded up so
   * `runSuite` can stamp `EvalReport.runner.childArgvDigest` without
   * recomputing the argv shape itself. */
  childArgvDigest: string;
};

/** Resolves a bare binary name to its absolute PATH location. Returns the
 * input unchanged when it is already absolute, or when the lookup fails
 * (the caller then gets the same bare-name-spawn behaviour as before this
 * function existed, rather than a hard failure here). `node:child_process`
 * spawnSync, not `Bun.which` — this module must also run correctly inside
 * `npm run test`'s Node-hosted vitest process, where the global `Bun`
 * object does not exist (see this file's top-of-file doc comment). */
export function resolveClaudeBinPath(claudeBin: string): string {
  if (path.isAbsolute(claudeBin)) return claudeBin;
  // The name is passed as a positional arg, never interpolated into the
  // script text — `--claude-bin` is maintainer-supplied, but a value
  // carrying shell metacharacters must not reach `sh -c` as code.
  const result = spawnSync("sh", ["-c", 'command -v "$1"', "sh", claudeBin], {
    encoding: "utf8",
  });
  const resolved = result.stdout?.trim();
  return result.status === 0 && resolved ? resolved : claudeBin;
}

export async function runScenarioOnce(
  scenario: ResolvedScenario,
  fixture: MaterializedFixture,
  opts: {
    claudeBin: string;
    outDir: string;
    sessionId: string;
    resultSchema?: unknown;
    model?: string;
    effort?: string;
    autocompact?: string;
    keepSessions?: boolean;
    spawn?: SpawnFn;
    readFile?: (p: string) => string;
    /** `"with"` (default) is byte-identical to today's argv/env. See
     * `buildChildArgv`/`buildChildEnv`'s own `arm` doc comments. */
    arm?: Arm;
  },
): Promise<RunOutcome> {
  const readFile = opts.readFile ?? ((p: string) => fs.readFileSync(p, "utf8"));
  const spawn = opts.spawn ?? defaultSpawn;

  fs.mkdirSync(opts.outDir, { recursive: true });
  const prompt = renderPrompt(scenario, fixture, readFile);
  fs.writeFileSync(path.join(opts.outDir, "prompt.txt"), prompt);

  // The "without" arm strips `localBinDir()` (`~/.local/bin`) from PATH
  // below (buildChildEnv) to ablate flow helper discovery — but `claude`
  // itself also lives in `~/.local/bin` on a typical install. A bare
  // `"claude"` argv[0] would silently fail to spawn (ENOENT/exit 127)
  // under that stripped PATH, so resolve it to an absolute path once,
  // here, before composing argv — never inside buildChildArgv itself.
  const resolvedClaudeBin = resolveClaudeBinPath(opts.claudeBin);

  const argv = buildChildArgv(scenario, fixture, {
    claudeBin: resolvedClaudeBin,
    sessionId: opts.sessionId,
    prompt,
    resultSchema: opts.resultSchema,
    model: opts.model,
    effort: opts.effort,
    autocompact: opts.autocompact,
    keepSessions: opts.keepSessions,
    arm: opts.arm,
  });
  const env = buildChildEnv(scenario, fixture, process.env, opts.arm ?? "with");
  const digest = childArgvDigest(argv);

  let out = "";
  let stderrOut = "";
  const child = spawn(
    argv,
    env,
    fixture.repoDir,
    (chunk) => {
      out += chunk;
    },
    (chunk) => {
      stderrOut += chunk;
    },
  );

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, scenario.timeoutSec * 1000);
  const exitCode = await child.exited;
  clearTimeout(timer);

  const streamPath = path.join(opts.outDir, "stream.jsonl");
  fs.writeFileSync(streamPath, out);
  if (stderrOut) {
    fs.writeFileSync(path.join(opts.outDir, "stderr.txt"), stderrOut);
  }

  const { events, result } = parseStream(out);
  const assistantTextPath = path.join(opts.outDir, "assistant-text.txt");
  fs.writeFileSync(assistantTextPath, assistantText(events));
  // A child that dies before emitting any result event (e.g. spawn failed
  // to resolve the binary, or was killed mid-stream) yields `result ===
  // null` here. Left undistinguished from a legitimate run, that reads as
  // "no error" to callers, which is how an empty bare-arm transcript could
  // get folded into an ablation baseline as though it were a real score.
  // The already-classified timeout path is excluded — callers handle
  // `timedOut` separately.
  const error = result?.is_error
    ? (result.subtype ?? "error")
    : !result && !timedOut
      ? `no-result-event${exitCode !== 0 ? ` (exit ${exitCode})` : ""}`
      : undefined;

  return {
    exitCode,
    timedOut,
    streamPath,
    assistantTextPath,
    events,
    result,
    childArgvDigest: digest,
    ...(error ? { error } : {}),
  };
}
