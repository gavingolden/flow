import { describe, expect, it } from "vitest";
import {
  computeGuidance,
  isCopyModuleFile,
  isSourceCodeFile,
  planGates,
  resolveViaModuleStatus,
  type Resolve,
} from "./coder-guidance";

const fake: Resolve = (skill, ref) => ({
  path: `/skills/${skill}/${ref ?? "SKILL.md"}`,
});

function plan(opts: {
  instrumentation?: string;
  runtime?: string;
  platform?: string;
}): string {
  return [
    "# PRD",
    "",
    ...(opts.platform ? [`**Platform:** ${opts.platform}`, ""] : []),
    "## Architecture Decisions",
    "",
    ...(opts.runtime !== undefined
      ? ["### Runtime design", "", opts.runtime, ""]
      : []),
    ...(opts.instrumentation !== undefined
      ? ["## Instrumentation", "", opts.instrumentation, ""]
      : []),
    "# Task breakdown",
    "",
  ].join("\n");
}

const run = (planText: string | null, files: string[], resolve = fake) =>
  computeGuidance({ planText, files, resolve, metricsDoc: null });

describe("planGates", () => {
  it("should turn every gate off for a null plan", () => {
    expect(planGates(null)).toEqual({
      metrics: false,
      systemDesign: false,
      platform: null,
    });
  });

  it("should treat a none body as off and an empty runtime design before another ### heading as off", () => {
    const text = plan({
      instrumentation: "None — nothing to measure",
      runtime: "\n### Something else\n\nbody",
    });
    expect(planGates(text)).toMatchObject({
      metrics: false,
      systemDesign: false,
    });
  });

  it("should ignore an Instrumentation section that lives only in the PR description draft", () => {
    const text = `${plan({})}\n# PR description draft\n\n## Instrumentation\n\nrequests counter\n`;
    expect(planGates(text).metrics).toBe(false);
  });

  it("should lowercase the platform", () => {
    expect(planGates(plan({ platform: "Cloudflare" })).platform).toBe(
      "cloudflare",
    );
  });
});

describe("isSourceCodeFile", () => {
  it("should reject docs, styles and images and accept code", () => {
    for (const f of ["a.md", "b.css", "c.png", "d.SVG", "e.scss"]) {
      expect(isSourceCodeFile(f)).toBe(false);
    }
    for (const f of ["src/x.ts", "a.svelte", "go/main.go"]) {
      expect(isSourceCodeFile(f)).toBe(true);
    }
  });
});

describe("computeGuidance", () => {
  it("should add metrics docs to source files only when Instrumentation is not none", () => {
    const r = computeGuidance({
      planText: plan({ instrumentation: "- counter `requests_total`" }),
      files: ["src/x.ts", "docs/y.md", ".flow/metrics.md"],
      resolve: fake,
      metricsDoc: "/wt/.flow/metrics.md",
    });
    expect(r.guidance["src/x.ts"]).toEqual([
      "/skills/flow-metrics/SKILL.md",
      "/skills/flow-metrics/references/conventions.md",
      "/wt/.flow/metrics.md",
    ]);
    expect(r.guidance["docs/y.md"]).toEqual([]);
    expect(r.guidance[".flow/metrics.md"]).toEqual([
      "/skills/flow-metrics/SKILL.md",
      "/skills/flow-metrics/references/conventions.md",
    ]);
  });

  it("should add system-design docs with the platform reference for a known platform", () => {
    const text = plan({
      runtime: "| Operation | Est. p99 |\n|---|---|\n| x | 1 s |",
      platform: "cloudflare",
    });
    expect(run(text, ["src/x.ts"]).guidance["src/x.ts"]).toEqual([
      "/skills/flow-system-design/SKILL.md",
      "/skills/flow-system-design/references/cloudflare.md",
    ]);
  });

  it("should add only SKILL.md for an unknown platform", () => {
    const text = plan({ runtime: "| a | b |", platform: "other" });
    expect(run(text, ["src/x.ts"]).guidance["src/x.ts"]).toEqual([
      "/skills/flow-system-design/SKILL.md",
    ]);
  });

  it("should give a .svelte file the four UI paths, the stack skill, then the copy skill with a null plan", () => {
    expect(run(null, ["a.svelte"]).guidance["a.svelte"]).toEqual([
      "/skills/flow-ui-ux/SKILL.md",
      "/skills/flow-ui-ux/references/layout.md",
      "/skills/flow-ui-ux/references/visual-design.md",
      "/skills/flow-ui-ux/references/accessibility.md",
      "/skills/flow-tailwind-shadcn/SKILL.md",
      "/skills/flow-ux-copy/SKILL.md",
    ]);
  });

  it("should omit an inactive optional stack skill silently", () => {
    const resolve: Resolve = (skill, ref) =>
      skill === "flow-tailwind-shadcn"
        ? { skip: "flow: stacks module not installed", inactive: true }
        : fake(skill, ref);
    const r = run(null, ["a.svelte"], resolve);
    expect(r.guidance["a.svelte"]).toHaveLength(5);
    expect(r.skips).toEqual([]);
  });

  it("should name one skip line for a not-found ref and resolve each doc once", () => {
    let calls = 0;
    const resolve: Resolve = (skill, ref) => {
      calls++;
      return ref === "references/layout.md"
        ? { skip: "skill-path-not-found", inactive: false }
        : fake(skill, ref);
    };
    const r = run(null, ["a.svelte", "b.svelte"], resolve);
    expect(r.skips).toEqual([
      "flow-ui-ux references/layout.md: skill-path-not-found",
    ]);
    expect(calls).toBe(6);
    expect(r.guidance["b.svelte"]).not.toContain(
      "/skills/flow-ui-ux/references/layout.md",
    );
  });
});

