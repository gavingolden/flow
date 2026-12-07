import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readGiveUpSec, writeRunLimits } from "./run-limits";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "run-limits-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("run limits file", () => {
  it("round-trips the give-up through an atomic write", () => {
    const path = join(dir, "out.limits.json");
    writeRunLimits(path, { limitsSec: { research: 3600 }, giveUpSec: 3900 });

    expect(readGiveUpSec(path, 1500)).toBe(3900);
    expect(readdirSync(dir)).toEqual(["out.limits.json"]);
  });

  it("returns the fallback when the file is absent", () => {
    expect(readGiveUpSec(join(dir, "missing.json"), 2700)).toBe(2700);
  });

  it.each(["not json", "{}", '{"giveUpSec":"soon"}', '{"giveUpSec":-5}'])(
    "returns the fallback for malformed content %s",
    (text) => {
      const path = join(dir, "bad.json");
      writeFileSync(path, text);

      expect(readGiveUpSec(path, 2700)).toBe(2700);
    },
  );
});
