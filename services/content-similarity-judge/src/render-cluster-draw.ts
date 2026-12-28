/** Turn sampled placements into the existing, verified Bun preparation bytes. */
import type { CouncilCell } from "@idhazh/common-contracts";
import type { ClusterDrawRequest, ClusterDrawResult } from "./declare-cluster-draw";
import { bisectRight, DrawSamplingSchema, type DrawAttempt } from "./declare-similarity-preparation";
import { recipeScorer } from "./identify-similarity-score";
import { readPairCsv, similaritySlots, verifyPreparedPairProvenance } from "./read-prepared-pairs";
import { shaText } from "./similarity-digests";
import { verifySimilarityDrawDeal } from "./verify-similarity-draw-deal";
import { similarityCsv, similarityPoolBytes, similaritySamplingBytes } from "./write-similarity-preparation-bytes";

export function renderClusterDraw({ request, key, result, cell, trial, cosineWeight, versions, feedback }: {
  request: { articles: readonly { article: Pick<ClusterDrawRequest["articles"][number]["article"], "item_id" | "source_url"> }[] };
  key: DrawAttempt; result: ClusterDrawResult; cell: CouncilCell; trial: boolean;
  cosineWeight: number; versions: string; feedback: DrawAttempt | undefined;
}) {
  const addresses = new Map(request.articles.map(({ article }) => [article.item_id, shaText(article.source_url)]));
  const { sampling, pairs, histogram } = result;
  const edges = sampling.slices.map(slice => slice.low), counts = edges.map(() => 0);
  const drawn = pairs.map(row => {
    const left = addresses.get(row.left), right = addresses.get(row.right);
    const index = bisectRight(edges, row.score) - 1;
    if (!left || !right || left === right || index < 0 || row.slice_rank !== counts[index]!) {
      throw new Error("Cluster draw pair does not match its admitted placement and slice");
    }
    counts[index]!++;
    const [leftUrl, rightUrl] = left < right ? [left, right] : [right, left];
    return {
      pair: {
        leftUrl,
        rightUrl,
        score: row.score,
        cosine: row.cosine,
        rescaledScore: row.rescaled_score,
        headline: row.headline,
        decisionStratum: row.decision_stratum,
        stratumEligibleCount: row.stratum_eligible_count,
        stratumSampledCount: row.stratum_sampled_count,
        stratumSamplingProbability: row.stratum_sampling_probability,
      },
      slice: { bucket: row.bucket, low: row.slice_low, high: row.slice_high },
      available: row.slice_pairs_available, judged: row.slice_pairs_judged,
      shard: row.deal_index % cell.shards, index, dealIndex: row.deal_index,
    };
  });
  let offset = 0;
  const offsets = counts.map(count => { const from = offset; offset += count; return from; });
  if (drawn.some((row, index) => row.dealIndex !== offsets[row.index]! + pairs[index]!.slice_rank)
    || result.skips.some(skip => !addresses.has(skip.item_id))) {
    throw new Error("Cluster draw provenance differs from its admitted placement window");
  }
  const csv = similarityCsv(drawn, sampling, cosineWeight, versions, recipeScorer(result.recipe));
  const rows = readPairCsv(csv);
  verifyPreparedPairProvenance(rows, cell);
  verifySimilarityDrawDeal(rows, sampling, cell.shards);
  const slots = similaritySlots(cell, trial);
  const files = [
    { path: slots.draw, bytes: csv },
    { path: slots.pool, bytes: similarityPoolBytes(key, histogram, result.decision_strata, result.slice_strata) },
  ];
  const ready = pairs.length > 0;
  if (ready) {
    const applied = result.feedback_outcomes.includes("applied");
    if (applied && feedback === undefined) throw new Error("Cluster draw used unverified allocation feedback");
    const declared = DrawSamplingSchema.parse({ ...sampling, feedback_source: applied ? feedback : null });
    files.push({ path: slots.sampling, bytes: similaritySamplingBytes(declared) });
  }
  return { ready, files };
}
