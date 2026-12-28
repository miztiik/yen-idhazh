import { writeFileSync } from 'node:fs';
import { test, expect } from './support/door-page';
import { reliabilityPublished, sourceHealthView, type SourceHealthView } from '../src/lib/server/payload';
import { yieldChart, yieldSlots } from '../src/lib/console/voices/source-yield';
import type { Row } from '../src/lib/data/ledger';
import { feedRecovery, orderedFeedRows } from '../src/lib/console/voices/curation/feed-evidence';
import { articleFailure, articleFailureReasons, sourceLoss, sourceOffers } from '../src/lib/console/voices/curation/article-evidence';
import { failureTrend, reasonTotals } from '../src/lib/console/voices/curation/trend';
import { activeFeeds, type FeedChoice } from '../src/lib/console/voices/curation/active-feeds';
import { indexArticleLosses, rankArticleLosses } from '../src/lib/console/voices/curation/rank-article-losses';
import { publisherRequestSummaries, summarizeArticleRequests } from '../src/lib/console/voices/curation/request-evidence';
import { requestOutcomeTrend } from '../src/lib/console/voices/curation/request-trend';
import { averageSelection, selectionEvidence, topSelections } from '../src/lib/console/voices/why-chosen';
/** A view the way the producer writes it today, built rather than read.
 *
 * Built, because the question is what the reader does with a shape no committed
 * file has to keep having. A fixture taken off the archive answers it until the
 * day the archive stops carrying that shape, and then it answers nothing while
 * still passing (`CLAUDE.md` section 12).
 */
function view(): SourceHealthView {
    return {
        version: '2026-12-24',
        generated_at: '2026-09-14T06:00:00Z',
        run_id: '2026-09-14-1',
        headline_sentence: 'Nothing on this page is outside its bound.',
        reliability_floor: 0.5,
        reliability_window_days: 30,
        min_complete_days: 30,
        complete_dates: 9,
        yield_readable: false,
        first_date: '2026-09-05',
        last_date: '2026-09-13',
        yield_alarm_point: 0.5,
        yield_alarm_min_decisions: 30,
        dwell_days: 14,
        auto_retire: false,
        dwell_dates: [],
        sources: [
            {
                source_id: 'canary-one',
                title: 'Canary One',
                availability: 'answering',
                retired: false,
                retired_on: null,
                opportunities: 12,
                publications: 9,
                source_failures: 1,
                reliability: 0.75,
                reliability_articles: 8,
                recent_days: [],
                days_under_the_mark: 0,
                retires_on: null
            }
        ]
    };
}
test('source yield sums each day across sources and stacks published under lost', () => {
    const day = (date: string, opportunities: number, publications: number, source_failures: number) =>
        ({ date, opportunities, publications, source_failures });
    const [row] = view().sources;
    const saved = { ...view(), dwell_dates: ['2026-09-12', '2026-09-13'], sources: [
        { ...row!, recent_days: [day('2026-09-12', 6, 3, 2), day('2026-09-13', 2, 1, 0)] },
        { ...row!, source_id: 'canary-two', recent_days: [day('2026-09-12', 4, 1, 3)] }
    ] };
    const slots = yieldSlots(saved);
    const chart = yieldChart(slots, true, 5);
    expect(chart.parts.map((part) => [part.label, part.counts])).toEqual([
        ['Published', [4, 1]], ['Other unpublished', [1, 1]], ['Lost to the source', [5, 0]]
    ]);
    expect(chart.stackOrder).toBe('series');
    expect(chart.headline.values).toEqual([40, null]);
    expect(yieldChart(slots, false, 5).headline).toMatchObject({ unit: 'count', values: [4, 1] });
});
test('a view published before the factor counted articles keeps its count', ({}, testInfo) => {
    const [{ reliability_articles, ...row }] = view().sources;
    const path = testInfo.outputPath('source-health.json');
    writeFileSync(path, JSON.stringify({ ...view(), sources: [{ ...row, reliability_reads: reliability_articles }] }));
    expect(sourceHealthView(path)?.sources[0]?.reliability_articles).toBe(8);
});

