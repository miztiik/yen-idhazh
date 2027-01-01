/** Do the planner docs pages gate, score, order, save and trace articles as the planner's code does? */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  deriveDigestRankScore, FeedDiversityPolicySchema, FeedIngestCandidateSchema, FeedIngestConfigSchema,
  maximumSelectionScore, NumericalSelectionInputSchema, PLANNER_API_PATHS, PLANNER_API_PREFIX, roundScore,
  toSelectionScore,
} from "@idhazh/common-contracts";
import type { ScreenedCandidate } from "@idhazh/common-contracts";
import { DroppedCells } from "@idhazh/common-contracts/schemas/eval-row";
import { gradeFaithfulness } from "../../../backend/digest-publication/src/project-worker-item-to-digest-item";
import {
  applyFeedCheck, createUnknownFeedLifecycle, resolveFeedEligibility,
} from "../src/availability/feed-lifecycle";
import type { FeedCheck } from "../src/availability/feed-lifecycle";
import { loadPlanningConfig } from "../src/config/resolve-policy";
import { curateArticles } from "../src/curate-article-portfolio/editorial-selection";
import { selectDiverseArticles } from "../src/curate-article-portfolio/select-diverse-articles";
import { deriveArticleIdentity } from "../src/harvest-feeds/article-identity";
import { calculateFreshness } from "../src/screen-article-candidates/freshness-decay";
import { createSubstanceScorer } from "../src/screen-article-candidates/score-article-substance";
import { screenArticleCandidates } from "../src/screen-article-candidates/triage-gates";
import { websiteGroup } from "../src/website-group";

type Settings = ReturnType<typeof FeedIngestConfigSchema.parse>;
type Article = {
  id: string; title: string; feed: string; site: string; weight: number; age: number | null; pass: number | null;
  words: number; density: number; published?: boolean; shouting?: boolean; punctuation?: boolean; mismatch?: boolean;
};
type Parts = {
  authority: number; recency: number; delivery: number; base: number;
  substance: { length: number; detail: number; headline: number; total: number };
};
type Terms = { website: number; feed: number; bonus: number };
type DropReason = Awaited<ReturnType<typeof screenArticleCandidates>>["rejections"][number]["drop_reason"];
type Step = { picks: { id: string; score: number; terms: Terms }[] };
type Score = {
  SETTINGS: Record<string, number | boolean>; RANK_SLOTS: number; RANK_POOL: readonly Article[];
  readSettings(planner: unknown, digest: unknown): Record<string, number | boolean>;
  substanceScore(article: Partial<Article>, settings: object): Parts["substance"];
  baseScore(article: Article, settings: object): Parts;
  repeatTerms(websiteWins: number, feedWins: number, settings: object): Terms;
  scoreNow(base: number, terms: Terms): number;
  savedScores(parts: Parts, terms: Terms, settings: object): { base: number; ceiling: number; score: number; rank: number };
  gateFailure(article: Article, settings: object): { code: DropReason } | null;
  gradeBand(score: number | null, settings: object): { band: string; reason: string | null };
  rankSteps(settings: object, diversity: boolean): { pool: (Article & { base: number })[]; steps: Step[] };
};
type Handoff = { kind: string; call: string };
type Paths = {
  PATH_STEPS: Record<string, { handoffs: Handoff[] }>;
  SCENARIOS: Record<string, { steps: string[]; secondary?: Handoff[] }>;
};
type Replay = {
  SQUARES: { first: number; new: number };
  JOURNEYS: { letter: string; position: number; captions: string[] }[];
  run1Outcome(position: number): string;
  squareState(step: number, group: "first" | "new", position: number): string;
};
type Winner = {
  rank: number; feed_id: string; host: string; source_weight: number; age_hours: number; authority: number;
  recency: number; article_pass_adjustment: number; substance: number; base_score: number; domain_penalty: number;
  feed_penalty: number; novelty: number; marginal_score: number;
};
type Runs = {
  RETURNING_PICKS: { day: string; limit: number; runs: { fresh: number; returning: number }[] };
  SNAPSHOT: {
    run_settings: {
      article_limit: number; source_authority_weight: number; recency_weight: number; recency_half_life_hours: number;
      lambda_domain: number; lambda_feed: number; novelty_bonus: number;
    };
    snapshot: {
      started_at: string; selected_count: number; selected_feeds: number; selected_website_groups: number;
      mean_substance_score: number; rejected_count: number;
    };
    selected: Winner[];
    rejection_reasons: { count: number }[];
    rejection_stages: { count: number }[];
  };
};

