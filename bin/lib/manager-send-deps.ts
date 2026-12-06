/**
 * The real inputs of the send check for one orchestrator window: the window's
 * per-repo home, its scope file and record, and the decision helper's own
 * Prepare for the queued-again judgment. Each field can be replaced by a test.
 */

import * as path from "node:path";
import { readDecisionMeta, readMessage } from "./decision-store";
import { prepareDecision } from "./exec-review-plan";
import { screenedDocsUnchanged } from "./exec-review-recheck";
import { defaultExecDeps } from "./exec-review-shared";
import { splitEscalations } from "./manager-escalations";
import { readManagerConfig } from "./manager-config";
import { readManagerLog } from "./manager-log";
import { readOwnerWords } from "./manager-owner-words";
import { readManagerRecord } from "./manager-record";
import { readScope, repoNameForPath, stateInScope } from "./manager-scope";
import type { SendCheckDeps } from "./manager-send-check";
import { readStandingRecords } from "./manager-standing";
import type { ReadConfigFile } from "./modules-config";
import { FINISHED_PHASE_SET, readState, type PipelineState } from "./state";

/** Whether a pipeline is one this repo's orchestrator window may act on: unfinished, in its repo and in its scope (a pipeline with no state is in scope only when named). */
export function inScopeFor(
  home: string,
  repo: string,
): (slug: string, state: PipelineState | null) => boolean {
  return (slug, state) => {
    const scope = readScope(home);
    if (state === null) {
      return scope?.scopes.includes(`pipeline:${slug}`) ?? false;
    }
    return (
      !FINISHED_PHASE_SET.has(state.phase) &&
      repoNameForPath(state.repo) === repo &&
      stateInScope(state, scope)
    );
  };
}

export function sendCheckDeps(a: {
  home: string;
  repo: string;
  stateDir?: string;
  readConfig?: ReadConfigFile;
}): SendCheckDeps {
  const { home, repo, stateDir } = a;
  const scoped = inScopeFor(home, repo);
  const exec = () => ({
    ...defaultExecDeps(),
    stateDir,
    managerHome: path.dirname(home),
    readConfig: a.readConfig,
  });
  return {
    readState: (slug) => readState(slug, stateDir),
    inScope: scoped,
    mode: () => readManagerRecord(home)?.mode ?? null,
    readLog: () => readManagerLog({ repo }, home),
    readMeta: (id) => readDecisionMeta(home, id),
    readMessage: (id) => readMessage(home, id),
    readOwnerWords: () => readOwnerWords(home),
    readEscalations: () => readStandingRecords(home),
    liveEscalations: () =>
      splitEscalations(home, stateDir).live.filter((r) =>
        scoped(r.slug as string, readState(r.slug as string, stateDir)),
      ),
    docsUnchanged: (meta, state) => screenedDocsUnchanged(meta, state, exec()),
    requeue: (slug, kind) => {
      const r = prepareDecision({ slug, kind }, exec());
      return ["started", "queued", "existing", "finished"].includes(r.state)
        ? r.decisionId
        : null;
    },
    limits: () => readManagerConfig(a.readConfig),
  };
}
