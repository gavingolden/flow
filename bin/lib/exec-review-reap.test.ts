import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDecisionMeta, updateDecisionMeta } from "./decision-store";
import { writeOutcome } from "./exec-review-conclude";
import { finishDecision, reapStale } from "./exec-review-finish";
import { runJudge } from "./exec-review-judge";
import { prepareDecision } from "./exec-review-plan";
import { noVerdict, withFinishLock } from "./exec-review-reap";
import { readManagerLog } from "./manager-log";
import {
  goodVerdict,
  makeEnv,
  planWith,
  type Env,
} from "./exec-review-test-deps";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const state = (id: string) => readDecisionMeta(e.repoHome, id)?.state;
// Past the 9-minute time limit, inside three of them.
const later = { now: () => new Date(Date.UTC(2026, 9, 26, 1, 22)) };
const muchLater = { now: () => new Date(Date.UTC(2026, 9, 27)) };
const judgeFile = (id: string) =>
  path.join(e.repoHome, "decisions", id, "judge.json");

function running() {
  const r = prepareDecision({ slug: "feat", kind: "plan" }, e.deps());
  expect(r.state).toBe("started");
  return r.decisionId;
}

describe("the reaper", () => {
  it("leaves a running decision whose process is alive, and its verdict is concluded when the judge returns", () => {
    const id = running();
    e.alive.add(4242);
    expect(reapStale(e.repoHome, e.deps(later))).toEqual([]);
    expect(state(id)).toBe("running");
    e.reply = { env: { ran: true }, result: goodVerdict() };
    runJudge(e.repoHome, id, e.deps());
    expect(readDecisionMeta(e.repoHome, id)?.result?.action).toBe("approve");
  });

  it("reaps a running decision past three time limits even when its pid is alive (a reused pid)", () => {
    const id = running();
    e.alive.add(4242);
    expect(reapStale(e.repoHome, e.deps(muchLater))).toEqual([id]);
    expect(readDecisionMeta(e.repoHome, id)?.result?.action).toBe("no-verdict");
  });

  it("reaps a running decision whose process is gone", () => {
    const id = running();
    expect(reapStale(e.repoHome, e.deps())).toEqual([id]);
    expect(readDecisionMeta(e.repoHome, id)?.result?.action).toBe("no-verdict");
  });

  it("writes nothing when the judge ends the decision first", () => {
    const id = running();
    const deps = e.deps({
      pidAlive: () => {
        updateDecisionMeta(e.repoHome, id, { state: "finished" });
        return false;
      },
    });
    expect(reapStale(e.repoHome, deps)).toEqual([]);
    expect(fs.existsSync(judgeFile(id))).toBe(false);
    expect(state(id)).toBe("finished");
  });

  it("concludes a landed decision nobody is finishing, so a decision sharing its file starts", () => {
    const shared = planWith(["src/shared.ts"]);
    e.addPipeline("feat", {}, shared);
    e.addPipeline("other", {}, shared);
    const a = running();
    e.alive.add(4242);
    const b = prepareDecision({ slug: "other", kind: "plan" }, e.deps());
    expect(b.state).toBe("queued");
    e.spawns.length = 0;
    fs.writeFileSync(
      judgeFile(a),
      JSON.stringify({
        exitCode: 0,
        costUsd: 0.1,
        ms: 1,
        verdictReturned: false,
        timedOut: false,
      }),
    );
    updateDecisionMeta(e.repoHome, a, { state: "landed" });
    expect(reapStale(e.repoHome, e.deps())).toEqual([a]);
    expect(state(a)).toBe("finished");
    expect(state(b.decisionId)).toBe("running");
    expect(e.spawns).toHaveLength(1);
  });

  it("finishes a decision left at landed with its verdict written, in one pass, and starts the queued plan", () => {
    const shared = planWith(["src/shared.ts"]);
    e.addPipeline("feat", {}, shared);
    e.addPipeline("other", {}, shared);
    const a = running();
    e.alive.add(4242);
    const b = prepareDecision({ slug: "other", kind: "plan" }, e.deps());
    expect(b.state).toBe("queued");
    e.spawns.length = 0;
    fs.writeFileSync(
      path.join(e.repoHome, "decisions", a, "verdict.json"),
      JSON.stringify(goodVerdict()),
    );
    fs.writeFileSync(
      judgeFile(a),
      JSON.stringify({
        exitCode: 0,
        costUsd: 0.1,
        ms: 1,
        verdictReturned: true,
        timedOut: false,
      }),
    );
    updateDecisionMeta(e.repoHome, a, { state: "landed" });
    reapStale(e.repoHome, e.deps());
    expect(state(a)).toBe("finished");
    expect(readDecisionMeta(e.repoHome, a)?.result?.action).toBe("approve");
    expect(state(b.decisionId)).toBe("running");
  });
});

describe("ending a decision with no verdict", () => {
  it("keeps its specific reason when a competing conclude interleaves after the transition", () => {
    const id = running();
    let raced = false;
    const deps = e.deps({
      readFile: (p) => {
        if (p === judgeFile(id) && !raced) {
          raced = true;
          // A finisher that can take the lock concludes with whatever records exist now.
          try {
            withFinishLock(
              e.repoHome,
              id,
              () => {
                const m = readDecisionMeta(e.repoHome, id);
                if (m?.state === "landed")
                  writeOutcome(e.repoHome, m, e.deps());
              },
              { timeoutMs: 50, pollMs: 10 },
            );
          } catch {
            // the lock is held by noVerdict: the competitor waits, as it should
          }
        }
        return fs.readFileSync(p, "utf8");
      },
    });

    const ended = noVerdict(
      e.repoHome,
      id,
      deps,
      "the judge process could not be started",
      ["running"],
    );

    expect(ended).toBe(true);
    expect(
      fs.readFileSync(
        path.join(e.repoHome, "decisions", id, "escalation.md"),
        "utf8",
      ),
    ).toContain("the judge process could not be started");
  });

  it("leaves a decision an outside finish ended landed, never running, once its log line is written", () => {
    const id = running();
    const deps = e.deps({
      recordEvent: () => {
        throw new Error("crash after the log line");
      },
    });

    expect(() =>
      finishDecision({ repo: e.repoName, decisionId: id }, deps),
    ).toThrow("crash after the log line");

    expect(state(id)).toBe("landed");
    expect(
      readManagerLog({ repo: e.repoName }, e.repoHome).filter(
        (l) => l.kind === "decision",
      ),
    ).toHaveLength(1);
  });
});
