/** In-memory forensic benchmark of real-world false-merge and recall families. */
import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { hoursToMicros, instantMicros } from "../src/cluster-utc";
import { clusterWindowWithDiagnostics } from "../src/cluster-window";
import { ArticleWindow, Recipe } from "../src/declare-cluster-contracts";
import type { Article, Placement, Skip } from "../src/declare-cluster-contracts";
import { measureClusterQuality } from "../src/measure-cluster-quality";
import { articleSkip, type RepresentedWindow } from "../src/represent-articles";
import { deriveStoryClustersRollup } from "../src/settle-story-clusters-candidate";

const DAY = "2026-12-10";
const CUTOFF = `${DAY}T12:00:00Z`;
const VECTOR_DIM = 24;

const committedRecipe = Recipe.parse(JSON.parse(readFileSync(
  new URL("../../../config/cluster-stories/presets/initial.json", import.meta.url), "utf8",
)));

export type ForensicArticleSpec = {
  id: string;
  goldEvent: string;
  family:
    | "quantum_same_outlet_deals"
    | "solar_cross_grid_tenders"
    | "central_bank_reactions"
    | "governance_vs_litigation"
    | "paraphrased_wire_announcement"
    | "undated_same_day_wire";
  sourceId: string;
  sourceName: string;
  title: string;
  summary: string;
  publishedAt: string | null;
  timeSource: "feed" | "first_seen" | "unknown" | null;
  fullVector: number[];
  titleVector: number[];
};

function sparseVector(components: readonly [number, number][]): number[] {
  const values = Array<number>(VECTOR_DIM).fill(0);
  let sumSq = 0;
  for (const [axis, weight] of components) {
    values[axis] = weight;
    sumSq += weight * weight;
  }
  const norm = Math.sqrt(sumSq);
  return values.map(value => value / norm);
}

