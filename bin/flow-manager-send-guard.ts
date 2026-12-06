#!/usr/bin/env bun
/**
 * Claude Code PreToolUse hook (matcher `SendMessage`) for an orchestrator
 * window. Nothing reaches a pipeline unless a logged decision produced exactly
 * that text: `checkSend` runs the rows in order and fails closed. With no repo
 * home (`FLOW_MANAGER_REPO` unset) every send is denied.
 *
 * An allow appends one `manager-send` line to the repo's log, closes the
 * escalation an owner-carried message answers, and prints nothing. A refusal
 * prints the reason as PreToolUse deny JSON and writes no log line, so it never
 * counts toward the exchange limit. Both record one `manager.send` event.
 */

import * as path from "node:path";
import { windowHome } from "./lib/manager-home";
import { claimManagerLogKey } from "./lib/manager-log";
import { MESSAGE_KINDS } from "./lib/manager-message";
import { sendCheckDeps } from "./lib/manager-send-deps";
import {
  checkSend,
  type SendCheckDeps,
  type SendRefusal,
  type SendVerdict,
} from "./lib/manager-send-check";
import { closeRecord } from "./lib/manager-standing-write";
import type { ReadConfigFile } from "./lib/modules-config";
import { readHookStdin } from "./lib/hook-stdin";
import { recordEvent } from "./lib/telemetry";

export type GuardDeps = {
  env?: NodeJS.ProcessEnv;
  /** Root of the per-repo homes; the real one is `~/.flow/manager`. */
  root?: string;
  stateDir?: string;
  readConfig?: ReadConfigFile;
  now?: () => Date;
  check?: Partial<SendCheckDeps>;
  record?: (attrs: Record<string, unknown>) => void;
};

export function denyOutput(reason: string): string {
  return `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  })}\n`;
}

function deniedText(v: Extract<SendVerdict, { allow: false }>): string {
  const next = v.requeued
    ? ` A new decision, ${v.requeued}, was queued with that line in its packet; send its message when it is prepared.`
    : "";
  return `the send was refused (${v.reason}): ${v.detail}.${next}`;
}

/** The CLI body, with the I/O injected so it is testable. Returns the exit code. */
export async function main(
  argv: string[],
  io: {
    readStdin: () => Promise<string>;
    out: (s: string) => void;
    err: (s: string) => void;
  },
  deps: GuardDeps = {},
): Promise<number> {
  if (argv.length > 0) {
    io.err("usage: flow-manager-send-guard (the hook payload is on stdin)\n");
    return 2;
  }
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const record =
    deps.record ?? ((attrs) => recordEvent("manager.send", attrs, { env }));
  const emit = (
    allowed: boolean,
    refusal: SendRefusal | "none",
    kind?: string,
    by?: string,
  ) =>
    record({
      kind:
        kind !== undefined && MESSAGE_KINDS.some((k) => k === kind)
          ? kind
          : "none",
      by: by === "manager" || by === "owner" ? by : "none",
      allowed,
      refusal,
    });
  const deny = (
    reason: SendRefusal,
    text: string,
    kind?: string,
    by?: string,
  ) => {
    emit(false, reason, kind, by);
    io.out(denyOutput(text));
    return 0;
  };

  const home = windowHome(env, deps.root);
  if (home === null) {
    return deny(
      "out-of-scope",
      "this window has no repo home (FLOW_MANAGER_REPO is not set), so nothing may be sent",
    );
  }
  const repo = env.FLOW_MANAGER_REPO ?? path.basename(home);
  let verdict: SendVerdict;
  try {
    const checkDeps = {
      ...sendCheckDeps({
        home,
        repo,
        stateDir: deps.stateDir,
        readConfig: deps.readConfig,
      }),
      ...deps.check,
    };
    verdict = checkSend(JSON.parse(await io.readStdin()), checkDeps);
  } catch {
    verdict = {
      allow: false,
      reason: "malformed",
      detail: "the SendMessage payload could not be read",
    };
  }
  if (!verdict.allow) {
    return deny(verdict.reason, deniedText(verdict), verdict.kind, verdict.by);
  }
  try {
    const written = claimManagerLogKey(
      verdict.slug,
      {
        ts: now().toISOString(),
        kind: "manager-send",
        repo,
        slug: verdict.slug,
        key: `send:${verdict.decisionId}`,
        decisionId: verdict.decisionId,
        messageKind: verdict.kind,
        by: verdict.by,
        ...(verdict.pauseKey ? { pauseKey: verdict.pauseKey } : {}),
      },
      { home },
    );
    if (!written) {
      return deny(
        "already-sent",
        `the send was refused (already-sent): decision ${verdict.decisionId} was already sent.`,
        verdict.kind,
        verdict.by,
      );
    }
  } catch {
    return deny(
      "malformed",
      "the send was refused: it could not be recorded in the log.",
      verdict.kind,
      verdict.by,
    );
  }
  if (verdict.answeredEscalation) {
    try {
      closeRecord(
        home,
        verdict.answeredEscalation,
        now(),
        verdict.ownerPromptId,
      );
    } catch {
      // the send is already recorded; an escalation left open is only a stale entry
    }
  }
  emit(true, "none", verdict.kind, verdict.by);
  return 0;
}

if (import.meta.main) {
  main(process.argv.slice(2), {
    readStdin: () => readHookStdin(),
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
  }).then((code) => process.exit(code));
}
