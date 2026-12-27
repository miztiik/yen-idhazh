/** What does one story cluster measure against one candidate event? */
import { cosine } from "./compare-vectors";
import { countSharedNames, type Name } from "./count-shared-names";
import type { JoinFeatures } from "./declare-join-scorer";
import type { CandidateScore } from "./join-story-cluster";
import type { TermRow } from "./weigh-class-terms";
import { weighSharedEntities, type NameRarity } from "./weigh-shared-entities";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The UTC days an action fell on. */
export type Period = { from: string; to: string };

/** The words, names, places and action period one side of a join states. */
export type JoinSide = {
  names: readonly Name[];
  terms: TermRow;
  places: readonly Name[];
  period: Period | null;
};
export type ArrivingSide = JoinSide & { centroid: readonly number[]; first_at: number };
export type EventSide = JoinSide & {
  /** The sum of its contributions' meaning vectors, and how many. */
  sum: readonly number[];
  count: number;
  last_report_at: number;
  /** How long its own rhythm of reports takes to fade, in days. */
  tau_days: number;
};

function cosineOfTerms(left: TermRow, right: TermRow): number {
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (const [term, weight] of left) {
    leftNorm += weight * weight;
    dot += weight * (right.get(term) ?? 0);
  }
  for (const weight of right.values()) rightNorm += weight * weight;
  return leftNorm === 0 || rightNorm === 0 ? 0 : dot / Math.sqrt(leftNorm * rightNorm);
}

const matchPlaces = (left: readonly Name[], right: readonly Name[]) =>
  left.length === 0 || right.length === 0 ? 0 : countSharedNames(left, right) > 0 ? 1 : -1;

const overlapPeriods = (left: Period | null, right: Period | null) =>
  left === null || right === null ? 0 : left.from <= right.to && right.from <= left.to ? 1 : -1;

export function measureJoinFeatures(input: {
  score: Pick<CandidateScore, "founder_similarity" | "similarity">;
  /** The best other candidate's similarity, 0 standing for none. */
  runnerUp: number;
  cluster: ArrivingSide;
  event: EventSide;
  rarity: NameRarity;
}): JoinFeatures {
  const { score, cluster, event } = input;
  const length = Math.hypot(...event.sum);
  const gap = cluster.first_at - event.last_report_at;
  return {
    founder_similarity: score.founder_similarity,
    similarity: score.similarity,
    // For unit member vectors, the mean of their cosines is the cosine to their sum times its length over the count.
    member_similarity: event.count === 0 ? 0 : cosine(cluster.centroid, event.sum) * length / event.count,
    term_similarity: cosineOfTerms(cluster.terms, event.terms),
    shared_entity_weight: weighSharedEntities(cluster.names, event.names, input.rarity).covered,
    place_match: matchPlaces(cluster.places, event.places),
    time_overlap: overlapPeriods(cluster.period, event.period),
    publication_gap_hours: gap / HOUR_MS,
    silence_ratio: Math.log1p(Math.max(0, gap) / DAY_MS / event.tau_days),
    margin: score.similarity - input.runnerUp,
  };
}
