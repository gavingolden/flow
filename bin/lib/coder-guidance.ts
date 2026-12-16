/**
 * Which rule docs `/flow-coder` must put on each edit-set entry's `skill_docs`:
 * UI, copy, metrics and system-design guidance, computed from the plan and the
 * entry's file. A new guidance kind is one `GUIDANCE_KINDS` row plus a test.
 */
import { isUiFile } from "../flow-ui-validate";
import { isExcludedFromUiReview } from "./ui-review-scope";
import { runModuleStatus } from "../flow-module-status";
import { prdLabelValue } from "./plan-runtime-companions";
import { instrumentationBody, runtimeDesignBody } from "./plan-runtime-surface";

export type GuidanceKind = "ui" | "metrics" | "systemDesign" | "uxCopy";

export type PlanGates = {
  metrics: boolean;
  systemDesign: boolean;
  platform: string | null;
};

export type Resolve = (
  skill: string,
  ref?: string,
) => { path: string } | { skip: string; inactive: boolean };

const present = (body: string | null | undefined): boolean =>
  body != null && body.trim() !== "" && !/^none\b/i.test(body.trim());

export function planGates(planText: string | null): PlanGates {
  if (planText === null) {
    return { metrics: false, systemDesign: false, platform: null };
  }
  return {
    metrics: present(instrumentationBody(planText)),
    systemDesign: present(runtimeDesignBody(planText)),
    platform: prdLabelValue(planText, "Platform")?.toLowerCase() || null,
  };
}

const NON_SOURCE_RE =
  /\.(?:md|mdx|txt|rst|css|scss|sass|less|pcss|png|jpe?g|gif|svg|webp|ico|avif)$/i;

export function isSourceCodeFile(file: string): boolean {
  return !NON_SOURCE_RE.test(file);
}

const COPY_PART_RE = /^(?:copy|i18n|locales)$/i;
const TEST_FILE_RE = /\.(?:test|spec)\./i;
const NOT_COPY_RE = /deep-?copy|shallow-?copy|clipboard|\.(?:sh|bash)$/i;

export function isCopyModuleFile(file: string): boolean {
  if (
    !isSourceCodeFile(file) ||
    isExcludedFromUiReview(file) ||
    TEST_FILE_RE.test(file) ||
    NOT_COPY_RE.test(file)
  ) {
    return false;
  }
  return file.split(/[/\\._-]/).some((part) => COPY_PART_RE.test(part));
}

type Doc = { skill: string; ref?: string; optional?: boolean };

const PLATFORM_DOCS = new Set(["gcp", "cloudflare", "aws"]);

export const GUIDANCE_KINDS: readonly {
  kind: GuidanceKind;
  on: (g: PlanGates) => boolean;
  appliesTo: (file: string) => boolean;
  docs: (g: PlanGates, file: string) => Doc[];
}[] = [
  {
    kind: "ui",
    on: () => true,
    appliesTo: isUiFile,
    docs: () => [
      { skill: "flow-ui-ux" },
      { skill: "flow-ui-ux", ref: "references/layout.md" },
      { skill: "flow-ui-ux", ref: "references/visual-design.md" },
      { skill: "flow-ui-ux", ref: "references/accessibility.md" },
      { skill: "flow-tailwind-shadcn", optional: true },
    ],
  },
  {
    kind: "uxCopy",
    on: () => true,
    appliesTo: (f) =>
      (isUiFile(f) && isSourceCodeFile(f)) || isCopyModuleFile(f),
    docs: () => [{ skill: "flow-ux-copy" }],
  },
  {
    kind: "metrics",
    on: (g) => g.metrics,
    appliesTo: (f) => isSourceCodeFile(f) || f === ".flow/metrics.md",
    docs: () => [
      { skill: "flow-metrics" },
      { skill: "flow-metrics", ref: "references/conventions.md" },
    ],
  },
  {
    kind: "systemDesign",
    on: (g) => g.systemDesign,
    appliesTo: isSourceCodeFile,
    docs: (g) => [
      { skill: "flow-system-design" },
      ...(g.platform && PLATFORM_DOCS.has(g.platform)
        ? [{ skill: "flow-system-design", ref: `references/${g.platform}.md` }]
        : []),
    ],
  },
];

export type GuidanceResult = {
  guidance: Record<string, string[]>;
  skips: string[];
};

export function computeGuidance(input: {
  planText: string | null;
  files: string[];
  resolve: Resolve;
  metricsDoc: string | null;
}): GuidanceResult {
  const gates = planGates(input.planText);
  const cache = new Map<string, ReturnType<Resolve>>();
  const skips = new Set<string>();
  const resolveOnce = (d: Doc): string | null => {
    const key = `${d.skill}\0${d.ref ?? ""}`;
    let r = cache.get(key);
    if (!r) {
      r = input.resolve(d.skill, d.ref);
      cache.set(key, r);
      if ("skip" in r && !(d.optional && r.inactive)) {
        skips.add(`${d.skill}${d.ref ? ` ${d.ref}` : ""}: ${r.skip}`);
      }
    }
    return "path" in r ? r.path : null;
  };

  const guidance: Record<string, string[]> = {};
  for (const file of input.files) {
    const paths: string[] = [];
    for (const k of GUIDANCE_KINDS) {
      if (!k.on(gates) || !k.appliesTo(file)) continue;
      for (const d of k.docs(gates, file)) {
        const p = resolveOnce(d);
        if (p) paths.push(p);
      }
      if (
        k.kind === "metrics" &&
        input.metricsDoc &&
        file !== ".flow/metrics.md"
      ) {
        paths.push(input.metricsDoc);
      }
    }
    guidance[file] = [...new Set(paths)];
  }
  return { guidance, skips: [...skips] };
}

const NOT_INSTALLED_RE = /^flow: \S+ module not installed/m;

export function resolveViaModuleStatus(
  skill: string,
  ref?: string,
  status: typeof runModuleStatus = runModuleStatus,
): ReturnType<Resolve> {
  const r = status(["--skill-path", skill, ...(ref ? ["--ref", ref] : [])]);
  if (r.code === 0) return { path: r.stdout.trim() };
  const skip = r.stderr.trim() || `exit ${r.code}`;
  return { skip, inactive: NOT_INSTALLED_RE.test(r.stderr) };
}
