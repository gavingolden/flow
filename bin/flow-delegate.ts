#!/usr/bin/env bun
/**
 * Delegate a single prompt to a headless Antigravity (`agy`) session
 * running on the user's Google AI Ultra subscription quota, capturing the
 * model's stdout as an artifact file.
 *
 * Purpose: cost-arbitrage. Offload research / heavy reasoning to the
 * user's idle Ultra quota instead of burning Claude subscription credits.
 * The helper is OPTIONAL and opportunistic — when `agy` is absent, logged
 * out, or errors, it exits 0 with `{ran:false,skipReason}` so a caller can
 * fall back to an in-process Claude path rather than failing the pipeline.
 * Same "exit 2 = bad args, every runtime failure is a quiet exit-0 skip"
 * split as `flow-notify` / `flow-ui-validate`, and the same optional-tool
 * `skipReason` shape as `flow-pre-commit`.
 *
 * Verified agy contract (agy 1.1.10/1.1.11, verified 2026-08-07/2026-08-09):
 * - Reliable headless invocation is `agy <flags> -p "<prompt>"` with the
 *   prompt as the FINAL token. A flag placed after `-p` is swallowed into
 *   the positional prompt, so buildAgyArgv appends the prompt last and a
 *   unit test guards that invariant.
 * - `--sandbox` (terminal restrictions) is always passed. In `-p` mode agy
 *   may block on a tool-permission prompt; `--skip-permissions` adds agy's
 *   `--dangerously-skip-permissions` for non-interactive tool-using runs.
 *   It is opt-in, not default: four callers pass `--add-dir <worktree>`, so
 *   an auto-approving run CAN reach the worktree — the grant stays opt-in
 *   and is used by the research fan-out entries only (flow-research-run's
 *   gather/refute manifest entries), which pass no `--add-dir`, so the
 *   default path stays the empirically-verified `--sandbox`-only invocation
 *   for every other caller. Passing no `--add-dir` is NOT by itself "no
 *   directory is granted": the child process still inherits whatever `cwd`
 *   it is spawned with. `agyRunCwd` closes that gap — when
 *   `--skip-permissions` is set and no `--add-dir` was passed, the run is
 *   spawned with `cwd` pinned to a freshly-created empty scratch directory,
 *   so the auto-approving child has nothing reachable on disk beyond it.
 * - agy's stdout is redirected to a real FILE (never a pipe — a non-TTY
 *   pipe can silently drop agy's output) and the file is the artifact.
 *   stdin is closed; agy needs no TTY on stdin.
 * - agy forks helper processes that can outlive it (13 of 14 orphans found
 *   2026-10-19 were helpers left spinning after agy's main process exited),
 *   so every run goes through a guard (bin/lib/agy-guard.ts) that flow-delegate
 *   starts in its own session, outside the caller's process group. The guard
 *   runs agy in a second group and stops that whole group on every exit path.
 * - `--print-timeout <godur>` bounds the run and backstops the case where a
 *   logged-out agy blocks instead of failing fast.
 * - No `--model` is passed unless requested, deferring to the user's agy
 *   session default; hardcoding a variant string would rot on the next agy
 *   rename and silently force every run to skip. Research callers should
 *   pass `--model "<agy model id>"` (a display name also works but breaks
 *   on a vendor rename) for Gemini diversity + arbitrage.
 * - Every prompt is prefixed, UNCONDITIONALLY, with AGY_SAFETY_PREAMBLE at
 *   the single buildAgyArgv chokepoint (withSafetyPreamble). The prompt is
 *   the only viable delivery vehicle for this: there is no global
 *   ~/.claude/CLAUDE.md agy honors, no agy-side GEMINI.md either (checked
 *   ~/.gemini/GEMINI.md, ~/.gemini/antigravity-cli/GEMINI.md, and
 *   ~/GEMINI.md — all absent), and agy loads a GEMINI.md ONLY from an
 *   `--add-dir` directory, never from the process CWD — so this single
 *   prompt-bearing spawn site is the only place that reaches every caller.
 * - Step-0 negative result (2026-08-09, agy 1.1.11): a controlled A/B
 *   issued the same mutating request twice, identical except for
 *   `--mode plan` on one arm, using `git clone` — the one mutating verb in
 *   the permissions.allow ∩ unsandboxed(...) intersection, so neither arm
 *   tripped an earlier permission backstop. BOTH arms executed the clone
 *   and the target directory landed on disk. Outcome: CONCLUSIVE-DOES-NOT-
 *   BLOCK — `--mode plan` provides no enforcement, so it is NOT passed.
 *
 * Usage:
 *   flow-delegate (--prompt "<text>" | --prompt-file <path>)
 *                 [--model "<variant>"] [--timeout <godur>] [--skip-permissions]
 *                 [--add-dir <dir>]... [--out <path>] [--task <name>]
 *
 *   A prompt whose text literally begins with `--` (a CLI flag, a `---` YAML
 *   fence, a diff hunk header) is rejected by the missing-value guard; pass it
 *   via `--prompt-file` instead. Mirrors the `flow-notify` precedent.
 *
 * stdout is always a one-line JSON envelope:
 *   success: {"ran":true,"task":..,"model":..,"artifactPath":..,"exitCode":0,"durationMs":..}
 *   skip:    {"ran":false,"skipReason":"agy-not-found"|"agy-not-authenticated"|"agy-model-unavailable"|"agy-schema-rejected"|"agy-timeout"|"agy-canceled"|"agy-error"|"agy-empty-artifact"|"spawn-failed",..}
 *            (every skip envelope from a dispatched agy call also carries
 *            `durationMs` and `model` (null when no --model was passed) so
 *            telemetry can attribute a failure to a model and a latency —
 *            pre-dispatch skips (agy-not-found, agy-schema-rejected,
 *            spawn-failed) carry neither —
 *            and may also carry
 *            `exitCode`, a redacted <=2000-byte `stderrTail` (tail-most, when
 *            agy's stderr was non-empty), `agyStatus` (the json-mode
 *            envelope's `status` field), and `agyError` (its `error` field,
 *            through the same redact+cap helper as `stderrTail`) — all
 *            omit-when-absent. Every `ran:false` envelope also carries a
 *            typed `failureClass` — see `bin/lib/agy-failure-class.ts` —
 *            splitting the "quota exhausted" / "rate limited" causes out of
 *            the generic buckets above. Best-effort, never-throwing
 *            telemetry is recorded for every call at the `emit()`
 *            chokepoint — see `bin/lib/telemetry.ts`'s `delegate.call`
 *            event; it never affects this stdout envelope or the exit code)
 *
 * Exit codes:
 *   0 — delegated successfully, OR a quiet graceful skip (agy missing /
 *       logged out / errored, or a missing/malformed --json-schema file —
 *       `agy-schema-rejected`, checked before agy is spawned). Callers branch
 *       on the `ran` field.
 *   2 — usage error (no/both prompt sources, unknown flag, missing value,
 *       unreadable --prompt-file).
 */

