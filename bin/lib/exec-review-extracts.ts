/**
 * The extract sections of a decision packet, chosen by code and copied word
 * for word, and the move-out step that keeps the packet under the size
 * constant. Nothing here rewrites or summarises: a section is whole, or it is
 * a named file with one pointer line left behind.
 */

import {
  overlap,
  overlaps,
  taskPaths,
  tasksTouching,
  type Overlap,
} from "./exec-review-overlap";
import type { PacketSection } from "./exec-review-decision-packet";
import type { ManagerLogEntry } from "./manager-log";

export const PACKET_MOVE_OUT_CHARS = 240_000;

const PRIORITY = { overlapping: 1, targetLog: 2, movable: 3 } as const;
const LOGGED_KINDS = new Set([
  "exec-decision",
  "decision",
  "manager-decision",
  "manager-send",
]);

function renderLog(entries: ManagerLogEntry[], slugs: Set<string>): string {
  const rows = entries
    .filter(
      (e) =>
        LOGGED_KINDS.has(e.kind) && e.slug !== undefined && slugs.has(e.slug),
    )
    .map((e) => {
      const action = e.decision?.action ?? e.exec?.action ?? e.exec?.decision;
      const reason = e.decision?.reason ?? e.exec?.rationale ?? e.reason ?? "";
      return `- ${e.ts} ${e.slug} ${e.kind}${action ? ` ${action}` : ""}: ${reason}`;
    });
  return rows.length > 0 ? rows.join("\n") : "(no logged decisions)";
}

function goalLine(planText: string): string {
  const m = /^\*\*Goal:\*\*.*$/m.exec(planText);
  return m ? m[0] : "(no Goal line)";
}

function scopeBoundary(planText: string): string {
  const m = /^## Scope Boundary\b[\s\S]*?(?=^## |$(?![\s\S]))/m.exec(planText);
  return m ? m[0].trim() : "(no Scope Boundary section)";
}

function siblingSections(
  s: { slug: string; planText: string; planCopyPath: string },
  o: Overlap | null,
  log: ManagerLogEntry[],
): PacketSection {
  const decisions = `### Logged decisions\n\n${renderLog(log, new Set([s.slug]))}`;
  const head = (holds: string) =>
    `Pipeline ${s.slug}. Holds: ${holds}. Full plan copy: ${s.planCopyPath}`;
  if (o === null) {
    const paths = taskPaths(s.planText);
    return {
      name: `sibling-${s.slug}`,
      body: [
        head(
          "the Goal line, the Scope Boundary section, the paths its tasks touch and its logged decisions",
        ),
        goalLine(s.planText),
        scopeBoundary(s.planText),
        `### Paths its tasks touch\n\n${paths.length > 0 ? paths.map((p) => `- ${p}`).join("\n") : "(none listed)"}`,
        decisions,
      ].join("\n\n"),
      movable: true,
      priority: PRIORITY.movable,
      restAt: s.planCopyPath,
    };
  }
  return {
    name: `sibling-${s.slug}`,
    body: [
      head(
        "its whole plan, because its tasks share a file or directory with this plan",
      ),
      s.planText,
      decisions,
    ].join("\n\n"),
    movable: true,
    priority: PRIORITY.overlapping,
    restAt: s.planCopyPath,
    shrinkTo: [
      head(
        "only its tasks on the files and directories shared with this plan, each whole, and its logged decisions",
      ),
      tasksTouching(s.planText, o),
      decisions,
    ].join("\n\n"),
  };
}

function designSection(
  designText: string,
  featureId: string,
  designPath: string | undefined,
): PacketSection {
  const where = designPath
    ? `Full file: ${designPath}`
    : "Full file path not given";
  const goal = /^\*\*Goal:\*\*[\s\S]*?(?:\n\n|$)/m.exec(designText);
  const id = featureId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const feature = new RegExp(
    `^### ${id}\\b[\\s\\S]*?(?=^#{2,3} |$(?![\\s\\S]))`,
    "m",
  ).exec(designText);
  const parts = [goal?.[0].trim(), feature?.[0].trim()].filter(
    (p): p is string => p !== undefined,
  );
  const holds =
    feature === null
      ? "the whole epic design, because no section names this feature"
      : `the epic Goal${goal ? "" : " (absent)"} and the section for ${featureId}`;
  return {
    name: "epic-design",
    body: `Holds: ${holds}. ${where}\n\n${feature === null ? designText : parts.join("\n\n")}`,
    movable: true,
    priority: PRIORITY.movable,
    ...(designPath ? { restAt: designPath } : {}),
  };
}

export function buildExtracts(input: {
  targetPlan: string | null;
  siblings: Array<{ slug: string; planText: string; planCopyPath: string }>;
  designText: string | null;
  designPath?: string;
  featureId?: string;
  log: ManagerLogEntry[];
  slug: string;
}): {
  sections: PacketSection[];
  overlap: { siblings: number; files: number; dirs: number };
} {
  const mine = input.targetPlan === null ? [] : taskPaths(input.targetPlan);
  const files = new Set<string>();
  const dirs = new Set<string>();
  let overlapping = 0;
  const sections: PacketSection[] = [];
  for (const s of input.siblings) {
    const o = overlap(mine, taskPaths(s.planText));
    const shares = overlaps(o);
    if (shares) {
      overlapping++;
      o.files.forEach((f) => files.add(f));
      o.dirs.forEach((d) => dirs.add(d));
    }
    sections.push(siblingSections(s, shares ? o : null, input.log));
  }
  if (input.designText !== null && input.featureId !== undefined) {
    sections.push(
      designSection(input.designText, input.featureId, input.designPath),
    );
  }
  sections.push({
    name: "decision-log",
    body: `Logged decisions about this pipeline (${input.slug}), every reason in full:\n\n${renderLog(input.log, new Set([input.slug]))}`,
    movable: true,
    priority: PRIORITY.targetLog,
  });
  return {
    sections,
    overlap: { siblings: overlapping, files: files.size, dirs: dirs.size },
  };
}

const total = (sections: PacketSection[]) =>
  sections.reduce((n, s) => n + s.body.length, 0);

export function fitPacket(
  sections: PacketSection[],
  limit: number,
  write: (name: string, body: string) => string,
): { sections: PacketSection[]; movedOut: number } {
  const work = sections.map((s) => ({ ...s }));
  const lowestFirst = (list: PacketSection[]) =>
    list
      .map((s, i) => ({ s, i }))
      .sort((a, b) => b.s.priority - a.s.priority || b.i - a.i)
      .map(({ s }) => s);
  for (const s of lowestFirst(work.filter((x) => x.movable && x.shrinkTo))) {
    if (total(work) <= limit) break;
    s.body = s.shrinkTo as string;
    delete s.shrinkTo;
  }
  let movedOut = 0;
  for (const s of lowestFirst(work.filter((x) => x.movable))) {
    if (total(work) <= limit) break;
    const file = write(s.name, s.body);
    s.body = `[${s.name} is in the file ${file}${s.restAt ? `; the full source is ${s.restAt}` : ""}]`;
    s.movedTo = file;
    delete s.shrinkTo;
    movedOut++;
  }
  return { sections: work, movedOut };
}
