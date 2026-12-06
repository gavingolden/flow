import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { awaitManagerCheckIn, managerLaunchConsumed } from "./manage-checkin";
import { writeManagerRecord } from "./manager-record";
import { flowClaudeHome } from "./paths";

const TRUST_MENU = `Accessing workspace:

 ~/.flow/manager

 Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team).

 ❯ 1. Yes, I trust this folder
   2. No, exit

 Enter to confirm · Esc to cancel`;
const ADD_DIR_MENU = `╭──────────────────────────────╮
│ Adding a new directory:      │
│ ${flowClaudeHome()}
│ This session hasn't worked here before. Is this a directory you created or one you trust?
│ ❯ No, exit
│   Yes, add it
╰──────────────────────────────╯`;

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "mcheckin-"));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("managerLaunchConsumed", () => {
  it("is true only once lastSeenAt is newer than this launch", () => {
    const base = {
      version: 2 as const,
      repo: "flow",
      repoPath: "/r/flow",
      window: "manager-flow",
      mode: "drive" as const,
      startedAt: "2026-11-12T10:00:00.000Z",
      model: "opus" as const,
      effort: "high" as const,
      heartbeatSec: 900,
      stopWhenIdle: false,
    };
    writeManagerRecord(base, home);
    expect(managerLaunchConsumed(home, base.startedAt)).toBe(false);
    writeManagerRecord(
      { ...base, lastSeenAt: "2026-11-12T09:59:00.000Z" },
      home,
    );
    expect(managerLaunchConsumed(home, base.startedAt)).toBe(false);
    writeManagerRecord(
      { ...base, lastSeenAt: "2026-11-12T10:00:05.000Z" },
      home,
    );
    expect(managerLaunchConsumed(home, base.startedAt)).toBe(true);
  });
});

describe("awaitManagerCheckIn", () => {
  const base = { sleep: () => {}, timeoutMs: 2000 };
  it("checks consumed before liveness and the trust menu", () => {
    expect(
      awaitManagerCheckIn({
        ...base,
        consumed: () => true,
        isAlive: () => false,
        readPane: () => TRUST_MENU,
      }),
    ).toEqual({ status: "checked-in" });
  });
  it("lets a consumed launch win over a visible add-directory question", () => {
    expect(
      awaitManagerCheckIn({
        ...base,
        consumed: () => true,
        isAlive: () => true,
        readPane: () => ADD_DIR_MENU,
      }),
    ).toEqual({ status: "checked-in" });
  });
  it("reports the add-directory question as a trust-prompt naming the folder", () => {
    expect(
      awaitManagerCheckIn({
        ...base,
        consumed: () => false,
        isAlive: () => true,
        readPane: () => ADD_DIR_MENU,
      }),
    ).toEqual({
      status: "trust-prompt",
      dialog: { kind: "add-dir", folder: flowClaudeHome() },
    });
  });
  it("reports dead before trust-prompt, and timeout otherwise", () => {
    const common = { ...base, consumed: () => false };
    expect(
      awaitManagerCheckIn({
        ...common,
        isAlive: () => false,
        readPane: () => TRUST_MENU,
      }),
    ).toEqual({ status: "dead" });
    expect(
      awaitManagerCheckIn({
        ...common,
        isAlive: () => true,
        readPane: () => "",
      }),
    ).toEqual({ status: "timeout" });
  });
});
