/** Which sources failed in feed reads or article fetches on the same recorded days? */
import { shiftDay } from '../../data/slice';
import { isDay, type DateStamp, type DaySpan, type Row } from '../../data/slice-shapes';
import type { LedgerReach } from '../../data/ledger-reach';
import type { FeedResult } from '../../server/payload';
import type { LedgerTable } from '../../server/ledger-rows';
import type { RecordRead } from '../recording';
import { windowRange, type Range } from '../queries/window';
import type { TimeWindow } from '../../charts/viewport';
import { answered, failing, preserves, settled, reliability, resultLabel } from '../../feed-health';
import { tileStrip, type TileInput } from '../../charts/d3/tileStrip';
import { plural } from '../../format';
import { utcSpan } from '../window-coverage';
import { datesOf, numberOf, wordOf, readingRecords, dayReadout, type Answer } from './record';

export interface FeedInput { results: FeedResult[]; read: RecordRead }
export const FEED_STATE_WORDS = { absent: 'not recorded as asked', quiet: 'recorded with no failure', fired: 'failed or answered empty' };
export const ARTICLE_STATE_WORDS = { absent: 'fetch not recorded', quiet: 'no recorded failure', fired: 'fetch failures' };
// One result per feed per run, from the build's text cells or the query door's typed cells.
function feedResults(rows: readonly Readonly<Record<string, unknown>>[]): FeedResult[] {
	const text = (value: unknown) => value === null || value === undefined ? '' : String(value);
	return settled(rows.map((row) => ({
		runId: text(row.run_id), date: text(row.date), feedId: text(row.feed_id),
		checkedAt: text(row.checked_at), outcome: text(row.outcome),
		status: row.status ? Number(row.status) : null, items: Number(row.items ?? 0) || 0, detail: text(row.detail)
	})));
}

export function feedInput(table: LedgerTable): FeedInput {
	return { read: table.read, results: feedResults(table.rows) };
}

/** The door's answer with the read outcome the build would have recorded, or null while it is loading. */
export function doorFeedInput(answer: Answer, reach: LedgerReach | undefined): FeedInput | null {
	if (answer === 'pending') return null;
	const empty = (read: RecordRead): FeedInput => ({ read, results: [] });
	if (!('rows' in answer)) return empty(answer.state === 'unreachable'
		? { state: 'unreadable', at: null, fault: null } : { state: 'not-packed' });
	if (answer.state === 'missing') return empty({ state: 'not-packed' });
	if (answer.state === 'unreachable') return empty({ state: 'unreadable', at: answer.at, fault: answer.fault });
	if (reach?.state !== 'ok') return empty({ state: 'not-packed' });
	return {
		read: { state: 'read', through: answer.through ?? reach.through, first: reach.first,
			lastRows: reach.lastRows, lostDays: answer.lostDays, setAside: answer.setAside },
		results: answer.state === 'ok' ? feedResults(answer.rows) : []
	};
}

export function observedFeedDates({ read, results }: FeedInput): DaySpan | null {
	if (read.state !== 'read') return null;
	const days = results.filter((row) => !preserves(row)).map((row) => row.date).filter(isDay).sort();
	const from = days[0], to = days.at(-1);
	return from !== undefined && to !== undefined ? { from, to } : null;
}

/** Keep the comparison and the newer evidence bounded without reading the gap between them. */
export function feedFailureRanges(latest: Range, first: DateStamp, feed: DaySpan | null) {
	const from = feed !== null && feed.from > first ? feed.from : first;
	const to = feed !== null && feed.to < latest.to ? feed.to : latest.to;
	const paired = feed !== null && from <= to ? windowRange(latest.asked, to, from) : null;
	const later = feed === null || feed.to < latest.from ? latest
		: feed.to >= latest.to ? null : windowRange(latest.asked, latest.to, shiftDay(feed.to, 1));
	return { paired, later };
}

export function articleFetchesWaiting(feed: DaySpan | null, articles: readonly Row[]): string | null {
	const newest = articles.map((row) => row.date).filter(isDay).sort().at(-1);
	if (newest === undefined || (feed !== null && newest <= feed.to)) return null;
	const day = utcSpan({ start: newest, end: newest });
	return feed === null ? `Article fetches on ${day} have no observed feed reads to pair with.`
		: `Article fetches on ${day} are awaiting feed reads. The last observed feed read was on ${utcSpan({ start: feed.to, end: feed.to })}.`;
}

