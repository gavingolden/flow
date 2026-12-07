/**
 * Did the owner type a line that is not a question since the current wake
 * began? The window may widen its scope or switch to drive only after one: an
 * instruction is the only thing that carries the owner's say-so, a question
 * does not, and the baseline moves up with every wake and every
 * acknowledgement so a stale prompt never counts twice. "Question" is the same
 * `isQuestion` rule that keeps a question from resetting the commitment count.
 */

import { isQuestion } from "./manager-limits";
import { readOwnerWords } from "./manager-owner-words";
import { readManagerRecord } from "./manager-record";
import { readWake } from "./manager-waiter";

export const SAY_SO_NEEDED =
  'a question does not count; the owner must type an instruction in this window (a line that is not a question, such as "go ahead")';

export function ownerSaidSoSinceWake(home: string): boolean {
  const record = readManagerRecord(home);
  if (!record) return false;
  const baseline = Math.max(
    ...[readWake(home)?.at, record.lastAckAt, record.startedAt]
      .map((t) => Date.parse(t ?? ""))
      .filter((n) => Number.isFinite(n)),
  );
  return readOwnerWords(home).some(
    (w) => Date.parse(w.ts) > baseline && !isQuestion(w.text),
  );
}
