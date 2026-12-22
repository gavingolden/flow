/**
 * Validate the record of a lost agent and its retry, and render the PR-body
 * note from those records.
 */
import { flattenDetail, type AgentFailure } from "./agent-failure";

export type Cause = AgentFailure["cause"];

export type RetryRecord = {
  site: "coder" | "consolidator" | `lens:${string}`;
  firstRequestId: string | null;
  retryRequestId: string | null;
  model: string | null;
  shape: "stripped" | "collapsed" | "delegated" | "none";
  paddedFiles: string[];
  droppedGuidance: string[];
  outcome:
    | "retrying"
    | "recovered"
    | "lost"
    | "not-retried"
    | "proactive-collapse";
  cause: Cause | null;
  retryCause: Cause | null;
  retried: boolean;
  detail: string | null;
  at: string;
};

export const SHAPES = ["stripped", "collapsed", "delegated", "none"];
const OUTCOMES = [
  "retrying",
  "recovered",
  "lost",
  "not-retried",
  "proactive-collapse",
];
const CAUSES = ["safeguards-stop", "other", "unknown"];

export const isSite = (v: unknown): v is RetryRecord["site"] =>
  typeof v === "string" &&
  (v === "coder" ||
    v === "consolidator" ||
    (v.startsWith("lens:") && v.length > 5));

const isStrArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");
const isStrOrNull = (v: unknown): boolean =>
  v === null || typeof v === "string";
const isCauseOrNull = (v: unknown): boolean =>
  v === null || (typeof v === "string" && CAUSES.includes(v));

export function validateRetryRecord(
  x: unknown,
): { ok: true; record: RetryRecord } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (typeof x !== "object" || x === null || Array.isArray(x)) {
    return fail("record must be an object");
  }
  const r = x as Record<string, unknown>;
  if (!isSite(r.site)) {
    return fail('site must be "coder", "consolidator" or "lens:<name>"');
  }
  for (const k of ["firstRequestId", "retryRequestId", "model", "detail"]) {
    if (!isStrOrNull(r[k])) return fail(`${k} must be string|null`);
  }
  if (typeof r.shape !== "string" || !SHAPES.includes(r.shape)) {
    return fail(`shape must be one of ${SHAPES.join(", ")}`);
  }
  if (typeof r.outcome !== "string" || !OUTCOMES.includes(r.outcome)) {
    return fail(`outcome must be one of ${OUTCOMES.join(", ")}`);
  }
  for (const k of ["cause", "retryCause"]) {
    if (!isCauseOrNull(r[k])) {
      return fail(`${k} must be null or one of ${CAUSES.join(", ")}`);
    }
  }
  if ((r.cause === null) !== (r.outcome === "proactive-collapse")) {
    return fail("cause is null for proactive-collapse and for nothing else");
  }
  if (typeof r.retried !== "boolean") return fail("retried must be boolean");
  for (const k of ["paddedFiles", "droppedGuidance"]) {
    if (!isStrArray(r[k])) return fail(`${k} must be string[]`);
  }
  if (typeof r.at !== "string" || r.at === "") {
    return fail("at must be a non-empty string");
  }
  return { ok: true, record: r as unknown as RetryRecord };
}

export function parseRetryLog(jsonl: string): RetryRecord[] {
  const records: RetryRecord[] = [];
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const v = validateRetryRecord(JSON.parse(line));
      if (v.ok) records.push(v.record);
    } catch {
      // invalid line: skipped by contract
    }
  }
  return records;
}

// A second `retrying` record does not close the first: that one's result was
// never recorded, and the note still has to say so.
export function latestBySite(records: RetryRecord[]): RetryRecord[] {
  const open = new Map<string, RetryRecord>();
  const superseded = new Set<RetryRecord>();
  for (const r of records) {
    if (r.outcome === "retrying") {
      open.set(r.site, r);
    } else if (r.outcome !== "proactive-collapse") {
      const earlier = open.get(r.site);
      if (earlier) superseded.add(earlier);
      open.delete(r.site);
    }
  }
  return records.filter((r) => !superseded.has(r));
}

export function agentName(site: RetryRecord["site"]): string {
  if (site === "coder") return "The code-edit agent";
  if (site === "consolidator") return "The review's combining step";
  return `The ${site.slice("lens:".length)} reviewer`;
}

export function causeText(cause: Cause | null, detail: string | null): string {
  if (cause === "safeguards-stop") return "a safety stop";
  if (cause === "other" && detail) return `"${flattenDetail(detail)}"`;
  return "cause unknown";
}

function outcomeText(r: RetryRecord, firstDetail: string | null): string {
  const first = causeText(r.cause, firstDetail);
  switch (r.outcome) {
    case "retrying":
      return `one automatic retry was started; its result was not recorded (first attempt: ${first})`;
    case "recovered":
      return `one automatic retry ran and it recovered (first attempt: ${first})`;
    case "lost":
      return `one automatic retry ran and it ended without a result again (first attempt: ${first}; retry: ${causeText(r.retryCause, r.detail)})`;
    case "not-retried":
      return `no automatic retry ran; it ended without a result (${first})`;
    case "proactive-collapse":
      return "padded input collapsed before the run";
  }
}

function bullet(r: RetryRecord, firstDetail: string | null): string {
  const ids = [r.firstRequestId, r.retryRequestId].filter(
    (s): s is string => s !== null,
  );
  let line = `- ${agentName(r.site)}: ${outcomeText(r, firstDetail)}`;
  if (ids.length > 0) line += ` (request ${ids.join(", ")})`;
  if (r.droppedGuidance.length > 0) {
    line += `; dropped guidance: ${r.droppedGuidance.join(", ")}`;
  }
  if (r.paddedFiles.length > 0) {
    line += `; padded files: ${r.paddedFiles.join(", ")}`;
  }
  return line;
}

export function renderSafeguardsNote(records: RetryRecord[]): string {
  const seen = new Set<string>();
  const unique = records.filter((r) => {
    const key = JSON.stringify(r);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (unique.length === 0) return "";
  const lines = ["[!NOTE]", "**Agent stops and retries in this run**", ""];
  for (const r of latestBySite(unique)) {
    // The first attempt's detail lives on the `retrying` record it closed.
    const started = unique
      .slice(0, unique.indexOf(r))
      .findLast((p) => p.site === r.site && p.outcome === "retrying");
    const closes = r.outcome === "recovered" || r.outcome === "lost";
    lines.push(bullet(r, closes ? (started?.detail ?? r.detail) : r.detail));
  }
  if (unique.some((r) => r.outcome === "proactive-collapse")) {
    lines.push(
      "",
      "Whitespace-only changes inside those files' long padding runs were not visible to the review.",
    );
  }
  const padded = [...new Set(unique.flatMap((r) => r.paddedFiles))];
  if (padded.length > 0) {
    lines.push(
      "",
      "Fix the source once: run `flow-safeguards compact --in-place <file>` in that repository and commit.",
    );
  }
  return lines.map((l) => (l === "" ? ">" : `> ${l}`)).join("\n");
}
