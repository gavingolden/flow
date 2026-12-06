#!/usr/bin/env bun
/**
 * One PATH helper for a repo's orchestrator window: every read and write is a
 * bare call to this, against the per-repo home `FLOW_MANAGER_REPO` names (no
 * repo, no work, exit 2). Scope bounds every read — an out-of-scope slug
 * prints `{"ok":false,"reason":"out-of-scope"}` and exits 3 without reading
 * anything else.
 *
 *   brief --slug <s> [--transcript-tail <n>]
 *   digest [--mark-seen]
 *   proposal add --kind <k> --text <t> [--slug <s>] [--epic <e>] [--repo <r>] [--recommendation <t>]
 *   proposal list | proposal answer <id> --answer <text>
 *   ruling write --slug <s> --reply approve|redirect|answer --source manager|owner
 *                --reason <text> [--text <t>] [--decision <id>]
 *                prints the peer-message text `RULING <id>` to send the pipeline
 *   scope set|add|remove [--scope <s>]… [--focus <text>]… [--drop-focus <id>]… [--resolved]
 *   scope show | scope candidates
 *   standing add --label <l> [--prompt <id>] [--slug <s>] | standing list | standing revoke <id>
 *   hold --slug <s> --label <l> [--prompt <id>] | unhold <id>|--slug <s>
 *   outbox [--json]            prepared messages, open escalations, what went stale
 *   owner-reply --kind approve|redirect|answer|cancel   prepares the owner's answer
 *   note --slug <s> (--standing <id> | --prompt <id>)   prepares a copied note
 *   reverse --decision <id> --kind redirect|cancel      prepares the owner's reversal
 *   status                     the status table: limits line first, run costs per pipeline
 *   mode watch|drive           drive needs an owner prompt since the wake
 *   ack                        the manager has handled the last wake
 *
 * Exit 0 ok, 2 bad arguments, 3 out of scope or a refused ruling.
 */

import { randomBytes } from "node:crypto";
import * as path from "node:path";
import { defaultExec, type ExecFn } from "./lib/epic-manage-observe";
import { buildBrief } from "./lib/manager-brief";
import { digestSince, markSeen, readDigestSeen } from "./lib/manager-digest";
import { windowHome } from "./lib/manager-home";
import { appendManagerLog } from "./lib/manager-log";
import { runOwnerVerb } from "./lib/manager-ctl-owner";
import { statusText, type StatusDeps } from "./lib/manager-ctl-status";
import { runRecordsVerb } from "./lib/manager-ctl-records";
import { ownerTypedSinceWake } from "./lib/manager-owner-gate";
import {
  addProposal,
  answerProposal,
  readProposals,
  type Proposal,
  type ProposalKind,
} from "./lib/manager-proposals";
import { updateManagerRecord } from "./lib/manager-record";
import { repoNameForPath, readScope, stateInScope } from "./lib/manager-scope";
import {
  scopeCandidateLines,
  scopeShow,
  scopeWrite,
  type ScopeFlags,
} from "./lib/manager-ctl-scope";
import {
  writeRuling,
  type RulingReply,
  type RulingSource,
} from "./lib/manager-rulings";
import { ackWake } from "./lib/manager-waiter";
import { readState, listStates } from "./lib/state";

const MULTI = new Set(["scope", "focus", "drop-focus"]);
const BOOL = new Set(["mark-seen", "resolved", "json"]);
const KINDS = ["epic-change", "stale-cancel", "interview-draft"];

export type CtlDeps = {
  home?: string;
  env?: NodeJS.ProcessEnv;
  root?: string;
  stateDir?: string;
  now?: () => Date;
  exec?: ExecFn;
  cost?: StatusDeps["cost"];
  out?: (s: string) => void;
  err?: (s: string) => void;
};

type Parsed = { pos: string[]; flags: Map<string, string[]> };

function parse(args: string[]): Parsed | { error: string } {
  const pos: string[] = [];
  const flags = new Map<string, string[]>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) {
      pos.push(a);
      continue;
    }
    const name = a.slice(2);
    if (BOOL.has(name)) {
      flags.set(name, ["true"]);
      continue;
    }
    const v = args[++i];
    if (v === undefined) return { error: `${a} needs a value` };
    flags.set(name, MULTI.has(name) ? [...(flags.get(name) ?? []), v] : [v]);
  }
  return { pos, flags };
}