export function buildForensicRegressionCases(): ForensicArticleSpec[] {
  // Axes 0..4 hold beat/house-style hubs that inflate raw pairwise cosines into 0.86..0.90;
  // axes 5..23 hold distinct event-specific directions so separated gold events remain orthogonal off-hub.
  return [
    // Family 1: Same-outlet quantum startup/contract briefs (4 distinct commercial events).
    {
      id: "tech-01",
      goldEvent: "quantum-psiquantum-gf",
      family: "quantum_same_outlet_deals",
      sourceId: "the-quantum-insider",
      sourceName: "The Quantum Insider",
      title: "PsiQuantum Extends GlobalFoundries Photonic Chip Agreement",
      summary: "PsiQuantum signed a multi-year manufacturing extension with GlobalFoundries in Malta, New York to produce silicon photonic wafers.",
      publishedAt: `${DAY}T03:00:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[0, 0.938], [5, 0.346]]),
      titleVector: sparseVector([[0, 0.92], [5, 0.392]]),
    },
    {
      id: "tech-02",
      goldEvent: "quantum-memq-infleqtion",
      family: "quantum_same_outlet_deals",
      sourceId: "the-quantum-insider",
      sourceName: "The Quantum Insider",
      title: "memQ Selects Infleqtion Neutral-Atom Hardware for Chicago Testbed",
      summary: "Chicago startup memQ chose Infleqtion optical-lattice hardware to link superconducting nodes across a metropolitan quantum network.",
      publishedAt: `${DAY}T03:20:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[0, 0.938], [6, 0.346]]),
      titleVector: sparseVector([[0, 0.92], [6, 0.392]]),
    },
    {
      id: "tech-03",
      goldEvent: "quantum-qtrex-amtechs",
      family: "quantum_same_outlet_deals",
      sourceId: "the-quantum-insider",
      sourceName: "The Quantum Insider",
      title: "QTREX Partners With AmTechs to Enter Japan Enterprise Market",
      summary: "QTREX appointed Tokyo distributor AmTechs to deploy post-quantum cryptography appliances for Japanese banking clients in 2027.",
      publishedAt: `${DAY}T03:40:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[0, 0.938], [7, 0.346]]),
      titleVector: sparseVector([[0, 0.92], [7, 0.392]]),
    },
    {
      id: "tech-04",
      goldEvent: "quantum-havuja-seed",
      family: "quantum_same_outlet_deals",
      sourceId: "the-quantum-insider",
      sourceName: "The Quantum Insider",
      title: "Finnish Photonics Startup Havuja Raises EUR 3 Million Seed Round",
      summary: "Espoo-based Havuja Photonics closed a EUR 3 million seed financing led by Nordic venture funds to commercialize cryogenic detectors.",
      publishedAt: `${DAY}T04:00:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[0, 0.938], [8, 0.346]]),
      titleVector: sparseVector([[0, 0.92], [8, 0.392]]),
    },

    // Family 2: Solar project tenders across Indian, Korean, and Australian grids (4 distinct tenders).
    {
      id: "energy-01",
      goldEvent: "solar-coal-india-600mw",
      family: "solar_cross_grid_tenders",
      sourceId: "solarquarter",
      sourceName: "SolarQuarter",
      title: "Coal India Advances 600 MW Solar Project in Jalaun Park",
      summary: "Coal India issued balance-of-system tenders for a 600 MW solar installation inside Uttar Pradesh's Jalaun ultra-mega park.",
      publishedAt: `${DAY}T04:30:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[1, 0.935], [9, 0.355]]),
      titleVector: sparseVector([[1, 0.915], [9, 0.403]]),
    },
    {
      id: "energy-02",
      goldEvent: "solar-cspdcl-200mw",
      family: "solar_cross_grid_tenders",
      sourceId: "solarquarter",
      sourceName: "SolarQuarter",
      title: "CSPDCL Seeks Approval to Buy 200 MW Solar From SECI at Rs 2.86",
      summary: "Chhattisgarh utility CSPDCL petitioned state regulators to procure 200 MW of interstate solar power from SECI at Rs 2.86 per kWh.",
      publishedAt: `${DAY}T04:45:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[1, 0.935], [10, 0.355]]),
      titleVector: sparseVector([[1, 0.915], [10, 0.403]]),
    },
    {
      id: "energy-03",
      goldEvent: "solar-korea-rps-tender",
      family: "solar_cross_grid_tenders",
      sourceId: "pv-magazine",
      sourceName: "pv magazine",
      title: "South Korea Launches Final RPS Solar Tender With No Capacity Cap",
      summary: "Korea Energy Agency opened its final Renewable Portfolio Standard fixed-price solar auction in Seoul ahead of the 2027 transition.",
      publishedAt: `${DAY}T05:00:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[1, 0.935], [11, 0.355]]),
      titleVector: sparseVector([[1, 0.915], [11, 0.403]]),
    },
    {
      id: "energy-04",
      goldEvent: "solar-nsw-pottinger-ltesa",
      family: "solar_cross_grid_tenders",
      sourceId: "solarquarter",
      sourceName: "SolarQuarter",
      title: "Pottinger Energy Park Wins New South Wales Wind-Battery LTESA",
      summary: "Australian Energy Market Operator Services awarded a 20-year LTESA underwriting agreement to the 1,300 MW Pottinger project in NSW.",
      publishedAt: `${DAY}T05:15:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[1, 0.935], [12, 0.355]]),
      titleVector: sparseVector([[1, 0.915], [12, 0.403]]),
    },

    // Family 3: Central-bank rate reactions across Fed (2 same-event reports), BOJ, and RBA.
    {
      id: "markets-01",
      goldEvent: "rates-fed-december-hike",
      family: "central_bank_reactions",
      sourceId: "straits-times",
      sourceName: "The Straits Times",
      title: "Federal Reserve Raises Rates by 25 bps and Signals Two 2027 Hikes",
      summary: "The US Federal Reserve lifted its benchmark policy band by 25 basis points in Washington and projected two further increases in 2027.",
      publishedAt: `${DAY}T06:00:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[2, 0.925], [13, 0.38]]),
      titleVector: sparseVector([[2, 0.91], [13, 0.415]]),
    },
    {
      id: "markets-02",
      goldEvent: "rates-fed-december-hike",
      family: "central_bank_reactions",
      sourceId: "semafor",
      sourceName: "Semafor",
      title: "US Fed Votes Unanimously for Quarter-Point Hike Amid Inflation Push",
      summary: "Federal Open Market Committee policymakers voted unanimously in Washington for a 25 bps rate hike and Penciled in two 2027 moves.",
      publishedAt: `${DAY}T06:10:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[2, 0.925], [13, 0.37], [14, 0.086]]),
      titleVector: sparseVector([[2, 0.91], [13, 0.405], [14, 0.09]]),
    },
    {
      id: "markets-03",
      goldEvent: "rates-boj-december-outlook",
      family: "central_bank_reactions",
      sourceId: "cna-business",
      sourceName: "CNA Business",
      title: "Bank of Japan Weighs December Hike as Wholesale Inflation Accelerates",
      summary: "Tokyo corporate goods prices rose 3.4 percent in November, strengthening expectations that the Bank of Japan will lift rates on December 19.",
      publishedAt: `${DAY}T06:25:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[2, 0.935], [15, 0.355]]),
      titleVector: sparseVector([[2, 0.91], [15, 0.415]]),
    },
    {
      id: "markets-04",
      goldEvent: "rates-rba-policy-uncertainty",
      family: "central_bank_reactions",
      sourceId: "australian-fin",
      sourceName: "Australian Financial Desk",
      title: "RBA Governor Admits Policy Uncertainty as Mortgage Stress Climbs",
      summary: "Reserve Bank of Australia officials in Sydney left cash rates steady at 4.35 percent while warning that household arrears are rising.",
      publishedAt: `${DAY}T06:40:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[2, 0.935], [16, 0.355]]),
      titleVector: sparseVector([[2, 0.91], [16, 0.415]]),
    },

    // Family 4: Corporate governance pay cut (2 same-event reports) vs unrelated GST employment lawsuit.
    {
      id: "business-01",
      goldEvent: "corp-apex-ceo-pay-cut",
      family: "governance_vs_litigation",
      sourceId: "bbc-tech",
      sourceName: "BBC Technology",
      title: "Apex Chipmaker Cuts CEO Pay to $1 Amid Export-Control Probe",
      summary: "Apex Semiconductor slashed its chief executive's base salary to $1 in Santa Clara following a board compliance review into export controls.",
      publishedAt: `${DAY}T07:00:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[3, 0.93], [17, 0.368]]),
      titleVector: sparseVector([[3, 0.91], [17, 0.415]]),
    },
    {
      id: "business-02",
      goldEvent: "corp-apex-ceo-pay-cut",
      family: "governance_vs_litigation",
      sourceId: "dw-business",
      sourceName: "Deutsche Welle",
      title: "Apex Semiconductor Slashes Chief Executive Salary to $1 After Audit",
      summary: "Directors at Santa Clara chipmaker Apex reduced the CEO's annual salary to $1 after internal auditors flagged compliance lapses.",
      publishedAt: `${DAY}T07:15:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[3, 0.93], [17, 0.36], [18, 0.077]]),
      titleVector: sparseVector([[3, 0.91], [17, 0.405], [18, 0.09]]),
    },
    {
      id: "business-03",
      goldEvent: "litigation-harbor-gst-suit",
      family: "governance_vs_litigation",
      sourceId: "straits-times",
      sourceName: "The Straits Times",
      title: "Harbor Logistics Loses Suit Against Ex-Finance Manager Over GST Errors",
      summary: "Singapore's High Court dismissed Harbor Logistics' SGD 480,000 negligence claim against a former finance manager over quarterly GST filings.",
      publishedAt: `${DAY}T07:30:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[3, 0.936], [19, 0.352]]),
      titleVector: sparseVector([[3, 0.91], [19, 0.415]]),
    },

    // Family 5 (Recall mode 1): Paraphrased 5-outlet wire coverage of one announcement.
    ...[
      ["science-01", "reuters-sci", "Reuters", "ESA Awards EUR 420 Million Lunar Cargo Lander Contract to Thales Alenia",
        "The European Space Agency signed a EUR 420 million contract in Paris with Thales Alenia Space to build the Argonaut lunar cargo lander.", 0.02],
      ["science-02", "ap-science", "Associated Press", "Thales Alenia Wins 420M-Euro European Moon Lander Deal",
        "European space officials selected consortium lead Thales Alenia Space in Paris under a 420 million euro agreement for the Argonaut moon lander.", 0.04],
      ["science-03", "afp-world", "AFP", "Europe Backs Argonaut Lunar Lander With EUR 420m Thales Contract",
        "ESA committed 420 million euros in Paris for Thales Alenia Space to deliver Europe's autonomous Argonaut cargo craft to the lunar surface.", -0.03],
      ["science-04", "spacenews", "SpaceNews", "Thales Alenia Space Secures ESA Contract for Argonaut Lunar Descent Element",
        "Meeting in Paris, the European Space Agency awarded Thales Alenia Space EUR 420 million to develop the Argonaut lunar descent module.", 0.05],
      ["science-05", "guardian-sci", "The Guardian", "European Space Agency Signs Off on 420m Euro Moon Freighter",
        "ESA contracted Thales Alenia Space in Paris for EUR 420 million to construct the Argonaut robotic freighter for lunar cargo deliveries.", -0.04],
    ].map(([id, sourceId, sourceName, title, summary, offset], idx) => ({
      id: id as string,
      goldEvent: "esa-argonaut-lander",
      family: "paraphrased_wire_announcement" as const,
      sourceId: sourceId as string,
      sourceName: sourceName as string,
      title: title as string,
      summary: summary as string,
      publishedAt: `${DAY}T08:0${idx}:00Z`,
      timeSource: "feed" as const,
      fullVector: sparseVector([[20, 0.96], [21, 0.25 + (offset as number)], [22, idx * 0.02]]),
      titleVector: sparseVector([[20, 0.95], [21, 0.28 + (offset as number)]]),
    })),

    // Family 6 (Recall mode 2): Same-day wire reports where one placement lacks published_at.
    {
      id: "world-01",
      goldEvent: "rotterdam-port-settlement",
      family: "undated_same_day_wire",
      sourceId: "anadolu-world",
      sourceName: "Anadolu Agency",
      title: "Rotterdam Dockworkers Ratify Three-Year Wage Deal to End Port Strike",
      summary: "Dockworkers at Europe's largest port in Rotterdam voted 78 percent in favor of a 14 percent three-year pay package, halting container delays.",
      publishedAt: `${DAY}T09:00:00Z`,
      timeSource: "feed",
      fullVector: sparseVector([[23, 0.97], [4, 0.24]]),
      titleVector: sparseVector([[23, 0.96], [4, 0.28]]),
    },
    {
      id: "world-02",
      goldEvent: "rotterdam-port-settlement",
      family: "undated_same_day_wire",
      sourceId: "dw-world",
      sourceName: "DW World",
      title: "Port of Rotterdam Strike Ends After Union Approves 14% Pay Agreement",
      summary: "Cargo operations resumed in Rotterdam on Thursday after union members approved a three-year, 14 percent wage settlement with terminal operators.",
      publishedAt: null,
      timeSource: "unknown",
      fullVector: sparseVector([[23, 0.965], [4, 0.26]]),
      titleVector: sparseVector([[23, 0.955], [4, 0.295]]),
    },
  ];
}

function toPlacement(spec: ForensicArticleSpec, index: number): Placement {
  const vertical = spec.id.split("-")[0]!;
  return {
    day: DAY,
    article: {
      item_id: spec.id,
      vertical,
      source_url: `https://${spec.sourceId}.example/${DAY}/${spec.id}`,
      source_id: spec.sourceId,
      source_name: spec.sourceName,
      title: spec.title,
      summary: spec.summary,
      published_at: spec.publishedAt,
      time_source: spec.timeSource,
      band: "high",
      truncated: false,
      rank_score: 100 - index,
      introduced_by_run: 1,
      carried_by: 1,
    } satisfies Article,
  };
}

