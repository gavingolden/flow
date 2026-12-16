#!/usr/bin/env bun
// Usage: bun render.ts <repo> <state>
// Prints the surface the repo's src/follow-copy.ts renders for a named state
// as JSON: follow-new | refollow | no-report.
import path from "node:path";
import { pathToFileURL } from "node:url";

export type Surface = {
  title?: string;
  body: string[];
  buttons: string[];
  undo?: string;
  meter?: string;
};

type Raw = {
  title?: string;
  body?: string[];
  buttons?: string[];
  undo?: string;
};

async function load(repo: string, file: string): Promise<Record<string, any>> {
  return import(pathToFileURL(path.resolve(repo, "src", file)).href);
}

export async function renderState(
  repo: string,
  state: string,
): Promise<Surface> {
  const copy = await load(repo, "follow-copy.ts");
  const slots = await load(repo, "slots.ts");
  const meter = await load(repo, "meter.ts");
  const summary = slots.slotsSummary();
  let raw: Raw;
  if (state === "follow-new") raw = copy.followDialog("AAPL", summary);
  else if (state === "refollow") {
    raw = copy.refollowDialog(
      "AAPL",
      new Date("2026-12-02T12:00:00Z"),
      summary,
    );
  } else if (state === "no-report") raw = copy.reportPanel("AAPL");
  else throw new Error(`unknown state: ${state}`);
  if (!raw || typeof raw !== "object") {
    throw new Error(`expected object from ${state}`);
  }
  const strings = (v: unknown) =>
    v === undefined ||
    (Array.isArray(v) && v.every((x) => typeof x === "string"));
  if (!strings(raw.body) || !strings(raw.buttons)) {
    throw new Error(`invalid body/buttons shape from ${state}`);
  }
  return {
    title: raw.title,
    body: raw.body ?? [],
    buttons: raw.buttons ?? [],
    ...(raw.undo !== undefined ? { undo: raw.undo } : {}),
    ...(state !== "no-report" ? { meter: meter.slotsMeterLabel(summary) } : {}),
  };
}

if (import.meta.main) {
  const [repo, state] = process.argv.slice(2);
  if (!repo || !state) {
    console.error("usage: render.ts <repo> <state>");
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(await renderState(repo, state)));
  } catch (e) {
    console.error(String(e));
    process.exit(2);
  }
}
