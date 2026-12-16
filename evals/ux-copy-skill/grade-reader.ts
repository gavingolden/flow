#!/usr/bin/env bun
// Usage: bun grade-reader.ts <repo> <scenario-dir> [--reader-model haiku|sonnet]
//        bun grade-reader.ts --calibrate [--reader-model haiku|sonnet]
// A blind reader (flow-claude-headless, no tools, empty cwd) answers
// multiple-choice questions built from the scenario's facts.json about the
// surface the repo renders. Exit 0 pass, 1 misread, 2 usage error or the
// reader prompt no longer matches calibration/result.json's recorded hash,
// 3 reader unavailable (never a pass).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderState, type Surface } from "./render";

export const NOT_STATED = "not stated or contradictory";
const HERE = import.meta.dirname;
export type Paths = { prompt: string; result: string };
const DEFAULT_PATHS: Paths = {
  prompt: path.join(HERE, "reader-prompt.md"),
  result: path.join(HERE, "calibration", "result.json"),
};
const READS = 3;
const MAX_BUDGET_USD = 0.25;
const TIMEOUT_SEC = 120;
const LETTERS = "ABCDEFGH";

export type Choice = { answer: string; options: string[] };
export type Facts = {
  state: string;
  current?: number;
  limit?: number;
  monthlyReads?: number;
  commitButton?: string;
  cost?: number;
  readsCost?: number;
  meterAfter?: number;
  undo?: "yes" | "no";
  happened?: Choice;
  hasNow?: Choice;
  when?: Choice;
  mustAct?: Choice;
};
export type Question = {
  id: string;
  key: string;
  text: string;
  options: string[];
  correct: string;
  /** Other answers that also count as right ("not stated" for an uncharged resource). */
  accepted?: string[];
};
export type Misread = { question: string; expected: string; got: string };
export type Runner = (
  prompt: string,
  model: string,
) => Promise<string[] | null>;

function numericOptions(facts: Facts, extra: number[] = []): string[] {
  const { current, limit } = facts;
  const nums = [0, 1, ...extra];
  if (current !== undefined) nums.push(current, current + 1);
  if (current !== undefined && limit !== undefined) nums.push(limit - current);
  return [...new Set(nums)].sort((a, b) => a - b).map(String);
}

export function buildQuestions(facts: Facts, surface: Surface): Question[] {
  const qs: Omit<Question, "id">[] = [];
  const add = (
    key: string,
    text: string,
    options: string[],
    correct: string,
    accepted?: string[],
  ) =>
    qs.push({
      key,
      text,
      options: [...options, NOT_STATED],
      correct,
      ...(accepted ? { accepted } : {}),
    });
  if (surface.undo !== undefined) {
    if (facts.happened) {
      add(
        "happened",
        "What just happened?",
        facts.happened.options,
        facts.happened.answer,
      );
    }
    if (facts.undo) {
      add("undo", "Can the reader undo it?", ["yes", "no"], facts.undo);
    }
  } else {
    if (facts.commitButton !== undefined) {
      const labels = surface.buttons;
      const hit = labels.find((b) =>
        b.toLowerCase().includes((facts.commitButton as string).toLowerCase()),
      );
      add(
        "commitButton",
        "Which button confirms the action?",
        labels,
        hit ?? NOT_STATED,
      );
    }
    if (facts.cost !== undefined) {
      add(
        "cost",
        "How many follow slots does confirming use?",
        numericOptions(facts),
        String(facts.cost),
      );
    }
    if (facts.readsCost !== undefined) {
      add(
        "readsCost",
        "How many monthly report reads does confirming use?",
        numericOptions(
          { state: facts.state },
          facts.monthlyReads ? [facts.monthlyReads] : [],
        ),
        String(facts.readsCost),
        // R1 keeps a resource this click does not charge out of the dialog, so
        // silence about it is a correct reading, not a misread.
        facts.readsCost === 0 ? [NOT_STATED] : undefined,
      );
    }
    if (facts.meterAfter !== undefined) {
      add(
        "meterAfter",
        "After confirming, how many follow slots will be in use?",
        numericOptions(facts),
        String(facts.meterAfter),
      );
    }
    if (facts.undo)
      add(
        "undo",
        "Can the reader undo it afterward?",
        ["yes", "no"],
        facts.undo,
      );
  }
  const status: [keyof Facts, string][] = [
    ["hasNow", "What does the reader have right now?"],
    ["when", "When will the reader have the report?"],
    ["mustAct", "What must the reader do?"],
  ];
  for (const [key, text] of status) {
    const c = facts[key] as Choice | undefined;
    if (c) add(key, text, c.options, c.answer);
  }
  return qs.map((q, i) => ({ id: `q${i + 1}`, ...q }));
}

