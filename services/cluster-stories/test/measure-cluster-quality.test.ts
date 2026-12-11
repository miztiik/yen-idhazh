import { expect, test } from "bun:test";
import { ClusterInputError } from "../src/cluster-errors";
import {
  measureClusterQuality,
  measureClusterTopology,
  measureExtrinsicQuality,
  overlapPairMetrics,
  partitionToMembership,
} from "../src/measure-cluster-quality";

function buildAnalyticalTwelveItemGeometry() {
  // Exact unit vectors in R^11:
  // Every grouped vector scales a rational unit vector in R^10 by 4/5 and places +3/5 on axis 10.
  // Singletons sit at +e_10 and -e_10, producing exact rational distances and tie-free k=10 hubness.
  const scale = 4 / 5;
  const hubCoord = 3 / 5;
  const vectors = new Map<string, number[]>();

  const c1Coords = [
    [13 / 19, 8 / 19, 8 / 19, 8 / 19],
    [8 / 19, 13 / 19, 8 / 19, 8 / 19],
    [8 / 19, 8 / 19, 13 / 19, 8 / 19],
    [8 / 19, 8 / 19, 8 / 19, 13 / 19],
  ];
  c1Coords.forEach((coords, idx) => {
    const row = Array<number>(11).fill(0);
    for (let i = 0; i < 4; i++) row[i] = scale * coords[i]!;
    row[10] = hubCoord;
    vectors.set(`c1-${idx + 1}`, row);
  });

  const c2Coords = [
    [2 / 3, 2 / 3, 1 / 3],
    [2 / 3, 1 / 3, 2 / 3],
    [1 / 3, 2 / 3, 2 / 3],
  ];
  c2Coords.forEach((coords, idx) => {
    const row = Array<number>(11).fill(0);
    for (let i = 0; i < 3; i++) row[4 + i] = scale * coords[i]!;
    row[10] = hubCoord;
    vectors.set(`c2-${idx + 1}`, row);
  });

  const c3Coords = [
    [7 / 11, 6 / 11, 6 / 11],
    [6 / 11, 7 / 11, 6 / 11],
    [6 / 11, 6 / 11, 7 / 11],
  ];
  c3Coords.forEach((coords, idx) => {
    const row = Array<number>(11).fill(0);
    for (let i = 0; i < 3; i++) row[7 + i] = scale * coords[i]!;
    row[10] = hubCoord;
    vectors.set(`c3-${idx + 1}`, row);
  });

  const s1 = Array<number>(11).fill(0);
  s1[10] = 1;
  vectors.set("s1", s1);

  const s2 = Array<number>(11).fill(0);
  s2[10] = -1;
  vectors.set("s2", s2);

  const goldClusters = [
    ["c1-1", "c1-2", "c1-3", "c1-4"],
    ["c2-1", "c2-2", "c2-3"],
    ["c3-1", "c3-2", "c3-3"],
    ["s1"],
    ["s2"],
  ];

  return { vectors, goldClusters };
}