test('curation recovery needs an actual check after the saved deadline for the same address', () => {
	const rest = { date: '2026-12-25', feed_id: 'one', endpoint_key: 'held', run_id: '2026-12-25-1', availability: 'resting',
		availability_updated_at: '2026-12-25T08:00:00Z', rest_until: '2026-12-26T08:00:00Z' };
	const check = (id: string, endpoint: string, clock: string, result: string): Row => ({
		date: '2026-12-26', feed_id: 'one', endpoint_key: endpoint, run_id: `2026-12-26-${id}`,
		checked_at: `2026-12-26T${clock}:00Z`, links: JSON.stringify([{ traceId: 'trace', spanId: id }]), check_result: result, items: 2
	});
	const returned = check('4', 'held', '08:00', 'valid-feed');
	const failed = { ...check('5', 'held', '08:01', 'other-http-failure'), feed_id: 'two', status: 429 };
	const view = feedRecovery(orderedFeedRows([rest, { ...rest, date: '2026-12-26', run_id: '2026-12-26-1' },
		{ ...rest, feed_id: 'two' }, check('2', 'held', '07:58', 'timeout'), check('3', 'changed', '08:00', 'valid-feed'),
		returned, failed, returned, failed]));
	expect(view.recoveries.map(({ feed, result, reason }) => ({ feed, result, reason }))).toEqual([
		{ feed: 'one', result: 'Returned with entries', reason: null },
		{ feed: 'two', result: 'Failed check', reason: 'HTTP 429: rate limited' }
	]);
});

test('curation failure stacks keep unnamed reasons in each slot without converting a gap to zero', () => {
	const forbidden = 'HTTP 403: forbidden', limited = 'HTTP 429: rate limited';
	const reasons = [[forbidden, forbidden, limited, 'Timed out'], [], null, [limited, 'Network error']];
	expect(failureTrend(reasons, 2, 'Failed checks').map(({ label, values }) => [label, values])).toEqual([
		[forbidden, [2, 0, null, 0]], [limited, [1, 0, null, 1]], ['Other reasons', [1, 0, null, 1]]
	]);
});

test('request accounting keeps recovery work separate from one final article outcome and pools publisher denominators', () => {
	const health = (feed: string, run: string, groups: { http_status: number | null; failure_code: string | null; count: number }[]): Row => ({
		date: '2026-12-28', run_id: run, attempt: 1, feed_id: feed, endpoint_key: feed, publisher_id: 'publisher',
		article_requests: groups.reduce((sum, group) => sum + group.count, 0), article_request_outcomes: JSON.stringify(groups)
	});
	const blocked = health('one', 'blocked', [{ http_status: 403, failure_code: 'http', count: 2 }]);
	const recovered = health('two', 'recovered', [
		{ http_status: 403, failure_code: 'http', count: 1 }, { http_status: 200, failure_code: null, count: 1 }
	]);
	expect(summarizeArticleRequests([blocked, blocked])).toMatchObject({ total: 2, failed: 2, succeeded: 0, failedShare: 1 });
	expect([articleFailure({ reason_code: 'FETCH_FAILED', http_status: 403 })].filter(Boolean)).toHaveLength(1);
	expect(summarizeArticleRequests([recovered])).toMatchObject({ total: 2, failed: 1, succeeded: 1, failedShare: 0.5 });
	const mostlyClean = health('three', 'clean', [{ http_status: 200, failure_code: null, count: 8 }]);
	expect(publisherRequestSummaries([blocked, mostlyClean])[0]).toMatchObject({ publisherId: 'publisher', total: 10, failed: 2, failedShare: 0.2 });
	expect(summarizeArticleRequests([blocked, { ...blocked, attempt: 2 }])).toMatchObject({ total: 4, failed: 4 });
});

