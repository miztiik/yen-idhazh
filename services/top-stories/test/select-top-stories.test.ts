/** Does the Top stories selection engine enforce cluster prominence, collapse guards, watchlist matching, reasons and caps? */
import { expect, test } from "bun:test";
import { freshnessMultiplier, previousUtcDay } from "../src/compute-freshness";
import { TopStoriesPolicySchema } from "../src/declare-selection-contracts";
import type {
  SelectTopStoriesRequestInput,
  StoryClusterSignal,
  TopStoryCandidateItem,
} from "../src/declare-selection-contracts";
import { isReadableTitle, normaliseWords } from "../src/match-watchlist-subjects";
import { selectTopStories } from "../src/select-top-stories";

const DAY = "2026-12-05";
const NOW = "2026-12-05T16:00:00Z";

function item(overrides: Partial<TopStoryCandidateItem> & { item_id: string }): TopStoryCandidateItem {
  return {
    section_id: "tech",
    title: `Headline for ${overrides.item_id}`,
    summary_has_readable_text: true,
    source_id: `feed-${overrides.item_id}`,
    source_name: `Paper ${overrides.item_id}`,
    published_at: "2026-12-05T14:00:00Z",
    time_source: "feed",
    band: "high",
    truncated: false,
    rank_score: 0.6,
    carried_by: 1,
    same_story_as: null,
    ...overrides,
  };
}

function cluster(
  anchor_item_id: string,
  overrides: Partial<StoryClusterSignal> = {},
): StoryClusterSignal {
  return {
    anchor_item_id,
    member_item_ids: [anchor_item_id],
    faithful_outlets_today: 1,
    total_outlets_today: 1,
    earlier_outlets_36h: 0,
    centroid_mean_cosine: 0.93,
    centroid_min_cosine: 0.88,
    unique_summary_count: 1,
    median_summary_words: 55,
    ...overrides,
  };
}

function baseRequest(
  overrides: Partial<SelectTopStoriesRequestInput> = {},
): SelectTopStoriesRequestInput {
  return {
    date: DAY,
    now: NOW,
    items: [],
    story_clusters: [],
    watchlist: [],
    desk_names: { tech: "Technology", ai: "AI", energy: "Energy", markets: "Markets", policy: "Policy" },
    policy: TopStoriesPolicySchema.parse({}),
    ...overrides,
  };
}

