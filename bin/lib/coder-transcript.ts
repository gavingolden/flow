/**
 * Ordered tool-call evidence from a `/flow-coder` edit-applier subagent's
 * JSONL transcript: which docs it really Read (successfully, whole file), in
 * what order relative to its first edit and to flow's coordinator follow-up,
 * and whether its last write to the result artifact was refused.
 *
 * Caveats, both load-bearing:
 * - The transcript format (`type`, `message.content` blocks, `origin.kind`,
 *   `permissionDecision`, `promptId`) is an undocumented Claude Code internal.
 *   Unknown shapes degrade to "not recognised" (`recognized: false`), never a
 *   throw; callers fall back to the agent's self-report and name the skip.
 * - Bash edits are detected heuristically: a Bash call counts as an edit only
 *   when it names an edit-set file AND carries a write marker (`open(..,"w")`,
 *   `.write(`, `sed -i`, `tee`, a `>` redirect to that file...). A script that
 *   writes through a variable the command never names is missed.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { defaultProjectsRoot, findSubagentsDir } from "./session-discovery";

export type TranscriptEvidence = {
  recognized: boolean;
  reads: { path: string; afterEdit: boolean; afterFollowUp: boolean }[];
  artifactWriteRefused: boolean;
};

type Rec = Record<string, unknown>;
type Call = { idx: number; id: string; name: string; input: Rec; cwd: string };
type Result = { isError: boolean; rejected: boolean };

const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
const HEAD_BYTES = 1024 * 1024;
const EDIT_TOOLS = new Set(["Edit", "Write", "NotebookEdit"]);
const WRITE_MARKERS = [
  /open\([^)]*["'][wa][bt+]*["']/,
  /\.write_text\(/,
  /\.write\(/,
  /\bsed\s+(-\S*\s+)*-i/,
  /\bperl\s+(-\S*\s+)*-i/,
  /\btee\s/,
];

function rec(v: unknown): Rec | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Rec)
    : null;
}

function contentBlocks(entry: Rec): Rec[] {
  const content = rec(entry.message)?.content;
  return Array.isArray(content)
    ? content.map(rec).filter((b): b is Rec => b !== null)
    : [];
}

function resultText(entry: Rec, block: Rec): string {
  const parts: string[] = [];
  const c = block.content;
  if (typeof c === "string") parts.push(c);
  else if (Array.isArray(c)) {
    for (const p of c) {
      const t = rec(p)?.text;
      if (typeof t === "string") parts.push(t);
    }
  }
  if (typeof entry.toolUseResult === "string") parts.push(entry.toolUseResult);
  return parts.join("\n");
}

function isRejection(entry: Rec, block: Rec): boolean {
  const decisions = [
    rec(entry.permissionDecision),
    rec(rec(entry.toolUseResult)?.permissionDecision),
    rec(block.permissionDecision),
  ];
  if (decisions.some((d) => d?.decision === "reject")) return true;
  const text = resultText(entry, block);
  return (
    block.is_error === true && /permission/i.test(text) && /denied/i.test(text)
  );
}

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function artifactForms(artifactPath: string, cwd: string): string[] {
  const abs = path.resolve(artifactPath);
  const forms = [artifactPath];
  if (abs !== artifactPath) forms.push(abs);
  if (cwd) {
    const rel = path.relative(cwd, abs);
    if (rel && !rel.startsWith("..")) forms.push(rel, `./${rel}`);
  }
  return forms;
}

function targetsArtifact(c: Call, artifactPath: string): boolean {
  if (c.name === "Bash") {
    const cmd = typeof c.input.command === "string" ? c.input.command : "";
    return artifactForms(artifactPath, c.cwd).some((f) => cmd.includes(f));
  }
  const fp = c.input.file_path ?? c.input.notebook_path;
  if (typeof fp !== "string" || !EDIT_TOOLS.has(c.name)) return false;
  return (
    fp === artifactPath ||
    path.resolve(c.cwd || "/", fp) === path.resolve(artifactPath)
  );
}

function bashEdits(c: Call, editFiles: string[]): boolean {
  const cmd = typeof c.input.command === "string" ? c.input.command : "";
  return editFiles.some((f) => {
    if (!f || !cmd.includes(f)) return false;
    if (WRITE_MARKERS.some((m) => m.test(cmd))) return true;
    return new RegExp(`>>?\\s*["']?[^\\s"']*${esc(f)}`).test(cmd);
  });
}

export function readTranscriptEvidence(
  jsonl: string,
  artifactPath: string,
  opts: { editFiles?: string[] } = {},
): TranscriptEvidence {
  const editFiles = opts.editFiles ?? [];
  const calls: Call[] = [];
  const results = new Map<string, Result>();
  let firstPrompt: unknown;
  let seenFirst = false;
  let anyOrigin = false;
  let coordIdx = Infinity;
  let fallbackIdx = Infinity;

  const lines = jsonl.split("\n");
  for (let idx = 0; idx < lines.length; idx++) {
    if (!lines[idx]) continue;
    let entry: Rec | null;
    try {
      entry = rec(JSON.parse(lines[idx]));
    } catch {
      continue;
    }
    if (!entry) continue;
    if (!seenFirst) {
      seenFirst = true;
      firstPrompt = entry.promptId;
    }
    const cwd = typeof entry.cwd === "string" ? entry.cwd : "";
    if (entry.type === "user") {
      const origin = rec(entry.origin);
      if (origin) anyOrigin = true;
      let hasResult = false;
      for (const b of contentBlocks(entry)) {
        if (b.type !== "tool_result" || typeof b.tool_use_id !== "string")
          continue;
        hasResult = true;
        results.set(b.tool_use_id, {
          isError: b.is_error === true,
          rejected: isRejection(entry, b),
        });
      }
      if (hasResult) continue;
      if (origin?.kind === "coordinator" && coordIdx === Infinity)
        coordIdx = idx;
      if (
        fallbackIdx === Infinity &&
        entry.promptId !== undefined &&
        entry.promptId !== firstPrompt
      ) {
        fallbackIdx = idx;
      }
    } else if (entry.type === "assistant") {
      for (const b of contentBlocks(entry)) {
        if (b.type !== "tool_use") continue;
        if (typeof b.id !== "string" || typeof b.name !== "string") continue;
        calls.push({
          idx,
          id: b.id,
          name: b.name,
          input: rec(b.input) ?? {},
          cwd,
        });
      }
    }
  }
  const followIdx = anyOrigin ? coordIdx : fallbackIdx;

  const outcome = (c: Call) => results.get(c.id);
  const ok = (c: Call) => {
    const r = outcome(c);
    return r !== undefined && !r.isError && !r.rejected;
  };

  const editIdxs = calls
    .filter((c) => {
      if (!ok(c) || targetsArtifact(c, artifactPath)) return false;
      if (EDIT_TOOLS.has(c.name)) return true;
      return c.name === "Bash" && bashEdits(c, editFiles);
    })
    .map((c) => c.idx);
  const firstEdit = editIdxs.length > 0 ? Math.min(...editIdxs) : Infinity;

  const reads: TranscriptEvidence["reads"] = [];
  const seen = new Set<string>();
  for (const c of calls) {
    const p = c.input.file_path;
    if (c.name !== "Read" || typeof p !== "string" || !ok(c)) continue;
    if (c.input.offset !== undefined || c.input.limit !== undefined) continue;
    if (seen.has(p)) continue;
    seen.add(p);
    reads.push({
      path: p,
      afterEdit: c.idx > firstEdit,
      afterFollowUp: c.idx > followIdx,
    });
  }

  const artifactCalls = calls.filter((c) => targetsArtifact(c, artifactPath));
  const lastRejected = Math.max(
    -1,
    ...artifactCalls.filter((c) => outcome(c)?.rejected).map((c) => c.idx),
  );
  const laterWrite = artifactCalls.some(
    (c) => EDIT_TOOLS.has(c.name) && ok(c) && c.idx > lastRejected,
  );
  return {
    recognized: calls.length > 0,
    reads,
    artifactWriteRefused: lastRejected >= 0 && !laterWrite,
  };
}

/**
 * Unions transcripts (a safeguards re-spawn leaves several). A path is late
 * only if late in every transcript that read it. `artifactWriteRefused` comes
 * from the last list entry, so callers pass the list in start-time order.
 */
