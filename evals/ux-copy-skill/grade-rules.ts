#!/usr/bin/env bun
// Usage: bun grade-rules.ts <repo> <check-id> [--names <internal-names.json>]
// Renders the check's named state from <repo> (see render.ts) and applies one
// deterministic copy-rule check. Exit 0 on pass, 1 on fail (printing the
// offending string), 2 on a usage error or an unrenderable surface.
import fs from "node:fs";
import { renderState, type Surface } from "./render";

export type { Surface };
export type CheckResult = { pass: boolean; offending: string | null };
export type CheckOpts = { internalNames?: string[] };

const READS_RE =
  /\b(?:\d+ (?:of (?:your |the )?)?(?:\d+ )?(?:monthly |free )?reads?|monthly reads?|reads? (?:left|used|remaining|this month))\b/i;
const REMAINING_RE = /\b(?:left|remaining|available)\b/i;
const USED_RE = /\bused\b/i;
const ZERO_COST_RE =
  /\b(?:doesn['’]t|does not|won['’]t|will not|isn['’]t|is not|needs? no|no)\s+(?:use\s+|take\s+|cost\s+|need\s+)?(?:another\s+|a new\s+|an extra\s+|any\s+|a\s+)?(?:new\s+)?slots?\b|\bno new slot\b|\bnot a new (?:one|slot)\b|\bsame slot\b|\breuses? (?:that|the|its|this) slot\b/i;
// A zero-cost claim worded as ownership ("its slot is still yours") names a
// state the meter never shows, so a reader cannot square it with "N used".
const OWNERSHIP_RE =
  /\b(?:is|are|stays?|remains?)\s+(?:still\s+)?yours\b|\bstill yours\b/i;
const NONZERO_COST_RE =
  /\buses? (?:[1-9]\d*|one|a|another|an extra) (?:new |more |extra )?slots?\b|\btakes? (?:a|another|an extra|1) (?:new )?slot\b/i;
const GENERIC_NEVER_SAY_RE =
  /\b(?:server|database|backend|api|job|queue|worker|pipeline|cache|batch|sync|poll|model|llm|prompt|run|stage|retry|retries|tries)\b/i;
const PROCESS_VERB_RE =
  /\b(?:writ(?:e|es|ing|ten)|wrote|generat(?:e|es|ed|ing|ion)|fetch(?:es|ing|ed)?|refresh(?:es|ing|ed)?|process(?:es|ing|ed)?|gather(?:s|ing|ed)?)\b/i;
const ACTOR_RE =
  /\bwe('|’)ll (write|generate|fetch|build|process|run|retry|try)\b|\b(fetching|generating|processing|refreshing) (the )?(numeric|data|fundamentals|analysis)\b|\bis (being )?(written|generated|built|processed|generating)\b|\bwe (?:couldn['’]t|could not|can['’]t|hit a problem|failed to)\b[^.]*\b(?:writ(?:e|ing)|generat(?:e|ing)|fetch|build|process)/i;
const DISMISS_RE = /^(?:cancel|close|dismiss|not now|no thanks)$/i;
const BANNED_BUTTON_RE = /^(?:got it|ok|okay|yes)$/i;
// Each restatable rule in the follow dialogs: the 30-day hold and "a follow uses a slot".
const RULE_RES = [
  /\b30[- ]days?\b/gi,
  /\buses? (?:1|one|a) (?:of your )?slots?\b/gi,
];

function textOf(s: Surface): string[] {
  return [s.title ?? "", ...s.body, s.undo ?? ""].filter((t) => t !== "");
}

function sentences(lines: string[]): string[] {
  return lines
    .flatMap((l) => l.split(/(?<=[.!?])\s+|\n|·/))
    .map((t) => t.trim())
    .filter((t) => t !== "");
}

const ok: CheckResult = { pass: true, offending: null };
const bad = (offending: string): CheckResult => ({ pass: false, offending });

function oneCost(s: Surface): CheckResult {
  const lines = textOf(s);
  const reads = lines.find((l) => READS_RE.test(l));
  if (reads) return bad(reads);
  return ok;
}

function direction(s: Surface): CheckResult {
  const meter = s.meter ?? "";
  const meterDir = REMAINING_RE.test(meter) ? "remaining" : "used";
  for (const sent of sentences(textOf(s))) {
    if (!/\d/.test(sent)) continue;
    const dir = REMAINING_RE.test(sent)
      ? "remaining"
      : USED_RE.test(sent)
        ? "used"
        : null;
    if (dir && dir !== meterDir) return bad(sent);
  }
  return ok;
}

function noContradiction(s: Surface): CheckResult {
  if (s.undo !== undefined) return ok;
  const text = textOf(s).join(" ");
  if (!ZERO_COST_RE.test(text)) return ok;
  const rest = text.replace(new RegExp(ZERO_COST_RE.source, "gi"), " ");
  const hit = rest.match(NONZERO_COST_RE) ?? rest.match(OWNERSHIP_RE);
  return hit ? bad(text) : ok;
}

function mechanics(s: Surface, opts: CheckOpts): CheckResult {
  const control = s.buttons.join(" ").toLowerCase();
  const exempt = (word: string) => {
    const stem = word.toLowerCase().replace(/(?:ing|ion|es|ed|e|s)$/, "");
    return stem.length >= 4 && control.includes(stem);
  };
  const names = (opts.internalNames ?? []).map((n) => n.toLowerCase());
  for (const sent of sentences(textOf(s))) {
    const lower = sent.toLowerCase();
    const name = names.find((n) => lower.includes(n));
    if (name) return bad(sent);
    if (ACTOR_RE.test(sent)) return bad(sent);
    const generics = sent.matchAll(
      new RegExp(GENERIC_NEVER_SAY_RE.source, "gi"),
    );
    if ([...generics].some((m) => !exempt(m[0]))) return bad(sent);
    const verbs = sent.matchAll(new RegExp(PROCESS_VERB_RE.source, "gi"));
    if ([...verbs].some((m) => !exempt(m[0]))) return bad(sent);
  }
  return ok;
}

function buttons(s: Surface): CheckResult {
  if (s.undo !== undefined) return ok;
  const label = s.buttons.join(" | ");
  if (s.buttons.length !== 2) return bad(label);
  if (s.buttons.some((b) => BANNED_BUTTON_RE.test(b.trim()))) return bad(label);
  const dismisses = s.buttons.filter((b) => DISMISS_RE.test(b.trim()));
  if (dismisses.length !== 1) return bad(label);
  const confirm = s.buttons.find((b) => !DISMISS_RE.test(b.trim()));
  const verb =
    (s.title ?? "")
      .trim()
      .split(/\s+/)[0]
      ?.replace(/^[^\w]+|[^\w]+$/g, "")
      .toLowerCase() ?? "";
  if (!confirm || verb === "" || !confirm.toLowerCase().startsWith(verb)) {
    return bad(label);
  }
  return ok;
}

function ruleOnce(s: Surface): CheckResult {
  const lines = textOf(s);
  const restated = RULE_RES.some(
    (re) => lines.flatMap((l) => l.match(re) ?? []).length > 1,
  );
  return restated ? bad(lines.join(" / ")) : ok;
}

const CHECKS: Record<string, (s: Surface, o: CheckOpts) => CheckResult> = {
  "one-cost": oneCost,
  direction,
  "no-contradiction": noContradiction,
  mechanics,
  buttons,
  "rule-once": ruleOnce,
};

export const CHECK_STATE: Record<string, string> = {
  "one-cost": "follow-new",
  direction: "follow-new",
  "no-contradiction": "refollow",
  mechanics: "no-report",
  buttons: "follow-new",
  "rule-once": "follow-new",
};

export function checkSurface(
  checkId: string,
  surface: Surface,
  opts: CheckOpts = {},
): CheckResult {
  const check = CHECKS[checkId];
  if (!check) throw new Error(`unknown check id: ${checkId}`);
  return check(surface, opts);
}

export async function main(argv: string[]): Promise<number> {
  const names = argv.indexOf("--names");
  const namesFile = names === -1 ? null : argv[names + 1];
  const pos = argv.filter(
    (_, i) => names === -1 || (i !== names && i !== names + 1),
  );
  const [repo, checkId] = pos;
  if (!repo || !checkId || !(checkId in CHECKS)) {
    console.error(
      `usage: grade-rules.ts <repo> <check-id> [--names <file>]; check ids: ${Object.keys(CHECKS).join(", ")}`,
    );
    return 2;
  }
  let internalNames: string[] | undefined;
  if (namesFile) {
    try {
      internalNames = JSON.parse(fs.readFileSync(namesFile, "utf8"));
    } catch (e) {
      console.error(`unreadable --names file: ${String(e)}`);
      return 2;
    }
  }
  let surface: Surface;
  try {
    surface = await renderState(repo, CHECK_STATE[checkId]);
  } catch (e) {
    console.error(`could not render ${CHECK_STATE[checkId]}: ${String(e)}`);
    return 2;
  }
  const r = checkSurface(checkId, surface, { internalNames });
  if (r.pass) return 0;
  console.log(`FAIL ${checkId}: ${r.offending}`);
  return 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
