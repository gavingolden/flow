import { describe, expect, it, vi } from "vitest";
import {
  observeAndSave,
  observeWorkflowRows,
  workflowAction,
  type ObserveGh,
} from "./manual-row-observe";
import type { PipelineState, UntrackedItem } from "./state";

const AT = "2026-01-02T00:00:00Z";
const URL = "https://example.invalid/runs/1";

const row = (
  title: string,
  extra: Partial<UntrackedItem> = {},
): UntrackedItem => ({
  id: 1,
  title,
  source: "turn-end",
  at: AT,
  kind: "manual",
  ...extra,
});

const state = (...items: UntrackedItem[]): PipelineState => ({
  slug: "s",
  phase: "merged",
  repo: "/r",
  updatedAt: "t",
  untracked: items,
});

const run = (extra: Record<string, unknown> = {}) => ({
  url: URL,
  createdAt: "2026-01-03T10:00:00Z",
  headBranch: "main",
  event: "workflow_dispatch",
  conclusion: "success",
  ...extra,
});

const ghReturning = (runs: unknown) =>
  vi.fn<ObserveGh>(() => ({ stdout: JSON.stringify(runs), exitCode: 0 }));

const observe = (s: PipelineState, gh: ObserveGh) =>
  observeWorkflowRows(s, {
    gh,
    defaultBranch: () => "main",
    now: () => "2026-01-04T00:00:00Z",
  });

describe("workflowAction", () => {
  it.each([
    ["gh workflow run deploy.yml", { workflow: "deploy.yml" }],
    [
      "run `gh workflow run deploy.yml --ref release`",
      { workflow: "deploy.yml", ref: "release" },
    ],
    [
      'run the "Widget Plan / Apply" workflow',
      { workflow: "Widget Plan / Apply" },
    ],
    [
      "after merge: `gh workflow run deploy.yml -r release`.",
      { workflow: "deploy.yml", ref: "release" },
    ],
  ])("reads %s", (title, expected) => {
    expect(workflowAction(row(title))).toEqual(expected);
  });

  it.each([
    "gh workflow run deploy.yml -f env=prod",
    "gh workflow run deploy.yml --raw-field a=1",
    "gh workflow run deploy.yml and confirm the banner",
    "gh workflow run deploy.yml, then restart the worker",
    "gh workflow run --ref main deploy.yml",
    "restart the worker",
    "gh workflow run deploy.yml and restart the worker",
    "gh workflow run deploy.yml, rotate the token",
    "gh workflow run deploy.yml && ./scripts/backfill.sh",
    "gh workflow run deploy.yml; restart-worker",
    "gh workflow run deploy.yml after rotating the secret",
    "gh workflow run build.yml and gh workflow run deploy.yml",
    "gh workflow run deploy.yml -R org/infra",
    "gh workflow run deploy.yml --repo org/infra",
    'disable the "Nightly" workflow',
    'delete the "Old deploy" workflow',
    'run the "Plan" workflow and the "Apply" workflow',
    'run the "Plan" workflow, then tidy up',
    "failed follow-up: gh workflow run deploy.yml && ./smoke.sh — exit 1",
  ])("leaves %s to the owner", (title) => {
    expect(workflowAction(row(title))).toBeNull();
  });

  it("skips work rows, closed rows and verified after-merge checks", () => {
    const title = "gh workflow run deploy.yml";
    expect(workflowAction(row(title, { kind: "work" }))).toBeNull();
    expect(workflowAction(row(title, { doneAt: AT }))).toBeNull();
    expect(workflowAction(row(title, { source: "after-merge" }))).toBeNull();
  });
});

