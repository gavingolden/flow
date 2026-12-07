/** The result shapes Prepare and the start step share, so no module imports a later step for a type. */

import type { PreconditionId } from "./exec-review-preconditions";
import type { MessageKind } from "./manager-message";

export type RefusalId =
  | PreconditionId
  | "not-paused"
  | "kind-mismatch"
  | "parked"
  | "exchange-limit"
  | "commitment-limit"
  | "budget-reached"
  | "charter"
  | "repo-name"
  | "packet-unavailable"
  | "pause-changed"
  | "prepare-interrupted";

export type FinishResult = {
  decisionId: string;
  action: "approve" | "redirect" | "answer" | "ask" | "escalate" | "no-verdict";
  messagePath?: string;
  messageKind?: MessageKind;
  messageSha256?: string;
  escalationPath?: string;
  started: string[];
  already: boolean;
};

export type PrepareResult =
  | {
      state: "started" | "queued" | "watched" | "existing" | "escalated";
      decisionId: string;
      repo: string;
      packetPath?: string;
      packetChars?: number;
      blockedBy?: string;
      escalationPath?: string;
    }
  | {
      state: "finished";
      decisionId: string;
      repo: string;
      action: "redirect";
      messagePath: string;
    }
  | {
      state: "refused";
      decisionId: string;
      repo: string;
      failed: RefusalId;
      skipText: string;
    };