import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { redactForPublish, redactSecrets } from "./lib/redact-secrets";
import { parseStructured } from "./lib/structured-response";
import { recordEvent } from "./lib/telemetry";
import { classifyAgyFailure } from "./lib/agy-failure-class";
import type { AgyFailureClass } from "./lib/agy-failure-class";
import { defaultNotify } from "./lib/owner-needed-announce";
import { noteOutsideCall, type OutsideCall } from "./lib/outside-review-alert";
import {
  DEADLINE_GRACE_MS,
  GUARD_DEADLINE_MARKER,
  GUARD_SPAWN_FAILED_EXIT,
  GUARD_SPAWN_FAILED_MARKER,
  KILL_GRACE_MS,
} from "./lib/agy-guard";
import { godurToSec, isGoDuration } from "./lib/delegate-timeouts";
import {
  looksModelUnavailable,
  looksSchemaRejected,
  looksTimedOut,
  looksUnauthenticated,
} from "./lib/agy-output";

const DEFAULT_TIMEOUT = "5m";

// Built from import.meta.url, not import.meta.dir: this is a top-level
// const, and `import.meta.dir` is undefined under vitest's Node runtime.
export const AGY_GUARD_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "lib",
  "agy-guard.ts",
);

// The guard force-stops agy 30 s after its own --print-timeout. Rounded:
// a fractional duration ("1.33m") would otherwise yield a non-integer value
// the guard's --deadline-ms parser rejects.
export function agyDeadlineMs(timeout: string): number {
  return (
    Math.round(
      godurToSec(isGoDuration(timeout) ? timeout : DEFAULT_TIMEOUT) * 1000,
    ) + DEADLINE_GRACE_MS
  );
}

// Outer backstop so run() can never block forever if the guard itself wedges.
export function agyBackstopMs(deadlineMs: number): number {
  return deadlineMs + KILL_GRACE_MS + 5_000;
}
const DEFAULT_TASK = "default";
const STDERR_TAIL_CAP = 2000;

// Redacted, tail-most (not head-most — a crash's cause is at the end of the
// stream) slice of agy's stderr, capped at `cap` bytes. Returns "" for
// empty/whitespace-only input so callers can `if (tail)` before adding the
// field to an envelope (omit-when-empty).
export function stderrTail(
  text: string,
  cap: number = STDERR_TAIL_CAP,
): string {
  if (!text || !text.trim()) return "";
  const redacted = redactSecrets(text);
  return redacted.length > cap
    ? redacted.slice(redacted.length - cap)
    : redacted;
}

export type Args = {
  prompt?: string;
  promptFile?: string;
  model?: string;
  timeout: string;
  skipPermissions: boolean;
  addDirs: string[];
  out?: string;
  task: string;
  // "text" (default, unspecified) or "json" — passed straight through to
  // agy's `--output-format`, and also gates the duration_seconds/usage
  // envelope-lift in `run()`.
  outputFormat?: "text" | "json";
  // Path to a JSON-Schema file passed to agy's own `--json-schema` for
  // wire-level constrained decoding. Mutually exclusive with
  // structuredFallback — they are the two arms of the schema A/B.
  jsonSchema?: string;
  // Path to a JSON-Schema file used LOCALLY (never sent to agy): the schema
  // is inlined into the prompt as an instruction, and the response is
  // parsed/validated with `parseStructured`, retried once on failure.
  structuredFallback?: string;
};

