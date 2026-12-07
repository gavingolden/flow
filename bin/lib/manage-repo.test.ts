import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeManagerRecord, type ManagerRecord } from "./manager-record";
import { knownRepos, resolveRepo, type KnownRepo } from "./manage-repo";
import { writeState, type PipelineState } from "./state";

const flow: KnownRepo = { name: "flow", path: "/r/flow" };
const econ: KnownRepo = { name: "econ-data", path: "/r/econ-data" };
const known = [econ, flow];

describe("resolveRepo", () => {
  it("should prefer the repo cwd is in over the flag and the words", () => {
    expect(
      resolveRepo(
        { cwd: "/r/flow/bin", flag: "econ-data", words: "watch econ-data" },
        known,
      ),
    ).toEqual({ ok: true, repo: flow });
  });

  it("should pick the deepest known repo when one is nested in another", () => {
    const inner: KnownRepo = { name: "inner", path: "/r/flow/vendor/inner" };
    expect(
      resolveRepo({ cwd: "/r/flow/vendor/inner/src" }, [flow, inner]),
    ).toEqual({ ok: true, repo: inner });
  });

  it("should not treat a sibling path with a shared prefix as inside the repo", () => {
    const r = resolveRepo({ cwd: "/r/flow-extras" }, known);
    expect(r).toMatchObject({ ok: false, reason: "none" });
  });

  it("should resolve a flag naming a known repo", () => {
    expect(resolveRepo({ cwd: "/tmp", flag: "econ-data" }, known)).toEqual({
      ok: true,
      repo: econ,
    });
  });

  it("should report unknown for a flag naming no known repo", () => {
    expect(resolveRepo({ cwd: "/tmp", flag: "nope" }, known)).toEqual({
      ok: false,
      reason: "unknown",
      known,
    });
  });

  it("should resolve words naming exactly one known repo", () => {
    expect(
      resolveRepo({ cwd: "/tmp", words: "keep an eye on econ-data" }, known),
    ).toEqual({ ok: true, repo: econ });
  });

  it("should report ambiguous for words naming two known repos", () => {
    expect(
      resolveRepo({ cwd: "/tmp", words: "flow and econ-data" }, known),
    ).toMatchObject({ ok: false, reason: "ambiguous" });
  });

  it("should report none, with the known list, for words naming no repo", () => {
    expect(resolveRepo({ cwd: "/tmp", words: "watch things" }, known)).toEqual({
      ok: false,
      reason: "none",
      known,
    });
    expect(resolveRepo({ cwd: "/tmp" }, known)).toMatchObject({
      reason: "none",
    });
  });

  it("should not match a repo name that is a substring of another word", () => {
    expect(
      resolveRepo({ cwd: "/tmp", words: "the workflow-tools repo" }, known),
    ).toMatchObject({ ok: false, reason: "none" });
    expect(
      resolveRepo({ cwd: "/tmp", words: "flow-extras" }, known),
    ).toMatchObject({ ok: false, reason: "none" });
  });
});

describe("knownRepos", () => {
  let dir: string;
  let stateDir: string;
  let root: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrepo-"));
    stateDir = path.join(dir, "state");
    root = path.join(dir, "manager");
    fs.mkdirSync(stateDir);
    fs.mkdirSync(root);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const put = (slug: string, repo: string) =>
    writeState(
      {
        slug,
        phase: "implementing",
        repo,
        updatedAt: "2026-11-12T00:00:00.000Z",
      } as PipelineState,
      stateDir,
    );
  const record = (repo: string, repoPath: string): ManagerRecord => ({
    version: 2,
    repo,
    repoPath,
    window: "manager",
    mode: "drive",
    startedAt: "2026-11-12T00:00:00.000Z",
    model: "opus",
    effort: "high",
    heartbeatSec: 900,
  });

  it("should merge state-file repos and home folders, deduped and sorted", () => {
    put("a", "/r/flow");
    put("b", "/r/flow");
    put("c", "/r/zeta");
    fs.mkdirSync(path.join(root, "flow"));
    fs.mkdirSync(path.join(root, "econ-data"));
    writeManagerRecord(
      record("econ-data", "/r/econ-data"),
      path.join(root, "econ-data"),
    );
    expect(knownRepos({ stateDir, root })).toEqual([
      { name: "econ-data", path: "/r/econ-data" },
      { name: "flow", path: "/r/flow" },
      { name: "zeta", path: "/r/zeta" },
    ]);
  });

  it("should skip reserved names, plain files and a home with no known path", () => {
    for (const d of ["rulings", "checkpoint", "orphan"])
      fs.mkdirSync(path.join(root, d));
    fs.writeFileSync(path.join(root, "grants.json"), "{}");
    expect(knownRepos({ stateDir, root })).toEqual([]);
  });

  it("should read an absent state dir and root as empty", () => {
    expect(
      knownRepos({
        stateDir: path.join(dir, "none"),
        root: path.join(dir, "none-root"),
      }),
    ).toEqual([]);
  });
});
