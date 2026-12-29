#!/usr/bin/env bun
/**
 * Fire a macOS notification when the supervisor reaches a terminal end
 * state (MERGED / gated / NEEDS HUMAN), or when a pipeline or the epic
 * sequencer pauses for the owner without ending (`waiting`).
 *
 * Carries forward the legacy `src/util/notify.ts` behaviour from old
 * PR 17 into the tmux supervisor design (PR 10):
 *
 * - Opt-in via `FLOW_NOTIFY=1`. Anything else (unset, "0", "true", …)
 *   is a no-op so a default install never spams the user.
 * - darwin-only. Other platforms exit 0 silently — the supervisor must
 *   never have its end-state path broken by a notifier failure on a
 *   non-mac host.
 * - Backend: `terminal-notifier` preferred (supports `-open` for
 *   click-through to the PR), `osascript display notification` fallback
 *   (always present on darwin).
 * - Detached + fire-and-forget. Spawn errors are swallowed; the helper
 *   returns 0 even if the notification never appears.
 *
 * Usage:
 *   flow-notify --status <merged|gated|needs-human|waiting|review-skipped>
 *               [--slug <slug>] [--reason <text>] [--url <url>] [--tag <tag>]
 *
 * `--reason` is the TLDR sentence at every call site — the pause/terminal
 * block's one-sentence, user-visible outcome — not the first validation
 * item or a raw escalation tag. The escalation reason *tag* (e.g.
 * `verify-exhausted`) travels separately via `--tag`, folded into the
 * subtitle (`<slug> · <tag>`) and also the source of the notification's
 * action: a needs-human message reads `Next: <headline> — <TLDR>`, where the
 * headline is the first line of that tag's `NEXT_ACTION_BY_REASON` recipe
 * (`nextActionHeadline`, `<slug>` / `<pr>` filled in from `--slug` /
 * `--url`). A gated message leads with `GATED_NEXT_ACTION`; a merged message
 * stays the bare TLDR. A waiting message reads `Next: answer in window <slug>
 * — <TLDR>`, where `--slug` names the window to answer in (the epic sequencer
 * passes it explicitly: its window has no `TMUX_PANE`). The whole message is capped at 180 chars, so only the
 * TLDR tail is ever cut.
 *
 * `--slug` is optional: when omitted, the helper auto-resolves the
 * supervisor's slug from `$FLOW_SLUG`.
 * Null result is silently OK — the notification's subtitle just stays
 * empty rather than failing the helper.
 *
 * Exit codes:
 *   0 — notification dispatched, suppressed (no opt-in / non-darwin),
 *       or backend spawn already kicked off (we don't wait).
 *   2 — argument parsing error. (Notification failures are never an
 *       exit-2 — they exit 0 to keep the supervisor's terminal path
 *       clean.)
 */

import { spawn } from "node:child_process";
import {
  extractPrNumber,
  nextActionHeadline,
  parseReason,
} from "./flow-gate-summary";
import { resolveSlugAmbient } from "./lib/session-identity";
import { readState } from "./lib/state";
import { hasUnpushedCommit } from "./lib/unpushed-commit";

const VALID_STATUSES = new Set([
  "merged",
  "gated",
  "needs-human",
  "waiting",
  "review-skipped",
]);
const MESSAGE_MAX_CHARS = 180;
const SUBTITLE_DETAIL_MAX_CHARS = 40;

// Terminal counterpart: renderGated's `NEXT ACTION:` row in bin/flow-gate-summary.ts.
export const GATED_NEXT_ACTION =
  "Validate the open Test Steps on the PR, then merge it";

type Args = {
  status: string;
  slug?: string;
  reason?: string;
  url?: string;
  tag?: string;
};

export function parseArgs(argv: string[]): Args | { error: string } {
  const out: Partial<Args> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      return { error: `${flag} requires a value` };
    }
    switch (flag) {
      case "--status":
        out.status = value;
        break;
      case "--slug":
        out.slug = value;
        break;
      case "--reason":
        out.reason = value;
        break;
      case "--url":
        out.url = value;
        break;
      case "--tag":
        out.tag = value;
        break;
      default:
        return { error: `unknown flag: ${flag}` };
    }
    i++;
  }
  if (!out.status) {
    return { error: "--status is required" };
  }
  if (!VALID_STATUSES.has(out.status)) {
    return {
      error: `--status must be one of ${[...VALID_STATUSES].join(", ")}, got '${out.status}'`,
    };
  }
  return out as Args;
}

export type Payload = { title: string; subtitle: string; message: string };

export function buildPayload(args: Args, unpushedFix?: boolean): Payload {
  const title =
    args.status === "review-skipped"
      ? "flow: outside review"
      : `flow: ${args.status}`;
  const slug = args.slug ?? "";
  const tag =
    args.status === "needs-human"
      ? needsHumanLabel(args.tag)
      : args.tag?.trim();
  const subtitle = tag ? (slug.length > 0 ? `${slug} · ${tag}` : tag) : slug;
  const reason = args.reason?.trim();
  const action = notificationAction(args, slug, unpushedFix);
  const tldr = reason && reason.length > 0 ? reason : "";
  const message = action
    ? collapseAndTruncate(`Next: ${action}${tldr ? ` — ${tldr}` : ""}`)
    : tldr
      ? collapseAndTruncate(tldr)
      : "(no reason)";
  return { title, subtitle, message };
}

// A needs-human subtitle names the class the reason resolves to, plus a short
// detail, so a long stderr paste never fills the notification.
function needsHumanLabel(rawTag: string | undefined): string {
  const { cls, detail } = parseReason(rawTag);
  if (!detail) return cls;
  const shown =
    detail.length > SUBTITLE_DETAIL_MAX_CHARS
      ? `${detail.slice(0, SUBTITLE_DETAIL_MAX_CHARS)}…`
      : detail;
  return `${cls}: ${shown}`;
}

