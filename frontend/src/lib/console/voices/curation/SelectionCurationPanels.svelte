<script lang="ts">
	/** Show the recorded selection score spread and the publishers represented in a slot. */
	import { quantileSorted } from 'd3-array';
	import type { Row } from '$lib/data/ledger';
	import { lockReadoutHeight } from '$lib/charts/lock-readout-height';
	import type { ReadoutLine } from '$lib/charts/readout';
	import { grouped } from '$lib/charts/series';
	import { SEGMENT_PALETTE } from '$lib/charts/theme';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import CandleMarks from '$lib/console/machine/CandleMarks.svelte';
	import HardwarePlot, { linePlotReserve } from '$lib/console/machine/HardwarePlot.svelte';
	import { hardwareSlots, headlineNames, type HardwareGrain } from '$lib/console/machine/hardware-slots';
	import { useHardwareSelection } from '$lib/console/machine/hardware-selection.svelte';
	import type { Range } from '$lib/console/queries/window';
	import type { ChartConfig } from '$lib/server/config';
	import WhyChosenPanel from '../WhyChosenPanel.svelte';
	import { formatSelectionScore as score, selectionEvidence } from '../why-chosen';
	import { datesOf, evidenceOf, rowsOf, stateOf, wordOf, type Answer } from '../record';
	import { useCurationGrain } from './curation-grain.svelte';
	import { recordedRun } from './feed-evidence';
	import CurationGrainControl from './CurationGrainControl.svelte';
	import CurationTrend from './CurationTrend.svelte';
	import { reasonTrend } from './trend';

	let { answer, range, chart, names, publishers, reasons, choiceRows }: {
		answer: Answer; range: Range | null; chart: ChartConfig; names: Readonly<Record<string, string>>;
		publishers: Readonly<Record<string, string>>; reasons: number; choiceRows: number;
	} = $props();
	const rows = $derived(rowsOf(answer));
	const dates = $derived(range ? datesOf(range) : []);
	const evidence = $derived(rows.map(selectionEvidence));
	const identity = (row: Row) => ({ date: row.date, runId: recordedRun(row) });
	const publisherGrain = useCurationGrain();
	const publisherSlots = $derived(hardwareSlots(rows, dates, publisherGrain.value, identity));
	const scoreGrain = useCurationGrain();
	const slots = $derived(hardwareSlots(evidence, dates, scoreGrain.value, ({ row }) => identity(row)));
	const sourceName = (row: Row) => names[wordOf(row.feed_id, '')] ?? publishers[wordOf(row.publisher_id, '')] ?? wordOf(row.feed_id, 'Feed not recorded');
	const measures = $derived(slots.map((slot) => {
		const sorted = slot.rows.flatMap((entry) => entry.marginal === null ? [] : [{ ...entry, marginal: entry.marginal }])
			.sort((a, b) => a.marginal - b.marginal);
		const lowest = sorted[0];
		if (lowest === undefined) return null;
		return { lowest, scored: sorted.length, selected: slot.rows.length,
			belowZero: sorted.filter(({ marginal }) => marginal < 0).length, values: {
				min: lowest.marginal, low: quantileSorted(sorted, 0.25, ({ marginal }) => marginal)!,
				mid: quantileSorted(sorted, 0.5, ({ marginal }) => marginal)!,
				high: quantileSorted(sorted, 0.75, ({ marginal }) => marginal)!, max: sorted.at(-1)!.marginal
		} };
	}));
	const candles = $derived(new Map(slots.map((slot, index) => [slot.key, measures[index] === null ? [] : [measures[index]!]])));
	const extent = $derived(measures.flatMap((row) => row === null ? [] : [row.values.min, row.values.max]));
	const selection = useHardwareSelection(() => slots, (index) => measures[index] != null);
	const active = $derived(selection.active ?? -1);
	const label = $derived(headlineNames(slots, active).label);
	const count = (value: number) => grouped(value, chart.number_format);
	const facts: ReadoutLine[][] = $derived(measures.map((row) => row === null ? [] : [
		{ label: 'Min', value: score(row.values.min) }, { label: 'P25', value: score(row.values.low) },
		{ label: 'Median', value: score(row.values.mid) }, { label: 'P75', value: score(row.values.high) },
		{ label: 'Max', value: score(row.values.max) }, { label: 'Below zero', value: `${count(row.belowZero)} of ${count(row.scored)} scored` },
		...(row.scored === row.selected ? [] : [{ label: 'Without a score', value: count(row.selected - row.scored) }])
	].map((line) => ({ ...line, swatch: null }))));
	const details: ReadoutLine[][] = $derived(measures.map((row, index) => {
		const lines = (facts[index] ?? []).filter(({ label }) => label !== 'Median');
		if (row === null || row.values.min >= 0) return lines;
		const { lowest } = row;
		return [...lines, { label: 'Lowest score from', value: sourceName(lowest.row), swatch: null },
			...(lowest.parts === null ? [] : [{
				label: 'Repeat penalties at min', value: score(lowest.parts.website + lowest.parts.feed), swatch: null
			}])];
	}));
	const notes = $derived(evidenceOf(answer, range));
	const named = $derived(reasonTrend(publisherSlots.map(({ rows }) => rows.length ? rows.flatMap((row) =>
		typeof row.publisher_id === 'string' && row.publisher_id ? [row.publisher_id] : []) : null), reasons,
		SEGMENT_PALETTE).map((part) => ({
			...part, label: publishers[part.label] ?? part.label
		})));