test("reproduces closed-form analytical intrinsic and extrinsic metrics within 1e-9", () => {
  const { vectors, goldClusters } = buildAnalyticalTwelveItemGeometry();
  const goldReport = measureClusterQuality({
    vectors,
    predictedClusters: goldClusters,
    goldClusters,
  });

  // Exact rational Silhouette values:
  // Intra distances: d1 = 16/361, d2 = 16/225, d3 = 16/3025; nearest external cluster is s1 at b = 2/5.
  const expectedSilGrouped = (4 * (321 / 361) + 3 * (37 / 45) + 3 * (597 / 605)) / 10;
  const expectedSilAll = (10 / 12) * expectedSilGrouped;

  // Exact Davies-Bouldin over the 3 multi-item clusters:
  // In c1: 4 coords each equal (4/5)*(37/19) = 148/95; axis 10 equals 4*(3/5) = 12/5.
  const normSum1 = Math.hypot(2 * (148 / 95), 12 / 5);
  const scatter1 = 1 - normSum1 / 4;

  const normSum2 = Math.hypot(Math.sqrt(3) * (4 / 5) * (5 / 3), 9 / 5);
  const scatter2 = 1 - normSum2 / 3;

  const normSum3 = Math.hypot(Math.sqrt(3) * (4 / 5) * (19 / 11), 9 / 5);
  const scatter3 = 1 - normSum3 / 3;

  const sep12 = 1 - ((12 / 5) * (9 / 5)) / (normSum1 * normSum2);
  const sep13 = 1 - ((12 / 5) * (9 / 5)) / (normSum1 * normSum3);
  const sep23 = 1 - ((9 / 5) * (9 / 5)) / (normSum2 * normSum3);
  const expectedDbi = (
    Math.max((scatter1 + scatter2) / sep12, (scatter1 + scatter3) / sep13)
    + Math.max((scatter2 + scatter1) / sep12, (scatter2 + scatter3) / sep23)
    + Math.max((scatter3 + scatter1) / sep13, (scatter3 + scatter2) / sep23)
  ) / 3;

  // Exact Calinski-Harabasz from ANOVA identity Tr(T) = Tr(B) + Tr(W):
  // ||mu_1||^2 = (normSum1 / 4)^2, ||mu_2||^2 = (normSum2 / 3)^2, ||mu_3||^2 = (normSum3 / 3)^2, singletons = 1.
  const traceWithin = (4 - normSum1 * normSum1 / 4)
    + (3 - normSum2 * normSum2 / 3)
    + (3 - normSum3 * normSum3 / 3);
  const globalSumSq = 4 * Math.pow(148 / 95, 2)
    + 3 * Math.pow(4 / 3, 2)
    + 3 * Math.pow(76 / 55, 2)
    + Math.pow(10 * (3 / 5) + 1 - 1, 2);
  const totalTrace = 12 - globalSumSq / 12;
  const traceBetween = totalTrace - traceWithin;
  const expectedCh = (traceBetween / traceWithin) * ((12 - 5) / (5 - 1));

  // Exact DBCV: constant intra-cluster distances give core_dist = d_m and DSC = d_m; cross-cluster DSPC = 16/25.
  const expectedDbcv = (4 / 12) * (336 / 361) + (3 / 12) * (8 / 9) + (3 / 12) * (120 / 121);

  // Exact k=10 hubness skewness: N_10 = [11 x 10, 10 x 1, 0 x 1], mu = 10, var = 55/6, m3 = -165/2.
  const expectedHubness = (-165 / 2) / Math.pow(55 / 6, 1.5);

  expect(Math.abs(goldReport.topology.silhouette_grouped! - expectedSilGrouped)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.topology.silhouette_all! - expectedSilAll)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.topology.davies_bouldin_index! - expectedDbi)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.topology.calinski_harabasz_index! - expectedCh)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.topology.dbcv_index! - expectedDbcv)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.topology.hubness_skewness_k10! - expectedHubness)).toBeLessThan(1e-9);

  expect(goldReport.extrinsic).not.toBeNull();
  expect(Math.abs(goldReport.extrinsic!.b_cubed_precision - 1)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.extrinsic!.b_cubed_recall - 1)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.extrinsic!.b_cubed_f1 - 1)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.extrinsic!.ceaf_e_f1 - 1)).toBeLessThan(1e-9);
  expect(Math.abs(goldReport.extrinsic!.overlap_pair_f1! - 1)).toBeLessThan(1e-9);
  expect(goldReport.extrinsic!.mixed_event_cluster_rate).toBe(0);

  // Mixed-event bridge fixture: c2 and c3 collapse together while c1 splits into 3 + 1.
  const bridgedPrediction = [
    ["c1-1", "c1-2", "c1-3"],
    ["c1-4"],
    ["c2-1", "c2-2", "c2-3", "c3-1", "c3-2", "c3-3"],
    ["s1"],
    ["s2"],
  ];
  const bridged = measureExtrinsicQuality(bridgedPrediction, goldClusters);
  expect(Math.abs(bridged.b_cubed_precision - 0.75)).toBeLessThan(1e-9);
  expect(Math.abs(bridged.b_cubed_recall - 0.875)).toBeLessThan(1e-9);
  expect(Math.abs(bridged.b_cubed_f1 - 21 / 26)).toBeLessThan(1e-9);
  expect(Math.abs(bridged.ceaf_e_f1 - 74 / 105)).toBeLessThan(1e-9);
  expect(Math.abs(bridged.overlap_pair_f1! - 0.6)).toBeLessThan(1e-9);
  expect(Math.abs(bridged.mixed_event_cluster_rate - 0.5)).toBeLessThan(1e-9);
});

