/**
 * Saves a checkpoint at an owner pause that this turn did not checkpoint
 * itself, and words the one line the Stop hook prints under the reply.
 *
 * The note text (the supervisor's own text first, then two automatic
 * one-time items) is composed in `./pause-note`. No arm site label is ever
 * written (an older flow rejects a state file with an unknown label), so a
 * usable `state.checkpoint` is left as it is and a stale one is removed.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  checkpointBodyPath,
  checkpointConsumedPath,
  checkpointMarkerPath,
  isCheckpointUsable,
} from "./checkpoint-freshness";
import { logLiveNoteIfUnlogged } from "./checkpoint-history";
import { flowStateDir } from "./paths";
import { parsePauseSlots, type PauseSlots } from "./pause-capture";
import { composePauseNote, renderSlots } from "./pause-note";
import {
  autoResumesAfterClear,
  FINISHED_PHASE_SET,
  kindFromPhase,
  nowIso,
  phaseEnteredAt,
  readState,
  writeState,
  type PipelineKind,
  type PipelineState,
} from "./state";

/** What the save really kept: the question and the reply, only the reply, or only the supervisor's own note. */
export type PauseKept = "both" | "reply" | "note";

export type PauseSave =
  | { safe: true; resumes: boolean; kept: PauseKept }
  | { safe: false; reason: string; detail?: string };

export type PauseSaveInput = {
  slug: string;
  kind: PipelineKind | null;
  message: string | undefined;
  turnStartedAt: string;
  priorPause?: PauseSlots | null;
};

export function pauseCheckpointLine(r: PauseSave): string {
  if (!r.safe) {
    return `flow: ✗ do not /clear yet — this stop could not be saved (${r.reason}); clearing now could lose this question. Say "checkpoint this" to retry.`;
  }
  if (!r.resumes) {
    return "flow: ✓ safe to /clear — the notes carry over, and nothing restarts by itself.";
  }
  if (r.kept === "both") {
    return "flow: ✓ safe to /clear — this question and flow's latest reply are saved.";
  }
  return r.kept === "reply"
    ? "flow: ✓ safe to /clear — flow's latest reply is saved, and this window picks up from here."
    : "flow: ✓ safe to /clear — your place is saved, and this window picks up from here.";
}

function statMs(file: string, field: "mtimeMs" | "ctimeMs"): number | null {
  try {
    return Math.floor(fs.statSync(file)[field]);
  } catch {
    return null;
  }
}

function willResume(
  state: PipelineState,
  kind: PipelineKind,
  kindRead: boolean,
  consumedThisTurn: boolean,
): boolean {
  const phase = state.phase;
  if (phase === "triaged-no-change") return false;
  if (FINISHED_PHASE_SET.has(phase) && kind !== "epic-run") return false;
  if (!autoResumesAfterClear(phase, kind)) return false;
  if (phase === "needs-human" && kind !== "epic-run") {
    if (!state.worktree || !fs.existsSync(state.worktree)) return false;
    if (!kindRead && state.launcher !== "plain") return false;
  }
  if (phase === "gated" && consumedThisTurn) return false;
  return true;
}

const FALLBACK_REASON = "flow could not write its notes";

/** A thrown error as a failed save in plain words; the raw error rides along in `detail` for stderr only. */
export function pauseSaveFailure(err: unknown): PauseSave {
  const code = (err as { code?: unknown } | null)?.code;
  const detail = (err instanceof Error ? err.message : String(err))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  const reason =
    code === "ENOSPC"
      ? "the disk is full"
      : code === "EACCES" || code === "EPERM"
        ? "flow has no permission to write its notes"
        : FALLBACK_REASON;
  return { safe: false, reason, detail };
}