const root = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
// The pages load these scripts in the browser; the test runs the same bytes.
function load<T>(name: string, key: string): T {
  const sandbox: Record<string, unknown> = {};
  new Function("globalThis", read(`docs/concepts/planner/${name}`))(sandbox);
  return sandbox[key] as T;
}
const score = load<Score>("score-planner-articles.js", "plannerScore");
const paths = load<Paths>("list-planner-paths.js", "plannerPaths");
const replay = load<Replay>("replay-two-runs.js", "plannerReplay");
const runs = load<Runs>("list-recorded-runs.js", "plannerRuns");

const authored = JSON.parse(read("config/feed-ingest-plan.json"));
const digest = JSON.parse(read("config/idhazh.json"));
const config: Settings = FeedIngestConfigSchema.parse(authored);
const NOW = "2026-01-02T12:00:00Z";
const RUN_ID = "2026-01-02-1";
const TRACE = "0123456789abcdef0123456789abcdef";
const hoursBefore = (hours: number) =>
  new Date(Math.round(Date.parse(NOW) / 1000 - hours * 3600) * 1000).toISOString().replace(".000Z", "Z");
const uuid = (ordinal: number) => `00000000-0000-4000-8000-${ordinal.toString(16).padStart(12, "0")}`;
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const water = (count: number) => Array.from({ length: count }, () => "water").join(" ");
const settingsOf = () => score.SETTINGS;

/** Candidate ids ascend with the page's ids, so an exact tie breaks the same way in both. */
function candidateFor(article: Article, ordinal: number) {
  const identity = deriveArticleIdentity(`https://${article.site}/${article.id}`);
  return FeedIngestCandidateSchema.parse({
    date: NOW.slice(0, 10), traceId: TRACE, run_id: RUN_ID, candidate_id: uuid(ordinal), entry_ordinal: ordinal,
    feed_id: slug(article.feed), source: {
      feed_id: slug(article.feed), publisher_id: null, feed_url: `https://${article.site}/feed.xml`,
      title: article.feed, status: "active", weight: article.weight,
    },
    canonical_url: identity.canonical_url, url_key: identity.url_key, title: article.title, categories: [],
    article_text: water(article.words), word_count: article.words, author: null,
    published_at: article.age === null ? null : hoursBefore(article.age), fetched_at: NOW,
  });
}

async function screen(articles: readonly Article[]) {
  const order = [...articles].sort((a, b) => (a.id < b.id ? -1 : 1)).map(article => article.id);
  const candidates = articles.map(article => candidateFor(article, order.indexOf(article.id) + 1));
  const published = articles.flatMap((article, at) => article.published ? [candidates[at]!.url_key] : []);
  const result = await screenArticleCandidates({
    candidates, observations: {}, discovered: { availability: "unavailable" }, planning: loadPlanningConfig(authored),
    clock_config: { collect: { max_future_hours: digest.collect.max_future_hours } },
    run: { now: NOW, run_id: RUN_ID, traceId: TRACE },
    exclusions: {
      published_window_days: digest.collect.published_window_days, settled_failure_codes: {},
      published_on: Object.fromEntries(published.map(key => [key, "2026-01-01"])),
    },
  });
  const idOf = new Map(candidates.map((candidate, at) => [candidate.candidate_id, articles[at]!.id]));
  return { ...result, idOf };
}

/** The curation the selection operation runs, on screened candidates carrying the page's substance points. */
function curate(admitted: ScreenedCandidate[], idOf: Map<string, string>, articles: readonly Article[], limit: number,
  using = config) {
  const byId = new Map(articles.map(article => [article.id, article]));
  const scored = admitted.map(entry => {
    const article = byId.get(idOf.get(entry.candidate.candidate_id)!)!;
    return { ...entry, freshness: {
      ...entry.freshness, substance_word_count: article.words,
      substance_score: score.substanceScore(article, settingsOf()).total,
    } };
  });
  const passRates = new Map(admitted.map(entry =>
    [entry.candidate.feed_id, { article_pass_rate: byId.get(idOf.get(entry.candidate.candidate_id)!)!.pass }]));
  const urlIds = new Map(admitted.map(entry => [entry.candidate.url_key, idOf.get(entry.candidate.candidate_id)!]));
  const result = curateArticles({
    articles: scored, selectionStartedAt: NOW, health: passRates,
    context: { run_id: RUN_ID, date: NOW.slice(0, 10), writer: { attempt: 1 } },
    batch: { context: { now: NOW }, request: { article_limit: limit }, evidence: {}, observations: {} },
    inputs: { harvest: { config: using }, clock_config: { collect: { reliability_floor: digest.collect.reliability_floor } } },
  } as unknown as Parameters<typeof curateArticles>[0]);
  return result.articles.map(row => ({ id: urlIds.get(row.url_key)!, ratings: row.ratings }));
}

