import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDecisionMeta } from "./decision-store";
import { startPrepared, startQueued } from "./exec-review-finish";
import { taskPaths } from "./exec-review-overlap";
import { evidenceKey, prepareDecision } from "./exec-review-plan";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";
import { readManagerLog } from "./manager-log";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const state = (id: string) => readDecisionMeta(e.repoHome, id)?.state;
const STAMP = "plan-pending-review@2026-10-26T00:00:00.000Z";
const feat = () =>
  evidenceKey({
    slug: "feat",
    stamp: STAMP,
    threadLength: 0,
    newestOwnerPromptId: null,
  });
const shared = planWith(["src/shared.ts"]);

describe("a queued decision with nothing running", () => {
  it("is started by the next Prepare for a different pipeline", () => {
    e.addPipeline("other", {}, planWith(["src/other.ts"]));
    e.seed({ id: "plan-orphan", evidenceKey: feat() });
    const r = prepareDecision(
      { slug: "other", kind: "plan", watch: false },
      e.deps(),
    );
    expect(r.state).toBe("started");
    expect(state("plan-orphan")).toBe("running");
    expect(e.spawns).toHaveLength(2);
  });

  it("is started, and returned as existing, by the Prepare for its own pause", () => {
    e.seed({ id: "plan-orphan", evidenceKey: feat() });
    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      e.deps(),
    );
    expect(r).toMatchObject({ state: "existing", decisionId: "plan-orphan" });
    expect(state("plan-orphan")).toBe("running");
    expect(e.spawns).toHaveLength(1);
  });
});

describe("a decision queued behind one whose start fails", () => {
  it("starts when the first is escalated", () => {
    e.addPipeline("feat", {}, shared);
    e.addPipeline("other", {}, shared);
    const files = taskPaths(shared);
    e.seed({ id: "plan-a", taskPaths: files });
    e.seed({ id: "plan-b", slug: "other", taskPaths: files });
    let calls = 0;
    const deps = e.deps({
      spawnDetached: (argv) => {
        calls++;
        if (calls === 1) return null;
        e.spawns.push(argv);
        return { pid: 4242 };
      },
    });
    expect(startPrepared(e.repoHome, "plan-a", deps).state).toBe("escalated");
    expect(state("plan-a")).toBe("finished");
    expect(state("plan-b")).toBe("running");
    expect(e.spawns).toHaveLength(1);
  });
});

describe("a queued decision whose Prepare died before its snapshot", () => {
  const orphan = (over: object = {}) =>
    e.seed({
      id: "plan-orphan",
      taskPaths: taskPaths(shared),
      snapshotAt: undefined,
      ...over,
    });

  beforeEach(() => {
    e.addPipeline("feat", {}, shared);
    e.addPipeline("other", {}, shared);
  });

  it("is refused after the grace, and the one behind it on a shared file then starts", () => {
    orphan();
    e.seed({ id: "plan-later", slug: "other", taskPaths: taskPaths(shared) });
    expect(startQueued(e.repoHome, e.deps())).toEqual(["plan-later"]);
    expect(state("plan-orphan")).toBe("refused");
    expect(e.spawns).toHaveLength(1);
    const lines = readManagerLog({ repo: e.repoName }, e.repoHome).filter(
      (l) => l.decision?.decisionId === "plan-orphan",
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].decision).toMatchObject({
      action: "refused",
      failedCheck: "prepare-interrupted",
      costUsd: 0,
    });
  });

  it("is refused at once when its preparing process is gone, even within the grace, and the one behind it starts", () => {
    orphan({ createdAt: "2026-10-26T01:02:00.000Z", preparePid: 99_999 });
    e.seed({
      id: "plan-later",
      slug: "other",
      taskPaths: taskPaths(shared),
      createdAt: "2026-10-26T01:02:01.000Z",
    });
    expect(startQueued(e.repoHome, e.deps())).toEqual(["plan-later"]);
    expect(state("plan-orphan")).toBe("refused");
  });

  it("is left alone, and still blocks, while its preparing process is alive, even past the grace", () => {
    orphan({ createdAt: "2026-10-26T00:52:00.000Z", preparePid: 4242 });
    e.alive.add(4242);
    e.seed({
      id: "plan-later",
      slug: "other",
      taskPaths: taskPaths(shared),
      createdAt: "2026-10-26T01:02:01.000Z",
    });
    expect(startQueued(e.repoHome, e.deps())).toEqual([]);
    expect(state("plan-orphan")).toBe("queued");
    expect(state("plan-later")).toBe("queued");
    expect(e.spawns).toHaveLength(0);
  });

  it("is refused once its preparing process has seemed alive past the ceiling, and the one behind it starts", () => {
    orphan({ createdAt: "2026-10-26T00:30:00.000Z", preparePid: 4242 });
    e.alive.add(4242);
    e.seed({
      id: "plan-later",
      slug: "other",
      taskPaths: taskPaths(shared),
      createdAt: "2026-10-26T01:02:01.000Z",
    });
    expect(startQueued(e.repoHome, e.deps())).toEqual(["plan-later"]);
    expect(state("plan-orphan")).toBe("refused");
  });

  it("is left alone, and still blocks, while younger than the grace when no process was recorded", () => {
    orphan({ createdAt: "2026-10-26T01:02:00.000Z" });
    e.seed({
      id: "plan-later",
      slug: "other",
      taskPaths: taskPaths(shared),
      createdAt: "2026-10-26T01:02:01.000Z",
    });
    expect(startQueued(e.repoHome, e.deps())).toEqual([]);
    expect(state("plan-orphan")).toBe("queued");
    expect(state("plan-later")).toBe("queued");
    expect(e.spawns).toHaveLength(0);
  });
});

describe("a Prepare that drops an old version of a queued decision", () => {
  it("gives the decision it was blocking a start in the same call", () => {
    e.addPipeline("feat", {}, shared);
    e.addPipeline("other", {}, shared);
    e.alive.add(4242);
    // The old version is still being prepared, so the pass at the top of Prepare skips it.
    e.seed({
      id: "plan-old",
      evidenceKey: feat(),
      stamp: "plan-pending-review@2026-10-25T00:00:00.000Z",
      taskPaths: taskPaths(shared),
      snapshotAt: undefined,
      preparePid: 4242,
      createdAt: "2026-10-26T01:02:00.000Z",
    });
    e.seed({
      id: "plan-blocked",
      slug: "other",
      taskPaths: taskPaths(shared),
      createdAt: "2026-10-26T01:02:01.000Z",
    });

    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      e.deps(),
    );

    expect(state("plan-old")).toBe("refused");
    expect(state("plan-blocked")).toBe("running");
    expect(r.decisionId).not.toBe("plan-old");
  });
});
