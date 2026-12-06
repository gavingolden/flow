/**
 * The rows of the send check from scope to the screened document, in the order
 * they run. A row returns null when it holds, or the refusal it names. A row
 * that throws is a refusal under its own id (see `checkSend`).
 */

import { pauseStamp } from "./decision-store";
import type { DecisionLogPayload } from "./manager-log";
import { canonicalMessage, messageSha256 } from "./manager-message";
import { kindLegal } from "./manager-message-phases";
import { no, type Head, type Row } from "./manager-send-ctx";
import { ownerAndLimitRows } from "./manager-send-rows-owner";
import type { PipelineState } from "./state";

export { parseHead } from "./manager-send-ctx";

const clip = (s: string) => (s.length > 120 ? `${s.slice(0, 120)}...` : s);

function firstDifference(expected: string, got: string): string {
  const a = canonicalMessage(expected).split("\n");
  const b = canonicalMessage(got).split("\n");
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return `line ${i + 1}: expected "${clip(a[i] ?? "")}", got "${clip(b[i] ?? "")}"`;
    }
  }
  return "the text differs";
}

const scope: Row = {
  id: "out-of-scope",
  run: (c) => {
    c.state = c.deps.readState(c.slug);
    return c.deps.inScope(c.slug, c.state)
      ? null
      : no(
          "out-of-scope",
          `pipeline '${c.slug}' is outside this window's repo and scope, or already finished`,
        );
  },
};

const typedHead: Row = {
  id: "no-head",
  run: (c) =>
    c.head === null
      ? no("no-head", "the first line is not a typed flow-manager head")
      : null,
};

const mode: Row = {
  id: "watch-mode",
  run: (c) =>
    c.deps.mode() === "drive" || c.head?.kind === "note"
      ? null
      : no("watch-mode", "this window only watches; it sends a note at most"),
};

const decided: Row = {
  id: "unknown-decision",
  run: (c) => {
    const head = c.head as Head;
    c.log = c.deps.readLog();
    const line = c.log
      .filter(
        (e) =>
          e.kind === "decision" && e.decision?.decisionId === head.decisionId,
      )
      .at(-1);
    if (line?.decision === undefined) {
      return no("unknown-decision", `no decision ${head.decisionId} is logged`);
    }
    if (line.slug !== c.slug) {
      return no(
        "wrong-target",
        `decision ${head.decisionId} was made for another pipeline`,
      );
    }
    if (
      c.log.some(
        (e) => e.kind === "manager-send" && e.decisionId === head.decisionId,
      )
    ) {
      return no("already-sent", `decision ${head.decisionId} was already sent`);
    }
    c.logged = line.decision;
    return null;
  },
};

const stamped: Row = {
  id: "state-unreadable",
  run: (c) => {
    const head = c.head as Head;
    if (!c.state) {
      return no(
        "state-unreadable",
        `${c.slug} has no readable state; try again`,
      );
    }
    const stamp = pauseStamp(c.state);
    return head.stamp === stamp
      ? null
      : no(
          "stale-stamp",
          `the message is for ${head.stamp}; ${c.slug} is at ${stamp}`,
        );
  },
};

const legal: Row = {
  id: "kind-not-legal",
  run: (c) => {
    const head = c.head as Head;
    const phase = (c.state as PipelineState).phase;
    return kindLegal(head.kind, head.by, phase)
      ? null
      : no(
          "kind-not-legal",
          `a ${head.kind} cannot be sent while ${c.slug} is at ${phase}`,
        );
  },
};

const sameBody: Row = {
  id: "body-mismatch",
  run: (c) => {
    const head = c.head as Head;
    const logged = c.logged as DecisionLogPayload;
    if (logged.messageSha256 === messageSha256(c.message)) return null;
    const prepared = c.deps.readMessage(head.decisionId);
    return no(
      "body-mismatch",
      logged.messageSha256 === undefined
        ? `no message was prepared for decision ${head.decisionId}`
        : prepared === null
          ? "the prepared message could not be read to compare"
          : firstDifference(prepared, c.message),
    );
  },
};

const sameDocuments: Row = {
  id: "document-changed",
  run: (c) => {
    const head = c.head as Head;
    const meta = c.deps.readMeta(head.decisionId);
    if (meta === null) {
      return no(
        "unknown-decision",
        `decision ${head.decisionId} has no readable folder`,
      );
    }
    c.meta = meta;
    c.pauseKey = c.logged?.pauseKey ?? meta.pauseKey;
    return meta.screenedSha === undefined ||
      c.deps.docsUnchanged(meta, c.state as PipelineState)
      ? null
      : no(
          "document-changed",
          "the judged document changed since it was screened",
        );
  },
};

export const ROWS: Row[] = [
  scope,
  typedHead,
  mode,
  decided,
  stamped,
  legal,
  sameBody,
  sameDocuments,
  ...ownerAndLimitRows,
];
