/** Which newsrooms reported a story, what it signals, and where its squares and dots go. */
import { expect, test } from '@playwright/test';
import { developingStories } from '../src/lib/stories/describe-developing';
import { reasonTag, storySignal } from '../src/lib/stories/describe-signals';
import { daySpan, stackDots } from '../src/lib/stories/lay-out-day-line';
import { readEarlierReports } from '../src/lib/stories/read-earlier-reports';
import { readOtherStories, readStories } from '../src/lib/stories/read-stories';
import { stackSquares } from '../src/lib/stories/stack-squares';
import type { DigestLead, DigestViewItem } from '../src/lib/payload/types';

const DAY = '2026-12-27';
const at = (clock: string, day = DAY) => `${day}T${clock}:00Z`;

function item(id: string, source: string, time: string, head: string | null = null): DigestViewItem {
	return {
		item_id: id, source_id: source, source_name: source, title: `Headline ${id}`, summary: 'Summary.',
		published_at: time, same_story_as: head
	} as DigestViewItem;
}

test('each newsroom counts once, with its first report, across the feeds of one publisher', () => {
	const day = { date: DAY, items: [
		{ ...item('a', 'bbc-world', at('09:00')), story_newsrooms: 5 },
		item('b', 'bbc-tech', at('08:00'), 'a'), item('c', 'cna', at('10:00'), 'a'),
		item('d', 'mint', at('07:00'))
	] };
	const [story, unrecorded] = readStories(day, ['a', 'd', 'missing'], { 'bbc-world': 'bbc', 'bbc-tech': 'bbc' });
	expect(story!.reports.map((report) => report.item_id)).toEqual(['b', 'c']);
	expect(story!.newsrooms).toBe(2);
	// The story's two-day count comes from the day file; without one, the day's own count stands.
	expect(story!.storyNewsrooms).toBe(5);
	expect(unrecorded!.storyNewsrooms).toBe(1);
});

test('the earlier day is read whole, for the story the linked report belongs to', async () => {
	const earlier = { date: '2026-12-26', items: [
		item('x', 'cna', at('05:00', '2026-12-26')), item('y', 'mint', at('04:00', '2026-12-26'), 'x'),
		item('z', 'wion', at('03:00', '2026-12-26'))
	] };
	const [story] = readStories({ date: DAY, items: [
		{ ...item('a', 'cna', at('09:00')), also_ran_earlier: [{ date: '2026-12-26', item_id: 'y', source_name: 'Mint' }] }
	] }, ['a']);
	const reports = await readEarlierReports(story!, async () => earlier);
	expect(reports.map((report) => report.item_id)).toEqual(['y', 'x']);
});

test('only a story that joined after the first set is just in, and only on a current edition', () => {
	const lead = (id: string, first: string | null): DigestLead => ({ item_id: id, reason: '', first_led_at: first });
	const leads = [lead('a', at('06:00')), lead('b', at('18:00'))];
	const signal = (which: number, live: boolean, latest = at('06:00')) => storySignal({
		lead: leads[which]!, leads, reports: readStories({ date: DAY, items: [item('r', 's', latest)] }, ['r'])[0]!.reports,
		generatedAt: at('19:00'), live, justInHours: 3, unfoldingHours: 3
	});
	expect(signal(1, true)).toEqual({ kind: 'just-in', at: at('18:00') });
	expect(signal(0, true)).toBeNull();
	expect(signal(0, true, at('17:30'))).toEqual({ kind: 'unfolding', at: at('17:30') });
	expect(signal(1, false, at('18:30'))).toBeNull();
});

test('developing holds what is not a top story and is running on or gaining newsrooms', () => {
	const group = (id: string, count: number, clock: string, ran: number | null = null) =>
		Array.from({ length: count }, (_, n) => {
			const one = item(n ? `${id}-${n}` : id, `${id}-room-${n}`, at(clock), n ? id : null);
			return n === 0 && ran !== null
				? { ...one, newsrooms_previous_day: ran, also_ran_earlier: [{ date: '2026-12-26', item_id: 'y', source_name: 'Mint' }] }
				: one;
		});
	const day = { date: DAY, items: [
		...group('lead', 4, '18:00'), ...group('cooling', 3, '01:00', 4), ...group('gaining', 3, '18:00'),
		...group('more', 4, '01:00', 2), ...group('held', 3, '01:00', 3), ...group('thin', 2, '01:00', 1),
		// Wide yesterday, one newsroom so far today.
		...group('carried', 1, '18:00', 5)
	] };
	const knobs = { growing_newsrooms: 2, fresh_hours: 6, fresh_newsrooms: 3, developing_newsrooms: 3, developing_max: 10 };
	const found = developingStories(readOtherStories(day, ['lead-1']), at('19:00'), true, knobs);
	expect(found.map((entry) => [entry.story.item_id, entry.pace, entry.note])).toEqual([
		['gaining', 'growing', '3 new in 6 h'],
		['carried', 'holding', '5 newsrooms earlier'],
		['cooling', 'cooling', 'no new newsroom in 18 h'],
		['more', 'growing', '2 more today'],
		['held', 'holding', 'still running']
	]);
	// A day that is over compares in full.
	const past = developingStories(readOtherStories(day, ['lead-1']), at('19:00'), false, knobs);
	expect(past.filter((entry) => entry.pace === 'cooling').map((entry) => entry.note)).toEqual([
		'4 fewer that day',
		'1 fewer that day'
	]);
});

test('a reason tag names why, and coverage alone gets none', () => {
	const tag = (reason_kind: DigestLead['reason_kind'], reason_subject: string | null, desk: string | null) =>
		reasonTag({ item_id: 'a', reason: 'Why.', reason_kind, reason_subject }, desk)?.text ?? null;
	expect(tag('watchlist', 'Nvidia', null)).toBe('Watching Nvidia');
	expect(tag('shared-subject', 'India', null)).toBe('India in focus');
	expect(tag('desk-fallback', null, 'World')).toBe('World lead');
	expect(tag('multi-outlet-cluster', null, 'World')).toBeNull();
});

test('a tall column folds into its last place, and the evening before stands apart', () => {
	const times = [at('22:00', '2026-12-26'), at('01:00'), at('01:10'), at('01:20'), at('01:30'), null];
	const stack = stackSquares(times, DAY, 3, 3);
	expect(stack.eveningBefore).toBe(true);
	expect(stack.columns).toBe(9);
	expect(stack.squares.map((square) => [square.report, square.column, square.level])).toEqual([[0, 0, 0], [1, 1, 0], [2, 1, 1]]);
	expect(stack.overflow).toEqual([{ column: 1, level: 2, count: 2 }]);
});

test('the day line reaches back to an earlier report, and close dots climb', () => {
	const line = daySpan([Date.parse(at('20:30', '2026-12-26'))], DAY);
	expect(new Date(line.start).toISOString()).toBe('2026-12-26T18:00:00.000Z');
	expect(new Date(line.end).toISOString()).toBe('2026-12-28T00:00:00.000Z');
	expect(stackDots([0, 4, 30, 33], 10)).toEqual([0, 1, 0, 1]);
});
