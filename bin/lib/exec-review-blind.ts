import { createHash } from "node:crypto";
import { pickBasis, stripAnchors } from "./pick-basis";

export type RoundQuestion = {
  id: string;
  pick: string | null;
  freeformPick: string | null;
  options: Array<{ letter: string; text: string }>;
  text: string;
};

export type BlindRound =
  | { ok: true; text: string; questions: RoundQuestion[] }
  | {
      ok: false;
      reason: "questions-unreadable" | "brief-not-blind";
      detail: string;
    };

type Block = { id: string; start: number; end: number; open: boolean };

const QUESTION_START = /^\s*Q(\d+)\.\s/;
const HEADING = /^\s{0,3}#{1,6}\s/;
const SECTION_END =
  /^\s*(Resolved without asking|GOAL:|CHOSEN SOLUTION:|NOT CHOSEN:|LEFT OPEN:)/;
const OPTION_LINE = /^\s*([a-z])\)\s/;
const PREFIX = String.raw`^\s*(?:[-*]\s+)?(?:\*\*)?`;
const RECOMMENDED_LINE = new RegExp(`${PREFIX}Recommended:(?:\\*\\*)?`);
const MARKER_LINE = new RegExp(
  `${PREFIX}(?:Recommended|Flips if|Goal as I read it|Stakes):(?:\\*\\*)?`,
);
const STRIPPED_LINE = new RegExp(
  `${PREFIX}(?:Recommended|Flips if|Goal as I read it):(?:\\*\\*)?`,
);
const PICK_LETTER = new RegExp(
  `${PREFIX}Recommended:(?:\\*\\*)?\\s*([a-z])\\s*[—–-]`,
  "i",
);
const PICK_NONE = new RegExp(
  `${PREFIX}Recommended:(?:\\*\\*)?\\s*none\\b`,
  "i",
);
// Narrower than PICK_NONE: "none of these — x" is a real pick and needs a basis.
const PICK_NONE_OPEN = new RegExp(
  `${PREFIX}Recommended:(?:\\*\\*)?\\s*none(?=\\s*(?:[—–-]\\s*genuinely open\\b|\\[(?:confidence|anchor):|$))`,
  "i",
);
const INLINE_STRIP = /\s*(?:\(recommended\)|\[confidence:[^\]]*\])/gi;
const INLINE_SURVIVOR = /\(\s*recommended\s*\)|\[confidence:/i;

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function stripInline(line: string): string {
  return stripAnchors(line).replace(INLINE_STRIP, "");
}

function findBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let current: Block | null = null;
  lines.forEach((line, i) => {
    const start = QUESTION_START.exec(line);
    if (start || HEADING.test(line) || SECTION_END.test(line)) {
      if (current) {
        current.end = i;
        blocks.push(current);
        current = null;
      }
    }
    if (start)
      current = {
        id: `Q${start[1]}`,
        start: i,
        end: lines.length,
        open: false,
      };
  });
  if (current) blocks.push(current);
  for (const b of blocks) {
    b.open = lines.slice(b.start, b.end).some((l) => /still-open/i.test(l));
  }
  return blocks;
}

function isDropped(lines: string[], from: number, to: number): boolean[] {
  const dropped = new Array<boolean>(lines.length).fill(false);
  for (let i = from; i < to; i++) {
    if (!STRIPPED_LINE.test(lines[i])) continue;
    dropped.fill(true, i, wrapEnd(lines, i, to));
  }
  return dropped;
}

/** End (exclusive) of the line at `i` plus its deeper-indented wrapped lines. */
function wrapEnd(lines: string[], i: number, to: number): number {
  const base = indentOf(lines[i]);
  let j = i + 1;
  for (; j < to; j++) {
    const next = lines[j];
    if (next.trim() === "" || OPTION_LINE.test(next) || MARKER_LINE.test(next))
      break;
    if (QUESTION_START.test(next) || indentOf(next) <= base) break;
  }
  return j;
}

function shapeError(lines: string[], blocks: Block[]): string | null {
  const open = blocks.filter((b) => b.open);
  if (open.length === 0) return "no open question in the digest";
  for (const b of open) {
    const body = lines.slice(b.start + 1, b.end);
    const dropped = isDropped(body, 0, body.length);
    const carries = body.some((l, i) => l.trim() !== "" && !dropped[i]);
    if (!carries) return `${b.id} has only its title`;
    if (!body.some((l) => RECOMMENDED_LINE.test(l)))
      return `${b.id} has no Recommended: line`;
  }
  return null;
}

// Save-time only: in shapeError it would make older rounds unreadable to the manager.
function basisError(lines: string[], blocks: Block[]): string | null {
  for (const b of blocks.filter((x) => x.open)) {
    const rec = lines
      .slice(b.start + 1, b.end)
      .find((l) => RECOMMENDED_LINE.test(l));
    if (
      rec === undefined ||
      PICK_NONE_OPEN.test(rec) ||
      pickBasis(rec) !== null
    )
      continue;
    return `${b.id}'s Recommended: line names no basis; add [anchor: …] on that same line, a wrapped second line does not count (a file read, a search result, the owner's words, a trade-off, taste, or a guess labelled as one)`;
  }
  return null;
}

export function roundShape(
  digest: string,
): { ok: true } | { ok: false; reason: string } {
  const lines = digest.split("\n");
  const blocks = findBlocks(lines);
  const err = shapeError(lines, blocks) ?? basisError(lines, blocks);
  return err ? { ok: false, reason: err } : { ok: true };
}

