/** What does one story cluster measure against one candidate event? */
import { compareExplicitDates } from "../../cluster-stories/src/compare-event-anchors";
import { cosine } from "./compare-vectors";
import type { JoinFeatures } from "./declare-join-scorer";
import type { CandidateScore } from "./join-story-cluster";
import type { StatedAnchors } from "./read-stated-anchors";
import type { TermRow } from "./weigh-class-terms";
import { weighSharedEntities, type NameRarity } from "./weigh-shared-entities";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** What one side of a join states, and its words and names weighed. */
export type JoinSide = StatedAnchors & { terms: TermRow };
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

/** 1 when both name a place in common, -1 when both name places and none match, 0 when either names none. */
const matchPlaces = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
  left.size === 0 || right.size === 0 ? 0 : [...left].some(place => right.has(place)) ? 1 : -1;

const DATE_MATCH = { match: 1, clash: -1, unknown: 0 } as const;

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
    time_overlap: DATE_MATCH[compareExplicitDates(cluster.dates, event.dates)],
    publication_gap_hours: gap / HOUR_MS,
    silence_ratio: Math.log1p(Math.max(0, gap) / DAY_MS / event.tau_days),
    margin: score.similarity - input.runnerUp,
  };
}
