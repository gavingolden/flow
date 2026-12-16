/** Decisions-file contract: closed drop reasons, validation, reason wording. */

import type { Candidate } from "./consolidator-candidates";

export const DROP_REASONS = [
  "duplicate",
  "low-specificity-praise",
  "out-of-diff",
  "test-fixture",
  "framework-prevents",
  "claim-does-not-hold",
] as const;
export type DropReason = (typeof DROP_REASONS)[number];

export type Decisions = {
  drop: { finding_id: string; reason: DropReason; of?: string }[];
  cross_file_widen?: string;
};

export type Check<T> = { ok: true; value: T } | { ok: false; reason: string };
export type Scope = { scope: string; delta_files?: string[] } | null;

const WIDEN_MAX = 160;
const CODE_ONLY_REASONS: readonly string[] = ["out-of-diff", "test-fixture"];

export function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function validateDecisions(
  raw: unknown,
  candidates: Candidate[],
): Check<Decisions> {
  if (!isObj(raw)) return { ok: false, reason: "decisions must be an object" };
  for (const k of Object.keys(raw)) {
    if (k !== "drop" && k !== "cross_file_widen") {
      return { ok: false, reason: `unknown decisions key '${k}'` };
    }
  }
  const byId = new Map(candidates.map((c) => [c.finding_id, c]));
  const dropIds = new Set<string>();
  const list = raw.drop === undefined ? [] : raw.drop;
  if (!Array.isArray(list))
    return { ok: false, reason: "'drop' must be an array" };
  const drop: Decisions["drop"] = [];
  for (const [i, d] of list.entries()) {
    if (!isObj(d)) return { ok: false, reason: `drop[${i}] must be an object` };
    for (const k of Object.keys(d)) {
      if (k !== "finding_id" && k !== "reason" && k !== "of") {
        return { ok: false, reason: `drop[${i}]: unknown key '${k}'` };
      }
    }
    const id = d.finding_id;
    const cand = typeof id === "string" ? byId.get(id) : undefined;
    if (typeof id !== "string" || !cand) {
      return {
        ok: false,
        reason: `drop[${i}]: unknown finding_id ${JSON.stringify(id)}`,
      };
    }
    if (dropIds.has(id))
      return { ok: false, reason: `drop[${i}]: ${id} dropped twice` };
    dropIds.add(id);
    const reason = d.reason as DropReason;
    if (!DROP_REASONS.includes(reason)) {
      return {
        ok: false,
        reason: `drop[${i}]: reason must be one of ${DROP_REASONS.join("|")}`,
      };
    }
    if (CODE_ONLY_REASONS.includes(reason) && cand.target === "pr-body") {
      return {
        ok: false,
        reason: `drop[${i}]: ${reason} never applies to a pr-body finding`,
      };
    }
    if (reason === "low-specificity-praise" && cand.label !== "praise") {
      return {
        ok: false,
        reason: `drop[${i}]: low-specificity-praise only applies to a praise finding`,
      };
    }
    if (reason === "duplicate") {
      const target = typeof d.of === "string" ? byId.get(d.of) : undefined;
      if (!target || d.of === id) {
        return {
          ok: false,
          reason: `drop[${i}]: duplicate needs 'of' naming another candidate`,
        };
      }
      if (
        (cand.target === "pr-body") !== (target.target === "pr-body") ||
        (cand.label !== "praise" && target.label === "praise")
      ) {
        return {
          ok: false,
          reason: `drop[${i}]: duplicate must name a finding of the same kind (code vs pr-body, praise vs not)`,
        };
      }
    } else if (d.of !== undefined && d.of !== null) {
      return {
        ok: false,
        reason: `drop[${i}]: 'of' is only valid with duplicate`,
      };
    }
    drop.push({
      finding_id: id,
      reason,
      ...(reason === "duplicate" ? { of: d.of as string } : {}),
    });
  }
  for (const [i, d] of drop.entries()) {
    if (d.of && dropIds.has(d.of)) {
      return {
        ok: false,
        reason: `drop[${i}]: 'of' ${d.of} is itself dropped`,
      };
    }
  }
  const widen = raw.cross_file_widen;
  if (
    widen !== undefined &&
    widen !== null &&
    !(typeof widen === "string" && widen.trim() === "")
  ) {
    if (
      typeof widen !== "string" ||
      widen.length === 0 ||
      widen.length > WIDEN_MAX
    ) {
      return {
        ok: false,
        reason: `cross_file_widen must be a string of 1-${WIDEN_MAX} chars`,
      };
    }
    return { ok: true, value: { drop, cross_file_widen: widen } };
  }
  return { ok: true, value: { drop } };
}

export function reasonText(c: Candidate, d: Decisions["drop"][number]): string {
  switch (d.reason) {
    case "duplicate":
      return `duplicate of ${d.of}`;
    case "low-specificity-praise":
      return "low-specificity praise";
    case "out-of-diff":
      return "false-positive: out-of-diff context";
    case "test-fixture":
      return "false-positive: cited line is in test fixture";
    case "framework-prevents":
      return "false-positive: framework already prevents this";
    case "claim-does-not-hold":
      return c.target === "pr-body"
        ? "false-positive: claim does not hold against the PR description"
        : "false-positive: claim does not hold";
  }
}