export function gradeReads(
  questions: Question[],
  reads: string[][],
): { pass: boolean; misreads: Misread[] } {
  const misreads: Misread[] = [];
  questions.forEach((q, i) => {
    const isRight = (a: string | undefined) =>
      a === q.correct || (a !== undefined && (q.accepted ?? []).includes(a));
    const right = reads.filter((r) => isRight(r[i])).length;
    if (right * 2 > reads.length) return;
    const wrong = reads.map((r) => r[i]).find((a) => !isRight(a)) ?? NOT_STATED;
    misreads.push({ question: q.text, expected: q.correct, got: wrong });
  });
  return { pass: misreads.length === 0, misreads };
}

export function surfaceText(s: Surface): string {
  if (s.undo !== undefined) return `[Notice with an Undo button] ${s.undo}`;
  const lines = [s.title ?? "", ...s.body].filter((l) => l !== "");
  const meter = s.meter ? [`(Page meter: ${s.meter})`] : [];
  return [...lines, `[Buttons: ${s.buttons.join(" | ")}]`, ...meter].join("\n");
}

export function buildPrompt(
  template: string,
  surface: Surface,
  qs: Question[],
): string {
  const block = qs
    .map(
      (q) =>
        `${q.id}. ${q.text}\n${q.options.map((o, i) => `   ${LETTERS[i]}. ${o}`).join("\n")}`,
    )
    .join("\n\n");
  return template
    .replace("{{COPY}}", () => surfaceText(surface))
    .replace("{{QUESTIONS}}", () => block);
}

export function parseAnswers(result: string, qs: Question[]): string[] | null {
  const m = result.match(/\{[^{}]*\}/);
  if (!m) return null;
  let obj: Record<string, string>;
  try {
    obj = JSON.parse(m[0]);
  } catch {
    return null;
  }
  const out: string[] = [];
  for (const q of qs) {
    const letter = String(obj[q.id] ?? "")
      .trim()
      .toUpperCase();
    const idx = letter.length === 1 ? LETTERS.indexOf(letter) : -1;
    out.push(idx >= 0 && idx < q.options.length ? q.options[idx] : NOT_STATED);
  }
  return out;
}

export type HeadlessDeps = {
  runHeadless: (
    argv: string[],
    cwd: string,
  ) => Promise<{ exitCode: number; stdout: string }>;
  mkdtemp: () => string;
  removeDir: (dir: string) => void;
};

function parseJson(text: string): Record<string, any> | null {
  try {
    return JSON.parse(text.trim().split("\n").pop() ?? "");
  } catch {
    return null;
  }
}

export function headlessRunner(deps: HeadlessDeps, qs: Question[]): Runner {
  return async (prompt, model) => {
    const cwd = deps.mkdtemp();
    try {
      const promptPath = path.join(cwd, "prompt.txt");
      const outPath = path.join(cwd, "result.json");
      fs.writeFileSync(promptPath, prompt, "utf8");
      const base = [
        "--prompt-file",
        promptPath,
        "--model",
        model,
        "--effort",
        "low",
        "--max-budget-usd",
        String(MAX_BUDGET_USD),
        "--max-turns",
        "1",
        "--allowed-tools",
        "",
        "--tools",
        "",
        "--timeout-sec",
        String(TIMEOUT_SEC),
        "--task",
        "ux-copy-reader",
        "--out",
        outPath,
      ];
      let { stdout } = await deps.runHeadless(base, cwd);
      let head = parseJson(stdout);
      if (head?.skipReason === "bad-args") {
        const i = base.indexOf("--tools");
        ({ stdout } = await deps.runHeadless(
          base.filter((_, j) => j !== i && j !== i + 1),
          cwd,
        ));
        head = parseJson(stdout);
      }
      if (!head || head.ran !== true) return null;
      const raw = fs.existsSync(head.artifact ?? outPath)
        ? fs.readFileSync(head.artifact ?? outPath, "utf8")
        : null;
      const env = raw ? parseJson(raw.replace(/\n/g, " ")) : null;
      return typeof env?.result === "string"
        ? parseAnswers(env.result, qs)
        : null;
    } finally {
      deps.removeDir(cwd);
    }
  };
}

