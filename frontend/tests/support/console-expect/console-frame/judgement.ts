/** Keep the independent nightly Judge panels in their configured order. */
import type { RouteExpect } from './index';
export const EXPECT: RouteExpect = {
	layout: null,
	groups: [
		{
			id: 'judge-observations', title: 'Judge: Content Similarity',
			panels: ['judge-coverage', 'judge-cutoff-trend', 'judge-calibration-trend', 'judge-score-ranges', 'pair-score-drift']
		},
		{ id: 'judge-guardrails', title: 'Judge: Guardrails',
			panels: ['canary-runs', 'canary-judge', 'canary-article', 'canary-web', 'canary-filter', 'canary-problems'] },
		{ id: 'judge-topics', title: 'Judge: Topic tree',
			panels: ['topic-health', 'topic-quality', 'topic-trials', 'topic-lineage', 'topic-clusters'] }
	],
	verdict: null,
	runSquares: false,
	prerender: true
};
