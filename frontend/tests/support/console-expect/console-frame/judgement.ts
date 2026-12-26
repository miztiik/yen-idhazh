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
			panels: ['canary-runs', 'canary-judge', 'canary-article', 'canary-web', 'canary-filter', 'canary-problems'] }
	],
	verdict: null,
	runSquares: false,
	prerender: true
};
