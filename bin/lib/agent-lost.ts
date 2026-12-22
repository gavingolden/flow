/**
 * Decide what happens to an agent that left no result: the record to append
 * and whether to retry or give up. Pure; the file reads and writes live in
 * `safeguards-cli.ts`.
 */
import type { AgentFailure } from "./agent-failure";
import { skipRecord, summarize, type SkipRecord } from "./agent-lost-report";
import { OPTIONAL_LENSES } from "./review-lens-gates";
import type { Cause, RetryRecord } from "./safeguards-stop";

export type AgentRun = {
  site: RetryRecord["site"];
  records: RetryRecord[];
  // Records older than this belong to an earlier review round; null counts all.
  startedAt: string | null;
  coderRetryPending: boolean;
  shape: RetryRecord["shape"];
  droppedGuidance: string[];
  paddedFiles: string[];
  now: string;
};

export type LostInput = AgentRun & {
  failure: AgentFailure;
  noRetry: boolean;
  retryNotRun: boolean;
  headSha?: string;
};

export type LostDecision = {
  record: RetryRecord;
  skip: SkipRecord | null;
  output: {
    action: "retry" | "give-up";
    cause: Cause;
    retried: boolean;
    tag: string | null;
    summary: string;
  };
};

const inRun = (r: RetryRecord, run: AgentRun): boolean =>
  run.startedAt === null || Date.parse(r.at) >= Date.parse(run.startedAt);

export function openRetry(run: AgentRun): RetryRecord | null {
  const last = run.records.findLast(
    (r) => r.site === run.site && r.outcome !== "proactive-collapse",
  );
  if (last?.outcome !== "retrying") return null;
  const current =
    run.site === "coder" ? run.coderRetryPending : inRun(last, run);
  return current ? last : null;
}

const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];

function close(
  open: RetryRecord,
  run: AgentRun,
  over: Partial<RetryRecord> & Pick<RetryRecord, "outcome" | "retried">,
): RetryRecord {
  return {
    ...open,
    droppedGuidance: union(open.droppedGuidance, run.droppedGuidance),
    paddedFiles: union(open.paddedFiles, run.paddedFiles),
    closes: open.at,
    at: run.now,
    ...over,
  };
}

export function recoveredRecord(run: AgentRun): RetryRecord | null {
  const open = openRetry(run);
  return open && close(open, run, { outcome: "recovered", retried: true });
}

function noRetryReason(input: LostInput): string | null {
  const { failure, site } = input;
  if (failure.cause === "other" && !failure.retryable) {
    return "a retry cannot fix this cause";
  }
  if (input.retryNotRun) return "the retry could not be started";
  if (input.noRetry) {
    return site.startsWith("lens:")
      ? "there is no different way to run it"
      : "the step already ran in its reduced form";
  }
  if (site === "coder") {
    return failure.stopped
      ? null
      : "the code-edit agent is only retried after a safety stop";
  }
  const used = input.records.some(
    (r) => r.site === site && r.retried && inRun(r, input),
  );
  return used ? "the one retry was already used in this review" : null;
}

function firstRecord(
  input: LostInput,
  outcome: "retrying" | "not-retried",
): RetryRecord {
  const { failure } = input;
  return {
    site: input.site,
    firstRequestId: failure.stopped ? failure.requestId : null,
    retryRequestId: null,
    model: failure.stopped ? failure.model : null,
    shape: input.shape,
    paddedFiles: input.paddedFiles,
    droppedGuidance: input.droppedGuidance,
    outcome,
    cause: failure.cause,
    retryCause: null,
    retried: false,
    detail: failure.cause === "other" ? failure.detail : null,
    closes: null,
    at: input.now,
  };
}

export function decideLost(input: LostInput): LostDecision {
  const { failure, site } = input;
  const open = openRetry(input);
  const notRun = open !== null && input.retryNotRun;
  let record: RetryRecord;
  let whyNot: string | null = null;
  if (open && notRun) {
    record = close(open, input, { outcome: "not-retried", retried: false });
    whyNot = "the retry could not be started";
  } else if (open) {
    record = close(open, input, {
      outcome: "lost",
      retried: true,
      retryRequestId: failure.stopped ? failure.requestId : null,
      model: open.model ?? (failure.stopped ? failure.model : null),
      retryCause: failure.cause,
      detail: failure.cause === "other" ? failure.detail : open.detail,
    });
  } else {
    whyNot = noRetryReason(input);
    record = firstRecord(input, whyNot === null ? "retrying" : "not-retried");
  }
  const firstDetail = open ? open.detail : record.detail;

  if (record.outcome === "retrying") {
    return {
      record,
      skip: null,
      output: {
        action: "retry",
        cause: failure.cause,
        retried: false,
        tag: null,
        summary: summarize(record, firstDetail, null, null, false),
      },
    };
  }

  // A retry that never ran keeps the first cause; otherwise the latest decides.
  const cause = notRun ? (record.cause as Cause) : failure.cause;
  const unfixable = !notRun && failure.cause === "other" && !failure.retryable;
  const lens = site.startsWith("lens:") ? site.slice("lens:".length) : null;
  let tag: string | null = null;
  if (site === "consolidator") {
    tag = [record.cause, record.retryCause].includes("safeguards-stop")
      ? "consolidator-safeguards-stop"
      : "consolidator-missing-artifact";
  } else if (
    lens !== null &&
    unfixable &&
    !(OPTIONAL_LENSES as readonly string[]).includes(lens)
  ) {
    tag = "consolidator-missing-artifact";
  }
  return {
    record,
    skip:
      lens !== null && tag === null
        ? skipRecord(record, firstDetail, input.headSha ?? "")
        : null,
    output: {
      action: "give-up",
      cause,
      retried: record.retried,
      tag,
      summary: summarize(record, firstDetail, whyNot, tag, unfixable),
    },
  };
}
