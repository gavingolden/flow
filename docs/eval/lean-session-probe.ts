#!/usr/bin/env bun
/**
 * Lean-session probe. Starts one two-turn headless Claude Code session with an
 * empty settings file and one with every lean switch, then reports what left
 * the session and the tokens the last request saved.
 *
 * Usage: bun docs/eval/lean-session-probe.ts [--json]
 * Exit 0 on a completed comparison that proves every switch; exit 1 when a
 * required tool is missing or a switch is unproven (unobserved switches stay
 * informational); exit 2 with a named reason when `claude` is missing, not
 * logged in, or an arm produced no init event.
 *
 * Runs against the real home folder (a substitute home loads no connectors or
 * synced skills in either arm) and a temp cwd. Never touches the user's own
 * Claude settings.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runClaude } from "../../bin/flow-plugin-probe";
import { parseStream } from "../../bin/lib/eval-transcript";
import { leanSessionSettings } from "../../bin/lib/lean-session-settings";
import {
  diffSurfaces,
  requestFault,
  sessionSurface,
  type SessionSurface,
  type SurfaceDiff,
} from "./lean-session-surface";

export { diffSurfaces, requestFault, sessionSurface };
export type { SessionSurface, SurfaceDiff };

class ProbeError extends Error {}

/** The stderr line naming what failed, or undefined when the comparison passes. */
export function probeFailure(d: SurfaceDiff): string | undefined {
  const parts = [
    d.missingRequired.length
      ? `missing required: ${d.missingRequired.join(", ")}`
      : "",
    d.unprovenSwitches.length
      ? `unproven switches: ${d.unprovenSwitches.join(", ")}`
      : "",
  ].filter(Boolean);
  return parts.length ? `lean-session-probe: ${parts.join("; ")}` : undefined;
}

function sessionIdOf(stdout: string): string | undefined {
  const { events } = parseStream(stdout);
  const e = events.find((x) => typeof x.session_id === "string");
  return e?.session_id as string | undefined;
}

async function runArm(
  name: string,
  settingsPath: string,
  cwd: string,
): Promise<SessionSurface> {
  const base = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--settings",
    settingsPath,
  ];
  const opts = { cwd, timeoutMs: 180_000 };
  const first = await runClaude(
    [...base, "Reply with the single word ok."],
    opts,
  );
  if (first.spawnError)
    throw new ProbeError(`claude is not available (${first.spawnError})`);
  if (first.timedOut)
    throw new ProbeError(`${name} arm timed out on its first request`);
  if (
    first.exitCode !== 0 &&
    !/not logged in|please run \/login/i.test(first.stdout + first.stderr)
  )
    throw new ProbeError(
      `${name} arm exited ${first.exitCode} on its first request`,
    );
  if (/not logged in|please run \/login/i.test(first.stdout + first.stderr)) {
    throw new ProbeError("claude is not logged in");
  }
  const firstFault = requestFault(first.stdout);
  if (firstFault)
    throw new ProbeError(`${name} arm's first request: ${firstFault}`);
  const id = sessionIdOf(first.stdout);
  const one = sessionSurface(first.stdout);
  if (!one || !id) throw new ProbeError(`${name} arm produced no init event`);
  const second = await runClaude(
    [...base, "--resume", id, "Reply with the single word done."],
    opts,
  );
  if (second.spawnError || second.timedOut || second.exitCode !== 0)
    throw new ProbeError(
      `${name} arm failed on its second request (${second.spawnError ?? (second.timedOut ? "timed out" : `exit ${second.exitCode}`)})`,
    );
  const secondFault = requestFault(second.stdout);
  if (secondFault)
    throw new ProbeError(`${name} arm's second request: ${secondFault}`);
  const two = sessionSurface(second.stdout) as SessionSurface;
  return {
    firstTurnTokens: two.firstTurnTokens,
    tools: [...new Set([...one.tools, ...two.tools])],
    mcpServers: [...new Set([...one.mcpServers, ...two.mcpServers])],
    skills: [...new Set([...one.skills, ...two.skills])],
  };
}

async function main(): Promise<void> {
  const json = process.argv.includes("--json");
  delete process.env.FLOW_PIPELINE;
  const dir = await mkdtemp(join(tmpdir(), "lean-probe-"));
  try {
    const empty = join(dir, "empty.json");
    const lean = join(dir, "lean.json");
    await writeFile(empty, "{}\n");
    await writeFile(
      lean,
      `${JSON.stringify(leanSessionSettings(), null, 2)}\n`,
    );
    const before = await runArm("baseline", empty, dir);
    const after = await runArm("lean", lean, dir);
    const diff = diffSurfaces(before, after);
    console.log(
      json
        ? JSON.stringify({ before, after, diff }, null, 2)
        : renderText(before, after, diff),
    );
    const failure = probeFailure(diff);
    if (failure) {
      console.error(failure);
      process.exitCode = 1;
    }
  } catch (err) {
    if (err instanceof ProbeError) {
      console.error(`lean-session-probe: ${err.message}`);
      process.exitCode = 2;
    } else {
      throw err;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function renderText(
  before: SessionSurface,
  after: SessionSurface,
  d: SurfaceDiff,
): string {
  const list = (xs: string[]) => (xs.length ? xs.join(", ") : "(none)");
  return [
    `tokens, last request: ${before.firstTurnTokens} -> ${after.firstTurnTokens} (saved ${d.tokensSaved})`,
    `removed tools: ${list(d.removedTools)}`,
    `removed servers: ${list(d.removedMcpServers)}`,
    `removed skills: ${list(d.removedSkills)}`,
    `missing required: ${list(d.missingRequired)}`,
    `unproven switches: ${list(d.unprovenSwitches)}`,
    `unobserved switches: ${list(d.unobservedSwitches)}`,
  ].join("\n");
}

if (import.meta.main) {
  await main();
}
