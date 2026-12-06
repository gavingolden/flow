/**
 * The pipeline's reply to an orchestrator message, recorded at the turn end it
 * is given in so the thread never depends on the pipeline remembering a helper
 * call. An exchange is open while the newest `manager-send` for this pipeline
 * and pause has no pipeline entry after it in the thread; one reply closes it.
 * Best effort: any failure is a plain `false`, never a throw.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { pauseKeyForPhase } from "./decision-store";
import { withFileLockSync } from "./lock";
import { repoManagerHome } from "./manager-home";
import { readManagerLog } from "./manager-log";
import { repoNameForPath } from "./manager-scope";
import { appendThread, readThread } from "./manager-thread";
import type { PipelineState } from "./state";

const LOCK_WAIT = { timeoutMs: 1000, pollMs: 25 };

/** True when a reply was appended. */
export function recordPipelineReply(
  a: {
    slug: string;
    state: PipelineState;
    message: string | undefined;
    now: Date;
  },
  deps: { root?: string } = {},
): boolean {
  try {
    const text = a.message?.trim();
    const pauseKey = pauseKeyForPhase(a.state.phase);
    if (!text || pauseKey === null) return false;
    const home = repoManagerHome(repoNameForPath(a.state.repo), deps.root);
    if (!fs.existsSync(home)) return false;
    const openSend = () => {
      const send = readManagerLog({ slug: a.slug }, home)
        .filter((e) => e.kind === "manager-send" && e.pauseKey === pauseKey)
        .at(-1);
      if (send === undefined) return undefined;
      const since = Date.parse(send.ts);
      const answered = readThread(home, a.slug, pauseKey).some(
        (t) => t.from === "pipeline" && Date.parse(t.ts) >= since,
      );
      return answered ? undefined : send;
    };
    if (openSend() === undefined) return false;
    return withFileLockSync(
      path.join(home, "threads", a.slug, `${pauseKey}.lock`),
      () => {
        const send = openSend();
        if (send === undefined) return false;
        appendThread(home, a.slug, pauseKey, {
          ts: a.now.toISOString(),
          from: "pipeline",
          ...(send.decisionId ? { decisionId: send.decisionId } : {}),
          text,
        });
        return true;
      },
      LOCK_WAIT,
    );
  } catch {
    return false;
  }
}