describe("observeWorkflowRows", () => {
  const s = state(row("gh workflow run deploy.yml"));

  it("closes on a successful manual run after the row, with its link", () => {
    const gh = ghReturning([run()]);

    const r = observe(s, gh);

    expect(r.closed).toEqual([
      {
        id: 1,
        evidence: `the workflow ran successfully on 2026-01-03 (${URL})`,
      },
    ]);
    expect(r.state.untracked?.[0]).toMatchObject({
      doneAt: "2026-01-04T00:00:00Z",
      doneBy: URL,
    });
    expect(gh.mock.calls[0]).toEqual([
      expect.arrayContaining(["--workflow", "deploy.yml", "--branch", "main"]),
      "/r",
      4000,
    ]);
  });

  it.each([
    ["older", { createdAt: "2026-01-01T00:00:00Z" }],
    ["failed", { conclusion: "failure" }],
    ["on another branch", { headBranch: "feature" }],
    ["push-triggered", { event: "push" }],
  ])("stays open on a run that is %s", (_name, extra) => {
    expect(observe(s, ghReturning([run(extra)])).closed).toEqual([]);
  });

  it.each<[string, ObserveGh]>([
    ["fails", () => ({ stdout: "", exitCode: 1 })],
    [
      "times out",
      () => {
        throw new Error("ETIMEDOUT");
      },
    ],
    ["answers junk", () => ({ stdout: "<html>", exitCode: 0 })],
  ])("stays open when gh %s", (_name, gh) => {
    expect(observe(s, gh).closed).toEqual([]);
  });

  it("closes a failed follow-up row on its command and repeats the whole reason", () => {
    const followup = state(
      row(
        "failed follow-up: gh workflow run deploy.yml — run it, then restart",
        { source: "followup" },
      ),
    );
    expect(
      observe(followup, ghReturning([run()])).closed[0].evidence,
    ).toContain("It also said: run it, then restart");
  });

  it("makes at most 2 calls a turn", () => {
    const gh = ghReturning([]);
    observe(
      state(
        ...[1, 2, 3].map((id) => row(`gh workflow run w${id}.yml`, { id })),
      ),
      gh,
    );
    expect(gh).toHaveBeenCalledTimes(2);
  });

  it("asks once for rows naming the same workflow and closes both", () => {
    const gh = ghReturning([run()]);

    const r = observe(
      state(
        row("gh workflow run deploy.yml", { id: 1 }),
        row("failed follow-up: gh workflow run deploy.yml — exit 1", { id: 2 }),
      ),
      gh,
    );

    expect(gh).toHaveBeenCalledTimes(1);
    expect(r.closed.map((c) => c.id)).toEqual([1, 2]);
  });

  it("reaches a third workflow row on a later turn", () => {
    const asked = new Set<string>();
    const gh: ObserveGh = (args) => {
      asked.add(args[args.indexOf("--workflow") + 1]!);
      return { stdout: "[]", exitCode: 0 };
    };
    const s3 = state(
      ...[1, 2, 3].map((id) => row(`gh workflow run w${id}.yml`, { id })),
    );
    for (const minute of [0, 1]) {
      observeWorkflowRows(s3, {
        gh,
        defaultBranch: () => "main",
        now: () => `2026-01-04T00:0${minute}:00Z`,
      });
    }
    expect([...asked].sort()).toEqual(["w1.yml", "w2.yml", "w3.yml"]);
  });

  it("makes no call when the default branch is unknown", () => {
    const gh = ghReturning([run()]);
    observeWorkflowRows(s, { gh, defaultBranch: () => null });
    expect(gh).not.toHaveBeenCalled();
  });
});

describe("observeAndSave", () => {
  const s = state(row("gh workflow run deploy.yml"));

  it("saves onto a fresh read, keeping rows added meanwhile", () => {
    const write = vi.fn();
    const fresh = state(s.untracked![0], row("added meanwhile", { id: 2 }));

    const r = observeAndSave("s", s, {
      gh: ghReturning([run()]),
      defaultBranch: () => "main",
      read: () => fresh,
      write,
    });

    expect(r.closed).toHaveLength(1);
    expect(write.mock.calls[0][0].untracked).toHaveLength(2);
    expect(write.mock.calls[0][0].untracked[0].doneBy).toBe(URL);
  });

  it("writes nothing when nothing closed", () => {
    const write = vi.fn();
    observeAndSave("s", s, {
      gh: ghReturning([]),
      defaultBranch: () => "main",
      read: () => s,
      write,
    });
    expect(write).not.toHaveBeenCalled();
  });
});
