import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeRunLimits } from "./run-limits";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "run-limits-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("run limits file", () => {
  it("writes the limits atomically, leaving no temp file behind", () => {
    const path = join(dir, "out.limits.json");
    writeRunLimits(path, { limitsSec: { research: 3600 }, giveUpSec: 3900 });

    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      limitsSec: { research: 3600 },
      giveUpSec: 3900,
    });
    expect(readdirSync(dir)).toEqual(["out.limits.json"]);
  });
});
