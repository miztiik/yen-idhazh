/** Which grouping setting is in force, which event-join step is tried next, and does a tried one beat it? */
import type { TreeSettingTrialsRow } from "@idhazh/common-contracts";
import type { MetricLevel } from "@idhazh/common-contracts/config-files/topic-metrics";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { z } from "zod";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { Comparison } from "./score-reference-groups";

const TreeSettingSchema = z.union([
  z.strictObject({
    events: z.strictObject({ link_similarity: z.number().min(0).max(1), anchored_similarity: z.number().min(0).max(1) }),
  }),
  z.strictObject({
    topics: z.strictObject({
      hdbscan: z.strictObject({ min_cluster_size: z.int().min(2), min_samples: z.int().positive() }),
    }),
  }),
]);
export type TreeSetting = z.infer<typeof TreeSettingSchema>;

export const parseTreeSetting = (text: string) => TreeSettingSchema.parse(JSON.parse(text));

export const encodeTreeSetting = (setting: TreeSetting) => canonicalSimilarityJson(TreeSettingSchema.parse(setting), false);

export function applyTreeSetting(settings: TrackTopicsSettings, setting: TreeSetting | null): TrackTopicsSettings {
  if (setting === null) return settings;
  if ("events" in setting) return { ...settings, events: { ...settings.events, ...setting.events } };
  return {
    ...settings, topics: { ...settings.topics, hdbscan: { ...settings.topics.hdbscan, ...setting.topics.hdbscan } },
  };
}

const newest = (rows: readonly TreeSettingTrialsRow[]) =>
  [...rows].sort((a, b) => b.date.localeCompare(a.date) || b.run_id.localeCompare(a.run_id))[0];

/** The newest setting a level adopted, or null when the committed config still holds. */
export function readSettingInForce(trials: readonly TreeSettingTrialsRow[], level: MetricLevel): TreeSetting | null {
  const active = newest(trials.filter(row => row.level === level && row.status === "active"));
  return active === undefined ? null : parseTreeSetting(active.setting);
}

/** Each trial's newest row, the trials still waiting for their cases first. */
export function listLatestTrials(trials: readonly TreeSettingTrialsRow[]): TreeSettingTrialsRow[] {
  const ids = [...new Set(trials.map(row => row.trial_id))];
  return ids.map(id => newest(trials.filter(row => row.trial_id === id))!);
}

/** One step of each join floor either way, the anchored floor never above the plain one. */
export function listEventCandidates(events: TrackTopicsSettings["events"], step: number): TreeSetting[] {
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  const { link_similarity: link, anchored_similarity: anchored } = events;
  return [[link - step, anchored], [link, anchored - step], [link + step, anchored], [link, anchored + step]]
    .map(([plain, named]) => ({ link_similarity: round(plain!), anchored_similarity: round(named!) }))
    .filter(one => one.anchored_similarity <= one.link_similarity && one.link_similarity <= 1 && one.anchored_similarity > 0)
    .map(one => ({ events: one }));
}

type Interval = { low: number; high: number };

/**
 * Adopt a candidate only when its gain on tune is surely above zero, no veto is surely worse and the holdout window
 * no trial replays does not get worse.
 */
export function decideEventTrial(input: {
  tune: ReadonlyMap<string, Comparison>;
  holdout: ReadonlyMap<string, Comparison>;
  weakest: { current: Interval | null; candidate: Interval | null };
}): { status: "active" | "held"; reason: string; gain: number | null; gain_low: number | null; gain_high: number | null } {
  const climb = input.tune.get("event_b_cubed_f1");
  const decided = (status: "active" | "held", reason: string) => ({
    status, reason, gain: climb?.gain ?? null, gain_low: climb?.low ?? null, gain_high: climb?.high ?? null,
  });
  if (climb === undefined) return decided("held", "no judged tune case to score");
  if (climb.low <= 0) return decided("held", "the interval of the gain reaches zero");
  for (const veto of ["event_ceaf_e_f1", "event_count_ratio"]) {
    if ((input.tune.get(veto)?.high ?? 0) < 0) return decided("held", `${veto} got worse`);
  }
  const { current, candidate } = input.weakest;
  if (current !== null && candidate !== null && candidate.high < current.low) {
    return decided("held", "the weakest link got worse");
  }
  const check = input.holdout.get("event_b_cubed_f1");
  if (check === undefined) return decided("held", "no judged holdout case to check");
  if (check.gain < 0) return decided("held", "worse on the holdout window");
  return decided("active", "beat the setting in force, with no veto or holdout worse");
}
