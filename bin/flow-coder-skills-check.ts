#!/usr/bin/env bun
/**
 * Deterministic final-report check for the `/flow-coder` wrapper: works out
 * which of the paths the edit-set entries were required to read (per-entry
 * `skill_docs`, plus the planned guidance `--plan` computes: design, copy,
 * metrics and system-design paths) the code agent really read, and whether before or
 * after its first edit / flow's follow-up, and emits one small JSON verdict.
 *
 * Evidence: the agent's own subagent transcript (found from the artifact path
 * and the edit-set file's mtime, or given with `--transcript`). Without a
 * usable transcript it falls back to the agent's self-reported `skills_read` /
 * `skills_read_late` and names why in `evidenceSkip`.
 *
 * Usage:
 *   flow-coder-skills-check --artifact <path> (--edit-set-file <path> | --edit-set <json>) [--plan <path|none|auto>] [--transcript <path>]...
 *
 * `--plan auto` reads `<worktree>/.flow-tmp/plan.md` (worktree derived from
 * `--edit-set-file`) and behaves as `none`, with a stderr note, when plan.md
 * is absent, the edit-set is inline, or it is not under `.flow-tmp`.
 *
 * Prints one JSON line (a `SkillsCheck`) on stdout and exits 0. The wrapper
 * sends at most one continuation when `needsContinuation` is true; step 5 of
 * `/flow-new-feature` registers `untrackedTitle` / `untrackedBody` after every
 * coder run: a design gap that survives it, or an unreadable transcript.
 *
 * Parsing is tolerant: `validateCoderResult` has no production caller, so a
 * missing or malformed `skills_read` / `skills_read_late` / `skill_docs`
 * counts as empty rather than an error.
 *
 * Exit codes: 0 verdict printed, 2 bad args or an unreadable/unparseable
 * artifact or edit-set (the edit-set must be a JSON array).
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isUiFile } from "./flow-ui-validate";
import {
  computeGuidance,
  resolveViaModuleStatus,
  type Resolve,
} from "./lib/coder-guidance";
import {
  collectEvidence,
  type TranscriptEvidence,
} from "./lib/coder-transcript";

export const DESIGN_GAP_TITLE =
  "UI edits skipped required design guidance — layout, spacing and keyboard access were not checked against it";
export const DESIGN_LATE_TITLE =
  "UI edits were checked against design guidance only after they were made — layout, spacing and keyboard access";
export const UNSUPPLIED_TITLE_PREFIX =
  "Planned guidance never reached the coding agent — ";
export const SKIPPED_TITLE_PREFIX = "Coding agent skipped required ";
export const EVIDENCE_UNREADABLE_TITLE =
  "Couldn't verify the coding agent read its guidance (took its word instead) — Claude Code's log format may have changed";

const TAILWIND_CLAUSE = "Tailwind/shadcn component conventions";
const GAP_PREFIX = "UI edits skipped required design guidance — ";
const GAP_SUFFIX = " not checked against it";
const LATE_PREFIX =
  "UI edits were checked against design guidance only after they were made — ";
const SINGULAR_CLAUSES = new Set([
  "layout",
  "keyboard and screen-reader access",
]);

function gapClause(p: string): string {
  switch (path.basename(p)) {
    case "layout.md":
      return "layout";
    case "visual-design.md":
      return "spacing and visual hierarchy";
    case "accessibility.md":
      return "keyboard and screen-reader access";
    default:
      return "general UI rules";
  }
}

function clauseList(paths: string[]): string[] {
  return [...new Set(paths.map(gapClause))];
}

function joinClauses(clauses: string[]): string {
  return clauses.length > 1
    ? `${clauses.slice(0, -1).join(", ")} and ${clauses[clauses.length - 1]}`
    : clauses[0];
}

function gapTitle(missingDesign: string[]): string {
  const clauses = clauseList(missingDesign);
  if (clauses.length >= 4) return DESIGN_GAP_TITLE;
  const verb =
    clauses.length === 1 && SINGULAR_CLAUSES.has(clauses[0]) ? "was" : "were";
  return `${GAP_PREFIX}${joinClauses(clauses)} ${verb}${GAP_SUFFIX}`;
}

function lateTitle(lateDesign: string[]): string {
  const clauses = clauseList(lateDesign);
  if (clauses.length >= 4) return DESIGN_LATE_TITLE;
  return `${LATE_PREFIX}${joinClauses(clauses)}`;
}

function isDesignDoc(p: string): boolean {
  return p.split(path.sep).join("/").includes("/flow-ui-ux/");
}

const GUIDANCE_CLAUSES = ["copy", "metrics", "system design", TAILWIND_CLAUSE];

function unsuppliedClause(p: string): string | null {
  const n = p.split(path.sep).join("/");
  if (n.includes("/flow-metrics/") || n.endsWith("/.flow/metrics.md")) {
    return "metrics";
  }
  if (n.includes("/flow-system-design/")) return "system design";
  if (n.includes("/flow-ux-copy/")) return "copy";
  if (n.includes("/flow-tailwind-shadcn/")) return TAILWIND_CLAUSE;
  return null;
}

function anchorPath(p: string): string {
  const home = os.homedir();
  return p === home || p.startsWith(`${home}${path.sep}`)
    ? `~${p.slice(home.length)}`
    : p;
}

export type SkillsCheck = {
  required: string[];
  read: string[];
  missing: string[];
  late: string[];
  needsContinuation: boolean;
  missingDesign: string[];
  /** Computed guidance paths the edit-set never carried (the helper was skipped). */
  unsupplied: string[];
  untrackedTitle: string | null;
  untrackedBody: string | null;
  evidence: "transcript" | "self-report";
  evidenceSkip: string | null;
  /** Required paths the agent's record claims but its transcript never Read. */
  unverified: string[];
  /** null without transcript evidence. */
  artifactWriteRefused: boolean | null;
};

