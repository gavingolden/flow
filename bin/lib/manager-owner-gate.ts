/**
 * Did the owner type a prompt since the current wake began? The window may
 * widen its scope or switch to drive only after one: a prompt is the only
 * thing that carries the owner's say-so, and the baseline moves up with every
 * wake and every acknowledgement so a stale prompt never counts twice.
 */

import { readOwnerWords } from "./manager-owner-words";
import { readManagerRecord } from "./manager-record";
import { readWake } from "./manager-waiter";

export function ownerTypedSinceWake(home: string): boolean {
  const record = readManagerRecord(home);
  if (!record) return false;
  const baseline = Math.max(
    ...[readWake(home)?.at, record.lastAckAt, record.startedAt]
      .map((t) => Date.parse(t ?? ""))
      .filter((n) => Number.isFinite(n)),
  );
  return readOwnerWords(home).some((w) => Date.parse(w.ts) > baseline);
}
