/**
 * Fixed fixtures rendered through the real functions, so the exact wording of
 * the status table, both limit summaries, the exchange-limit hand-back and an
 * escalation as `outbox` prints it is reviewable in one snapshot.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { decisionDir, DECISION_FILES } from "./decision-store";
import { openLimitEscalation } from "./exec-review-limit-escalation";
import type { ExecReviewDeps } from "./exec-review-shared";
import { refusalText } from "./exec-review-skip-text";
import { appendManagerLog } from "./manager-log";
import { renderOutbox } from "./manager-ctl-outbox";
import { limitSummary } from "./manager-limits";
import { renderManagerStatus } from "./manager-status";
import { appendThread } from "./manager-thread";
import { statePath, type PipelineState } from "./state";

const NOW = new Date("2026-12-01T12:00:00.000Z");

const run = (
  slug: string,
  phase: string,
  at: string,
  extra: Partial<PipelineState> = {},
): PipelineState => ({
  slug,
  phase,
  repo: "/r/flow",
  updatedAt: at,
  phaseLog: [{ phase, at }],
  ...extra,
});

function exchangeHandBack(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "flow-samples-"));
  try {
    const at = NOW.toISOString();
    appendManagerLog(
      {
        ts: at,
        kind: "decision",
        repo: "flow",
        slug: "fix-login",
        decision: {
          decisionId: "d-4",
          kind: "plan",
          pauseKey: "plan-approval",
          stamp: "s",
          action: "redirect",
          reason:
            "Ask the pipeline to cut the new settings screen from this plan.",
          verdictReturned: true,
          debateReply: false,
          conditions: 0,
          errorTypes: [],
          oneWay: { words: [], paths: [] },
          overlap: { siblings: 0, files: 0, dirs: 0 },
          newestOwnerPromptId: null,
        },
      },
      { home },
    );
    appendThread(home, "fix-login", "plan-approval", {
      ts: at,
      from: "pipeline",
      text: "The settings screen is needed for the login redirect; I would rather keep it.",
    });
    const stateDir = path.join(home, "state");
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(
      statePath("fix-login", stateDir),
      JSON.stringify(
        run("fix-login", "plan-pending-review", "2026-12-01T09:00:00.000Z"),
      ),
    );
    const deps = {
      now: () => NOW,
      stateDir,
      writeFile: (p: string, c: string) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, c);
      },
    } as unknown as ExecReviewDeps;
    openLimitEscalation(
      home,
      {
        id: "plan-sample",
        repo: "flow",
        slug: "fix-login",
        kind: "plan",
        stamp: "plan-pending-review@2026-12-01T09:00:00.000Z",
        home,
        pauseKey: "plan-approval",
      },
      refusalText("exchange-limit"),
      deps,
    );
    return fs
      .readFileSync(
        path.join(decisionDir(home, "plan-sample"), DECISION_FILES.escalation),
        "utf8",
      )
      .trimEnd();
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

export function renderSamples(): string {
  const table = renderManagerStatus(
    [
      run("fix-login", "plan-pending-review", "2026-12-01T09:00:00.000Z", {
        pr: 41,
      }),
      run("add-export", "implementing", "2026-12-01T11:00:00.000Z"),
      run("tidy-docs", "gated", "2026-11-30T12:00:00.000Z", { pr: 38 }),
    ],
    NOW,
    {
      limits: {
        atExchangeLimit: ["fix-login"],
        commitments: 3,
        commitmentCap: 30,
        spentUsd: 1.2,
        budgetUsd: 300,
      },
      reversals: 1,
      costs: {
        "fix-login": { approvedBy: "manager", usd: 12.5 },
        "add-export": { approvedBy: "owner", usd: 31.04 },
        "tidy-docs": { approvedBy: "manager", usd: 48.2 },
      },
      aliveAt: "12:00",
    },
    {},
  );
  const limit = limitSummary({
    at: "commitment",
    commitments: 30,
    cap: 30,
    spentUsd: 41.5,
    budgetUsd: 300,
  });
  const budget = limitSummary({
    at: "budget",
    commitments: 12,
    cap: 30,
    spentUsd: 300.4,
    budgetUsd: 300,
  });
  const escalation = renderOutbox({
    messages: [],
    told: [],
    dropped: [],
    noReply: [],
    escalations: [
      {
        id: "e-1a2b3c",
        slug: "fix-login",
        pr: 41,
        text: "# Needs you\n**Recommendation:** approve the plan; it touches only the login form.",
      },
    ],
  });
  return `### Status table\n\n${table}\n### Commitment limit\n\n${limit}\n\n### Daily budget limit\n\n${budget}\n\n### Exchange-limit hand-back\n\n${exchangeHandBack()}\n\n### Escalation\n\n\`\`\`\n${escalation}\n\`\`\`\n`;
}