const USAGE =
  "usage: flow-coder-skills-check --artifact <path> (--edit-set-file <path> | --edit-set <json>) [--plan <path|none|auto>] [--transcript <path>]...";

function strings(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.length > 0);
}

function realOrNormalized(p: string): string {
  const n = path.normalize(p);
  try {
    return fs.realpathSync(n);
  } catch {
    return n;
  }
}

function dedupe(paths: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    const k = path.normalize(p);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  return out;
}

function matcher(paths: string[]): (p: string) => boolean {
  const norm = new Set(paths.map((p) => path.normalize(p)));
  const real = new Set(paths.map(realOrNormalized));
  return (p) => norm.has(path.normalize(p)) || real.has(realOrNormalized(p));
}

function shortLabel(p: string): string {
  return path.join(path.basename(path.dirname(p)), path.basename(p));
}

const shortForm = (title: string, detail: string, anchor: string) =>
  `**Short form:** [V:2|C:Small|R:Low] ${title} — ${detail} [anchor: ${anchorPath(anchor)}]`;

export function checkSkillsRead(
  artifact: unknown,
  editSet: unknown,
  planned: Record<string, string[]> | null,
  opts: {
    evidence?: TranscriptEvidence | null;
    evidenceSkip?: string | null;
    transcripts?: string[];
  } = {},
): SkillsCheck {
  const art =
    typeof artifact === "object" && artifact !== null
      ? (artifact as Record<string, unknown>)
      : {};
  const entries = (Array.isArray(editSet) ? editSet : []).filter(
    (e): e is Record<string, unknown> => typeof e === "object" && e !== null,
  );

  const suppliedFor = (e: Record<string, unknown>) => strings(e.skill_docs);
  const plannedFor = (e: Record<string, unknown>) =>
    planned && typeof e.file === "string" ? (planned[e.file] ?? []) : [];
  const uiEntries = entries.filter(
    (e) => typeof e.file === "string" && isUiFile(e.file),
  );
  const designRequired = dedupe(
    uiEntries.flatMap((e) =>
      [...suppliedFor(e), ...plannedFor(e)].filter(isDesignDoc),
    ),
  );
  const unsupplied = dedupe(
    entries.flatMap((e) => {
      const have = matcher(suppliedFor(e));
      return plannedFor(e).filter((p) => !have(p));
    }),
  );
  const required = dedupe([
    ...entries.flatMap((e) => [...suppliedFor(e), ...plannedFor(e)]),
    ...designRequired,
  ]);

  const claimed = strings(art.skills_read);
  const ev = opts.evidence ?? null;
  let read = claimed;
  let missing: string[];
  let late: string[];
  let unverified: string[] = [];
  if (ev) {
    read = ev.reads.map((r) => r.path);
    const isRead = matcher(read);
    missing = required.filter((p) => !isRead(p));
    late = required.filter((p) => {
      const same = matcher([p]);
      const rs = ev.reads.filter((r) => same(r.path));
      return rs.length > 0 && rs.every((r) => r.afterEdit || r.afterFollowUp);
    });
    const isClaimed = matcher(claimed);
    unverified = missing.filter((p) => isClaimed(p));
  } else {
    const isRead = matcher(claimed);
    const isLate = matcher(strings(art.skills_read_late));
    missing = required.filter((p) => !isRead(p));
    late = required.filter((p) => isLate(p));
  }
  const isMissing = matcher(missing);
  const missingDesign = designRequired.filter((p) => isMissing(p));
  const isLateP = matcher(late);
  const lateDesign = designRequired.filter((p) => isLateP(p));

  const isUnsupplied = matcher(unsupplied);
  const unreadSupplied = required.filter(
    (p) => isMissing(p) && !isUnsupplied(p),
  );
  const clausesOf = (paths: string[]) =>
    GUIDANCE_CLAUSES.filter((c) =>
      paths.some((p) => unsuppliedClause(p) === c),
    );
  const filesFor = (pool: string[]) => {
    const inPool = matcher(pool);
    return entries
      .filter((e) =>
        [...suppliedFor(e), ...plannedFor(e)].some((p) => inPool(p)),
      )
      .map((e) => String(e.file));
  };
  const gaps: { title: string; detail: string; anchor: string }[] = [];
  if (missingDesign.length > 0) {
    gaps.push({
      title: gapTitle(missingDesign),
      detail: [
        `skipped: ${missingDesign.map(shortLabel).join(", ")}`,
        ...(lateDesign.length > 0
          ? [`read late: ${lateDesign.map(shortLabel).join(", ")}`]
          : []),
      ].join("; "),
      anchor: missingDesign[0],
    });
  } else if (lateDesign.length > 0) {
    gaps.push({
      title: lateTitle(lateDesign),
      detail: `read late: ${lateDesign.map(shortLabel).join(", ")}`,
      anchor: lateDesign[0],
    });
  }
  const guidanceGaps: [string, string, string[]][] = [
    [
      UNSUPPLIED_TITLE_PREFIX,
      "edited without it",
      unsupplied.filter((p) => unsuppliedClause(p) !== null),
    ],
    [
      SKIPPED_TITLE_PREFIX,
      "edited without reading it",
      unreadSupplied.filter((p) => unsuppliedClause(p) !== null),
    ],
  ];
  for (const [prefix, verb, pool] of guidanceGaps) {
    const clauses = clausesOf(pool);
    if (clauses.length === 0) continue;
    const kinds = joinClauses(clauses);
    const docs = pool.filter((p) =>
      clauses.includes(unsuppliedClause(p) ?? ""),
    );
    gaps.push({
      title:
        prefix === UNSUPPLIED_TITLE_PREFIX
          ? `${prefix}${kinds}`
          : `${prefix}${kinds} guidance`,
      detail: `${verb}: ${filesFor(docs).join(", ")}; review those files against ${[...new Set(docs)].map(shortLabel).join(", ")} before merge, or re-run the implement step`,
      anchor: docs[0],
    });
  }
  if (opts.evidenceSkip === "transcript-unrecognized") {
    const log = opts.transcripts?.[0] ?? "~/.claude/projects";
    gaps.push({
      title: EVIDENCE_UNREADABLE_TITLE,
      detail: `log: ${shortLabel(log)}`,
      anchor: log,
    });
  }
  const title = gaps.length > 0 ? gaps.map((g) => g.title).join("; ") : null;
  const body =
    gaps.length > 0
      ? shortForm(
          title as string,
          gaps.map((g) => g.detail).join("; "),
          gaps[0].anchor,
        )
      : null;
  return {
    required,
    read,
    missing,
    late,
    needsContinuation: missing.length > 0 || late.length > 0,
    missingDesign,
    unsupplied,
    untrackedTitle: title,
    untrackedBody: body,
    evidence: ev ? "transcript" : "self-report",
    evidenceSkip: ev ? null : (opts.evidenceSkip ?? null),
    unverified,
    artifactWriteRefused: ev ? ev.artifactWriteRefused : null,
  };
}

