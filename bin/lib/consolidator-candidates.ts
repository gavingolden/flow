/**
 * Deterministic candidate loader for the Consolidator-Validator: reads the
 * per-lens `agent-output-<lens>.json` files, validates them with the shared
 * finding validators, applies the confidence threshold and assigns stable
 * `finding_id`s. `consolidator-assemble.ts` builds the final artifact from
 * these candidates plus the agent's small decisions file.
 */

import { existsSync, readFileSync } from "node:fs";
import {
  ALL_LENS_NAMES,
  CANONICAL_LENSES,
  normalizeParsedFindings,
  validateAgentFindings,
} from "./agent-finding-schema";

export type Candidate = Record<string, unknown> & {
  finding_id: string;
  agent_source: string;
};

export type LensSkip = {
  lens: string;
  reason: "safeguards-stop" | "other" | "unknown";
  detail?: string | null;
  request_ids: string[];
};

export type LoadErr = {
  ok: false;
  tag: "consolidator-missing-artifact" | "consolidator-schema-failure";
  reason: string;
};

export type Loaded = {
  candidates: Candidate[];
  belowThreshold: number;
  lensesRead: string[];
  lensSkipped: LensSkip[];
};

const SLIM_KEYS = [
  "finding_id",
  "agent_source",
  "target",
  "section",
  "file",
  "line",
  "end_line",
  "label",
  "decoration",
  "confidence",
] as const;

const SLIM_SUBJECT_MAX = 80;

function readJson(path: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) };
  } catch {
    return { ok: false };
  }
}

function hasContent(path: string): boolean {
  try {
    return existsSync(path) && readFileSync(path, "utf8").length > 0;
  } catch {
    return false;
  }
}

function readSkip(dir: string, lens: string): LensSkip | null {
  const r = readJson(`${dir}/lens-skip-${lens}.json`);
  if (!r.ok || typeof r.value !== "object" || r.value === null) return null;
  const skip = r.value as Record<string, unknown>;
  const ids = skip.request_ids;
  const request_ids = Array.isArray(ids)
    ? ids.filter((i): i is string => typeof i === "string")
    : [];
  const reason =
    skip.reason === "safeguards-stop" || skip.reason === "other"
      ? skip.reason
      : "unknown";
  return {
    lens,
    reason,
    ...(typeof skip.detail === "string" ? { detail: skip.detail } : {}),
    request_ids,
  };
}

function idBase(lens: string, f: Record<string, unknown>): string {
  const label = String(f.label);
  if (f.target === "pr-body") {
    const section =
      typeof f.section === "string" && f.section.length > 0
        ? f.section
        : "body";
    return `${lens}:pr-body:${section}:${label}`;
  }
  return `${lens}:${String(f.file)}:${String(f.line)}:${label}`;
}

export function loadCandidates(dir: string): ({ ok: true } & Loaded) | LoadErr {
  const mandatory: readonly string[] = CANONICAL_LENSES;
  const out: Loaded = {
    candidates: [],
    belowThreshold: 0,
    lensesRead: [],
    lensSkipped: [],
  };
  for (const lens of ALL_LENS_NAMES) {
    const isMandatory = mandatory.includes(lens);
    const path = `${dir}/agent-output-${lens}.json`;
    if (!hasContent(path)) {
      if (!isMandatory) continue;
      const skip = readSkip(dir, lens);
      if (skip) {
        out.lensSkipped.push(skip);
        continue;
      }
      return {
        ok: false,
        tag: "consolidator-missing-artifact",
        reason: `the ${lens} reviewer left no result: agent-output-${lens}.json is missing and no lens-skip-${lens}.json exists`,
      };
    }
    const parsed = readJson(path);
    const checked = parsed.ok
      ? validateAgentFindings(normalizeParsedFindings(parsed.value))
      : null;
    if (!checked || !checked.ok) {
      if (!isMandatory) continue;
      const why = checked && !checked.ok ? checked.reason : "invalid JSON";
      return {
        ok: false,
        tag: "consolidator-schema-failure",
        reason: `agent-output-${lens}.json: ${why}`,
      };
    }
    out.lensesRead.push(lens);
    const seen = new Set<string>();
    checked.value.findings.forEach((f, idx) => {
      const rec = f as unknown as Record<string, unknown>;
      if (rec.label !== "praise" && (rec.confidence as number) < 80) {
        out.belowThreshold++;
        return;
      }
      const base = idBase(lens, rec);
      const finding_id = seen.has(base) ? `${base}:${idx}` : base;
      seen.add(base);
      out.candidates.push({ ...rec, finding_id, agent_source: lens });
    });
  }
  return { ok: true, ...out };
}

export function slimCandidate(c: Candidate): Candidate {
  const out: Record<string, unknown> = {};
  for (const k of SLIM_KEYS) if (c[k] !== undefined) out[k] = c[k];
  if (typeof c.subject === "string") {
    out.subject = c.subject.slice(0, SLIM_SUBJECT_MAX);
  }
  return out as Candidate;
}
