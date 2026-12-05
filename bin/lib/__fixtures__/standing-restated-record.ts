/**
 * Neutral fixture mirroring the structure of a long pipeline whose standing
 * instructions were restated in every later note: nine notes, ten distinct
 * standing texts, two revoked. Text is generated filler padded to a measured
 * length; identical restatements are byte-identical.
 */

import { parseNoteItems } from "../checkpoint-decisions";
import { noteSha, type HistoryEvent } from "../checkpoint-history";

export type RestatedNote = Extract<HistoryEvent, { type: "note" }>;

type Line =
  | { tag: "one-time"; label: string; len: number }
  | { tag: "standing"; label: string; len: number }
  | { tag: "revoke"; id: number; len: number };

function filler(label: string, len: number): string {
  const unit = `standing rule ${label} `;
  return unit.repeat(Math.ceil(len / unit.length)).slice(0, len - 1) + ".";
}

function render(line: Line): string {
  if (line.tag === "revoke") {
    return `- [revoke S${line.id}] ${filler(`revoke-${line.id}`, line.len)}`;
  }
  return `- [${line.tag}] ${filler(line.label, line.len)}`;
}

const S = (n: number, len: number): Line => ({
  tag: "standing",
  label: `s${n}`,
  len,
});
const once = (label: string, lens: number[]): Line[] =>
  lens.map((len, k) => ({ tag: "one-time", label: `${label}-${k}`, len }));

const REVOKES: Line[] = [
  { tag: "revoke", id: 3, len: 106 },
  { tag: "revoke", id: 5, len: 88 },
];
const LATE_STANDING: Line[] = [
  S(6, 292),
  S(7, 434),
  S(8, 331),
  S(9, 327),
  S(10, 467),
];
const EARLY_RESTATED: Line[] = [S(1, 178), S(2, 158), S(3, 260)];
const NINE = [789, 634, 813, 353, 347, 232, 626, 224, 484];

export function restatedRecord(
  opts: { withRevokes?: boolean } = {},
): RestatedNote[] {
  const withRevokes = opts.withRevokes ?? true;
  const revokes = withRevokes ? REVOKES : [];
  const late = (label: string, lens: number[]): Line[] => [
    ...revokes,
    ...LATE_STANDING,
    ...once(label, lens),
  ];
  const bodies: Array<{ site: RestatedNote["site"]; lines: Line[] }> = [
    { site: "plan-review", lines: once("n1", [105]) },
    { site: "plan-review", lines: once("n2", [240]) },
    { site: "plan-review", lines: once("n3", [149]) },
    {
      site: "manual",
      lines: [
        ...once("n4a", [536]),
        ...EARLY_RESTATED,
        ...once("n4b", [450, 70, 266]),
      ],
    },
    {
      site: "manual",
      lines: [
        ...once("n5a", [105]),
        S(4, 1327),
        S(5, 232),
        ...EARLY_RESTATED,
        ...once("n4b", [450, 70, 266]),
      ],
    },
    {
      site: "manual",
      lines: [
        ...once("n6a", [321]),
        S(4, 1327),
        S(5, 232),
        ...EARLY_RESTATED,
        ...once("n6b", [525, 70, 345]),
      ],
    },
    { site: "manual", lines: late("n7", NINE) },
    { site: "manual", lines: late("n7", [...NINE, 300, 410, 520]) },
    { site: "manual", lines: late("n7", [...NINE, 300, 410, 520, 260]) },
  ];
  return bodies.map(({ site, lines }, n) => {
    const body = `${lines.map(render).join("\n")}\n`;
    return {
      type: "note",
      at: `2026-11-0${n + 1}T00:00:00Z`,
      phase: "implementing",
      site,
      sha: noteSha(body),
      body,
      items: parseNoteItems(body),
    };
  });
}
