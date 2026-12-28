<script lang="ts">
	/** Every metric of one level: what it means, where it stands, its target and its recent days. */
	import Sparkline from '$lib/components/Sparkline.svelte';
	import { sparklineMarks } from '$lib/charts/sparkline';
	import { metricTarget, metricValue, type MetricReading } from '$lib/console/judgement/summarize-topic-metrics';
	import { countDays } from '$lib/console/span-words';
	import { longDate } from '$lib/format';
	import type { NumberFormatConfig } from '$lib/number-format';
	import TopicGlyph from './TopicGlyph.svelte';

	let { id, title, readings, calendar, numbers, maxShare }: {
		id: string;
		title: string;
		readings: readonly MetricReading[];
		calendar: readonly string[];
		numbers: NumberFormatConfig;
		maxShare: number;
	} = $props();

	const BETTER = { higher: 'Higher', lower: 'Lower', band: 'In its band' } as const;

	/** A watch row states its miss without a verdict colour. */
	function mark(reading: MetricReading): { kind: 'good' | 'bad' | 'hollow' | 'none'; label: string } {
		if (reading.now === null || reading.metric.target === null) return { kind: 'none', label: 'No verdict' };
		if (!reading.offTarget) return { kind: 'good', label: 'On target' };
		return reading.metric.role === 'watch' ? { kind: 'hollow', label: 'Off target' } : { kind: 'bad', label: 'Off target' };
	}
</script>

<div class="scroll" {id}>
	<table data-topic-metrics={title}>
		<caption>{title}: every metric over {countDays(calendar.length)}</caption>
		<thead>
			<tr>
				<th scope="col">Metric</th>
				<th scope="col">Now</th>
				<th scope="col">Target</th>
				<th scope="col">Better</th>
				<th scope="col">{countDays(calendar.length)}</th>
			</tr>
		</thead>
		<tbody>
			{#each readings as reading (reading.metric.id)}
				{@const verdict = mark(reading)}
				<tr data-metric={reading.metric.id} data-role={reading.metric.role}>
					<th scope="row">
						<span class="name">{reading.metric.name}</span>
						<span class="role">{reading.metric.role}</span>
						<span class="meaning">{reading.metric.meaning}</span>
					</th>
					<td class="now" data-label="Now">
						<!-- A dash before a figure reads as a minus sign, so a row with no verdict has no mark. -->
						{#if verdict.kind !== 'none'}<TopicGlyph kind={verdict.kind} label={verdict.label} />{/if}
						{#if reading.now === null}
							<span aria-label="Not measured">&ndash;</span>
						{:else}
							{metricValue(reading.metric, reading.now.value, numbers)}
							<span class="date">{longDate(reading.now.date)}</span>
						{/if}
					</td>
					<td data-label="Target">{metricTarget(reading.metric, numbers)}</td>
					<td data-label="Better">{BETTER[reading.metric.direction]}</td>
					<td data-label="Trend">
						{#if reading.now === null}
							<span aria-label="Not measured">&ndash;</span>
						{:else}
							<Sparkline
								marks={sparklineMarks(calendar.map((date, at) => ({ date, value: reading.days[at]?.value ?? null })))}
								label={`${reading.metric.name} over ${countDays(calendar.length)}`}
								series={{ label: reading.metric.name, format: (value) => metricValue(reading.metric, value, numbers) }}
								strip={{ name: `topic-metric-${reading.metric.id}`, maxShare, hint: '', compact: true }}
								width={120} />
						{/if}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	.scroll { min-inline-size: 0; }
	table { inline-size: 100%; border-collapse: collapse; font-size: var(--text-sm); }
	caption { text-align: start; padding-block: var(--space-2); color: var(--color-text-secondary); font-size: var(--console-small-size); }
	th, td { padding: var(--space-2); border-block-end: 1px solid var(--color-rule); text-align: start; vertical-align: top; }
	thead th { color: var(--color-text-secondary); font-weight: 500; font-size: var(--console-small-size); }
	tbody th { font-weight: 400; max-inline-size: 36ch; }
	.name { display: inline-block; color: var(--color-text); font-weight: 600; }
	.role { margin-inline-start: var(--space-2); color: var(--color-text-tertiary); font-size: var(--text-xs); }
	.meaning { display: block; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.now { font-family: var(--font-data); font-variant-numeric: tabular-nums; white-space: nowrap; }
	.date { display: block; color: var(--color-text-tertiary); font-size: var(--text-xs); font-family: var(--font-sans, inherit); }
	@media (max-width: 639px) {
		/* Matches frame.breakpoints_px[0]: each metric becomes its own block, its name on a tinted band. */
		table, caption, tbody, tr, tbody th, td { display: block; inline-size: auto; max-inline-size: none; }
		thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
		tr { margin-block-end: var(--space-3); }
		tbody th { background: var(--color-surface-sunken); }
		td::before { content: attr(data-label) ': '; color: var(--color-text-tertiary); font-family: var(--font-sans, inherit); }
	}
</style>