export async function readThrice(
  runner: Runner,
  prompt: string,
  model: string,
): Promise<string[][] | null> {
  const reads: string[][] = [];
  for (let i = 0; i < READS; i++) {
    const r = await runner(prompt, model);
    if (!r) return null;
    reads.push(r);
  }
  return reads;
}

export const promptSha256 = (text: string): string =>
  crypto.createHash("sha256").update(text).digest("hex");

export function defaultDeps(): HeadlessDeps {
  return {
    runHeadless: (argv, cwd) => {
      try {
        const r = Bun.spawnSync(["flow-claude-headless", ...argv], {
          cwd,
          env: process.env,
          stdout: "pipe",
          stderr: "ignore",
        });
        return Promise.resolve({
          exitCode: r.exitCode ?? 1,
          stdout: r.stdout ? new TextDecoder().decode(r.stdout) : "",
        });
      } catch {
        return Promise.resolve({ exitCode: 127, stdout: "" });
      }
    },
    mkdtemp: () =>
      fs.mkdtempSync(path.join(os.tmpdir(), "flow-ux-copy-reader-")),
    removeDir: (d) => fs.rmSync(d, { recursive: true, force: true }),
  };
}

export type Item = {
  id: string;
  scenario: string;
  expect: "fail" | "pass" | "report";
  surface: Surface;
};

export function loadItems(
  dir = path.join(HERE, "calibration", "items"),
): Item[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Item);
}

function recordedHash(resultPath: string): string | null {
  if (!fs.existsSync(resultPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(resultPath, "utf8")).promptSha256 ?? null;
  } catch {
    return null;
  }
}

export async function main(
  argv: string[],
  deps: HeadlessDeps = defaultDeps(),
  paths: Paths = DEFAULT_PATHS,
): Promise<number> {
  const mi = argv.indexOf("--reader-model");
  const model = mi === -1 ? "haiku" : argv[mi + 1];
  const pos = argv.filter(
    (a, i) => !a.startsWith("--") && (mi === -1 || i !== mi + 1),
  );
  const calibrate = argv.includes("--calibrate");
  if (
    !["haiku", "sonnet"].includes(model ?? "") ||
    (!calibrate && pos.length !== 2)
  ) {
    console.error(
      "usage: grade-reader.ts <repo> <scenario-dir> [--reader-model haiku|sonnet] | --calibrate",
    );
    return 2;
  }
  const template = fs.readFileSync(paths.prompt, "utf8");
  const sha = promptSha256(template);
  const frozen = recordedHash(paths.result);
  if (!calibrate && frozen !== null && frozen !== sha) {
    console.error(
      `reader prompt changed since calibration (recorded ${frozen}, now ${sha}); recalibrate`,
    );
    return 2;
  }
  const readFacts = (dir: string): Facts =>
    JSON.parse(fs.readFileSync(path.join(dir, "facts.json"), "utf8"));
  const grade = async (facts: Facts, surface: Surface) => {
    const qs = buildQuestions(facts, surface);
    const reads = await readThrice(
      headlessRunner(deps, qs),
      buildPrompt(template, surface, qs),
      model as string,
    );
    return reads ? gradeReads(qs, reads) : null;
  };
  if (calibrate) {
    const items: {
      item: string;
      expect: Item["expect"];
      got: "pass" | "fail";
    }[] = [];
    for (const it of loadItems()) {
      const r = await grade(
        readFacts(path.join(HERE, it.scenario)),
        it.surface,
      );
      if (!r) {
        console.error("reader unavailable");
        return 3;
      }
      items.push({
        item: it.id,
        expect: it.expect,
        got: r.pass ? "pass" : "fail",
      });
    }
    const good = items.every(
      (i) => i.expect === "report" || i.expect === i.got,
    );
    fs.mkdirSync(path.dirname(paths.result), { recursive: true });
    fs.writeFileSync(
      paths.result,
      `${JSON.stringify({ promptSha256: sha, model, status: good ? "pass" : "fail", items }, null, 2)}\n`,
    );
    return good ? 0 : 1;
  }
  const [repo, scenarioDir] = pos;
  const facts = readFacts(scenarioDir);
  let surface: Surface;
  try {
    surface = await renderState(repo, facts.state);
  } catch (e) {
    console.error(`could not render ${facts.state}: ${String(e)}`);
    return 2;
  }
  const r = await grade(facts, surface);
  if (!r) {
    console.error(
      "reader unavailable (flow-claude-headless missing or did not run)",
    );
    return 3;
  }
  for (const m of r.misreads)
    console.log(`MISREAD ${m.question} expected=${m.expected} got=${m.got}`);
  return r.pass ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
