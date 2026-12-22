/**
 * Turn the text of an agent that left no result into a cause. The text only
 * labels: an unrecognised message is `unknown`, never "not a failure".
 */

export type AgentFailure =
  | {
      stopped: true;
      cause: "safeguards-stop";
      model: string | null;
      requestId: string | null;
    }
  | { stopped: false; cause: "other"; retryable: boolean; detail: string }
  | { stopped: false; cause: "unknown" };

const VENDOR_STOPS = [
  /safeguards flagged (?:this (?:message|session)|an image)/i,
  /safeguards stopped this agent/i,
  /automatic model switching is off/i,
  /safety measures that flagged this message/i,
  /appears to violate our usage policy/i,
  /output blocked by content filtering policy/i,
  /your response above was stopped by a safety classifier/i,
];

const OTHER_CAUSES: { retryable: boolean; pattern: RegExp }[] = [
  {
    retryable: false,
    pattern:
      /(?:you['’]ve hit your [^.!?]{0,40}?limit|usage limit reached|spend limit reached|credit balance is too low|request rejected \(429\))/i,
  },
  { retryable: false, pattern: /(?:please run \/login|api error: 401)/i },
  { retryable: false, pattern: /flow-agent-finding-schema is outdated/i },
  {
    retryable: true,
    pattern:
      /(?:api error:.{0,120}?(?:mid-response|before a response was produced|can['’]t reach the api server|overloaded|internal server error|no response from api)|\(error type server_error\))/i,
  },
  { retryable: true, pattern: /agent stalled: no progress/i },
  { retryable: true, pattern: /your computer went to sleep/i },
];

// The harness puts its own error before or after the agent's words. In the
// middle of a long reply, a limit or sign-in message is only being quoted and
// must not cost the agent its retry.
const ERROR_EDGE = 300;

const VERB = "(?:stopped|cut off|cut short|interrupted|withheld)";

const PARAPHRASED_STOPS = [
  new RegExp(`safety classifier (?:(?:has|had) )?${VERB}`, "i"),
  new RegExp(`${VERB}[^.!?]{0,60}?by (?:a|the) safety classifier`, "i"),
];

const DETAIL_MAX = 200;

function detailOf(text: string, match: RegExpExecArray): string {
  const before = text.slice(0, match.index);
  const boundaries = [...before.matchAll(/[.!?] /g)];
  const last = boundaries.at(-1);
  let start = last ? last.index + 2 : 0;
  const end = match.index + match[0].length;
  if (end - start > DETAIL_MAX) start = match.index;
  const tail = /[.!?](?: |$)/.exec(text.slice(end));
  const stop = tail ? end + tail.index + 1 : text.length;
  return flattenDetail(text.slice(start, stop));
}

/**
 * Failure text is untrusted and ends up on a PR checkbox line and in a
 * double-quoted shell argument: one line, no angle brackets (they could open or
 * close an HTML comment marker), nothing the shell expands.
 */
export function flattenDetail(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/[<>`$"\\]/g, "")
    .trim()
    .slice(0, DETAIL_MAX);
}

function stop(text: string): AgentFailure {
  return {
    stopped: true,
    cause: "safeguards-stop",
    model: /API Error: (.+?)'s safeguards flagged/.exec(text)?.[1] ?? null,
    requestId: /Request ID: (req_[A-Za-z0-9]+)/.exec(text)?.[1] ?? null,
  };
}

export function parseAgentFailure(text: string): AgentFailure {
  const flat = text.replace(/\s+/g, " ");
  if (VENDOR_STOPS.some((p) => p.test(flat))) return stop(flat);
  for (const { retryable, pattern } of OTHER_CAUSES) {
    const match = [...flat.matchAll(new RegExp(pattern, "gi"))].find(
      (m) =>
        retryable ||
        m.index < ERROR_EDGE ||
        m.index + m[0].length > flat.length - ERROR_EDGE,
    );
    if (match) {
      return {
        stopped: false,
        cause: "other",
        retryable,
        detail: detailOf(flat, match),
      };
    }
  }
  if (PARAPHRASED_STOPS.some((p) => p.test(flat))) return stop(flat);
  return { stopped: false, cause: "unknown" };
}
