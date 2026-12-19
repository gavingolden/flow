import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkpointBodyPath,
  checkpointDir,
  checkpointMarkerPath,
  consumeCheckpoint,
  probeCheckpointBody,
} from "../flow-checkpoint";
import {
  run as runSessionStart,
  type Deps as HookDeps,
} from "../flow-session-start-hook";
import { decide, type Inputs } from "../flow-resume-decide";
import {
  decide as decideEpic,
  type Inputs as EpicInputs,
} from "../flow-epic-resume-decide";
import { parseNoteItems } from "./checkpoint-decisions";
import { isCheckpointUsable, probeFreshness } from "./checkpoint-freshness";
import { readHistoryEvents } from "./checkpoint-history";
import { loadAndRenderHistory } from "./checkpoint-history-load";
import { isOwnerPausePhase } from "./close-verdict";
import {
  ensurePauseCheckpoint,
  pauseCheckpointLine,
  pauseSaveFailure,
  type PauseSaveInput,
} from "./pause-checkpoint";
import { composePauseNote } from "./pause-note";
import {
  FINISHED_PHASE_SET,
  PENDING_PHASES,
  readState,
  TERMINAL_PHASES,
  writeState,
  type PipelineKind,
  type PipelineState,
} from "./state";

const SLUG = "demo";
const HOUR = 3_600_000;
let dir!: string;
let wt!: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-pause-ckpt-"));
  wt = fs.mkdtempSync(path.join(os.tmpdir(), "flow-pause-wt-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(wt, { recursive: true, force: true });
});

const OLD = "2026-01-01T00:00:00.000Z";

function seed(phase: string, extra: Partial<PipelineState> = {}): void {
  writeState(
    {
      slug: SLUG,
      phase,
      repo: "/tmp/repo",
      worktree: wt,
      updatedAt: OLD,
      createdAt: OLD,
      phaseLog: [{ phase, at: OLD }],
      ...extra,
    } as PipelineState,
    dir,
  );
}

const turnStart = (): string => new Date(Date.now() - HOUR).toISOString();
const laterTurn = (): string => new Date(Date.now() + 60_000).toISOString();

function body(): string {
  return fs.readFileSync(checkpointBodyPath(SLUG, dir), "utf8");
}

