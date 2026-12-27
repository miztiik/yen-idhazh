<script lang="ts">
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import ScoreIntervals from '$lib/charts/d3/ScoreIntervals.svelte';
	import { DRAW_DENSITY_UNIT } from '$lib/charts/d3/drawSliceDistribution';
	import { scoreIntervals } from '$lib/charts/d3/scoreIntervals';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { factsOf } from '$lib/charts/readout';
	import { drawOf, SCORE_MAX, SCORE_MIN, sliceParts } from '$lib/console/judge-draw';
	import { judgeCount, judgeDecimal, judgeDayAbsence, judgeNumber, judgeStatus, SAMPLE_STATUS } from '$lib/console/judge-observations';
	import type { Answer } from '$lib/console/voices/record';
	import type { LedgerReach, Row } from '$lib/data/ledger';
	import { longDate } from '$lib/format';
	import { numberFormatter } from '$lib/number-format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { DRAW_PARTS, OUTCOME_STYLE } from './judge-trial-style';

	let { calendar, selected, rows, fit, answer, reach, knobs, chart, contextShare, onPick, onRetry }: {
		calendar: readonly string[]; selected: string; rows: ReadonlyMap<string, Row>;
		fit: Row | null; answer: Answer; reach: LedgerReach; knobs: ConsoleConfig; chart: ChartConfig;
		contextShare: number | null;
		onPick: (date: string) => void; onRetry: () => void;
	} = $props();

	let measured = $state<number | null>(null);
	const name = 'judge-draw-intervals';
	const frame = useChartFrame(() => chart);
	const value = (n: number) => judgeDecimal(n, chart.number_format);
	const number = $derived(numberFormatter(chart.number_format));
	const count = (n: number | null) => n === null ? 'Not recorded' : number(n, { exact: true });
	const estimate = (n: unknown) => {
		const reading = judgeNumber(n);
		return reading === null ? 'Not recorded' : number(reading, { si: false });
	};
	const outcomes = DRAW_PARTS.map((part) => OUTCOME_STYLE[part]);
	const tokens = outcomes.map(({ token }) => token);
	const dates = $derived(calendar.map((date) => ({ date, ...drawOf(rows.get(date) ?? null) })));
	const chosen = $derived(dates.find(({ date }) => date === selected));
	// Only the lower tail, below every sampled band and bound, is squeezed: its bars would otherwise take most of the height.
	const min = $derived(Math.min(...dates.flatMap(({ bounds, decided, slices }) => [bounds?.lower, decided?.lower,
		...(slices ?? []).filter(({ bucket }) => bucket !== 'fully_dissimilar').map(({ low }) => low)])
		.filter((n): n is number => n !== undefined)));
	const columns = $derived(DRAW_PARTS.filter((key) =>
		key === 'yes' || key === 'no' || chosen?.slices?.some((slice) => sliceParts(slice)[key] > 0)));
	const drawing = $derived(scoreIntervals(dates.map((day) => ({
		date: day.date, used: [day.bounds?.lower ?? null, day.bounds?.upper ?? null],
		decided: [
			day.decided?.lower !== day.learned?.lower ? day.decided?.lower ?? null : null,
			day.decided?.upper !== day.learned?.upper ? day.decided?.upper ?? null : null
		],
		slices: (day.slices ?? []).map((slice) => {
			const parts = sliceParts(slice);
			return { low: slice.low, high: slice.high, parts: DRAW_PARTS.map((key) => parts[key]) };
		})
	})), frame(chartWidth(measured, knobs.chart_width), knobs.chart_height), SCORE_MIN, SCORE_MAX, chart.tick_density,
		contextShare !== null && Number.isFinite(min) ? { focus: min, share: contextShare } : null));
	const note = (date: string) => {
		const row = rows.get(date);
		return row ? judgeStatus(row.sample_status, SAMPLE_STATUS) : judgeDayAbsence(date, answer, reach);
	};
	const facts = $derived(dates.map((day) => factsOf(longDate(day.date), [
		{ label: 'Returned / drawn', value: `${count(day.returned)} / ${count(day.drawn)}` },
		{ label: 'Sampling references', value: day.bounds && `${value(day.bounds.lower)} to ${value(day.bounds.upper)}` },
		{ label: 'Learned before review', value: day.learned && `${value(day.learned.lower)} to ${value(day.learned.upper)}` },
		{ label: 'Learned after review', value: day.decided && `${value(day.decided.lower)} to ${value(day.decided.upper)}` },
		{ label: 'Draw intervals', value: day.slices === null ? note(day.date) : count(day.slices.length) }
	], note(day.date))));
	const fitNotes = { not_enough_evidence: 'not enough evidence', fit_failed: 'fit failed',
		within_ignore_range: 'inside the hold range', waiting_for_second_night: 'waiting for a second night',
		widening_step: 'widening step', narrowing_step: 'narrowing step', far_gap_step: 'large-gap step',
		lowest_allowed: 'lowest allowed', highest_allowed: 'highest allowed', smallest_gap: 'smallest gap', none: 'none' } as const;
	const fitNote = (cell: Row[string] | undefined) => typeof cell === 'string' && Object.hasOwn(fitNotes, cell)
		? fitNotes[cell as keyof typeof fitNotes] : 'not recorded';
	const fitMetrics = [['Estimate', 'estimate'], ['Usable pairs', 'pairs'], ['Digests', 'digests'], ['Hold', 'held'], ['Limit', 'limit']] as const;
	const fitRows = $derived(fit === null ? [] : ['lower', 'upper'].map((side) => ({
		side: side === 'lower' ? 'Lower' : 'Upper',
		estimate: estimate(fit?.[`${side}_estimate`]),
		pairs: count(judgeCount(fit?.[`${side}_usable_pairs_used`])),
		digests: count(judgeCount(fit?.[`${side}_nights_used`])),
		held: fitNote(fit?.[`${side}_held_because`]),
		limit: fitNote(fit?.[`${side}_move_limited_by`])
	})));