test("matches Python story_dataset/metrics.py overlap_pair_metrics on overlapping and disjoint sets", () => {
  // Exact overlapping membership case verified against Python overlap_pair_metrics:
  // Articles a, b, c, d where b belongs to two gold stories (s1 and s2).
  // Gold pairs: (a,b)=1, (a,c)=0, (a,d)=0, (b,c)=1, (b,d)=0, (c,d)=0 -> shared=2, disjoint=4.
  // Predicted: a,b,c in p1; d in p2 -> (a,b)=TP, (b,c)=TP, (a,c)=FP, others=TN -> P=2/3, R=1, F1=0.8.
  const gold = new Map<string, Set<string>>([
    ["a", new Set(["s1"])],
    ["b", new Set(["s1", "s2"])],
    ["c", new Set(["s2"])],
    ["d", new Set(["s3"])],
  ]);
  const predicted = new Map<string, Set<string>>([
    ["a", new Set(["p1"])],
    ["b", new Set(["p1"])],
    ["c", new Set(["p1"])],
    ["d", new Set(["p2"])],
  ]);
  const metrics = overlapPairMetrics(gold, predicted);
  expect(metrics).toEqual({
    overlap_pair_precision: 2 / 3,
    overlap_pair_recall: 1,
    overlap_pair_f1: (2 * (2 / 3) * 1) / ((2 / 3) + 1),
    shared_gold_pairs: 2,
    disjoint_gold_pairs: 4,
  });

  // Zero-predicted-pair case: TP + FP === 0 yields precision 0 and F1 0 without NaN.
  const allSingletons = partitionToMembership([["a"], ["b"], ["c"], ["d"]]);
  expect(overlapPairMetrics(gold, allSingletons)).toEqual({
    overlap_pair_precision: 0,
    overlap_pair_recall: 0,
    overlap_pair_f1: 0,
    shared_gold_pairs: 2,
    disjoint_gold_pairs: 4,
  });

  expect(() => overlapPairMetrics(allSingletons, predicted)).toThrow(ClusterInputError);
  expect(() => overlapPairMetrics(
    partitionToMembership([["a", "b", "c", "d"]]),
    predicted,
  )).toThrow(ClusterInputError);
  expect(() => overlapPairMetrics(new Map([["a", new Set()]]), new Map([["a", new Set(["p1"])]])))
    .toThrow(ClusterInputError);
});

test("remains invariant to cluster and member ordering and returns null on degenerate topologies", () => {
  const { vectors, goldClusters } = buildAnalyticalTwelveItemGeometry();
  const baseline = measureClusterTopology(vectors, goldClusters);
  const reversed = [...goldClusters].reverse().map(members => [...members].reverse());
  expect(measureClusterTopology(vectors, reversed)).toEqual(baseline);

  // Single-cluster window (k = 1) and all-singleton window (k = N) return null for undefined ratios.
  const smallVectors = new Map<string, number[]>([
    ["a", [1, 0]],
    ["b", [1, 0]],
    ["c", [0, 1]],
  ]);
  expect(measureClusterTopology(smallVectors, [["a", "b", "c"]])).toEqual({
    silhouette_grouped: null,
    silhouette_all: null,
    davies_bouldin_index: null,
    calinski_harabasz_index: null,
    dbcv_index: null,
    hubness_skewness_k10: null,
  });
  expect(measureClusterTopology(smallVectors, [["a"], ["b"], ["c"]])).toEqual({
    silhouette_grouped: null,
    silhouette_all: null,
    davies_bouldin_index: null,
    calinski_harabasz_index: null,
    dbcv_index: null,
    hubness_skewness_k10: null,
  });

  // Zero within-cluster dispersion (identical duplicate vectors) returns null CH rather than Infinity,
  // and coincident multi-item centroids return null DBI rather than Infinity.
  const duplicateClusters = new Map<string, number[]>([
    ["a1", [1, 0]], ["a2", [1, 0]],
    ["b1", [0, 1]], ["b2", [0, 1]],
  ]);
  const duplicateTopology = measureClusterTopology(duplicateClusters, [["a1", "a2"], ["b1", "b2"]]);
  expect(duplicateTopology.calinski_harabasz_index).toBeNull();
  expect(duplicateTopology.davies_bouldin_index).toBe(0);

  const coincidentCentroids = new Map<string, number[]>([
    ["a1", [0.8, 0.6]], ["a2", [0.8, -0.6]],
    ["b1", [0.6, 0.8]], ["b2", [0.6, -0.8]],
  ]);
  expect(measureClusterTopology(coincidentCentroids, [["a1", "a2"], ["b1", "b2"]]).davies_bouldin_index)
    .toBeNull();

  // High-dimensional DBCV (d = 768) does not overflow IEEE-754 when d(x, y) < 0.397.
  const highDimVectors = new Map<string, Float64Array>();
  for (let cluster = 0; cluster < 2; cluster++) {
    for (let member = 0; member < 3; member++) {
      const vec = new Float64Array(768);
      vec[cluster * 10] = 0.96;
      vec[cluster * 10 + member + 1] = 0.28;
      highDimVectors.set(`hd-${cluster}-${member}`, vec);
    }
  }
  const highDimTopology = measureClusterTopology(highDimVectors, [
    ["hd-0-0", "hd-0-1", "hd-0-2"],
    ["hd-1-0", "hd-1-1", "hd-1-2"],
  ]);
  expect(highDimTopology.dbcv_index).not.toBeNull();
  expect(highDimTopology.dbcv_index!).toBeGreaterThan(0.8);
});
