/** Do the Top stories explainer pages score and fill a day the way the selector does? */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { TopStoriesPolicySchema } from "../src/declare-selection-contracts";
import type { SelectTopStoriesRequestInput, TopStoriesPolicy } from "../src/declare-selection-contracts";
import { selectTopStories } from "../src/select-top-stories";

type Weights = Record<"reach" | "today" | "freshness" | "article" | "watched", number>;
type Story = {
  id: string; title: string; section: string; feed: string; newsrooms: number; newsroomsToday: number;
  hoursOld: number; articleScore: number; subject: string | null; headlineFromYesterday: boolean;
  band: "high" | "low"; carriedBy: number;
};
type Settings = {
  weights: Weights; fullNewsrooms: number; coveredFloor: number; subjectFloor: number; slots: number;
  minimumSlots: number; perSection: number; yesterdaySeats: number;
  freshness: { offsetHours: number; scaleHours: number; decayAtScale: number };
};
type Ranked = { story: Story; score: number; points: Weights };
type Explainer = {
  DEFAULTS: Settings;
  EXAMPLE_DAY: readonly Story[];
  rankStories(stories: readonly Story[], settings: Settings): {
    chosen: Ranked[]; held: { story: Story; refusal: string }[];
  };
};

// The pages load this script in the browser; the test runs the same bytes.
const sandbox = {} as { topStoryScore: Explainer };
new Function("globalThis", readFileSync(
  new URL("../../../docs/concepts/top-stories/score-top-stories.js", import.meta.url), "utf8",
))(sandbox);
const { DEFAULTS, EXAMPLE_DAY, rankStories } = sandbox.topStoryScore;

const DAY = "2026-01-02";
const NOW = `${DAY}T20:00:00Z`;
const PAGE_REFUSALS: Record<string, string> = {
  "block-full": "block-full", "desk-full": "section-full", "source-already-leading": "same-feed",
  "subject-already-leading": "same-subject", "band-low": "not-confident", "no-true-reason": "no-reason",
};

const hoursBefore = (hours: number) =>
  new Date(Date.parse(NOW) - hours * 3_600_000).toISOString().replace(".000Z", "Z");

/** A yesterday headline gets today's follow-up report, which is how a real story stays current. */
function requestFor(policy: TopStoriesPolicy): SelectTopStoriesRequestInput {
  const items: SelectTopStoriesRequestInput["items"] = [];
  const story_clusters: SelectTopStoriesRequestInput["story_clusters"] = [];
  for (const story of EXAMPLE_DAY) {
    const head = {
      item_id: story.id, section_id: story.section, title: story.title, summary_has_readable_text: true,
      source_id: story.feed, source_name: story.feed,
      published_at: story.headlineFromYesterday ? "2026-01-01T18:00:00Z" : hoursBefore(story.hoursOld),
      time_source: "feed" as const, band: story.band, truncated: false, rank_score: story.articleScore,
      carried_by: story.carriedBy, same_story_as: null,
    };
    const followUp = story.headlineFromYesterday
      ? [{
          ...head, item_id: `${story.id}-follow-up`, title: "Follow-up report", source_id: `${story.id}-follow-up`,
          published_at: hoursBefore(story.hoursOld), same_story_as: story.id,
        }]
      : [];
    items.push(head, ...followUp);
    story_clusters.push({
      anchor_item_id: story.id, member_item_ids: [story.id, ...followUp.map(item => item.item_id)],
      faithful_outlets_today: story.newsroomsToday, total_outlets_today: story.newsroomsToday,
      newsrooms_today: story.newsroomsToday, story_newsrooms: story.newsrooms, earlier_outlets_36h: 0,
      centroid_mean_cosine: null, centroid_min_cosine: null, unique_summary_count: story.newsroomsToday,
      median_summary_words: 40,
    });
  }
  const subjects = [...new Set(EXAMPLE_DAY.flatMap(story => story.subject ?? []))];
  return {
    date: DAY, now: NOW, items, story_clusters, policy,
    watchlist: subjects.map(name => ({ id: name.replaceAll(" ", "-"), display_name: name, terms: [name] })),
    desk_names: Object.fromEntries(EXAMPLE_DAY.map(story => [story.section, story.section])),
  };
}

const policyFor = (weights: Weights) => TopStoriesPolicySchema.parse({
  lead_reach_weight: weights.reach, lead_today_weight: weights.today, lead_freshness_weight: weights.freshness,
  lead_article_weight: weights.article, lead_watched_weight: weights.watched,
});

test("the explainer pages start from the selector's default settings", () => {
  const policy = TopStoriesPolicySchema.parse({});
  expect<unknown>(DEFAULTS).toEqual({
    weights: {
      reach: policy.lead_reach_weight, today: policy.lead_today_weight, freshness: policy.lead_freshness_weight,
      article: policy.lead_article_weight, watched: policy.lead_watched_weight,
    },
    fullNewsrooms: policy.lead_full_newsrooms, coveredFloor: policy.lead_multi_outlet_floor,
    subjectFloor: policy.lead_cluster_floor, slots: policy.leading_stories, minimumSlots: policy.leading_min,
    perSection: policy.leading_per_desk, yesterdaySeats: policy.lead_max_yesterday,
    freshness: {
      offsetHours: policy.freshness_offset_hours, scaleHours: policy.freshness_scale_hours,
      decayAtScale: policy.freshness_decay_at_scale,
    },
  });
});

test("the explainer's example day ranks, scores and holds stories back exactly as the selector does", () => {
  const reweighted: Weights = { reach: 0.1, today: 0.5, freshness: 0.2, article: 0.1, watched: 0.1 };
  for (const weights of [DEFAULTS.weights, reweighted]) {
    const response = selectTopStories(requestFor(policyFor(weights)));
    const page = rankStories(EXAMPLE_DAY, { ...DEFAULTS, weights });
    expect(response.leads.map(lead => [lead.item_id, lead.score.toFixed(9), lead.reach_term.toFixed(9)]))
      .toEqual(page.chosen.map(entry => [entry.story.id, entry.score.toFixed(9), entry.points.reach.toFixed(9)]));
    const known = new Set(EXAMPLE_DAY.map(story => story.id));
    expect(Object.fromEntries(response.omitted.filter(one => known.has(one.item_id))
      .map(one => [one.item_id, PAGE_REFUSALS[one.refusal.split(":")[0]!]])))
      .toEqual(Object.fromEntries(page.held.map(entry => [entry.story.id, entry.refusal])));
  }
});
