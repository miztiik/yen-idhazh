/** Which colour belongs to a console quantity, independent of its position. */
import type { ChartToken } from '../charts/theme';

export const SERIES_TOKENS = {
	fetch: '--chart-stage-fetch',
	'failed-fetch': '--chart-stage-fetch',
	extract: '--chart-stage-extract',
	analyze: '--chart-stage-analyze',
	summarize: '--chart-stage-summarize',
	'model-time': '--chart-stage-summarize',
	'label-call': '--chart-stage-analyze',
	'summary-call': '--chart-summary-call',
	'visual-plan': '--chart-visual-plan',
	checking: '--chart-stage-checking',
	unattributed: '--chart-8',
	other: '--chart-8',
	'never-fetched': '--chart-8',
	'not-recorded': '--chart-8',
	'fetch-rest': '--chart-8',
	'other-memory': '--chart-8',
	'queue-wait': '--chart-parked-wait',
	'recorded-elapsed': '--chart-recorded-elapsed',
	'reading-prompt': '--chart-prompt-read',
	'writing-reply': '--chart-reply-write',
	'hardware-read': '--chart-hardware-read',
	'hardware-written': '--chart-hardware-written',
	'cached-prompt': '--chart-prompt-cached',
	'cached-summary-prompt': '--chart-measure',
	'cached-visual-prompt': '--chart-thermal-violet',
	'vector-cache-hit': '--chart-prompt-cached',
	'fresh-encode': '--chart-measure',
	'done-by-then': '--chart-histogram-completed',
	'model-server-memory': '--chart-memory-model-server',
	'worker-memory': '--chart-memory-worker',
	'free-memory': '--chart-measure',
	'held-memory': '--chart-memory-held',
	'robots-check': '--chart-fetch-robots',
	'waiting-headers': '--chart-fetch-headers',
	retries: '--chart-fetch-retries',
	connecting: '--chart-fetch-connect',
	authority: '--chart-rank-authority',
	recency: '--chart-rank-recency',
	lens: '--chart-rank-lens',
	watchlist: '--chart-rank-watchlist',
	carriage: '--chart-rank-carriage'
} as const satisfies Record<string, ChartToken | null>;

export type Quantity = keyof typeof SERIES_TOKENS;

export function quantityToken(quantity: Quantity): ChartToken | null {
	return SERIES_TOKENS[quantity];
}

export const KEPT_TIME_TOKENS = {
	fetch: '--chart-1', extract: '--chart-2', label: '--chart-3', summary: '--chart-4',
	plan: '--chart-5', model: '--chart-6', faithfulness: '--chart-7', gap: '--chart-8'
} as const;
