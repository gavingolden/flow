/**
 * Dispatch for the control helper's message verbs: `outbox`, `owner-reply`,
 * `note` and `reverse`. A refused action prints its plain sentence and exits 2.
 */

import { outbox, renderOutbox } from "./manager-ctl-outbox";
import {
  ownerReply,
  prepareNoteFor,
  reverseDecision,
} from "./manager-owner-actions";
import type { ActionDeps, Result } from "./manager-owner-prepare";

export type OwnerParsed = { pos: string[]; flags: Map<string, string[]> };

export type OwnerVerbDeps = ActionDeps & {
  home: string;
  out: (s: string) => void;
  err: (s: string) => void;
};

export function runOwnerVerb(
  verb: string,
  p: OwnerParsed,
  d: OwnerVerbDeps,
): number {
  const flag = (n: string): string | undefined => p.flags.get(n)?.[0];
  const bad = (msg: string): number => {
    d.err(`flow-manager-ctl: ${msg}`);
    return 2;
  };
  const report = (r: Result): number => {
    if (!r.ok) {
      d.err(`flow-manager-ctl: ${r.say}`);
      return 2;
    }
    d.out(`prepared ${r.decisionId} for ${r.slug}; read it with outbox`);
    return 0;
  };
  if (verb === "outbox") {
    const r = outbox(d.home, d);
    d.out(flag("json") ? JSON.stringify(r) : renderOutbox(r));
    return 0;
  }
  if (verb === "owner-reply") {
    const kind = flag("kind");
    if (
      kind !== "approve" &&
      kind !== "redirect" &&
      kind !== "answer" &&
      kind !== "cancel"
    ) {
      return bad("owner-reply needs --kind approve|redirect|answer|cancel");
    }
    return report(ownerReply(d.home, { kind }, d));
  }
  if (verb === "note") {
    const slug = flag("slug");
    if (!slug)
      return bad("note needs --slug <s> and --standing <id> or --prompt <id>");
    return report(
      prepareNoteFor(
        d.home,
        { slug, standingId: flag("standing"), promptId: flag("prompt") },
        d,
      ),
    );
  }
  const decisionId = flag("decision");
  const kind = flag("kind");
  if (!decisionId || (kind !== "redirect" && kind !== "cancel")) {
    return bad("reverse needs --decision <id> --kind redirect|cancel");
  }
  return report(reverseDecision(d.home, { decisionId, kind }, d));
}