test("multi-outlet clusters score sublinearly with a cap and never reward centroid cosine", () => {
  const items = [
    item({ item_id: "mega", section_id: "policy", rank_score: 0.4 }),
    item({ item_id: "mid-high-cos", section_id: "energy", rank_score: 0.5 }),
    item({ item_id: "mid-low-cos", section_id: "markets", rank_score: 0.5 }),
    item({ item_id: "below-floor", section_id: "tech", rank_score: 0.55, carried_by: 2 }),
  ];
  const clusters = [
    cluster("mega", {
      member_item_ids: ["mega", "mega-m2"],
      faithful_outlets_today: 70,
      total_outlets_today: 72,
      centroid_mean_cosine: 0.91,
      unique_summary_count: 60,
    }),
    cluster("mid-high-cos", {
      member_item_ids: ["mid-high-cos", "mhc-2", "mhc-3"],
      faithful_outlets_today: 5,
      total_outlets_today: 5,
      centroid_mean_cosine: 0.98,
      unique_summary_count: 5,
    }),
    cluster("mid-low-cos", {
      member_item_ids: ["mid-low-cos", "mlc-2", "mlc-3"],
      faithful_outlets_today: 5,
      total_outlets_today: 5,
      centroid_mean_cosine: 0.85,
      unique_summary_count: 5,
    }),
    cluster("below-floor", {
      member_item_ids: ["below-floor", "bf-2"],
      faithful_outlets_today: 2,
      total_outlets_today: 2,
      unique_summary_count: 2,
    }),
  ];

  const response = selectTopStories(baseRequest({
    items,
    story_clusters: clusters,
    policy: TopStoriesPolicySchema.parse({
      lead_multi_outlet_floor: 3,
      lead_multi_outlet_weight: 0.5,
      lead_multi_outlet_cap: 1.5,
    }),
  }));

  expect(response.stats).toEqual({
    items_in: 4,
    eligible_items: 4,
    candidate_count: 4,
    selected_count: 4,
    real_reason_count: 4,
    from_yesterday_count: 0,
    yesterday_overflow_count: 0,
    under_leading_min: false,
    eligible_multi_outlet_clusters: 3,
    selected_multi_outlet_clusters: 3,
    omitted_band_low: 0,
    omitted_truncated: 0,
    omitted_clock_not_feed: 0,
    omitted_folded_into_cluster: 0,
    omitted_degenerate_text: 0,
    omitted_boilerplate_cluster: 0,
    omitted_no_reason: 0,
    omitted_desk_full: 0,
    omitted_source_cap: 0,
    omitted_cluster_cap: 0,
    omitted_subject_cap: 0,
    omitted_block_full: 0,
    cutoff_score: 0.55,
    best_uncapped_omitted_score: null,
    capped_above_cutoff_count: 0,
    best_capped_score: null,
  });
  const mega = response.leads[0]!;
  expect(mega.item_id).toBe("mega");
  expect(mega.position).toBe(1);
  expect(mega.reason).toBe("70 of our sources covered this story today.");
  expect(mega.reason_kind).toBe("multi-outlet-cluster");
  expect(mega.rank_term).toBe(0.4);
  expect(mega.multi_outlet_term).toBe(1.5);
  expect(mega.also_covered_by).toBe(71);
  expect(mega.faithful_outlets_today).toBe(70);
  expect(mega.age_hours).toBe(2);
  expect(mega.primary_subject_id).toBeNull();

  const highCos = response.leads.find(lead => lead.item_id === "mid-high-cos")!;
  const lowCos = response.leads.find(lead => lead.item_id === "mid-low-cos")!;
  const expectedMidTerm = 0.5 * Math.log1p(5 - 3 + 1);
  expect(highCos.multi_outlet_term).toBeCloseTo(expectedMidTerm, 12);
  expect(lowCos.multi_outlet_term).toBeCloseTo(expectedMidTerm, 12);
  expect(highCos.score).toBe(lowCos.score);
  expect(highCos.reason).toBe("Five of our sources covered this story today.");

  const below = response.leads.find(lead => lead.item_id === "below-floor")!;
  expect(below.multi_outlet_term).toBe(0);
  expect(below.reason_kind).toBe("carried-by");
  expect(below.reason).toBe("The same report reached us through two of our feeds.");
});

test("default zero multi-outlet weight gives parity scoring while still emitting the cluster reason", () => {
  const response = selectTopStories(baseRequest({
    items: [
      item({ item_id: "c1", section_id: "policy", rank_score: 0.4 }),
      item({ item_id: "c2", section_id: "energy", rank_score: 0.7, carried_by: 3 }),
      item({ item_id: "c3", section_id: "markets", rank_score: 0.5, carried_by: 2 }),
    ],
    story_clusters: [
      cluster("c1", { faithful_outlets_today: 12, total_outlets_today: 12, unique_summary_count: 8 }),
    ],
  }));

  expect(response.leads.map(lead => lead.item_id)).toEqual(["c2", "c3", "c1"]);
  const c1 = response.leads.find(lead => lead.item_id === "c1")!;
  expect(c1.multi_outlet_term).toBe(0);
  expect(c1.reason_kind).toBe("multi-outlet-cluster");
  expect(c1.reason).toBe("Twelve of our sources covered this story today.");
});

