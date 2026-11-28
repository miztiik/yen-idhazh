<script lang="ts">
	/** Compare each measured per-article range in its own unit and cohort. */
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import { costTrack, runnerHourSeconds, type ArticleCost } from './article-cost';
	import { formatNumber } from '$lib/number-format';
	import { nameSpan } from '$lib/console/span-words';
	import { observeWidth } from '$lib/charts/frame';
	import { factsOf } from '$lib/charts/readout';
	import { hoverReadout } from '$lib/charts/readout-hover';
	import type { ChartConfig } from '$lib/server/config';
	import type { PanelState } from '$lib/console/waiting';

	let { cost, windowDays, chart, hostState = 'ready', notes = [] }: {
		cost: ArticleCost; days: number; windowDays: number; chart: ChartConfig;
		hostState?: PanelState; notes?: readonly string[];
	} = $props();
	const MEBIBYTE = 1024 * 1024;
	const n = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const count = (value: number) => formatNumber(value, chart.number_format, { exact: true });
	let measured = $state<number | null>(null);
	const processor = $derived(cost.processorSeconds);
	const hour = $derived(runnerHourSeconds(cost.processors));
	const readings = $derived([
		{
			id: 'processor', label: 'Host busy processor time', figure: processor, unit: 'processor-seconds per article',
			show: (value: number) => `${n(value)} processor-s`,
			coverage: `${count(processor.from)} of ${count(processor.outOf)} rows with a busy share and item clock matched a logical CPU count.`,
			missing: hostState === 'missing' || hostState === 'unreachable' ? 'Host counts are unavailable.' :
				processor.outOf > 0 ? 'No eligible row matched a measured logical CPU count.' : 'No row recorded both a busy share and item clock.'
		},
		{
			id: 'model', label: 'Model time', figure: cost.modelSeconds, unit: 'seconds per article',
			show: (value: number) => `${n(value)} s`,
			coverage: `${count(cost.modelSeconds.from)} of ${count(cost.rowsRead)} returned item rows have both prefill and decode times.`,
			missing: 'No item row recorded both model phases.'
		},
		{
			id: 'memory', label: 'Change in model memory', figure: cost.addedBytes, unit: 'signed MiB per transition',
			show: (value: number) => `${value > 0 ? '+' : ''}${n(value / MEBIBYTE)} MiB`,
			coverage: `${count(cost.addedBytes.from)} adjacent-item transitions in ${count(cost.shards)} shard records, separated by known attempt.`,
			missing: 'No consecutive item readings in the same shard and attempt recorded model memory.'
		}
	].map(({ figure, ...row }) => ({
		...row, figure, track: costTrack(figure, measured ?? chart.width_px)
	})));
	const facts = $derived(readings.map(({ figure, label, show, coverage, missing }) => figure.mid === null ? null : factsOf(label, [
		{ label: 'Minimum', value: figure.low, format: show },
		{ label: 'Median (p50)', value: figure.mid, format: show },
		{ label: 'Maximum', value: figure.high, format: show },
		{ label: 'Coverage', value: coverage }
	], missing)));
</script>

