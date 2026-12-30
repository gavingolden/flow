/**
 * Closes a manual row that names a workflow once GitHub lists a successful
 * manual run of it from after the row was recorded. Anything uncertain leaves
 * the row open: a wrong close hides work the owner still has to do.
 */

import { spawnSync } from "node:child_process";
import type { PipelineState, UntrackedItem } from "./state";

const FAILED_PREFIX = "failed follow-up: ";
const MAX_CALLS = 2;
const CALL_TIMEOUT_MS = 4000;

const PASSES_INPUTS = /(?:^|\s)(?:-[fF]|--field|--raw-field|--json)/;
const ASKS_MORE =
  /\b(?:confirm\w*|check\w*|verif\w*|make sure|expect\w*|watch\w*|then)\b/i;
const RUN_COMMAND =
  /gh workflow run\s+(?:"([^"]+)"|'([^']+)'|([^\s`"',;()]+))/g;
const NAMED_WORKFLOW = /["“]([^"”]+)["”]\s+workflow\b/i;
const REF = /(?:--ref|\s-r)(?:\s+|=)["']?([^\s`"',;()]+)/;

export type ObserveGh = (
  args: string[],
  cwd: string,
  timeoutMs: number,
) => { stdout: string; exitCode: number };

export type ClosedRow = { id: number; evidence: string };

export type ObserveResult = { state: PipelineState; closed: ClosedRow[] };

/** The row's command, apart from the failure reason a follow-up row carries. */
function splitFollowup(title: string): { command: string; reason?: string } {
  if (!title.startsWith(FAILED_PREFIX)) return { command: title };
  const rest = title.slice(FAILED_PREFIX.length);
  const at = rest.indexOf(" — ");
  return at === -1
    ? { command: rest }
    : { command: rest.slice(0, at), reason: rest.slice(at + 3) };
}

export function workflowAction(
  item: UntrackedItem,
): { workflow: string; ref?: string } | null {
  if (item.kind !== "manual" || item.source === "after-merge") return null;
  if (item.doneAt || item.droppedAt || item.filedAs || item.launchedAs) {
    return null;
  }
  const { command } = splitFollowup(item.title);
  if (PASSES_INPUTS.test(command) || ASKS_MORE.test(command)) return null;
  const runs = [...command.matchAll(RUN_COMMAND)];
  if (runs.length > 1) return null;
  const named = runs[0]
    ? (runs[0][1] ?? runs[0][2] ?? runs[0][3]?.replace(/[.:]+$/, ""))
    : NAMED_WORKFLOW.exec(command)?.[1];
  if (!named || named.startsWith("-")) return null;
  const ref = REF.exec(command)?.[1].replace(/\.+$/, "");
  return ref ? { workflow: named, ref } : { workflow: named };
}

function successfulRun(
  stdout: string,
  branch: string,
  since: string,
): { url: string; createdAt: string } | null {
  const runs = JSON.parse(stdout);
  if (!Array.isArray(runs)) return null;
  return (
    runs.find(
      (r) =>
        r?.event === "workflow_dispatch" &&
        r.conclusion === "success" &&
        r.headBranch === branch &&
        typeof r.url === "string" &&
        Date.parse(r.createdAt) >= Date.parse(since),
    ) ?? null
  );
}

export const defaultBranchFromGit = (cwd: string): string | null => {
  const r = spawnSync(
    "git",
    ["-C", cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    { encoding: "utf8", timeout: CALL_TIMEOUT_MS },
  );
  const name = r.status === 0 ? r.stdout.trim().replace(/^origin\//, "") : "";
  return name || null;
};

export const defaultObserveGh: ObserveGh = (args, cwd, timeoutMs) => {
  const r = spawnSync("gh", args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
  });
  return { stdout: r.stdout ?? "", exitCode: r.status ?? 1 };
};

export function observeWorkflowRows(
  state: PipelineState,
  deps: {
    gh: ObserveGh;
    defaultBranch?: (cwd: string) => string | null;
    now?: () => string;
  },
): ObserveResult {
  const now = deps.now ?? (() => new Date().toISOString());
  const closed: ClosedRow[] = [];
  let calls = 0;
  const untracked = (state.untracked ?? []).map((item) => {
    const action = workflowAction(item);
    if (!action || calls >= MAX_CALLS) return item;
    try {
      const branch =
        action.ref ?? (deps.defaultBranch ?? defaultBranchFromGit)(state.repo);
      if (!branch) return item;
      calls++;
      const result = deps.gh(
        [
          "run",
          "list",
          "--workflow",
          action.workflow,
          "--event",
          "workflow_dispatch",
          "--status",
          "success",
          "--branch",
          branch,
          "--limit",
          "5",
          "--json",
          "url,createdAt,headBranch,event,conclusion",
        ],
        state.repo,
        CALL_TIMEOUT_MS,
      );
      if (result.exitCode !== 0) return item;
      const run = successfulRun(result.stdout, branch, item.at);
      if (!run) return item;
      const { reason } = splitFollowup(item.title);
      closed.push({
        id: item.id,
        evidence: `the workflow ran successfully on ${run.createdAt.slice(0, 10)} (${run.url})${reason ? `. It also said: ${reason}` : ""}`,
      });
      return { ...item, doneAt: now(), doneBy: run.url };
    } catch {
      return item;
    }
  });
  return { state: { ...state, untracked }, closed };
}

/**
 * The hook's persisted form: observe, then re-read before saving (the calls
 * take seconds) and write only when a still-open row closed.
 */
export function observeAndSave(
  slug: string,
  state: PipelineState,
  io: {
    gh: ObserveGh;
    read: (slug: string) => PipelineState | null;
    write: (state: PipelineState) => void;
    defaultBranch?: (cwd: string) => string | null;
  },
): ObserveResult {
  const seen = observeWorkflowRows(state, io);
  if (seen.closed.length === 0) return seen;
  const fresh = io.read(slug);
  if (!fresh) return { state, closed: [] };
  const done = new Map(seen.state.untracked?.map((i) => [i.id, i]));
  const closed: ClosedRow[] = [];
  const untracked = (fresh.untracked ?? []).map((item) => {
    const hit = seen.closed.find((c) => c.id === item.id);
    if (!hit || !workflowAction(item)) return item;
    closed.push(hit);
    const { doneAt, doneBy } = done.get(item.id) as UntrackedItem;
    return { ...item, doneAt, doneBy };
  });
  const next = { ...fresh, untracked };
  if (closed.length > 0) io.write(next);
  return { state: next, closed };
}