test('request outcomes retain unknown history, real zero and body-read failures, and chart counted groups without expansion', () => {
	const row = (requests: number | null, outcomes: unknown): Row => ({
		article_requests: requests, article_request_outcomes: outcomes === null ? null : JSON.stringify(outcomes)
	});
	const bodyFailure = row(1, [{ http_status: 200, failure_code: 'timeout', count: 1 }]);
	expect(summarizeArticleRequests([bodyFailure])).toMatchObject({ total: 1, succeeded: 0, failed: 1, failedShare: 1 });
	const old = row(8, null), zero = row(0, []);
	expect(summarizeArticleRequests([old])).toMatchObject({ total: 8, unclassified: 8, failedShare: null, complete: false });
	expect(summarizeArticleRequests([zero])).toMatchObject({ total: 0, unclassified: 0, failedShare: null, complete: true });
	expect(summarizeArticleRequests([old, bodyFailure])).toMatchObject({ total: 9, failed: 1, unclassified: 8, failedShare: null });
	expect(summarizeArticleRequests([row(null, null)])).toMatchObject({ total: null, failedShare: null, complete: false });
	expect(summarizeArticleRequests([row(1, [{ http_status: null, failure_code: null, count: 1 }])]))
		.toMatchObject({ total: 1, succeeded: 0, unclassified: 1, failedShare: null, complete: false });
	expect(publisherRequestSummaries([old, bodyFailure])[0].publisherId).toBeNull();
	const measured = summarizeArticleRequests([row(1000001, [
		{ http_status: 403, failure_code: 'http', count: 1000000 },
		{ http_status: 200, failure_code: 'timeout', count: 1 }
	])]);
	expect(requestOutcomeTrend([measured, summarizeArticleRequests([old]), summarizeArticleRequests([])], 1)
		.map(({ label, values }) => [label, values])).toEqual([
			['Responses without a request failure', [0, 0, null]],
			['HTTP 403: forbidden', [1000000, 0, null]],
			['Other request failures', [1, 0, null]],
			['Outcome not recorded', [0, 8, null]]
		]);
	expect(() => summarizeArticleRequests([row(2, [])])).toThrow('do not reconcile');
});

test('score breakdown averages the same complete cohort on the 0-1 score scale', () => {
	const rated = (key: string, website: number, feed: number, novelty: number, ceiling?: number) => selectionEvidence({
		url_key: key, ratings: JSON.stringify({
			feed_authority_score: 1, recency_score: 0.5, base_article_score: 2,
			marginal_score: ceiling ? Math.max(0, 2 + website + feed + novelty) / ceiling : 2 + website + feed + novelty,
			adjustments: [
				{ term: 'article_pass_rate', value: -0.25 }, { term: 'substance_quality_score', value: 0.75 },
				{ term: 'domain_diversity_penalty', value: website }, { term: 'feed_diversity_penalty', value: feed },
				{ term: 'novelty_bonus', value: novelty }, ...(ceiling ? [{ term: 'score_ceiling', value: ceiling }] : [])
			]
		})
	}, 5);
	const penalized = rated('same', -58, -29, 0);
	const preferred = rated('same', 0, 0, 0.25);
	const incomplete = selectionEvidence({ url_key: 'partial', ratings: '{"marginal_score":-90}' }, 5);
	expect(incomplete.marginal).toBe(0);
	const average = averageSelection([penalized, preferred, incomplete])!;
	expect(average).toMatchObject({ count: 2, base: 0.4, novelty: 0.025, marginal: 0.225 });
	expect(average.website + average.feed).toBeCloseTo(-0.2, 12);
	expect(rated('saved', 0, 0, 0, 4).parts).toMatchObject({ base: 0.5, marginal: 0.5 });
	expect(topSelections([penalized, preferred, incomplete, rated('another', -1, 0, 0)], 2)
		.map(({ row, parts }) => [row.url_key, parts.marginal])).toEqual([['same', 0.45], ['another', 0.2]]);
});

test('curation loss reasons retain HTTP status without charging rate limits or double-counting publication', () => {
	const date = '2026-12-26';
	const blocked = (key: string, status: number) => ({ date, feed_id: 'active', url_key: key,
		reason_code: 'FETCH_FAILED_HTTP', fetch_failure: 'http', http_status: status });
	const rejections = [blocked('once', 403), blocked('twice', 403), blocked('twice', 403), blocked('limit', 429),
		{ ...blocked('other', 404), feed_id: 'retired' }];
	const offers = sourceOffers([{ date, source_id: 'active', url_key: 'once', outcome: 'ok' }],
		rejections, new Set([date]), new Set(['active']));
	expect(offers.map((offer) => offer.published ? 'Published' : sourceLoss(offer))).toEqual(['Published', 'Planner: HTTP 403: forbidden']);
	const bySlot = [articleFailureReasons(rejections, 'active'), articleFailureReasons(rejections.slice(-1), 'active'), articleFailureReasons([], 'active')];
	expect(failureTrend(bySlot, 1, 'Recorded failures').map(({ label, values }) => [label, values])).toEqual([
		['HTTP 403: forbidden', [3, 0, null]], ['Other reasons', [1, 0, null]]
	]);
	expect(reasonTotals(bySlot)).toEqual([['HTTP 403: forbidden', 3], ['HTTP 429: rate limited', 1]]);
	expect(articleFailure({ reason_code: 'REJECTED_GLOBAL_CAPACITY_REACHED' })).toBeNull();
});

