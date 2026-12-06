import { spawn } from "node:child_process";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { listDecisions } from "./decision-store";
import { makeEnv, planWith } from "./exec-review-test-deps";
import { taskPaths } from "./exec-review-overlap";

const FIXTURE = path.join(__dirname, "exec-review-start-race.fixture.ts");
const ROUNDS = 3;

function racer(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("bun", [FIXTURE, ...args], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", reject);
    child.on("close", () => resolve(out.trim()));
  });
}

async function race(opts: {
  running: number;
  queued: number;
  budgetUsd: number;
}): Promise<{ kinds: string[]; running: number; queued: number }> {
  const e = makeEnv();
  try {
    for (let k = 0; k < opts.running; k++) {
      e.seed({ id: `plan-r${k}`, state: "running", pid: 100 + k });
    }
    const ids: string[] = [];
    for (let k = 0; k < opts.queued; k++) {
      const slug = `p${k}`;
      e.addPipeline(slug, {}, planWith([`src/${slug}.ts`]));
      const id = `plan-q${k}`;
      e.seed({
        id,
        slug,
        taskPaths: taskPaths(planWith([`src/${slug}.ts`])),
      });
      ids.push(id);
    }
    const startAt = Date.now() + 1500;
    const kinds = await Promise.all(
      ids.map((id) =>
        racer([
          e.stateDir,
          e.managerHome,
          e.repoName,
          id,
          String(startAt),
          String(opts.budgetUsd),
        ]),
      ),
    );
    const all = listDecisions(e.repoHome);
    return {
      kinds,
      running: all.filter((d) => d.state === "running").length,
      queued: all.filter((d) => d.state === "queued").length,
    };
  } finally {
    e.cleanup();
  }
}

describe("real processes racing for the start lock", () => {
  it("never run more than four judgments, and exactly one of eight starts", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const r = await race({ running: 3, queued: 8, budgetUsd: 1000 });
      expect(r.running).toBe(4);
      expect(r.kinds.filter((k) => k === "started")).toHaveLength(1);
    }
  }, 60_000);

  it("start one of two queued judgments when the day has room for one call", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const r = await race({ running: 0, queued: 2, budgetUsd: 3 });
      expect(r.running).toBe(1);
      expect(r.queued).toBe(1);
      expect(r.kinds.filter((k) => k === "started")).toHaveLength(1);
    }
  }, 60_000);
});
