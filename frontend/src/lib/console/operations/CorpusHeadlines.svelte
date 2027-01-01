<script lang="ts">
	/** Headline one UTC day: what the corpus holds, took in, removed and turned away. */
	import type { MovementPolarity } from '$lib/charts/theme';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import { dayMonth } from '$lib/format';
	import type { CorpusDayFlow } from './corpus-day-flow';

	let { flow, todayUtc, formatInt }: {
		flow: CorpusDayFlow;
		todayUtc: string | null;
		formatInt: (value: number) => string;
	} = $props();

	const signed = (sign: '+' | '-', value: number) => value === 0 ? '0' : `${sign}${formatInt(value)}`;
	const figures: readonly {
		readonly id: string;
		readonly key: 'stored' | 'added' | 'removed' | 'quality';
		readonly title: string;
		readonly help: string;
		readonly polarity: MovementPolarity;
		readonly format: (value: number) => string;
	}[] = [
		{ id: 'stored', key: 'stored', title: 'Total corpus', help: 'Articles held, out of the most it can keep.',
			polarity: 'higher-is-better', format: (value) => formatInt(value) },
		{ id: 'intake', key: 'added', title: 'Article Intake', help: 'Articles added that day.',
			polarity: 'higher-is-better', format: (value) => signed('+', value) },
		{ id: 'removed', key: 'removed', title: 'Removed', help: 'Articles that left that day, mostly swapped for better ones.',
			polarity: 'no-agreed-direction', format: (value) => signed('-', value) },
		{ id: 'rejected', key: 'quality', title: 'Quality rejected', help: 'New articles with too little real text to keep.',
			polarity: 'lower-is-better', format: (value) => formatInt(value) }
	];

	function series(key: (typeof figures)[number]['key']) {
		const shown = { day: flow.now.day, value: flow.now[key] };
		return flow.before === null ? [shown] : [{ day: flow.before.day, value: flow.before[key] }, shown];
	}
</script>

<div class="flow" data-corpus-flow>
	<p class="flow-day">
		<strong>{dayMonth(flow.now.day)} UTC{flow.now.day === todayUtc ? ' so far' : ''}</strong>
		{#if flow.beforeLabel}<span>compared with {flow.beforeLabel}</span>{/if}
	</p>
	<ul class="figures">
		{#each figures as figure (figure.id)}
			{@const points = series(figure.key)}
			<li data-corpus-figure={figure.id}>
				<span class="title">
					<ChartMethod label={`About ${figure.title}`} text={figure.title}>
						{#snippet children()}<strong>{figure.title}</strong><p>{figure.help}</p>{/snippet}
					</ChartMethod>
				</span>
				<HeadlineMetric series={points} index={points.length - 1} polarity={figure.polarity}
					formatValue={figure.format} emptyText="Unknown" showComparison={false}
					unit={figure.key === 'stored' && flow.now.capacity !== null ? `/ ${formatInt(flow.now.capacity)}` : null} />
			</li>
		{/each}
	</ul>
</div>

<style>
	p, ul { margin: 0; }
	.flow {
		display: grid;
		gap: var(--space-2);
		padding-block: var(--space-2) var(--space-3);
		border-block: 1px solid var(--color-rule);
	}
	.flow-day {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
	}
	.flow-day strong { color: var(--color-text); }
	.figures {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		row-gap: var(--space-3);
		padding: 0;
		list-style: none;
	}
	.figures li { display: grid; align-content: start; gap: var(--space-1); min-inline-size: 0; }
	.figures li + li { border-inline-start: 1px solid var(--color-rule); padding-inline-start: var(--space-4); }
	.title { font-size: var(--console-small-size); font-weight: 500; color: var(--color-text-secondary); }
	@media (max-width: 720px) {
		.figures { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.figures li:nth-child(3) { border-inline-start: 0; padding-inline-start: 0; }
	}
</style>