test('active feed choices exclude current retirements without inheriting retirement from a replaced endpoint', () => {
	const catalog = ['current', 'retired', 'resting-feed'].map((id) => ({
		id, title: 'Same title', endpoint_key: 'new', publisher_id: null, weight: 1
	}));
	const saved = (feed_id: string, endpoint_key: string, availability: string): Row =>
		({ date: '2026-12-26', feed_id, endpoint_key, availability });
	expect(activeFeeds(catalog, [
		saved('current', 'old', 'retired'), saved('retired', 'new', 'retired'), saved('resting-feed', 'new', 'resting'),
		saved('unconfigured', 'new', 'eligible')
	]).map(({ id, label }) => [id, label])).toEqual([
		['current', 'Same title (current)'], ['resting-feed', 'Same title (resting-feed) (resting)']
	]);
});

test('the loss reason changes the leading publisher and preserves feed, day and unmapped counts', () => {
	const date = '2026-12-26', next = '2026-12-27';
	const catalog = new Map<string, FeedChoice>([
		['one', { id: 'one', title: 'One', endpoint_key: 'one', publisher_id: 'p', weight: 1 }],
		['two', { id: 'two', title: 'Two', endpoint_key: 'two', publisher_id: 'q', weight: 1 }],
		['unknown', { id: 'unknown', title: 'Unknown', endpoint_key: 'unknown', publisher_id: null, weight: 1 }]
	]);
	const failed = (feed_id: string, url_key: string, day: string, reason: 'short' | '403'): Row => ({
		date: day, feed_id, url_key, reason_code: reason === 'short' ? 'REJECTED_SCREENING_MIN_WORDS' : 'FETCH_FAILED_HTTP',
		fetch_failure: reason === 'short' ? null : 'http', http_status: reason === 'short' ? null : 403
	});
	const repeated = failed('one', 'same', date, '403');
	const offers = sourceOffers([{ date, source_id: 'one', url_key: 'published', outcome: 'ok' }], [
		repeated, repeated, failed('one', 'same', date, 'short'), failed('one', 'published', date, '403'),
		failed('two', 'one', date, 'short'), failed('two', 'one', next, 'short'), failed('unknown', 'one', next, '403')
	], new Set([date, next]), new Set(catalog.keys()));
	const { byReason, losses } = indexArticleLosses(offers);
	expect(losses).toHaveLength(4);
	const forbidden = rankArticleLosses(byReason.get('Planner: HTTP 403: forbidden')!, catalog, 1);
	expect(forbidden.leaders).toEqual([{ id: 'p', total: 1, days: new Map([[date, 1]]), feeds: [['one', 1]] }]);
	expect(forbidden.unmapped).toEqual([['unknown', 1]]);
	expect(forbidden.byDay).toEqual(new Map([[date, 1], [next, 1]]));
	expect(rankArticleLosses(byReason.get('Planner: Too little text')!, catalog, 1).leaders[0])
		.toMatchObject({ id: 'q', total: 2, feeds: [['two', 2]] });
	expect(sourceLoss(losses[0]!)).toBe('Multiple recorded reasons');
});
test('a view written before the ranking factor existed draws an absence, not a crash', () => {
    // The reliability fields landed on 2026-09-14, and a page that read
    // `row.reliability.toFixed(3)` off an older view without asking threw during
    // prerender and took the whole route out of the build - the census and the
    // failure list with it, neither of which needs the field.
    //
    // The key is removed from a built view rather than counted in the committed
    // tree. A test that asserted "some committed view still lacks the field" goes
    // green today and red on the day the last old view ages out, which is a date
    // on the calendar rather than a change anybody made.
    expect(reliabilityPublished(view()), 'a current view reads as unpublished').toBe(true);
    const old = view() as Partial<SourceHealthView>;
    delete old.reliability_floor;
    delete old.reliability_window_days;
    delete old.headline_sentence;
    for (const row of old.sources ?? []) {
        delete (row as Partial<(typeof row)>).reliability;
        delete (row as Partial<(typeof row)>).reliability_articles;
    }
    expect(reliabilityPublished(old as SourceHealthView), 'a view from before the field reads as carrying it, so the page would draw a bar over nothing').toBe(false);
    // And the two states either side of the guard are distinguishable from
    // absence: no view at all is also false, and that is the state the panel was
    // already drawing an absence for.
    expect(reliabilityPublished(null)).toBe(false);
});
