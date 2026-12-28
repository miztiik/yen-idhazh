/** Which grouping settings does a run use: the committed ones with the newest adopted trial settings applied? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { TreeSettingTrialsRowReadContracts, type TreeSettingTrialsRow } from "@idhazh/common-contracts";
import {
  applyTreeSetting, parseScorer, readScorerInForce, readSettingInForce, type AppliedSettings,
} from "./decide-tree-trial";
import { loadQualitySettings } from "./declare-quality-settings";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { readDayRows } from "./file-run-rows";
import { utcDayBefore } from "./read-judged-cases";

export async function readSettingsInForce(
  root: string, settings: TrackTopicsSettings, today = new Date().toISOString().slice(0, 10),
): Promise<AppliedSettings> {
  const { judged } = await loadQualitySettings(root);
  if (judged === null) return settings;
  const days = Array.from({ length: judged.lookback_days + 1 }, (_, back) => utcDayBefore(today, judged.lookback_days - back));
  try {
    const trials = await readDayRows<TreeSettingTrialsRow>(root, "tree-setting-trials", TreeSettingTrialsRowReadContracts, days);
    const applied = applyTreeSetting(
      applyTreeSetting(settings, readSettingInForce(trials, "event")), readSettingInForce(trials, "topic"));
    const scorer = settings.tree.scorer_enforced ? readScorerInForce(trials) : null;
    return scorer === null ? applied : { ...applied, scorer: parseScorer(scorer) };
  } catch (error) {
    // The run goes on with the committed settings; the adopted step applies once its rows read again.
    writeLogLine(`::warning title=Topic settings::The adopted trial setting was not read (${
      error instanceof Error ? error.name : "unknown"})`);
    return settings;
  }
}
