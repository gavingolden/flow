/**
 * `flow doctor` agy check. The subprocess goes through `deps.run`, and agy's
 * output is never echoed — only exit status, a model count, or the names of
 * configured models agy no longer lists.
 */

import type { DoctorCheck, DoctorDeps } from "./doctor";
import {
  configuredAgyModels,
  missingAgyModels,
  parseAgyModelNames,
  surfaceLabel,
} from "./agy-model-check";
import { looksUnauthenticated } from "./agy-output";
import { readManifest } from "./manifest";
import { isModuleActive } from "./module-status";
import {
  deriveSelectionFromManifest,
  readConfigFileAt,
  readModuleSelection,
} from "./modules-config";

const AGY_TIMEOUT_MS = 15_000;

export const TOOLS_AGY_META = {
  id: "tools-agy",
  section: "tools",
  title: "agy",
} as const;

const nonEmptyString = (v: unknown): boolean =>
  typeof v === "string" && v.trim() !== "";

// Core surfaces that call agy without the research module: the Gemini review
// lens, delegated lenses, and any delegate.models override.
function coreAgySurfaceConfigured(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const cfg = raw as Record<string, unknown>;
  const review = cfg.review;
  if (
    typeof review === "object" &&
    review !== null &&
    (review as Record<string, unknown>).gemini === true
  ) {
    return true;
  }
  const delegate = cfg.delegate;
  if (typeof delegate !== "object" || delegate === null) return false;
  const d = delegate as Record<string, unknown>;
  if (Array.isArray(d.lenses) && d.lenses.length > 0) return true;
  const models = d.models;
  return (
    typeof models === "object" &&
    models !== null &&
    Object.values(models).some(nonEmptyString)
  );
}

export function checkAgy(
  deps: DoctorDeps,
  io: { researchActive?: () => boolean } = {},
): DoctorCheck[] {
  const base = TOOLS_AGY_META;
  const readSelection = () =>
    readModuleSelection(() => readConfigFileAt(deps.configPath));
  const researchActive =
    io.researchActive ??
    (() =>
      isModuleActive("research", {
        readManifest: () => readManifest(deps.manifestPath),
        readSelection,
      }));
  const research = researchActive();
  if (
    !research &&
    !coreAgySurfaceConfigured(readConfigFileAt(deps.configPath))
  ) {
    return [
      {
        ...base,
        status: "skip",
        summary: "the research module is not installed",
        details: [],
      },
    ];
  }
  const steps = research ? "research steps" : "outside reviews";
  const r = deps.run("agy", ["models"], { timeoutMs: AGY_TIMEOUT_MS });
  if (r.notFound && !research) {
    return [
      {
        ...base,
        status: "warn",
        summary: `agy is not on PATH; ${steps} will be skipped`,
        details: ["install agy"],
      },
    ];
  }
  if (r.notFound) {
    const current =
      readSelection() ??
      deriveSelectionFromManifest(readManifest(deps.manifestPath));
    const without = current.filter((id) => id !== "research");
    return [
      {
        ...base,
        status: "warn",
        summary: "agy is not on PATH; research steps will be skipped",
        details: ["install agy, or drop the research module"],
        fix: `flow install --modules ${without.join(",")}`,
      },
    ];
  }
  const listed =
    r.status === 0 ? parseAgyModelNames(r.stdout) : new Set<string>();
  if (listed.size >= 1) {
    const missing = missingAgyModels(
      configuredAgyModels(readConfigFileAt(deps.configPath)),
      listed,
    );
    if (missing.length > 0) {
      return [
        {
          ...base,
          status: "warn",
          summary: `agy no longer offers ${missing.length} configured model(s); those checks will be skipped`,
          details: missing.map(
            (m) => `"${m.model}" (${surfaceLabel(m.surface)})`,
          ),
          fix: `set ${[...new Set(missing.map((m) => (m.surface.startsWith("research.") ? m.surface : `delegate.models.${m.surface}`)))].join(", ")} in ~/.flow/config.json to an id from the first column of 'agy models', or upgrade flow`,
        },
      ];
    }
    return [
      {
        ...base,
        status: "pass",
        summary: "agy responds and lists models; quota not checked",
        details: [],
      },
    ];
  }
  const signedOut = looksUnauthenticated(`${r.stdout}\n${r.stderr}`);
  return [
    {
      ...base,
      status: "warn",
      summary: signedOut
        ? `agy is not signed in; ${steps} will be skipped`
        : `could not confirm agy works; ${steps} may be skipped`,
      details: ["run it in a terminal and sign in if prompted"],
      fix: "agy models",
    },
  ];
}
