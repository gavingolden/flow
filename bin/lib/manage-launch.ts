import { readManagerConfig } from "./manager-config";
import { MEDIAN_RUN_COST_USD } from "./manager-limits";
import type { ReadConfigFile } from "./modules-config";
import { managerAddDirs } from "./manage-checkin";
import type { ManagerRecord } from "./manager-record";
import { stateInScope } from "./manager-scope";
import {
  pluginBinPath,
  pluginDirArgs,
  scanPluginRoots,
  withPluginPath,
} from "./plugin-root";
import { FINISHED_PHASE_SET, type PipelineState } from "./state";

export function launchCommand(
  record: ManagerRecord,
  settingsPath: string,
  env: NodeJS.ProcessEnv,
): string[] {
  const roots = scanPluginRoots();
  const nextPath = withPluginPath(pluginBinPath(roots), env.PATH ?? "");
  return [
    "env",
    "-u",
    "FLOW_SLUG",
    "-u",
    "FLOW_PIPELINE",
    "FLOW_MANAGER=1",
    `FLOW_MANAGER_REPO=${record.repo}`,
    ...(env.FLOW_NOTIFY !== undefined
      ? [`FLOW_NOTIFY=${env.FLOW_NOTIFY}`]
      : []),
    ...(nextPath !== undefined ? [`PATH=${nextPath}`] : []),
    "claude",
    "--name",
    record.window,
    ...managerAddDirs().flatMap((d) => ["--add-dir", d]),
    ...pluginDirArgs(roots),
    "--model",
    record.model,
    "--effort",
    record.effort,
    "--settings",
    settingsPath,
  ];
}

const usd = (n: number): string =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export function drivingLine(open: number, read?: ReadConfigFile): string {
  const cfg = readManagerConfig(read);
  const plans =
    cfg.planApproval === "decide"
      ? "Plans: the manager may approve (manager.planApproval: decide). "
      : "Plans: the manager advises and you approve (manager.planApproval: advise). ";
  return (
    `flow manage: driving covers ${open} open pipeline${open === 1 ? "" : "s"}. ` +
    `Ceilings: ${cfg.maxCommitments} runs (about $${usd(cfg.maxCommitments * MEDIAN_RUN_COST_USD)} at the median run cost of $${MEDIAN_RUN_COST_USD}) ` +
    `and $${cfg.dailyBudgetUsd} of decision calls a day. ` +
    plans +
    "Add --watch to start it without sending."
  );
}

export const openIn = (scopes: string[], states: PipelineState[]): number =>
  states.filter(
    (s) =>
      !FINISHED_PHASE_SET.has(s.phase) &&
      stateInScope(s, {
        version: 1,
        scopes,
        updatedAt: "",
        source: "cli",
      }),
  ).length;