export async function run(argv: string[], deps: CtlDeps = {}): Promise<number> {
  const out = deps.out ?? ((s: string) => console.log(s));
  const err = deps.err ?? ((s: string) => console.error(s));
  const now = deps.now ?? (() => new Date());
  const { stateDir } = deps;
  const bad = (msg: string): number => {
    err(`flow-manager-ctl: ${msg}`);
    return 2;
  };
  const env = deps.env ?? process.env;
  const home = deps.home ?? windowHome(env, deps.root);
  if (!home) {
    return bad(
      "this runs only inside an orchestrator window (FLOW_MANAGER_REPO is not set)",
    );
  }
  const repo = env.FLOW_MANAGER_REPO ?? path.basename(home);
  const p = parse(argv);
  if ("error" in p) return bad(p.error);
  const flag = (n: string): string | undefined => p.flags.get(n)?.[0];
  const many = (n: string): string[] => p.flags.get(n) ?? [];
  const [verb, sub] = p.pos;
  const scope = (): ReturnType<typeof readScope> => readScope(home);
  const slugInScope = (slug: string): boolean => {
    const s = readState(slug, stateDir);
    return s !== null && stateInScope(s, scope());
  };
  const refuse = (): number => {
    out(JSON.stringify({ ok: false, reason: "out-of-scope" }));
    return 3;
  };

  switch (verb) {
    case "brief": {
      const slug = flag("slug");
      if (!slug) return bad("brief needs --slug <s>");
      if (!slugInScope(slug)) return refuse();
      const tail = Number(flag("transcript-tail") ?? 0);
      const brief = await buildBrief(slug, {
        stateDir,
        exec: deps.exec ?? defaultExec,
        now,
        transcriptTail: Number.isInteger(tail) && tail > 0 ? tail : 0,
      });
      out(JSON.stringify(brief ?? { ok: false, reason: "no-such-pipeline" }));
      return brief ? 0 : 3;
    }
    case "digest": {
      const since = readDigestSeen(home);
      const r = digestSince(since, { home, inScopeSlug: slugInScope });
      out(
        `${r.count} decisions made for you since you last looked${since ? ` (${since})` : ""}${r.count ? `: ${JSON.stringify(r.byKind)}` : ""}`,
      );
      if (flag("mark-seen")) markSeen(now(), home);
      return 0;
    }
    case "proposal":
      return proposal(sub, p, {
        home,
        stateDir,
        now: now(),
        out,
        bad,
        refuse,
        slugInScope,
      });
    case "scope": {
      const d = { home, repo, stateDir, now: now() };
      if (sub === "show") {
        out(scopeShow(d));
        return 0;
      }
      if (sub === "candidates") {
        out(scopeCandidateLines(d));
        return 0;
      }
      if (sub === "set" || sub === "add" || sub === "remove") {
        const flags: ScopeFlags = {
          scope: many("scope"),
          focus: many("focus"),
          dropFocus: many("drop-focus"),
          resolved: flag("resolved") === "true",
        };
        const r = scopeWrite(sub, flags, d);
        (r.code === 0 ? out : err)(r.out);
        return r.code;
      }
      return bad("scope needs set|add|remove|show|candidates");
    }
    case "ruling": {
      if (sub !== "write") return bad("ruling needs write");
      const slug = flag("slug");
      const reply = flag("reply");
      const source = flag("source");
      const reason = flag("reason");
      const text = flag("text");
      if (
        !slug ||
        !reason ||
        !["approve", "redirect", "answer"].includes(reply ?? "") ||
        !["manager", "owner"].includes(source ?? "")
      ) {
        return bad(
          "ruling write needs --slug, --reply approve|redirect|answer, --source manager|owner and --reason",
        );
      }
      if (reply !== "approve" && !text) {
        return bad(`a ${reply} ruling needs --text`);
      }
      if (!slugInScope(slug)) return refuse();
      const r = writeRuling(
        {
          slug,
          reply: reply as RulingReply,
          source: source as RulingSource,
          reason,
          ...(text ? { text } : {}),
          ...(flag("decision") ? { decisionId: flag("decision") } : {}),
        },
        { home, stateDir, now },
      );
      out(
        JSON.stringify(
          r.ok ? { ok: true, id: r.ruling.id, message: r.message } : r,
        ),
      );
      return r.ok ? 0 : 3;
    }
    case "mode": {
      if (sub !== "watch" && sub !== "drive")
        return bad("mode needs watch|drive");
      if (sub === "drive" && !ownerTypedSinceWake(home)) {
        return bad(
          "the owner must type a prompt in this window before it can drive",
        );
      }
      const next = updateManagerRecord(home, (r) => ({ ...r, mode: sub }));
      if (!next) return bad("no orchestrator is running for this repo");
      out(`mode ${next.mode}`);
      return 0;
    }
    case "standing":
    case "hold":
    case "unhold":
      return runRecordsVerb(verb, p, { home, now: now(), out, err });
    case "outbox":
    case "owner-reply":
    case "note":
    case "reverse":
      return runOwnerVerb(verb, p, {
        home,
        repo,
        stateDir,
        now: now(),
        slugInScope,
        out,
        err,
      });
    case "status":
      out(
        (
          await statusText({ home, now: now(), stateDir, cost: deps.cost })
        ).trimEnd(),
      );
      return 0;
    case "ack":
      ackWake(home);
      updateManagerRecord(home, (r) => ({
        ...r,
        lastAckAt: now().toISOString(),
      }));
      out(JSON.stringify({ ok: true }));
      return 0;
    default:
      return bad(
        "usage: flow-manager-ctl brief|digest|proposal|ruling|scope|standing|hold|unhold|outbox|owner-reply|note|reverse|status|mode|ack …",
      );
  }
}