test("collapse guard rejects boilerplate clusters without rejecting genuinely distinct multi-outlet clusters", () => {
  const response = selectTopStories(baseRequest({
    items: [
      item({ item_id: "short-boiler", section_id: "policy", rank_score: 0.9 }),
      item({ item_id: "identical-boiler", section_id: "energy", rank_score: 0.9 }),
      item({ item_id: "two-outlet-ok", section_id: "markets", rank_score: 0.6, carried_by: 2 }),
      item({ item_id: "distinct-multi", section_id: "tech", rank_score: 0.7 }),
      item({ item_id: "single-ok", section_id: "ai", rank_score: 0.5, carried_by: 2 }),
    ],
    story_clusters: [
      cluster("short-boiler", {
        total_outlets_today: 4,
        faithful_outlets_today: 4,
        unique_summary_count: 1,
        median_summary_words: 8,
        centroid_mean_cosine: 0.92,
      }),
      cluster("identical-boiler", {
        total_outlets_today: 3,
        faithful_outlets_today: 3,
        unique_summary_count: 1,
        median_summary_words: 45,
        centroid_mean_cosine: 0.9992,
      }),
      cluster("two-outlet-ok", {
        total_outlets_today: 2,
        faithful_outlets_today: 2,
        unique_summary_count: 1,
        median_summary_words: 5,
        centroid_mean_cosine: 1.0,
      }),
      cluster("distinct-multi", {
        total_outlets_today: 13,
        faithful_outlets_today: 13,
        unique_summary_count: 10,
        median_summary_words: 45,
        centroid_mean_cosine: 0.9995,
      }),
    ],
  }));

  const refused = new Map(response.omitted.map(entry => [entry.item_id, entry.refusal]));
  expect(refused.get("short-boiler")).toBe("collapsed-boilerplate-cluster");
  expect(refused.get("identical-boiler")).toBe("collapsed-boilerplate-cluster");
  expect(response.leads.map(lead => lead.item_id)).toEqual(["distinct-multi", "two-outlet-ok", "single-ok"]);
  expect(response.leads[0]!.reason).toBe("13 of our sources covered this story today.");
});

test("eligibility filters reject low band, truncated, non-feed clocks, folded items and degenerate text", () => {
  expect(isReadableTitle("Untitled item")).toBe(false);
  expect(isReadableTitle("  UNTITLED   ITEM! ")).toBe(false);
  expect(isReadableTitle("---")).toBe(false);
  expect(isReadableTitle("Central bank holds rates")).toBe(true);

  const response = selectTopStories(baseRequest({
    items: [
      item({ item_id: "low-band", band: "low", carried_by: 3 }),
      item({ item_id: "cut", truncated: true, carried_by: 3 }),
      item({ item_id: "inferred-clock", time_source: "first_seen", carried_by: 3 }),
      item({ item_id: "folded", same_story_as: "keep-1", carried_by: 3 }),
      item({ item_id: "untitled", title: "Untitled item", carried_by: 3 }),
      item({ item_id: "blank-summary", summary_has_readable_text: false, carried_by: 3 }),
      item({ item_id: "no-reason", section_id: "tech", rank_score: 0.1, carried_by: 1 }),
      item({ item_id: "keep-1", section_id: "tech", rank_score: 0.9, carried_by: 2 }),
      item({ item_id: "keep-2", section_id: "energy", rank_score: 0.8, carried_by: 2 }),
      item({ item_id: "keep-3", section_id: "markets", rank_score: 0.7, carried_by: 2 }),
    ],
  }));

  const refused = new Map(response.omitted.map(entry => [entry.item_id, entry.refusal]));
  expect(refused.get("low-band")).toBe("band-low");
  expect(refused.get("cut")).toBe("truncated");
  expect(refused.get("inferred-clock")).toBe("clock-not-the-feed");
  expect(refused.get("folded")).toBe("folded-into-cluster");
  expect(refused.get("untitled")).toBe("degenerate-text");
  expect(refused.get("blank-summary")).toBe("degenerate-text");
  expect(refused.get("no-reason")).toBe("no-true-reason");
  expect(response.leads.map(lead => lead.item_id)).toEqual(["keep-1", "keep-2", "keep-3"]);
  expect(response.stats).toMatchObject({
    items_in: 10,
    eligible_items: 4,
    candidate_count: 3,
    selected_count: 3,
    omitted_band_low: 1,
    omitted_truncated: 1,
    omitted_clock_not_feed: 1,
    omitted_folded_into_cluster: 1,
    omitted_degenerate_text: 2,
    omitted_boilerplate_cluster: 0,
    omitted_no_reason: 1,
  });
});

