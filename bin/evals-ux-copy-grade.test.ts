import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  buildQuestions,
  gradeReads,
  loadItems,
  main as readerMain,
  NOT_STATED,
  parseAnswers,
  promptSha256,
  type Facts,
  type HeadlessDeps,
} from "../evals/ux-copy-skill/grade-reader";
import {
  CHECK_STATE,
  checkSurface,
  main as rulesMain,
  type Surface,
} from "../evals/ux-copy-skill/grade-rules";
import { loadSuite } from "./lib/eval-suite";

const SUITE = path.resolve(__dirname, "..", "evals", "ux-copy-skill");
const REPO_ROOT = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ux-copy-grade-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const dialog = (
  title: string,
  body: string[],
  buttons: string[],
  meter?: string,
): Surface => ({ title, body, buttons, ...(meter ? { meter } : {}) });
const line = (text: string, buttons: string[] = []): Surface => ({
  body: [text],
  buttons,
});

const USED = "2 of 10 slots used";
const ROUND3_FOLLOW = dialog(
  "Follow AAPL?",
  [
    "We'll update AAPL's report after every quarterly earnings release.",
    "Following uses 1 slot. You'll have 7 of 10 left.",
    "If you unfollow, the slot stays in use for 30 days.",
  ],
  ["Cancel", "Follow"],
  "8 of 10 slots left",
);
const ROUND3_REFOLLOW = dialog(
  "Follow AAPL again?",
  [
    "You unfollowed AAPL on Dec 2, so it still holds a slot. Following it again uses that same slot, not a new one.",
  ],
  ["Cancel", "Follow"],
  "8 of 10 slots left",
);

const IDS = [
  "one-cost",
  "direction",
  "no-contradiction",
  "mechanics",
  "buttons",
  "rule-once",
];

describe("grade-rules known-bad PR 1311 strings", () => {
  const items = Object.fromEntries(loadItems().map((i) => [i.id, i.surface]));

  it("fails one-cost on the two-quota dialog, naming the reads line", () => {
    const r = checkSurface("one-cost", items["1-two-quotas"]);
    expect(r.pass).toBe(false);
    expect(r.offending).toContain("monthly reads");
  });

  it("fails direction when slots count left against a meter that counts used", () => {
    const r = checkSurface("direction", items["1-two-quotas"]);
    expect(r.pass).toBe(false);
    expect(r.offending).toContain("7 of 10 left");
  });

  it("fails no-contradiction on the real re-follow line that frames a free follow as ownership", () => {
    expect(
      checkSurface("no-contradiction", items["2-refollow-contradiction"]).pass,
    ).toBe(false);
  });

  it("fails mechanics on 'we'll write one'", () => {
    const r = checkSurface("mechanics", items["3-we-will-write-one"]);
    expect(r.pass).toBe(false);
    expect(r.offending).toContain("we'll write one");
  });

  it("fails buttons and rule-once on the Got it dialog with the rule restated", () => {
    const bad = items["4-restated-got-it"];
    expect(checkSurface("buttons", bad).pass).toBe(false);
    expect(checkSurface("rule-once", bad).pass).toBe(false);
  });

  it("fails buttons when the confirm label does not share the title's verb", () => {
    expect(
      checkSurface("buttons", dialog("Follow AAPL?", [], ["Cancel", "Save"]))
        .pass,
    ).toBe(false);
  });

  it("passes the round-3 dialogs on every check", () => {
    for (const id of IDS) {
      expect(checkSurface(id, ROUND3_FOLLOW).pass, id).toBe(true);
      expect(checkSurface(id, ROUND3_REFOLLOW).pass, id).toBe(true);
    }
  });

  it("fails no-contradiction when a free re-follow also says it uses a slot", () => {
    expect(
      checkSurface(
        "no-contradiction",
        dialog(
          "Follow AAPL again?",
          ["Following it again doesn't use another slot.", "This uses 1 slot."],
          ["Cancel", "Follow"],
        ),
      ).pass,
    ).toBe(false);
  });

  it("passes no-contradiction on an Undo result", () => {
    expect(
      checkSurface("no-contradiction", {
        body: [],
        buttons: [],
        undo: "Following AAPL",
      }).pass,
    ).toBe(true);
  });

  it("passes direction when the meter counts used and the dialog does too", () => {
    const s = dialog(
      "Follow AAPL?",
      ["You've used 2 of 10 slots. Following uses 1."],
      ["Cancel", "Follow"],
      USED,
    );
    expect(checkSurface("direction", s).pass).toBe(true);
  });

  it("rejects an unknown check id", () => {
    expect(() => checkSurface("nope", ROUND3_FOLLOW)).toThrow();
  });
});

