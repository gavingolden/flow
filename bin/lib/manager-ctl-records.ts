/**
 * The record verbs of `flow-manager-ctl`: standing instructions and holds.
 * The model gives a short label; the record's text is copied from the owner
 * prompt by `addRecord`, never taken from a flag.
 */

import { activeRecords, readStandingRecords } from "./manager-standing";
import {
  addRecord,
  LABEL_MAX_CHARS,
  revokeRecord,
} from "./manager-standing-write";

export type RecordsParsed = { pos: string[]; flags: Map<string, string[]> };

export type RecordsDeps = {
  home: string;
  now: Date;
  out: (s: string) => void;
  err: (s: string) => void;
};

const USAGE =
  "usage: standing add --label <l> [--prompt <id>] [--slug <s>] | standing list | standing revoke <id> | hold --slug <s> --label <l> [--prompt <id>] | unhold <id>|--slug <s>";

export function runRecordsVerb(
  verb: string,
  p: RecordsParsed,
  d: RecordsDeps,
): number {
  const flag = (n: string): string | undefined => p.flags.get(n)?.[0];
  const fail = (msg: string): number => {
    d.err(`flow-manager-ctl: ${msg}`);
    return 2;
  };
  const add = (kind: "standing" | "hold"): number => {
    const label = flag("label");
    if (!label) return fail(`${verb} needs --label <short label>`);
    const slug = flag("slug");
    if (kind === "hold" && !slug) return fail("hold needs --slug <s>");
    const r = addRecord(
      d.home,
      {
        kind,
        label,
        ...(flag("prompt") ? { ownerPromptId: flag("prompt") } : {}),
        ...(slug ? { slug } : {}),
      },
      d.now,
    );
    if ("error" in r) {
      return fail(
        r.error === "label-too-long"
          ? `the label is over ${LABEL_MAX_CHARS} characters; shorten it`
          : "there is no owner prompt to copy the text from",
      );
    }
    d.out(`${kind} ${r.id} recorded`);
    return 0;
  };
  const revoke = (id: string): number => {
    const rec = activeRecords(readStandingRecords(d.home)).find(
      (r) => r.id === id && r.kind !== "escalation",
    );
    if (!rec) return fail(`no active standing instruction or hold ${id}`);
    revokeRecord(d.home, id, d.now);
    d.out(`${rec.kind} ${id} revoked`);
    return 0;
  };

  if (verb === "standing") {
    const sub = p.pos[1];
    if (sub === "add") return add("standing");
    if (sub === "revoke") {
      return p.pos[2] ? revoke(p.pos[2]) : fail("standing revoke needs <id>");
    }
    if (sub === "list") {
      const rows = activeRecords(readStandingRecords(d.home)).filter(
        (r) => r.kind !== "escalation",
      );
      if (rows.length === 0) d.out("no standing instructions or holds");
      for (const r of rows) {
        d.out(
          `${r.id} ${r.kind}${r.slug ? ` ${r.slug}` : ""} - ${r.label}\n  ${r.text.split("\n").join("\n  ")}`,
        );
      }
      return 0;
    }
    return fail(USAGE);
  }
  if (verb === "hold") return add("hold");
  if (verb === "unhold") {
    const slug = flag("slug");
    if (p.pos[1]) return revoke(p.pos[1]);
    if (!slug) return fail("unhold needs <id> or --slug <s>");
    const holds = activeRecords(readStandingRecords(d.home)).filter(
      (r) => r.kind === "hold" && r.slug === slug,
    );
    if (holds.length === 0) return fail(`no active hold on ${slug}`);
    for (const h of holds) revokeRecord(d.home, h.id, d.now);
    d.out(
      `released ${holds.length} hold${holds.length === 1 ? "" : "s"} on ${slug}`,
    );
    return 0;
  }
  return fail(USAGE);
}
