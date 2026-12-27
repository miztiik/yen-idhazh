<script lang="ts">
	/** Compare each saved expected verdict with the answer each canary pair got, day by day. */
	import DateTileGrid from '$lib/charts/d3/DateTileGrid.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import OutcomeSwatch from '$lib/console/operations/OutcomeSwatch.svelte';
	import { judgeCanaryDays } from '$lib/console/judge-canaries';
	import type { JudgeReading } from '$lib/console/judge-observations';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import JudgeCanaryDetails from './JudgeCanaryDetails.svelte';
	import { CANARY_STYLE, judgeCanaryGrid } from './judge-canary-grid';

	let { calendar, selected, readings, noteFor, knobs, chart, onPick }: {
		calendar: readonly string[];
		selected: string;
		readings: ReadonlyMap<string, JudgeReading>;
		noteFor: (date: string) => string;
		knobs: ConsoleConfig;
		chart: ChartConfig;
		onPick: (date: string) => void;
	} = $props();

	const name = 'judge-canaries';
	const days = $derived(judgeCanaryDays(calendar, readings));
	const picked = $derived(calendar.indexOf(selected));
	const grid = $derived(judgeCanaryGrid(days, noteFor));
</script>

<Panel title="Canaries" heading="h3" wide>
	<div class="canaries" data-judge-digest={selected}
		data-panel-question="Which known-answer pairs matched the saved key over time?"
		data-model-rule="no" data-model-rule-name={name} data-model-rule-none="The canaries use the key saved with each attempt."
		data-windowed={name} data-window-days={calendar.length}>
		<p data-lede>Canaries are known-answer pairs judged in both story orders. A pair matches only if both replies agree with its saved answer.</p>
		{#if grid.lanes.length > 1}
			<p data-comparison="Each pair's answers against its saved answer, by date.">
				Each square is one pair on one day, in the color of the answer it got. A hatched square differs from the saved answer.
			</p>
			<DateTileGrid days={calendar} lanes={grid.lanes} {name} label="Canary answers by pair and UTC day"
				chosen={picked < 0 ? calendar.length - 1 : picked} onPick={(index) => onPick(calendar[index]!)}
				width={knobs.chart_width} density={chart.tick_density} maxShare={chart.readout_max_share} rule={grid.rule} />
			<ul class="legend" aria-label="Canary answer colors">
				{#each grid.bands as band (band)}
					<li><OutcomeSwatch headline paint={{ fill: `var(${CANARY_STYLE[band].token})`,
						pattern: band === 'missing' ? 'outline' : 'solid' }} />{CANARY_STYLE[band].label}</li>
				{/each}
				<li><OutcomeSwatch headline paint={{ fill: 'var(--chart-axis)', pattern: 'stripe-diagonal' }} />Differs from the saved answer</li>
			</ul>
		{:else if days.some(({ record }) => record !== null)}
			<p data-empty="quiet">No saved canary keys can be plotted in this window.</p>
		{/if}
		<JudgeCanaryDetails reading={days[picked]?.record ?? null} note={noteFor(selected)} {selected} format={chart.number_format} />
	</div>
</Panel>

<style>
	.canaries { display: grid; gap: var(--space-3); min-inline-size: 0; }
	/* Pair names are long: let them wrap so the days keep their room on a phone. */
	.canaries :global(.lane) { white-space: normal; text-align: end; }
	p { margin: 0; overflow-wrap: anywhere; }
	.legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); list-style: none; margin: 0; padding: 0; }
	.legend li { display: inline-flex; align-items: center; gap: var(--space-1); }
</style>