describe("grade-rules mechanics (R7)", () => {
  const names = ["fundamentals", "numeric analysis", "gathering context"];
  const E = [
    "Follow AAPL and we'll write its report.",
    "We hit a problem writing this report. We'll try again automatically.",
    "We couldn't write this report after several tries",
    "We couldn't write this report",
    "Fetching fundamentals…",
    "Refreshing the numeric analysis…",
    "Gathering context…",
    "New AI analysis generation is temporarily paused.",
  ];

  it.each(E)("fails %s", (text) => {
    expect(
      checkSurface("mechanics", line(text), { internalNames: names }).pass,
    ).toBe(false);
  });

  it.each([
    "On its way · usually ready in about 8 minutes",
    "In line · about 3 days",
    "Showing the previous report until the new one is ready.",
    "Updating AAPL's report · usually 4 min",
  ])("passes %s", (text) => {
    expect(checkSurface("mechanics", line(text)).pass).toBe(true);
  });

  it("exempts the reader's own control verb beside a Generate button only", () => {
    const text = "Generating uses 1 of your 3 free reads";
    expect(
      checkSurface("mechanics", line(text, ["Generate report"])).pass,
    ).toBe(true);
    expect(checkSurface("mechanics", line(text)).pass).toBe(false);
  });

  it("fails an internal name from the scenario's list", () => {
    const r = checkSurface("mechanics", line("Running gatherContext now"), {
      internalNames: ["gatherContext"],
    });
    expect(r.pass).toBe(false);
  });
});

const FACTS: Facts = {
  state: "follow-new",
  current: 2,
  limit: 10,
  commitButton: "Follow",
  cost: 1,
  meterAfter: 3,
  undo: "yes",
};

describe("buildQuestions", () => {
  it("builds the decision set only from present fact keys", () => {
    const qs = buildQuestions(
      { state: "follow-new", cost: 1, current: 2, limit: 10 },
      ROUND3_FOLLOW,
    );
    expect(qs.map((q) => q.key)).toEqual(["cost"]);
  });

  it("offers the not-stated option on every question and numeric options from the fact set", () => {
    const qs = buildQuestions(FACTS, ROUND3_FOLLOW);
    expect(qs.map((q) => q.key)).toEqual([
      "commitButton",
      "cost",
      "meterAfter",
      "undo",
    ]);
    for (const q of qs) expect(q.options.at(-1)).toBe(NOT_STATED);
    const cost = qs.find((q) => q.key === "cost");
    expect(cost?.options).toEqual(["0", "1", "2", "3", "8", NOT_STATED]);
    expect(new Set(cost?.options).size).toBe(cost?.options.length);
  });

  it("asks what happened and whether it can be undone for an Undo result", () => {
    const qs = buildQuestions(
      {
        ...FACTS,
        happened: {
          answer: "AAPL was followed",
          options: ["AAPL was followed", "AAPL was unfollowed"],
        },
      },
      { body: [], buttons: [], undo: "Following AAPL" },
    );
    expect(qs.map((q) => q.key)).toEqual(["happened", "undo"]);
  });

  it("builds the status set from status keys", () => {
    const qs = buildQuestions(
      {
        state: "no-report",
        hasNow: {
          answer: "no report yet",
          options: ["no report yet", "a report"],
        },
        when: {
          answer: "in about 8 minutes",
          options: ["in about 8 minutes", "now"],
        },
      },
      line("No report yet. About 8 minutes.", ["Generate report"]),
    );
    expect(qs.map((q) => q.key)).toEqual(["hasNow", "when"]);
  });

  it("expects 'not stated' when no button carries the committed label", () => {
    const qs = buildQuestions(FACTS, dialog("Save?", [], ["Cancel", "Save"]));
    expect(qs[0].correct).toBe(NOT_STATED);
  });
});

