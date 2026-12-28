<script lang="ts">
	/** Is each level of the tree grouping well: its climb number, its trend and the measures that may veto it? */
	import Panel from '$lib/components/Panel.svelte';
	import {
		CARD_LEVELS, cardReadings, LEVEL_TITLES, metricTarget, metricValue, type MetricReading
	} from '$lib/console/judgement/summarize-topic-metrics';
	import type { stateOf } from '$lib/console/voices/record';
	import { longDate } from '$lib/format';
	import type { ChartConfig } from '$lib/server/config';
	import TopicGlyph from './TopicGlyph.svelte';
	import TopicMetricTable from './TopicMetricTable.svelte';
	import TopicTrend from './TopicTrend.svelte';
	import TopicWaiting from './TopicWaiting.svelte';

	let { state: panelState, readings, planted, calendar, tableReadings, tableCalendar, kept, windowDays, chart, height, onRetry }: {
		state: ReturnType<typeof stateOf>;
		readings: readonly MetricReading[];
		planted: readonly string[];
		calendar: readonly string[];
		/** The same metrics over the table's own, longer span. */
		tableReadings: readonly MetricReading[];
		tableCalendar: readonly string[];
		kept: (level: string) => { date: string; words: string }[];
		windowDays: number;
		chart: ChartConfig;
		height: number;
		onRetry: () => void;
	} = $props();

	const uid = $props.id();
	let open = $state<string | null>(null);
	const cards = $derived(CARD_LEVELS.map((level) => ({ level, ...cardReadings(readings, level) }))
		.filter((card) => card.all.length > 0));
	const opened = $derived(cards.find((card) => card.level === open) ?? null);
	const readable = $derived(panelState === 'ready' || panelState === 'quiet');
</script>

<Panel id="topic-quality" title="Quality by level" wide state={panelState} loading={panelState === 'loading'}
	comparison="each level's climb score against its earlier days">
	{#if readable && calendar.length > 0}
		<p class="intro" data-panel-question="Is each level grouping better than before?">
			Each card improves one number; the rows under it must stay within their limits. The judged numbers come from a
			model that reads the reports, not from a person. Dashed lines mark kept settings; hatched days were not measured.
		</p>
		<div class="levels">
			{#each cards as card (card.level)}
				<section class="level" data-level={card.level}>
					<h3>{LEVEL_TITLES[card.level]}</h3>
					{#if card.climb}
						<p class="climb" data-climb={card.climb.metric.id}>
							<strong>{card.climb.now === null ? '-' : metricValue(card.climb.metric, card.climb.now.value, chart.number_format)}</strong>
							<span>{card.climb.metric.name}</span>
						</p>
						<p class="when">
							{#if card.climb.now === null}
								Not measured in this window.
							{:else}
								{longDate(card.climb.now.date)}{#if card.climb.now.low !== null && card.climb.now.high !== null}, likely between {metricValue(card.climb.metric, card.climb.now.low, chart.number_format)} and {metricValue(card.climb.metric, card.climb.now.high, chart.number_format)}{/if}{#if card.climb.metric.target !== null}; target {metricTarget(card.climb.metric, chart.number_format)}{/if}
							{/if}
						</p>
						<TopicTrend reading={card.climb} {calendar} kept={kept(card.level)} {planted} {chart} {height} />
					{:else}
						<p class="when">No climb number: these check the measures themselves.</p>
					{/if}
					{#if card.vetoes.length > 0}
						<ul class="vetoes">
							{#each card.vetoes as reading (reading.metric.id)}
								<li data-veto={reading.metric.id} data-off={reading.offTarget ? '' : undefined}>
									<TopicGlyph kind={reading.now === null || reading.metric.target === null ? 'none' : reading.offTarget ? 'bad' : 'good'}
										label={reading.now === null ? 'Not measured' : reading.metric.target === null ? 'No target' : reading.offTarget ? 'Off target' : 'On target'} />
									<span class="name">{reading.metric.name}</span>
									<span class="value">{reading.now === null ? '-' : metricValue(reading.metric, reading.now.value, chart.number_format)}</span>
									<span class="target">{metricTarget(reading.metric, chart.number_format)}</span>
								</li>
							{/each}
						</ul>
					{/if}
					<button type="button" class="all" aria-expanded={open === card.level} aria-controls={`${uid}-table`}
						onclick={() => (open = open === card.level ? null : card.level)}>
						{open === card.level ? 'Hide' : 'All'} {card.all.length} {card.all.length === 1 ? 'metric' : 'metrics'}
					</button>
				</section>
			{/each}
		</div>
		{#if opened}
			<TopicMetricTable id={`${uid}-table`} title={LEVEL_TITLES[opened.level]}
				readings={cardReadings(tableReadings, opened.level).all} calendar={tableCalendar} numbers={chart.number_format}
				maxShare={chart.readout_max_share} />
		{/if}
	{:else}
		<TopicWaiting shape="cards" height={height * 2} loading={panelState === 'loading'}
			sentence={panelState === 'loading' ? 'Reading the topic record.' : panelState === 'unreachable'
				? 'The topic record did not arrive.'
				: `No level has been measured in the last ${windowDays} days. The topic job files its first scores with a nightly run.`}
			onRetry={panelState === 'unreachable' ? onRetry : null} />
	{/if}
</Panel>

<style>
	.intro { margin: 0 0 var(--space-3); color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.levels { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr)); gap: var(--console-panel-gap); }
	.level {
		display: grid;
		align-content: start;
		gap: var(--space-1);
		min-inline-size: 0;
		padding: var(--console-panel-padding);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-panel-radius);
	}
	h3 { margin: 0; font-size: var(--console-small-size); font-weight: 500; color: var(--color-text-secondary); }
	.climb { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2); margin: 0; }
	.climb strong { font-family: var(--font-data); font-size: var(--text-2xl); color: var(--color-text); font-variant-numeric: tabular-nums; }
	.climb span { font-size: var(--console-small-size); color: var(--color-text-secondary); }
	.when { margin: 0; font-size: var(--text-xs); color: var(--color-text-tertiary); }
	.vetoes { display: grid; gap: var(--space-1); margin: var(--space-2) 0 0; padding: 0; list-style: none; font-size: var(--console-small-size); }
	.vetoes li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; column-gap: var(--space-2); }
	.name { color: var(--color-text); overflow-wrap: anywhere; }
	.value { font-family: var(--font-data); font-variant-numeric: tabular-nums; color: var(--color-text); }
	.target { grid-column: 2 / -1; color: var(--color-text-tertiary); font-size: var(--text-xs); }
	.all {
		justify-self: start;
		margin-block-start: var(--space-2);
		padding: var(--console-control-padding-block) var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--console-small-size);
		cursor: pointer;
	}
	.all:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
</style>
