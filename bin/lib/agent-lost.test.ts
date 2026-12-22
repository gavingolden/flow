import { describe, expect, it } from "vitest";
import { parseAgentFailure } from "./agent-failure";
import {
  decideLost,
  recoveredRecord,
  type LostDecision,
  type LostInput,
} from "./agent-lost";
import {
  renderSafeguardsNote,
  validateRetryRecord,
  type RetryRecord,
} from "./safeguards-stop";
import { upsertDecisionItems } from "./safeguards-retry";

const STOP = "A safety classifier stopped my run";
const STOP_ID =
  "API Error: Opus 5.5's safeguards flagged this message. Request ID: req_abc";
const DROPPED = "API Error: Connection closed mid-response";
const LIMIT = "You've hit your weekly limit";
const UNKNOWN = "I could not finish";

type Over = Partial<Omit<LostInput, "failure">> & { text?: string };

function input(over: Over = {}): LostInput {
  const { text = UNKNOWN, ...rest } = over;
  return {
    site: "consolidator",
    records: [],
    startedAt: null,
    coderRetryPending: false,
    shape: "stripped",
    droppedGuidance: [],
    paddedFiles: [],
    now: "2026-12-22T10:00:00Z",
    noRetry: false,
    retryNotRun: false,
    headSha: "abc1234def",
    ...rest,
    failure: parseAgentFailure(text),
  };
}

// Feeds each call the records the earlier ones appended.
function sequence(...steps: Over[]): LostDecision[] {
  const records: RetryRecord[] = [];
  return steps.map((step) => {
    const d = decideLost(input({ ...step, records: [...records] }));
    expect(validateRetryRecord(d.record).ok).toBe(true);
    records.push(d.record);
    return d;
  });
}

