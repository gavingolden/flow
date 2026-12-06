/** Moves one finished packet build into place under the start lock, which also guards the claim, so a decision that has started is never given a new packet. */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  DECISION_FILES,
  movedPath,
  readDecisionMeta,
  transitionDecision,
} from "./decision-store";
import type { PacketPrep } from "./exec-review-assemble";
import { withStartLock } from "./exec-review-queue";

/** Moves one finished build into place under the start lock, which also guards the claim; false (nothing moved) when the decision has already started. */
export function promote(
  home: string,
  id: string,
  staging: string,
  moved: string[],
  prep: PacketPrep,
): boolean {
  return withStartLock(home, () => {
    const cur = readDecisionMeta(home, id);
    if (cur === null || !["queued", "watched"].includes(cur.state)) {
      return false;
    }
    for (const name of moved) {
      const final = movedPath(home, id, name);
      fs.mkdirSync(path.dirname(final), { recursive: true });
      fs.renameSync(path.join(staging, `${name}.md`), final);
    }
    fs.renameSync(path.join(staging, DECISION_FILES.packet), prep.packetPath);
    const next = {
      settle: [],
      finalExchange: false,
      oneWay: { words: [], paths: [] },
      ...cur.prep,
      ...prep,
    };
    return (
      transitionDecision(home, id, ["queued", "watched"], {
        prep: next,
      }) !== null
    );
  });
}
