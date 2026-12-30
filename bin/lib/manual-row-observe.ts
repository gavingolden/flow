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

// The whole title has to be the one workflow: any other word, a second command,
// inputs or a `--repo` leaves it unmatched.
const REF = String.raw`(?:\s+(?:--ref|-r)(?:\s+|=)["']?([^\s"',;&|()]+)["']?)?`;
// No `i` flag: `-r` is `--ref`, `-R` is another repository.
const RUN_COMMAND = new RegExp(
  String.raw`^(?:[Rr]un\s+)?gh workflow run\s+(?:"([^"]+)"|'([^']+)'|([^-\s"',;&|()][^\s"',;&|()]*))${REF}$`,
);
const NAMED_WORKFLOW = new RegExp(
  String.raw`^[Rr]un\s+(?:the\s+)?["“]([^"”]+)["”]\s+workflow${REF}$`,
);

/** The title without the markup and bucket label a message puts around it. */
function bare(command: string): string {
  return command
    .replace(/`|\*\*/g, "")
    .trim()
    .replace(/^(?:after merge|whenever)[:,]\s*/i, "")
    .replace(/[\s.:!]+$/, "");
}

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
  const command = bare(splitFollowup(item.title).command);
  const run = RUN_COMMAND.exec(command);
  const match = run ?? NAMED_WORKFLOW.exec(command);
  if (!match) return null;
  const [workflow, ref] = run
    ? [run[1] ?? run[2] ?? run[3], run[4]]
    : [match[1], match[2]];
  return ref ? { workflow, ref } : { workflow };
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
  const items = state.untracked ?? [];
  const eligible = items.filter((item) => workflowAction(item));
  // The starting row moves each minute, so rows past the call budget get a
  // turn without a saved cursor.
  const start = eligible.length
    ? Math.floor(Date.parse(now()) / 60_000) % eligible.length
    : 0;
  const lookups = new Map<string, string | null>();
  const done = new Map<number, { item: UntrackedItem; row: ClosedRow }>();
  let calls = 0;
  for (const item of [...eligible.slice(start), ...eligible.slice(0, start)]) {
    const action = workflowAction(item) as NonNullable<
      ReturnType<typeof workflowAction>
    >;
    try {
      const branch =
        action.ref ?? (deps.defaultBranch ?? defaultBranchFromGit)(state.repo);
      if (!branch) continue;
      const key = `${action.workflow}\0${branch}`;
      if (!lookups.has(key)) {
        if (calls >= MAX_CALLS) continue;
        calls++;
        lookups.set(key, null);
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
        if (result.exitCode === 0) lookups.set(key, result.stdout);
      }
      const stdout = lookups.get(key);
      if (!stdout) continue;
      const run = successfulRun(stdout, branch, item.at);
      if (!run) continue;
      const { reason } = splitFollowup(item.title);
      done.set(item.id, {
        item: { ...item, doneAt: now(), doneBy: run.url },
        row: {
          id: item.id,
          evidence: `the workflow ran successfully on ${run.createdAt.slice(0, 10)} (${run.url})${reason ? `. It also said: ${reason}` : ""}`,
        },
      });
    } catch {
      continue;
    }
  }
  const closed = items.flatMap((item) => done.get(item.id)?.row ?? []);
  const untracked = items.map((item) => done.get(item.id)?.item ?? item);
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
    now?: () => string;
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