<div data-windowed="machine-article-cost" data-window-days={windowDays}>
	<Panel heading="h3" id="article-cost" title="What one article costs the machine">
		<p class="intro" data-lede>Measured ranges over {nameSpan(windowDays)}.</p>
		<p class="note" data-comparison="Median (p50) against the measured minimum and maximum">
			Each band spans the observed minimum and maximum. The line marks the median.
			The tracks use different units and cannot be added or compared by length.
		</p>
		<ul class="costs" data-chart-type="rangeTrack" data-panel-question="What resources did one recorded article use?"
			data-model-rule="no" data-model-rule-name="machine-article-cost" data-model-rule-none="The selected window is pooled, not a series of dates."
			data-readout-none="Each range prints its minimum, median, maximum and measured sample."
			use:hoverReadout={{ name: 'article-cost', readout: facts }}>
			{#each readings as row, at (row.id)}
				{@const waiting = row.id === 'processor' && hostState === 'loading'}
				<li class="cost" data-article-cost={row.id} data-readout-at={at}
					data-cost-state={waiting ? 'loading' : row.figure.mid !== null ? 'measured' : row.figure.outOf ? 'unresolved' : 'unrecorded'}
					data-cost-low={row.figure.low ?? ''} data-cost-mid={row.figure.mid ?? ''} data-cost-high={row.figure.high ?? ''}
					data-cost-from={row.figure.from} data-cost-outof={row.figure.outOf}
					use:observeWidth={(width) => measured = width}>
					<h4>{row.label}</h4>
					<p class="unit">{row.unit}</p>
					{#if waiting}
						<Reserved panelState="loading" height={Math.ceil(chart.height_px / readings.length)} width={chart.width_px}
							name="article-cost-processor" label={row.label}>
							{#snippet children()}{/snippet}
						</Reserved>
					{:else if row.track && row.figure.low !== null && row.figure.mid !== null && row.figure.high !== null}
						<dl class="limits">
							<div><dt>Min</dt><dd>{row.show(row.figure.low)}</dd></div>
							<div><dt>Median (p50)</dt><dd data-article-cost-value={row.id}>{row.show(row.figure.mid)}</dd></div>
							<div><dt>Max</dt><dd>{row.show(row.figure.high)}</dd></div>
						</dl>
						<div class="track" data-cost-band={row.track.drawn ? 'drawn' : 'none'} aria-hidden="true">
							{#if row.track.drawn}<span class="band" style:inset-inline-start={row.track.start} style:inline-size={row.track.length}></span>{/if}
							{#if row.id === 'memory'}<span class="zero" style:inset-inline-start={row.track.zero}></span>{/if}
							<span class="mid" style:inset-inline-start={row.track.at}></span>
						</div>
						{#if row.id === 'memory'}<p class="note">Negative means memory was released; zero means no change.</p>{/if}
					{:else}
						<p class="note">{row.missing}</p>
					{/if}
					<p class="note">{row.coverage}</p>
				</li>
			{/each}
		</ul>
		{#if hour !== null && processor.mid !== null && processor.mid > 0}
			<p class="note">One hour on the smallest measured host supplies {count(hour)} processor-seconds,
				equivalent to about {formatNumber(hour / processor.mid, chart.number_format)} articles at the measured median.
				This is not a throughput estimate.</p>
		{/if}
		<p class="note">Busy share covers the whole host. A memory change is not resident memory or a measurement of one model phase.</p>
		{#each notes as note (note)}<p class="note">{note}</p>{/each}
	</Panel>
</div>

<style>
	.intro, h4 { margin: 0; font-size: var(--console-body-size); line-height: var(--console-body-leading); font-weight: 600; }
	.costs { display: grid; gap: var(--console-panel-gap); padding: 0; margin: var(--space-3) 0; list-style: none; }
	.cost { min-inline-size: 0; border-block-start: 1px solid var(--color-rule-strong); padding-block-start: var(--space-3); }
	.unit, .note, .limits dt { color: var(--color-text-secondary); font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	.unit { margin: 0; }
	.note { margin: var(--space-2) 0 0; }
	.limits { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-2); margin: var(--space-2) 0; }
	.limits dd { margin: 0; font-variant-numeric: tabular-nums; }
	.limits div:nth-child(2) dd { font-weight: 600; }
	.track { position: relative; block-size: var(--space-4); background: var(--color-surface-sunken); border-radius: var(--radius-full); }
	.band { position: absolute; inset-block: var(--space-1); background: var(--chart-measure); border-radius: var(--radius-full); opacity: var(--chart-spread-mix); }
	.mid, .zero { position: absolute; inset-block: 0; translate: -50% 0; background: var(--chart-measure); inline-size: var(--console-chart-line-width); }
	.zero { background: var(--color-text-tertiary); inline-size: 1px; }
</style>
