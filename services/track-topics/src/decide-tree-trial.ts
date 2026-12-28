/** Which grouping setting or join scorer is in force, which event-join step is tried next, and does a tried one win? */
import type { TreeSettingTrialsRow } from "@idhazh/common-contracts";
import type { MetricLevel } from "@idhazh/common-contracts/config-files/topic-metrics";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { z } from "zod";
import type { StoryNameRule } from "./declare-fact-settings";
import { JoinScorerSchema, type JoinScorer } from "./declare-join-scorer";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { Comparison } from "./score-reference-groups";

const floor = z.number().min(0).max(1);
const TreeSettingSchema = z.union([
  z.strictObject({
    // The founder floor sits here so one adopted step carries every join floor; a row without it keeps the config's.
    events: z.strictObject({ link_similarity: floor, anchored_similarity: floor, founder_floor: floor.optional() }),
  }),
  z.strictObject({
    topics: z.strictObject({
      hdbscan: z.strictObject({ min_cluster_size: z.int().min(2), min_samples: z.int().positive() }),
    }),
  }),
  z.strictObject({ join_scorer: JoinScorerSchema }),
]);
export type TreeSetting = z.infer<typeof TreeSettingSchema>;

/**
 * The committed settings with the adopted trial settings applied; a scorer, when set, joins above the founder floor, and
 * the fact name rule, when set, adds facts names to each story's.
 */
export type AppliedSettings = TrackTopicsSettings & { scorer?: JoinScorer; fact_names?: StoryNameRule };

export const parseTreeSetting = (text: string) => TreeSettingSchema.parse(JSON.parse(text));

export const encodeTreeSetting = (setting: TreeSetting) => canonicalSimilarityJson(TreeSettingSchema.parse(setting), false);

export const isScorerSetting = (setting: TreeSetting): setting is { join_scorer: JoinScorer } => "join_scorer" in setting;

export function applyTreeSetting(settings: AppliedSettings, setting: TreeSetting | null): AppliedSettings {
  if (setting === null) return settings;
  if (isScorerSetting(setting)) return { ...settings, scorer: setting.join_scorer };
  if ("events" in setting) {
    const { founder_floor, ...events } = setting.events;
    return {
      ...settings, events: { ...settings.events, ...events },
      tree: founder_floor === undefined ? settings.tree : { ...settings.tree, founder_floor },
    };
  }
  return {
    ...settings, topics: { ...settings.topics, hdbscan: { ...settings.topics.hdbscan, ...setting.topics.hdbscan } },
  };
}

const newest = (rows: readonly TreeSettingTrialsRow[]) =>
  [...rows].sort((a, b) => b.date.localeCompare(a.date) || b.run_id.localeCompare(a.run_id))[0];

/** The newest setting step a level adopted, or null when the committed config still holds. */
export function readSettingInForce(trials: readonly TreeSettingTrialsRow[], level: MetricLevel): TreeSetting | null {
  const active = trials.filter(row => row.level === level && row.status === "active")
    .map(row => ({ row, setting: parseTreeSetting(row.setting) })).filter(one => !isScorerSetting(one.setting));
  return active.sort((a, b) => b.row.date.localeCompare(a.row.date) || b.row.run_id.localeCompare(a.row.run_id))[0]
    ?.setting ?? null;
}

/**
 * The newest adopted scorer whose own newest state is still active, so rolling one back restores the one before it;
 * null when the fixed rule joins.
 */
export function readScorerInForce(trials: readonly TreeSettingTrialsRow[]): TreeSettingTrialsRow | null {
  const adopted = listLatestTrials(trials)
    .filter(row => row.status === "active" && isScorerSetting(parseTreeSetting(row.setting)));
  return newest(adopted) ?? null;
}

export const parseScorer = (row: TreeSettingTrialsRow): JoinScorer => {
  const setting = parseTreeSetting(row.setting);
  if (!isScorerSetting(setting)) throw new Error(`Trial ${row.trial_id} holds no join scorer`);
  return setting.join_scorer;
};

/** Each trial's newest row, the trials still waiting for their cases first. */
export function listLatestTrials(trials: readonly TreeSettingTrialsRow[]): TreeSettingTrialsRow[] {
  const ids = [...new Set(trials.map(row => row.trial_id))];
  return ids.map(id => newest(trials.filter(row => row.trial_id === id))!);
}

/**
 * One step of each join floor either way, the anchored floor never above the plain one and a stepped founder floor
 * never above the anchored one. While a scorer joins, only the founder floor still decides a join, so only it steps.
 */
export function listEventCandidates(settings: AppliedSettings, step: number): TreeSetting[] {
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  const { link_similarity: link, anchored_similarity: anchored } = settings.events;
  const founder = settings.tree.founder_floor;
  const plain = [[link - step, anchored], [link, anchored - step], [link + step, anchored], [link, anchored + step]]
    .map(([linked, named]) => ({ link_similarity: linked!, anchored_similarity: named!, founder_floor: founder }))
    .filter(one => one.anchored_similarity <= one.link_similarity && one.link_similarity <= 1 && one.anchored_similarity > 0);
  const founding = [founder - step, founder + step]
    .filter(value => value > 0 && value <= anchored)
    .map(value => ({ link_similarity: link, anchored_similarity: anchored, founder_floor: value }));
  return [...settings.scorer === undefined ? plain : [], ...founding].map(one => ({ events: {
    link_similarity: round(one.link_similarity), anchored_similarity: round(one.anchored_similarity),
    founder_floor: round(one.founder_floor),
  } }));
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
