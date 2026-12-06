/**
 * Builds one decision's packet from the records as they stand NOW and writes
 * it to `packet.md` in the decision folder. A queued decision calls this when
 * it starts, so its packet holds every verdict that landed before it.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  DECISION_FILES,
  decisionDir,
  listDecisions,
  movedPath,
  type DecisionMeta,
  type DecisionPrep,
} from "./decision-store";
import { epicDirRelative } from "./epic-manifest-schema";
import { readCharter } from "./exec-charter";
import {
  judgedDocuments,
  planPath,
  readOptional,
  repoBrief,
} from "./exec-review-docs";
import { buildExtracts, PACKET_MOVE_OUT_CHARS } from "./exec-review-extracts";
import { buildDecisionPacket } from "./exec-review-decision-packet";
import { loadReviewPrompt } from "./exec-review-packet";
import type { ExecReviewDeps } from "./exec-review-shared";
import { readManagerLog } from "./manager-log";
import { readOwnerWords } from "./manager-owner-words";
import { activeRecords, readStandingRecords } from "./manager-standing";
import { readThread } from "./manager-thread";
import { readState } from "./state";

export type PacketPrep = Required<
  Pick<DecisionPrep, "packetPath" | "packetChars" | "movedOut" | "overlap">
> &
  Pick<DecisionPrep, "newestOwnerPromptId">;

function siblingCopies(
  home: string,
  id: string,
  deps: ExecReviewDeps,
): Array<{ slug: string; planText: string; planCopyPath: string }> {
  const dir = path.join(decisionDir(home, id), DECISION_FILES.siblingsDir);
  let names: string[];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const slug = name.replace(/\.plan\.md$/, "");
    const planCopyPath = path.join(dir, name);
    const planText = readOptional(deps, planCopyPath);
    return name.endsWith(".plan.md") && planText !== null
      ? [{ slug, planText, planCopyPath }]
      : [];
  });
}

function lastDecisionAt(home: string, meta: DecisionMeta): string | null {
  const earlier = listDecisions(home).filter(
    (d) =>
      d.id !== meta.id &&
      d.slug === meta.slug &&
      d.pauseKey === meta.pauseKey &&
      (d.state === "finished" || d.state === "landed" || d.state === "running"),
  );
  return earlier.reduce<string | null>(
    (best, d) => (best === null || d.createdAt > best ? d.createdAt : best),
    null,
  );
}

export function writePacket(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): { ok: true; prep: PacketPrep } | { ok: false; reason: string } {
  const state = readState(meta.slug, deps.stateDir);
  if (!state?.worktree)
    return { ok: false, reason: "the pipeline has no worktree" };
  const worktree = state.worktree;
  const charter = readCharter({
    homeDir: deps.homeDir,
    readFile: deps.readFile,
  });
  if (!charter.found)
    return { ok: false, reason: `no usable charter (${charter.reason})` };
  let prompt: string;
  try {
    prompt = loadReviewPrompt(deps.readFile);
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
  const designPath = state.epic
    ? path.join(worktree, epicDirRelative(state.epic.slug), "design.md")
    : undefined;
  const log = readManagerLog({ repo: meta.repo }, home);
  const extracts = buildExtracts({
    targetPlan: readOptional(deps, planPath(worktree)),
    siblings: siblingCopies(home, meta.id, deps),
    designText: designPath ? readOptional(deps, designPath) : null,
    ...(designPath ? { designPath } : {}),
    ...(state.epic ? { featureId: state.epic.featureId } : {}),
    log,
    slug: meta.slug,
  });
  const since = lastDecisionAt(home, meta);
  const built = buildDecisionPacket({
    kind: meta.kind,
    prompt,
    charter: charter.text,
    brief: repoBrief(state, deps),
    standing: activeRecords(readStandingRecords(home)).filter(
      (r) => r.kind !== "escalation",
    ),
    judged: judgedDocuments(meta.kind, state, deps),
    extracts: extracts.sections,
    thread: meta.pauseKey ? readThread(home, meta.slug, meta.pauseKey) : [],
    ownerPrompts: readOwnerWords(home).filter(
      (o) => since === null || o.ts > since,
    ),
    readablePaths: [decisionDir(home, meta.id), worktree],
    finalExchange: meta.prep?.finalExchange ?? false,
    settle: meta.prep?.settle ?? [],
    moveOut: {
      limit: PACKET_MOVE_OUT_CHARS,
      write: (name, body) => {
        const file = movedPath(home, meta.id, name);
        deps.writeFile(file, body);
        return file;
      },
    },
  });
  const packetPath = path.join(
    decisionDir(home, meta.id),
    DECISION_FILES.packet,
  );
  deps.writeFile(packetPath, built.text);
  return {
    ok: true,
    prep: {
      packetPath,
      packetChars: built.chars,
      movedOut: built.sections.filter((s) => s.placement === "file").length,
      overlap: extracts.overlap,
      newestOwnerPromptId: built.newestOwnerPromptId,
    },
  };
}