test("watchlist matching uses whole-word punctuation folding and applies one shared-subject weight", () => {
  expect(normaliseWords("AI/ROI rises, said analysts")).toBe(" ai roi rises said analysts ");

  const response = selectTopStories(baseRequest({
    watchlist: [
      { id: "ai-roi", display_name: "AI ROI", terms: ["AI-ROI"] },
      { id: "acme", display_name: "Acme Corp", terms: ["Acme"] },
      { id: "aid-word", display_name: "Aid", terms: ["aid"] },
    ],
    items: [
      item({ item_id: "w1", section_id: "tech", title: "Acme reports AI/ROI gains", rank_score: 0.6 }),
      item({ item_id: "w2", section_id: "energy", title: "Acme expands power contracts", rank_score: 0.55 }),
      item({ item_id: "w3", section_id: "markets", title: "Acme shares climb after AI ROI update", rank_score: 0.5 }),
      item({ item_id: "w4", section_id: "policy", title: "Regulators review AI-ROI disclosures", rank_score: 0.45 }),
      item({ item_id: "non-match", section_id: "ai", title: "Ministers said talks remain open", rank_score: 0.4 }),
    ],
    policy: TopStoriesPolicySchema.parse({
      lead_cluster_floor: 3,
      lead_shared_subject_weight: 0.25,
      leading_min: 2,
    }),
  }));

  const w1 = response.leads.find(lead => lead.item_id === "w1")!;
  expect(w1.matched_subjects).toEqual(["acme", "ai-roi"]);
  expect(w1.primary_subject_id).toBe("ai-roi");
  // Largest single qualifying weight (0.25), never summed to 0.50.
  expect(w1.shared_subject_term).toBe(0.25);
  expect(w1.score).toBeCloseTo(0.85, 12);
  expect(w1.reason_kind).toBe("shared-subject");
  expect(w1.reason_subject).toBe("AI ROI");
  expect(w1.reason).toBe("Three of today's stories are about AI ROI.");

  const nonMatch = response.leads.find(lead => lead.item_id === "non-match")!;
  expect(nonMatch.matched_subjects).toEqual([]);
  expect(nonMatch.primary_subject_id).toBeNull();
  expect(nonMatch.reason_kind).toBe("desk-fallback");
  expect(nonMatch.from_desk_fallback).toBe(true);
  expect(nonMatch.reason).toBe("The lead story on our AI desk.");

  // Subject cap blocks w2, w3, w4 because w1 already claimed both acme and ai-roi.
  const refused = new Map(response.omitted.map(entry => [entry.item_id, entry.refusal]));
  expect(refused.get("w2")).toBe("subject-already-leading:acme");
  expect(refused.get("w3")).toBe("subject-already-leading:acme");
  expect(refused.get("w4")).toBe("subject-already-leading:ai-roi");
  expect(response.stats).toMatchObject({
    omitted_subject_cap: 3,
    cutoff_score: 0.4,
    best_uncapped_omitted_score: null,
    capped_above_cutoff_count: 3,
  });
  expect(response.stats.best_capped_score).toBeCloseTo(0.8, 12);
});

test("reason priority ladder picks the strongest true claim and desk fallback uses filed desk", () => {
  const response = selectTopStories(baseRequest({
    watchlist: [{ id: "grid", display_name: "National Grid", terms: ["National Grid"] }],
    items: [
      item({ item_id: "r1", section_id: "policy", title: "National Grid blackout", carried_by: 4, rank_score: 0.9 }),
      item({ item_id: "r2", section_id: "energy", title: "National Grid adds storage", carried_by: 3, rank_score: 0.8 }),
      item({ item_id: "r3", section_id: "markets", title: "Bond yields move", carried_by: 3, rank_score: 0.7 }),
      item({ item_id: "r4", section_id: "ai", title: "New chip architecture unveiled", carried_by: 1, rank_score: 0.6 }),
    ],
    story_clusters: [
      cluster("r1", { faithful_outlets_today: 4, total_outlets_today: 4, unique_summary_count: 4 }),
    ],
    policy: TopStoriesPolicySchema.parse({ leading_stories: 5, leading_min: 3 }),
  }));

  expect(response.leads.map(lead => [lead.item_id, lead.reason_kind, lead.section_id, lead.reason])).toEqual([
    ["r1", "multi-outlet-cluster", "policy", "Four of our sources covered this story today."],
    ["r3", "carried-by", "markets", "The same report reached us through three of our feeds."],
    ["r4", "desk-fallback", "ai", "The lead story on our AI desk."],
  ]);
  // r2 shared the "grid" watchlist subject with r1, so the subject cap held it out.
  const refused = new Map(response.omitted.map(entry => [entry.item_id, entry.refusal]));
  expect(refused.get("r2")).toBe("subject-already-leading:grid");
});

