/** Give each judge outcome one label and color throughout Judgement. */
import type { ChartToken } from '$lib/charts/theme';

export const DRAW_PARTS = ['yes', 'no', 'unclear', 'split', 'refused', 'missing'] as const;
export const OUTCOME_STYLE = {
	yes: { label: 'Agreed YES', token: '--fill-high' },
	no: { label: 'Agreed NO', token: '--fill-low' },
	unclear: { label: 'Agreed UNCLEAR', token: '--judge-unclear' },
	split: { label: 'Split on reversal', token: '--judge-split' },
	refused: { label: 'Refused', token: '--judge-return-other' },
	missing: { label: 'No return', token: '--chart-8' },
	unclassified: { label: 'Other returns (not classified)', token: '--judge-return-other' }
} as const satisfies Record<string, { label: string; token: ChartToken }>;
