import { describe, expect, it } from "vitest";
import {
  PACKET_MOVE_OUT_CHARS,
  buildExtracts,
  fitPacket,
} from "./exec-review-extracts";
import type { PacketSection } from "./exec-review-decision-packet";
import type { ManagerLogEntry } from "./manager-log";

const plan = (goal: string, files: string, extra = "") =>
  [
    "# PRD",
    "",
    `**Goal:** ${goal}`,
    "",
    "## Scope Boundary",
    "",
    "In: the thing.",
    "",
    "## Tasks",
    "",
    "### Task 1: One",
    "",
    "- **Contract:**",
    `  - **Files:** ${files}`,
    "",
    "### Task 2: Two",
    "",
    "- **Contract:**",
    `  - **Files:** edit \`only-${goal.replace(/\W/g, "")}/z.ts\``,
    "",
    extra,
  ].join("\n");

const target = plan("target goal", "edit `bin/lib/a.ts`");
const copy = (slug: string) => `/d/${slug}/plan.md`;
const log = (slug: string, reason: string, n = 0): ManagerLogEntry => ({
  ts: `2026-12-01T00:00:${String(n).padStart(2, "0")}Z`,
  kind: "exec-decision",
  repo: "r",
  slug,
  exec: {
    decisionId: `d${n}`,
    reviewKind: "plan",
    action: "approve",
    rationale: reason,
  },
});

const build = (
  siblings: Array<{ slug: string; planText: string }>,
  entries: ManagerLogEntry[] = [],
) =>
  buildExtracts({
    targetPlan: target,
    siblings: siblings.map((s) => ({ ...s, planCopyPath: copy(s.slug) })),
    designText: null,
    log: entries,
    slug: "me",
  });

describe("buildExtracts", () => {
  it("should extract a non-overlapping sibling with its full decisions and a plan pointer", () => {
    const long = "r".repeat(700);
    const { sections, overlap } = build(
      [{ slug: "sib", planText: plan("sib goal", "edit `elsewhere/q.ts`") }],
      [log("sib", long)],
    );
    const s = sections.find((x) => x.name === "sibling-sib");
    expect(s?.body).toContain("**Goal:** sib goal");
    expect(s?.body).toContain("## Scope Boundary");
    expect(s?.body).toContain("elsewhere/q.ts");
    expect(s?.body).toContain(long);
    expect(s?.body).toContain(copy("sib"));
    expect(s?.body).not.toContain("### Task 1");
    expect(s?.shrinkTo).toBeUndefined();
    expect(overlap).toEqual({ siblings: 0, files: 0, dirs: 0 });
  });

  it("should put a sibling sharing a file, and one sharing a directory, in as the whole plan", () => {
    const { sections, overlap } = build([
      { slug: "file", planText: plan("g", "edit `bin/lib/a.ts`") },
      { slug: "dir", planText: plan("g", "edit `bin/lib/other.ts`") },
    ]);
    for (const slug of ["file", "dir"]) {
      const s = sections.find((x) => x.name === `sibling-${slug}`);
      expect(s?.body).toContain("### Task 2: Two");
      expect(s?.shrinkTo).toBeDefined();
    }
    expect(overlap).toEqual({ siblings: 2, files: 1, dirs: 1 });
  });

  it("should keep every log entry about the target, past twenty", () => {
    const entries = Array.from({ length: 25 }, (_, i) =>
      log("me", `why-${i}`, i),
    );
    const s = build([], entries).sections.find(
      (x) => x.name === "decision-log",
    );
    for (let i = 0; i < 25; i++) expect(s?.body).toContain(`why-${i}`);
  });

  it("should hold the whole design with a note when no section names the feature", () => {
    const design = "# Epic\n\n**Goal:** g\n\n### other\n\ntext";
    const { sections } = buildExtracts({
      targetPlan: null,
      siblings: [],
      designText: design,
      designPath: "/d/design.md",
      featureId: "f9",
      log: [],
      slug: "me",
    });
    const s = sections.find((x) => x.name === "epic-design");
    expect(s?.body).toContain("whole epic design");
    expect(s?.body).toContain(design);
    expect(s?.body).toContain("/d/design.md");
  });

  it("should hold only the feature section and goal when one matches", () => {
    const design = "**Goal:** g\n\n### f1\n\nmine\n\n### f2\n\ntheirs\n";
    const { sections } = buildExtracts({
      targetPlan: null,
      siblings: [],
      designText: design,
      featureId: "f1",
      log: [],
      slug: "me",
    });
    const body = sections.find((x) => x.name === "epic-design")?.body;
    expect(body).toContain("mine");
    expect(body).not.toContain("theirs");
  });
});

describe("fitPacket", () => {
  const sec = (
    name: string,
    size: number,
    over: Partial<PacketSection> = {},
  ): PacketSection => ({
    name,
    body: "x".repeat(size),
    movable: true,
    priority: 3,
    ...over,
  });
  const writer = () => {
    const files: Record<string, string> = {};
    return {
      files,
      write: (name: string, body: string) => {
        files[name] = body;
        return `/d/${name}.md`;
      },
    };
  };

  it("should export the move-out constant", () => {
    expect(PACKET_MOVE_OUT_CHARS).toBe(240_000);
  });

  it("should change nothing when under the limit", () => {
    const w = writer();
    const r = fitPacket([sec("a", 10)], 100, w.write);
    expect(r.movedOut).toBe(0);
    expect(r.sections[0].body).toHaveLength(10);
  });

  it("should shrink an overlapping plan first, then move the lower priority sections", () => {
    const w = writer();
    const sections = [
      sec("fixed", 50, { movable: false, priority: 0 }),
      sec("overlap", 500, { priority: 1, shrinkTo: "small" }),
      sec("design", 400, { priority: 3 }),
      sec("log", 300, { priority: 2 }),
    ];
    const shrinkOnly = fitPacket(sections, 800, w.write);
    expect(shrinkOnly.movedOut).toBe(0);
    expect(shrinkOnly.sections[1].body).toBe("small");
    expect(Object.keys(w.files)).toEqual([]);

    const w2 = writer();
    const both = fitPacket(sections, 300, w2.write);
    expect(both.sections[2].body).toContain("/d/design.md");
    expect(both.sections[2].body.split("\n")).toHaveLength(1);
    expect(both.sections[3].movedTo).toBe("/d/log.md");
    expect(both.sections[0].movedTo).toBeUndefined();
  });

  it("should shrink without moving anything when shrinking is enough", () => {
    const w = writer();
    const r = fitPacket(
      [sec("o", 500, { priority: 1, shrinkTo: "s" })],
      100,
      w.write,
    );
    expect(r.movedOut).toBe(0);
    expect(r.sections[0].body).toBe("s");
  });

  it("should never move a movable:false section even when still over the limit", () => {
    const w = writer();
    const r = fitPacket(
      [sec("keep", 500, { movable: false, priority: 0 }), sec("m", 50)],
      10,
      w.write,
    );
    expect(r.movedOut).toBe(1);
    expect(r.sections[0].body).toHaveLength(500);
    expect(r.sections[0].movedTo).toBeUndefined();
  });

  it("should name the full source in a pointer line when the section has one", () => {
    const w = writer();
    const r = fitPacket(
      [sec("s", 500, { restAt: "/full/plan.md" })],
      10,
      w.write,
    );
    expect(r.sections[0].body).toContain("/full/plan.md");
  });
});