const offset = config.curate_articles.substance.headline_hype_penalty;
function expectSavedRow(row: ReturnType<typeof curate>[number], article: Article, terms: Terms) {
  const parts = score.baseScore(article, settingsOf());
  const saved = score.savedScores(parts, terms, settingsOf());
  const adjustment = (term: string) => row.ratings.adjustments.find(entry => entry.term === term)!.value;
  expect([row.ratings.base_article_score, row.ratings.marginal_score], article.id).toEqual([saved.base, saved.score]);
  expect([row.ratings.recency_score, adjustment("article_pass_rate"), adjustment("domain_diversity_penalty"),
    adjustment("feed_diversity_penalty"), adjustment("novelty_bonus"), adjustment("score_ceiling")], article.id)
    .toEqual([roundScore(parts.recency), roundScore(parts.delivery), roundScore(-terms.website),
      roundScore(-terms.feed), roundScore(terms.bonus), saved.ceiling]);
  expect(deriveDigestRankScore(row.ratings, offset), article.id).toBe(saved.rank);
}

test("the pages start from the committed settings", () => {
  expect(score.readSettings(config, digest)).toEqual(score.SETTINGS);
  expect(score.savedScores(score.baseScore(score.RANK_POOL[0]!, settingsOf()), score.repeatTerms(0, 0, settingsOf()),
    settingsOf()).ceiling).toBe(maximumSelectionScore(config));
});

test("screening refuses the example articles the page refuses, for the page's reason", async () => {
  const short = score.RANK_POOL.find(article => article.id === "e1")!;
  const extra: Article[] = [
    { ...short, id: "g1", age: 40 },
    { ...short, id: "g2", age: 40, published: true },
  ];
  const articles = [...score.RANK_POOL, ...extra];
  const { admitted, rejections, idOf } = await screen(articles);
  expect(admitted.map(entry => idOf.get(entry.candidate.candidate_id)))
    .toEqual(articles.filter(article => !score.gateFailure(article, settingsOf())).map(article => article.id));
  expect(Object.fromEntries(rejections.map(rejection => [idOf.get(rejection.candidate_id!)!, rejection.drop_reason])))
    .toEqual(Object.fromEntries(articles.flatMap(article => {
      const failure = score.gateFailure(article, settingsOf());
      return failure ? [[article.id, failure.code]] : [];
    })));
});

test("substance points are the planner's length, density and headline arithmetic", () => {
  const scorer = createSubstanceScorer(config.curate_articles.substance);
  for (const words of [0, 100, 749, 750, 3500, 3501, 4750, 6000, 8000]) {
    const real = scorer("water", water(words));
    const page = score.substanceScore({ words, density: 0 }, settingsOf());
    expect([page.length, page.total], `${words} words`).toEqual([real.length_score, real.substance_score]);
  }
  const half = "Alice counted 12 samples. The team reviewed them. They published results. Further work continues.";
  const full = "Alice counted 12 samples. Bob reviewed 3 records.";
  for (const [body, density] of [[half, 0.5], [full, 2]] as const) {
    expect(score.substanceScore({ words: 750, density }, settingsOf()).detail).toBe(scorer("", body).density_score);
  }
  for (const [title, body, flags] of [
    ["BIG NEWS", "Alice counted 12 news samples. Bob reviewed 3 records.", [true, false, false]],
    ["water!!", "Alice counted 12 water samples. Bob reviewed 3 records.", [false, true, false]],
    ["Unrelated events", full, [false, false, true]],
    ["BIG NEWS!!", full, [true, true, true]],
  ] as const) {
    const real = scorer(title, body);
    expect([real.shouting, real.punctuation, real.opening_mismatch], title).toEqual([...flags]);
    const [shouting, punctuation, mismatch] = flags;
    expect(score.substanceScore({ words: 750, density: 0, shouting, punctuation, mismatch }, settingsOf()).headline,
      title).toBeCloseTo(real.headline_deduction, 12);
  }
});

