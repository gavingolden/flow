import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkpointMarkerPath,
  consumeCheckpoint,
  probeCheckpointBody,
} from "../flow-checkpoint";
import { decide, type Inputs } from "../flow-resume-decide";
import { decide as decideEpic } from "../flow-epic-resume-decide";
import { parseNoteItems } from "./checkpoint-decisions";
import {
  checkpointBodyPath,
  checkpointDir,
  isCheckpointUsable,
} from "./checkpoint-freshness";
import { loadAndRenderHistory } from "./checkpoint-history-load";
import { isOwnerPausePhase } from "./close-verdict";
import {
  composePauseNote,
  ensurePauseCheckpoint,
  pauseCheckpointLine,
} from "./pause-checkpoint";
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
    priorPause?: Parameters<typeof ensurePauseCheckpoint>[0]["priorPause"];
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
    expect(r).toEqual({ safe: true, resumes: true });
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
    expect(save()).toEqual({ safe: true, resumes: true });
    expect(save({ message: "again" })).toEqual({ safe: true, resumes: true });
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
      expect(r, phase).toEqual({ safe: true, resumes: false });
      expect(hasMarker(), phase).toBe(false);
      expect(probeCheckpointBody(SLUG, dir), phase).toBe(true);
      expect(pauseCheckpointLine(r)).toBe(
        "flow: ✓ safe to /clear — the notes carry over, and nothing restarts by itself.",
      );
    }
  });

  it("saves triaged-no-change with no marker", () => {
    seed("triaged-no-change", { worktree: undefined });
    expect(save()).toEqual({ safe: true, resumes: false });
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
    expect(save()).toEqual({ safe: true, resumes: false });
    expect(hasMarker()).toBe(false);
    expect(save({ turnStartedAt: laterTurn() })).toEqual({
      safe: true,
      resumes: true,
    });
    expect(hasMarker()).toBe(true);
  });

  it("resumes at needs-human only when the worktree and kind are trustworthy", () => {
    seed("needs-human", { worktree: undefined });
    expect(save()).toEqual({ safe: true, resumes: false });

    seed("needs-human", { worktree: path.join(wt, "gone") });
    expect(save()).toEqual({ safe: true, resumes: false });

    seed("needs-human", { launcher: "tmux" });
    expect(save({ kind: null })).toEqual({ safe: true, resumes: false });

    seed("needs-human", { launcher: "tmux" });
    expect(save({ kind: "feature" })).toEqual({ safe: true, resumes: true });

    seed("needs-human", { launcher: "plain" });
    expect(save({ kind: null })).toEqual({ safe: true, resumes: true });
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
      /^flow: ✗ do not \/clear yet — this stop could not be saved \(.{1,120}\)\. Say "checkpoint this" to retry\.$/,
    );
  });

  it("reports a missing state and a missing reply", () => {
    expect(save()).toEqual({ safe: false, reason: "state-missing" });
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
    ).toEqual({ safe: false, reason: "no reply text to save" });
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
    expect(r).toEqual({ safe: true, resumes: true });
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
    });
    expect(body()).toBe(approvedNote);

    const state = readState(SLUG, dir)!;
    expect(body()).toContain("Open question at plan-pending-review");
    expect(body()).not.toContain("Open question at checkpoint-pending-clear");
    const r = decide(featureInputs(state, { prNone: true }));
    expect(r.resumeAt).toBe("step-5");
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

  it("does not repeat a reply already in the note word for word", () => {
    const once = composePauseNote(null, "gated", "Q?", {
      question: "Gate text",
    });
    const twice = composePauseNote(once, "gated", "Q?", {
      question: "Gate text",
    });
    expect(twice).toBe(once);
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
    (phase) => {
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

      const resumeAt =
        row.kind === "epic-design"
          ? decideEpic({
              slug: SLUG,
              state,
              worktree: { kind: "present", path: wt },
              pr: { kind: "found", state: "OPEN", number: 7, url: "u" },
              checkpointExists: true,
            } as never).epicResumeAt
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
