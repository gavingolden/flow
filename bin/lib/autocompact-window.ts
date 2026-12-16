// Import-free on purpose: bin/lib/launch-config.ts imports this module.

export const AUTO_COMPACT_EXPECTED =
  "auto, or a size of at least 100k such as 600k, 1M, 600000, or 600 (thousands)";

/** The token to pass to `claude --autocompact`, or undefined when Claude Code
 * would refuse it. Accepts a string or a whole JSON number. */
export function parseAutoCompactWindow(raw: unknown): string | undefined {
  let text: string;
  if (typeof raw === "string") text = raw.trim();
  else if (typeof raw === "number" && Number.isInteger(raw)) text = String(raw);
  else return undefined;

  if (text.toLowerCase() === "auto") return "auto";
  const match = /^(\d+)([kKmM]?)$/.exec(text);
  if (!match) return undefined;
  const n = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === "k") return n >= 100 ? text : undefined;
  if (unit === "m") return n >= 1 ? text : undefined;
  return (n >= 100 && n <= 1000) || n >= 100000 ? text : undefined;
}