test("repeat penalties and the new-feed bonus grow as the selector grows them", () => {
  const policy = FeedDiversityPolicySchema.parse(config.curate_articles.diversity);
  const records = Array.from({ length: 6 }, (_, at) => NumericalSelectionInputSchema.parse({
    candidate_id: uuid(at + 1), url_key: (at + 1).toString(16).padStart(64, "0"), feed_id: "one",
    website_group: "one.example", base_score: 3,
  }));
  selectDiverseArticles(records, records.length, policy).chosen.forEach((choice, wins) => {
    const terms = score.repeatTerms(wins, wins, settingsOf());
    expect([choice.domain_diversity_penalty, choice.feed_diversity_penalty, choice.novelty_bonus, choice.score])
      .toEqual([-terms.website, -terms.feed, terms.bonus, score.scoreNow(3, terms)]);
  });
});

test("the re-ranking example picks, orders and saves as the planner's selector and curation do", async () => {
  const policy = FeedDiversityPolicySchema.parse(config.curate_articles.diversity);
  const order = score.RANK_POOL.map(article => article.id).sort();
  for (const diversity of [true, false]) {
    const { pool, steps } = score.rankSteps(settingsOf(), diversity);
    const records = pool.map(item => NumericalSelectionInputSchema.parse({
      candidate_id: uuid(order.indexOf(item.id) + 1),
      url_key: deriveArticleIdentity(`https://${item.site}/${item.id}`).url_key, feed_id: slug(item.feed),
      website_group: websiteGroup(`https://${item.site}/${item.id}`,
        config.curate_articles.website_grouping.include_private_suffixes),
      base_score: item.base,
    }));
    const { chosen } = selectDiverseArticles(records, score.RANK_SLOTS,
      diversity ? policy : { lambda_domain: 0, lambda_feed: 0, novelty_bonus: 0 },
      config.curate_articles.min_selection_score * maximumSelectionScore(config));
    expect(chosen.map(choice => [order[parseInt(choice.record.candidate_id.slice(-12), 16) - 1], choice.score]))
      .toEqual(steps.at(-1)!.picks.map(pick => [pick.id, pick.score]));
  }
  const { admitted, idOf } = await screen(score.RANK_POOL);
  const rows = curate(admitted, idOf, score.RANK_POOL, score.RANK_SLOTS);
  const picks = score.rankSteps(settingsOf(), true).steps.at(-1)!.picks;
  expect(rows.map(row => row.id)).toEqual(picks.map(pick => pick.id));
  rows.forEach((row, at) => expectSavedRow(row, score.RANK_POOL.find(article => article.id === row.id)!, picks[at]!.terms));
});

test("the formula's inputs score and save as the curation saves them", async () => {
  const start = score.RANK_POOL[0]!;
  const cases: Partial<Article>[] = [
    { weight: 0.95, age: 6, pass: 0.9, words: 600, density: 0.8 },
    { age: null, pass: null, words: 5000, density: 2 },
    { weight: 0.5, age: 30, pass: 0.2, words: 200, density: 0.3, shouting: true, mismatch: true },
  ];
  // The scoring arithmetic is the subject, so no case may fall below the selection minimum.
  const unfloored = { ...config, curate_articles: { ...config.curate_articles, min_selection_score: 0 } };
  for (const change of cases) {
    const article = { ...start, ...change };
    const { admitted, idOf } = await screen([article]);
    const [row] = curate(admitted, idOf, [article], 1, unfloored);
    expectSavedRow(row!, article, score.repeatTerms(0, 0, settingsOf()));
  }
});

