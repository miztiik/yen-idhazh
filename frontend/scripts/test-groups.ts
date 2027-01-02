import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';

export const FRONTEND_GROUPS = [
	'logic', 'reader', 'offline', 'console', 'archive', 'model-search', 'publishing'
] as const;

export type FrontendGroup = (typeof FRONTEND_GROUPS)[number];

const FILES: Record<FrontendGroup, readonly string[]> = {
	logic: [
		'appearance-config', 'archive-calendar', 'archive-scope', 'asset-base',
		'assist-guard', 'browser-validation', 'canary-day', 'chat-runtime', 'chart-types', 'chart-vocabulary', 'charts', 'classifiers', 'console',
		'console-band', 'console-canary-host-halves',
		'console-chart-days', 'console-chart-utilities', 'console-charts-rule', 'console-chrome', 'console-coverage',
		'console-cuts-by-run',
		'console-data-explorer', 'console-data-explorer-address', 'console-data-explorer-cells',
		'console-data-explorer-examples', 'console-data-explorer-gaps',
		'console-data-explorer-keep', 'console-data-explorer-shape', 'console-date-axis',
		'console-drawn-cells', 'console-failure',
		'console-flow', 'console-frame', 'console-guardrails', 'console-host-spans',
		'console-item-cost', 'console-judge-visual-trial', 'console-judgement-nothings', 'console-machine',
		'console-machine-data', 'console-machine-split', 'console-model',
		'console-model-instruments', 'console-model-nothings', 'console-model-panels',
		'console-model-reductions',
		'console-model-rule', 'console-model-work', 'console-nav', 'console-panel-queries',
		'console-pipelines-window', 'console-polarity',
		'console-pipelines-native', 'console-pipelines-nothings',
		'console-published', 'console-queue-wait', 'console-ranked', 'console-readout-data',
		'console-run-health', 'console-shell', 'console-site-size',
		'console-stage-timing-days', 'console-timings', 'console-voices',
		'console-visual-attempts', 'console-voices-classification',
		'console-voices-feeds', 'console-voices-publishers', 'console-voices-retiring',
		'console-waiting', 'console-window', 'contract-copies', 'count-scored-items', 'day-list',
		'day-seam', 'day-search', 'day-states', 'duration-cohort', 'empty-day',
		'explorer-status',
		'explorer-column-groups', 'explorer-strip-fit', 'explorer-type-colour',
		'explorer-type-family', 'filter-bar',
		'frame', 'glance-and-rank', 'icons',
		'indexed-runs', 'item-meta', 'item-time', 'item-visual',
		'layout-overflow', 'ledger-catalog', 'ledger-copy', 'ledger-door', 'ledger-lifecycle', 'ledger-rows',
		'lenses', 'live-telemetry', 'manifest', 'model-cards',
		'number-format', 'one-pass-reductions', 'panel-query-contracts', 'payload-ceilings',
		'platform-mix', 'preview-port', 'prompt-reuse',
		'publication', 'reading-player',
		'recorded-slices', 'repository-attributes', 'run-axis', 'run-yield', 'served-day', 'settings-moved',
		'share-previews', 'span-sentences', 'span-words', 'speech-lab', 'statement', 'story-blocks', 'story-grouping',
		'telemetry-hold', 'thinkle-lean', 'throughput-window', 'time-split', 'tokens',
		'top-stories-console',
		'topic-tree', 'topics', 'vocabulary', 'weights', 'word-sounds'
	],
	reader: [
		'chat-download-line', 'chat-model-fallback', 'hot-topic-pill', 'lab-thinkle', 'payload-state', 'reading-page',
		'visual-legibility'
	],
	offline: ['service-worker'],
	console: [
		'console-data-explorer-still', 'console-machine-journey', 'console-model-builder', 'console-model-ledgers', 'console-operations-loading',
		'console-telemetry-heal', 'console-thinkle', 'console-topic-thread', 'console-voices-journey',
		'console-pipelines-lifecycle', 'console-pipelines-components',
		'console-pipelines-cold', 'console-pipelines-days', 'console-pipelines-reserved',
		'console-pipelines-retained-compression', 'console-pipelines-retained-failure',
		'console-pipelines-retained-item-cost',
		'console-pipelines-retained-window', 'console-pipelines-sufficiency',
		'console-pipelines-timeline-page', 'console-pipelines-window-page'
	],
	archive: ['archive'],
	'model-search': ['search'],
	publishing: ['canaries', 'explorer-boundary', 'malformed-day']
};

export function groupForSpec(filename: string): FrontendGroup | undefined {
	const name = basename(filename).replace(/\.spec\.ts$/, '');
	for (const [group, names] of Object.entries(FILES)) {
		if (names.includes(name)) return group as FrontendGroup;
	}
	return undefined;
}

export function groupedSpecs(directory: string): Record<FrontendGroup, string[]> {
	const groups = Object.fromEntries(FRONTEND_GROUPS.map((group) => [group, []])) as unknown as Record<
		FrontendGroup,
		string[]
	>;
	for (const group of FRONTEND_GROUPS) {
		for (const name of FILES[group]) {
			const filename = `${name}.spec.ts`;
			if (!existsSync(join(directory, filename))) {
				throw new Error(`Declared test ${filename} is missing; update scripts/test-groups.ts.`);
			}
			groups[group].push(filename);
		}
		groups[group].sort();
	}
	return groups;
}