describe("gradeReads", () => {
  const qs = buildQuestions(FACTS, ROUND3_FOLLOW);
  const right = qs.map((q) => q.correct);
  const wrong = qs.map(() => NOT_STATED);

  it("counts a question correct at 2 of 3 reads", () => {
    expect(gradeReads(qs, [right, right, wrong]).pass).toBe(true);
  });

  it("reports a misread at 1 of 3 reads", () => {
    const r = gradeReads(qs, [right, wrong, wrong]);
    expect(r.pass).toBe(false);
    const uncharged = qs.filter((q) => q.accepted?.includes(NOT_STATED));
    expect(r.misreads).toHaveLength(qs.length - uncharged.length);
    expect(r.misreads[0]).toMatchObject({
      expected: "Follow",
      got: NOT_STATED,
    });
  });

  it("accepts 'not stated' for reads when the click charges none, but not a wrong count", () => {
    const reads = buildQuestions(
      { state: "follow-new", monthlyReads: 100, readsCost: 0 },
      dialog("Follow AAPL?", ["Following uses 1 slot."], ["Cancel", "Follow"]),
    );
    expect(reads).toHaveLength(1);
    expect(gradeReads(reads, [[NOT_STATED], [NOT_STATED], ["1"]]).pass).toBe(
      true,
    );
    expect(gradeReads(reads, [["1"], ["1"], ["0"]]).pass).toBe(false);
  });

  it("does not accept 'not stated' for a click that charges reads", () => {
    const reads = buildQuestions(
      { state: "follow-new", monthlyReads: 100, readsCost: 1 },
      dialog("Open report?", [], ["Cancel", "Open"]),
    );
    expect(reads[0].accepted).toBeUndefined();
    expect(gradeReads(reads, [[NOT_STATED], [NOT_STATED], ["1"]]).pass).toBe(
      false,
    );
  });

  it("parses lettered answers and maps junk to not stated", () => {
    expect(parseAnswers('{"q1":"B","q2":"Z"}', qs)).toEqual([
      qs[0].options[1],
      NOT_STATED,
      NOT_STATED,
      NOT_STATED,
    ]);
    expect(parseAnswers("no json", qs)).toBeNull();
  });
});

describe("grade-reader CLI", () => {
  const scenario = path.join(SUITE, "s2-refollow");
  const repo = path.join(scenario, "fixture");
  const template = fs.readFileSync(
    path.join(SUITE, "reader-prompt.md"),
    "utf8",
  );
  const paths = (dir: string) => ({
    prompt: path.join(SUITE, "reader-prompt.md"),
    result: path.join(dir, "result.json"),
  });

  function stub(
    answerAll: (qIds: string[]) => string,
    seen: string[],
  ): HeadlessDeps {
    return {
      runHeadless: async (argv, cwd) => {
        seen.push(cwd);
        expect(fs.readdirSync(cwd).sort()).toEqual(["prompt.txt"]);
        const out = argv[argv.indexOf("--out") + 1];
        const prompt = fs.readFileSync(path.join(cwd, "prompt.txt"), "utf8");
        const ids = [...prompt.matchAll(/^(q\d+)\./gm)].map((m) => m[1]);
        fs.writeFileSync(out, JSON.stringify({ result: answerAll(ids) }));
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ran: true, artifact: out }),
        };
      },
      mkdtemp: () => fs.mkdtempSync(path.join(os.tmpdir(), "ux-copy-stub-")),
      removeDir: (d) => fs.rmSync(d, { recursive: true, force: true }),
    };
  }

  it("runs the reader from an empty temp dir outside the repo and exits 1 on a misread", async () => {
    const seen: string[] = [];
    const dir = fs.mkdtempSync(path.join(tmp, "a-"));
    const code = await readerMain(
      [repo, scenario],
      stub(
        (ids) => JSON.stringify(Object.fromEntries(ids.map((i) => [i, "A"]))),
        seen,
      ),
      paths(dir),
    );
    expect(code).toBe(1);
    expect(seen).toHaveLength(3);
    for (const cwd of seen) {
      expect(cwd.startsWith(os.tmpdir())).toBe(true);
      expect(cwd.startsWith(REPO_ROOT)).toBe(false);
    }
  });

  it("exits 2 when the prompt no longer matches the recorded hash", async () => {
    const dir = fs.mkdtempSync(path.join(tmp, "b-"));
    fs.writeFileSync(
      path.join(dir, "result.json"),
      JSON.stringify({ promptSha256: promptSha256(`${template}changed`) }),
    );
    const code = await readerMain(
      [repo, scenario],
      stub(() => "{}", []),
      paths(dir),
    );
    expect(code).toBe(2);
  });

  it("exits 2 on a usage error", async () => {
    expect(
      await readerMain(
        [],
        stub(() => "{}", []),
        paths(tmp),
      ),
    ).toBe(2);
  });

  it("exits 3 when the headless run does not happen", async () => {
    const deps: HeadlessDeps = {
      runHeadless: async () => ({ exitCode: 127, stdout: "" }),
      mkdtemp: () => fs.mkdtempSync(path.join(os.tmpdir(), "ux-copy-stub-")),
      removeDir: (d) => fs.rmSync(d, { recursive: true, force: true }),
    };
    expect(await readerMain([repo, scenario], deps, paths(tmp))).toBe(3);
  });

  it("exits 3 as a live process when flow-claude-headless is not on PATH", () => {
    const bun =
      spawnSync("which", ["bun"], { encoding: "utf8" }).stdout.trim() || "bun";
    const r = spawnSync(
      bun,
      [path.join(SUITE, "grade-reader.ts"), repo, scenario],
      { env: { PATH: tmp, HOME: tmp }, encoding: "utf8" },
    );
    expect(r.status).toBe(3);
  });
});