function notificationAction(
  args: Args,
  slug: string,
  unpushedFix?: boolean,
): string {
  if (args.status === "gated") return GATED_NEXT_ACTION;
  if (args.status === "waiting") {
    return slug.length > 0
      ? `answer in window ${slug}`
      : "answer in the flow window";
  }
  if (args.status !== "needs-human") return "";
  let action = nextActionHeadline(args.tag?.trim(), unpushedFix);
  if (slug.length > 0) action = action.replaceAll("<slug>", slug);
  const pr = args.url ? extractPrNumber(args.url) : null;
  if (pr) action = action.replaceAll("<pr>", pr);
  return action;
}

function collapseAndTruncate(s: string): string {
  const collapsed = s.replace(/[\r\n]+/g, " ").trim();
  if (collapsed.length <= MESSAGE_MAX_CHARS) return collapsed;
  return `${collapsed.slice(0, MESSAGE_MAX_CHARS)}…`;
}

// Order matters: escape backslash first so a later `"` → `\"` rewrite
// doesn't get its inserted backslash double-escaped.
export function escapeForAppleScript(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n]+/g, " ");
}

export function buildOsascriptScript(payload: Payload): string {
  const subtitleClause =
    payload.subtitle.length > 0
      ? ` subtitle "${escapeForAppleScript(payload.subtitle)}"`
      : "";
  return (
    `display notification "${escapeForAppleScript(payload.message)}" ` +
    `with title "${escapeForAppleScript(payload.title)}"` +
    subtitleClause
  );
}

export function buildTerminalNotifierArgs(
  payload: Payload,
  url: string | undefined,
): string[] {
  const argv = ["-title", payload.title];
  if (payload.subtitle.length > 0) {
    argv.push("-subtitle", payload.subtitle);
  }
  argv.push("-message", payload.message);
  if (url && url.length > 0) {
    argv.push("-open", url);
  }
  return argv;
}

export type Deps = {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  hasTerminalNotifier: () => boolean;
  spawnDetached: (cmd: string, args: readonly string[]) => void;
  /**
   * Slug fallback when `--slug` is omitted. Defaults to
   * `resolveSlugAmbient()` so the supervisor's terminal-state
   * notifications get the right window subtitle even when its
   * per-Bash-call shell loses any `SLUG=…` it sets.
   */
  resolveSlug: () => string | null;
  /** Whether this pipeline's branch holds a commit its remote lacks. */
  hasUnpushedFix: (slug: string) => boolean;
};

export type DispatchResult =
  | { dispatched: false; reason: "no-opt-in" | "non-darwin" }
  | {
      dispatched: true;
      backend: "terminal-notifier" | "osascript";
      argv: string[];
    };

export function dispatch(args: Args, deps: Deps): DispatchResult {
  if (deps.env.FLOW_NOTIFY !== "1") {
    return { dispatched: false, reason: "no-opt-in" };
  }
  if (deps.platform !== "darwin") {
    return { dispatched: false, reason: "non-darwin" };
  }
  // Backfill the slug from the pane when --slug was omitted. A null
  // result is fine — the helper is fire-and-forget by design and the
  // subtitle just stays empty.
  const resolved =
    args.slug !== undefined
      ? args
      : { ...args, slug: deps.resolveSlug() ?? undefined };
  const unpushedFix =
    resolved.status === "needs-human" &&
    resolved.slug !== undefined &&
    parseReason(resolved.tag).cls === "ci-fix-exhausted" &&
    deps.hasUnpushedFix(resolved.slug);
  const payload = buildPayload(resolved, unpushedFix);
  if (deps.hasTerminalNotifier()) {
    const argv = buildTerminalNotifierArgs(payload, resolved.url);
    deps.spawnDetached("terminal-notifier", argv);
    return { dispatched: true, backend: "terminal-notifier", argv };
  }
  const argv = ["-e", buildOsascriptScript(payload)];
  deps.spawnDetached("osascript", argv);
  return { dispatched: true, backend: "osascript", argv };
}

function defaultHasTerminalNotifier(): boolean {
  // `which` exits 0 with a path on hit, non-zero on miss. We don't read
  // the path — only the exit code matters.
  const result = Bun.spawnSync(["which", "terminal-notifier"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  return result.exitCode === 0;
}

function defaultSpawnDetached(cmd: string, args: readonly string[]): void {
  // Detached fire-and-forget: an unhandled spawn error otherwise emits
  // `error` on the child and crashes the supervisor's Bash tool call.
  // Swallow it — a missing notifier banner must never break a terminal
  // print.
  const child = spawn(cmd, [...args], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

export function run(argv: string[], deps?: Partial<Deps>): number {
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    console.error(`flow-notify: ${parsed.error}`);
    console.error(
      "usage: flow-notify --status <merged|gated|needs-human|waiting|review-skipped> [--slug <slug>] [--reason <text>] [--url <url>] [--tag <tag>]",
    );
    return 2;
  }
  const resolved: Deps = {
    platform: deps?.platform ?? process.platform,
    env: deps?.env ?? process.env,
    hasTerminalNotifier:
      deps?.hasTerminalNotifier ?? defaultHasTerminalNotifier,
    spawnDetached: deps?.spawnDetached ?? defaultSpawnDetached,
    resolveSlug: deps?.resolveSlug ?? (() => resolveSlugAmbient()),
    hasUnpushedFix:
      deps?.hasUnpushedFix ??
      ((slug) => hasUnpushedCommit(readState(slug)?.worktree)),
  };
  dispatch(parsed, resolved);
  return 0;
}

if (import.meta.main) {
  process.exit(run(process.argv.slice(2)));
}