export function parseArgs(argv: string[]): Args | { error: string } {
  const out: Partial<Args> & { addDirs: string[] } = { addDirs: [] };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--skip-permissions") {
      out.skipPermissions = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      return { error: `${flag} requires a value` };
    }
    switch (flag) {
      case "--prompt":
        out.prompt = value;
        break;
      case "--prompt-file":
        out.promptFile = value;
        break;
      case "--model":
        out.model = value;
        break;
      case "--timeout":
        out.timeout = value;
        break;
      case "--add-dir":
        out.addDirs.push(value);
        break;
      case "--out":
        out.out = value;
        break;
      case "--task":
        out.task = value;
        break;
      case "--output-format":
        if (value !== "text" && value !== "json") {
          return { error: `--output-format must be "text" or "json"` };
        }
        out.outputFormat = value;
        break;
      case "--json-schema":
        out.jsonSchema = value;
        break;
      case "--structured-fallback":
        out.structuredFallback = value;
        break;
      default:
        return { error: `unknown flag: ${flag}` };
    }
    i++;
  }
  if ((out.prompt !== undefined) === (out.promptFile !== undefined)) {
    return { error: "exactly one of --prompt or --prompt-file is required" };
  }
  // --json-schema (wire-level, sent to agy) and --structured-fallback
  // (local parse-and-validate) are the two arms of the schema A/B and must
  // never coexist on one call.
  if (out.jsonSchema !== undefined && out.structuredFallback !== undefined) {
    return {
      error: "--json-schema and --structured-fallback are mutually exclusive",
    };
  }
  return {
    prompt: out.prompt,
    promptFile: out.promptFile,
    model: out.model,
    timeout: out.timeout ?? DEFAULT_TIMEOUT,
    skipPermissions: out.skipPermissions ?? false,
    addDirs: out.addDirs,
    out: out.out,
    task: out.task ?? DEFAULT_TASK,
    outputFormat: out.outputFormat,
    jsonSchema: out.jsonSchema,
    structuredFallback: out.structuredFallback,
  };
}

// Unconditional data-safety preamble, prepended to EVERY agy prompt at the
// single buildAgyArgv chokepoint below (see the file-header bullet on why
// the prompt is the only viable delivery vehicle for this). Expressed as an
// array of lines joined with "\n" rather than a template literal so the
// backticks inside the git-subcommand bullet never need escaping and
// `npm run lint` (prettier --check .) has nothing to reformat.
export const AGY_SAFETY_PREAMBLE = [
  "## Operating constraints (tool use only — they do not change the task below)",
  "",
  "You are a delegated, non-interactive agent working inside someone else's repository.",
  "",
  "- Prefer reading. If the task can be answered by reading files, only read.",
  "- Do not create, modify, move, delete, or overwrite any file.",
  "- git: you may run ONLY `log`, `show`, `diff`, `status`, `blame`, `ls-files`, and `rev-parse`. Every other git subcommand is forbidden, including any that stages, commits, checks out, resets, rebases, cleans, pushes, or rewrites history.",
  "- Do not run installers, build commands, test commands, or any package script.",
  "- Stay inside the directories you were explicitly given.",
  "- Use the network to read references only; never send repository contents anywhere.",
  "- If the task appears to require a mutating action, do not perform it — say so in your output instead.",
].join("\n");

export function withSafetyPreamble(prompt: string): string {
  return `${AGY_SAFETY_PREAMBLE}\n\n---\n\n${prompt}`;
}

// Assemble the agy argv with the prompt as the FINAL token (load-bearing:
// a flag after the positional prompt is swallowed into the prompt text).
export function buildAgyArgv(args: Args, prompt: string): string[] {
  const argv: string[] = ["--sandbox", "--print-timeout", args.timeout];
  if (args.skipPermissions) argv.push("--dangerously-skip-permissions");
  if (args.model) argv.push("--model", args.model);
  for (const dir of args.addDirs) argv.push("--add-dir", dir);
  // --output-format / --json-schema must land BEFORE the trailing -p — a
  // flag placed after the positional prompt is swallowed into the prompt
  // text (see the module header). --structured-fallback contributes no agy
  // flag: it is a purely local parse-and-validate path.
  if (args.outputFormat) argv.push("--output-format", args.outputFormat);
  if (args.jsonSchema) argv.push("--json-schema", args.jsonSchema);
  argv.push("-p", withSafetyPreamble(prompt));
  return argv;
}

export function artifactPathFor(args: Args): string {
  return args.out ?? `.flow-tmp/delegate-${args.task}.md`;
}

// The lifted, never-throws projection of the json-mode artifact's outcome
// fields — populated only when `--output-format json` was requested,
// consumed by classifyAgyOutcome below.
export type AgyJsonOutcome = { status?: string; error?: string };

// Shares liftJsonEnvelope's tolerant read-and-parse (never throws; {} on an
// unreadable/unparseable/non-object artifact) rather than re-implementing a
// second reader for the same file.
export function readAgyJsonOutcome(
  deps: Deps,
  outPath: string,
): AgyJsonOutcome {
  const obj = readJsonEnvelopeObject(deps, outPath);
  if (!obj) return {};
  const outcome: AgyJsonOutcome = {};
  if (typeof obj.status === "string") outcome.status = obj.status;
  if (typeof obj.error === "string") outcome.error = obj.error;
  return outcome;
}

export type AgyOutcome =
  | "ran"
  | "agy-timeout"
  | "agy-not-authenticated"
  | "agy-model-unavailable"
  | "agy-schema-rejected"
  | "agy-canceled"
  | "agy-error"
  | "agy-empty-artifact";

