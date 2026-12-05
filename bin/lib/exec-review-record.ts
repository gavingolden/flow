/**
 * Plan-review bookkeeping: the PR-body stamp for an approval.
 */

const STAMP_PREFIX = "- **Plan approved by the epic executive";

export function stampBullet(args: {
  decisionId: string;
  rationale: string;
  undo: string;
  slug: string;
  /** The resolved grant scope (`pipeline:x` / `epic:e` / `repo:r`), named in the withdraw command. */
  scope: string;
}): string {
  const one = (s: string) => s.replace(/\s+/g, " ").trim();
  const undo = one(args.undo).replace(/[.\s]*$/, ".");
  return (
    `${STAMP_PREFIX} under your grant (decision ${args.decisionId}):** ${one(args.rationale)} — confidence high, two-way door. ` +
    `Undo: ${undo} To stop it: reply redirect or cancel in the feature window (flow attach ${args.slug}); the PR still goes through review and the gate. ` +
    `To withdraw this grant: flow grant ${args.scope} --autonomy off.`
  );
}

export function upsertStamp(draft: string | null, bullet: string): string {
  const text = draft ?? "";
  const m = /^## Key decisions[ \t]*$/m.exec(text);
  if (!m) {
    const sep = text === "" ? "" : `${text.replace(/\s*$/, "")}\n\n`;
    return `${sep}## Key decisions\n\n${bullet}\n`;
  }
  const bodyStart = m.index + m[0].length;
  const next = /^## /m.exec(text.slice(bodyStart));
  const bodyEnd = next ? bodyStart + next.index : text.length;
  const lines = text
    .slice(bodyStart, bodyEnd)
    .split("\n")
    .filter((l) => !l.startsWith(STAMP_PREFIX));
  const body = lines.join("\n").replace(/\s*$/, "");
  return `${text.slice(0, bodyStart)}${body}\n${bullet}\n${next ? `\n${text.slice(bodyEnd)}` : ""}`;
}
