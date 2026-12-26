/** Voices declares one untitled group on its first tab, two on Ranking, all prerendered. */
import type { RouteExpect } from './index';
export const EXPECT: RouteExpect | null = {
	layout: { minChartWidth: 280, minNamedCharts: 2 },
	groups: [
		{ id: 'what-the-sources-supplied', title: '', panels: ['feeds-failed', 'fetch-time'] },
		{ id: 'where-the-sources-stand', title: '', panels: ['source-health', 'retiring'] },
		{ id: 'what-the-ranking-did', title: '', panels: ['ranking-discount', 'why-chosen'] }
	],
	verdict: null, runSquares: false, prerender: true,
	grains: { 'why-chosen': 'newest day' }
};