// Single classification chokepoint for the non-zero-exit AND json-mode-error
// paths. Ordering is load-bearing: a timeout signal (stderr OR the json
// envelope's `error` field) is checked first so a widened auth regex can
// never shadow it, then auth, then a retired/unknown `--model` name
// (`agy-model-unavailable`, rejected before any model call), then agy's own
// `--json-schema` rejection (`agy-schema-rejected`, same pre-model-call shape), `CANCELED` next, then a generic non-zero-exit/`ERROR`
// status, then (only once every other check has passed, i.e. exactly the
// case that would otherwise be a successful "ran") the `artifactHasContent`
// flag — a 0-byte artifact from an otherwise-clean exit is #627/#712's
// silent-false-success bug, so it is reclassified as `agy-empty-artifact`
// rather than `ran`. `artifactHasContent` defaults to `true` (not required)
// so every pre-existing call site that doesn't pass it keeps compiling and
// keeps its prior behaviour.
export function classifyAgyOutcome(
  input: {
    exitCode: number;
    stderr: string;
    outcome: AgyJsonOutcome;
  },
  artifactHasContent: boolean = true,
): AgyOutcome {
  if (
    looksTimedOut(input.stderr) ||
    (input.outcome.error && looksTimedOut(input.outcome.error))
  ) {
    return "agy-timeout";
  }
  if (
    looksUnauthenticated(input.stderr) ||
    (input.outcome.error && looksUnauthenticated(input.outcome.error))
  ) {
    return "agy-not-authenticated";
  }
  if (
    looksModelUnavailable(input.stderr) ||
    (input.outcome.error && looksModelUnavailable(input.outcome.error))
  ) {
    return "agy-model-unavailable";
  }
  if (
    looksSchemaRejected(input.stderr) ||
    (input.outcome.error && looksSchemaRejected(input.outcome.error))
  ) {
    return "agy-schema-rejected";
  }
  if (input.outcome.status === "CANCELED") {
    return "agy-canceled";
  }
  if (input.exitCode !== 0 || input.outcome.status === "ERROR") {
    return "agy-error";
  }
  if (!artifactHasContent) {
    return "agy-empty-artifact";
  }
  return "ran";
}

export type AgyResult = { exitCode: number; stderr: string };

export type Deps = {
  agyOnPath: () => boolean;
  // Runs `agy <argv>` with stdout redirected to outPath (a real file, not a
  // pipe) and stdin closed; returns the exit code and captured stderr.
  // `cwd`, when set, pins the child's working directory — see
  // `agyRunCwd`: an auto-approving run with no `--add-dir` grant is pinned
  // to an empty scratch dir so the "no directory is granted" header claim
  // matches what the child can actually reach.
  runAgy: (
    argv: string[],
    outPath: string,
    cwd?: string,
    deadlineMs?: number,
  ) => AgyResult;
  readFile: (path: string) => string;
  fileExists: (path: string) => boolean;
  mkdirp: (dir: string) => void;
  now: () => number;
  writeOut: (line: string) => void;
  // True when the artifact at `path` has >=1 non-whitespace byte. TRUE on
  // any read failure (missing file, permission error) so an unreadable
  // artifact is never misreported as empty — #627/#712 only needs to catch
  // the case where agy ran clean and left nothing behind, not every I/O
  // failure mode.
  artifactHasContent: (path: string) => boolean;
  // Reports every call's outcome to the owner-notice rule. Defaults to a
  // no-op so an in-process run() never reaches the real sender.
  noteOutsideCall: (call: OutsideCall) => void;
};

// Second, telemetry-only context argument to `emit()` — deliberately kept
// out of the printed stdout envelope. `outputFormat` isn't derivable from
// the envelope itself (the success envelope only carries the LIFTED
// `durationSeconds`/`usage`, never the format flag that produced them), and
// `outPath` lets `emit()` measure `artifact_bytes` / (on `ran:false` only)
// tail-read `stdout_tail` without every call site re-deriving it.
type TelemetryCtx = {
  outputFormat?: "text" | "json";
  outPath?: string;
  // The requested model, for envelopes that carry none.
  model?: string | null;
};