test("only a watched-subject claim names its subject", () => {
  const response = selectTopStories(baseRequest({
    watchlist: [{ id: "grid", display_name: "National Grid", terms: ["National Grid"] }],
    items: [item({ item_id: "g1", section_id: "energy", title: "National Grid adds storage" })],
    policy: TopStoriesPolicySchema.parse({ leading_min: 1 }),
  }));
  expect(response.leads.map(lead => [lead.reason_kind, lead.reason_subject, lead.reason])).toEqual([
    ["watchlist", "National Grid", "National Grid is on our watchlist."],
  ]);
});

test("caps enforce block size, filed desk cap, source cap, cluster cap, yesterday fill and leading_min", () => {
  expect(previousUtcDay("2026-03-01")).toBe("2026-02-28");
  expect(previousUtcDay("2024-03-01")).toBe("2024-02-29");

  const response = selectTopStories(baseRequest({
    items: [
      item({ item_id: "today-ai-1", section_id: "ai", source_id: "s1", rank_score: 0.95, carried_by: 2 }),
      item({ item_id: "today-ai-dup-source", section_id: "energy", source_id: "s1", rank_score: 0.94, carried_by: 2 }),
      item({ item_id: "today-ai-dup-cluster", section_id: "markets", source_id: "s2", rank_score: 0.93, carried_by: 2 }),
      item({ item_id: "today-ai-2", section_id: "ai", source_id: "s3", rank_score: 0.9, carried_by: 2 }),
      item({ item_id: "today-ai-3", section_id: "ai", source_id: "s4", rank_score: 0.88, carried_by: 2 }),
      item({ item_id: "yest-1", section_id: "energy", source_id: "s5", published_at: "2026-12-04T23:00:00Z", rank_score: 0.99, carried_by: 2 }),
      item({ item_id: "yest-2", section_id: "markets", source_id: "s6", published_at: "2026-12-04T22:00:00Z", rank_score: 0.98, carried_by: 2 }),
      item({ item_id: "yest-3", section_id: "policy", source_id: "s7", published_at: "2026-12-04T21:00:00Z", rank_score: 0.97, carried_by: 2 }),
    ],
    story_clusters: [
      cluster("today-ai-1", {
        member_item_ids: ["today-ai-1", "today-ai-dup-cluster"],
        faithful_outlets_today: 2,
        total_outlets_today: 2,
        unique_summary_count: 2,
      }),
    ],
    policy: TopStoriesPolicySchema.parse({
      leading_stories: 4,
      leading_per_desk: 2,
      leading_min: 3,
      lead_max_yesterday: 1,
      freshness_decay_at_scale: 1.0,
    }),
  }));

  // First pass takes yest-1 (1st yesterday), sets aside yest-2 and yest-3, takes today-ai-1 and today-ai-2;
  // short-day fill then promotes yest-2 into slot 4 while yest-3 hits block-full.
  expect(response.leads.map(lead => lead.item_id)).toEqual(["yest-1", "today-ai-1", "today-ai-2", "yest-2"]);
  expect(response.stats).toMatchObject({
    items_in: 8,
    eligible_items: 8,
    candidate_count: 8,
    selected_count: 4,
    from_yesterday_count: 2,
    yesterday_overflow_count: 1,
    omitted_desk_full: 1,
    omitted_source_cap: 1,
    omitted_cluster_cap: 1,
    omitted_subject_cap: 0,
    omitted_block_full: 1,
    cutoff_score: 0.98,
    best_uncapped_omitted_score: 0.97,
    capped_above_cutoff_count: 0,
    best_capped_score: null,
  });
  const refused = new Map(response.omitted.map(entry => [entry.item_id, entry.refusal]));
  expect(refused.get("today-ai-dup-source")).toBe("source-already-leading:s1");
  expect(refused.get("today-ai-dup-cluster")).toBe("cluster-already-leading:today-ai-1");
  expect(refused.get("today-ai-3")).toBe("desk-full:ai");
  expect(refused.get("yest-3")).toBe("block-full");

  const tooShort = selectTopStories(baseRequest({
    items: [
      item({ item_id: "only-1", section_id: "tech", source_id: "s1", rank_score: 0.9, carried_by: 2 }),
      item({ item_id: "only-2", section_id: "energy", source_id: "s2", rank_score: 0.8, carried_by: 2 }),
      item({ item_id: "dup-src", section_id: "markets", source_id: "s1", rank_score: 0.85, carried_by: 2 }),
      item({ item_id: "low-band", section_id: "policy", source_id: "s3", band: "low", carried_by: 3 }),
      item({ item_id: "no-sig", section_id: "tech", source_id: "s4", rank_score: 0.1, carried_by: 1 }),
    ],
    story_clusters: [
      cluster("only-1", {
        faithful_outlets_today: 4,
        total_outlets_today: 4,
        unique_summary_count: 4,
      }),
    ],
    policy: TopStoriesPolicySchema.parse({ leading_min: 3 }),
  }));
  expect(tooShort.leads).toEqual([]);
  expect(tooShort.stats).toEqual({
    items_in: 5,
    eligible_items: 4,
    candidate_count: 3,
    selected_count: 0,
    real_reason_count: 0,
    from_yesterday_count: 0,
    yesterday_overflow_count: 0,
    under_leading_min: true,
    eligible_multi_outlet_clusters: 1,
    selected_multi_outlet_clusters: 0,
    omitted_band_low: 1,
    omitted_truncated: 0,
    omitted_clock_not_feed: 0,
    omitted_folded_into_cluster: 0,
    omitted_degenerate_text: 0,
    omitted_boilerplate_cluster: 0,
    omitted_no_reason: 1,
    omitted_desk_full: 0,
    omitted_source_cap: 1,
    omitted_cluster_cap: 0,
    omitted_subject_cap: 0,
    omitted_block_full: 0,
    cutoff_score: null,
    best_uncapped_omitted_score: null,
    capped_above_cutoff_count: 0,
    best_capped_score: null,
  });
  expect(tooShort.omitted).toEqual([
    { item_id: "dup-src", refusal: "source-already-leading:s1" },
    { item_id: "low-band", refusal: "band-low" },
    { item_id: "no-sig", refusal: "no-true-reason" },
    { item_id: "only-1", refusal: "block-under-leading-min" },
    { item_id: "only-2", refusal: "block-under-leading-min" },
  ]);
});