type Args = {
  artifact?: string;
  editSetFile?: string;
  editSet?: string;
  plan?: string;
  transcripts: string[];
};

function parseArgs(argv: string[]): Args | string {
  const args: Args = { transcripts: [] };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (
      flag !== "--artifact" &&
      flag !== "--edit-set-file" &&
      flag !== "--edit-set" &&
      flag !== "--plan" &&
      flag !== "--transcript"
    ) {
      return `unknown argument '${flag}'`;
    }
    if (value === undefined) return `${flag} needs a value`;
    if (value.trim() === "")
      return flag === "--plan"
        ? "--plan needs a non-empty value: a path, none, or auto"
        : `${flag} needs a non-empty value`;
    i++;
    if (flag === "--plan") args.plan = value;
    else if (flag === "--transcript") args.transcripts.push(value);
    else if (flag === "--artifact") args.artifact = value;
    else if (flag === "--edit-set-file") args.editSetFile = value;
    else args.editSet = value;
  }
  if (!args.artifact) return "--artifact is required";
  if ((args.editSetFile === undefined) === (args.editSet === undefined)) {
    return "exactly one of --edit-set-file or --edit-set is required";
  }
  return args;
}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${label} is not valid JSON: ${(e as Error).message}`);
  }
}

function worktreeOf(editSetFile: string | undefined): string | null {
  if (!editSetFile) return null;
  const dir = path.dirname(path.resolve(editSetFile));
  return path.basename(dir) === ".flow-tmp" ? path.dirname(dir) : null;
}

function metricsDocFor(editSetFile: string | undefined): string | null {
  const wt = worktreeOf(editSetFile);
  if (!wt) return null;
  const doc = path.join(wt, ".flow", "metrics.md");
  return fs.existsSync(doc) ? doc : null;
}

function planPathFor(
  plan: string,
  editSetFile: string | undefined,
  note: (s: string) => void,
): string | null {
  if (plan === "none") return null;
  if (plan !== "auto") return plan;
  const wt = worktreeOf(editSetFile);
  let reason: string;
  if (wt) {
    const planPath = path.join(wt, ".flow-tmp", "plan.md");
    if (fs.existsSync(planPath)) return planPath;
    reason = `no plan at ${planPath}`;
  } else if (!editSetFile) {
    reason = "no --edit-set-file to locate the worktree";
  } else {
    reason = "edit-set is not under a .flow-tmp directory";
  }
  note(
    `flow-coder-skills-check: --plan auto: ${reason}; checking as --plan none (no plan-gated guidance)`,
  );
  return null;
}

export function run(
  argv: string[],
  io: { stdout: (s: string) => void; stderr: (s: string) => void } = {
    stdout: (s) => console.log(s),
    stderr: (s) => console.error(s),
  },
  opts: { projectsRoot?: string; resolve?: Resolve } = {},
): number {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    io.stderr(`flow-coder-skills-check: ${args}\n${USAGE}`);
    return 2;
  }
  try {
    const artifact = parseJson(
      fs.readFileSync(args.artifact as string, "utf8"),
      `artifact ${args.artifact}`,
    );
    const editSetText =
      args.editSet ?? fs.readFileSync(args.editSetFile as string, "utf8");
    const editSet = parseJson(editSetText, "edit-set");
    if (!Array.isArray(editSet))
      throw new Error("edit-set must be a JSON array");
    const collected = collectEvidence({
      artifactPath: args.artifact as string,
      transcripts: args.transcripts,
      notBeforeMs: args.editSetFile
        ? fs.statSync(args.editSetFile).mtimeMs
        : Date.now() - 60 * 60 * 1000,
      editFiles: editSet.flatMap((e) =>
        typeof e?.file === "string" ? [e.file] : [],
      ),
      sessionId: process.env.CLAUDE_CODE_SESSION_ID || undefined,
      projectsRoot: opts.projectsRoot,
    });
    let planned: Record<string, string[]> | null = null;
    if (args.plan !== undefined) {
      const planPath = planPathFor(args.plan, args.editSetFile, io.stderr);
      const planText = planPath ? fs.readFileSync(planPath, "utf8") : null;
      planned = computeGuidance({
        planText,
        files: editSet.flatMap((e) =>
          typeof e?.file === "string" ? [e.file as string] : [],
        ),
        resolve: opts.resolve ?? resolveViaModuleStatus,
        metricsDoc: metricsDocFor(args.editSetFile),
      }).guidance;
    }
    io.stdout(
      JSON.stringify(checkSkillsRead(artifact, editSet, planned, collected)),
    );
    return 0;
  } catch (e) {
    io.stderr(`flow-coder-skills-check: ${(e as Error).message}`);
    return 2;
  }
}

if (import.meta.main) {
  process.exit(run(process.argv.slice(2)));
}