// Single emission chokepoint for both the printed stdout envelope and the
// best-effort `delegate.call` telemetry event. The telemetry side is
// wrapped in its own try/catch — on top of `recordEvent`'s own
// never-throws contract — so a `deps.readFile` seam swapped in by a test
// can never turn a telemetry miss into a changed return value or a missed
// stdout write.
function emit(
  deps: Deps,
  envelope: Record<string, unknown>,
  ctx: TelemetryCtx = {},
): number {
  deps.writeOut(JSON.stringify(envelope));
  try {
    deps.noteOutsideCall({
      task: typeof envelope.task === "string" ? envelope.task : "default",
      model:
        typeof envelope.model === "string"
          ? envelope.model
          : (ctx.model ?? null),
      ran: envelope.ran === true,
      ...(typeof envelope.skipReason === "string"
        ? { skipReason: envelope.skipReason }
        : {}),
      ...(typeof envelope.failureClass === "string"
        ? { failureClass: envelope.failureClass as AgyFailureClass }
        : {}),
    });
  } catch {
    // a notice must never change the printed envelope or the exit code
  }
  try {
    const attrs: Record<string, unknown> = {};
    const copy = (envKey: string, attrKey: string) => {
      if (envelope[envKey] !== undefined) attrs[attrKey] = envelope[envKey];
    };
    copy("task", "task");
    copy("model", "model");
    attrs.ran = envelope.ran;
    copy("skipReason", "skip_reason");
    copy("failureClass", "failure_class");
    copy("exitCode", "exit_code");
    copy("durationMs", "duration_ms");
    copy("agyStatus", "agy_status");
    copy("agyError", "agy_error");
    copy("usage", "usage");
    copy("durationSeconds", "duration_seconds");
    copy("artifactPath", "artifact_path");
    copy("structuredParse", "structured_parse");
    copy("parseRetries", "parse_retries");
    if (ctx.outputFormat !== undefined) attrs.output_format = ctx.outputFormat;

    // Re-capped to a tighter 1000-byte tail than the envelope's own
    // 2000-byte `stderrTail` — telemetry is a lower-fidelity trace, not
    // the primary debugging surface.
    if (typeof envelope.stderrTail === "string") {
      const recapped = stderrTail(envelope.stderrTail, 1000);
      if (recapped) attrs.stderr_tail = recapped;
    }

    if (ctx.outPath !== undefined) {
      let text: string | undefined;
      try {
        text = deps.readFile(ctx.outPath);
      } catch {
        text = undefined;
      }
      if (text !== undefined) {
        const artifactBytes = Buffer.byteLength(text, "utf8");
        attrs.artifact_bytes = artifactBytes;
        // A successful run's artifact is model completion text — the
        // no-prompt-or-completion-payloads constraint forbids storing it.
        // `ran === false` alone is NOT sufficient: agy streams its
        // completion into the artifact path as it generates, so a
        // print-timeout kill can leave a partial generation there even
        // though `ran` is false, and in json mode the artifact is an
        // envelope whose `.response` is model prose. A genuine diagnostic
        // dump (an agy error/quota notice) is small; a generation is not
        // — so `stdout_tail` is captured only when BOTH `ran === false`
        // AND the artifact is small enough to plausibly be diagnostic
        // text rather than a truncated completion.
        const STDOUT_TAIL_MAX_ARTIFACT_BYTES = 2000;
        if (
          envelope.ran === false &&
          artifactBytes <= STDOUT_TAIL_MAX_ARTIFACT_BYTES
        ) {
          const tail = stderrTail(text, 1000);
          if (tail) attrs.stdout_tail = tail;
        }
      }
    }

    recordEvent("delegate.call", attrs);
  } catch {
    // Best-effort: telemetry must never affect the emitted envelope or the
    // caller's control flow.
  }
  return 0;
}