describe("uxCopy guidance", () => {
  it("should match copy modules and locale files but not tests, markdown or messages", () => {
    for (const f of [
      "src/lib/domain/follows/follow-copy.ts",
      "src/locales/en.json",
    ]) {
      expect(isCopyModuleFile(f)).toBe(true);
    }
    for (const f of [
      "src/lib/domain/follows/follow.test.ts",
      "README.md",
      "src/lib/server/messages.ts",
      "docs/copy.md",
    ]) {
      expect(isCopyModuleFile(f)).toBe(false);
    }
  });

  it("should not match non-source assets or files excluded from UI review", () => {
    for (const f of [
      "static/icons/copy.svg",
      "styles/copy.css",
      "assets/i18n.png",
      "docs/copy.txt",
      "src/components/copy-dialog.stories.tsx",
      "src/types/i18n.d.ts",
      "src/__tests__/follow-copy.ts",
      "src/__mocks__/locales/en.json",
    ]) {
      expect(isCopyModuleFile(f), f).toBe(false);
    }
  });

  it("should not match copy-the-verb utilities or date-format locale helpers", () => {
    for (const f of [
      "src/lib/utils/deep-copy.ts",
      "src/lib/clipboard/copy.ts",
      "scripts/copy-assets.sh",
      "src/lib/format/locale.ts",
    ]) {
      expect(isCopyModuleFile(f), f).toBe(false);
    }
    for (const f of ["src/i18n/index.ts", "src/lib/locales/de.json"]) {
      expect(isCopyModuleFile(f), f).toBe(true);
    }
  });

  it("should attach only the SKILL.md path to a copy module", () => {
    const r = run(null, ["src/lib/domain/follows/follow-copy.ts"]);
    expect(r.guidance["src/lib/domain/follows/follow-copy.ts"]).toEqual([
      "/skills/flow-ux-copy/SKILL.md",
    ]);
  });

  it("should give a bare stylesheet and a server messages file no copy skill", () => {
    const r = run(null, ["styles.css", "src/lib/server/messages.ts"]);
    expect(r.guidance["styles.css"]).not.toContain(
      "/skills/flow-ux-copy/SKILL.md",
    );
    expect(r.guidance["src/lib/server/messages.ts"]).toEqual([]);
  });
});

describe("resolveViaModuleStatus", () => {
  const status = (code: number, stdout: string, stderr: string) => () => ({
    code,
    stdout,
    stderr,
  });

  it("should return the trimmed path on success", () => {
    expect(
      resolveViaModuleStatus("s", undefined, status(0, "/p/SKILL.md\n", "")),
    ).toEqual({ path: "/p/SKILL.md" });
  });

  it("should mark a module-not-installed notice inactive", () => {
    const r = resolveViaModuleStatus(
      "s",
      undefined,
      status(
        3,
        "",
        "flow: ui module not installed (deselected) — x; re-enable.\n",
      ),
    );
    expect(r).toMatchObject({ inactive: true });
  });

  it("should mark skill-path-not-found as a loud, not inactive, skip", () => {
    const r = resolveViaModuleStatus(
      "s",
      "references/x.md",
      status(3, "", "flow-module-status: skill-path-not-found: /x\n"),
    );
    expect(r).toMatchObject({ inactive: false });
  });
});
