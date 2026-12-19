/**
 * Decides which failed outside (agy) calls the owner hears about, and how
 * often. `flow-delegate` reports every call here; one notice per cause per day
 * goes out through `flow-notify`, and a later success re-arms the causes it
 * proves fixed. Trouble that fixes itself (one timeout, a rate limit, a
 * content-filter refusal) stays quiet, as does a usage limit on a step Claude
 * normally takes over.
 *
 * Opt-in: only when the caller's environment carries `FLOW_NOTIFY=1`. The
 * state lives in `flowCacheDir()`, never `~/.flow/state/` (a `.json` there is
 * read as a pipeline). Nothing here ever throws into the caller.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { AgyFailureClass } from "./agy-failure-class";
import { isClaudeModel } from "./delegate-models";
import { withFileLockSync } from "./lock";
import { flowCacheDir } from "./paths";

export type OutsideCall = {
  task: string;
  model: string | null;
  ran: boolean;
  skipReason?: string;
  failureClass?: AgyFailureClass;
};

export const ONE_OFF_FAILURE_CLASSES: ReadonlySet<AgyFailureClass> = new Set([
  "timeout",
  "canceled",
  "rate-limited",
  "empty-artifact",
  "content-filtered",
]);
export const REPEATING_FAILURE_CLASSES: ReadonlySet<AgyFailureClass> = new Set([
  "timeout",
  "empty-artifact",
]);
export const REPEAT_THRESHOLD = 3;
export const ALERT_REPEAT_MS = 24 * 3_600_000;

const MAX_TEXT = 180;
const LOCK = { timeoutMs: 500, pollMs: 25 };

type AlertState = {
  announced: Record<string, string>;
  repeats: Record<string, number>;
};

export function hasClaudeStandIn(task: string, model: string | null): boolean {
  if (task === "scout") return true;
  if (task.startsWith("agy-reroute-")) return true;
  if (task.endsWith("review-r2")) return true;
  // The forced re-run uses this task name with a Gemini model and has no Claude fallback.
  if (task.startsWith("agy-lens-"))
    return model !== null && isClaudeModel(model);
  return false;
}

function fit(model: string, build: (m: string) => string): string {
  let m = model;
  while (build(m).length > MAX_TEXT && m.length > 4) {
    m = `${m.slice(0, Math.max(3, m.length - 8))}…`;
  }
  return build(m);
}

export function describeBlockedCall(
  call: OutsideCall,
): { cause: string; text: string } | null {
  if (call.task === "default" || call.ran) return null;
  const model = call.model ?? "the outside model";
  const standIn = hasClaudeStandIn(call.task, call.model);
  const takeover = standIn ? " Claude normally takes over this step." : "";
  const make = (cause: string, build: (m: string) => string) => ({
    cause,
    text: fit(model, build),
  });

  if (call.skipReason === "agy-not-found") {
    return make(
      "not-installed",
      (m) =>
        `agy is not installed, so ${m} was not used.${takeover} Run flow doctor.`,
    );
  }
  const cls = call.failureClass;
  if (cls === "model-unavailable") {
    return make(
      `model-gone:${call.model ?? ""}`,
      (m) => `agy no longer offers ${m}.${takeover} Run flow doctor.`,
    );
  }
  if (cls === "auth") {
    return make(
      "signed-out",
      (m) =>
        `agy is signed out, so ${m} was not used.${takeover} Run agy and sign in.`,
    );
  }
  if (cls === "quota-exhausted") {
    if (standIn) return null;
    const claude = call.model !== null && isClaudeModel(call.model);
    return make(claude ? "usage-limit:claude" : "usage-limit:google", (m) =>
      claude
        ? `${m} hit the Claude allowance on your Google plan. It resumes by itself.`
        : `${m} hit your Google plan usage limit. It resumes by itself.`,
    );
  }
  if (cls !== undefined && REPEATING_FAILURE_CLASSES.has(cls)) {
    const what = cls === "timeout" ? "timed out" : "gave an empty answer";
    return make(
      `repeat:${cls}:${call.model ?? ""}`,
      (m) =>
        `${m} ${what} ${REPEAT_THRESHOLD} times in a row.${takeover} Run agy to check the sign-in.`,
    );
  }
  if (cls !== undefined && ONE_OFF_FAILURE_CLASSES.has(cls)) return null;
  return make(
    `unknown:${call.model ?? ""}`,
    (m) =>
      `The outside call to ${m} failed for an unrecognised reason.${takeover} Run flow doctor.`,
  );
}

const defaultStateFile = (): string =>
  path.join(flowCacheDir(), "outside-review-alerts.json");

function loadAlertState(file: string): AlertState | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      announced?: unknown;
      repeats?: unknown;
    };
    const state: AlertState = { announced: {}, repeats: {} };
    if (typeof raw.announced === "object" && raw.announced !== null) {
      for (const [k, v] of Object.entries(raw.announced)) {
        if (typeof v === "string") state.announced[k] = v;
      }
    }
    if (typeof raw.repeats === "object" && raw.repeats !== null) {
      for (const [k, v] of Object.entries(raw.repeats)) {
        if (typeof v === "number") state.repeats[k] = v;
      }
    }
    return state;
  } catch {
    return null;
  }
}

function saveAlertState(file: string, state: AlertState): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

const isLive = (iso: string, now: Date): boolean => {
  const at = Date.parse(iso);
  return !Number.isNaN(at) && now.getTime() - at < ALERT_REPEAT_MS;
};

// Usage limits and unrecognised failures come and go beside successes, so a
// success never re-arms them; re-arming would notify on every flap.
function clearForSuccess(state: AlertState, model: string | null): boolean {
  const m = model ?? "";
  let changed = false;
  for (const key of Object.keys(state.announced)) {
    const clears =
      key === "signed-out" ||
      key === "not-installed" ||
      key === `model-gone:${m}` ||
      (key.startsWith("repeat:") && key.endsWith(`:${m}`));
    if (clears) {
      delete state.announced[key];
      changed = true;
    }
  }
  for (const key of Object.keys(state.repeats)) {
    if (key.endsWith(`:${m}`)) {
      delete state.repeats[key];
      changed = true;
    }
  }
  return changed;
}

function hasClearable(state: AlertState, model: string | null): boolean {
  return clearForSuccess(
    { announced: { ...state.announced }, repeats: { ...state.repeats } },
    model,
  );
}

/** True when a notice was sent. Never throws. */
export function noteOutsideCall(
  call: OutsideCall,
  deps: {
    env: Record<string, string | undefined>;
    notify: (args: string[]) => void;
    now: Date;
    stateFile?: string;
  },
): boolean {
  try {
    if (deps.env.FLOW_NOTIFY !== "1") return false;
    if (call.task === "default") return false;
    const file = deps.stateFile ?? defaultStateFile();
    const lockPath = `${file}.lock`;

    if (call.ran) {
      const peek = loadAlertState(file);
      if (peek === null || !hasClearable(peek, call.model)) return false;
      try {
        withFileLockSync(
          lockPath,
          () => {
            const state = loadAlertState(file);
            if (state !== null && clearForSuccess(state, call.model)) {
              saveAlertState(file, state);
            }
          },
          LOCK,
        );
      } catch {
        // an unwritable cache only loses the re-arm
      }
      return false;
    }

    const desc = describeBlockedCall(call);
    const repeating =
      call.failureClass !== undefined &&
      call.skipReason !== "agy-not-found" &&
      REPEATING_FAILURE_CLASSES.has(call.failureClass);
    if (desc === null) return false;

    const out: { text: string | null; decided: boolean } = {
      text: null,
      decided: false,
    };
    try {
      withFileLockSync(
        lockPath,
        () => {
          const state = loadAlertState(file) ?? { announced: {}, repeats: {} };
          let changed = false;
          for (const [k, v] of Object.entries(state.announced)) {
            if (!isLive(v, deps.now)) {
              delete state.announced[k];
              changed = true;
            }
          }
          let ready = true;
          if (repeating) {
            const key = `${call.failureClass}:${call.model ?? ""}`;
            const count = (state.repeats[key] ?? 0) + 1;
            state.repeats[key] = count;
            changed = true;
            ready = count >= REPEAT_THRESHOLD;
          }
          out.decided = true;
          if (ready && state.announced[desc.cause] === undefined) {
            state.announced[desc.cause] = deps.now.toISOString();
            out.text = desc.text;
            changed = true;
          }
          if (changed) {
            try {
              saveAlertState(file, state);
            } catch {
              // an unwritable cache still lets the notice through
            }
          }
        },
        LOCK,
      );
    } catch {
      if (!out.decided && !repeating) out.text = desc.text;
    }

    if (out.text === null) return false;
    deps.notify(["--status", "review-skipped", "--reason", out.text]);
    return true;
  } catch {
    return false;
  }
}
