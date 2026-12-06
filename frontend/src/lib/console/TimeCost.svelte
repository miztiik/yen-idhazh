<script lang="ts">
	/** Compare daily writing or checking time with the typical day in the same word band. */
	import TimingBubbles from '../charts/d3/TimingBubbles.svelte';
	import { timingBubbles } from '../charts/d3/timingBubbles';
	import { ruleDeclaration, ruleEvents, type ModelRule } from '../charts/d3/model-rule';
	import { daysInWindow } from '../charts/viewport';
	import { factsOf } from '../charts/readout';
	import { dayMonth } from '../format';
	import { formatNumber } from '../number-format';
	import { useNumberFormat } from '../number-format-context';
	import type { ChartConfig } from '../server/config';
	import type { Row, SliceResult, LedgerReach } from '../data/ledger';
	import type { Range } from './queries/window';
	import { timingByWordBand } from './timing-by-word-band';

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
	const write = $derived(id === 'write-cost');
	const result = $derived(timingByWordBand(rows, dates, write ? 'write' : 'check',
		{ minSamples: minimum, cuts, today, unreliableDays: unreliable }));
	const statistic = $derived(write ? 'P90' : 'Median');
	const subject = $derived(write ? 'Article words' : 'Summary words');
	const measure = $derived(write ? 'Writing' : 'HHEM faithfulness check');
	const name = $derived(`${id}-bubbles`);
	const events = $derived(ruleEvents(rule, dates).lines);
	const declaration = $derived(ruleDeclaration(rule));
	const number = (value: number) => formatNumber(value, numberFormat, { si: false });
	const quantity = (value: number) => formatNumber(value, numberFormat, { exact: true, si: false });
	const seconds = (ms: number) => `${number(ms / 1000)} s`;
	const difference = (change: number) => change === 0 ? '0%' : `${change > 0 ? '+' : '-'}${number(Math.abs(change) * 100)}%`;
	const drawing = $derived(result.measured === 0 ? null : timingBubbles(
		dates.map((date, index) => ({ date, label: dayMonth(date), settingsChange: (events[index]?.length ?? 0) > 0 })),
		result.bands.map(({ low, high, cells, reference, referenceDays }) => {
			const label = high === null ? `${quantity(low)}+` : `${quantity(low)}-${quantity(high)}`;
			return { label, cells: cells.map((cell, index) => ({
				measured: cell.primary !== null, change: cell.change,
				facts: factsOf(`${cell.date} UTC, ${label} ${subject.toLowerCase()}`, [
					{ label: `${statistic} time`, value: cell.primary, format: seconds },
					...(!write ? [{ label: 'P95 time', value: cell.p95, format: seconds }] : []),
					{ label: 'Timed readings', value: quantity(cell.count) },
					{ label: 'Band reference', value: reference === null ? null : `${seconds(reference)} over ${quantity(referenceDays)} days` },
					{ label: 'Difference', value: cell.primary === null ? null : cell.change !== null ? difference(cell.change)
						: cell.partial ? 'Incomplete day' : cell.count < minimum ? `Fewer than ${quantity(minimum)} readings` : 'No comparison day' },
					...(events[index] ?? [])
				], 'Not measured')
			})) };
		}),
		result.extent
	));
</script>

{#if drawing !== null}
	<div class="timing" data-model-rule-name={name} data-model-rule={declaration.value} data-model-rule-none={declaration.none}>
		<p data-lede>{measure}: daily {write ? 'P90' : 'median'} seconds by {subject.toLowerCase()}</p>
		<p data-comparison="each day against the typical day in the same word band">
			Larger bubbles show a bigger change from the typical day in that word band.
			{#if write}Word bands use the selected window's quartiles and stay fixed across its dates.{/if}
		</p>
		{#key drawing}
			<TimingBubbles {drawing} {name} label={`${measure} ${statistic.toLowerCase()} time by ${subject.toLowerCase()} and UTC day`}
				maxShare={chart.readout_max_share} />
		{/key}
		{#if 'changes' in rule && rule.note !== null}<p>{rule.note}</p>{/if}
	</div>
{:else}
	<p>No timed rows recorded both a word count and a measurement time in this window.</p>
{/if}

<style>
	.timing [data-lede] { font-size: var(--console-body-size); line-height: var(--console-body-leading); }
</style>