describe("grade-rules CLI", () => {
  const fixture = (id: string) => path.join(SUITE, id, "fixture");
  const silently = async <T>(f: () => Promise<T>): Promise<T> => {
    const log = console.log;
    const err = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      return await f();
    } finally {
      console.log = log;
      console.error = err;
    }
  };

  it("exits 1 on the s2 fixture's known-bad re-follow line", async () => {
    expect(
      await silently(() =>
        rulesMain([fixture("s2-refollow"), "no-contradiction"]),
      ),
    ).toBe(1);
  });

  it("exits 2 on an unwritten fixture and on an unknown check id", async () => {
    expect(
      await silently(() => rulesMain([fixture("s1-two-quotas"), "one-cost"])),
    ).toBe(2);
    expect(
      await silently(() => rulesMain([fixture("s2-refollow"), "nope"])),
    ).toBe(2);
  });

  it("--names reaches the mechanics check", async () => {
    const repo = fs.mkdtempSync(path.join(tmp, "names-"));
    fs.cpSync(fixture("s3-mechanics"), repo, { recursive: true });
    fs.writeFileSync(
      path.join(repo, "src", "follow-copy.ts"),
      `export const GENERATE_LABEL = "Generate report";
export function reportPanel(symbol: string) {
  return {
    title: symbol,
    body: ["Your fundamentals report is on its way"],
    buttons: ["Generate report"],
  };
}
`,
    );
    const names = path.join(SUITE, "s3-mechanics", "internal-names.json");
    expect(await silently(() => rulesMain([repo, "mechanics"]))).toBe(0);
    expect(
      await silently(() => rulesMain([repo, "mechanics", "--names", names])),
    ).toBe(1);
  });

  it("every committed grade-rules grader names a known check", () => {
    const loaded = loadSuite(SUITE);
    if (!loaded.ok) throw new Error(loaded.reason);
    let seen = 0;
    for (const sc of loaded.value.scenarios) {
      for (const g of sc.graders) {
        const argv = g.argv;
        if (
          g.kind !== "command" ||
          !argv?.some((a) => a.endsWith("grade-rules.ts"))
        )
          continue;
        seen++;
        expect(Object.keys(CHECK_STATE)).toContain(argv[3]);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe("grade-rules multi-match and button edge cases", () => {
  it("fails mechanics when a later banned verb follows an exempted button verb", () => {
    const s = {
      body: ["Press Generate report to fetch filings and write AAPL's report"],
      buttons: ["Generate report"],
    };
    expect(checkSurface("mechanics", s).pass).toBe(false);
  });

  it("fails buttons for two confirms and no dismiss", () => {
    expect(
      checkSurface("buttons", dialog("Follow AAPL?", [], ["Follow", "Save"]))
        .pass,
    ).toBe(false);
  });

  it("passes buttons for a one-word question title", () => {
    expect(
      checkSurface("buttons", dialog("Follow?", [], ["Cancel", "Follow"])).pass,
    ).toBe(true);
  });
});
