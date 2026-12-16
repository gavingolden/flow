import { describe, expect, it } from "vitest";
import {
  AUTO_COMPACT_EXPECTED,
  parseAutoCompactWindow,
} from "./autocompact-window";

describe("parseAutoCompactWindow", () => {
  it.each([
    ["auto", "auto"],
    ["AUTO", "auto"],
    ["600k", "600k"],
    ["100K", "100K"],
    ["1M", "1M"],
    ["2m", "2m"],
    ["600000", "600000"],
    ["100000", "100000"],
    ["600", "600"],
    ["100", "100"],
    ["1000", "1000"],
    ["  600k  ", "600k"],
    [600000, "600000"],
    [600, "600"],
  ])("should accept %j as %j", (raw, expected) => {
    expect(parseAutoCompactWindow(raw)).toBe(expected);
  });

  it.each([
    ["50k"],
    ["5000"],
    ["big"],
    ["1001"],
    ["99999"],
    ["1.5M"],
    ["-600k"],
    ["0M"],
    ["99"],
    [""],
    ["k"],
    [1.5],
    [-600],
    [null],
    [undefined],
    [{}],
    [["600k"]],
    [true],
  ])("should refuse %j", (raw) => {
    expect(parseAutoCompactWindow(raw)).toBeUndefined();
  });

  it("should name the accepted forms in the expected text", () => {
    expect(AUTO_COMPACT_EXPECTED).toContain("100k");
  });
});
