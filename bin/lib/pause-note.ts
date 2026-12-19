/**
 * The pure text half of the automatic owner-pause note: the supervisor's own
 * text first, then two automatic `- [one-time]` items, each with every line
 * indented so no saved line can parse as a tagged item. No I/O here.
 */

import type { PauseSlots } from "./pause-capture";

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

export function renderSlots(p: PauseSlots): string {
  return SLOT_LABELS.filter(([k]) => typeof p[k] === "string" && p[k] !== "")
    .map(([k, label]) => `**${label}:** ${p[k] as string}`)
    .join("\n");
}

// A cut keeps the END of the text: questions and next actions come last. Only
// a question kept from an existing note may already carry the cut mark.
function cap(text: string, max: number, kept = false): string {
  const t = text.trim();
  if (kept && t.startsWith(CUT_MARK)) return t;
  return t.length <= max ? t : `${CUT_MARK}${t.slice(-max)}`;
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((l) => (l.trim() === "" ? "" : `  ${l}`))
    .join("\n");
}

type Auto = { kind: "question" | "latest"; phase: string; text: string };

export function splitNote(live: string): { own: string; autos: Auto[] } {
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

/** True when a note holds no supervisor text, only automatic items. */
export function holdsOnlyAutomaticItems(body: string): boolean {
  const { own, autos } = splitNote(body);
  return own === "" && autos.length > 0;
}

function questionItem(phase: string, text: string, kept: boolean): string {
  return `- [one-time] Open question at ${phase} (saved automatically; a record of what was asked, it approves nothing):\n${indent(cap(text, QUESTION_CAP, kept))}`;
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
  const seen: string[] = own === "" ? [] : [own];
  if (!opts.latestOnly) {
    const text = keptQ ? keptQ.text : (opts.question ?? message).trim();
    items.push(questionItem(phase, text, keptQ !== undefined));
    seen.push(cap(text, QUESTION_CAP, keptQ !== undefined));
  }
  if (!seen.includes(cap(reply, QUESTION_CAP))) {
    items.push(latestItem(phase, reply));
  }
  return `${[own, ...items].filter((s) => s !== "").join("\n\n")}\n`;
}