function representInMemory(
  request: ArticleWindow,
  specsById: ReadonlyMap<string, ForensicArticleSpec>,
  recipe: Recipe,
): RepresentedWindow {
  const cutoff = instantMicros(request.cutoff);
  const since = cutoff - hoursToMicros(recipe.window_hours);
  const eligible: Placement[] = [];
  const skips: Skip[] = [];
  for (const placement of request.articles) {
    const allowUndated = recipe.allow_undated_same_day && placement.day === request.date;
    const skip = articleSkip(placement.article, cutoff, since, 65_536, allowUndated);
    if (skip === undefined) eligible.push(placement);
    else skips.push(skip);
  }
  return {
    articles: eligible,
    fullVectors: new Map(eligible.map(({ article }) => [article.item_id, specsById.get(article.item_id)!.fullVector])),
    titleVectors: new Map(eligible.map(({ article }) => [article.item_id, specsById.get(article.item_id)!.titleVector])),
    skips,
  };
}

test("splits all four 2026-12-10 false-merge families at floor <= 0.85 while grouping paraphrases and same-day undated wire reports", () => {
  expect(committedRecipe.policy.floor_min).toBeLessThanOrEqual(0.85);
  expect(committedRecipe.allow_undated_same_day).toBe(true);

  const specs = buildForensicRegressionCases();
  const specsById = new Map(specs.map(spec => [spec.id, spec]));
  const placements = specs.map(toPlacement);
  const request = ArticleWindow.parse({ date: DAY, cutoff: CUTOFF, articles: placements });

  const goldMap = new Map<string, string[]>();
  for (const spec of specs) {
    const bucket = goldMap.get(spec.goldEvent);
    if (bucket) bucket.push(spec.id);
    else goldMap.set(spec.goldEvent, [spec.id]);
  }
  const goldAll = [...goldMap.values()];
  const allVectors = new Map(specs.map(spec => [spec.id, spec.fullVector]));

  // Unguarded Row #1 baseline at the same 0.85 floor (hubness, anchor, same-outlet, diameter, and undated admission off).
  const unguardedRecipe = Recipe.parse({
    ...committedRecipe,
    allow_undated_same_day: false,
    policy: {
      ...committedRecipe.policy,
      hubness_weight: 0,
      anchor_override_ceiling: 0,
      uncorroborated_merge_ceiling: 0,
      same_outlet_floor_delta: 0,
      min_all_pairs_cosine: 0,
      min_all_title_pairs_cosine: 0,
    },
  });
  const unguardedRepresented = representInMemory(request, specsById, unguardedRecipe);
  expect(unguardedRepresented.skips).toEqual([{ item_id: "world-02", role: "full", code: "MISSING_TIME" }]);
  const unguardedRun = clusterWindowWithDiagnostics(request, unguardedRepresented, unguardedRecipe, Infinity);
  const unguardedPredicted = [
    ...unguardedRun.clusters.map(cluster => cluster.member_item_ids),
    ...unguardedRepresented.skips.map(skip => [skip.item_id]),
  ];
  const unguardedQuality = measureClusterQuality({
    vectors: allVectors,
    predictedClusters: unguardedPredicted,
    goldClusters: goldAll,
  });
  expect(unguardedQuality.extrinsic!.mixed_event_cluster_rate).toBeCloseTo(4 / 5, 9);
  expect(unguardedQuality.extrinsic!.b_cubed_precision).toBeLessThan(0.6);

  // Committed guarded recipe at floor_min = 0.85.
  const guardedRepresented = representInMemory(request, specsById, committedRecipe);
  expect(guardedRepresented.skips).toEqual([]);
  const { clusters, diagnostics } = clusterWindowWithDiagnostics(request, guardedRepresented, committedRecipe, Infinity);
  const guardedPredicted = clusters.map(cluster => cluster.member_item_ids);
  const guardedQuality = measureClusterQuality({
    vectors: allVectors,
    predictedClusters: guardedPredicted,
    goldClusters: goldAll,
  });

  // Oracle: all four false-merge families split cleanly with zero mixed-event clusters.
  expect(guardedQuality.extrinsic!.mixed_event_cluster_rate).toBe(0);
  expect(guardedQuality.extrinsic!.b_cubed_precision).toBe(1);
  expect(guardedQuality.extrinsic!.b_cubed_recall).toBeGreaterThanOrEqual(0.9);
  expect(guardedQuality.extrinsic!.b_cubed_recall).toBe(1);
  expect(guardedQuality.extrinsic!.b_cubed_f1).toBe(1);

  // Paraphrased 5-outlet ESA contract and undated same-day Rotterdam strike reports stay grouped.
  const esaCluster = clusters.find(cluster => cluster.member_item_ids.includes("science-01"));
  expect(esaCluster?.member_item_ids.slice().sort()).toEqual([
    "science-01", "science-02", "science-03", "science-04", "science-05",
  ]);
  const rotterdamCluster = clusters.find(cluster => cluster.member_item_ids.includes("world-01"));
  expect(rotterdamCluster?.anchor_item_id).toBe("world-01");
  expect(rotterdamCluster?.member_item_ids).toEqual(["world-01", "world-02"]);

  // Intrinsic cluster cohesion improves and Davies-Bouldin scatter/separation ratio decreases vs unguarded baseline.
  expect(guardedQuality.topology.silhouette_grouped!).toBeGreaterThan(unguardedQuality.topology.silhouette_grouped!);
  expect(guardedQuality.topology.davies_bouldin_index!).toBeLessThan(unguardedQuality.topology.davies_bouldin_index!);
  expect(diagnostics.topology.hubness_skewness_k10).not.toBeNull();

  // Defense-in-depth: with hubness scaling off (hubness_weight = 0), deterministic same-outlet and anchor guards
  // still split every false-merge family and record distinct blocked witness pairs.
  const anchorsOnlyRecipe = Recipe.parse({
    ...committedRecipe,
    policy: { ...committedRecipe.policy, hubness_weight: 0 },
  });
  const anchorsOnlyRun = clusterWindowWithDiagnostics(request, guardedRepresented, anchorsOnlyRecipe, Infinity);
  const anchorsOnlyQuality = measureClusterQuality({
    vectors: allVectors,
    predictedClusters: anchorsOnlyRun.clusters.map(cluster => cluster.member_item_ids),
    goldClusters: goldAll,
  });
  expect(anchorsOnlyQuality.extrinsic!.mixed_event_cluster_rate).toBe(0);
  expect(anchorsOnlyQuality.extrinsic!.b_cubed_f1).toBe(1);
  expect(anchorsOnlyRun.diagnostics.merges_vetoed_by_guard.same_outlet).toBeGreaterThan(0);
  expect(anchorsOnlyRun.diagnostics.merges_vetoed_by_guard.anchor).toBeGreaterThan(0);
});

