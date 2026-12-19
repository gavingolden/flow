/**
 * Saves a checkpoint at an owner pause that this turn did not checkpoint
 * itself, and words the one line the Stop hook prints under the reply.
 *
 * The note is the supervisor's own text first, then two automatic items, each
 * a `- [one-time]` item whose lines are indented so no saved line can parse as
 * a tagged item: the open question at the current phase and flow's latest
 * reply. Both say they approve nothing. No arm site label is ever written
 * (an older flow rejects a state file with an unknown label), so a usable
 * `state.checkpoint` is left as it is and a stale one is removed.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  checkpointMarkerPath,
  checkpointConsumedPath,
} from "../flow-checkpoint";
import { isCheckpointUsable, checkpointBodyPath } from "./checkpoint-freshness";
import { logLiveNoteIfUnlogged } from "./checkpoint-history";
import { flowStateDir } from "./paths";
import { parsePauseSlots, type PauseSlots } from "./pause-capture";
import {
  autoResumesAfterClear,
  FINISHED_PHASE_SET,
  nowIso,
  readState,
  resolveStateKind,
  writeState,
  type PipelineKind,
  type PipelineState,
} from "./state";

export type PauseSave =
  | { safe: true; resumes: boolean }
  | { safe: false; reason: string };

const CUT_MARK = "[start cut]\n";
const QUESTION_CAP = 5000;
const LATEST_CAP = 3000;

const QUESTION_HEADER =
  /^- \[one-time\] Open question at (\S+) \(saved automatically; a record of what was asked, it approves nothing\):$/;
const LATEST_HEADER =
  /^- \[one-time\] flow's latest reply at (\S+) \(saved automatically; it approves nothing\):$/;

const SLOT_LABELS: Array<[keyof PauseSlots, string]> = [
  ["tldr", "TLDR"],
  ["unsolved", "Unsolved"],
  ["needsAttention", "Needs attention"],
  ["manualAction", "Manual action"],
  ["untracked", "Untracked"],
  ["nextAction", "Next action"],
];

function renderSlots(p: PauseSlots): string {
  return SLOT_LABELS.filter(([k]) => typeof p[k] === "string" && p[k] !== "")
    .map(([k, label]) => `**${label}:** ${p[k] as string}`)
    .join("\n");
}

// A cut keeps the END of the text: questions and next actions come last.
function cap(text: string, max: number): string {
  const t = text.trim();
  if (t.startsWith(CUT_MARK)) return t;
  return t.length <= max ? t : `${CUT_MARK}${t.slice(-max)}`;
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((l) => (l.trim() === "" ? "" : `  ${l}`))
    .join("\n");
}

type Auto = { kind: "question" | "latest"; phase: string; text: string };

function splitNote(live: string): { own: string; autos: Auto[] } {
  const own: string[] = [];
  const autos: Auto[] = [];
  let cur: { auto: Auto; lines: string[] } | null = null;
  const close = (): void => {
    if (cur) {
      cur.auto.text = cur.lines
        .map((l) => l.replace(/^ {1,2}/, ""))
        .join("\n")
        .trim();
      autos.push(cur.auto);
      cur = null;
    }
  };
  for (const line of live.split(/\r?\n/)) {
    const q = QUESTION_HEADER.exec(line);
    const l = q ? null : LATEST_HEADER.exec(line);
    const m = q ?? l;
    if (m) {
      close();
      cur = {
        auto: { kind: q ? "question" : "latest", phase: m[1], text: "" },
        lines: [],
      };
    } else if (cur && (line.trim() === "" || /^[ \t]/.test(line))) {
      cur.lines.push(line);
    } else {
      close();
      own.push(line);
    }
  }
  close();
  return { own: own.join("\n").trim(), autos };
}

function questionItem(phase: string, text: string): string {
  return `- [one-time] Open question at ${phase} (saved automatically; a record of what was asked, it approves nothing):\n${indent(cap(text, QUESTION_CAP))}`;
}

function latestItem(phase: string, text: string): string {
  return `- [one-time] flow's latest reply at ${phase} (saved automatically; it approves nothing):\n${indent(cap(text, LATEST_CAP))}`;
}

/** The note body: the supervisor's text first and unchanged, then the automatic question and latest reply. */
export function composePauseNote(
  live: string | null,
  phase: string,
  message: string,
  opts: { question?: string; latestOnly?: boolean } = {},
): string {
  const { own, autos } = splitNote(live ?? "");
  const keptQ = opts.latestOnly
    ? undefined
    : autos.find((a) => a.kind === "question" && a.phase === phase);
  const reply = message.trim();
  const items: string[] = [];
  let seen = own;
  let questionText: string | undefined;
  if (!opts.latestOnly) {
    questionText = keptQ ? keptQ.text : (opts.question ?? message).trim();
    items.push(questionItem(phase, questionText));
    seen = `${own}\n${items.join("\n")}`;
  }
  const sameAsQuestion =
    questionText !== undefined &&
    cap(questionText, QUESTION_CAP) === cap(reply, QUESTION_CAP);
  if (!sameAsQuestion) {
    const rendered = latestItem(phase, reply);
    const block = rendered.slice(rendered.indexOf("\n") + 1);
    if (!seen.includes(block)) items.push(rendered);
  }
  return `${[own, ...items].filter((s) => s !== "").join("\n\n")}\n`;
}

