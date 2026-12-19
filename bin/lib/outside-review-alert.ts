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

import type { AgyFailureClass } from "./agy-failure-class";
import { isClaudeModel } from "./delegate-models";
import { withFileLockSync } from "./lock";
import {
  ALERT_REPEAT_MS,
  clearForSuccess,
  defaultStateFile,
  emptyAlertState,
  hasClearable,
  isLive,
  loadAlertState,
  saveAlertState,
} from "./outside-review-alert-state";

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
export { ALERT_REPEAT_MS };

const MAX_TEXT = 180;
const LOCK = { timeoutMs: 500, pollMs: 25 };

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

export function stepLabel(task: string): string {
  if (task.startsWith("plan-review")) return "Plan review";
  if (task.startsWith("epic-design-review")) return "Epic design review";
  if (task.startsWith("blind-survey-judge-")) return "Method survey";
  if (task.startsWith("research-")) return "Research";
  if (
    task === "gemini-review" ||
    task === "gemini-intent-guess" ||
    task.startsWith("agy-lens-") ||
    task.startsWith("agy-reroute-")
  ) {
    return "Code review";
  }
  if (task === "scout") return "Code scouting";
  return "An outside review";
}

export function describeBlockedCall(
  call: OutsideCall,
): { cause: string; text: string } | null {
  if (call.task === "default" || call.ran) return null;
  const model = call.model ?? "the outside model";
  const claude = call.model !== null && isClaudeModel(call.model);
  const vendor = call.model === null ? "outside" : claude ? "Claude" : "Gemini";
  const standIn = hasClaudeStandIn(call.task, call.model);
  const takeover = standIn ? " Claude normally takes over this step." : "";
  const head = `${stepLabel(call.task)} had no ${vendor} opinion:`;
  const make = (cause: string, build: (m: string) => string) => ({
    cause,
    text: fit(model, build),
  });
  const cls = call.failureClass;

  if (call.skipReason === "agy-not-found") {
    return make(
      "not-installed",
      () => `${head} agy is not installed.${takeover} Run flow doctor.`,
    );
  }
  if (call.skipReason === "agy-schema-rejected") {
    return make(
      `schema-rejected:${call.model ?? ""}`,
      (m) =>
        `${head} the answer format for ${m} was rejected.${takeover} This is a flow bug; please report it.`,
    );
  }
  if (call.skipReason === "spawn-failed" || cls === "spawn-failed") {
    return make(
      "spawn-failed",
      () => `${head} agy could not be started.${takeover} Run flow doctor.`,
    );
  }
  if (cls === "model-unavailable") {
    return make(
      `model-gone:${call.model ?? ""}`,
      (m) => `${head} agy no longer offers ${m}.${takeover} Run flow doctor.`,
    );
  }
  if (cls === "auth") {
    return make(
      "signed-out",
      () => `${head} agy is signed out.${takeover} Run agy and sign in.`,
    );
  }
  if (cls === "quota-exhausted") {
    if (standIn) return null;
    return make(claude ? "usage-limit:claude" : "usage-limit:google", (m) =>
      claude
        ? `${head} ${m} hit the Claude allowance on your Google plan. It resumes by itself.`
        : `${head} ${m} hit your Google plan usage limit. It resumes by itself.`,
    );
  }
  if (cls !== undefined && REPEATING_FAILURE_CLASSES.has(cls)) {
    const what = cls === "timeout" ? "timed out" : "gave an empty answer";
    return make(
      `repeat:${cls}:${call.model ?? ""}`,
      (m) =>
        `${head} ${m} ${what} ${REPEAT_THRESHOLD} times in a row.${takeover} Run agy to check the sign-in.`,
    );
  }
  if (cls !== undefined && ONE_OFF_FAILURE_CLASSES.has(cls)) return null;
  return make(
    `unknown:${call.model ?? ""}`,
    (m) =>
      `${head} the call to ${m} failed for an unrecognised reason.${takeover} Run agy to see the error.`,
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
          const state = loadAlertState(file) ?? emptyAlertState();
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