</script>

<Panel title="Draw ranges and bounds by date" heading="h3" wide>
	<div use:observeWidth={(width) => measured = width} data-panel-question="Where was the nightly draw and what came back?"
		data-model-rule="no" data-model-rule-name={name} data-model-rule-none="The draw does not compare summary settings.">
		<p data-lede>Each bar spans a saved score range. Its width shows pairs per {DRAW_DENSITY_UNIT} of score, colored by answer: yes, unclear, split, no.</p>
		<p data-comparison="Sampling references against learned changes.">Dashed lower and solid upper lines are sampling references. Open diamonds mark changes to the learned bounds after review.</p>
		{#if answer === 'pending'}
			<Reserved panelState="loading" height={knobs.chart_height} width={knobs.chart_width}
				{name} label="Draw ranges and bounds by date" localShimmerAfterMs={knobs.shimmer_after_ms}>
				{#snippet children()}{/snippet}
			</Reserved>
		{:else if drawing !== null}
			{#if drawing.axis.focus !== null}<p>Scores below {value(drawing.axis.focus)} use a compressed scale.</p>{/if}
			<ScoreIntervals {drawing} {selected} {facts} {tokens} format={value} maxShare={chart.readout_max_share} {onPick} />
			<ul class="legend" aria-label="Interval plot legend">
				{#each outcomes as outcome (outcome.label)}
					<li><span data-judge-swatch={outcome.token} style:background="var({outcome.token})" aria-hidden="true"></span>{outcome.label}</li>
				{/each}
			</ul>
		{:else}
			<p>{note(selected)}</p>
		{/if}
		{#if answer !== 'pending' && answer.state === 'unreachable'}<button type="button" onclick={onRetry}>Retry draw history</button>{/if}
		{#if chosen?.slices?.length}
			<details>
				<summary>Slice counts</summary>
				<div class="table-wrap">
					<table aria-label="Exact slice counts">
						<thead><tr><th scope="col">Score range</th><th scope="col">Drawn</th>
							{#each columns as key (key)}
								<th scope="col">{OUTCOME_STYLE[key].label}</th>
							{/each}
						</tr></thead>
						<tbody>
							{#each chosen.slices as slice (slice.low)}
								{@const parts = sliceParts(slice)}
								<tr><th scope="row">{value(slice.low)} to {value(slice.high)}</th><td>{count(slice.drawn)}</td>
									{#each columns as key (key)}<td>{count(parts[key])}</td>{/each}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</details>
		{/if}
		{#if fitRows.length}
			<details>
				<summary>Threshold fit</summary>
				<div class="table-wrap">
					<table aria-label="Threshold fit evidence">
						<thead><tr><th scope="col">Metric</th>{#each fitRows as row (row.side)}<th scope="col">{row.side}</th>{/each}</tr></thead>
						<tbody>
							{#each fitMetrics as [label, key] (key)}
								<tr><th scope="row">{label}</th>
									{#each fitRows as row (row.side)}
										<td>{row[key]}</td>
									{/each}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</details>
		{/if}
	</div>
</Panel>

<style>
	p { margin: 0 0 var(--space-2); }
	.legend { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); list-style: none; padding: 0; }
	.legend span { display: inline-block; inline-size: var(--space-3); block-size: var(--space-3); margin-inline-end: var(--space-1); }
	details { margin-block-start: var(--space-3); }
	.table-wrap { overflow-x: auto; margin-block-start: var(--space-2); }
	table { border-collapse: collapse; font-size: var(--console-small-size); font-variant-numeric: tabular-nums; }
	th, td { padding: var(--space-1) var(--space-2); border-block-end: 1px solid var(--color-rule); }
	th[scope='row'] { text-align: start; white-space: nowrap; }
	td, th[scope='col'] { text-align: end; }
</style>
