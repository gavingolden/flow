import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgyFailureClass } from "./agy-failure-class";
import { withFileLockSync } from "./lock";
import {
  ALERT_REPEAT_MS,
  describeBlockedCall,
  hasClaudeStandIn,
  noteOutsideCall,
  type OutsideCall,
} from "./outside-review-alert";

let dir: string;
let stateFile: string;
let sent: string[][];
const T0 = new Date("2026-12-19T10:00:00Z");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "outside-alert-"));
  stateFile = path.join(dir, "cache", "alerts.json");
  sent = [];
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const fail = (
  failureClass: AgyFailureClass,
  over: Partial<OutsideCall> = {},
): OutsideCall => ({
  task: "plan-review-r1",
  model: "m-1",
  ran: false,
  skipReason: "agy-error",
  failureClass,
  ...over,
});
const ok = (over: Partial<OutsideCall> = {}): OutsideCall => ({
  task: "plan-review-r1",
  model: "m-1",
  ran: true,
  ...over,
});

function note(
  call: OutsideCall,
  over: { env?: Record<string, string>; now?: Date } = {},
): boolean {
  return noteOutsideCall(call, {
    env: over.env ?? { FLOW_NOTIFY: "1" },
    notify: (args) => sent.push(args),
    now: over.now ?? T0,
    stateFile,
  });
}

const reason = (i = 0) => sent[i]![sent[i]!.length - 1]!;

describe("noteOutsideCall: causes that notify once", () => {
  it.each([
    [
      "model gone",
      fail("model-unavailable", { skipReason: "agy-model-unavailable" }),
      ["m-1", "flow doctor"],
    ],
    [
      "signed out",
      fail("auth", { skipReason: "agy-not-authenticated" }),
      ["signed out", "run agy and sign in"],
    ],
    [
      "tool missing",
      fail("unknown", { skipReason: "agy-not-found" }),
      ["not installed", "flow doctor"],
    ],
    [
      "usage limit without a stand-in",
      fail("quota-exhausted"),
      ["usage limit", "resumes by itself"],
    ],
    [
      "unrecognised failure",
      fail("unknown"),
      ["unrecognised", "run agy to see the error"],
    ],
    [
      "rejected answer format",
      fail("unknown", { skipReason: "agy-schema-rejected" }),
      ["answer format", "flow bug"],
    ],
    [
      "agy could not be started",
      fail("spawn-failed", { skipReason: "spawn-failed" }),
      ["could not be started", "flow doctor"],
    ],
  ])("%s sends one notice with the cause and next step", (_n, call, words) => {
    expect(note(call)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.slice(0, 3)).toEqual([
      "--status",
      "review-skipped",
      "--reason",
    ]);
    for (const w of words) expect(reason().toLowerCase()).toContain(w);
  });
});

describe("noteOutsideCall: quiet cases", () => {
  it.each([
    "timeout",
    "canceled",
    "rate-limited",
    "empty-artifact",
    "content-filtered",
  ] as const)("a single %s stays quiet", (cls) => {
    expect(note(fail(cls))).toBe(false);
    expect(sent).toEqual([]);
  });

  it("ignores a hand-run call with no step name", () => {
    expect(note(fail("model-unavailable", { task: "default" }))).toBe(false);
    expect(sent).toEqual([]);
  });

  it.each([
    ["scout", "m-1"],
    ["agy-lens-security", "claude-opus-5-5-high"],
    ["agy-reroute-security", "m-1"],
    ["plan-review-r2", "m-1"],
    ["epic-design-review-r2", "m-1"],
  ])("a usage limit on %s stays quiet: Claude takes over", (task, model) => {
    expect(note(fail("quota-exhausted", { task, model }))).toBe(false);
    expect(sent).toEqual([]);
  });

  it("a usage limit on a Gemini agy-lens-* call (forced re-run) does notify", () => {
    expect(
      note(
        fail("quota-exhausted", {
          task: "agy-lens-security",
          model: "gemini-4-carbon-medium",
        }),
      ),
    ).toBe(true);
  });

  it("stays silent and writes nothing without FLOW_NOTIFY=1", () => {
    expect(note(fail("model-unavailable"), { env: {} })).toBe(false);
    expect(note(ok(), { env: { FLOW_NOTIFY: "0" } })).toBe(false);
    expect(sent).toEqual([]);
    expect(fs.existsSync(path.dirname(stateFile))).toBe(false);
  });
});

