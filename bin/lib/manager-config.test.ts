import { describe, expect, it } from "vitest";
import {
  DEFAULT_DAILY_BUDGET_USD,
  DEFAULT_HEARTBEAT_SEC,
  DEFAULT_MAX_COMMITMENTS,
  DEFAULT_MAX_EXCHANGES_PER_PAUSE,
  DEFAULT_PARKED_AFTER_DAYS,
  DEFAULT_PLAN_APPROVAL,
  readManagerConfig,
} from "./manager-config";

const cfg = (manager: unknown) => () => ({ manager });
const LIMIT_DEFAULTS = {
  maxExchangesPerPause: 5,
  maxCommitments: 30,
  parkedAfterDays: 7,
  planApproval: "advise",
};

describe("readManagerConfig", () => {
  it("should default to 900 s and $300 when nothing is configured", () => {
    expect(readManagerConfig(() => undefined)).toEqual({
      heartbeatSec: DEFAULT_HEARTBEAT_SEC,
      dailyBudgetUsd: DEFAULT_DAILY_BUDGET_USD,
      ...LIMIT_DEFAULTS,
    });
    expect(DEFAULT_HEARTBEAT_SEC).toBe(900);
    expect(DEFAULT_DAILY_BUDGET_USD).toBe(300);
    expect(DEFAULT_MAX_EXCHANGES_PER_PAUSE).toBe(5);
    expect(DEFAULT_MAX_COMMITMENTS).toBe(30);
    expect(DEFAULT_PARKED_AFTER_DAYS).toBe(7);
  });

  it("should read both configured values", () => {
    expect(
      readManagerConfig(cfg({ heartbeatSec: 120, dailyBudgetUsd: 7.5 })),
    ).toEqual({ heartbeatSec: 120, dailyBudgetUsd: 7.5, ...LIMIT_DEFAULTS });
  });

  it("should accept the 60 s minimum and reject anything below it", () => {
    expect(readManagerConfig(cfg({ heartbeatSec: 60 })).heartbeatSec).toBe(60);
    expect(readManagerConfig(cfg({ heartbeatSec: 59 })).heartbeatSec).toBe(900);
    expect(readManagerConfig(cfg({ heartbeatSec: 0 })).heartbeatSec).toBe(900);
  });

  it("should fall back for a non-integer, string or negative heartbeat", () => {
    for (const v of [90.5, "120", -120, null, NaN]) {
      expect(readManagerConfig(cfg({ heartbeatSec: v })).heartbeatSec).toBe(
        900,
      );
    }
  });

  it("should fall back for a zero, negative, string or infinite budget", () => {
    for (const v of [0, -5, "20", null, Infinity, NaN]) {
      expect(readManagerConfig(cfg({ dailyBudgetUsd: v })).dailyBudgetUsd).toBe(
        300,
      );
    }
  });

  it("should judge each key on its own", () => {
    expect(
      readManagerConfig(cfg({ heartbeatSec: "bad", dailyBudgetUsd: 3 })),
    ).toEqual({ heartbeatSec: 900, dailyBudgetUsd: 3, ...LIMIT_DEFAULTS });
  });

  it("should tolerate a missing, non-object or malformed config", () => {
    for (const raw of [null, 5, "x", [], { manager: 5 }, { manager: null }]) {
      expect(readManagerConfig(() => raw)).toEqual({
        heartbeatSec: 900,
        dailyBudgetUsd: 300,
        ...LIMIT_DEFAULTS,
      });
    }
  });

  it("should read each limit key when it is a positive integer", () => {
    expect(
      readManagerConfig(
        cfg({
          maxExchangesPerPause: 3,
          maxCommitments: 10,
          parkedAfterDays: 2,
        }),
      ),
    ).toMatchObject({
      maxExchangesPerPause: 3,
      maxCommitments: 10,
      parkedAfterDays: 2,
    });
  });

  it("should fall back for a non-positive or non-integer limit key", () => {
    for (const v of [0, -1, 2.5, "5", null, NaN, Infinity]) {
      expect(
        readManagerConfig(
          cfg({
            maxExchangesPerPause: v,
            maxCommitments: v,
            parkedAfterDays: v,
          }),
        ),
      ).toMatchObject(LIMIT_DEFAULTS);
    }
  });

  it("should read planApproval as decide only for the exact string decide", () => {
    expect(
      readManagerConfig(cfg({ planApproval: "decide" })).planApproval,
    ).toBe("decide");
    for (const v of ["advise", "Decide", "", 1, null, true, undefined]) {
      expect(readManagerConfig(cfg({ planApproval: v })).planApproval).toBe(
        "advise",
      );
    }
    expect(DEFAULT_PLAN_APPROVAL).toBe("advise");
  });
});
