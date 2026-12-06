/**
 * Fixed fixtures rendered through the real functions, so the exact wording of
 * the status table, the commitment-limit summary and an escalation as `outbox`
 * prints it is reviewable in one snapshot.
 */

import { renderOutbox } from "./manager-ctl-outbox";
import { limitSummary } from "./manager-limits";
import { renderManagerStatus } from "./manager-status";
import type { PipelineState } from "./state";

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
        "fix-login": { approvedBy: "orchestrator", usd: 12.5 },
        "add-export": { approvedBy: "owner", usd: 31.04 },
        "tidy-docs": { approvedBy: "orchestrator", usd: 48.2 },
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
  const escalation = renderOutbox({
    messages: [],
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
  return `### Status table\n\n${table}\n### Commitment limit\n\n${limit}\n\n### Escalation\n\n\`\`\`\n${escalation}\n\`\`\`\n`;
}
