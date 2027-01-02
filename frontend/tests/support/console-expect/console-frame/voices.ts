/** Voices shows publication, classification, and curation in separate tabs. */
import type { RouteExpect } from './index';
export const EXPECT: RouteExpect | null = {
	layout: { minChartWidth: 280, minNamedCharts: 1 },
	groups: [
		{ id: 'what-the-sources-supplied', title: '', panels: ['top-publishers', 'publisher-breadth'] },
		{ id: 'where-the-sources-stand', title: '', panels: ['feed-health', 'feeds-failed', 'feed-recovery', 'feed-recovery-failures'] },
		{ id: 'what-the-ranking-did', title: '', panels: ['publisher-selections', 'selection-scores', 'why-chosen', 'article-requests', 'article-publication', 'article-failure-reasons', 'article-loss-publishers', 'zero-publications'] },
		{ id: 'what-the-classifier-said', title: '', panels: ['article-kinds', 'article-sentiment', 'article-stances', 'article-sections', 'article-tags'] }
	],
	verdict: null, runSquares: false, prerender: true,
	grains: {}
};