function readQuestion(
  lines: string[],
  b: Block,
  dropped: boolean[],
): RoundQuestion {
  const body = lines.slice(b.start, b.end);
  const rec = body.find((l) => RECOMMENDED_LINE.test(l)) ?? "";
  const letter = PICK_LETTER.exec(rec);
  const none = PICK_NONE.test(rec);
  const freeform = stripInline(rec.replace(RECOMMENDED_LINE, ""))
    .replace(/\s+[—–]\s+.*$/, "")
    .trim();
  const options: RoundQuestion["options"] = [];
  const kept: string[] = [];
  body.forEach((l, i) => {
    if (dropped[b.start + i]) return;
    const text = stripInline(l);
    kept.push(text);
    const opt = OPTION_LINE.exec(text);
    if (opt)
      options.push({
        letter: opt[1],
        text: text.replace(OPTION_LINE, "").trim(),
      });
  });
  return {
    id: b.id,
    pick: letter ? letter[1].toLowerCase() : null,
    freeformPick: letter || none || freeform === "" ? null : freeform,
    options,
    text: kept.join("\n").trimEnd(),
  };
}

/** Each open question's pick line: `saved` joins wrapped lines, `first` is its first line; both null when it has none. */
export function openPickLines(digest: string): Array<{
  id: string;
  saved: string | null;
  first: string | null;
  none: boolean;
}> {
  const lines = digest.split("\n");
  return findBlocks(lines)
    .filter((b) => b.open)
    .map((b) => {
      const at = lines.findIndex(
        (l, i) => i > b.start && i < b.end && RECOMMENDED_LINE.test(l),
      );
      if (at === -1) return { id: b.id, saved: null, first: null, none: false };
      const saved = lines
        .slice(at, wrapEnd(lines, at, b.end))
        .map((l) => l.trim())
        .join(" ");
      const none = PICK_NONE_OPEN.test(lines[at]);
      return { id: b.id, saved, first: lines[at], none };
    });
}

export function blindRound(digest: string): BlindRound {
  const lines = digest.split("\n");
  const blocks = findBlocks(lines);
  const shape = shapeError(lines, blocks);
  if (shape)
    return { ok: false, reason: "questions-unreadable", detail: shape };
  const dropped = new Array<boolean>(lines.length).fill(false);
  const openRanges = blocks.filter((b) => b.open);
  const inAnswered = new Array<boolean>(lines.length).fill(false);
  for (const b of blocks)
    if (!b.open) for (let i = b.start; i < b.end; i++) inAnswered[i] = true;
  const all = isDropped(lines, 0, lines.length);
  all.forEach((d, i) => {
    dropped[i] = d && !inAnswered[i];
  });
  const questions = openRanges.map((b) => readQuestion(lines, b, dropped));
  const inOpen = new Array<boolean>(lines.length).fill(false);
  for (const b of openRanges)
    for (let i = b.start; i < b.end; i++) inOpen[i] = true;
  const out: string[] = [];
  lines.forEach((l, i) => {
    if (dropped[i]) return;
    out.push(inOpen[i] ? stripInline(l) : l);
  });
  for (const q of questions) {
    if (q.text.split("\n").some((l) => RECOMMENDED_LINE.test(l))) {
      return {
        ok: false,
        reason: "brief-not-blind",
        detail: `${q.id} still carries a Recommended: line`,
      };
    }
    if (INLINE_SURVIVOR.test(q.text)) {
      return {
        ok: false,
        reason: "brief-not-blind",
        detail: `${q.id} still carries a pick marker`,
      };
    }
  }
  return { ok: true, text: out.join("\n"), questions };
}

export function roundFingerprint(questions: RoundQuestion[]): string {
  const sorted = [...questions].sort(
    (a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)),
  );
  const hash = createHash("sha256");
  for (const q of sorted)
    hash.update(`${q.id}\n${q.text.replace(/\s+/g, " ").trim()}\n`);
  return hash.digest("hex");
}

function seededRandom(seed: string): () => number {
  let state = createHash("sha256").update(seed).digest().readUInt32LE(0);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Reorders each open question's run of option lines by a shuffle seeded from `seed`; every option keeps its own letter and text, and a question with fewer than two options is left as it is. */
export function shuffleOptions(text: string, seed: string): string {
  const lines = text.split("\n");
  const out = [...lines];
  for (const b of findBlocks(lines).filter((x) => x.open)) {
    const random = seededRandom(`${seed}|${b.id}`);
    let i = b.start + 1;
    while (i < b.end) {
      if (!OPTION_LINE.test(lines[i])) {
        i++;
        continue;
      }
      const options: string[][] = [];
      let j = i;
      while (j < b.end && OPTION_LINE.test(lines[j])) {
        const base = indentOf(lines[j]);
        const group = [lines[j++]];
        while (
          j < b.end &&
          lines[j].trim() !== "" &&
          !OPTION_LINE.test(lines[j]) &&
          indentOf(lines[j]) > base
        ) {
          group.push(lines[j++]);
        }
        options.push(group);
      }
      if (options.length >= 2) {
        for (let k = options.length - 1; k > 0; k--) {
          const r = Math.floor(random() * (k + 1));
          [options[k], options[r]] = [options[r], options[k]];
        }
        out.splice(i, j - i, ...options.flat());
      }
      i = j;
    }
  }
  return out.join("\n");
}

/** Every question block's id and pipeline pick, open or answered, with nothing stripped: the picks a late opinion is compared with after the round moved on. */
export function allPicks(digest: string): RoundQuestion[] {
  const lines = digest.split("\n");
  const none = new Array<boolean>(lines.length).fill(false);
  return findBlocks(lines).map((b) => readQuestion(lines, b, none));
}
