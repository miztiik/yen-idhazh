/** Give each judge outcome one label, color and place in line throughout Judgement. */
import type { ChartToken } from '$lib/charts/theme';
import { PAIR_OUTCOMES } from '../../../lib/console/judge-pair-evidence';

export const DRAW_PARTS = [...PAIR_OUTCOMES, 'missing'] as const;
export const OUTCOME_STYLE = {
	yes: { label: 'Agreed YES', token: '--fill-high' },
	unclear: { label: 'Agreed UNCLEAR', token: '--judge-unclear' },
	no: { label: 'Agreed NO', token: '--fill-low' },
	split: { label: 'Split on reversal', token: '--judge-split' },
	refused: { label: 'Refused', token: '--judge-return-other' },
	missing: { label: 'No return', token: '--chart-8' },
	unclassified: { label: 'Other returns (not classified)', token: '--judge-return-other' }
} as const satisfies Record<string, { label: string; token: ChartToken }>;