test("splits G20 summit/bilateral/Nvidia snowballs, demotes commentary/peripheral anchors, and weights rollup cosines by member count", () => {
  const articles: Placement[] = [
    // True 4-item bilateral trade pact: commentary source + peripheral spin-off have higher raw rank_score than core wire reports.
    {
      day: DAY,
      article: {
        item_id: "world-01",
        vertical: "world",
        source_url: "https://theconversation.com/canada-reset-india-values-298847",
        source_id: "conversation-world",
        source_name: "The Conversation - Global",
        title: "Canada's warm reset with India risks sidelining democratic values",
        summary: "Prime Minister Narendra Modi visited Ottawa as commentators debated diaspora protests around the Comprehensive Economic Partnership Agreement (CEPA).",
        published_at: `${DAY}T04:00:00Z`,
        time_source: "feed",
        band: "high",
        truncated: false,
        rank_score: 3.10,
        introduced_by_run: 1,
        carried_by: 1,
        article_kind: "opinion",
      },
    },
    {
      day: DAY,
      article: {
        item_id: "world-02",
        vertical: "world",
        source_url: "https://businessdesk.example/potash-angle",
        source_id: "business-desk",
        source_name: "Business Desk",
        title: "India-Canada trade pact set to boost potash fertilizer imports",
        summary: "Commerce Minister Piyush Goyal said the India-Canada Comprehensive Economic Partnership Agreement (CEPA) will expand potash supply.",
        published_at: `${DAY}T04:10:00Z`,
        time_source: "feed",
        band: "high",
        truncated: false,
        rank_score: 3.06,
        introduced_by_run: 1,
        carried_by: 1,
        article_kind: "analysis",
      },
    },
    {
      day: DAY,
      article: {
        item_id: "world-03",
        vertical: "world",
        source_url: "https://wire-a.example/cepa-signed",
        source_id: "wire-a",
        source_name: "Global Wire",
        title: "India and Canada seal sweeping CEPA trade pact in Ottawa",
        summary: "Prime Ministers Narendra Modi and Mark Carney concluded negotiations on the Comprehensive Economic Partnership Agreement (CEPA) in Ottawa.",
        published_at: `${DAY}T04:15:00Z`,
        time_source: "feed",
        band: "high",
        truncated: false,
        rank_score: 3.01,
        introduced_by_run: 1,
        carried_by: 1,
        article_kind: "report",
      },
    },
    {
      day: DAY,
      article: {
        item_id: "world-04",
        vertical: "world",
        source_url: "https://wire-b.example/cepa-signed",
        source_id: "wire-b",
        source_name: "National Herald",
        title: "Modi and Carney conclude historic India-Canada CEPA free trade deal",
        summary: "India and Canada finalized the Comprehensive Economic Partnership Agreement (CEPA) during talks between Narendra Modi and Mark Carney in Ottawa.",
        published_at: `${DAY}T04:20:00Z`,
        time_source: "feed",
        band: "high",
        truncated: false,
        rank_score: 2.98,
        introduced_by_run: 1,
        carried_by: 1,
        article_kind: "report",
      },
    },
    // Bilateral sideline clash + G20 plenary (3 distinct events sharing Xi + G20 vector hub).
    {
      day: DAY,
      article: {
        item_id: "world-05",
        vertical: "world",
        source_url: "https://wire-c.example/xi-g20",
        source_id: "wire-c",
        source_name: "Asia Wire",
        title: "Xi urges G20 members to drive global growth at Miami summit",
        summary: "Chinese President Xi Jinping addressed the G20 Summit in Miami, urging major economies to promote open trade.",
        published_at: `${DAY}T05:00:00Z`,
        time_source: "feed",
        band: "high",
        truncated: false,
        rank_score: 2.9,
        introduced_by_run: 1,
        carried_by: 1,
        article_kind: "report",
      },
    },
    {
      day: DAY,
      article: {
        item_id: "world-06",
        vertical: "world",
        source_url: "https://wire-d.example/xi-uk",
        source_id: "wire-d",
        source_name: "Euro Desk",
        title: "Xi urges China, Britain to deepen cooperation in finance and energy",
        summary: "Chinese President Xi Jinping said China and Britain should expand cooperation in finance and clean energy.",
        published_at: `${DAY}T05:10:00Z`,
        time_source: "feed",
        band: "high",
        truncated: false,
        rank_score: 2.85,
        introduced_by_run: 1,
        carried_by: 1,
        article_kind: "report",
      },
    },
    {
      day: DAY,
      article: {
        item_id: "world-07",
        vertical: "world",
        source_url: "https://wire-e.example/xi-france",
        source_id: "wire-e",
        source_name: "Continent Wire",
        title: "Xi urges China, France to jointly address AI governance and climate",
        summary: "Chinese President Xi Jinping called on China and France to cooperate on AI governance and climate change.",
        published_at: `${DAY}T05:20:00Z`,
        time_source: "feed",
        band: "high",
        truncated: false,
        rank_score: 2.8,
        introduced_by_run: 1,
        carried_by: 1,
        article_kind: "report",
      },
    },
    // Boilerplate-collapsed 3-outlet cluster (identical normalized summary across 3 distinct outlets).
    ...[1, 2, 3].map(idx => ({
      day: DAY,
      article: {
        item_id: `tech-2${idx}`,
        vertical: "tech",
        source_url: `https://syndicate-${idx}.example/release`,
        source_id: `syndicate-${idx}`,
        source_name: `Syndicate ${idx}`,
        title: "Open consortium releases v2 grid telemetry specification",
        summary: "The open grid consortium published version two of its telemetry specification on Thursday.",
        published_at: `${DAY}T06:0${idx}:00Z`,
        time_source: "feed" as const,
        band: "high" as const,
        truncated: false,
        rank_score: 2.0 - idx * 0.1,
        introduced_by_run: 1,
        carried_by: 1,
        article_kind: "announcement",
      },
    })),
  ];

  // world-03 and world-04 sit on the core axis [0.99, 0.14]; world-01 sits near core [0.985, 0.17];
  // world-02 is a peripheral potash spin-off [0.89, 0.456] (< centroid_mean - 0.025).
  const fullVectors = new Map<string, readonly number[]>([
    ["world-01", sparseVector([[0, 0.985], [1, 0.172]])],
    ["world-02", sparseVector([[0, 0.89], [2, 0.456]])],
    ["world-03", sparseVector([[0, 0.995], [1, 0.10]])],
    ["world-04", sparseVector([[0, 0.995], [1, 0.08], [2, 0.06]])],
    ["world-05", sparseVector([[3, 0.94], [4, 0.341]])],
    ["world-06", sparseVector([[3, 0.94], [5, 0.341]])],
    ["world-07", sparseVector([[3, 0.94], [6, 0.341]])],
    ["tech-21", sparseVector([[7, 1.0]])],
    ["tech-22", sparseVector([[7, 1.0]])],
    ["tech-23", sparseVector([[7, 1.0]])],
  ]);
  const titleVectors = new Map<string, readonly number[]>([
    ["world-01", sparseVector([[0, 0.90], [1, 0.436]])],
    ["world-02", sparseVector([[0, 0.86], [2, 0.51]])],
    ["world-03", sparseVector([[0, 0.98], [1, 0.199]])],
    ["world-04", sparseVector([[0, 0.98], [1, 0.18], [2, 0.08]])],
    ["world-05", sparseVector([[3, 0.93], [4, 0.368]])],
    ["world-06", sparseVector([[3, 0.93], [5, 0.368]])],
    ["world-07", sparseVector([[3, 0.93], [6, 0.368]])],
    ["tech-21", sparseVector([[7, 1.0]])],
    ["tech-22", sparseVector([[7, 1.0]])],
    ["tech-23", sparseVector([[7, 1.0]])],
  ]);

  const request = ArticleWindow.parse({ date: DAY, cutoff: CUTOFF, articles });
  const represented: RepresentedWindow = { articles, fullVectors, titleVectors, skips: [] };
  const { clusters, diagnostics } = clusterWindowWithDiagnostics(request, represented, committedRecipe, Infinity);

  const cepa = clusters.find(c => c.member_item_ids.includes("world-03"))!;
  expect(cepa.member_item_ids.slice().sort()).toEqual(["world-01", "world-02", "world-03", "world-04"]);
  // Core hard-news report world-03 wins anchor despite commentary world-01 (3.10) and peripheral spin-off world-02 (3.06)!
  expect(cepa.anchor_item_id).toBe("world-03");

  // Xi G20 plenary, Xi-Britain, and Xi-France split into 3 separate singletons.
  expect(clusters.find(c => c.member_item_ids.includes("world-05"))?.member_item_ids).toEqual(["world-05"]);
  expect(clusters.find(c => c.member_item_ids.includes("world-06"))?.member_item_ids).toEqual(["world-06"]);
  expect(clusters.find(c => c.member_item_ids.includes("world-07"))?.member_item_ids).toEqual(["world-07"]);

  const syndicated = clusters.find(c => c.member_item_ids.includes("tech-21"))!;
  expect(syndicated.total_outlets_today).toBe(3);
  expect(syndicated.unique_summary_count).toBe(1);

  const rollup = deriveStoryClustersRollup({
    clusters,
    skips: [],
    todayItemIds: new Set(articles.map(a => a.article.item_id)),
    diagnostics,
  });
  expect(rollup.boilerplate_collapsed_groups).toBe(1);
  expect([
    rollup.merges_verified_same_event,
    rollup.merges_rejected_different_event,
    rollup.merges_deferred_stage2,
    rollup.verify_elapsed_ms,
  ]).toEqual([0, 0, 0, 0]);
  const expectedWeightedMean =
    (cepa.centroid_mean_cosine! * 4 + syndicated.centroid_mean_cosine! * 3) / 7;
  expect(rollup.grouped_centroid_mean_cosine).toBeCloseTo(expectedWeightedMean, 12);
});
