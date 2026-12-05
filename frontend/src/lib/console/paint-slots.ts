/** A capacity's named paint stays attached to its exact byte count. */
export const l3CapacityToken = (bytes: string | number) => `--chart-l3-${bytes}`;

/** Which unremapped, one-based Console slots supply named chart and interface roles? */
export const CONSOLE_PAINT_SLOTS = {
	chart: {
		'--chart-stage-fetch': 1,
		'--chart-stage-summarize': 3,
		'--chart-stage-analyze': 4,
		'--chart-stage-checking': 7,
		'--chart-summary-call': 5,
		'--chart-visual-plan': 6,
		'--chart-recorded-elapsed': 5,
		'--chart-wait-p95': 2,
		'--chart-wait-longest': 3,
		'--chart-flow-reached': 1,
		'--chart-flow-decisions': 2,
		'--chart-flow-drafted': 3,
		'--chart-prompt-read': 1,
		'--chart-reply-write': 7,
		'--chart-prompt-cached': 6,
		'--chart-memory-model-server': 1,
		'--chart-memory-worker': 3,
		'--chart-memory-held': 4,
		'--chart-histogram-completed': 3,
		'--chart-fetch-robots': 3,
		'--chart-fetch-headers': 2,
		'--chart-fetch-retries': 4,
		'--chart-fetch-connect': 5,
		'--chart-rank-authority': 1,
		'--chart-rank-recency': 2,
		'--chart-rank-lens': 4,
		'--chart-rank-watchlist': 5,
		'--chart-rank-carriage': 7,
		'--operation-recovered': 6,
		'--judge-return-other': 4,
		'--judge-precision': 1,
		'--judge-recall': 2,
		'--judge-average-precision': 3,
		'--judge-cutoff-brier': 4,
		'--judge-probability-brier': 1,
		'--judge-baseline-brier': 2,
		'--judge-cutoff-marker': 2
	},
	chrome: {
		'--console-info': 1,
		'--code-string': 3,
		'--code-number': 4,
		'--type-time': 1,
		'--type-truth': 2
	}
} as const satisfies Record<string, Record<`--${string}`, 1 | 2 | 3 | 4 | 5 | 6 | 7>>;
