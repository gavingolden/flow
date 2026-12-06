import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  listDecisions,
  readDecisionMeta,
  updateDecisionMeta,
} from "./decision-store";
import { taskPaths } from "./exec-review-overlap";
import { prepareDecision } from "./exec-review-plan";
import { canStart } from "./exec-review-queue";
import { dropIfInterrupted, prepareDied } from "./exec-review-recheck";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";
import { readManagerLog } from "./manager-log";

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.cleanup());

const shared = planWith(["src/shared.ts"]);
const state = (id: string) => readDecisionMeta(e.repoHome, id)?.state;
const refusals = () =>
  readManagerLog({ repo: e.repoName }, e.repoHome).filter(
    (l) => l.decision?.action === "refused",
  );

describe("the start rule and a decision whose preparation died", () => {
  const files = () => taskPaths(shared);
  const orphan = (preparePid?: number) =>
    e.seed({
      id: "plan-orphan",
      taskPaths: files(),
      snapshotAt: undefined,
      ...(preparePid === undefined ? {} : { preparePid }),
    });
  const later = () =>
    e.seed({
      id: "plan-later",
      slug: "other",
      taskPaths: files(),
      createdAt: "2026-10-26T01:00:00.000Z",
    });

  it("does not treat an orphan whose process is gone as ahead of a decision sharing its file", () => {
    const o = orphan(99_999);
    const l = later();
    const alive = (pid: number) => e.alive.has(pid);

    expect(prepareDied(o, alive)).toBe(true);
    expect(canStart(l, [o, l], alive)).toEqual({ ok: true });
  });

  it("still blocks behind an orphan whose process is alive, or when no liveness check is given", () => {
    e.alive.add(4242);
    const o = orphan(4242);
    const l = later();

    expect(canStart(l, [o, l], (pid) => e.alive.has(pid))).toEqual({
      ok: false,
      blockedBy: "plan-orphan",
    });
    expect(canStart(l, [o, l])).toEqual({
      ok: false,
      blockedBy: "plan-orphan",
    });
  });
});

describe("a pass that read a decision before its preparation recorded the snapshot", () => {
  it("does not refuse it", () => {
    const stale = e.seed({
      id: "plan-x",
      snapshotAt: undefined,
      preparePid: 99_999,
    });
    updateDecisionMeta(e.repoHome, "plan-x", {
      snapshotAt: "2026-10-26T01:02:00.000Z",
    });

    expect(dropIfInterrupted(e.repoHome, stale, e.deps())).toBe(false);

    expect(state("plan-x")).toBe("queued");
    expect(refusals()).toHaveLength(0);
  });
});

describe("a Prepare whose decision was dropped before it recorded its snapshot", () => {
  it("reports refused with prepare-interrupted, not existing", () => {
    e.addPipeline("sib", { phase: "implementing" }, planWith(["src/sib.ts"]));
    const base = e.deps();
    let dropped = false;
    const deps = e.deps({
      writeFile: (p, c) => {
        if (p.includes("siblings") && !dropped) {
          dropped = true;
          const [d] = listDecisions(e.repoHome);
          dropIfInterrupted(e.repoHome, d, e.deps({ pidAlive: () => false }));
        }
        base.writeFile(p, c);
      },
    });

    const r = prepareDecision(
      { slug: "feat", kind: "plan", watch: false },
      deps,
    );

    expect(dropped).toBe(true);
    expect(r).toMatchObject({
      state: "refused",
      failed: "prepare-interrupted",
    });
    expect(state(r.decisionId)).toBe("refused");
    expect(refusals()).toHaveLength(1);
    expect(e.spawns).toHaveLength(0);
  });
});