test("a published address is blocked in the next run and an earlier loser competes again", async () => {
  const [winner, loser] = [score.RANK_POOL[0]!, score.RANK_POOL[2]!];
  const { admitted, rejections, idOf } = await screen([{ ...winner, published: true }, loser]);
  expect(rejections.map(rejection => rejection.drop_reason)).toEqual(["ALREADY_PUBLISHED"]);
  expect(admitted.map(entry => idOf.get(entry.candidate.candidate_id))).toEqual([loser.id]);

  const states = (step: number) => [
    ...Array.from({ length: replay.SQUARES.first }, (_, position) => replay.squareState(step, "first", position)),
    ...Array.from({ length: replay.SQUARES.new }, (_, position) => replay.squareState(step, "new", position)),
  ];
  const picked = (step: number) => states(step).flatMap((state, at) => state === "selected" ? [at] : []);
  // A square is a tenth of the article limit, so each run picks ten.
  expect([picked(2).length, picked(6).length]).toEqual([10, 10]);
  expect(picked(6).filter(at => picked(2).includes(at))).toEqual([]);
  expect(picked(6).some(at => at < replay.SQUARES.first && replay.run1Outcome(at) === "notpicked")).toBe(true);
  const [a, b, c] = replay.JOURNEYS.map(journey => journey.position);
  expect([replay.squareState(2, "first", a!), replay.squareState(5, "first", a!)]).toEqual(["selected", "published"]);
  expect([replay.squareState(2, "first", b!), replay.squareState(6, "first", b!)]).toEqual(["notpicked", "selected"]);
  expect([replay.squareState(2, "first", c!), replay.squareState(6, "first", c!)]).toEqual(["notpicked", "notpicked"]);
});

test("the recorded runs add up and replay through today's selector", () => {
  const { RETURNING_PICKS, SNAPSHOT } = runs;
  for (const run of RETURNING_PICKS.runs) expect(run.fresh + run.returning).toBe(RETURNING_PICKS.limit);
  const { run_settings: ran, snapshot, selected } = SNAPSHOT;
  const records = selected.map((item, at) => NumericalSelectionInputSchema.parse({
    candidate_id: uuid(at + 1), url_key: (at + 1).toString(16).padStart(64, "0"), feed_id: item.feed_id,
    website_group: websiteGroup(`https://${item.host}/`, true), base_score: item.base_score,
  }));
  const { chosen } = selectDiverseArticles(records, ran.article_limit,
    { lambda_domain: ran.lambda_domain, lambda_feed: ran.lambda_feed, novelty_bonus: ran.novelty_bonus });
  expect(chosen.map(choice => choice.record.candidate_id)).toEqual(records.map(record => record.candidate_id));
  const policy = { triage: { recency_weight: ran.recency_weight, recency_half_life_hours: ran.recency_half_life_hours } };
  const today = maximumSelectionScore(config);
  selected.forEach((item, at) => {
    const choice = chosen[at]!;
    expect(choice.score).toBeCloseTo(item.marginal_score, 5);
    expect([choice.domain_diversity_penalty, choice.feed_diversity_penalty, choice.novelty_bonus])
      .toEqual([item.domain_penalty, item.feed_penalty, item.novelty].map(value => expect.closeTo(value, 9)));
    expect(item.authority).toBeCloseTo(ran.source_authority_weight * item.source_weight, 9);
    expect(item.authority + item.recency + item.article_pass_adjustment + item.substance).toBeCloseTo(item.base_score, 5);
    const freshness = calculateFreshness({ published_at: hoursBefore(item.age_hours) }, undefined, NOW,
      digest.collect.max_future_hours, policy as Parameters<typeof calculateFreshness>[4]);
    // Publication instants are whole seconds, which moves recency by less than the four places compared.
    expect(freshness.recency_bonus).toBeCloseTo(item.recency, 4);
    // The run page restates each score on today's scale.
    const ceiling = score.savedScores(score.baseScore(score.RANK_POOL[0]!, settingsOf()),
      score.repeatTerms(0, 0, settingsOf()), settingsOf()).ceiling;
    expect(roundScore(Math.min(1, Math.max(0, item.marginal_score) / ceiling)))
      .toBe(toSelectionScore(item.marginal_score, today));
  });
  expect([selected.length, new Set(selected.map(item => item.feed_id)).size,
    new Set(records.map(record => record.website_group)).size])
    .toEqual([snapshot.selected_count, snapshot.selected_feeds, snapshot.selected_website_groups]);
  expect(Math.min(...selected.map(item => item.substance))).toBeGreaterThanOrEqual(snapshot.mean_substance_score);
  for (const rows of [SNAPSHOT.rejection_reasons, SNAPSHOT.rejection_stages]) {
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(snapshot.rejected_count);
  }
  const [, month, day] = RETURNING_PICKS.day.split("-");
  expect(month).toBe("12");
  expect(read("docs/concepts/planner/carry-into-run-2.html")).toContain(`on ${Number(day)} Dec 2026</h2>`);
  expect(read("docs/concepts/planner/read-a-run.html")).toContain(`23 Dec 2026 at ${snapshot.started_at.slice(11, 16)} UTC`);
});

