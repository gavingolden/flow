#!/usr/bin/env bun
/**
 * `flow-safeguards` — helpers for the bounded safeguards-stop retry.
 *
 * Usage:
 *   flow-safeguards compact (--out-dir <dir> | --in-place) [--force] [--no-marker] <paths...>
 *     (--no-marker: --in-place without prettier-ignore lines, for diffs)
 *   flow-safeguards parse --text-file <p>
 *   flow-safeguards agent-lost --site <coder|consolidator|lens:<l>> --text-file <p> --log <p>
 *     [--no-retry | --retry-not-run] [--shape <s>] [--head-sha <sha>]
 *     [--dropped-guidance <p>]... [--padded-file <p>]...
 *     (--head-sha is required for a lens site)
 *   flow-safeguards agent-recovered --site <s> --log <p>
 *     [--dropped-guidance <p>]... [--padded-file <p>]...
 *   flow-safeguards record --log <p> --json '<RetryRecord>'   (proactive-collapse only)
 *   flow-safeguards retry-set --edit-set <p> --partial-result <p> --out <p>
 *   flow-safeguards retry-set --merge --first <p> --second <p> --out <p>
 *   flow-safeguards lens-retry-plan --lens <l> --out-dir <dir> [--agy-available] <inputs...>
 *   flow-safeguards map-paths --copies <json-file> <files...>
 *   flow-safeguards note --log <p>
 *   flow-safeguards decision-items --body-file <p> [--skips <files...>]
 *
 * Write targets (compact --in-place/--out-dir, record/agent-lost/
 * agent-recovered --log, retry-set --out, map-paths files) must sit under the
 * current working directory; map-paths only rewrites agent-output-*.json.
 * agent-lost writes lens-skip-<l>.json beside the log.
 *
 * Exit codes: 0 ok, 2 bad arguments or a write target outside the cwd tree.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { OPTIONAL_LENSES } from "./lib/review-lens-gates";
import {
  appendRecord,
  assertInside,
  compactFiles,
  readJsonOrNull,
  runAgentLost,
  runAgentRecovered,
} from "./lib/safeguards-cli";
import {
  buildRetryEditSet,
  mapCopyPaths,
  mergeCoderResults,
  planLensRetry,
  upsertDecisionItems,
  type CoderResultLike,
  type EditEntry,
} from "./lib/safeguards-retry";
import { parseAgentFailure } from "./lib/agent-failure";
import {
  asCause,
  isSite,
  parseRetryLog,
  renderSafeguardsNote,
  SHAPES,
  validateRetryRecord,
  type RetryRecord,
} from "./lib/safeguards-stop";

const USAGE = `usage: flow-safeguards <compact|parse|agent-lost|agent-recovered|record|retry-set|lens-retry-plan|map-paths|note|decision-items> [options]
  compact (--out-dir <dir> | --in-place) [--force] [--no-marker] <paths...>`;

class UsageError extends Error {}

const OPTIONS = {
  "out-dir": { type: "string" },
  "in-place": { type: "boolean" },
  force: { type: "boolean" },
  "no-marker": { type: "boolean" },
  "text-file": { type: "string" },
  log: { type: "string" },
  json: { type: "string" },
  "edit-set": { type: "string" },
  "partial-result": { type: "string" },
  out: { type: "string" },
  merge: { type: "boolean" },
  first: { type: "string" },
  second: { type: "string" },
  lens: { type: "string" },
  "agy-available": { type: "boolean" },
  copies: { type: "string" },
  "body-file": { type: "string" },
  skips: { type: "string", multiple: true },
  site: { type: "string" },
  "no-retry": { type: "boolean" },
  "retry-not-run": { type: "boolean" },
  shape: { type: "string" },
  "head-sha": { type: "string" },
  "dropped-guidance": { type: "string", multiple: true },
  "padded-file": { type: "string", multiple: true },
} as const;

function need(v: string | undefined, flag: string): string {
  if (v === undefined || v === "")
    throw new UsageError(`--${flag} is required`);
  return v;
}

function readText(p: string): string {
  try {
    return fs.readFileSync(p, "utf8");
  } catch {
    return "";
  }
}

function writeOut(p: string, data: unknown): void {
  assertInside(p);
  fs.mkdirSync(path.dirname(path.resolve(p)), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + "\n");
}

function parse(argv: string[]) {
  return parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
}

function runFlags(v: ReturnType<typeof parse>["values"]) {
  const site = need(v.site, "site");
  if (!isSite(site)) {
    throw new UsageError("--site must be coder, consolidator or lens:<name>");
  }
  const shape = v.shape ?? "none";
  if (!SHAPES.includes(shape)) {
    throw new UsageError(`--shape must be one of ${SHAPES.join(", ")}`);
  }
  return {
    site,
    log: need(v.log, "log"),
    shape: shape as RetryRecord["shape"],
    droppedGuidance: v["dropped-guidance"] ?? [],
    paddedFiles: v["padded-file"] ?? [],
  };
}

function run(cmd: string | undefined, argv: string[]): void {
  const { values: v, positionals: pos } = parse(argv);
  switch (cmd) {
    case "compact": {
      if ((v["out-dir"] === undefined) === (v["in-place"] !== true)) {
        throw new UsageError("exactly one of --out-dir / --in-place");
      }
      if (pos.length === 0)
        throw new UsageError("at least one path is required");
      const res = compactFiles(pos, {
        outDir: v["out-dir"],
        inPlace: v["in-place"],
        force: v.force,
        noMarker: v["no-marker"],
      });
      console.log(JSON.stringify(res));
      return;
    }
    case "parse": {
      const text = readText(need(v["text-file"], "text-file"));
      console.log(JSON.stringify(parseAgentFailure(text)));
      return;
    }
    case "record": {
      const log = need(v.log, "log");
      let raw: unknown;
      try {
        raw = JSON.parse(need(v.json, "json"));
      } catch {
        throw new UsageError("--json is not valid JSON");
      }
      const res = validateRetryRecord(raw);
      if (!res.ok) throw new UsageError(res.error);
      if (res.record.outcome !== "proactive-collapse") {
        throw new UsageError(
          "record only takes proactive-collapse; use agent-lost / agent-recovered",
        );
      }
      appendRecord(log, res.record);
      console.log(JSON.stringify({ ok: true }));
      return;
    }
    case "agent-lost": {
      const flags = runFlags(v);
      const noRetry = v["no-retry"] === true;
      const retryNotRun = v["retry-not-run"] === true;
      if (noRetry && retryNotRun) {
        throw new UsageError("--no-retry and --retry-not-run are exclusive");
      }
      const headSha = flags.site.startsWith("lens:")
        ? need(v["head-sha"], "head-sha")
        : v["head-sha"];
      if (headSha !== undefined && !/^[0-9a-f]{7,40}$/i.test(headSha)) {
        throw new UsageError("--head-sha must be a commit id");
      }
      console.log(
        JSON.stringify(
          runAgentLost({
            ...flags,
            textFile: need(v["text-file"], "text-file"),
            noRetry,
            retryNotRun,
            headSha,
          }),
        ),
      );
      return;
    }
    case "agent-recovered": {
      console.log(JSON.stringify(runAgentRecovered(runFlags(v))));
      return;
    }
    case "retry-set": {
      const out = need(v.out, "out");
      if (v.merge) {
        const second = readJsonOrNull(need(v.second, "second"));
        if (typeof second !== "object" || second === null) {
          throw new UsageError("--second is missing or not JSON");
        }
        const first = readJsonOrNull(need(v.first, "first"));
        const firstObj =
          typeof first === "object" && first !== null
            ? (first as CoderResultLike)
            : null;
        writeOut(out, mergeCoderResults(firstObj, second as CoderResultLike));
        return;
      }
      const editSet = readJsonOrNull(need(v["edit-set"], "edit-set"));
      if (!Array.isArray(editSet))
        throw new UsageError("--edit-set must be a JSON array");
      const partial = readJsonOrNull(
        need(v["partial-result"], "partial-result"),
      );
      const partialObj =
        typeof partial === "object" && partial !== null
          ? (partial as CoderResultLike)
          : null;
      const { remaining, droppedGuidance } = buildRetryEditSet(
        editSet as EditEntry[],
        partialObj,
      );
      writeOut(out, remaining);
      console.log(
        JSON.stringify({ remaining: remaining.length, droppedGuidance }),
      );
      return;
    }
    case "lens-retry-plan": {
      need(v.lens, "lens");
      if (pos.length === 0)
        throw new UsageError("at least one input is required");
      const { anyChangedFromRead, copies } = compactFiles(pos, {
        outDir: need(v["out-dir"], "out-dir"),
        force: true,
      });
      const route = planLensRetry({
        inputsChanged: anyChangedFromRead,
        agyAvailable: v["agy-available"] === true,
      });
      console.log(JSON.stringify({ route, copies }));
      return;
    }
    case "map-paths": {
      const raw = readJsonOrNull(need(v.copies, "copies")) as Record<
        string,
        unknown
      > | null;
      if (typeof raw !== "object" || raw === null)
        throw new UsageError("--copies is not JSON");
      const copies = (raw.copies ?? raw) as Record<string, string>;
      for (const f of pos) {
        assertInside(f);
        if (!/^agent-output-.+\.json$/.test(path.basename(f))) {
          throw new UsageError(
            `map-paths only rewrites agent-output-*.json files: ${f}`,
          );
        }
      }
      let rewritten = 0;
      for (const f of pos) {
        const text = readText(f);
        const next = mapCopyPaths(text, copies);
        if (next !== text) {
          fs.writeFileSync(f, next);
          rewritten++;
        }
      }
      console.log(JSON.stringify({ rewritten }));
      return;
    }
    case "note": {
      const note = renderSafeguardsNote(
        parseRetryLog(readText(need(v.log, "log"))),
      );
      if (note !== "") console.log(note);
      return;
    }
    case "decision-items": {
      // Never default to empty: the output replaces the PR description.
      const bodyFile = need(v["body-file"], "body-file");
      if (!fs.existsSync(bodyFile)) {
        throw new UsageError(`--body-file does not exist: ${bodyFile}`);
      }
      const body = readText(bodyFile);
      const skipped = [...(v.skips ?? []), ...pos].flatMap((f) => {
        const j = readJsonOrNull(f) as {
          lens?: string;
          reason?: string;
          detail?: string | null;
          request_ids?: string[];
          attempts?: { cause?: unknown; detail?: unknown }[];
          head_sha?: string;
        } | null;
        if (
          !j ||
          typeof j.lens !== "string" ||
          (OPTIONAL_LENSES as readonly string[]).includes(j.lens)
        )
          return [];
        return [
          {
            lens: j.lens,
            reason: asCause(j.reason),
            detail: typeof j.detail === "string" ? j.detail : null,
            requestIds: j.request_ids ?? [],
            attempts: Array.isArray(j.attempts)
              ? j.attempts.map((a) => ({
                  cause: asCause(a?.cause),
                  detail: typeof a?.detail === "string" ? a.detail : null,
                }))
              : undefined,
            headSha: typeof j.head_sha === "string" ? j.head_sha : undefined,
          },
        ];
      });
      process.stdout.write(upsertDecisionItems(body, skipped));
      return;
    }
    default:
      throw new UsageError(`unknown subcommand: ${cmd ?? "(none)"}`);
  }
}

if (import.meta.main) {
  try {
    run(process.argv[2], process.argv.slice(3));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n${USAGE}\n`);
    process.exit(2);
  }
}
