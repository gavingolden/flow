/**
 * Classifies `claude plugin validate --strict --json` output. Claude Code
 * 2.1.337 added a strict warning that claude.ai refuses a plugin with files
 * in its `bin/` folder. flow ships plugins only via local install, where
 * `bin/` is load-bearing (appended to PATH), so that one warning is
 * tolerated; every other error or warning still fails. `directory.findings`
 * are ignored: the CLI says they do not change the result without
 * `--profile directory`.
 */

export const CLAUDE_AI_BIN_WARNING_PREFIX =
  "claude.ai refuses a plugin with files in its bin/ folder";

export type ValidateFinding = { path: string; message: string };

export type StrictValidateVerdict =
  | { ok: true; tolerated: ValidateFinding[] }
  | { ok: false; kind: "findings" | "inconclusive"; detail: string };

const MAX_MESSAGE_CHARS = 200;

function findingsOf(section: unknown, key: string): ValidateFinding[] {
  if (typeof section !== "object" || section === null) return [];
  const list = (section as Record<string, unknown>)[key];
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const { path, message } = item as Record<string, unknown>;
    return [{ path: String(path ?? ""), message: String(message ?? "") }];
  });
}

function collect(report: Record<string, unknown>, key: string) {
  const contents = Array.isArray(report.contents) ? report.contents : [];
  return [
    ...findingsOf(report.manifest, key),
    ...contents.flatMap((c) => findingsOf(c, key)),
  ];
}

export function classifyStrictValidate(run: {
  stdout: string;
  exitCode: number;
}): StrictValidateVerdict {
  if (run.exitCode === 0) return { ok: true, tolerated: [] };
  const prefix = `exited ${run.exitCode}`;

  let report: unknown;
  try {
    report = JSON.parse(run.stdout);
  } catch (err) {
    return unparseable(prefix, err instanceof Error ? err.message : err);
  }
  if (typeof report !== "object" || report === null || Array.isArray(report)) {
    return unparseable(prefix, "not a JSON object");
  }

  const obj = report as Record<string, unknown>;
  const errors = collect(obj, "errors");
  const warnings = collect(obj, "warnings");
  const isTolerated = (f: ValidateFinding) =>
    f.path === "bin" && f.message.startsWith(CLAUDE_AI_BIN_WARNING_PREFIX);
  const tolerated = warnings.filter(isTolerated);

  const offending = [
    ...errors.map((f) => ({ kind: "error", f })),
    ...warnings
      .filter((f) => !isTolerated(f))
      .map((f) => ({ kind: "warning", f })),
  ];
  if (offending.length > 0) {
    const detail = offending
      .map(
        ({ kind, f }) =>
          `${kind} ${f.path}: ${f.message.slice(0, MAX_MESSAGE_CHARS)}`,
      )
      .join("; ");
    return { ok: false, kind: "findings", detail: `${prefix}: ${detail}` };
  }
  if (tolerated.length === 0) {
    return {
      ok: false,
      kind: "inconclusive",
      detail: `${prefix}: --json report names no error or warning to explain the failure`,
    };
  }
  return { ok: true, tolerated };
}

function unparseable(prefix: string, err: unknown): StrictValidateVerdict {
  return {
    ok: false,
    kind: "inconclusive",
    detail: `${prefix}: could not parse --json report (${String(err)}) — a Claude Code older than 2.1.337 may lack \`plugin validate --json\`; upgrade Claude Code`,
  };
}
