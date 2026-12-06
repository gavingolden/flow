import { spawn, type ChildProcess } from "node:child_process";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { listDecisions, readDecisionMeta } from "./decision-store";
import { prepareDecision } from "./exec-review-plan";
import { defaultExecDeps } from "./exec-review-shared";
import { makeEnv, planWith, type Env } from "./exec-review-test-deps";

const FIXTURE = path.join(__dirname, "exec-review-prepare-race.fixture.ts");
const ROUNDS = 3;
const MIN = 60 * 1000;

function run(args: string[]): { child: ChildProcess; out: Promise<string> } {
  const child = spawn("bun", [FIXTURE, ...args], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let text = "";
  child.stdout?.on("data", (d: Buffer) => (text += d.toString()));
  const out = new Promise<string>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", () => resolve(text.trim()));
  });
  return { child, out };
}

const common = (e: Env) => [e.stateDir, e.managerHome, e.homeDir];
/** Paused now (the fixture processes use the real clock) and carrying a PR, so the snapshot has a fetch to stall in. */
const withPr = (e: Env) =>
  e.addPipeline("feat", { pr: 7, updatedAt: new Date().toISOString() });

async function waitFor(ok: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("a real preparation against a real queue pass", () => {
  it("never refuses a live preparation, even when the pass's clock is 10 minutes ahead", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const e = makeEnv();
      try {
        withPr(e);
        const startAt = String(Date.now() + 1000);
        const prepare = run(["prepare", ...common(e), "feat", startAt, "2500"]);
        const pass = run([
          "pass",
          ...common(e),
          e.repoName,
          startAt,
          String(10 * MIN),
        ]);

        const [prepared, passed] = [
          JSON.parse(await prepare.out),
          JSON.parse(await pass.out),
        ];

        expect(["started", "queued"]).toContain(prepared.state);
        expect(passed.sawWindow).toBe(true);
        expect(passed.reaped).toEqual([]);
        expect(
          readDecisionMeta(e.repoHome, prepared.decisionId)?.state,
        ).not.toBe("refused");
      } finally {
        e.cleanup();
      }
    }
  }, 60_000);

  it("starts a plan sharing a file with a preparation that was killed mid-snapshot, within the grace", async () => {
    const e = makeEnv();
    try {
      withPr(e);
      const shared = planWith(["src/feat.ts"]);
      e.addPipeline("other", {}, shared);
      const prepare = run([
        "prepare",
        ...common(e),
        "feat",
        String(Date.now()),
        "30000",
      ]);
      await waitFor(
        () => listDecisions(e.repoHome).some((d) => d.snapshotAt === undefined),
        15_000,
      );
      prepare.child.kill("SIGKILL");
      await prepare.out;
      const deps = e.deps({ pidAlive: defaultExecDeps().pidAlive });

      const r = prepareDecision(
        { slug: "other", kind: "plan", watch: false },
        deps,
      );

      expect(r.state).toBe("started");
      const orphan = listDecisions(e.repoHome).find((d) => d.slug === "feat");
      expect(orphan?.state).toBe("refused");
    } finally {
      e.cleanup();
    }
  }, 60_000);
});
