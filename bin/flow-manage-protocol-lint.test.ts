import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
const skill = read("skills/pipeline/flow-manage/SKILL.md");
const wake = read("skills/pipeline/flow-manage/references/wake-protocol.md");

function section(text: string, heading: string): string {
  const start = text.indexOf(`${heading}\n`);
  expect(start, `${heading} exists`).toBeGreaterThanOrEqual(0);
  const next = text.indexOf("\n## ", start + heading.length);
  return text.slice(start, next === -1 ? undefined : next);
}

function startStep(text: string): string {
  const start = text.indexOf("1. **Start.**");
  expect(start).toBeGreaterThanOrEqual(0);
  return text.slice(start, text.indexOf("2. **Arm", start));
}

describe("the manager prose pins the verbatim status print", () => {
  const parts: Array<[string, string]> = [
    ["SKILL.md Start step", startStep(skill)],
    ["wake-protocol.md ## Start", section(wake, "## Start")],
    ["wake-protocol.md ## One wake", section(wake, "## One wake")],
    ["wake-protocol.md ## Turn end", section(wake, "## Turn end")],
  ];

  it.each(parts)(
    "%s names the status call and says verbatim",
    (_name, text) => {
      expect(text).toContain("flow-manager-ctl status");
      expect(text).toContain("verbatim");
    },
  );

  it("no longer asks for a free-form short report", () => {
    expect(wake).not.toContain("and a short report");
  });

  it.each(parts.slice(0, 2).concat(parts.slice(3)))(
    "%s puts the status call after arming the waiter",
    (_name, text) => {
      const status = text.lastIndexOf("flow-manager-ctl status");
      const arm = Math.max(
        text.toLowerCase().indexOf("arm the waiter"),
        text.indexOf("--ensure"),
      );
      expect(arm).toBeGreaterThanOrEqual(0);
      expect(status).toBeGreaterThan(arm);
    },
  );

  it("explains that scope show lists finished pipelines separately", () => {
    expect(section(wake, "## Start")).toContain("finished");
  });
});
