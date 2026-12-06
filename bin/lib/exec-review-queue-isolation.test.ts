import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readDecisionMeta, updateDecisionMeta } from "./decision-store";
import { PASS_FAILURE_LIMIT, startQueued } from "./exec-review-finish";
import { taskPaths } from "./exec-review-overlap";
import { prepareDecision } from "./exec-review-plan";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";

let e: Env;
let stderr: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  e = makeEnv();
  stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(() => {
  stderr.mockRestore();
  e.cleanup();
});

const state = (id: string) => readDecisionMeta(e.repoHome, id)?.state;
const stderrText = () =>
  stderr.mock.calls.map((c: unknown[]) => String(c[0])).join("");
/** Writes fail for a queued decision's packet build and for a landed decision's outcome file. */
const failing = (ids: string[]) =>
  e.deps({
    writeFile: (p, c) => {
      const id = ids.find((i) => p.includes(`${path.sep}${i}${path.sep}`));
      const target = id === "plan-landed" ? "escalation.md" : "packet.md";
      if (id !== undefined && p.endsWith(target)) {
        throw new Error(`disk trouble for ${id}`);
      }
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, c);
    },
  });

describe("a queue pass with one decision failing", () => {
  it("lets decide return its own result, and starts the other queued decision", () => {
    e.addPipeline("bad", {}, planWith(["src/bad.ts"]));
    e.addPipeline("good", {}, planWith(["src/good.ts"]));
    e.addPipeline("landed", {}, planWith(["src/landed.ts"]));
    e.addPipeline("fresh", {}, planWith(["src/fresh.ts"]));
    e.seed({ id: "plan-bad", slug: "bad" });
    e.seed({ id: "plan-good", slug: "good" });
    e.seed({ id: "plan-landed", slug: "landed", state: "landed" });

    const r = prepareDecision(
      { slug: "fresh", kind: "plan", watch: false },
      failing(["plan-bad", "plan-landed"]),
    );

    expect(r.state).toBe("started");
    expect(state("plan-good")).toBe("running");
    expect(state("plan-bad")).toBe("queued");
    expect(state("plan-landed")).toBe("landed");
    expect(stderrText()).toContain("plan-bad");
    expect(stderrText()).toContain("plan-landed");
  });

  it("ends a decision whose start fails three passes in a row, with the error as its reason, and starts its neighbour", () => {
    const files = taskPaths(planWith(["src/shared.ts"]));
    e.addPipeline("bad", {}, planWith(["src/shared.ts"]));
    e.addPipeline("next", {}, planWith(["src/shared.ts"]));
    e.seed({ id: "plan-bad", slug: "bad", taskPaths: files });
    e.seed({ id: "plan-next", slug: "next", taskPaths: files });
    const deps = failing(["plan-bad"]);

    for (let pass = 1; pass < PASS_FAILURE_LIMIT; pass++) {
      expect(startQueued(e.repoHome, deps)).toEqual([]);
      expect(state("plan-bad")).toBe("queued");
      expect(state("plan-next")).toBe("queued");
    }
    expect(startQueued(e.repoHome, deps)).toEqual([]);

    expect(state("plan-bad")).toBe("finished");
    expect(
      fs.readFileSync(
        path.join(e.repoHome, "decisions", "plan-bad", "escalation.md"),
        "utf8",
      ),
    ).toContain("disk trouble for plan-bad");
    expect(state("plan-next")).toBe("running");
  });

  it("does not end a decision whose failed passes are broken up by a clean one", () => {
    const files = taskPaths(planWith(["src/shared.ts"]));
    e.addPipeline("bad", {}, planWith(["src/shared.ts"]));
    e.addPipeline("busy", {}, planWith(["src/shared.ts"]));
    e.seed({ id: "plan-bad", slug: "bad", taskPaths: files });
    const deps = failing(["plan-bad"]);
    const clean = e.deps();

    startQueued(e.repoHome, deps);
    startQueued(e.repoHome, deps);
    expect(readDecisionMeta(e.repoHome, "plan-bad")?.passFailures).toBe(2);
    e.seed({
      id: "plan-busy",
      slug: "busy",
      state: "running",
      taskPaths: files,
    });
    startQueued(e.repoHome, clean);
    expect(readDecisionMeta(e.repoHome, "plan-bad")?.passFailures).toBe(0);
    fs.rmSync(path.join(e.repoHome, "decisions", "plan-busy"), {
      recursive: true,
    });
    startQueued(e.repoHome, deps);
    startQueued(e.repoHome, deps);

    expect(state("plan-bad")).toBe("queued");
  });

  it("counts a neighbour's failed pass once when an escalation runs a nested pass", () => {
    e.addPipeline("one", {}, planWith(["src/one.ts"]));
    e.addPipeline("two", {}, planWith(["src/two.ts"]));
    e.seed({ id: "plan-one", slug: "one" });
    e.seed({ id: "plan-two", slug: "two" });
    updateDecisionMeta(e.repoHome, "plan-one", {
      passFailures: PASS_FAILURE_LIMIT - 1,
    });

    startQueued(e.repoHome, failing(["plan-one", "plan-two"]));

    expect(state("plan-one")).toBe("finished");
    expect(readDecisionMeta(e.repoHome, "plan-two")?.passFailures).toBe(1);
  });
});