test("tie-breaks follow carried_by desc, band high-before-medium, published_at desc, item_id asc and freshness matches curve", () => {
  const policy = TopStoriesPolicySchema.parse({
    freshness_offset_hours: 6,
    freshness_scale_hours: 24,
    freshness_decay_at_scale: 0.5,
  });
  expect(freshnessMultiplier("2026-12-05T12:00:00Z", NOW, policy)).toBe(1.0);
  expect(freshnessMultiplier("2026-12-05T18:00:00Z", NOW, policy)).toBe(1.0);
  expect(freshnessMultiplier(null, NOW, policy)).toBe(1.0);
  // Exactly offset + scale = 30 hours before NOW => 0.5.
  expect(freshnessMultiplier("2026-12-04T10:00:00Z", NOW, policy)).toBeCloseTo(0.5, 12);

  const response = selectTopStories(baseRequest({
    items: [
      item({ item_id: "b-id", section_id: "tech", rank_score: 0.5, carried_by: 2, band: "medium", published_at: "2026-12-05T14:00:00Z" }),
      item({ item_id: "a-id", section_id: "energy", rank_score: 0.5, carried_by: 2, band: "medium", published_at: "2026-12-05T14:00:00Z" }),
      item({ item_id: "newer", section_id: "markets", rank_score: 0.5, carried_by: 2, band: "medium", published_at: "2026-12-05T15:00:00Z" }),
      item({ item_id: "high-band", section_id: "policy", rank_score: 0.5, carried_by: 2, band: "high", published_at: "2026-12-05T13:00:00Z" }),
      item({ item_id: "more-carried", section_id: "ai", rank_score: 0.5, carried_by: 4, band: "medium", published_at: "2026-12-05T12:00:00Z" }),
    ],
  }));

  expect(response.leads.map(lead => lead.item_id)).toEqual([
    "more-carried",
    "high-band",
    "newer",
    "a-id",
    "b-id",
  ]);
});

