/**
 * Files whose change a revert cannot undo: infrastructure definitions,
 * workflow files, and migrations that drop or truncate data. Pure matcher; the
 * caller decides what a hit means.
 */

export type OneWayPathClass =
  | "infrastructure"
  | "workflow"
  | "migration-destructive";

export const DESTRUCTIVE_STATEMENT_RE =
  /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA|INDEX|COLUMN)|TRUNCATE)\b/i;

const INFRA_SEGMENTS = new Set(["terraform", "infra", "infrastructure"]);

export function matchOneWayPath(
  path: string,
  changedLines?: string[],
): OneWayPathClass | null {
  const norm = path.replace(/^\.\//, "");
  const segments = norm.split("/");
  const dirs = segments.slice(0, -1);
  if (/\.(?:tf|tfvars|hcl)$/.test(norm)) return "infrastructure";
  if (dirs.some((s) => INFRA_SEGMENTS.has(s))) return "infrastructure";
  if (norm.startsWith(".github/workflows/")) return "workflow";
  if (
    norm.endsWith(".sql") &&
    dirs.includes("migrations") &&
    changedLines?.some((l) => DESTRUCTIVE_STATEMENT_RE.test(l))
  ) {
    return "migration-destructive";
  }
  return null;
}

export function planOneWayPaths(paths: string[]): string[] {
  return paths.filter((p) => matchOneWayPath(p) !== null);
}
