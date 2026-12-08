/**
 * Owner-facing sub-reasons for a failed plan pre-check, plus the classifiers
 * that split one check into the sub-case it actually hit. Reads the run record
 * and the plan only. Type-only imports from the composer keep this module free
 * of a runtime cycle with it.
 */

import {
  extractVettingVerdict,
  parseVettingVerdict,
} from "../flow-step3-route";
import { classifyAgyFailure } from "./agy-failure-class";
import type { PreconditionFailure } from "./exec-review-preconditions";
import { MIN_LENSES_ENGAGED } from "./plan-review-engagement";

export type OwnerReason =
  | "review-missing"
  | "review-record-unreadable"
  | "review-not-counted"
  | "review-cannot-run"
  | "review-quota"
  | "review-stale"
  | "review-unstamped"
  | "bad-citation"
  | "plan-checker"
  | "plan-unreadable"
  | "owner-question"
  | "fit-scope-change"
  | "fit-not-build"
  | "fit-push-back"
  | "fit-missing-section"
  | "one-way-step";

/** Reasons the pipeline can fix itself, so a prepared redirect may carry them. */
export const MECHANICAL: ReadonlySet<OwnerReason> = new Set<OwnerReason>([
  "review-missing",
  "review-record-unreadable",
  "review-not-counted",
  "review-stale",
  "review-unstamped",
  "bad-citation",
  "plan-checker",
  "plan-unreadable",
  "fit-missing-section",
]);

/** Fit failures only the owner can rule on; the advisory judge may read these. */
export const OWNER_RULING_FIT: ReadonlySet<OwnerReason> = new Set<OwnerReason>([
  "fit-scope-change",
  "fit-not-build",
  "fit-push-back",
]);

export const CANNOT_RUN_SKIPS: ReadonlySet<string> = new Set([
  "agy-not-found",
  "agy-not-authenticated",
  "agy-model-unavailable",
  "plan-review-disabled",
]);

type Rev = Record<string, unknown>;

export function sectionBody(text: string, heading: RegExp): string | null {
  const m = heading.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const next = /^#{1,2} /m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

function reviewersOf(record: unknown): Rev[] {
  const list = (record as { reviewers?: unknown } | null)?.reviewers;
  return Array.isArray(list) ? (list as Rev[]) : [];
}

function fallbackOf(r: Rev): Rev | undefined {
  const f = r.fallbackFrom;
  return f && typeof f === "object" ? (f as Rev) : undefined;
}

export function reviewerEngaged(r: Rev): boolean {
  return (
    r?.ran === true &&
    typeof r.model === "string" &&
    !/claude/i.test(r.model) &&
    typeof r.lensesEngaged === "number" &&
    r.lensesEngaged >= MIN_LENSES_ENGAGED
  );
}

/** Non-engaged reviewers whose own (or whose fallen-back-from) outside-model run could have hit a limit. */
function candidates(record: unknown): Rev[] {
  return reviewersOf(record).filter(
    (r) =>
      r &&
      !reviewerEngaged(r) &&
      (!/claude/i.test(str(r.model)) || fallbackOf(r) !== undefined),
  );
}

function skipsOf(record: unknown): string[] {
  const out = [str((record as { skipReason?: unknown } | null)?.skipReason)];
  for (const r of candidates(record)) {
    out.push(str(r.skipReason), str(fallbackOf(r)?.skipReason));
  }
  return out.filter((s) => s.length > 0);
}

function hitsLimit(r: Rev): boolean {
  const fb = fallbackOf(r);
  const limited = (c: string) =>
    c === "quota-exhausted" || c === "rate-limited";
  if (limited(str(fb?.failureClass)) || limited(str(r.failureClass))) {
    return true;
  }
  for (const [skipReason, stderrTail] of [
    [str(r.skipReason), str(r.stderrTail)],
    [str(fb?.skipReason), str(fb?.stderrTail)],
  ]) {
    if (limited(classifyAgyFailure({ skipReason, stderrTail }))) return true;
  }
  return false;
}

export function notEngagedReason(
  record: unknown,
): "review-quota" | "review-cannot-run" | "review-not-counted" {
  if (candidates(record).some(hitsLimit)) return "review-quota";
  if (skipsOf(record).some((s) => CANNOT_RUN_SKIPS.has(s))) {
    return "review-cannot-run";
  }
  return "review-not-counted";
}

/** The record's own words for a not-engaged review: skip reasons, plus any "Resets in …" text. */
export function reviewQuotes(record: unknown): string[] {
  const out = [...new Set(skipsOf(record))].map((s) => `skipReason: ${s}`);
  for (const r of candidates(record)) {
    const tails = [str(r.stderrTail), str(fallbackOf(r)?.stderrTail)];
    for (const t of tails) {
      const m = /resets? in[^\n]*/i.exec(t);
      if (m) out.push(m[0].trim());
    }
  }
  return [...new Set(out)];
}

export function fitFailures(planText: string): PreconditionFailure[] {
  const rec = sectionBody(planText, /^## Recommendation\s*$/m);
  const recText = rec?.trim() ?? "";
  const raw = extractVettingVerdict(planText);
  const verdict = raw ? parseVettingVerdict(raw) : null;
  const verdictQuote = raw ? [`Request-vetting verdict: ${raw}`] : [];
  const failed = "plan-deviates-from-request" as const;

  if (verdict?.kind === "push back") {
    return [
      {
        failed,
        reason: "fit-push-back",
        detail: "the request-vetting verdict is push back",
        quotes: [...(recText ? [recText] : []), ...verdictQuote],
      },
    ];
  }

  const out: PreconditionFailure[] = [];
  const missing: string[] = [];
  const lead = /^\s*\*\*([^*\n]+)\*\*/.exec(rec ?? "");
  if (rec === null) missing.push("the `## Recommendation` section");
  else if (!lead)
    missing.push("the leading bold verdict of `## Recommendation`");
  else if (lead[1].trim() !== "Proceed") {
    const scope = /^reconsider scope$/i.test(lead[1].trim());
    out.push({
      failed,
      reason: scope ? "fit-scope-change" : "fit-not-build",
      detail: "the plan's recommendation is not Proceed",
      quotes: [...(recText ? [recText] : []), ...verdictQuote],
    });
  }
  if (!verdict) missing.push("a readable request-vetting verdict");
  if (missing.length > 0) {
    out.push({
      failed,
      reason: "fit-missing-section",
      detail: `the plan lacks ${missing.join(" and ")}`,
      quotes: [],
    });
  }
  return out;
}
