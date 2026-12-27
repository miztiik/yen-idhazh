/** Which topic clustering setting is tried next, and does a tried one beat the one in force? */
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TreeSetting } from "./decide-tree-trial";
import type { Comparison } from "./score-reference-groups";

/** The sweep's clustering settings other than the one in force. */
export function listTopicCandidates(topics: TrackTopicsSettings["topics"]): TreeSetting[] {
  const { min_cluster_size, min_samples } = topics.hdbscan;
  return topics.sweep
    .filter(one => one.min_cluster_size !== min_cluster_size || one.min_samples !== min_samples)
    .map(hdbscan => ({ topics: { hdbscan } }));
}

type Band = { at_least?: number | undefined; at_most?: number | undefined } | null;

/** How far a share lies outside its band; 0 inside it. */
const outside = (share: number, band: Band) =>
  Math.max(0, (band?.at_least ?? -Infinity) - share, share - (band?.at_most ?? Infinity));

/**
 * Adopt a candidate only when its odd-one-out gain on tune is surely above zero, no veto is worse and the holdout
 * window no trial replays does not get worse. The two sides answer different questions, so nothing is paired.
 */
export function decideTopicTrial(input: {
  tune: ReadonlyMap<string, Comparison>;
  holdout: ReadonlyMap<string, Comparison>;
  /** Each window's share of stories in no topic. */
  unplaced: readonly { current: number; candidate: number }[];
  band: Band;
  /** The share of the current topics on tune that would keep their ID. */
  retention: number;
  minRetention: number;
}): { status: "active" | "held"; reason: string; gain: number | null; gain_low: number | null; gain_high: number | null } {
  const climb = input.tune.get("topic_intruder_accuracy");
  const decided = (status: "active" | "held", reason: string) => ({
    status, reason, gain: climb?.gain ?? null, gain_low: climb?.low ?? null, gain_high: climb?.high ?? null,
  });
  if (climb === undefined) return decided("held", "no judged tune question to score");
  if (climb.low <= 0) return decided("held", "the interval of the gain reaches zero");
  // A higher duplicate share is worse, so only a gain surely above zero vetoes it.
  if ((input.tune.get("topic_duplicate_share")?.low ?? 0) > 0) return decided("held", "duplicate topics got worse");
  if (input.unplaced.some(share => outside(share.candidate, input.band) > outside(share.current, input.band))) {
    return decided("held", "the unplaced share moved further outside its band");
  }
  if (input.retention < input.minRetention) return decided("held", "too few topics would keep their ID");
  const check = input.holdout.get("topic_intruder_accuracy");
  if (check === undefined) return decided("held", "no judged holdout question to check");
  if (check.gain < 0) return decided("held", "worse on the holdout window");
  return decided("active", "beat the setting in force, with no veto or holdout worse");
}