test("feeds rest and retire after the checks the page counts", () => {
  const policy = config.availability;
  const at = (hours: number) => new Date(Date.parse(NOW) + hours * 3_600_000).toISOString();
  const failed = (checkedAt: string) =>
    ({ links: [{}], check_result: "confirmed-http-failure", checked_at: checkedAt, status: 503 }) as unknown as FeedCheck;
  let feed = createUnknownFeedLifecycle();
  expect(resolveFeedEligibility(feed, NOW)).toBe("unknown");
  for (let check = 1; check <= policy.consecutive_failed_checks_before_rest; check += 1) {
    feed = applyFeedCheck(feed, failed(at(check / 10)), policy);
    expect(feed.availability).toBe(check < policy.consecutive_failed_checks_before_rest ? "eligible" : "resting");
  }
  for (let recovery = 1; recovery <= policy.failed_recovery_checks_before_retirement; recovery += 1) {
    feed = applyFeedCheck(feed, failed(new Date(Date.parse(feed.rest_until!) + 1000).toISOString()), policy);
    expect(feed.availability)
      .toBe(recovery < policy.failed_recovery_checks_before_retirement ? "resting" : "retired");
  }
});

test("every API call on the traced paths is one the code declares", () => {
  const declared = new Set<string>(Object.values(PLANNER_API_PATHS).map(path => `POST ${PLANNER_API_PREFIX}${path}`));
  // Other services' routes are read from the files that declare them, so this test installs none of them.
  const addRoute = (file: string, version: string, operation: string, routes = file) => {
    const date = read(file).match(new RegExp(`\\b${version} = "(\\d{4}-\\d{2}-\\d{2})"`))?.[1];
    expect(date, `${version} in ${file}`).toBeDefined();
    expect(read(routes), routes).toContain(operation);
    declared.add(`POST /api/${date}/${operation}`);
  };
  addRoute("services/llama-serving/src/declare-serving-api.ts", "SERVING_API_VERSION", "generate-model-completion");
  addRoute("services/faithfulness-scorer/src/declare-faithfulness-api.ts", "VERSION", "score-faithfulness-window");
  addRoute("services/digest-publisher/src/declare-publisher-contracts.ts", "DIGEST_PUBLISH_ROUTE_VERSION", "publish-digest-day");
  addRoute("services/cluster-stories/src/declare-cluster-paths.ts", "ASSEMBLE_STORY_DAY_VERSION", "assemble-story-day");
  addRoute("services/cluster-stories/src/declare-cluster-paths.ts", "ASSEMBLE_STORY_DAY_VERSION", "record-story-clusters");
  addRoute("services/top-stories/src/declare-selection-contracts.ts", "TOP_STORIES_CONTRACT_VERSION", "select-top-stories",
    "services/top-stories/src/declare-api-paths.ts");
  addRoute("services/text-encoder/src/declare-search-contracts.ts", "SEARCH_VERSION", "encode-search-texts");
  declared.add(`POST ${read("services/digest-worker/src/analyze-digest-article.ts").match(/SPACY_ANALYZE_PATH = "([^"]+)"/)?.[1]}`);

  const handoffs = [...Object.values(paths.PATH_STEPS).flatMap(step => step.handoffs),
    ...Object.values(paths.SCENARIOS).flatMap(path => path.secondary ?? [])];
  const calls = handoffs.map(handoff => handoff.call.replace(/ -> unavailable$/, "")).filter(call => call.startsWith("POST "));
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.filter(call => !declared.has(call))).toEqual([]);
  for (const path of Object.values(paths.SCENARIOS)) {
    expect(path.steps.filter(step => !(step in paths.PATH_STEPS))).toEqual([]);
  }
});

test("the band slider grades as publication does, unscored included", () => {
  const thresholds = { band_high_min: digest.evaluation.band_high_min, band_medium_min: digest.evaluation.band_medium_min };
  for (const value of [null, 0, 0.49, 0.5, 0.79, 0.8, 1]) {
    const { band, reason } = score.gradeBand(value, settingsOf());
    expect({ band, band_reason: reason }, String(value))
      .toEqual(gradeFaithfulness(value ?? undefined, thresholds));
  }
});

test("the stops page names every retired eval field", () => {
  const listed = read("docs/concepts/planner/where-a-path-stops.html").match(/id="retired-fields">([^<]+)</)![1]!;
  expect(listed.match(/[a-z]+(?:_[a-z]+)*/g)!.filter(name => name !== "and")).toEqual([...DroppedCells]);
});