const FAILS: Record<string, string> = {
	http_client_error: 'client error', http_rate_limited: 'rate limited',
	http_server_error: 'server error', network_error: 'network error'
};
function commonCode(rows: readonly Row[]): string {
	const codes = new Map<string, number>();
	for (const row of rows) codes.set(wordOf(row.code), (codes.get(wordOf(row.code)) ?? 0) + 1);
	const common = [...codes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
	return common ? FAILS[common[0]] ?? common[0] : 'no failure recorded';
}
function codeCounts(rows: readonly Row[]): string {
	const counts = new Map<string, number>();
	for (const row of rows) {
		const code = FAILS[wordOf(row.code)] ?? wordOf(row.code);
		const status = numberOf(row.http_status);
		const label = `${code} (${status === null ? 'status not recorded' : `HTTP ${status}`})`;
		counts.set(label, (counts.get(label) ?? 0) + 1);
	}
	return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.map(([label, count]) => `${label} on ${count} of ${rows.length} fetches`).join('; ') || 'not recorded';
}
function groupedBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const row of rows) {
		const id = key(row);
		const held = groups.get(id);
		if (held) held.push(row);
		else groups.set(id, [row]);
	}
	return groups;
}
export function feedsFailed(input: FeedInput, articles: readonly Row[], range: Range, feedWindow: TimeWindow, cap: number, marked: number, named: number) {
	articles = articles.filter((row) => wordOf(row.date, '') >= range.from && wordOf(row.date, '') <= range.to);
	const articleDates = new Set(articles.map((row) => wordOf(row.date, '')));
	const articleThrough = [...articleDates].sort().at(-1);
	const common = [...new Set(input.results.filter((row) => !preserves(row) && articleDates.has(row.date))
		.map((row) => row.date))].sort();
	const commonDays = new Set(common);
	const from = common[0], to = common.at(-1);
	const dates = from === undefined || to === undefined ? [] : datesOf({ ...range, from, to });
	const feeds = input.results.filter((row) => commonDays.has(row.date));
	articles = articles.filter((row) => commonDays.has(wordOf(row.date, '')));
	const feedOnly = input.results.filter((row) => row.date >= feedWindow.start && row.date <= feedWindow.end);
	const feedThrough = observedFeedDates({ read: input.read, results: feedOnly })?.to;
	// Grouped once: filtering every row once per source grows with feeds times reads.
	const feedsBySource = groupedBy(feeds, (row) => row.feedId);
	const articlesBySource = groupedBy(articles, (row) => wordOf(row.source_id, ''));
	const sourceIds = [...new Set([...feedsBySource.keys(), ...articlesBySource.keys()])].filter(Boolean);
	const sources = sourceIds.map((sourceId) => {
		const feedRows = feedsBySource.get(sourceId) ?? [];
		const articleRows = articlesBySource.get(sourceId) ?? [];
		const feedFailures = feedRows.filter(failing);
		const feedCodes = new Map<string, number>();
		for (const row of feedFailures) feedCodes.set(resultLabel(row), (feedCodes.get(resultLabel(row)) ?? 0) + 1);
		const commonFeed = [...feedCodes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
		const newestFeedFailure = feedFailures.map((row) => row.date).sort().at(-1);
		const failures = articleRows.filter((row) => Object.hasOwn(FAILS, wordOf(row.code, '')));
		const days = dates.map((date) => {
			const feedDay = feedRows.filter((row) => row.date === date && !preserves(row));
			const articleDay = articleRows.filter((row) => row.date === date);
			const failedFeed = feedDay.filter(failing).length;
			const failedArticle = articleDay.filter((row) => Object.hasOwn(FAILS, wordOf(row.code, ''))).length;
			const knownArticle = articleDay.length > 0 && articleDay.every((row) => typeof row.outcome === 'string' && row.outcome !== '');
			const feed: TileInput = feedDay.length === 0 ? { date, state: 'absent' } : { date, state: failedFeed > 0 ? 'fired' : 'quiet', reading: failedFeed };
			const article: TileInput = !knownArticle && failedArticle === 0 ? { date, state: 'absent' } : { date, state: failedArticle >= marked ? 'fired' : 'quiet', reading: failedArticle };
			return { date, feed, article, feedDay, articleDay };
		});
		const firedDates = days.filter((day) => day.feed.state === 'fired' || day.article.state === 'fired');
		const newestFailure = failures.map((row) => wordOf(row.date, '')).sort().at(-1);
		const record = (kind: 'feed' | 'article') => readingRecords(days.map((day) => ({
			title: `${sourceId}, ${kind}, ${day.date}`, facts: kind === 'feed' ? [
				{ label: 'State', value: FEED_STATE_WORDS[day.feed.state] },
				{ label: 'Feed reads', value: day.feed.state === 'absent' ? 'not recorded as asked' : `${day.feed.reading} failed of ${day.feedDay.length} asked` },
				{ label: 'Answers', value: day.feedDay.map((row) => `${resultLabel(row)}${row.status === null ? '' : `, HTTP ${row.status}`}${row.detail ? `, ${row.detail}` : ''}`).join('; ') || 'not recorded' }
			] : [
				{ label: 'State', value: ARTICLE_STATE_WORDS[day.article.state] },
				{ label: 'Article fetches', value: day.article.state === 'absent' ? 'not recorded as asked' : `${day.article.reading} failed of ${day.articleDay.length} recorded fetches` },
				{ label: 'Code counts', value: codeCounts(day.articleDay) },
				{ label: 'Answers', value: day.articleDay.map((row) => `${FAILS[wordOf(row.code)] ?? wordOf(row.code)}, ${wordOf(row.outcome)}${numberOf(row.http_status) === null ? '' : `, HTTP ${row.http_status}`}; ${wordOf(row.source_form)}, tier ${numberOf(row.tier) ?? 'not recorded'}`).join('; ') || 'not recorded' }
			]
		})));
		return {
			sourceId, fired: firedDates.length,
			feed: tileStrip(days.map((day) => day.feed), { thresholds: [1, 1] }),
			article: tileStrip(days.map((day) => day.article), { thresholds: [marked, named] }),
			feedRecords: dayReadout(record('feed')), articleRecords: dayReadout(record('article')),
			ending: newestFailure ? `mostly ${commonCode(failures)}, last ${newestFailure}` : 'no article failure recorded',
			feedEnding: newestFeedFailure ? `mostly ${commonFeed}, last ${newestFeedFailure}` : 'no feed failure recorded',
			observed: days.some((day) => day.feed.state !== 'absent' || day.article.state !== 'absent'),
			answeredEveryDay: days.length > 0 && days.every((day) => day.feedDay.length > 0 && day.feedDay.every(answered) &&
				day.articleDay.length > 0 && day.articleDay.every((row) => row.outcome === 'ok'))
		};
	}).sort((a, b) => b.fired - a.fired || a.sourceId.localeCompare(b.sourceId));
	const failed = sources.filter((source) => source.fired > 0);
	const clean = sources.filter((source) => source.observed && source.fired === 0);
	const answeredAll = clean.filter((source) => source.answeredEveryDay).length;
	return {
		sources: failed.slice(0, cap), hidden: Math.max(0, failed.length - cap),
		feedRecord: reliability(feedOnly),
		lede: common.length === 0 ? 'There is no UTC day with both feed reads and article fetches, so no common failure count can be stated.'
			: `${plural(failed.length, 'source', 'sources')} failed on at least one day${failed[0] ? `; ${failed[0].sourceId} failed on ${failed[0].fired} of ${plural(common.length, 'shared day', 'shared days')}` : ''}.`,
		tail: `${Math.max(0, failed.length - cap)} more sources failed on fewer days; ${answeredAll} answered on every day. ${clean.length - answeredAll} other observed sources had no recorded failure, but an unobserved or refused ask is not an answer.`,
		feedWaiting: feedThrough && articleThrough && feedThrough > articleThrough ? `Feed results after ${articleThrough} wait for their article fetches; feeds through ${feedThrough} do not extend the common axis.` : null,
		noCommon: common.length === 0,
		completeClean: dates.length > 0 && clean.length > 0 && failed.length === 0 && sources.every((source) => source.answeredEveryDay)
	};
}
export function feedReadNotes(input: FeedInput, window: TimeWindow | null): string[] {
	if (input.read.state === 'not-packed') return ['Not published yet. No feed record is published, so a common feed-and-article count cannot be stated.'];
	if (input.read.state === 'unreadable') return ['Did not arrive. The feed record could not be read, so a common feed-and-article count cannot be stated.'];
	if (window === null) return [];
	const notes: string[] = [];
	if (input.read.first > window.start) notes.push(`Feed records begin on ${input.read.first}; earlier days in this span are not clean feed days.`);
	if (input.read.through < window.end) notes.push(`Feed records stop on ${input.read.through}; later days are not clean feed days.`);
	const lost = input.read.lostDays.filter((date) => date >= window.start && date <= window.end);
	if (lost.length) notes.push(`Feed records were lost for ${lost.join(', ')}; those days are not successful asks.`);
	const setAside = Object.values(input.read.setAside).reduce((sum, count) => sum + count, 0);
	if (setAside) notes.push(`${setAside} feed record files were set aside unread; feed counts may be short.`);
	return notes;
}