describe("noteOutsideCall: repeated timeouts and empty answers", () => {
  it("the third timeout in a row on one model notifies", () => {
    expect(note(fail("timeout"))).toBe(false);
    expect(note(fail("timeout"))).toBe(false);
    expect(note(fail("timeout"))).toBe(true);
    expect(reason()).toContain("3 times in a row");
    expect(reason()).toContain("m-1");
  });

  it("a success in between resets the count", () => {
    note(fail("timeout"));
    note(fail("timeout"));
    note(ok());
    expect(note(fail("timeout"))).toBe(false);
    expect(note(fail("timeout"))).toBe(false);
    expect(sent).toEqual([]);
  });

  it("counts empty answers per model, not across models", () => {
    note(fail("empty-artifact", { model: "m-1" }));
    note(fail("empty-artifact", { model: "m-2" }));
    expect(note(fail("empty-artifact", { model: "m-1" }))).toBe(false);
    expect(sent).toEqual([]);
  });
});

describe("noteOutsideCall: once per cause per day", () => {
  it("the same cause stays quiet under 24h and notifies after", () => {
    expect(note(fail("model-unavailable"))).toBe(true);
    const later = new Date(T0.getTime() + ALERT_REPEAT_MS - 1000);
    expect(note(fail("model-unavailable"), { now: later })).toBe(false);
    const over = new Date(T0.getTime() + ALERT_REPEAT_MS + 1000);
    expect(note(fail("model-unavailable"), { now: over })).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it("a success re-arms auth and model-gone", () => {
    note(fail("auth"));
    note(fail("model-unavailable"));
    expect(sent).toHaveLength(2);
    note(ok());
    expect(note(fail("auth"))).toBe(true);
    expect(note(fail("model-unavailable"))).toBe(true);
  });

  it("a success does not re-arm a usage limit", () => {
    expect(note(fail("quota-exhausted"))).toBe(true);
    note(ok());
    expect(note(fail("quota-exhausted"))).toBe(false);
  });

  it("remembers two causes at once", () => {
    note(fail("auth"));
    note(fail("model-unavailable"));
    expect(note(fail("auth"))).toBe(false);
    expect(note(fail("model-unavailable"))).toBe(false);
    expect(sent).toHaveLength(2);
  });

  it("a success does not re-arm an unrecognised failure, and each model has its own", () => {
    expect(note(fail("unknown"))).toBe(true);
    note(ok());
    expect(note(fail("unknown"))).toBe(false);
    expect(note(fail("unknown", { model: "claude-opus-5-5-high" }))).toBe(true);
  });
  it("a success re-arms a missing tool", () => {
    const missing = fail("unknown", { skipReason: "agy-not-found" });
    expect(note(missing)).toBe(true);
    expect(note(missing)).toBe(false);
    note(ok());
    expect(note(missing)).toBe(true);
  });

  it("repeated timeouts are announced again after a success, at the third one", () => {
    const three = () => [1, 2, 3].map(() => note(fail("timeout")));
    expect(three()).toEqual([false, false, true]);
    expect(note(fail("timeout"))).toBe(false);
    note(ok());
    expect(three()).toEqual([false, false, true]);
  });

  it("a success on another model leaves a withdrawn model announced", () => {
    expect(note(fail("model-unavailable"))).toBe(true);
    note(ok({ model: "m-2" }));
    expect(note(fail("model-unavailable"))).toBe(false);
  });

  it("a success on another model does not reset the timeout count", () => {
    note(fail("timeout"));
    note(fail("timeout"));
    note(ok({ model: "m-2" }));
    expect(note(fail("timeout"))).toBe(true);
  });

  it("any success re-arms spawn-failed; none re-arms a rejected format", () => {
    const spawn = fail("spawn-failed", { skipReason: "spawn-failed" });
    const schema = fail("unknown", { skipReason: "agy-schema-rejected" });
    expect(note(spawn)).toBe(true);
    expect(note(schema)).toBe(true);
    note(ok({ model: "m-2" }));
    expect(note(spawn)).toBe(true);
    expect(note(schema)).toBe(false);
  });

  it("a success touches no file when there is nothing to clear", () => {
    expect(note(ok())).toBe(false);
    expect(fs.existsSync(stateFile)).toBe(false);
    note(fail("quota-exhausted"));
    const before = fs.readFileSync(stateFile, "utf8");
    note(ok());
    expect(fs.readFileSync(stateFile, "utf8")).toBe(before);
  });
});

describe("noteOutsideCall: a broken cache never blocks the notice", () => {
  it("still notifies while another process holds the lock", () => {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    withFileLockSync(`${stateFile}.lock`, () => {
      expect(note(fail("model-unavailable"))).toBe(true);
    });
    expect(sent).toHaveLength(1);
  });

  it("a timeout stays quiet while another process holds the lock", () => {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    withFileLockSync(`${stateFile}.lock`, () => {
      expect(note(fail("timeout"))).toBe(false);
    });
    expect(sent).toEqual([]);
  });

  it("treats a corrupt file as empty", () => {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, "{not json");
    expect(note(fail("auth"))).toBe(true);
    expect(note(fail("auth"))).toBe(false);
  });

  it("still notifies when the cache cannot be written", () => {
    fs.writeFileSync(path.join(dir, "cache"), "a file, not a directory");
    expect(note(fail("auth"))).toBe(true);
  });
});

describe("describeBlockedCall", () => {
  const long = "x".repeat(300);
  const schema = { skipReason: "agy-schema-rejected" };

  it.each([
    fail("model-unavailable", { model: long }),
    fail("auth", { model: long }),
    fail("unknown", { model: long, skipReason: "agy-not-found" }),
    fail("quota-exhausted", { model: long }),
    fail("quota-exhausted", { model: `claude-${long}` }),
    fail("timeout", { model: long }),
    fail("unknown", { model: long, task: "scout" }),
    fail("unknown", { model: long, ...schema }),
    fail("spawn-failed", { model: long, skipReason: "spawn-failed" }),
    fail("unknown", { model: long }),
    fail("model-unavailable", { model: long, task: "plan-review-r2" }),
    fail("unknown", { model: long, task: "epic-design-review-r2", ...schema }),
    fail("timeout", { model: `claude-${long}`, task: "agy-reroute-bug" }),
  ])("keeps the text within 180 characters and the next step last", (call) => {
    const d = describeBlockedCall(call)!;
    expect(d.text.length).toBeLessThanOrEqual(180);
    expect(d.text).not.toContain("skipped");
    expect(d.text).toMatch(
      /(Run flow doctor\.|Run agy and sign in\.|It resumes by itself\.|Run agy to check the sign-in\.|Run agy to see the error\.|please report it\.)$/,
    );
  });

  it.each([
    ["plan-review-r1", "Plan review"],
    ["epic-design-review-r1", "Epic design review"],
    ["blind-survey-judge-a", "Method survey"],
    ["research-gather", "Research"],
    ["gemini-review", "Code review"],
    ["gemini-intent-guess", "Code review"],
    ["agy-lens-security", "Code review"],
    ["agy-reroute-bug", "Code review"],
    ["scout", "Code scouting"],
    ["something-else", "An outside review"],
  ])("%s leads with %s", (task, label) => {
    const d = describeBlockedCall(
      fail("model-unavailable", { task, model: "gemini-4-carbon-medium" }),
    )!;
    expect(d.text.startsWith(`${label} had no Gemini opinion: `)).toBe(true);
  });

  it("matches the documented example", () => {
    expect(
      describeBlockedCall(
        fail("model-unavailable", { model: "gemini-4-carbon-medium" }),
      )!.text,
    ).toBe(
      "Plan review had no Gemini opinion: agy no longer offers gemini-4-carbon-medium. Run flow doctor.",
    );
  });

  it("names the vendor from the model, generic when there is none", () => {
    const t = (model: string | null) =>
      describeBlockedCall(fail("auth", { model, task: "gemini-review" }))!.text;
    expect(t("claude-opus-5-5-high")).toContain("no Claude opinion");
    expect(t(null)).toContain("no outside opinion");
  });

  it("says Claude normally takes over when there is a stand-in", () => {
    expect(
      describeBlockedCall(fail("auth", { task: "scout" }))!.text,
    ).toContain("Claude normally takes over this step.");
    expect(describeBlockedCall(fail("auth"))!.text).not.toContain("takes over");
  });

  it("splits a usage limit by model vendor", () => {
    expect(
      describeBlockedCall(fail("quota-exhausted", { model: "claude-x-high" }))!
        .cause,
    ).not.toBe(describeBlockedCall(fail("quota-exhausted"))!.cause);
  });
});

describe("hasClaudeStandIn", () => {
  it("is false for a Gemini model on agy-lens-*", () => {
    expect(hasClaudeStandIn("agy-lens-bug", "gemini-4-carbon-high")).toBe(
      false,
    );
    expect(hasClaudeStandIn("agy-lens-bug", null)).toBe(false);
    expect(hasClaudeStandIn("research-gather", "m-1")).toBe(false);
  });
});