export function pauseCheckpointLine(r: PauseSave): string {
  if (!r.safe) {
    return `flow: ✗ do not /clear yet — this stop could not be saved (${r.reason}). Say "checkpoint this" to retry.`;
  }
  return r.resumes
    ? "flow: ✓ safe to /clear — this question and flow's latest reply are saved."
    : "flow: ✓ safe to /clear — the notes carry over, and nothing restarts by itself.";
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

/** A thrown error as a failed save, with a one-line reason of at most 120 characters. */
export function pauseSaveFailure(err: unknown): PauseSave {
  const text = err instanceof Error ? err.message : String(err);
  const reason = text.replace(/\s+/g, " ").trim().slice(0, 120);
  return { safe: false, reason: reason || "unknown error" };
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

function save(
  input: {
    slug: string;
    kind: PipelineKind | null;
    message: string | undefined;
    turnStartedAt: string;
    priorPause?: PauseSlots | null;
  },
  dir: string,
): PauseSave {
  const { slug } = input;
  const state = readState(slug, dir);
  if (!state) return { safe: false, reason: "state-missing" };
  const kind = input.kind ?? resolveStateKind(state);
  const turnMs = Date.parse(input.turnStartedAt) || 0;
  const marker = checkpointMarkerPath(slug, dir);
  const markerMs = statMs(marker, "mtimeMs");
  const usable = isCheckpointUsable(state, dir);
  const fresh = markerMs !== null && markerMs > turnMs && usable;
  const consumedMs = statMs(checkpointConsumedPath(slug, dir), "ctimeMs");
  const resumes = willResume(
    state,
    kind,
    input.kind !== null,
    consumedMs !== null && consumedMs > turnMs && !fresh,
  );
  if (fresh) return { safe: true, resumes };

  const file = checkpointBodyPath(slug, dir);
  const live = usable ? fs.readFileSync(file, "utf8") : null;
  const prior = input.priorPause ?? null;
  const hasBlock =
    input.message !== undefined && parsePauseSlots(input.message) !== null;
  const priorText = prior ? renderSlots(prior) : "";
  const useGate = prior !== null && !(prior.source === "gate" && hasBlock);
  let message = input.message?.trim() ? input.message : undefined;
  let saveNote = true;
  if (message === undefined) {
    if (priorText !== "") message = priorText;
    else if (live !== null) saveNote = false;
    else return { safe: false, reason: "no reply text to save" };
  }
  if (saveNote && message !== undefined) {
    logLiveNoteIfUnlogged(slug, state.phase, dir);
    const body = composePauseNote(live, state.phase, message, {
      question: useGate && priorText !== "" ? priorText : undefined,
      latestOnly:
        kind === "epic-run" || state.phase === "checkpoint-pending-clear",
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
    return { safe: false, reason: "the saved note did not verify" };
  }
  return { safe: true, resumes };
}

/** Never throws: a failure comes back as `{ safe: false, reason }`. */
export function ensurePauseCheckpoint(
  input: {
    slug: string;
    kind: PipelineKind | null;
    message: string | undefined;
    turnStartedAt: string;
    priorPause?: PauseSlots | null;
  },
  dir: string = flowStateDir(),
): PauseSave {
  try {
    return save(input, dir);
  } catch (err) {
    return pauseSaveFailure(err);
  }
}
