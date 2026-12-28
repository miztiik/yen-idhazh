/** Which grouping setting or join scorer is in force, which event-join step is tried next, and does a tried one win? */
import type { TreeSettingTrialsRow } from "@idhazh/common-contracts";
import type { MetricLevel } from "@idhazh/common-contracts/config-files/topic-metrics";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { z } from "zod";
import type { StoryNameRule } from "./declare-fact-settings";
import { JoinScorerSchema, type JoinScorer } from "./declare-join-scorer";
import type { JudgedSettings } from "./declare-quality-settings";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { Comparison, TreeLabels } from "./score-reference-groups";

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
 * The committed settings at the reference floors. Only a commit moves them, so the missed joins measured from them
 * cannot drift up as trial settings are adopted.
 */
export function applyReferenceFloors(
  settings: TrackTopicsSettings, floors: JudgedSettings["missed_join_ceiling"]["reference_floors"],
): TrackTopicsSettings {
  const { founder_floor, ...events } = floors;
  return { ...settings, events: { ...settings.events, ...events }, tree: { ...settings.tree, founder_floor } };
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

/** What a fall in wrong joins must meet before it adopts a setting or scorer. */
export type AdoptionLimits = {
  /** A window replayed at the reference floors, whose missed joins the ceiling starts from. */
  reference: TreeLabels;
  maxMissedRise: number;
  /** Judged joins to another event the fall must be measured on. */
  minDifferentCases: number;
};

/**
 * Why a setting or scorer misses too many judged joins, or null: it may miss at most `maxRise` more than the reference
 * floors miss on the same cases, the comparison's current side.
 */
export function findMissedJoinBreach(againstReference: ReadonlyMap<string, Comparison>, maxRise: number): string | null {
  const missed = againstReference.get("event_missed_join_share");
  // The tolerance keeps a share exactly at the ceiling from failing on rounding.
  if (missed === undefined || missed.candidate <= missed.current + maxRise + 1e-9) return null;
  return `missed joins ${percent(missed.candidate)}, over the ceiling of ${percent(missed.current + maxRise)}`;
}

/**
 * Adopt a candidate only when enough judged joins to another event show it surely joins fewer of them on tune, it
 * stays under the missed-join ceiling, no veto is surely worse and the holdout window no trial replays joins no more
 * different events. The gain is the fall in the wrong-join share, so above zero is better.
 */
export function decideEventTrial(input: {
  tune: ReadonlyMap<string, Comparison>;
  /** The candidate against the reference floors, on the same tune cases. */
  tuneAgainstReference: ReadonlyMap<string, Comparison>;
  holdout: ReadonlyMap<string, Comparison>;
  weakest: { current: Interval | null; candidate: Interval | null };
  maxMissedJoinRise: number;
  /** Tune cases judged to be joins to another event, which the wrong-join share is measured on. */
  tuneDifferentCases: number;
  minDifferentCases: number;
}): { status: "active" | "held"; reason: string; gain: number | null; gain_low: number | null; gain_high: number | null } {
  const wrong = input.tune.get("event_wrong_join_share");
  // `0 -` keeps a setting that changes nothing at 0 rather than -0.
  const decided = (status: "active" | "held", reason: string) => ({
    status, reason, gain: wrong === undefined ? null : 0 - wrong.gain,
    gain_low: wrong === undefined ? null : 0 - wrong.high, gain_high: wrong === undefined ? null : 0 - wrong.low,
  });
  // A resample with no join to another event has no share, so a few cases make a gain look certain: file none.
  if (input.tuneDifferentCases < input.minDifferentCases) {
    const reason = `${input.tuneDifferentCases} of ${input.minDifferentCases} judged tune cases of two events`;
    return { status: "held", reason, gain: null, gain_low: null, gain_high: null };
  }
  if (wrong === undefined) return decided("held", "no judged tune case to score");
  if (wrong.high >= 0) return decided("held", "the interval of the gain reaches zero");
  const breach = findMissedJoinBreach(input.tuneAgainstReference, input.maxMissedJoinRise);
  if (breach !== null) return decided("held", breach);
  for (const veto of ["event_ceaf_e_f1", "event_count_ratio"]) {
    if ((input.tune.get(veto)?.high ?? 0) < 0) return decided("held", `${veto} got worse`);
  }
  const { current, candidate } = input.weakest;
  if (current !== null && candidate !== null && candidate.high < current.low) {
    return decided("held", "the weakest link got worse");
  }
  const check = input.holdout.get("event_wrong_join_share");
  if (check === undefined) return decided("held", "no judged holdout case to check");
  if (check.gain > 0) return decided("held", "worse on the holdout window");
  return decided("active", "beat the setting in force, with no veto or holdout worse");
}
