/**
 * The fixed words an owner reads for each plan pre-check failure: a title, what
 * it means, and the default reply. Keyed by the sub-case the check actually
 * hit, so no sentence is false for a case it catches; a `Record` makes a
 * missing reason a type error. No model writes any of this.
 */

import type { PreconditionFailure } from "./exec-review-preconditions";
import type { OwnerReason } from "./exec-review-reasons";
import { REVIEW_REQUEST_POINT } from "./manager-message";

export type OwnerText = {
  title: string;
  meaning: string;
  /** Plain words for the owner-facing send-back line; mechanical reasons only. */
  fixLabel?: string;
  default: {
    kind: "redirect" | "answer" | "none";
    point?: (f: PreconditionFailure) => string;
    suggestion?: true;
  };
};

/** Drop every `?` and fold line breaks and space runs, so a copied reply is never read as a question. */
export function replyText(s: string): string {
  return s.replace(/\?/g, "").replace(/\s+/g, " ").trim();
}

const MAX_FIX = 600;

function listed(prefix: string, f: PreconditionFailure): string {
  const joined = f.quotes.join("; ");
  const body =
    joined.length > MAX_FIX ? `${joined.slice(0, MAX_FIX)} (cut)` : joined;
  return `${prefix}: ${body}`;
}

const reviewPoint = () => REVIEW_REQUEST_POINT;
const REVIEW_FIX = "rerun its outside review";

export const OWNER_TEXT: Record<OwnerReason, OwnerText> = {
  "review-missing": {
    title: "The outside review never ran",
    meaning:
      "Before approval a model from another vendor reads every plan, to catch what the planning model misses in its own work. There is no record it read this plan.",
    fixLabel: REVIEW_FIX,
    default: { kind: "redirect", point: reviewPoint },
  },
  "review-record-unreadable": {
    title: "The outside review's record cannot be read",
    meaning:
      "A review record exists but is not readable, so nothing shows the review read this plan.",
    fixLabel: REVIEW_FIX,
    default: { kind: "redirect", point: reviewPoint },
  },
  "review-not-counted": {
    title: "The outside review did not count",
    meaning:
      "The review ran, but only a Claude model ran or it engaged fewer than 2 of its review angles, so it cannot stand in for an outside read.",
    fixLabel: REVIEW_FIX,
    default: { kind: "redirect", point: reviewPoint },
  },
  "review-cannot-run": {
    title: "The outside review cannot run on this machine",
    meaning:
      "The review was skipped because the outside model is not installed, not signed in, not available or turned off here; asking again will not help. Only you can approve without the review.",
    default: { kind: "none" },
  },
  "review-quota": {
    title: "The outside review cannot run right now",
    meaning:
      "The outside model hit its usage quota or rate limit, so the review did not run. Asking again now fails the same way; it will work again after the quota resets, and then a redirect asking the pipeline to rerun the cross-model plan review restarts it.",
    default: { kind: "none" },
  },
  "review-stale": {
    title: "The plan's decisions no longer match its review",
    meaning:
      "The plan carries the stamp of what its review read, and the plan's decisions no longer match it. A repeat right after an automatic re-review may be the known false-stale bug.",
    fixLabel: REVIEW_FIX,
    default: { kind: "redirect", point: reviewPoint },
  },
  "review-unstamped": {
    title: "The plan does not record which version was reviewed",
    meaning:
      "The plan lacks the stamp the review writes, so nothing shows the review covers this version.",
    fixLabel: REVIEW_FIX,
    default: { kind: "redirect", point: reviewPoint },
  },
  "bad-citation": {
    title: "The plan cites a file or line that does not exist",
    meaning:
      "Each claim in a plan points at the file and line it rests on; these pointers lead nowhere, so the claims behind them are unchecked.",
    fixLabel: "fix broken plan citations",
    default: {
      kind: "redirect",
      point: (f) => listed("Fix these citations", f),
    },
  },
  "plan-checker": {
    title: "The plan is missing required parts",
    meaning:
      "The plan's own checker found sections missing or malformed; the review and the judge rely on them.",
    fixLabel: "fix what its plan checker reported",
    default: {
      kind: "redirect",
      point: (f) => listed("Fix what the plan checker reports", f),
    },
  },
  "plan-unreadable": {
    title: "The plan file cannot be read",
    meaning:
      "The pipeline's plan file is missing or unreadable, so no check could run.",
    fixLabel: "write its plan file again",
    default: {
      kind: "redirect",
      point: () => "Write the plan file and pause again.",
    },
  },
  "owner-question": {
    title: "The plan asks you a question",
    meaning:
      "The planner marked a question only you can answer (a preference, an outside fact, or access). The manager never answers for you.",
    default: { kind: "answer" },
  },
  "fit-scope-change": {
    title: "The plan recommends changing what you asked",
    meaning:
      "The planner concluded your request should be narrower, wider or a middle option. The manager never accepts a change to your request for you.",
    default: {
      kind: "redirect",
      suggestion: true,
      point: () =>
        "Take your recommended change and restate the recommendation as Proceed on it.",
    },
  },
  "fit-not-build": {
    title: "The plan recommends not building this now",
    meaning:
      "The planner concluded the request should wait or not be built at all. Only you can accept that, overrule it, or cancel the pipeline.",
    default: { kind: "none" },
  },
  "fit-push-back": {
    title: "The plan argues against your request",
    meaning:
      "The plan's own vetting verdict is push back: the planner thinks the request itself is wrong.",
    default: { kind: "none" },
  },
  "fit-missing-section": {
    title: "The plan lacks its recommendation or vetting verdict",
    meaning:
      "The planner left out a part the fit check reads, so nothing says whether the plan does what you asked.",
    fixLabel: "add its missing recommendation or vetting verdict",
    default: {
      kind: "redirect",
      point: () =>
        "Add a `## Recommendation` section opening with its verdict and a readable request-vetting verdict.",
    },
  },
  "one-way-step": {
    title: "The plan runs a step that cannot be undone",
    meaning:
      "A task or test step runs a command that touches production, a shared database, a publish or paid spend. Only you can allow that.",
    default: { kind: "none" },
  },
};
