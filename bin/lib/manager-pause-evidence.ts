/**
 * The records `pauseHolder` judges from, read once per status print: the
 * decision folders at each pipeline's current pause stamp, the send log, the
 * pipeline's replies and the live escalation. A missing or torn file reads as
 * no evidence; nothing here throws or writes.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  DECISION_FILES,
  decisionDir,
  listDecisions,
  pauseKeyForPhase,
  pauseStamp,
  type DecisionMeta,
} from "./decision-store";
import { pipelineRepliedAfter, sendsByDecision } from "./manager-ctl-outbox";
import { classifyEscalations } from "./manager-escalations";
import type { ManagerLogEntry } from "./manager-log";
import type { EvidenceDecision, PauseEvidence } from "./manager-pause-holder";
import { FINISHED_PHASE_SET, type PipelineState } from "./state";

function mtimeIso(file: string): string | undefined {
  try {
    return fs.statSync(file).mtime.toISOString();
  } catch {
    return undefined;
  }
}

export function readPauseEvidence(
  states: PipelineState[],
  home: string,
  log: ManagerLogEntry[],
  stateDir?: string,
): Record<string, PauseEvidence> {
  const decided = states.filter(
    (s) =>
      pauseKeyForPhase(s.phase) !== null &&
      s.phase !== "gated" &&
      !FINISHED_PHASE_SET.has(s.phase),
  );
  if (decided.length === 0) return {};
  const sends = sendsByDecision(log);
  const finishedAt = new Map<string, string>();
  for (const e of log) {
    if (e.kind === "decision" && e.key?.startsWith("decision:")) {
      finishedAt.set(e.key.slice("decision:".length), e.ts);
    }
  }
  const live = new Map<string, { id: string; ts: string }>();
  for (const c of classifyEscalations(home, stateDir)) {
    const slug = c.record.slug;
    if (!c.live || slug === undefined) continue;
    const prior = live.get(slug);
    if (prior === undefined || prior.ts < c.record.ts) {
      live.set(slug, { id: c.record.id, ts: c.record.ts });
    }
  }
  const all = listDecisions(home);
  const toEvidence = (m: DecisionMeta): EvidenceDecision => {
    const dir = decisionDir(home, m.id);
    const send = sends.get(m.id);
    const sentAt = send?.messageKind === "note" ? undefined : send?.sentAt;
    const replied =
      sentAt !== undefined && m.pauseKey !== undefined
        ? pipelineRepliedAfter(home, m.slug, m.pauseKey, sentAt)
        : undefined;
    const landedAt =
      m.state === "landed"
        ? (mtimeIso(path.join(dir, DECISION_FILES.judge)) ?? m.startedAt)
        : undefined;
    return {
      id: m.id,
      state: m.state,
      createdAt: m.createdAt,
      ...(m.startedAt === undefined ? {} : { startedAt: m.startedAt }),
      ...(m.pid === undefined ? {} : { pid: m.pid }),
      ...(m.result?.action === undefined ? {} : { action: m.result.action }),
      ...(m.result?.messageKind === undefined
        ? {}
        : { messageKind: m.result.messageKind }),
      hasMessage: fs.existsSync(path.join(dir, DECISION_FILES.message)),
      ...(m.prep?.opinion === undefined ? {} : { opinion: true }),
      ...(finishedAt.has(m.id) ? { finishedAt: finishedAt.get(m.id) } : {}),
      ...(landedAt === undefined ? {} : { landedAt }),
      ...(sentAt === undefined ? {} : { sentAt }),
      ...(replied === undefined ? {} : { pipelineRepliedAt: replied }),
    };
  };
  const out: Record<string, PauseEvidence> = {};
  for (const s of decided) {
    try {
      const stamp = pauseStamp(s);
      const escalation = live.get(s.slug);
      out[s.slug] = {
        decisions: all
          .filter((m) => m.slug === s.slug && m.stamp === stamp)
          .map(toEvidence),
        ...(escalation === undefined ? {} : { liveEscalation: escalation }),
      };
    } catch {
      // unreadable evidence for this pipeline reads as none
    }
  }
  return out;
}
