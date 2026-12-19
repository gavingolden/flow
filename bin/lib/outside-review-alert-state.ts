/**
 * The cache behind `outside-review-alert.ts`: which causes were announced and
 * how many repeatable failures each model has had in a row. Nothing here
 * decides wording or whether to notify.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { flowCacheDir } from "./paths";

export const ALERT_REPEAT_MS = 24 * 3_600_000;

export type AlertState = {
  announced: Record<string, string>;
  repeats: Record<string, number>;
};

export const emptyAlertState = (): AlertState => ({
  announced: {},
  repeats: {},
});

export const defaultStateFile = (): string =>
  path.join(flowCacheDir(), "outside-review-alerts.json");

export function loadAlertState(file: string): AlertState | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      announced?: unknown;
      repeats?: unknown;
    };
    const state = emptyAlertState();
    if (typeof raw.announced === "object" && raw.announced !== null) {
      for (const [k, v] of Object.entries(raw.announced)) {
        if (typeof v === "string") state.announced[k] = v;
      }
    }
    if (typeof raw.repeats === "object" && raw.repeats !== null) {
      for (const [k, v] of Object.entries(raw.repeats)) {
        if (typeof v === "number") state.repeats[k] = v;
      }
    }
    return state;
  } catch {
    return null;
  }
}

export function saveAlertState(file: string, state: AlertState): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export const isLive = (iso: string, now: Date): boolean => {
  const at = Date.parse(iso);
  return !Number.isNaN(at) && now.getTime() - at < ALERT_REPEAT_MS;
};

// Usage limits, unrecognised failures and a rejected answer format come and go
// beside successes (or are bugs a success does not fix), so a success never
// re-arms them. `spawn-failed` clears on any success: any success proves agy
// starts, whatever the model.
export function clearForSuccess(
  state: AlertState,
  model: string | null,
): boolean {
  const m = model ?? "";
  let changed = false;
  for (const key of Object.keys(state.announced)) {
    const clears =
      key === "signed-out" ||
      key === "not-installed" ||
      key === "spawn-failed" ||
      key === `model-gone:${m}` ||
      (key.startsWith("repeat:") && key.endsWith(`:${m}`));
    if (clears) {
      delete state.announced[key];
      changed = true;
    }
  }
  for (const key of Object.keys(state.repeats)) {
    if (key.endsWith(`:${m}`)) {
      delete state.repeats[key];
      changed = true;
    }
  }
  return changed;
}

export function hasClearable(state: AlertState, model: string | null): boolean {
  return clearForSuccess(
    { announced: { ...state.announced }, repeats: { ...state.repeats } },
    model,
  );
}