test("per-lead rank_term, age_hours, primary_subject_id, multi-outlet recall and cap-tax boundary scores are exact", () => {
  const response = selectTopStories(baseRequest({
    watchlist: [
      { id: "grid", display_name: "National Grid", terms: ["National Grid"] },
      { id: "chips", display_name: "Silicon Works", terms: ["Silicon Works"] },
    ],
    items: [
      // Multi-outlet cluster with watchlist match (below shared-subject cluster floor) and scaled rank_term.
      item({
        item_id: "lead-1",
        section_id: "policy",
        source_id: "s1",
        title: "National Grid unveils interconnector plan",
        published_at: "2026-12-05T19:00:00Z", // Future timestamp clamps age_hours to 0.
        rank_score: 0.8,
        carried_by: 2,
      }),
      // Diversity-capped above cutoff (same source s1 as lead-1, higher score than lead-3).
      item({
        item_id: "capped-high",
        section_id: "energy",
        source_id: "s1",
        title: "Offshore wind auction closes",
        published_at: "2026-12-05T15:00:00Z",
        rank_score: 0.9,
        carried_by: 2,
      }),
      // Eligible multi-outlet cluster also capped by source s1 (excluded from selected recall).
      item({
        item_id: "capped-cluster",
        section_id: "markets",
        source_id: "s1",
        title: "Regional bank merger clears review",
        published_at: "2026-12-05T14:00:00Z",
        rank_score: 0.5,
      }),
      // Multi-outlet cluster with null rank_score and null published_at plus watchlist match.
      item({
        item_id: "lead-2",
        section_id: "tech",
        source_id: "s2",
        title: "Silicon Works opens fabrication line",
        published_at: null,
        rank_score: null,
        carried_by: 2,
      }),
      item({
        item_id: "lead-3",
        section_id: "ai",
        source_id: "s3",
        title: "Research consortium releases benchmark",
        published_at: "2026-12-05T12:30:00Z",
        rank_score: 0.3,
        carried_by: 2,
      }),
      // Uncapped candidate omitted only because block is full.
      item({
        item_id: "block-full-next",
        section_id: "markets",
        source_id: "s4",
        title: "Treasury auction sees steady bids",
        published_at: "2026-12-05T14:00:00Z",
        rank_score: 0.1,
        carried_by: 2,
      }),
    ],
    story_clusters: [
      cluster("lead-1", { faithful_outlets_today: 4, total_outlets_today: 4, unique_summary_count: 4 }),
      cluster("capped-cluster", { faithful_outlets_today: 3, total_outlets_today: 3, unique_summary_count: 3 }),
      cluster("lead-2", { faithful_outlets_today: 3, total_outlets_today: 3, unique_summary_count: 3 }),
    ],
    policy: TopStoriesPolicySchema.parse({
      leading_stories: 3,
      leading_min: 3,
      lead_rank_weight: 2.0,
      lead_multi_outlet_floor: 3,
      lead_multi_outlet_weight: 0.5,
      lead_multi_outlet_cap: 1.5,
    }),
  }));

  expect(response.leads.map(lead => lead.item_id)).toEqual(["lead-1", "lead-3", "lead-2"]);
  const lead1 = response.leads[0]!;
  expect(lead1.rank_term).toBeCloseTo(1.6, 12);
  expect(lead1.age_hours).toBe(0);
  expect(lead1.primary_subject_id).toBe("grid");
  // The subject matched, but the sentence is about the outlet count, so it names no subject.
  expect(lead1.reason_subject).toBeNull();

  const lead3 = response.leads[1]!;
  expect(lead3.rank_term).toBeCloseTo(0.6, 12);
  expect(lead3.age_hours).toBe(3.5);
  expect(lead3.primary_subject_id).toBeNull();

  const lead2 = response.leads[2]!;
  expect(lead2.rank_score).toBeNull();
  expect(lead2.rank_term).toBe(0);
  expect(lead2.age_hours).toBeNull();
  expect(lead2.primary_subject_id).toBe("chips");

  expect(response.stats).toMatchObject({
    items_in: 6,
    eligible_items: 6,
    candidate_count: 6,
    selected_count: 3,
    eligible_multi_outlet_clusters: 3,
    selected_multi_outlet_clusters: 2,
    omitted_source_cap: 2,
    omitted_block_full: 1,
    capped_above_cutoff_count: 2,
  });
  expect(response.stats.cutoff_score).toBeCloseTo(0.5 * Math.log1p(1), 12);
  expect(response.stats.best_uncapped_omitted_score).toBeCloseTo(0.2, 12);
  expect(response.stats.best_capped_score).toBeCloseTo(1.8, 12);
});