export function mergeEvidence(list: TranscriptEvidence[]): TranscriptEvidence {
  const byPath = new Map<string, TranscriptEvidence["reads"][number]>();
  for (const ev of list) {
    for (const r of ev.reads) {
      const prev = byPath.get(r.path);
      byPath.set(
        r.path,
        prev
          ? {
              path: r.path,
              afterEdit: prev.afterEdit && r.afterEdit,
              afterFollowUp: prev.afterFollowUp && r.afterFollowUp,
            }
          : r,
      );
    }
  }
  return {
    recognized: list.some((e) => e.recognized),
    reads: [...byPath.values()],
    artifactWriteRefused:
      list.length > 0 && list[list.length - 1].artifactWriteRefused,
  };
}

function firstEntry(file: string): Rec | null {
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const line = buf
      .toString("utf8", 0, n)
      .split("\n")
      .find((l) => l.trim());
    return line ? rec(JSON.parse(line)) : null;
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function messageText(entry: Rec): string {
  const content = rec(entry.message)?.content;
  if (typeof content === "string") return content;
  return contentBlocks(entry)
    .map((b) => (typeof b.text === "string" ? b.text : ""))
    .join("\n");
}

function listDirs(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

function scan(dirs: string[], artifactPath: string, notBeforeMs: number) {
  const hits: { file: string; ts: number }[] = [];
  for (const dir of dirs) {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/^agent-.*\.jsonl$/.test(name)) continue;
      const file = path.join(dir, name);
      try {
        if (fs.statSync(file).mtimeMs < notBeforeMs) continue;
      } catch {
        continue;
      }
      const first = firstEntry(file);
      const ts =
        typeof first?.timestamp === "string"
          ? Date.parse(first.timestamp)
          : NaN;
      if (!first || first.type !== "user" || !(ts >= notBeforeMs)) continue;
      if (messageText(first).includes(artifactPath)) hits.push({ file, ts });
    }
  }
  return hits;
}

