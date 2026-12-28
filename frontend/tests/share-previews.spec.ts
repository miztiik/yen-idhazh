/** Which stories get a share page, is fetched text inert on it, and where can a share address send a reader? */
import { expect, test } from '@playwright/test';
import { parseShareDay } from '../scripts/share-pages/read-share-day';
import { clipDescription, renderSharePage } from '../scripts/share-pages/render-share-page';
import { selectSharedStories } from '../scripts/share-pages/select-shared-stories';
import { isStoryAddress } from '../src/lib/links';
import { newsroomOf } from '../src/lib/stories/newsrooms';

const id = (n: number) => `article-${String(n).padStart(10, '0')}`;
const item = (n: number, source_id: string, anchor: number | null = null) => ({
	item_id: id(n), title: `Story ${n}`, summary: 'A summary.', source_id,
	published_at: '2026-12-27T10:00:00Z', time_source: 'feed', same_story_as: anchor === null ? null : id(anchor)
});

test('leads and widely reported group heads get a page, counting each newsroom once', () => {
	const day = parseShareDay('2026-12-27', {
		date: '2026-12-27',
		leads: [{ item_id: id(7) }],
		earlier_leads: [{ item_id: id(8) }],
		items: [
			item(1, 'paper-world'), item(2, 'paper-business', 1), item(3, 'wire', 1), item(4, 'radio', 1),
			// Two feeds of one publisher and one other: two newsrooms, below the threshold.
			item(5, 'paper-world'), item(6, 'paper-business', 5), item(9, 'wire', 5),
			item(7, 'wire'), { ...item(8, 'radio'), story_newsrooms: 6 },
			{ ...item(10, 'wire'), item_id: '../outside' }
		]
	});
	const shared = { 'paper-world': 'paper', 'paper-business': 'paper' };

	const stories = selectSharedStories(day, (sourceId) => newsroomOf(sourceId, shared), 3);

	expect(day.items.map((one) => one.item_id)).not.toContain('../outside');
	expect(stories.map((story) => [story.item_id, story.reports.length, story.storyNewsrooms]))
		.toEqual([[id(1), 3, 3], [id(7), 1, 1], [id(8), 1, 6]]);
	// One square per newsroom, so the two feeds of one publisher draw once.
	expect(stories[0]!.reports.map((report) => report.newsroom)).toEqual(['paper', 'wire', 'radio']);
});

test('a hostile title reaches the share page only as text', () => {
	const hostile = '"><script>alert(1)</script> & co';
	const html = renderSharePage({
		siteName: 'Digest', title: hostile, description: clipDescription(`${hostile} ${'word '.repeat(60)}`, 60),
		shareUrl: 'https://example.org/s/2026-12-27/article-01/',
		image: { url: 'https://example.org/s/2026-12-27/article-01/card.png', width: 1200, height: 630 },
		storyPath: '/2026-12-27/#article-01', scriptPath: '/s/go-to-story.js', iconPath: '/favicon.svg',
		colors: { background: '#000000', text: '#ffffff', accent: '#8888ff' }
	});

	expect(html).toContain('<meta property="og:title" content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; co">');
	expect(html).not.toContain('<script>alert');
	expect(html.match(/<script/g)).toHaveLength(1);
	expect(clipDescription('one two three four', 12)).toBe('one two...');
});

test('a share address only ever redirects to a story on this site', () => {
	expect(isStoryAddress('2026-12-27', 'article-0123456789abcdef')).toBe(true);
	expect(isStoryAddress('/elsewhere.example', 'article-01')).toBe(false);
	expect(isStoryAddress('2026-12-27', '../../x')).toBe(false);
});
