/**
 * Builds the bounded decision packet the executive's headless call reads: the
 * review prompt, the owner's charter, and the evidence for one plan or one
 * wave. Sections are ordered by priority; past `PACKET_CHAR_LIMIT` the LOWEST
 * priority sections are truncated first, with a visible marker. The prompt
 * (hard rules) and the charter are never cut.
 *
 * Untrusted text (plan, PR bodies, log) sits inside `<packet-section>` tags
 * whose closing tag is neutralised in the body, so it cannot restructure the
 * packet.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { EpicManifest } from "./epic-manifest-schema";
import { fitPacket } from "./exec-review-extracts";
import type { ManagerLogEntry } from "./manager-log";
import type { OwnerWords } from "./manager-owner-words";
import type { StandingRecord } from "./manager-standing";
import type { ThreadEntry } from "./manager-thread";
import { resolveFlowSource } from "./paths";

export const PACKET_CHAR_LIMIT = 90_000;
export const PR_BODY_CHAR_LIMIT = 4_000;
const DESIGN_CHAR_LIMIT = 20_000;
const BRIEF_CHAR_LIMIT = 4_000;
const PRIOR_DECISION_COUNT = 20;
const PROMPT_RELATIVE = path.join("references", "executive-review.md");

type Section = { name: string; body: string; neverCut?: boolean };

export function loadReviewPrompt(
  readFile: (p: string) => string = (p) => fs.readFileSync(p, "utf8"),
): string {
  const roots = [resolveFlowSource(), path.resolve(__dirname, "..", "..")];
  let lastError: unknown;
  for (const root of roots) {
    try {
      return readFile(path.join(root, PROMPT_RELATIVE));
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(
    `executive-review prompt not found (${PROMPT_RELATIVE}): ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

function clip(text: string, limit: number, label: string): string {
  return text.length <= limit
    ? text
    : `${text.slice(0, limit)}\n… [${label} truncated at ${limit} chars]`;
}

/** Truncates on a line boundary, so a cut never leaves half a sentence. */
export function clipOnLine(text: string, limit: number, label: string): string {
  if (text.length <= limit) return text;
  const cut = text.lastIndexOf("\n", limit);
  return `${text.slice(0, cut > 0 ? cut : limit)}\n… [${label} truncated at ${limit} chars]`;
}

function neutralise(body: string): string {
  return body.replace(/<\s*(\/?)\s*packet-section/gi, "<\\$1packet-section");
}

function render(s: { name: string; body: string }): string {
  return `<packet-section name="${s.name.replace(/["<>]/g, "")}">\n${neutralise(s.body).trim()}\n</packet-section>`;
}

/** Truncate from the END of the list (lowest priority) until the packet fits. */
function assemble(sections: Section[], limit = PACKET_CHAR_LIMIT): string {
  const work = sections.map((s) => ({ ...s }));
  const size = () => work.reduce((n, s) => n + render(s).length + 2, 0);
  let excess = size() - limit;
  for (let i = work.length - 1; i >= 0 && excess > 0; i--) {
    const s = work[i];
    if (s.neverCut) continue;
    const marker = `\n… [section truncated to fit the ${limit}-char packet limit]`;
    if (s.body.length <= marker.length) continue;
    const cut = Math.min(excess + marker.length, s.body.length);
    const before = render(s).length;
    s.body = s.body.slice(0, s.body.length - cut) + marker;
    excess -= before - render(s).length;
  }
  return work.map(render).join("\n\n");
}

function renderDecisions(entries: ManagerLogEntry[]): string {
  const rows = entries
    .filter((e) => e.kind === "exec-decision")
    .slice(-PRIOR_DECISION_COUNT)
    .map((e) => {
      const x = e.exec;
      return `- ${e.ts} ${e.slug ?? e.featureId ?? "epic"} ${x?.reviewKind ?? ""} ${x?.action ?? x?.decision ?? ""} (${x?.confidence ?? "?"}, ${x?.doorType ?? "?"}): ${(x?.rationale ?? e.reason ?? "").slice(0, 300)}`;
    });
  return rows.length > 0 ? rows.join("\n") : "(no prior executive decisions)";
}

