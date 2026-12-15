/**
 * Which open escalations still matter: one stays open until the send guard
 * closes it, but a pipeline that has since moved past its pause no longer
 * waits on the owner for it.
 */

import * as fs from "node:fs";
import {
  pauseKeyForPhase,
  pauseStamp,
  readDecisionMeta,
} from "./decision-store";
import type { LimitEscalation } from "./manager-limits";
import { activeRecords, readStandingRecords } from "./manager-standing";
import type { StandingRecord } from "./manager-standing";
import { readState, statePath, type PipelineState } from "./state";

export type ClassifiedEscalation = {
  record: StandingRecord;
  live: boolean;
  stateFound: boolean;
  /** The state file exists but cannot be read (a write may be in progress). */
  stateUnreadable?: boolean;
  supersededBy?: string;
};

const STAMP = /^([^@]+)@(\d{4}-\d{2}-\d{2}T.+)$/;

function atPause(
  state: PipelineState,
  meta: { stamp: string; pauseKey?: string },
): boolean {
  const hasRow = (state.phaseLog ?? []).some((e) => e.phase === state.phase);
  const m = STAMP.exec(meta.stamp);
  if (hasRow && m !== null && !Number.isNaN(Date.parse(m[2] as string))) {
    return meta.stamp === pauseStamp(state);
  }
  return (
    meta.pauseKey !== undefined &&
    pauseKeyForPhase(state.phase) === meta.pauseKey
  );
}

const byAge = (a: StandingRecord, b: StandingRecord) =>
  a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * Every active escalation with a slug, judged open only at its own pause
 * instance. Records of one pipeline at one pause stamp collapse to the newest,
 * which carries the earliest shown mark; a copy no newer than an already
 * closed record at that stamp belongs to an answered pause. Nothing is written.
 */
export function classifyEscalations(
  home: string,
  stateDir?: string,
): ClassifiedEscalation[] {
  const out: ClassifiedEscalation[] = [];
  const groups = new Map<string, StandingRecord[]>();
  const torn = new Map<string, StandingRecord[]>();
  const all = readStandingRecords(home);
  const answered = new Map<string, StandingRecord>();
  for (const c of all) {
    if (c.kind !== "escalation" || c.closedAt === undefined) continue;
    if (c.slug === undefined || !c.decisionId) continue;
    const stamp = readDecisionMeta(home, c.decisionId)?.stamp;
    if (stamp === undefined) continue;
    const key = `${c.slug}\u0000${stamp}`;
    const prior = answered.get(key);
    if (prior === undefined || byAge(prior, c) < 0) answered.set(key, c);
  }
  for (const r of activeRecords(all)) {
    if (r.kind !== "escalation" || r.slug === undefined) continue;
    const stateFound = fs.existsSync(statePath(r.slug, stateDir));
    const state = readState(r.slug, stateDir);
    const meta = r.decisionId ? readDecisionMeta(home, r.decisionId) : null;
    if (meta !== null && meta.slug !== r.slug) {
      out.push({ record: r, live: false, stateFound });
      continue;
    }
    if (state === null && stateFound && meta !== null) {
      const tornKey = `${r.slug}\u0000${meta.stamp}`;
      torn.set(tornKey, [...(torn.get(tornKey) ?? []), r]);
      continue;
    }
    if (state === null || meta === null || !atPause(state, meta)) {
      out.push({ record: r, live: false, stateFound });
      continue;
    }
    const key = `${r.slug}\u0000${meta.stamp}`;
    const done = answered.get(key);
    if (done !== undefined && done.ts >= r.ts) {
      out.push({
        record: r,
        live: false,
        stateFound: true,
        supersededBy: done.id,
      });
      continue;
    }
    groups.set(r.slug, [...(groups.get(r.slug) ?? []), r]);
  }
  for (const group of torn.values()) {
    group.sort(byAge);
    const survivor = group[group.length - 1] as StandingRecord;
    out.push({
      record: survivor,
      live: false,
      stateFound: true,
      stateUnreadable: true,
    });
    for (const g of group.slice(0, -1)) {
      out.push({
        record: g,
        live: false,
        stateFound: true,
        stateUnreadable: true,
        supersededBy: survivor.id,
      });
    }
  }
  for (const group of groups.values()) {
    group.sort(byAge);
    const survivor = group[group.length - 1] as StandingRecord;
    const shown = group
      .map((g) => g.shownAt)
      .filter((v): v is string => v !== undefined)
      .sort()[0];
    out.push({
      record: shown === undefined ? survivor : { ...survivor, shownAt: shown },
      live: true,
      stateFound: true,
    });
    for (const g of group.slice(0, -1)) {
      out.push({
        record: g,
        live: false,
        stateFound: true,
        supersededBy: survivor.id,
      });
    }
  }
  return out;
}

export function splitEscalations(
  home: string,
  stateDir?: string,
): { live: StandingRecord[]; gone: StandingRecord[] } {
  const all = classifyEscalations(home, stateDir);
  return {
    live: all.filter((c) => c.live).map((c) => c.record),
    gone: all.filter((c) => !c.live).map((c) => c.record),
  };
}

/** Every escalation record, open or closed, in the shape the limit counts read. */
export function limitEscalations(records: StandingRecord[]): LimitEscalation[] {
  return records
    .filter((r) => r.kind === "escalation" && r.slug !== undefined)
    .map((r) => ({
      id: r.id,
      slug: r.slug as string,
      ...(r.pr === undefined ? {} : { pr: r.pr }),
      ...(r.shownAt === undefined ? {} : { shownAt: r.shownAt }),
      ...(r.closedAt === undefined ? {} : { closedAt: r.closedAt }),
    }));
}