type ProposalCtx = {
  home?: string;
  stateDir?: string;
  now: Date;
  out: (s: string) => void;
  bad: (m: string) => number;
  refuse: () => number;
  slugInScope: (slug: string) => boolean;
};

function proposalInScope(pr: Proposal, c: ProposalCtx): boolean {
  const file = readScope(c.home);
  if (!file) return false;
  if (pr.slug) return c.slugInScope(pr.slug);
  const states = listStates(c.stateDir).filter((s) => stateInScope(s, file));
  if (pr.epic) {
    return (
      file.scopes.includes(`epic:${pr.epic}`) ||
      states.some((s) => s.epic?.slug === pr.epic)
    );
  }
  return (
    file.scopes.includes(`repo:${pr.repo}`) ||
    states.some((s) => repoNameForPath(s.repo) === pr.repo)
  );
}

function proposal(sub: string | undefined, p: Parsed, c: ProposalCtx): number {
  const flag = (n: string): string | undefined => p.flags.get(n)?.[0];
  if (sub === "list") {
    c.out(
      JSON.stringify(
        readProposals(c.home).filter((x) => proposalInScope(x, c)),
      ),
    );
    return 0;
  }
  if (sub === "add") {
    const kind = flag("kind");
    const text = flag("text");
    if (!kind || !KINDS.includes(kind) || !text) {
      return c.bad(`proposal add needs --kind (${KINDS.join("|")}) and --text`);
    }
    const slug = flag("slug");
    const state = slug ? readState(slug, c.stateDir) : null;
    const entry: Proposal = {
      id: `p-${randomBytes(3).toString("hex")}`,
      kind: kind as ProposalKind,
      repo: flag("repo") ?? (state ? repoNameForPath(state.repo) : "all"),
      ...(slug ? { slug } : {}),
      ...((flag("epic") ?? state?.epic?.slug)
        ? { epic: (flag("epic") ?? state?.epic?.slug) as string }
        : {}),
      text,
      ...(flag("recommendation")
        ? { recommendation: flag("recommendation") as string }
        : {}),
      createdAt: c.now.toISOString(),
    };
    if (!proposalInScope(entry, c)) return c.refuse();
    addProposal(entry, c.home);
    appendManagerLog(
      {
        ts: c.now.toISOString(),
        kind: "proposal-added",
        repo: entry.repo,
        ...(entry.epic ? { epic: entry.epic } : {}),
        ...(entry.slug ? { slug: entry.slug } : {}),
        key: `proposal-added:${entry.id}`,
        reason: entry.text,
      },
      { home: c.home },
    );
    c.out(JSON.stringify({ ok: true, id: entry.id }));
    return 0;
  }
  if (sub === "answer") {
    const id = p.pos[2];
    const answer = flag("answer");
    if (!id || !answer) return c.bad("proposal answer <id> --answer <text>");
    const target = readProposals(c.home).find((x) => x.id === id);
    if (target && !proposalInScope(target, c)) return c.refuse();
    const ok = answerProposal(id, answer, c.now, c.home);
    c.out(JSON.stringify({ ok }));
    return ok ? 0 : 3;
  }
  return c.bad("proposal needs add|list|answer");
}

if (import.meta.main) {
  run(process.argv.slice(2)).then((code) => process.exit(code));
}
