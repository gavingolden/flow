import { describe, expect, it } from "vitest";
import {
  declaredNoAction,
  isHeading,
  leadingRowIds,
  restatesRow,
} from "./leftover-filter";
import { appendRecorded } from "./untracked-merge-seed";
import type { PipelineState, UntrackedItem } from "./state";

const ledger = (titles: string[]): PipelineState => ({
  slug: "s",
  phase: "merged",
  repo: "/r",
  updatedAt: "t",
  untracked: titles.map((title, i) => ({
    id: i + 1,
    title,
    source: "pr-review",
    at: "t",
  })),
});

const work = (title: string) => ({ title, kind: "work" as const });

const rows = ledger([
  "widget list has no loading placeholder",
  "widget header wraps onto two lines on narrow screens",
  "widget footer total ignores hidden entries",
  "widget colour token is hard coded in the legend",
  "widget export drops the last row",
]);

// Each reworded against its row, in the shapes a closing message uses.
const repeats = [
  "**#4:** legend colour should come from the theme",
  "**#4:** the legend still sets its own colour",
  "**#5:** last line missing from the download",
  "**#1:** nothing shows while the list loads",
  "**#3:** hidden entries skew the total",
  "**#2:** title breaks on phones",
  "**#5:** export is short by one",
  "**#3 (I'd file this one):** footer sum is off",
  "**#4, worth filing:** theme ignored by the legend",
  "**#2–#4:** the taller header crowds the footer and legend",
  "**#2-#3:** header and footer again",
  "`#2`: in the narrow view the heading wraps",
  "#1, #5: placeholder and export",
];

describe("measured leftover shapes", () => {
  it("adds nothing for the 13 repeats and the heading", () => {
    expect(repeats).toHaveLength(13);
    for (const text of repeats) {
      expect(restatesRow(text, rows.untracked!), text).toBe(true);
    }
    expect(isHeading("**Smaller:**")).toBe(true);
    const result = appendRecorded(rows, repeats.map(work));
    expect(result.added).toEqual([]);
    expect(result.dropped).toEqual([]);
  });

  it("adds all 8 rows worth keeping beside their ledger neighbours", () => {
    const kept = [
      "widget card title and tooltip disagree — not mechanical: a naming choice between two terms, so it is the owner's call",
      "widget sync logs a stale id (warning only) — out of scope: the sync job is not touched here",
      "widget contrast is below the bar we set in the plan",
      "widget snapshot test was relaxed — flagged fixable in this PR but left unfixed: below bar for this round",
      "widget list has no loading spinner when the cache is cold",
      "widget search ignores accents",
      "widget import accepts an empty file",
      "widget digest email links to the old route",
    ];

    const result = appendRecorded(rows, kept.map(work));

    expect(result.added).toHaveLength(8);
    expect(result.dropped).toEqual([]);
  });

  it.each([
    [
      "performance:src/x.html:28:question: below bar — one extra request",
      "below bar",
    ],
    [
      "widget test flaked once — out of scope: not a real failure, the runner was asleep",
      "not a real failure",
    ],
    [
      "widget label is terse — not mechanical: the owner chose the short label; no change",
      "the owner chose",
    ],
    ["widget empty state reads well (praise only)", "praise only"],
    [
      "widget keeps two columns; an approved plan decision",
      "an approved plan decision",
    ],
  ])("reads %s as needing no action", (title, phrase) => {
    expect(declaredNoAction(title)).toBe(phrase);
  });

  it.each([
    "widget contrast is below the bar we set in the plan",
    "widget gap left unfixed (below bar for this PR)",
    "widget gap — flagged fixable in this PR but left unfixed: below bar",
    "widget label — not mechanical: the wording is the owner's call",
  ])("keeps %s", (title) => {
    expect(declaredNoAction(title)).toBeNull();
  });
});

describe("boundaries", () => {
  it("does not drop a new find that opens like a recorded row", () => {
    expect(
      restatesRow(
        "widget list has no loading error state either",
        rows.untracked as UntrackedItem[],
      ),
    ).toBe(false);
  });

  it("matches wording exactly or wholly contained, never a short fragment", () => {
    const list = rows.untracked!;
    expect(
      restatesRow("After merge: widget export drops the last row.", list),
    ).toBe(true);
    expect(restatesRow("footer total ignores hidden entries", list)).toBe(true);
    expect(restatesRow("widget export drops", list)).toBe(false);
  });

  it("ignores a leading number that is no row", () => {
    expect(
      restatesRow("#1084 race in the widget poller", rows.untracked!),
    ).toBe(false);
    expect(leadingRowIds("follow up on #3")).toEqual([]);
  });

  it("does not treat a long or code-bearing colon line as a heading", () => {
    expect(isHeading("Run the backfill with these flags and options:")).toBe(
      false,
    );
    expect(isHeading("Run `backfill`:")).toBe(false);
  });
});

describe("isHeading on numbered rows and italic labels", () => {
  it.each(["#1: check these:", "**#2:** two places:"])(
    "reads %s as a row, not a heading",
    (text) => {
      expect(isHeading(text)).toBe(false);
    },
  );

  it("reads an italic label as a heading", () => {
    expect(isHeading("*Smaller:*")).toBe(true);
  });
});