function writeNote(file: string, body: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// With no state record the note is usable only when strictly newer than the
// newest phaseLog entry, and the stall pause writes its phase right before
// this save, so a same-millisecond tie is lifted by 1ms.
function liftPastPhaseLog(file: string, state: PipelineState): void {
  const newest = Math.max(
    0,
    ...(state.phaseLog ?? []).map((e) => Date.parse(e.at) || 0),
  );
  const mtime = statMs(file, "mtimeMs");
  if (mtime !== null && mtime <= newest) {
    const t = new Date(newest + 1);
    fs.utimesSync(file, t, t);
  }
}

function save(input: PauseSaveInput, dir: string): PauseSave {
  const { slug } = input;
  const state = readState(slug, dir);
  if (!state) return { safe: false, reason: "this run's record is missing" };
  // The same resolution the SessionStart hook uses, so both agree on `/clear`.
  const kind = input.kind ?? kindFromPhase(state.phase);
  const turnMs = Date.parse(input.turnStartedAt) || 0;
  const marker = checkpointMarkerPath(slug, dir);
  const markerMs = statMs(marker, "mtimeMs");
  const usable = isCheckpointUsable(state, dir);
  const fresh = markerMs !== null && markerMs > turnMs && usable;
  // A consume from before this phase began is an earlier phase's, not gated-feedback's.
  const consumedSince = Math.max(
    turnMs,
    Date.parse(phaseEnteredAt(state)) || 0,
  );
  const consumedMs = statMs(checkpointConsumedPath(slug, dir), "ctimeMs");
  const resumes = willResume(
    state,
    kind,
    input.kind !== null,
    consumedMs !== null && consumedMs > consumedSince && !fresh,
  );
  if (fresh) return { safe: true, resumes, kept: "note" };

  const file = checkpointBodyPath(slug, dir);
  const live = usable ? fs.readFileSync(file, "utf8") : null;
  const prior = input.priorPause ?? null;
  const hasBlock =
    input.message !== undefined && parsePauseSlots(input.message) !== null;
  const priorText = prior ? renderSlots(prior) : "";
  // A gate record already shown on an earlier stop is background, not this turn's question.
  const useGate =
    prior !== null &&
    !(prior.source === "gate" && prior.consumed !== true && hasBlock);
  let message = input.message?.trim() ? input.message : undefined;
  let saveNote = true;
  if (message === undefined) {
    if (priorText !== "") message = priorText;
    else if (live !== null) saveNote = false;
    else return { safe: false, reason: "there was no reply to save" };
  }
  const latestOnly =
    kind === "epic-run" || state.phase === "checkpoint-pending-clear";
  if (saveNote && message !== undefined) {
    logLiveNoteIfUnlogged(slug, state.checkpoint?.phase ?? state.phase, dir);
    const body = composePauseNote(live, state.phase, message, {
      question: useGate && priorText !== "" ? priorText : undefined,
      latestOnly,
    });
    writeNote(file, body);
  }

  let after = readState(slug, dir) ?? state;
  if (after.checkpoint && !isCheckpointUsable(after, dir)) {
    writeState({ ...after, checkpoint: undefined }, dir);
    after = { ...after, checkpoint: undefined };
  }
  if (!after.checkpoint) liftPastPhaseLog(file, after);
  if (resumes) {
    fs.mkdirSync(path.dirname(marker), { recursive: true, mode: 0o700 });
    fs.writeFileSync(marker, `${slug}\n${nowIso()}\n`);
  }
  const verified = readState(slug, dir) ?? after;
  if (!isCheckpointUsable(verified, dir)) {
    return { safe: false, reason: "the saved note could not be read back" };
  }
  const kept: PauseKept = !saveNote ? "note" : latestOnly ? "reply" : "both";
  return { safe: true, resumes, kept };
}

/** Never throws: a failure comes back as `{ safe: false, reason }`. */
export function ensurePauseCheckpoint(
  input: PauseSaveInput,
  dir: string = flowStateDir(),
): PauseSave {
  try {
    return save(input, dir);
  } catch (err) {
    return pauseSaveFailure(err);
  }
}
