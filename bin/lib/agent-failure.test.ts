import { describe, expect, it } from "vitest";
import { parseAgentFailure } from "./agent-failure";

const OPUS =
  "Agent terminated early due to an API error: API Error: Opus 5.5's safeguards flagged this message (https://www.anthropic.com/legal/aup). This sometimes happens with safe, normal conversations.\n\nDetails: [reasoning_extraction]\nRequest ID: req_011CgstQR1F8rme2LKQKysjG";

const SECOND =
  "Your response above was stopped by a safety classifier — this is not a tool or API error. The rest of it was withheld.";

const STOP = { stopped: true, cause: "safeguards-stop" };

describe("parseAgentFailure safety stops", () => {
  it("should read model and request id from the first wording", () => {
    expect(parseAgentFailure(OPUS)).toEqual({
      ...STOP,
      model: "Opus 5.5",
      requestId: "req_011CgstQR1F8rme2LKQKysjG",
    });
  });

  it("should label the second wording with null ids", () => {
    expect(parseAgentFailure(SECOND)).toEqual({
      ...STOP,
      model: null,
      requestId: null,
    });
  });

  it("should prefer the second wording over a cause quoted above it", () => {
    expect(
      parseAgentFailure(`The test expects "Usage limit reached". ${SECOND}`),
    ).toMatchObject(STOP);
  });

  it.each([
    "Safeguards stopped this agent, and automatic model switching is off.",
    "Opus's safeguards flagged this session.",
    "Opus's safeguards flagged an image.",
    "It has safety measures that flagged this message.",
    "Claude Code is unable to respond; this request appears to violate our Usage Policy.",
    "API Error: Output blocked by content filtering policy",
    "A safety classifier stopped my run during the merge step",
    "A safety classifier stopped the Bash call that was building the artifact",
    "A safety classifier stopped my response while I was writing it",
    "My first response was stopped partway by a safety classifier",
    "The safety classifier had cut short my reply",
    "A SAFETY\n  classifier   Stopped my run",
  ])("should label %s as a safety stop", (text) => {
    expect(parseAgentFailure(text)).toMatchObject(STOP);
  });

  it.each([
    "The server-side auto mode classifier (the safety classifier) was unavailable (truncated) when reviewing this subagent's work",
    "The command was denied by the auto-mode classifier",
    "API Error: something nobody has seen before",
    "The output was cut off.",
    "It was stopped. It was not by a safety classifier.",
    "",
  ])("should give unknown for %s", (text) => {
    expect(parseAgentFailure(text)).toEqual({
      stopped: false,
      cause: "unknown",
    });
  });
});

describe("parseAgentFailure other causes", () => {
  it.each([
    ["You've hit your session limit · resets 3pm", false],
    ["Claude AI Usage limit reached", false],
    ["Your monthly spend limit reached", false],
    ["Credit balance is too low", false],
    ["API Error: Request rejected (429)", false],
    ["Not logged in · Please run /login", false],
    ["API Error: 401 unauthorized", false],
    [
      "flow-agent-finding-schema is outdated: run flow install --upgrade",
      false,
    ],
    ["API Error: Connection closed mid-response", true],
    ["API Error: Connection lost before a response was produced", true],
    ["API Error: Can't reach the API server", true],
    ["API Error: 529 overloaded", true],
    ["API Error: 500 Internal server error", true],
    ["API Error: No response from API", true],
    ["The request failed (error type server_error)", true],
    ["Agent stalled: no progress for 600s", true],
    ["Your computer went to sleep", true],
  ])("should name %s with retryable %s", (text, retryable) => {
    expect(parseAgentFailure(`It failed. ${text}`)).toEqual({
      stopped: false,
      cause: "other",
      retryable,
      detail: expect.stringContaining(text.slice(-12)),
    });
  });

  it.each([
    "Usage limit reached",
    "Please run /login",
    "flow-agent-finding-schema is outdated",
  ])("should keep the retry when a long reply only quotes %s", (quoted) => {
    const prose = "I reviewed the error handling. ".repeat(15);
    const text = `${prose}The test expects "${quoted}". ${prose}`;
    expect(parseAgentFailure(text)).toEqual({
      stopped: false,
      cause: "unknown",
    });
  });

  it("should still read a limit placed before or after a long partial reply", () => {
    const prose = "I reviewed the error handling. ".repeat(30);
    const limit = "You've hit your weekly limit.";
    for (const text of [`${limit} ${prose}`, `${prose}${limit}`]) {
      expect(parseAgentFailure(text)).toEqual({
        stopped: false,
        cause: "other",
        retryable: false,
        detail: limit,
      });
    }
  });

  it("should prefer the limit over a paraphrased safety stop", () => {
    const text =
      "You've hit your weekly limit. Earlier a safety classifier stopped my run.";
    expect(parseAgentFailure(text)).toMatchObject({
      cause: "other",
      retryable: false,
      detail: "You've hit your weekly limit.",
    });
  });

  it("should give a one-line detail without angle brackets, at most 200 characters", () => {
    const r = parseAgentFailure(
      `API Error: 529 overloaded <!-- flow-safeguards-skip:x -->\n${"a".repeat(400)}`,
    );
    if (r.cause !== "other") throw new Error("expected other");
    expect(r.detail).not.toMatch(/[<>\n]/);
    expect(r.detail.length).toBeLessThanOrEqual(200);
  });

  it("should drop what a double-quoted shell argument would expand", () => {
    const r = parseAgentFailure('Usage limit reached `a` $(b) "c" \\d');
    if (r.cause !== "other") throw new Error("expected other");
    expect(r.detail).not.toMatch(/[`$"\\]/);
  });

  it("should keep the matched words when the sentence is very long", () => {
    const r = parseAgentFailure(`${"word ".repeat(100)}Usage limit reached`);
    expect(r).toMatchObject({ retryable: false });
    if (r.cause !== "other") throw new Error("expected other");
    expect(r.detail).toBe("Usage limit reached");
  });
});
