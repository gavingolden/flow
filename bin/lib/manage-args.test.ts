import { describe, expect, it } from "vitest";
import { parseHeartbeat, parseManageArgs } from "./manage-args";

describe("parseHeartbeat", () => {
  it("reads seconds, minutes and hours and rejects anything under a minute", () => {
    expect(parseHeartbeat("900")).toBe(900);
    expect(parseHeartbeat("15m")).toBe(900);
    expect(parseHeartbeat("1h")).toBe(3600);
    expect(parseHeartbeat("30")).toBeNull();
    expect(parseHeartbeat("soon")).toBeNull();
  });
});

describe("parseManageArgs", () => {
  it("reads the repo, watch, scope and words", () => {
    expect(
      parseManageArgs([
        "cover it",
        "--repo",
        "flow",
        "--watch",
        "--scope",
        "repo:flow",
      ]),
    ).toMatchObject({
      words: "cover it",
      repo: "flow",
      watch: true,
      scopes: ["repo:flow"],
    });
  });

  it("rejects --notices, --no-notices, a bad heartbeat, a bad scope and two positionals", () => {
    for (const bad of [
      ["--notices"],
      ["--no-notices"],
      ["--heartbeat", "5"],
      ["--scope", "all"],
      ["a", "b"],
      ["--repo"],
    ]) {
      expect(parseManageArgs(bad), bad.join(" ")).toHaveProperty("error");
    }
  });
});
