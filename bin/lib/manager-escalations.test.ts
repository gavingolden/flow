import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDecision } from "./decision-store";
import { closeRecord } from "./manager-standing-write";
import { classifyEscalations, splitEscalations } from "./manager-escalations";
import { statePath, writeState, type PipelineState } from "./state";

let dir: string;
let home: string;
let stateDir: string;
const T1 = "2026-12-01T11:00:00.000Z";
const T2 = "2026-12-01T11:30:00.000Z";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mesc-"));
  home = path.join(dir, "flow");
  stateDir = path.join(dir, "state");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const put = (slug: string, phase: string, log: Array<[string, string]>) =>
  writeState(
    {
      slug,
      phase,
      repo: "/r/flow",
      updatedAt: T2,
      phaseLog: log.map(([p, at]) => ({ phase: p, at })),
    } as PipelineState,
    stateDir,
  );

const decide = (id: string, slug: string, stamp: string) =>
  createDecision(home, {
    id,
    repo: "flow",
    slug,
    kind: "plan",
    pauseKey: "plan-approval",
    stamp,
    state: "finished",
    createdAt: T1,
    taskPaths: [],
    evidenceKey: "",
  });

const record = (
  id: string,
  slug: string,
  decisionId: string,
  ts: string,
  shownAt?: string,
) =>
  fs.appendFileSync(
    path.join(home, "standing.jsonl"),
    `${JSON.stringify({
      id,
      kind: "escalation",
      label: slug,
      text: `text ${id}`,
      ownerPromptId: "",
      ts,
      slug,
      decisionId,
      ...(shownAt === undefined ? {} : { shownAt }),
    })}\n`,
  );

const find = (id: string) =>
  classifyEscalations(home, stateDir).find((c) => c.record.id === id);

describe("classifyEscalations", () => {
  it("should collapse same-pause duplicates to the newer one carrying the earlier shown mark", () => {
    put("alpha", "plan-pending-review", [["plan-pending-review", T1]]);
    decide("d1", "alpha", `plan-pending-review@${T1}`);
    decide("d2", "alpha", `plan-pending-review@${T1}`);
    record("e-old", "alpha", "d1", "2026-12-01T11:10:00.000Z", T2);
    record("e-new", "alpha", "d2", "2026-12-01T11:20:00.000Z");
    expect(find("e-new")).toMatchObject({
      live: true,
      record: { shownAt: T2 },
    });
    expect(find("e-old")).toMatchObject({
      live: false,
      supersededBy: "e-new",
    });
    const split = splitEscalations(home, stateDir);
    expect(split.live.map((r) => r.id)).toEqual(["e-new"]);
    expect(split.gone.map((r) => r.id)).toEqual(["e-old"]);
    expect(
      fs.readFileSync(path.join(home, "standing.jsonl"), "utf8").split("\n"),
    ).toHaveLength(3);
  });

  it("should keep the older copy superseded once the survivor is answered", () => {
    put("alpha", "plan-pending-review", [["plan-pending-review", T1]]);
    decide("d1", "alpha", `plan-pending-review@${T1}`);
    decide("d2", "alpha", `plan-pending-review@${T1}`);
    record("e-old", "alpha", "d1", "2026-12-01T11:10:00.000Z");
    record("e-new", "alpha", "d2", "2026-12-01T11:20:00.000Z");
    closeRecord(home, "e-new", new Date(T2));
    expect(find("e-old")).toMatchObject({
      live: false,
      supersededBy: "e-new",
    });
    expect(splitEscalations(home, stateDir).live).toEqual([]);
  });

  it("should keep a record created after the answer live at the same stamp", () => {
    put("alpha", "plan-pending-review", [["plan-pending-review", T1]]);
    decide("d1", "alpha", `plan-pending-review@${T1}`);
    decide("d2", "alpha", `plan-pending-review@${T1}`);
    record("e-old", "alpha", "d1", "2026-12-01T11:10:00.000Z");
    closeRecord(home, "e-old", new Date(T2));
    record("e-later", "alpha", "d2", "2026-12-01T11:40:00.000Z");
    expect(find("e-later")?.live).toBe(true);
  });

  it("should not keep an escalation open after the pause is re-entered", () => {
    put("alpha", "plan-pending-review", [
      ["plan-pending-review", T1],
      ["implementing", "2026-12-01T11:10:00.000Z"],
      ["plan-pending-review", T2],
    ]);
    decide("d1", "alpha", `plan-pending-review@${T1}`);
    record("e1", "alpha", "d1", T1);
    expect(find("e1")).toMatchObject({ live: false, stateFound: true });
  });

  it("should not keep one open once the pipeline is past the pause", () => {
    put("alpha", "implementing", [["implementing", T2]]);
    decide("d1", "alpha", `plan-pending-review@${T1}`);
    record("e1", "alpha", "d1", T1);
    expect(find("e1")?.live).toBe(false);
  });

  it("should tell an absent state file from a malformed one", () => {
    decide("d1", "alpha", `plan-pending-review@${T1}`);
    decide("d2", "beta", `plan-pending-review@${T1}`);
    record("e1", "alpha", "d1", T1);
    record("e2", "beta", "d2", T1);
    fs.writeFileSync(statePath("beta", stateDir), "{ not json");
    expect(find("e1")).toMatchObject({ live: false, stateFound: false });
    expect(find("e2")).toMatchObject({ live: false, stateFound: true });
  });

  it("should keep one open when the phase has no log row but the stamp is valid", () => {
    put("alpha", "plan-pending-review", []);
    decide("d1", "alpha", `plan-pending-review@${T1}`);
    record("e1", "alpha", "d1", T1);
    expect(find("e1")?.live).toBe(true);
  });

  it("should fall back to the pause kind for a none stamp even with a log row", () => {
    put("alpha", "plan-pending-review", [["plan-pending-review", T1]]);
    decide("d1", "alpha", "none");
    record("e1", "alpha", "d1", T1);
    expect(find("e1")?.live).toBe(true);

    put("beta", "implementing", [["implementing", T1]]);
    decide("d2", "beta", "none");
    record("e2", "beta", "d2", T1);
    expect(find("e2")?.live).toBe(false);
  });

  it("should collapse a none-stamp record and a stamped one at the same pause", () => {
    put("alpha", "plan-pending-review", []);
    decide("d1", "alpha", "none");
    decide("d2", "alpha", `plan-pending-review@${T1}`);
    record("e-old", "alpha", "d1", "2026-12-01T11:10:00.000Z");
    record("e-new", "alpha", "d2", "2026-12-01T11:20:00.000Z");
    expect(find("e-new")?.live).toBe(true);
    expect(find("e-old")).toMatchObject({ live: false, supersededBy: "e-new" });
  });

  it("should not trust a decision that belongs to another pipeline", () => {
    put("alpha", "plan-pending-review", [["plan-pending-review", T1]]);
    decide("d1", "beta", `plan-pending-review@${T1}`);
    record("e1", "alpha", "d1", T1);
    expect(find("e1")?.live).toBe(false);
  });
});
