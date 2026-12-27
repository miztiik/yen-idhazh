/** Voices declares one untitled group on its first tab, one on Classification and two on Ranking, all prerendered. */
import type { RouteExpect } from './index';
export const EXPECT: RouteExpect | null = {
	layout: { minChartWidth: 280, minNamedCharts: 2 },
	groups: [
		{ id: 'what-the-sources-supplied', title: '', panels: ['top-voices', 'feed-health', 'feeds-failed'] },
		{ id: 'where-the-sources-stand', title: '', panels: ['source-health', 'retiring'] },
		{ id: 'what-the-ranking-did', title: '', panels: ['ranking-discount', 'why-chosen'] },
		{ id: 'what-the-classifier-said', title: '', panels: ['article-kinds', 'article-sentiment', 'article-stances', 'article-sections', 'article-tags'] }
	],
	verdict: null, runSquares: false, prerender: true,
	grains: { 'why-chosen': 'newest day' }
};