function writeNote(text: string, ageMs = 0): void {
  const file = checkpointBodyPath(SLUG, dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(file, t, t);
}

function writeMarker(ageMs = 0): void {
  const file = checkpointMarkerPath(SLUG, dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${SLUG}\n${OLD}\n`);
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(file, t, t);
}

const hasMarker = (): boolean => fs.existsSync(checkpointMarkerPath(SLUG, dir));

function save(
  over: {
    kind?: PipelineKind | null;
    message?: string;
    turnStartedAt?: string;
    priorPause?: PauseSaveInput["priorPause"];
  } = {},
) {
  return ensurePauseCheckpoint(
    {
      slug: SLUG,
      kind: over.kind === undefined ? "feature" : over.kind,
      message: over.message ?? "Ship it?",
      turnStartedAt: over.turnStartedAt ?? turnStart(),
      priorPause: over.priorPause ?? null,
    },
    dir,
  );
}

describe("ensurePauseCheckpoint", () => {
  it("saves the reply and arms the marker when no checkpoint was armed this turn", () => {
    seed("plan-pending-review");
    const r = save({
      message: "**TLDR:** Approve?\n\n**Next action:** yes/no",
    });
    expect(r).toEqual({ safe: true, resumes: true, kept: "both" });
    expect(hasMarker()).toBe(true);
    expect(body()).toContain(
      "Open question at plan-pending-review (saved automatically",
    );
    expect(body()).toContain("**Next action:** yes/no");
    expect(isCheckpointUsable(readState(SLUG, dir)!, dir)).toBe(true);
  });

  it("leaves a note armed this turn byte-identical, also on a repeat stop", () => {
    seed("plan-pending-review");
    writeNote("- [standing] keep tests\nsupervisor words\n");
    writeMarker();
    const before = body();
    const markerBefore = fs.statSync(checkpointMarkerPath(SLUG, dir)).mtimeMs;
    const armed = { safe: true, resumes: true, kept: "note" };
    expect(save()).toEqual(armed);
    expect(save({ message: "again" })).toEqual(armed);
    expect(body()).toBe(before);
    expect(fs.statSync(checkpointMarkerPath(SLUG, dir)).mtimeMs).toBe(
      markerBefore,
    );
  });

  it("keeps the supervisor's text first and unchanged, then the question, then the new reply", () => {
    seed("plan-pending-review");
    const own =
      "- [standing] keep tests\n- [one-time] go ahead\nuntagged words";
    writeNote(`${own}\n`, 2 * HOUR);
    writeMarker(2 * HOUR);
    const r = save({
      message: "Sure, rename it.",
      priorPause: {
        phase: "plan-pending-review",
        at: OLD,
        tldr: "Approve the plan?",
        nextAction: "reply approve",
      },
    });
    expect(r.safe).toBe(true);
    const text = body();
    expect(text.startsWith(`${own}\n`)).toBe(true);
    const q = text.indexOf("Open question at plan-pending-review");
    const l = text.indexOf("flow's latest reply at plan-pending-review");
    expect(q).toBeGreaterThan(own.length);
    expect(l).toBeGreaterThan(q);
    expect(text).toContain("**TLDR:** Approve the plan?");
    expect(text).toContain("Sure, rename it.");
  });

  it("keeps the question and only the newest latest reply across four follow-ups, cutting a long one", () => {
    seed("plan-pending-review");
    save({ message: "Which method, A or B?" });
    for (const n of [1, 2, 3]) {
      save({ message: `answer ${n} please`, turnStartedAt: laterTurn() });
    }
    save({
      message: `answer 4 ${"x".repeat(3500)} END`,
      turnStartedAt: laterTurn(),
    });
    const text = body();
    expect(text).toContain("Which method, A or B?");
    expect(text).not.toContain("answer 1");
    expect(text).not.toContain("answer 3");
    expect(text.match(/flow's latest reply at/g)).toHaveLength(1);
    expect(text).toContain("[start cut]");
    expect(text).toContain("END");
    expect(text.match(/Open question at/g)).toHaveLength(1);
  });

  it("saves finished runs with no marker and the notes-only line", () => {
    for (const [phase, kind] of [
      ["merged", "feature"],
      ["cancelled", "feature"],
      ["epic-approved", "epic-design"],
    ] as const) {
      fs.rmSync(checkpointDir(SLUG, dir), { recursive: true, force: true });
      seed(phase, { kind });
      const r = save({ kind });
      expect(r, phase).toEqual({ safe: true, resumes: false, kept: "both" });
      expect(hasMarker(), phase).toBe(false);
      expect(probeCheckpointBody(SLUG, dir), phase).toBe(true);
      expect(pauseCheckpointLine(r)).toBe(
        "flow: ✓ safe to /clear — the notes carry over, and nothing restarts by itself.",
      );
    }
  });

  it("saves triaged-no-change with no marker", () => {
    seed("triaged-no-change", { worktree: undefined });
    expect(save()).toEqual({ safe: true, resumes: false, kept: "both" });
    expect(hasMarker()).toBe(false);
    expect(probeCheckpointBody(SLUG, dir)).toBe(true);
  });

  it("does not re-arm at gated in the turn that consumed a checkpoint, but does on a later follow-up", () => {
    seed("gated");
    writeNote("feedback round\n", 5 * HOUR);
    writeMarker();
    consumeCheckpoint(SLUG, dir);
    const consumed = path.join(
      checkpointDir(SLUG, dir),
      "checkpoint.consumed.md",
    );
    expect(Date.now() - fs.statSync(consumed).mtimeMs).toBeGreaterThan(
      4 * HOUR,
    );
    expect(save()).toEqual({ safe: true, resumes: false, kept: "both" });
    expect(hasMarker()).toBe(false);
    expect(save({ turnStartedAt: laterTurn() })).toEqual({
      safe: true,
      resumes: true,
      kept: "both",
    });
    expect(hasMarker()).toBe(true);
  });

  it("resumes at needs-human only when the worktree and kind are trustworthy", () => {
    seed("needs-human", { worktree: undefined });
    expect(save()).toMatchObject({ safe: true, resumes: false });

    seed("needs-human", { worktree: path.join(wt, "gone") });
    expect(save()).toMatchObject({ safe: true, resumes: false });

    seed("needs-human", { launcher: "tmux" });
    expect(save({ kind: null })).toMatchObject({ safe: true, resumes: false });

    seed("needs-human", { launcher: "tmux" });
    expect(save({ kind: "feature" })).toMatchObject({
      safe: true,
      resumes: true,
    });

    seed("needs-human", { launcher: "plain" });
    expect(save({ kind: null })).toMatchObject({ safe: true, resumes: true });
  });

  it("never writes a site label: no record is created, a usable one stays, a stale one goes", () => {
    seed("plan-pending-review");
    save();
    expect(readState(SLUG, dir)?.checkpoint).toBeUndefined();
    expect(readState(SLUG, dir)).not.toBeNull();

    const usable = {
      site: "plan-approval" as const,
      phase: "plan-pending-review",
      armedAt: new Date(Date.now() - 2 * HOUR).toISOString(),
    };
    seed("plan-pending-review", { checkpoint: usable });
    save({ turnStartedAt: laterTurn() });
    expect(readState(SLUG, dir)?.checkpoint).toEqual(usable);

    seed("plan-pending-review", {
      checkpoint: { ...usable, armedAt: "2026-01-01T00:00:00.000Z" },
      phaseLog: [
        { phase: "planning", at: "2026-01-01T00:00:00.000Z" },
        { phase: "plan-pending-review", at: "2026-01-02T00:00:00.000Z" },
      ],
    });
    expect(save({ turnStartedAt: laterTurn() }).safe).toBe(true);
    expect(readState(SLUG, dir)?.checkpoint).toBeUndefined();
    expect(readState(SLUG, dir)).not.toBeNull();
  });

  it("returns the failure line when the note cannot be written", () => {
    seed("plan-pending-review");
    fs.mkdirSync(path.dirname(checkpointDir(SLUG, dir)), { recursive: true });
    fs.writeFileSync(checkpointDir(SLUG, dir), "occupied");
    const r = save();
    expect(r.safe).toBe(false);
    const line = pauseCheckpointLine(r);
    expect(line).toMatch(
      /^flow: ✗ do not \/clear yet — this stop could not be saved \(flow could not write its notes\); clearing now could lose this question\. Say "checkpoint this" to retry\.$/,
    );
    expect(line).not.toContain(dir);
    expect(r.safe === false && r.detail).toContain("EEXIST");
  });

  it("reports a missing state and a missing reply", () => {
    expect(save()).toEqual({
      safe: false,
      reason: "this run's record is missing",
    });
    seed("plan-pending-review");
    expect(
      ensurePauseCheckpoint(
        {
          slug: SLUG,
          kind: "feature",
          message: "  ",
          turnStartedAt: turnStart(),
        },
        dir,
      ),
    ).toEqual({ safe: false, reason: "there was no reply to save" });
  });

  it("uses the gate's text as the open question and the reply as the latest", () => {
    seed("gated");
    save({
      message: "ok, thanks",
      priorPause: {
        phase: "gated",
        at: OLD,
        source: "gate",
        tldr: "PR gated, 2 steps to tick",
        nextAction: "tick each step",
      },
    });
    const text = body();
    expect(text).toContain("Open question at gated");
    expect(text).toContain("**TLDR:** PR gated, 2 steps to tick");
    expect(text).toContain("flow's latest reply at gated");
    expect(text).toContain("ok, thanks");
  });

  it("only arms when the reply is blank and a usable note exists", () => {
    seed("plan-pending-review");
    writeNote("supervisor words\n", 2 * HOUR);
    const r = ensurePauseCheckpoint(
      {
        slug: SLUG,
        kind: "feature",
        message: undefined,
        turnStartedAt: turnStart(),
      },
      dir,
    );
    expect(r).toEqual({ safe: true, resumes: true, kept: "note" });
    expect(body()).toBe("supervisor words\n");
    expect(hasMarker()).toBe(true);
  });

  it("keeps tag-looking lines of a reply as plain text inside one one-time item", () => {
    seed("plan-pending-review");
    save({ message: "Plan:\n- [standing] do X\n- [one-time] y\nok?" });
    const items = parseNoteItems(body());
    expect(items).toHaveLength(1);
    expect(items[0].tag).toBe("one-time");
    expect(items[0].text).toContain("- [standing] do X");
    expect(items[0].text).toContain("- [one-time] y");
  });

  it("stays usable when the phase was written in the same millisecond as the save", () => {
    const future = new Date(Date.now() + 30_000).toISOString();
    seed("needs-human", { phaseLog: [{ phase: "needs-human", at: future }] });
    const r = save();
    expect(r.safe).toBe(true);
    expect(isCheckpointUsable(readState(SLUG, dir)!, dir)).toBe(true);
  });

  it("writes only the latest reply at checkpoint-pending-clear and for an epic run", () => {
    seed("checkpoint-pending-clear");
    save({ message: "Building now" });
    expect(body()).not.toContain("Open question");
    expect(body()).toContain("flow's latest reply at checkpoint-pending-clear");

    fs.rmSync(checkpointDir(SLUG, dir), { recursive: true, force: true });
    seed("epic-approved", { kind: "epic-run" });
    expect(save({ kind: "epic-run", message: "Wave 2 done" })).toEqual({
      safe: true,
      resumes: true,
      kept: "reply",
    });
    expect(body()).not.toContain("Open question");
    expect(body()).toContain("Wave 2 done");
  });

  it("keeps an approval appended to a saved question, and resumes into the build", () => {
    seed("plan-pending-review");
    save({
      message: "**TLDR:** Approve the plan?\n\n**Next action:** reply yes",
    });
    fs.appendFileSync(checkpointBodyPath(SLUG, dir), "- [one-time] approved\n");
    const approvedNote = body();

    const now = new Date().toISOString();
    seed("checkpoint-pending-clear", {
      checkpoint: {
        site: "plan-approval",
        phase: "plan-pending-review",
        armedAt: now,
      },
      phaseLog: [
        { phase: "plan-pending-review", at: OLD },
        {
          phase: "checkpoint-pending-clear",
          at: new Date(Date.now() + 5).toISOString(),
        },
      ],
    });
    writeMarker();
    expect(body()).toBe(approvedNote);
    expect(save({ message: "Cleared to build" })).toEqual({
      safe: true,
      resumes: true,
      kept: "note",
    });
    expect(body()).toBe(approvedNote);

    const state = readState(SLUG, dir)!;
    expect(body()).toContain("Open question at plan-pending-review");
    expect(body()).not.toContain("Open question at checkpoint-pending-clear");
    const r = decide(featureInputs(state, { prNone: true }));
    expect(r.resumeAt).toBe("step-5");
  });
});

describe("ensurePauseCheckpoint decisions", () => {
  it("saves the new reply as the question when a gate record is already consumed or the reply has no block", () => {
    seed("gated");
    save({
      message: "**TLDR:** New question?\n\n**Next action:** reply yes",
      priorPause: {
        phase: "gated",
        at: OLD,
        source: "gate",
        tldr: "gate text",
      },
    });
    expect(body()).toContain("New question?");
    expect(body()).not.toContain("gate text");
  });

  it("keeps a consumed gate summary as the question when the follow-up carries a pause block", () => {
    seed("gated");
    save({
      message: "**TLDR:** Follow-up answer\n\n**Next action:** reply go",
      priorPause: {
        phase: "gated",
        at: OLD,
        source: "gate",
        consumed: true,
        tldr: "gate text",
      },
    });
    expect(body()).toContain("**TLDR:** gate text");
    expect(body()).toContain("Follow-up answer");
  });

  it("saves the prior pause's question when the reply is blank and no note exists", () => {
    seed("plan-pending-review");
    const r = ensurePauseCheckpoint(
      {
        slug: SLUG,
        kind: "feature",
        message: undefined,
        turnStartedAt: turnStart(),
        priorPause: {
          phase: "plan-pending-review",
          at: OLD,
          tldr: "Approve the plan?",
        },
      },
      dir,
    );
    expect(r).toEqual({ safe: true, resumes: true, kept: "both" });
    expect(body()).toContain("Approve the plan?");
  });

  it("reads the kind like the SessionStart hook when the pane kind is unread", () => {
    seed("epic-approved", { kind: "epic-run" });
    const r = save({ kind: null, message: "Wave done" });
    expect(r).toEqual({ safe: true, resumes: false, kept: "both" });
    expect(hasMarker()).toBe(false);
    expect(body()).toContain("Open question at epic-approved");
  });

  it("does not let a consume from before gated began suppress the gated marker", () => {
    const future = new Date(Date.now() + 30_000).toISOString();
    seed("gated", { phaseLog: [{ phase: "gated", at: future }] });
    writeNote("feedback round\n", 5 * HOUR);
    writeMarker();
    consumeCheckpoint(SLUG, dir);
    expect(save()).toEqual({ safe: true, resumes: true, kept: "both" });
    expect(hasMarker()).toBe(true);
  });

  it("logs a stale note under the phase it was written at", () => {
    seed("plan-pending-review", {
      checkpoint: {
        site: "plan-approval",
        phase: "planning",
        armedAt: OLD,
      },
      phaseLog: [
        { phase: "planning", at: OLD },
        { phase: "plan-pending-review", at: "2026-01-02T00:00:00.000Z" },
      ],
    });
    writeNote("old supervisor words\n", 2 * HOUR);
    expect(save({ turnStartedAt: laterTurn() }).safe).toBe(true);
    const notes = readHistoryEvents(SLUG, dir).filter((e) => e.type === "note");
    expect(notes[0]).toMatchObject({ phase: "planning", site: "unarmed" });
  });

  it("is unrecorded-but-automatic: a later probe may overwrite it, a supervisor note is preserved", () => {
    seed("plan-pending-review");
    save({ message: "Which method?" });
    const state = readState(SLUG, dir)!;
    expect(probeFreshness(state, "plan-review", dir)).toEqual({
      verdict: "write",
      reason: "auto-pause-unrecorded",
    });
    fs.appendFileSync(checkpointBodyPath(SLUG, dir), "supervisor words\n");
    expect(probeFreshness(state, "plan-review", dir).verdict).toBe(
      // the appended line sits inside the last automatic item's indentation rules
      "preserve",
    );
  });
});

describe("pauseCheckpointLine", () => {
  it("says only what was kept", () => {
    const line = (kept: "both" | "reply" | "note", resumes = true) =>
      pauseCheckpointLine({ safe: true, resumes, kept });
    expect(line("both")).toBe(
      "flow: ✓ safe to /clear — this question and flow's latest reply are saved.",
    );
    expect(line("reply")).toBe(
      "flow: ✓ safe to /clear — flow's latest reply is saved, and this window picks up from here.",
    );
    expect(line("note")).toBe(
      "flow: ✓ safe to /clear — your place is saved, and this window picks up from here.",
    );
    for (const kept of ["both", "reply", "note"] as const) {
      expect(line(kept, false)).toBe(
        "flow: ✓ safe to /clear — the notes carry over, and nothing restarts by itself.",
      );
    }
  });

  it("maps a failure to plain words and keeps the raw error out of the line", () => {
    const err = (code: string) =>
      Object.assign(new Error(`${code}: open '/x/y/.tmp'`), { code });
    const reasons = ["ENOSPC", "EACCES", "EPERM", "EIO"].map((c) => {
      const r = pauseSaveFailure(err(c));
      return r.safe ? "" : r.reason;
    });
    expect(reasons).toEqual([
      "the disk is full",
      "flow has no permission to write its notes",
      "flow has no permission to write its notes",
      "flow could not write its notes",
    ]);
    const line = pauseCheckpointLine(pauseSaveFailure(err("ENOSPC")));
    expect(line).toBe(
      'flow: ✗ do not /clear yet — this stop could not be saved (the disk is full); clearing now could lose this question. Say "checkpoint this" to retry.',
    );
    expect(line).not.toContain("/x/y");
  });
});

describe("composePauseNote", () => {
  it("drops other-phase automatic items and the old latest reply, keeping the supervisor's text", () => {
    const first = composePauseNote(null, "plan-pending-review", "Q1?");
    const live = `${first}- [one-time] approved\n`;
    const next = composePauseNote(
      live,
      "approval-pending-clarification",
      "Q2?",
    );
    expect(next).toContain("approved");
    expect(next).not.toContain("Q1?");
    expect(next).toContain("Open question at approval-pending-clarification");
  });

  it("is idempotent when the same reply is saved again", () => {
    const once = composePauseNote(null, "gated", "Q?", {
      question: "Gate text",
    });
    const twice = composePauseNote(once, "gated", "Q?", {
      question: "Gate text",
    });
    expect(twice).toBe(once);
  });

  it("skips a latest reply whose whole text is already an item, but not one that is merely a substring", () => {
    const same = composePauseNote(null, "gated", "tick each step", {
      question: "tick each step",
    });
    expect(same).not.toContain("flow's latest reply");
    const own = composePauseNote(
      "tick each step\n",
      "gated",
      "tick each step",
      {
        question: "PR gated",
      },
    );
    expect(own).not.toContain("flow's latest reply");
    const part = composePauseNote(null, "gated", "tick each step", {
      question: "PR gated\ntick each step",
    });
    expect(part).toContain("flow's latest reply");
  });

  it("re-saves a kept question that was cut without cutting it twice, but cuts a fresh one that begins with the cut mark", () => {
    const long = `${"x".repeat(5200)} END`;
    const first = composePauseNote(null, "gated", "short");
    const cutFirst = composePauseNote(null, "gated", "r", { question: long });
    expect(cutFirst.match(/\[start cut\]/g)).toHaveLength(1);
    const again = composePauseNote(cutFirst, "gated", "r2");
    expect(again.match(/\[start cut\]/g)).toHaveLength(1);
    const fresh = composePauseNote(first, "plan", "r", {
      question: "[start cut]\nuser text",
    });
    expect(fresh).toContain("[start cut]\n  user text");
  });
});

function featureInputs(
  state: PipelineState,
  o: { planExists?: boolean; prNone?: boolean; noWorktree?: boolean } = {},
): Inputs {
  return {
    slug: SLUG,
    state,
    worktree: o.noWorktree
      ? { kind: "absent-from-state" }
      : { kind: "present", path: wt },
    planExists: o.planExists ?? true,
    checkpointExists: isCheckpointUsable(state, dir),
    checkpointMarkerExists: hasMarker(),
    checkpointPath: checkpointBodyPath(SLUG, dir),
    pr: o.prNone
      ? { kind: "none" }
      : { kind: "found", state: "OPEN", number: 7, url: "https://x/pull/7" },
    hasSkillAdditions: false,
    ciState: { kind: "all-terminal" },
    headCommit: { subject: "chore: x", body: "" },
  } as Inputs;
}

function epicInputs(state: PipelineState): EpicInputs {
  return {
    slug: SLUG,
    state,
    worktree: { kind: "present", path: wt },
    pr: {
      kind: "found",
      state: "OPEN",
      number: 7,
      url: "u",
    } as EpicInputs["pr"],
    checkpointExists: isCheckpointUsable(state, dir),
  };
}

/** Runs the real SessionStart hook for a `/clear` against the saved files. */
async function clearWindow(kind: PipelineKind): Promise<string[]> {
  const dispatched: string[] = [];
  const deps: HookDeps = {
    readStdin: async () => "",
    flowSlugEnv: SLUG,
    tmuxPaneEnv: "%0",
    emitContext: () => {},
    loadState: (slug) => readState(slug, dir),
    markerExists: () => hasMarker(),
    readCheckpointBody: () =>
      fs.existsSync(checkpointBodyPath(SLUG, dir)) ? body() : null,
    retireCheckpoint: () => {},
    renderHistory: async () => null,
    resolveKind: () => kind,
    dispatchResume: (_slug, _kind, mode) => {
      dispatched.push(mode);
    },
  };
  await runSessionStart(deps);
  return dispatched;
}

describe("save, clear, resume round trip for every owner pause", () => {
  const OWNER_PAUSES = [...TERMINAL_PHASES, ...PENDING_PHASES].filter(
    isOwnerPausePhase,
  );

  type Row = {
    kind: PipelineKind;
    expected: string;
    planExists?: boolean;
    prNone?: boolean;
    noWorktree?: boolean;
  };
  const FEATURE: Record<string, Row> = {
    merged: { kind: "feature", expected: "terminal" },
    cancelled: { kind: "feature", expected: "terminal" },
    gated: { kind: "feature", expected: "gated-feedback" },
    "needs-human": {
      kind: "feature",
      expected: "awaiting-human",
      prNone: true,
    },
    "plan-pending-review": { kind: "feature", expected: "step-4" },
    "plan-pending-interview": {
      kind: "feature",
      expected: "step-3",
      planExists: false,
    },
    "triaged-no-change": {
      kind: "feature",
      expected: "terminal",
      noWorktree: true,
    },
    "triage-pending-clarification": {
      kind: "feature",
      expected: "step-1",
      noWorktree: true,
    },
    "triage-pending-interview": {
      kind: "feature",
      expected: "step-1",
      noWorktree: true,
    },
    "approval-pending-clarification": { kind: "feature", expected: "step-4" },
    "browser-retry-pending": { kind: "feature", expected: "browser-retry" },
    "checkpoint-pending-clear": {
      kind: "feature",
      expected: "step-5",
      prNone: true,
    },
    "epic-approved": { kind: "epic-design", expected: "terminal" },
    "epic-design-pending-review": {
      kind: "epic-design",
      expected: "checkpoint",
    },
  };

  it("lists a row for every owner-pause phase", () => {
    expect([...OWNER_PAUSES].sort()).toEqual(Object.keys(FEATURE).sort());
  });

  it.each(Object.keys(FEATURE))(
    "%s: saved, usable, and resumed as expected",
    async (phase) => {
      const row = FEATURE[phase];
      const reply = `**TLDR:** pause at ${phase}\n\n**Next action:** reply go`;
      seed(phase, {
        kind: row.kind,
        worktree: row.noWorktree ? undefined : wt,
      });
      const r = ensurePauseCheckpoint(
        {
          slug: SLUG,
          kind: row.kind,
          message: reply,
          turnStartedAt: turnStart(),
          priorPause: null,
        },
        dir,
      );
      expect(r.safe, phase).toBe(true);
      const state = readState(SLUG, dir)!;
      expect(isCheckpointUsable(state, dir), phase).toBe(true);

      // `r.resumes` words the line and arms the marker; the real hook must
      // start a turn after /clear exactly when it says so.
      const resumes =
        !FINISHED_PHASE_SET.has(phase) && phase !== "triaged-no-change";
      const kept = phase === "checkpoint-pending-clear" ? "reply" : "both";
      expect(r, phase).toEqual({ safe: true, resumes, kept });
      expect(hasMarker(), phase).toBe(resumes);
      expect(await clearWindow(row.kind), phase).toEqual(
        resumes ? ["resume"] : [],
      );

      const resumeAt =
        row.kind === "epic-design"
          ? decideEpic(epicInputs(state)).epicResumeAt
          : decide(featureInputs(state, row)).resumeAt;
      expect(resumeAt, phase).toBe(row.expected);

      const ownerWaiting = ![
        "merged",
        "cancelled",
        "epic-approved",
        "triaged-no-change",
      ].includes(phase);
      if (ownerWaiting) expect(resumeAt, phase).not.toBe("terminal");

      if (!FINISHED_PHASE_SET.has(phase)) {
        const history = loadAndRenderHistory(SLUG, {
          stateDir: dir,
          kind: row.kind,
        });
        expect(history?.doc.active, phase).toContain(`pause at ${phase}`);
      }
    },
  );
});