export function buildWavePacket(input: {
  prompt: string;
  charter: string;
  brief: string | null;
  designExcerpt: string;
  manifest: EpicManifest;
  statuses: Record<string, string>;
  unstartedIds: string[];
  merged: Array<{
    featureId: string;
    pr: number | null;
    title: string;
    body: string;
  }>;
  priorDecisions: ManagerLogEntry[];
}): string {
  const features = input.manifest.features
    .map(
      (f) =>
        `- ${f.id} [${input.statuses[f.id] ?? "unknown"}] ${f.title} (dependsOn: ${f.dependsOn.join(", ") || "none"})`,
    )
    .join("\n");
  const merged = input.merged
    .map(
      (m) =>
        `### ${m.featureId} — PR ${m.pr ?? "?"}: ${m.title}\n\n${clip(m.body, PR_BODY_CHAR_LIMIT, "PR body")}`,
    )
    .join("\n\n");
  const sections: Section[] = [
    { name: "review-prompt", body: input.prompt, neverCut: true },
    {
      name: "task",
      body: `kind: wave\nunstarted feature ids (the only ids a reorder may contain): ${input.unstartedIds.join(", ") || "(none)"}`,
      neverCut: true,
    },
    { name: "charter", body: input.charter, neverCut: true },
    {
      name: "product-brief",
      body: clip(
        input.brief ?? "(no product brief)",
        BRIEF_CHAR_LIMIT,
        "brief",
      ),
    },
    {
      name: "epic-goal-and-design",
      body: clip(input.designExcerpt, DESIGN_CHAR_LIMIT, "design excerpt"),
    },
    { name: "features-and-statuses", body: features },
    { name: "prior-decisions", body: renderDecisions(input.priorDecisions) },
    { name: "newly-merged", body: merged || "(none)" },
  ];
  return `${assemble(sections)}\n\nReply with the JSON object only.\n`;
}

export type PacketSection = {
  name: string;
  body: string;
  movable: boolean;
  priority: number;
  restAt?: string;
  shrinkTo?: string;
  movedTo?: string;
};

export type BuiltPacket = {
  text: string;
  chars: number;
  sections: Array<{
    name: string;
    chars: number;
    placement: "inline" | "file";
    path?: string;
  }>;
  newestOwnerPromptId: string | null;
};

const fixed = (name: string, body: string): PacketSection => ({
  name,
  body,
  movable: false,
  priority: 0,
});

function taskBody(input: {
  kind: string;
  readablePaths: string[];
  finalExchange: boolean;
  settle: string[];
}): string {
  const lines = [
    `kind: ${input.kind}`,
    `files you may read:\n${input.readablePaths.map((p) => `- ${p}`).join("\n") || "(none)"}`,
  ];
  if (input.finalExchange) {
    lines.push(
      "This is the last exchange: state both positions, the pipeline's and yours, in the verdict.",
    );
  }
  if (input.settle.length > 0) {
    lines.push(
      `Settle each of these items, as a condition on an approve or by escalating:\n${input.settle.map((s, i) => `${i + 1}. ${s}`).join("\n")}`,
    );
  }
  return lines.join("\n\n");
}

/** No section is clipped; a section too large for the packet is moved to a file by `fitPacket`. */
export function buildDecisionPacket(input: {
  kind: "plan" | "interview";
  prompt: string;
  charter: string;
  brief: string | null;
  standing: StandingRecord[];
  judged: Array<{ name: string; body: string }>;
  extracts: PacketSection[];
  thread: ThreadEntry[];
  ownerPrompts: OwnerWords[];
  readablePaths: string[];
  finalExchange: boolean;
  settle: string[];
  moveOut?: { limit: number; write: (name: string, body: string) => string };
}): BuiltPacket {
  const standing = input.standing
    .map(
      (r) =>
        `- ${r.id} [${r.kind}] ${r.label}${r.slug ? ` (${r.slug})` : ""}: ${r.text}`,
    )
    .join("\n");
  const thread = input.thread
    .map(
      (t) =>
        `- ${t.ts} ${t.from}${t.decisionId ? ` decision=${t.decisionId}` : ""}: ${t.text}`,
    )
    .join("\n");
  const owner = input.ownerPrompts
    .map((o) => `- ${o.id} ${o.ts}: ${o.text}`)
    .join("\n");
  let sections: PacketSection[] = [
    fixed("decision-prompt", input.prompt),
    fixed("task", taskBody(input)),
    fixed("charter", input.charter),
    fixed("product-brief", input.brief ?? "(no product brief)"),
    fixed("standing-records", standing || "(none)"),
    ...input.judged.map((j) => fixed(`judged-${j.name}`, j.body)),
    ...input.extracts,
    fixed("thread", thread || "(no earlier exchange)"),
    fixed("owner-prompts", owner || "(none since the last decision)"),
  ];
  if (input.moveOut) {
    sections = fitPacket(
      sections,
      input.moveOut.limit,
      input.moveOut.write,
    ).sections;
  }
  const text = `${sections.map(render).join("\n\n")}\n\nReply with the JSON object only.\n`;
  const newest = input.ownerPrompts.reduce<OwnerWords | null>(
    (best, o) => (best === null || o.ts >= best.ts ? o : best),
    null,
  );
  return {
    text,
    chars: text.length,
    sections: sections.map((s) => ({
      name: s.name,
      chars: s.body.length,
      placement: s.movedTo ? "file" : "inline",
      ...(s.movedTo ? { path: s.movedTo } : {}),
    })),
    newestOwnerPromptId: newest?.id ?? null,
  };
}
