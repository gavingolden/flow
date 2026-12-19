/**
 * The decision packet, in an order chosen for the call's context: the documents
 * that do not change between exchanges come first (the decision prompt, the
 * charter, the brief, the standing records, the judged documents, the
 * extracts) and what changes on every call comes last (the task section with
 * its paths and last-exchange notice, then the thread, then the owner's
 * prompts). No section is clipped; one too large for the packet is moved to a
 * named file by `fitPacket`.
 */

import { fitPacket } from "./exec-review-extracts";
import { render } from "./exec-review-packet";
import type { OwnerWords } from "./manager-owner-words";
import type { StandingRecord } from "./manager-standing";
import type { ThreadEntry } from "./manager-thread";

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
  opinion: boolean;
}): string {
  const lines = [
    `kind: ${input.kind}`,
    `files you may read:\n${input.readablePaths.map((p) => `- ${p}`).join("\n") || "(none)"}`,
  ];
  if (input.opinion) {
    lines.push(
      'pause: first questions — opinion only: nothing you return is sent as an answer. Give "goal" as your own reading of the request section.',
      "Each question's options are listed in a random order under their original letters; answer with those letters.",
    );
  }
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
  opinion: boolean;
  moveOut?: { limit: number; write: (name: string, body: string) => string };
}): BuiltPacket {
  const standing = input.standing
    .map(
      (r) => `- ${r.id} [${r.kind}]${r.slug ? ` (${r.slug})` : ""}: ${r.text}`,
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
    fixed("charter", input.charter),
    fixed("product-brief", input.brief ?? "(no product brief)"),
    fixed("standing-records", standing || "(none)"),
    ...input.judged.map((j) => fixed(`judged-${j.name}`, j.body)),
    ...input.extracts,
    fixed("task", taskBody(input)),
    fixed(
      "thread",
      input.opinion
        ? "(hidden for a first-questions opinion)"
        : thread || "(no earlier exchange)",
    ),
    fixed("owner-prompts", owner || "(none since the last finished decision)"),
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