// Shared tolerant read-and-parse for the json-mode artifact (the shape agy
// itself writes when `--output-format json` is set). NEVER throws —
// returns undefined for an unreadable path, unparseable JSON, or a
// non-object/array top level. Both liftJsonEnvelope and readAgyJsonOutcome
// build their narrower projections on top of this single reader.
function readJsonEnvelopeObject(
  deps: Deps,
  outPath: string,
): Record<string, unknown> | undefined {
  let raw: string;
  try {
    raw = deps.readFile(outPath);
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  return parsed as Record<string, unknown>;
}

// Lifted projection of the json-mode artifact's `denied_actions` array (agy
// may also emit the camelCase `deniedActions` spelling). Each entry's
// `display_name` is preferred, falling back to `action`; non-object entries
// and entries with no usable name are dropped. Returns undefined (never an
// empty array) so callers can `if (denied)` before adding the field —
// mirrors the omit-when-empty contract of the other lifted fields. Vendor
// text, so redacted + capped like every other lifted field (stderrTail's
// 2000-byte cap, agyStatus's 64-byte cap) — this array is rendered straight
// into the PR body.
const DENIED_ACTIONS_NAME_CAP = 64;
const DENIED_ACTIONS_MAX_ENTRIES = 20;

function liftDeniedActions(obj: Record<string, unknown>): string[] | undefined {
  const raw = obj.denied_actions ?? obj.deniedActions;
  if (!Array.isArray(raw)) return undefined;
  const names: string[] = [];
  for (const entry of raw) {
    if (names.length >= DENIED_ACTIONS_MAX_ENTRIES) break;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const name =
      typeof record.display_name === "string" && record.display_name.trim()
        ? record.display_name
        : typeof record.action === "string" && record.action.trim()
          ? record.action
          : undefined;
    if (name) names.push(stderrTail(name, DENIED_ACTIONS_NAME_CAP));
  }
  return names.length > 0 ? names : undefined;
}

// Lifts `duration_seconds` / `usage` / `denied_actions` from the json-mode
// artifact. NEVER throws — an unreadable/unparseable artifact, or one
// carrying none of these fields, simply yields an empty projection.
function liftJsonEnvelope(
  deps: Deps,
  outPath: string,
): {
  durationSeconds?: number;
  usage?: Record<string, number>;
  deniedActions?: string[];
} {
  const obj = readJsonEnvelopeObject(deps, outPath);
  if (!obj) return {};
  const lifted: {
    durationSeconds?: number;
    usage?: Record<string, number>;
    deniedActions?: string[];
  } = {};
  if (typeof obj.duration_seconds === "number") {
    lifted.durationSeconds = obj.duration_seconds;
  }
  if (
    typeof obj.usage === "object" &&
    obj.usage !== null &&
    !Array.isArray(obj.usage)
  ) {
    lifted.usage = obj.usage as Record<string, number>;
  }
  const deniedActions = liftDeniedActions(obj);
  if (deniedActions !== undefined) {
    lifted.deniedActions = deniedActions;
  }
  return lifted;
}

// Re-reads outPath as the model's raw response text and validates it against
// the structured-fallback schema. NEVER throws — an unreadable artifact is
// reported as a parse failure, same as an unparseable response.
//
// In `--output-format json` mode, outPath holds the agy JSON ENVELOPE, not
// model prose (same contract as flow-model-bench.ts's fanout unwrap). Unwrap
// `.response` (preferring `.structured_output` when present) before
// validating, mirroring commit 46c0eb6's runner-side fix — without this, the
// envelope itself gets fed to parseStructured, which can never satisfy a
// fixture schema requiring model-authored keys, so every json-mode
// structured-fallback call retries once and fails identically.
function attemptStructuredParse(
  deps: Deps,
  outPath: string,
  schema: unknown,
  jsonMode: boolean,
): ReturnType<typeof parseStructured> {
  let text: string;
  try {
    text = deps.readFile(outPath);
  } catch {
    return {
      ok: false,
      reason: "could not read artifact for structured parse",
    };
  }
  if (jsonMode) {
    try {
      const envelope = JSON.parse(text) as Record<string, unknown>;
      if (
        envelope.structured_output !== undefined &&
        envelope.structured_output !== null
      ) {
        text = JSON.stringify(envelope.structured_output);
      } else if (typeof envelope.response === "string") {
        text = envelope.response;
      }
    } catch {
      // not an envelope (text mode / partial write) — fall through with the
      // raw text, same as before this fix.
    }
  }
  return parseStructured(text, schema);
}

export function run(argv: string[], depsOverride?: Partial<Deps>): number {
  const deps = resolveDeps(depsOverride);
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    console.error(`flow-delegate: ${parsed.error}`);
    console.error(
      "usage: flow-delegate (--prompt <text> | --prompt-file <path>) [--model <variant>] [--timeout <godur>] [--skip-permissions] [--add-dir <dir>]... [--out <path>] [--task <name>] [--output-format text|json] [--json-schema <path>] [--structured-fallback <path>]",
    );
    return 2;
  }

  let prompt = parsed.prompt;
  if (prompt === undefined) {
    if (!deps.fileExists(parsed.promptFile as string)) {
      console.error(
        `flow-delegate: prompt-file not found: ${parsed.promptFile}`,
      );
      return 2;
    }
    // fileExists is existence-only; an EACCES/EISDIR/TOCTOU read still
    // throws here. A bad --prompt-file is a usage/input error → exit 2,
    // consistent with the not-found branch above.
    try {
      prompt = deps.readFile(parsed.promptFile as string);
    } catch {
      console.error(
        `flow-delegate: cannot read prompt-file: ${parsed.promptFile}`,
      );
      return 2;
    }
  }

  // --structured-fallback reads its schema file locally (never sent to agy)
  // and inlines it into the prompt as an instruction. A missing/unreadable/
  // malformed schema file is a usage/input error → exit 2, mirroring the
  // --prompt-file precedent above.
  let structuredSchema: unknown;
  if (parsed.structuredFallback) {
    if (!deps.fileExists(parsed.structuredFallback)) {
      console.error(
        `flow-delegate: --structured-fallback schema file not found: ${parsed.structuredFallback}`,
      );
      return 2;
    }
    let schemaText: string;
    try {
      schemaText = deps.readFile(parsed.structuredFallback);
    } catch {
      console.error(
        `flow-delegate: cannot read --structured-fallback schema file: ${parsed.structuredFallback}`,
      );
      return 2;
    }
    try {
      structuredSchema = JSON.parse(schemaText);
    } catch {
      console.error(
        `flow-delegate: --structured-fallback schema file is not valid JSON: ${parsed.structuredFallback}`,
      );
      return 2;
    }
    prompt = `${prompt}\n\nRespond with a single JSON object matching this shape (no prose, no markdown fence):\n${schemaText.trim()}`;
  }

  // Deliberately ran:false + exit 0, unlike --structured-fallback's exit 2:
  // callers that discard stderr would otherwise report an opaque agy-skip —
  // do not harmonise.
  if (parsed.jsonSchema) {
    let schemaProblem: string | undefined;
    if (!deps.fileExists(parsed.jsonSchema)) {
      schemaProblem = "not found";
    } else {
      let schemaText = "";
      try {
        schemaText = deps.readFile(parsed.jsonSchema);
      } catch {
        schemaProblem = "cannot read";
      }
      if (schemaProblem === undefined) {
        try {
          JSON.parse(schemaText);
        } catch {
          schemaProblem = "not valid JSON";
        }
      }
    }
    if (schemaProblem !== undefined) {
      return emit(
        deps,
        {
          ran: false,
          skipReason: "agy-schema-rejected",
          failureClass: classifyAgyFailure({
            skipReason: "agy-schema-rejected",
          }),
          task: parsed.task,
          // Self-authored line: redactForPublish keeps the path readable
          // (redactSecrets masks any 32+ char run, i.e. every real path).
          stderrTail: redactForPublish(
            `flow-delegate: --json-schema file ${schemaProblem}: ${parsed.jsonSchema}`,
          ),
        },
        { outputFormat: parsed.outputFormat, model: parsed.model ?? null },
      );
    }
  }

  // Graceful skip: agy not installed → caller falls back to Claude.
  if (!deps.agyOnPath()) {
    return emit(
      deps,
      {
        ran: false,
        skipReason: "agy-not-found",
        failureClass: classifyAgyFailure({ skipReason: "agy-not-found" }),
        task: parsed.task,
      },
      { outputFormat: parsed.outputFormat, model: parsed.model ?? null },
    );
  }

  const outPath = artifactPathFor(parsed);
  // An unwritable --out dir is a usage/input error → exit 2.
  try {
    deps.mkdirp(dirname(outPath));
  } catch {
    console.error(
      `flow-delegate: cannot create output dir: ${dirname(outPath)}`,
    );
    return 2;
  }
  const start = deps.now();
  // A thrown spawn failure is a runtime failure → graceful exit-0 skip, per
  // the contract (callers branch on the `ran` field, not the exit code).
  let result: AgyResult;
  try {
    result = deps.runAgy(
      buildAgyArgv(parsed, prompt),
      outPath,
      agyRunCwd(parsed),
      agyDeadlineMs(parsed.timeout),
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const tail = stderrTail(message);
    return emit(
      deps,
      {
        ran: false,
        skipReason: "spawn-failed",
        failureClass: classifyAgyFailure({
          skipReason: "spawn-failed",
          stderrTail: tail,
        }),
        task: parsed.task,
        ...(tail ? { stderrTail: tail } : {}),
      },
      {
        outputFormat: parsed.outputFormat,
        outPath,
        model: parsed.model ?? null,
      },
    );
  }

  // A json-mode print-timeout exits 1 with EMPTY stderr — the failure
  // signature lives only in the artifact's own envelope `error` field — so
  // classification reads both sources whenever json mode was requested.
  const jsonOutcome: AgyJsonOutcome =
    parsed.outputFormat === "json" ? readAgyJsonOutcome(deps, outPath) : {};
  const outcome = classifyAgyOutcome(
    {
      exitCode: result.exitCode,
      stderr: result.stderr,
      outcome: jsonOutcome,
    },
    deps.artifactHasContent(outPath),
  );
  if (outcome !== "ran") {
    const tail = stderrTail(result.stderr);
    const agyError = jsonOutcome.error ? stderrTail(jsonOutcome.error) : "";
    const agyStatus = jsonOutcome.status
      ? stderrTail(jsonOutcome.status, 64)
      : undefined;
    // Same denied-tools lift as the ran:true json path below — a denial can
    // land on the non-ran branch too (e.g. a CANCELED run), and the caller
    // needs the same signal either way.
    const deniedActions =
      parsed.outputFormat === "json"
        ? liftJsonEnvelope(deps, outPath).deniedActions
        : undefined;
    // agy can print a quota/rate-limit notice to its stdout (the artifact
    // file itself in text mode) while stderr stays empty — read the same
    // artifact `emit()` reads a few lines below so `classifyAgyFailure`
    // can match it too (see the module header on `agy-failure-class.ts`).
    let artifactStdoutTail: string | undefined;
    try {
      artifactStdoutTail = stderrTail(deps.readFile(outPath), 1000);
    } catch {
      artifactStdoutTail = undefined;
    }
    return emit(
      deps,
      {
        ran: false,
        skipReason: outcome,
        failureClass: classifyAgyFailure({
          skipReason: outcome,
          stderrTail: tail,
          stdoutTail: artifactStdoutTail,
          agyError,
          agyStatus,
        }),
        task: parsed.task,
        model: parsed.model ?? null,
        exitCode: result.exitCode,
        durationMs: deps.now() - start,
        ...(tail ? { stderrTail: tail } : {}),
        // Capped the same way as agyError/stderrTail (redact + short cap) so
        // a future agy version that stuffs prose into `status` (today always
        // a short enum) cannot bypass the cap those two already respect.
        ...(agyStatus ? { agyStatus } : {}),
        ...(agyError ? { agyError } : {}),
        ...(deniedActions ? { deniedActions } : {}),
      },
      { outputFormat: parsed.outputFormat, outPath },
    );
  }

  // Schema-free fallback: parse-validate-retry-once. A retry spawn failure
  // is swallowed (never thrown) — the re-attempted parse against the stale
  // artifact simply stays failed, which is the correct twice-failed outcome.
  let parseRetries: number | undefined;
  let structuredParse: "ok" | "failed" | undefined;
  if (parsed.structuredFallback) {
    const jsonMode = parsed.outputFormat === "json";
    let attempt = attemptStructuredParse(
      deps,
      outPath,
      structuredSchema,
      jsonMode,
    );
    parseRetries = 0;
    if (!attempt.ok) {
      parseRetries = 1;
      try {
        deps.runAgy(
          buildAgyArgv(parsed, prompt),
          outPath,
          agyRunCwd(parsed),
          agyDeadlineMs(parsed.timeout),
        );
      } catch {
        // fall through — attempt below re-reads the stale (or absent)
        // artifact and stays a failed parse, never a throw.
      }
      attempt = attemptStructuredParse(
        deps,
        outPath,
        structuredSchema,
        jsonMode,
      );
    }
    structuredParse = attempt.ok ? "ok" : "failed";
  }

  // Computed AFTER any structured-fallback retry so it covers the full
  // wall-clock cost of the call, including the retry.
  const durationMs = deps.now() - start;

  const envelope: Record<string, unknown> = {
    ran: true,
    task: parsed.task,
    model: parsed.model ?? null,
    artifactPath: outPath,
    exitCode: 0,
    durationMs,
  };
  if (parsed.outputFormat === "json") {
    const lifted = liftJsonEnvelope(deps, outPath);
    if (lifted.durationSeconds !== undefined) {
      envelope.durationSeconds = lifted.durationSeconds;
    }
    if (lifted.usage !== undefined) {
      envelope.usage = lifted.usage;
    }
    if (lifted.deniedActions !== undefined) {
      envelope.deniedActions = lifted.deniedActions;
    }
  }
  if (parsed.structuredFallback) {
    envelope.structuredParse = structuredParse;
    envelope.parseRetries = parseRetries;
  }
  return emit(deps, envelope, { outputFormat: parsed.outputFormat, outPath });
}

function defaultAgyOnPath(): boolean {
  // `which` exits 0 with a path on hit, non-zero on miss; only the exit
  // code matters.
  return (
    Bun.spawnSync(["which", "agy"], { stdout: "ignore", stderr: "ignore" })
      .exitCode === 0
  );
}

// When `skipPermissions` is on and the caller passed no `--add-dir`, the
// auto-approving child otherwise inherits this process's cwd (typically the
// user's worktree) as its working directory — file-access surface the
// module header's "no directory is granted" claim doesn't account for.
// Pinning cwd to a freshly-created, empty scratch directory in that case
// makes the grant's blast radius match the claim. Verified 2026-09-10 that
// agy runs fine from an empty cwd under `--sandbox
// --dangerously-skip-permissions` (a live `-p "Reply with exactly the word:
// OK"` round-trip from an empty tmp dir returned "OK").
export function agyRunCwd(
  args: Pick<Args, "skipPermissions" | "addDirs">,
): string | undefined {
  if (!args.skipPermissions || args.addDirs.length > 0) return undefined;
  return mkdtempSync(join(tmpdir(), "flow-delegate-cwd-"));
}

// Maps the guard's exit into the AgyResult run() classifies. A guard that
// could not start agy throws (-> skipReason "spawn-failed", as a bare spawn
// failure did before the guard); a backstop kill gets the deadline marker so
// it classifies as agy-timeout.
export function translateGuardResult(g: {
  exitCode: number | null;
  stderr: string;
  exitedDueToTimeout: boolean;
}): AgyResult {
  let { stderr } = g;
  if (
    g.exitCode === GUARD_SPAWN_FAILED_EXIT &&
    stderr.includes(GUARD_SPAWN_FAILED_MARKER)
  ) {
    throw new Error(stderr);
  }
  if (g.exitedDueToTimeout) {
    stderr = `${stderr}${stderr && !stderr.endsWith("\n") ? "\n" : ""}${GUARD_DEADLINE_MARKER}\n`;
  }
  return { exitCode: g.exitCode ?? 1, stderr };
}

function defaultRunAgy(
  argv: string[],
  outPath: string,
  cwd?: string,
  deadlineMs: number = agyDeadlineMs(DEFAULT_TIMEOUT),
): AgyResult {
  // Redirect stdout to a real FILE descriptor (never "pipe" — agy can
  // silently drop output to a non-TTY pipe). stdin closed: agy needs no TTY.
  // `detached: true` (setsid) puts the guard outside the caller's process
  // group, so a force-kill of that group cannot take the guard down.
  const fd = openSync(outPath, "w");
  try {
    const r = Bun.spawnSync(
      [
        process.execPath,
        AGY_GUARD_PATH,
        "--deadline-ms",
        String(deadlineMs),
        "--",
        "agy",
        ...argv,
      ],
      {
        stdin: "ignore",
        stdout: fd,
        stderr: "pipe",
        ...(cwd ? { cwd } : {}),
        detached: true,
        timeout: agyBackstopMs(deadlineMs),
        killSignal: "SIGKILL",
      },
    );
    return translateGuardResult({
      exitCode: r.exitCode,
      stderr: r.stderr ? new TextDecoder().decode(r.stderr) : "",
      exitedDueToTimeout: r.exitedDueToTimeout === true,
    });
  } finally {
    closeSync(fd);
  }
}

// TRUE on any read failure (missing file, permission error) — an
// unreadable artifact must never be misreported as empty; #627/#712 is
// only about the case where agy exited clean and left a genuinely empty
// (or whitespace-only) file behind.
function defaultArtifactHasContent(path: string): boolean {
  try {
    return readFileSync(path, "utf8").trim().length > 0;
  } catch {
    return true;
  }
}

function resolveDeps(o?: Partial<Deps>): Deps {
  return {
    agyOnPath: o?.agyOnPath ?? defaultAgyOnPath,
    runAgy: o?.runAgy ?? defaultRunAgy,
    readFile: o?.readFile ?? ((p) => readFileSync(p, "utf8")),
    fileExists: o?.fileExists ?? ((p) => existsSync(p)),
    mkdirp: o?.mkdirp ?? ((d) => void mkdirSync(d, { recursive: true })),
    now: o?.now ?? (() => Date.now()),
    writeOut: o?.writeOut ?? ((line) => console.log(line)),
    artifactHasContent: o?.artifactHasContent ?? defaultArtifactHasContent,
    noteOutsideCall: o?.noteOutsideCall ?? (() => {}),
  };
}

if (import.meta.main) {
  process.exit(
    run(process.argv.slice(2), {
      noteOutsideCall: (call) => {
        noteOutsideCall(call, {
          env: process.env,
          notify: defaultNotify,
          now: new Date(),
        });
      },
    }),
  );
}
