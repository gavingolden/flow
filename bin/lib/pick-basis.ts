/** The `[anchor: …]` tag on an interview pick line: finding it, stripping it, and deciding whether it names a basis. */

export type Anchor = { start: number; end: number; text: string };

const ANCHOR_OPENER = "[anchor:";

const PLACEHOLDERS = [
  "<ref>",
  "<path>",
  "<path:line>",
  "<pattern>",
  "<where>",
  "<result>",
  "<words>",
  "<factor>",
  "<level>",
  "<named evidence>",
  "<quote>",
  "<basis>",
];

function nextOpener(line: string, from: number, skipQuoted = false): number {
  const opener = skipQuoted
    ? /(?<!")\[(?:confidence|anchor):/gi
    : /\[(?:confidence|anchor):/gi;
  opener.lastIndex = from;
  return opener.exec(line)?.index ?? line.length;
}

function bracketsBalanced(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === "[") depth++;
    else if (c === "]" && --depth < 0) return false;
  }
  return depth === 0;
}

/** Index of the `]` closing the tag, or -1 when another tag or the line end comes first. */
function closingBracket(line: string, from: number, quotes: boolean): number {
  let depth = 0;
  let opener = nextOpener(line, from, quotes);
  for (let i = from; i < opener; i++) {
    const c = line[i];
    if (quotes && c === '"') {
      const close = line.indexOf('"', i + 1);
      if (close === -1) continue;
      if (close < opener) {
        i = close;
      } else if (bracketsBalanced(line.slice(i + 1, close))) {
        // A whole tag quoted mid-search; a stray quote's span has the anchor's lone `]`.
        i = close;
        opener = nextOpener(line, close + 1, true);
      }
    } else if (c === "[") {
      depth++;
    } else if (c === "]") {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

export function findAnchor(line: string, from = 0): Anchor | null {
  const opener = /\[anchor:/gi;
  opener.lastIndex = from;
  const found = opener.exec(line);
  if (!found) return null;
  const body = found.index + ANCHOR_OPENER.length;
  let close = closingBracket(line, body, true);
  if (close === -1) close = closingBracket(line, body, false);
  if (close === -1) close = line.indexOf("]", body);
  if (close === -1) return null;
  return {
    start: found.index,
    end: close + 1,
    text: line.slice(body, close).trim(),
  };
}

export function stripAnchors(line: string): string {
  let out = "";
  let from = 0;
  for (let a = findAnchor(line); a; a = findAnchor(line, from)) {
    out += line.slice(from, a.start).trimEnd();
    from = a.end;
  }
  const rest = line.slice(from);
  const unclosed = rest.search(/\[anchor:/i);
  return out + (unclosed === -1 ? rest : rest.slice(0, unclosed).trimEnd());
}

export function pickBasis(line: string): string | null {
  const text = findAnchor(line)?.text ?? "";
  const lower = text.toLowerCase();
  if (lower === "" || lower === "none" || lower === "n/a") return null;
  if (PLACEHOLDERS.some((p) => lower.includes(p))) return null;
  const unquoted = text.replace(/"[^"]*"/g, "");
  if (nextOpener(unquoted, 0) < unquoted.length) return null;
  const unfilled = (unquoted.match(/<[^<>]*>/g) ?? []).some((slot) =>
    /^<[a-z][^<>]*\s/i.test(slot),
  );
  return unfilled ? null : text;
}