</script>

<CurationTrend id="publisher-selections" title="Which publishers got slots?" {answer} {notes} slots={publisherSlots} {chart}
	grain={publisherGrain} parts={named}
	facts={publisherSlots.map(({ rows }) => rows.length ? [{ label: 'All selections', value: count(rows.length) },
		{ label: 'Publisher not recorded', value: count(rows.filter((row) => row.publisher_id == null).length) }] : [])}
	help={[`The chart shows the top ${reasons} named publishers in this window. All selections includes publishers outside those leaders and articles without a saved publisher.`]} />

<Panel id="selection-scores" title="Selected article scores" heading="h3" question="what happened" wide
	actionsOnTitle state={stateOf(answer)} partialNotes={notes} reserved={linePlotReserve(chart)}
	help={["The planner's saved selection score can go below zero when repeat penalties exceed the base score and first-use bonus. It is not an article-quality grade.", 'Whiskers are min and max; the blue body spans the middle half (P25 to P75) and its line is the median. By day pools the saved selections of that UTC day.']}>
	{#snippet actions()}
		<CurationGrainControl id="selection-scores" title="Selected article scores" grain={scoreGrain} />
	{/snippet}
	<HardwarePlot name="selection-scores" label="Selected article scores by {scoreGrain.value}" {chart} {slots} {selection} {extent}
		zero={false} valueFormat={score} events={details} fitCandles
		series={[{ label: 'Median', token: '--chart-measure', tooltipOnly: true,
			points: slots.map((slot, index) => {
				const value = measures[index]?.values.mid ?? null;
				return { date: slot.date, key: slot.key, value, shown: value === null ? undefined : score(value) };
			}) }]}>
		{#snippet marks(geometry)}
			<CandleMarks {geometry} {candles} token="--chart-measure" />
		{/snippet}
	</HardwarePlot>
	{#if active >= 0}
		<div use:lockReadoutHeight>
			<CompactChartKey subject={label} groups={[facts[active] ?? []]}>
				{#snippet context()}
					{#if selection.heldDay}<PinChip label={selection.heldLabel ?? selection.heldDay} onClear={selection.clear} />
					{:else}{label}{/if}
				{/snippet}
			</CompactChartKey>
		</div>
	{/if}
</Panel>

<WhyChosenPanel {answer} {chart} {notes} rows={evidence} {dates} cap={choiceRows} {sourceName} />
