/**
 * What the owner reads about a lost agent: the pause sentence, and the skip
 * record a reviewer leaves behind.
 */
import {
  agentName,
  causeText,
  type Cause,
  type RetryRecord,
} from "./safeguards-stop";

export type SkipRecord = {
  lens: string;
  reason: Cause;
  detail: string | null;
  request_ids: string[];
  model: string | null;
  stops: number;
  head_sha: string;
};

const requestIds = (r: RetryRecord): string[] =>
  [r.firstRequestId, r.retryRequestId].filter((s): s is string => s !== null);

export function skipRecord(record: RetryRecord, headSha: string): SkipRecord {
  const causes = [record.cause, record.retryCause];
  const reason = causes.includes("safeguards-stop")
    ? "safeguards-stop"
    : causes.includes("other")
      ? "other"
      : "unknown";
  return {
    lens: record.site.slice("lens:".length),
    reason,
    detail: reason === "other" ? record.detail : null,
    request_ids: requestIds(record),
    model: record.model,
    stops: record.outcome === "lost" ? 2 : 1,
    head_sha: headSha,
  };
}

export function summarize(
  record: RetryRecord,
  firstDetail: string | null,
  whyNot: string | null,
  tag: string | null,
): string {
  const twice = record.outcome === "lost";
  const first = causeText(record.cause, firstDetail);
  const second = twice ? causeText(record.retryCause, record.detail) : first;
  const parts = [
    `${agentName(record.site)} ended without a result ${twice ? "twice" : "once"}.`,
    record.outcome === "retrying"
      ? "One automatic retry is being started."
      : twice
        ? "One automatic retry ran."
        : `No automatic retry ran because ${whyNot}.`,
    first !== second
      ? `First attempt: ${first}. Retry: ${second}.`
      : first === "cause unknown"
        ? "The cause is unknown."
        : `Cause: ${first}.`,
  ];
  const ids = requestIds(record);
  if (ids.length > 0) parts.push(`Request ${ids.join(", ")}.`);
  if (tag !== null) {
    parts.push(
      record.site === "consolidator"
        ? "Finished reviewer results are saved. Reply done to re-run only the combining step."
        : "Reply done to re-run the review.",
    );
  }
  return parts.join(" ");
}
