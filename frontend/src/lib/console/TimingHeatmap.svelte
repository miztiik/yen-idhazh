<script lang="ts">
	/** Draw the evidence for one daily timing reading against its own word band. */
	import DiagnosticGrid from '../charts/d3/DiagnosticGrid.svelte';
	import { diagnosticGrid } from '../charts/d3/diagnosticGrid';
	import { ruleDeclaration, ruleEvents, type ModelRule } from '../charts/d3/model-rule';
	import { daysInWindow } from '../charts/viewport';
	import { factsOf } from '../charts/readout';
	import { dayMonth } from '../format';
	import { formatNumber } from '../number-format';
	import { useNumberFormat } from '../number-format-context';
	import type { ChartConfig } from '../server/config';
	import type { Row, SliceResult, LedgerReach } from '../data/ledger';
	import type { Range } from './queries/window';
	import { timingHeatmap } from './timing-heatmap';

	let { id, rows, range, chart, minimum, cuts, rule, answer }: {
		id: 'write-cost' | 'score-cost'; rows: readonly Row[]; range: Range; chart: ChartConfig;
		minimum: number; cuts?: readonly number[]; rule: ModelRule;
		answer?: SliceResult | LedgerReach | 'pending';
	} = $props();
	const numberFormat = useNumberFormat();
	const dates = $derived(daysInWindow({ start: range.from, end: range.to }));
	const today = new Date(Date.now()).toISOString().slice(0, 10);
	const unreliable = $derived.by(() => {
		if (answer === undefined || answer === 'pending' || !('rows' in answer)) return undefined;
		return new Set(dates.filter((date) =>
			(answer.coverage?.issues.some(({ from, to }) => date >= from && date <= to) ?? false) ||
			('lostDays' in answer && answer.lostDays.includes(date)) ||
			('setAside' in answer && Object.keys(answer.setAside).some((period) => date.startsWith(period)))));
	});
	const result = $derived(timingHeatmap(rows, dates, id === 'write-cost' ? 'write' : 'check',
		{ minSamples: minimum, cuts, today, unreliableDays: unreliable }));
	const statistic = $derived(id === 'write-cost' ? 'P90' : 'Median');
	const subject = $derived(id === 'write-cost' ? 'Article words' : 'Summary words');
	const events = $derived(ruleEvents(rule, dates).lines);
	const declaration = $derived(ruleDeclaration(rule));
	const quantity = (value: number) => formatNumber(value, numberFormat, { exact: true, si: false });
	const seconds = (ms: number) => `${formatNumber(ms / 1000, numberFormat, { si: false })} s`;
	function difference(change: number): string {
		const pct = Math.round(change * 100);
		return pct === 0 ? '0%' : `${pct > 0 ? '+' : '-'}${quantity(Math.abs(pct))}%`;
	}
	function paint(change: number | null, extent: number): string {
		if (change === null || change === 0 || extent === 0) return 'var(--color-surface)';
		const share = 100 * Math.min(1, Math.abs(change) / extent);
		const token = change < 0 ? '--color-movement-good' : '--color-movement-bad';
		return `color-mix(in oklch, var(${token}) calc(${share}% * var(--chart-spread-mix)), var(--color-surface))`;
	}
	const labels = $derived(result.bands.map(({ low, high }) => high === null ? `${quantity(low)}+` : `${quantity(low)}-${quantity(high)}`));
	const drawing = $derived(result.measured === 0 ? null : diagnosticGrid(
		labels.map((label) => ({ label })),
		dates.map((date, index) => ({ label: dayMonth(date), title: `${date} UTC`, change: (events?.[index].length ?? 0) > 0 })),
		result.bands.map(({ cells, reference, referenceDays }, band) => cells.map((cell, index) => ({
			paint: cell.primary === null ? null : paint(cell.change, result.extent),
			text: cell.primary === null ? '' : cell.change === null ? seconds(cell.primary) : difference(cell.change),
			facts: factsOf(`${cell.date} UTC, ${labels[band]} ${subject.toLowerCase()}`, [
				{ label: `${statistic} time`, value: cell.primary, format: seconds },
				...(id === 'score-cost' ? [{ label: 'P95 time', value: cell.p95, format: seconds }] : []),
				{ label: 'Timed readings', value: quantity(cell.count) },
				{ label: 'Band reference', value: reference === null ? null : `${seconds(reference)} over ${quantity(referenceDays)} days` },
				{ label: 'Difference', value: cell.primary === null ? null : cell.change !== null ? difference(cell.change)
					: cell.partial ? 'Incomplete day' : cell.count < minimum ? `Fewer than ${quantity(minimum)} readings` : 'No comparison day' },
				...(events?.[index] ?? [])
			], 'Not measured')
		}))),
		Math.max(0, dates.length - 1)
	));
</script>

{#if drawing !== null}
	<div data-timing-heatmap={id} data-model-rule-name={`${id}-heatmap`} data-model-rule={declaration.value}
		data-model-rule-none={declaration.none}>
		<p data-lede>{statistic} seconds by {subject.toLowerCase()}</p>
		<p data-comparison="each day against the typical day in the same word band">
			Colour shows the difference from the band's median daily {statistic.toLowerCase()}. Thin or incomplete days show seconds without colour.
			{#if id === 'write-cost'}Article word bands use this window's quartiles and stay fixed across its dates.{/if}
		</p>
		<p class="key">
			<span class="faster">- Faster</span><span>0% Typical</span><span class="slower">+ Slower</span><span>Hatched: not measured</span>
			{#if result.extent > 0}<span>Full colour at {formatNumber(result.extent * 100, numberFormat, { si: false })}% change</span>{/if}
		</p>
		<DiagnosticGrid {drawing} name={`${id}-heatmap`} label={`${statistic} time by ${subject.toLowerCase()} and UTC day`}
			corner={`${subject} / UTC day`} maxShare={chart.readout_max_share} />
		{#if 'changes' in rule && rule.note !== null}<p>{rule.note}</p>{/if}
	</div>
{:else}
	<p>No timed rows recorded both a word count and a measurement time in this window.</p>
{/if}

<style>
	.key { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); font-size: var(--text-xs); }
	.faster { color: var(--color-movement-good); }
	.slower { color: var(--color-movement-bad); }
</style>