/**
 * Finds the subagent transcripts of this coder run: the spawn prompt (first
 * user message) names `artifactPath` and the first entry is not older than
 * `notBeforeMs`. Tries the session's `subagents/` dir first; when the id is
 * unset or yields nothing (resumed pipeline), scans every project's sessions.
 */
export function findCoderTranscripts(
  artifactPath: string,
  notBeforeMs: number,
  opts: { sessionId?: string; projectsRoot?: string } = {},
): string[] {
  const root = opts.projectsRoot ?? defaultProjectsRoot();
  let hits: { file: string; ts: number }[] = [];
  const sessionDir = opts.sessionId
    ? findSubagentsDir(opts.sessionId, root)
    : null;
  if (sessionDir) hits = scan([sessionDir], artifactPath, notBeforeMs);
  if (hits.length === 0) {
    const dirs = listDirs(root)
      .flatMap(listDirs)
      .map((d) => path.join(d, "subagents"));
    hits = scan(dirs, artifactPath, notBeforeMs);
  }
  return hits.sort((a, b) => a.ts - b.ts).map((h) => h.file);
}

export type CollectedEvidence = {
  evidence: TranscriptEvidence | null;
  evidenceSkip: string | null;
  transcripts: string[];
};

/** Resolves transcripts (explicit or discovered), reads and merges them. */
export function collectEvidence(args: {
  artifactPath: string;
  transcripts: string[];
  notBeforeMs: number;
  editFiles?: string[];
  sessionId?: string;
  projectsRoot?: string;
}): CollectedEvidence {
  const files =
    args.transcripts.length > 0
      ? args.transcripts
      : findCoderTranscripts(args.artifactPath, args.notBeforeMs, args);
  const texts: { file: string; text: string }[] = [];
  for (const file of files) {
    try {
      if (fs.statSync(file).size > MAX_TRANSCRIPT_BYTES) continue;
      const text = fs.readFileSync(file, "utf8");
      if (text.trim()) texts.push({ file, text });
    } catch {
      continue;
    }
  }
  if (texts.length === 0) {
    return {
      evidence: null,
      evidenceSkip: "transcript-not-found",
      transcripts: [],
    };
  }
  const transcripts = texts.map((t) => t.file);
  const merged = mergeEvidence(
    texts.map((t) =>
      readTranscriptEvidence(t.text, args.artifactPath, {
        editFiles: args.editFiles,
      }),
    ),
  );
  if (!merged.recognized) {
    return {
      evidence: null,
      evidenceSkip: "transcript-unrecognized",
      transcripts,
    };
  }
  return { evidence: merged, evidenceSkip: null, transcripts };
}
