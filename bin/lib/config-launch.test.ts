import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOCOMPACT_UNSET_SOURCE, runConfigLaunchCli } from "./config-launch";
import type { ReadConfigFile } from "./launch-config";
import type { PipelineState } from "./state";

// Config-read seam (mirrors config-models.test.ts): feed a fixture launch
// table so the real ~/.flow/config.json is never touched.
const reader =
  (raw: unknown): ReadConfigFile =>
  () =>
    raw;

const st = (partial: Partial<PipelineState>): PipelineState =>
  ({
    slug: "s",
    phase: "planning",
    repo: "/r",
    updatedAt: "",
    ...partial,
  }) as PipelineState;

describe("runConfigLaunchCli", () => {
  let logSpy!: ReturnType<typeof vi.spyOn>;
  let errSpy!: ReturnType<typeof vi.spyOn>;
  let out: string[];
  let err: string[];

  beforeEach(() => {
    out = [];
    err = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => {
      out.push(String(m ?? ""));
    });
    errSpy = vi.spyOn(console, "error").mockImplementation((m?: unknown) => {
      err.push(String(m ?? ""));
    });
  });

  afterEach(() => {
    logSpy.mockRestore();
    errSpy.mockRestore();
  });

  it("renders the four non-effort launch settings with SOURCE built-in (...) when config is empty", () => {
    const code = runConfigLaunchCli([], { read: reader({}) });
    expect(code).toBe(0);
    const table = out.join("\n");
    for (const setting of [
      "autoMerge",
      "waitForCopilot",
      "forceResearch",
      "interviewMode",
    ]) {
      const row = table
        .split("\n")
        .find(
          (l) => l.startsWith(setting + " ") || l.startsWith(setting + "\t"),
        );
      expect(row).toBeDefined();
      expect(row).toMatch(/built-in \(/);
    }
  });

  it("describes an unset effort as Claude Code's own setting, in the same words as config models, never built-in", () => {
    runConfigLaunchCli([], { read: reader({}) });
    const row = out
      .join("\n")
      .split("\n")
      .find((l) => l.startsWith("effort "));
    expect(row).toContain(
      "not set by flow — Claude Code's own setting applies (your saved /effort level for the model, or the model default)",
    );
    expect(row).not.toContain("built-in");
  });

  it("renders a configured key as config (launch.<key>) with its value", () => {
    const code = runConfigLaunchCli([], {
      read: reader({ launch: { effort: "high" } }),
    });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/effort\s+high\s+config \(launch\.effort\)/);
  });

  it("--slug overlays a per-run state override, beating config, as 'this run (fixed at launch)'", () => {
    const code = runConfigLaunchCli(["--slug", "feat"], {
      read: reader({ launch: { effort: "low" } }),
      loadState: () => st({ effort: "high" }),
    });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(
      /effort\s+high\s+this run \(fixed at launch\)/,
    );
  });

  it("--slug with an absent state field renders built-in, never a live re-read of config (regression: value the pipeline is NOT running with)", () => {
    // `feature.ts` only persists `autoMerge` when it resolved to `false`; an
    // absent field means "resolved to the built-in ON", not "unset — go
    // check config". Config now has `launch.autoMerge: false`, which must
    // NOT leak onto this pipeline's row.
    const code = runConfigLaunchCli(["--slug", "feat"], {
      read: reader({ launch: { autoMerge: false } }),
      loadState: () => st({}),
    });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/autoMerge\s+true\s+built-in \(/);
  });

  it("--slug with a resolved state.model wins over the live models.default", () => {
    const code = runConfigLaunchCli(["--slug", "feat", "--json"], {
      read: reader({ models: { default: "opus" } }),
      loadState: () => st({ model: "haiku" }),
    });
    expect(code).toBe(0);
    const rows = JSON.parse(out[0]);
    const modelRow = rows.find(
      (r: { setting: string }) => r.setting === "model",
    );
    expect(modelRow).toMatchObject({
      value: "haiku",
      source: "this run (fixed at launch)",
    });
  });

  it("--json emits the { setting, value, source } row shape for every row", () => {
    const code = runConfigLaunchCli(["--json"], { read: reader({}) });
    expect(code).toBe(0);
    expect(out.length).toBe(1);
    const rows = JSON.parse(out[0]);
    expect(Array.isArray(rows)).toBe(true);
    // 7 launch keys + 1 read-only model cross-reference row
    expect(rows.length).toBe(8);
    for (const r of rows) {
      expect(r).toHaveProperty("setting");
      expect(r).toHaveProperty("value");
      expect(r).toHaveProperty("source");
    }
  });

  describe("disabledFeatures and autoCompactWindow rows", () => {
    const rowsFor = (
      raw: unknown,
      slugState?: Partial<PipelineState>,
    ): Record<string, { value: string; source: string }> => {
      out.length = 0;
      const args = slugState ? ["--slug", "feat", "--json"] : ["--json"];
      runConfigLaunchCli(args, {
        read: reader(raw),
        loadState: () => st(slugState ?? {}),
      });
      return Object.fromEntries(
        JSON.parse(out[0]).map(
          (r: { setting: string; value: string; source: string }) => [
            r.setting,
            r,
          ],
        ),
      );
    };

    it("shows both settings from config with their value and source", () => {
      const rows = rowsFor({
        launch: { disabledFeatures: ["artifact"], autoCompactWindow: "600k" },
      });
      expect(rows.disabledFeatures).toEqual({
        setting: "disabledFeatures",
        value: "artifact",
        source: "config (launch.disabledFeatures)",
      });
      expect(rows.autoCompactWindow).toEqual({
        setting: "autoCompactWindow",
        value: "600k",
        source: "config (launch.autoCompactWindow)",
      });
    });

    it("shows built-in rows when unset", () => {
      const rows = rowsFor({});
      expect(rows.disabledFeatures.value).toBe(
        "artifact, workflows, connectors, syncedSkills",
      );
      expect(rows.disabledFeatures.source).toBe("built-in (all four off)");
      expect(rows.autoCompactWindow.value).toBe("(none)");
      expect(rows.autoCompactWindow.source).toBe(AUTOCOMPACT_UNSET_SOURCE);
    });

    it("renders a saved list comma-space joined and a saved empty list as (none)", () => {
      expect(
        rowsFor({ launch: { disabledFeatures: ["artifact", "workflows"] } })
          .disabledFeatures.value,
      ).toBe("artifact, workflows");
      expect(
        rowsFor({ launch: { disabledFeatures: [] } }).disabledFeatures.value,
      ).toBe("(none)");
    });

    it("--slug renders the saved list as fixed at launch", () => {
      const rows = rowsFor({}, { disabledFeatures: ["connectors"] });
      expect(rows.disabledFeatures).toMatchObject({
        value: "connectors",
        source: "this run (fixed at launch)",
      });
    });

    it("--slug with no saved disabledFeatures says the pipeline predates the setting", () => {
      const rows = rowsFor({ launch: { disabledFeatures: ["artifact"] } }, {});
      expect(rows.disabledFeatures.value).toBe("(none)");
      expect(rows.disabledFeatures.source).toMatch(
        /launched before this setting existed.*next `flow feature resume`/,
      );
    });

    it("prints the autoCompactWindow footer", () => {
      runConfigLaunchCli([], { read: reader({}) });
      expect(out.join("\n")).toContain(
        "disabledFeatures and autoCompactWindow cover feature pipelines only",
      );
    });
  });

  it("an unknown --slug exits 1 and prints no table", () => {
    const code = runConfigLaunchCli(["--slug", "ghost"], {
      read: reader({}),
      loadState: () => null,
    });
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("no feature pipeline 'ghost'");
    expect(out).toEqual([]);
  });

  it("rejects an unknown option with exit 2", () => {
    const code = runConfigLaunchCli(["--bogus"], { read: reader({}) });
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("unknown option '--bogus'");
  });

  it("the read-only model row renders config (models.default) when set, built-in otherwise", () => {
    const withModel = runConfigLaunchCli(["--json"], {
      read: reader({ models: { default: "opus" } }),
    });
    expect(withModel).toBe(0);
    const rowsWithModel = JSON.parse(out[0]);
    const modelRow = rowsWithModel.find(
      (r: { setting: string }) => r.setting === "model",
    );
    expect(modelRow).toMatchObject({
      value: "opus",
      source: "config (models.default)",
    });

    out.length = 0;
    const withoutModel = runConfigLaunchCli(["--json"], { read: reader({}) });
    expect(withoutModel).toBe(0);
    const rowsWithoutModel = JSON.parse(out[0]);
    const bareModelRow = rowsWithoutModel.find(
      (r: { setting: string }) => r.setting === "model",
    );
    expect(bareModelRow.source).toMatch(/^built-in/);
  });

  it("has no copilotReview row", () => {
    const code = runConfigLaunchCli(["--json"], { read: reader({}) });
    expect(code).toBe(0);
    const rows = JSON.parse(out[0]);
    expect(
      rows.some((r: { setting: string }) => r.setting === "copilotReview"),
    ).toBe(false);
  });

  it("the footer states a config edit affects the next launch only", () => {
    const code = runConfigLaunchCli([], { read: reader({}) });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/NEXT launch only/);
  });

  it("warns on a rejected launch.<key> config value instead of silently rendering built-in", () => {
    const code = runConfigLaunchCli([], {
      read: reader({ launch: { effort: "highest" } }),
    });
    expect(code).toBe(0);
    expect(err.join("\n")).toMatch(/launch\.effort.*not valid/);
    expect(out.join("\n")).toMatch(/effort\s+\(none\)\s+not set by flow/);
  });

  it("reads the config file only once per invocation", () => {
    let calls = 0;
    const read: ReadConfigFile = () => {
      calls += 1;
      return { launch: { effort: "high" }, models: { default: "opus" } };
    };
    const code = runConfigLaunchCli([], { read });
    expect(code).toBe(0);
    expect(calls).toBe(1);
  });
});
