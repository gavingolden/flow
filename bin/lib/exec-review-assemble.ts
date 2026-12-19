/**
 * Builds one decision's packet from the records as they stand NOW and writes
 * it to `packet.md` in the decision folder. A queued decision calls this when
 * it starts, so its packet holds every verdict that landed before it. The
 * build goes to a staging folder and is promoted whole under the start lock,
 * and only while the decision has not started, so a judge never reads a
 * half-written file or a mix of two builds.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  DECISION_FILES,
  decisionDir,
  listDecisions,
  movedPath,
  readDecisionMeta,
  transitionDecision,
  type DecisionMeta,
  type DecisionPrep,
} from "./decision-store";
import { epicDirRelative } from "./epic-manifest-schema";
import { readCharter } from "./exec-charter";
import { shuffleOptions } from "./exec-review-blind";
import {
  judgedDocuments,
  judgeRoot,
  planPath,
  readOptional,
  repoBrief,
} from "./exec-review-docs";
import { buildExtracts, PACKET_MOVE_OUT_CHARS } from "./exec-review-extracts";
import { buildDecisionPacket } from "./exec-review-decision-packet";
import { loadReviewPrompt } from "./exec-review-packet";
import type { ExecReviewDeps } from "./exec-review-shared";
import { promote } from "./exec-review-promote";
import { readManagerLog } from "./manager-log";
import { readOwnerWords, type OwnerWords } from "./manager-owner-words";
import { activeRecords, readStandingRecords } from "./manager-standing";
import { readThread } from "./manager-thread";
import { readPipelineState } from "./exec-review-recheck";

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
      (d.state === "finished" || d.state === "landed"),
  );
  return earlier.reduce<string | null>(
    (best, d) => (best === null || d.createdAt > best ? d.createdAt : best),
    null,
  );
}

let builds = 0;

type Built =
  | { ok: true; prep: PacketPrep }
  | { ok: false; reason: string; retry?: true; lost?: true };

/** Builds the packet and every moved-out file into `staging`; the moved-out names go to `moved`, and the text points at their final paths. */
function build(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
  staging: string,
  moved: string[],
): Built {
  const read = readPipelineState(meta.slug, deps);
  if (read.kind === "unreadable") {
    return {
      ok: false,
      reason: "the pipeline's state file is unreadable right now",
      retry: true,
    };
  }
  const state = read.kind === "ok" ? read.state : null;
  if (!state?.worktree && meta.pauseKey !== "first-questions") {
    return { ok: false, reason: "the pipeline has no worktree" };
  }
  if (!state) return { ok: false, reason: "the pipeline has no state" };
  const worktree = state.worktree;
  const root = judgeRoot(state);
  const opinion = meta.prep?.opinion !== undefined;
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
  const designPath =
    state.epic && worktree
      ? path.join(worktree, epicDirRelative(state.epic.slug), "design.md")
      : undefined;
  const log = readManagerLog({ repo: meta.repo }, home);
  const extracts = buildExtracts({
    targetPlan: worktree ? readOptional(deps, planPath(worktree)) : null,
    siblings: siblingCopies(home, meta.id, deps),
    designText: designPath ? readOptional(deps, designPath) : null,
    ...(designPath ? { designPath } : {}),
    ...(state.epic ? { featureId: state.epic.featureId } : {}),
    log,
    slug: meta.slug,
  });
  const since = lastDecisionAt(home, meta);
  const allOwnerWords = readOwnerWords(home);
  const built = buildDecisionPacket({
    kind: meta.kind,
    prompt,
    charter: charter.text,
    brief: repoBrief(state, deps),
    standing: activeRecords(readStandingRecords(home)).filter(
      (r) => r.kind !== "escalation",
    ),
    judged: judgedDocuments(meta.kind, state, deps).map((j) =>
      opinion && j.name === "questions"
        ? { ...j, body: shuffleOptions(j.body, meta.id) }
        : j,
    ),
    extracts: extracts.sections,
    thread:
      meta.pauseKey && !opinion
        ? readThread(home, meta.slug, meta.pauseKey)
        : [],
    opinion,
    ownerPrompts: allOwnerWords.filter((o) => since === null || o.ts > since),
    readablePaths: [decisionDir(home, meta.id), root],
    finalExchange: meta.prep?.finalExchange ?? false,
    settle: meta.prep?.settle ?? [],
    moveOut: {
      limit: PACKET_MOVE_OUT_CHARS,
      write: (name, body) => {
        deps.writeFile(path.join(staging, `${name}.md`), body);
        moved.push(name);
        return movedPath(home, meta.id, name);
      },
    },
  });
  deps.writeFile(path.join(staging, DECISION_FILES.packet), built.text);
  const prep: PacketPrep = {
    packetPath: path.join(decisionDir(home, meta.id), DECISION_FILES.packet),
    packetChars: built.chars,
    movedOut: built.sections.filter((s) => s.placement === "file").length,
    overlap: extracts.overlap,
    newestOwnerPromptId:
      allOwnerWords.reduce<OwnerWords | null>(
        (best, o) => (best === null || o.ts >= best.ts ? o : best),
        null,
      )?.id ?? null,
  };
  return { ok: true, prep };
}

export function writePacket(
  home: string,
  meta: DecisionMeta,
  deps: ExecReviewDeps,
): Built {
  const staging = path.join(
    decisionDir(home, meta.id),
    `.build-${process.pid}-${builds++}`,
  );
  const moved: string[] = [];
  try {
    const built = build(home, meta, deps, staging, moved);
    if (built.ok && !promote(home, meta.id, staging, moved, built.prep)) {
      return {
        ok: false,
        reason: "the decision has already started",
        lost: true,
      };
    }
    return built;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
