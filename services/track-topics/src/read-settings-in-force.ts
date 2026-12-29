/** Which grouping settings does a run use: the committed ones, the facts name rule and the newest adopted trials? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { TreeSettingTrialsRowReadContracts, type TreeSettingTrialsRow } from "@idhazh/common-contracts";
import {
  applyTreeSetting, parseScorer, readScorerInForce, readSettingInForce, type AppliedSettings,
} from "./decide-tree-trial";
import { loadTopicFactSettings } from "./declare-fact-settings";
import { loadQualitySettings } from "./declare-quality-settings";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { readDayRows } from "./file-run-rows";
import { utcDayBefore } from "./read-judged-cases";

/** The committed settings, with the facts name rule added while any workflow reads facts. */
export async function addFactNames(root: string, committed: TrackTopicsSettings): Promise<AppliedSettings> {
  const facts = await loadTopicFactSettings(root);
  return facts.workflows.length === 0 ? committed : { ...committed, fact_names: {
    name_labels: facts.name_labels, name_words: facts.name_words, name_fields: facts.name_fields,
  } };
}

export async function readSettingsInForce(
  root: string, committed: TrackTopicsSettings, today = new Date().toISOString().slice(0, 10),
): Promise<AppliedSettings> {
  const settings = await addFactNames(root, committed);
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