describe("decideLost", () => {
  it("should retry once, then give up as lost", () => {
    const [first, second] = sequence({ text: STOP_ID }, { text: STOP });
    expect(first.output).toMatchObject({
      action: "retry",
      retried: false,
      tag: null,
    });
    expect(first.record.outcome).toBe("retrying");
    expect(second.record).toMatchObject({
      outcome: "lost",
      retried: true,
      cause: "safeguards-stop",
      retryCause: "safeguards-stop",
      firstRequestId: "req_abc",
      retryRequestId: null,
    });
    expect(second.output).toMatchObject({
      action: "give-up",
      tag: "consolidator-safeguards-stop",
    });
    expect(second.output.summary).toContain("twice. One automatic retry ran.");
    expect(second.output.summary).toContain("Request req_abc.");
    expect(second.output.summary).toContain("re-run only the combining step");
  });

  it("should record retried true when both request ids are null", () => {
    const [, second] = sequence({ text: STOP }, { text: STOP });
    expect(second.record.retried).toBe(true);
    expect(second.output.summary).not.toContain("Request");
  });

  it("should never mention safeguards for two unknown losses", () => {
    const [, second] = sequence({}, {});
    expect(second.output.tag).toBe("consolidator-missing-artifact");
    expect(second.output.summary).toContain("The cause is unknown.");
    expect(second.output.summary).not.toMatch(/safe(guard|ty)/i);
  });

  it("should close a retry that recovered, and nothing when none is open", () => {
    const [first] = sequence({ text: STOP });
    const run = input({ records: [first.record], droppedGuidance: ["/d.md"] });
    const done = recoveredRecord(run)!;
    expect(done).toMatchObject({
      outcome: "recovered",
      retried: true,
      droppedGuidance: ["/d.md"],
    });
    expect(renderSafeguardsNote([first.record, done])).toContain("/d.md");
    expect(recoveredRecord(input())).toBeNull();
    expect(recoveredRecord(input({ records: [done] }))).toBeNull();
  });

  it("should give up at once on a cause a retry cannot fix", () => {
    const [d] = sequence({ text: LIMIT });
    expect(d.record).toMatchObject({ outcome: "not-retried", retried: false });
    expect(d.output.tag).toBe("consolidator-missing-artifact");
    expect(d.output.summary).toContain("a retry cannot fix this cause");
    expect(d.output.summary).toContain(`"${LIMIT}"`);
  });

  it("should not retry with noRetry", () => {
    const [d] = sequence({ text: STOP, noRetry: true });
    expect(d.output).toMatchObject({
      action: "give-up",
      retried: false,
      tag: "consolidator-safeguards-stop",
    });
    expect(d.output.summary).toContain("reduced form");
  });

  it("should retry the code-edit agent only on a recognised stop", () => {
    expect(sequence({ site: "coder", text: STOP })[0].output.action).toBe(
      "retry",
    );
    const [d] = sequence({ site: "coder", text: DROPPED });
    expect(d.output).toMatchObject({ action: "give-up", tag: null });
    expect(d.skip).toBeNull();
  });

  it("should treat the code-edit retry as open only while its edit set exists", () => {
    const [first] = sequence({ site: "coder", text: STOP });
    const again = (coderRetryPending: boolean) =>
      decideLost(
        input({
          site: "coder",
          text: STOP,
          records: [first.record],
          coderRetryPending,
        }),
      ).record.outcome;
    expect(again(true)).toBe("lost");
    expect(again(false)).toBe("retrying");
  });

  it("should not let a reviewer's records affect the combining step", () => {
    const [, combine] = sequence(
      { site: "lens:security", text: STOP },
      { text: STOP },
    );
    expect(combine.output.action).toBe("retry");
  });

  it("should decide afresh over a stale retrying record from an earlier round", () => {
    const [first] = sequence({ text: STOP });
    const d = decideLost(
      input({
        records: [first.record],
        startedAt: "2026-12-22T11:00:00Z",
        now: "2026-12-22T11:05:00Z",
      }),
    );
    expect(d.output.action).toBe("retry");
  });

  it("should not retry a reviewer twice in one round", () => {
    const [first] = sequence({ site: "lens:security", text: STOP });
    const done = recoveredRecord(
      input({ site: "lens:security", records: [first.record] }),
    )!;
    const d = decideLost(
      input({ site: "lens:security", records: [first.record, done] }),
    );
    expect(d.output.action).toBe("give-up");
    expect(d.output.summary).toContain("already used in this review");
  });

  it("should record a retry that never ran as not retried", () => {
    const [, d] = sequence(
      { site: "lens:security", text: STOP },
      { site: "lens:security", retryNotRun: true },
    );
    expect(d.record).toMatchObject({
      outcome: "not-retried",
      retried: false,
      cause: "safeguards-stop",
    });
    expect(d.output.cause).toBe("safeguards-stop");
    expect(d.skip).toMatchObject({
      reason: "safeguards-stop",
      attempts: [{ cause: "safeguards-stop", detail: null }],
    });
  });

  it("should pause with no skip record on a dropped connection then a limit", () => {
    const [, d] = sequence(
      { site: "lens:security", text: DROPPED },
      { site: "lens:security", text: LIMIT },
    );
    expect(d.output.tag).toBe("consolidator-missing-artifact");
    expect(d.output.summary).toContain("then reply done to re-run the review.");
    expect(d.skip).toBeNull();
  });

  it("should skip the optional product reviewer even on a limit", () => {
    const [d] = sequence({ site: "lens:product", text: LIMIT });
    expect(d.output.tag).toBeNull();
    expect(d.skip).toMatchObject({ lens: "product", reason: "other" });
  });

  it("should write the real cause into the skip record", () => {
    const [d] = sequence({
      site: "lens:security",
      text: DROPPED,
      noRetry: true,
    });
    expect(d.skip).toEqual({
      lens: "security",
      reason: "other",
      detail: DROPPED,
      request_ids: [],
      model: null,
      attempts: [{ cause: "other", detail: DROPPED }],
      head_sha: "abc1234def",
    });
    expect(sequence({ site: "lens:security" })[0].skip).toBeNull();
    const [, unknown] = sequence(
      { site: "lens:security" },
      { site: "lens:security" },
    );
    expect(unknown.skip).toMatchObject({ reason: "unknown" });
    expect(unknown.skip?.attempts).toHaveLength(2);
  });

  it.each([
    [STOP, UNKNOWN, "first: a safety stop; retry: cause unknown"],
    [UNKNOWN, STOP, "first: cause unknown; retry: a safety stop"],
    [DROPPED, UNKNOWN, `first: ${DROPPED}; retry: cause unknown`],
  ])("should word a mixed loss (%s, then %s) with both causes", (a, b, why) => {
    const [, d] = sequence(
      { site: "lens:security", text: a },
      { site: "lens:security", text: b },
    );
    const skip = d.skip!;
    const body = upsertDecisionItems("", [
      { ...skip, requestIds: skip.request_ids },
    ]);
    expect(body).toContain(
      `skipped after it ended twice without a result (${why})`,
    );
    expect(body).not.toContain("two safeguards stops");
  });

  it("should give a new round its own retry after one used in an earlier round", () => {
    const [first, second] = sequence({ text: STOP }, { text: STOP });
    const d = decideLost(
      input({
        records: [first.record, second.record],
        startedAt: "2026-12-22T11:00:00Z",
        now: "2026-12-22T11:05:00Z",
      }),
    );
    expect(d.output.action).toBe("retry");
  });

  it("should keep an unfinished retry in the note after a later, unrelated loss", () => {
    const [first] = sequence({ text: STOP });
    const later = decideLost(
      input({
        records: [first.record],
        text: LIMIT,
        startedAt: "2026-12-22T11:00:00Z",
        now: "2026-12-22T11:05:00Z",
      }),
    );
    expect(renderSafeguardsNote([first.record, later.record])).toContain(
      "its result was not recorded",
    );
  });

  it("should tell the owner to fix a limit before replying", () => {
    const [d] = sequence({ text: LIMIT });
    expect(d.output.summary).toContain("Fix that first, then reply done");
    const [, other] = sequence({}, {});
    expect(other.output.summary).not.toContain("Fix that first");
  });
});
