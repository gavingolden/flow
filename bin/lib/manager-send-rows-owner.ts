/**
 * The last rows of the send check: the owner's newer line, an owner-carried
 * message's line, and the exchange and commitment limits.
 */

import type { DecisionMeta, DecisionOrigin } from "./decision-store";
import { limitEscalations } from "./manager-escalations";
import { commitmentCount, exchangeCount } from "./manager-limits";
import type { DecisionLogPayload, ManagerLogEntry } from "./manager-log";
import { canonicalMessage, ownerLineOf } from "./manager-message";
import { escalationAnswered, names } from "./manager-owner-words";
import { no, type Ctx, type Head, type Row } from "./manager-send-ctx";
import { activeRecords } from "./manager-standing";
import type { PipelineState } from "./state";

const ORIGIN_KINDS: Record<DecisionOrigin, readonly string[]> = {
  "owner-reply": ["approve", "redirect", "answer", "cancel"],
  reverse: ["redirect", "cancel"],
  note: ["note"],
};

const noNewerOwnerLine: Row = {
  id: "owner-line-since",
  run: (c) => {
    const head = c.head as Head;
    if (head.by !== "manager" || head.kind === "note") return null;
    const newest = c.deps.readOwnerWords().reduce<{
      id: string;
      ts: string;
    } | null>((best, o) => (best === null || o.ts >= best.ts ? o : best), null);
    if ((newest?.id ?? null) === (c.logged?.newestOwnerPromptId ?? null)) {
      return null;
    }
    let requeued: string | null = null;
    try {
      requeued = c.deps.requeue(c.slug, (c.meta as DecisionMeta).kind);
    } catch {
      requeued = null;
    }
    return {
      ...no(
        "owner-line-since",
        `the owner typed ${newest?.id} after the packet was built`,
      ),
      ...(requeued ? { requeued } : {}),
    };
  },
};

const ownerLine: Row = {
  id: "owner-line-invalid",
  run: (c) => {
    const head = c.head as Head;
    if (head.by !== "owner") return null;
    const bad = (why: string) => no("owner-line-invalid", why);
    const origin = c.logged?.origin;
    if (origin === undefined || !(origin in ORIGIN_KINDS)) {
      return bad(
        "the decision records no origin, so the line cannot be judged",
      );
    }
    if (!ORIGIN_KINDS[origin].includes(head.kind)) {
      return bad(`a ${head.kind} cannot come from a ${origin}`);
    }
    const id = c.logged?.ownerPromptId;
    const prompt = c.deps.readOwnerWords().find((p) => p.id === id);
    if (id === undefined || prompt === undefined) {
      return bad("the owner prompt behind this message is not on record");
    }
    const text = ownerLineOf(c.canonical, head.kind);
    if (
      text === null ||
      canonicalMessage(text) !== canonicalMessage(prompt.text)
    ) {
      return bad(`the message does not quote owner prompt ${id} word for word`);
    }
    c.ownerPromptId = id;
    if (origin !== "owner-reply") {
      const pr = (c.state as PipelineState).pr;
      const namesIt =
        !prompt.text.includes("?") &&
        (names(prompt.text, c.slug) ||
          (pr !== undefined && names(prompt.text, `#${pr}`)));
      return namesIt
        ? null
        : bad(`the line does not name ${c.slug}, so it cannot ${origin}`);
    }
    const open = activeRecords(c.deps.readEscalations()).filter(
      (r) => r.kind === "escalation" && r.slug !== undefined,
    );
    const answered = escalationAnswered(
      prompt,
      open.map((r) => ({
        id: r.id,
        slug: r.slug as string,
        ...(r.pr === undefined ? {} : { pr: r.pr }),
        ...(r.shownAt === undefined ? {} : { shownAt: r.shownAt }),
      })),
    );
    if (
      "id" in answered &&
      open.find((r) => r.id === answered.id)?.slug === c.slug
    ) {
      c.answeredEscalation = answered.id;
      return null;
    }
    return bad(
      "the line does not answer an open escalation shown before it was typed",
    );
  },
};

const withinLimits: Row = {
  id: "exchange-limit",
  run: (c) => {
    const head = c.head as Head;
    const cfg = c.deps.limits();
    const ownerPrompts = c.deps.readOwnerWords();
    const log = c.log as ManagerLogEntry[];
    if (c.pauseKey !== undefined) {
      const used = exchangeCount({
        log,
        ownerPrompts,
        escalations: limitEscalations(c.deps.readEscalations()),
        state: c.state as PipelineState,
        pauseKey: c.pauseKey,
      });
      if (used >= cfg.maxExchangesPerPause) {
        return no(
          "exchange-limit",
          `${used} messages already went to ${c.slug} at this pause`,
        );
      }
    }
    if (head.by === "manager" && head.kind === "approve") {
      const committed = commitmentCount({ log, ownerPrompts });
      if (committed >= cfg.maxCommitments) {
        return no(
          "commitment-limit",
          `${committed} commitments are already made since the owner last answered`,
        );
      }
    }
    return null;
  },
};

export const ownerAndLimitRows: Row[] = [
  noNewerOwnerLine,
  ownerLine,
  withinLimits,
];
