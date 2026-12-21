<script lang="ts">
	/** Draw daily held RAM and its available gap on the configured machine scale. */
	import Panel from '$lib/components/Panel.svelte';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries, type SeriesGeometry } from '$lib/charts/d3/dateSeries';
	import { emptyState } from '$lib/charts/d3/empty';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { factsOf, readoutOf, type ReadoutLine } from '$lib/charts/readout';
	import { hoverReadout } from '$lib/charts/readout-hover';
	import { THERMAL_STOPS, THERMAL_STRIP } from '$lib/charts/thermal-ramp';
	import type { ChartToken } from '$lib/charts/theme';
	import { daysInWindow } from '$lib/charts/viewport';
	import type { Range } from '$lib/console/queries/window';
	import type { Row } from '$lib/data/ledger';
	import { shortDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import { BYTES_PER_GIB, MEMORY_PARTS, memoryMarkParts, memoryParts, memoryTimeline, type MemoryDay, type MemoryPart } from './memory-timeline';

	let { title, kind, rows, range, chart, limit, barGap }: {
		title: string; kind: 'end' | 'minimum'; rows: readonly Row[]; range: Range; chart: ChartConfig; limit: number; barGap: number;
	} = $props();
	const id = $props.id();
	const gradient = `${id}-memory-heat`;
	const names: Record<MemoryPart, { label: string; token: ChartToken }> = {
		model: { label: 'Model server (anonymous)', token: '--chart-run-published' },
		other: { label: 'Other held', token: '--chart-run-planned' },
		worker: { label: 'Worker (anonymous)', token: '--chart-hardware-written' },
		unsplit: { label: 'Held RAM (unsplit)', token: '--chart-memory-held' },
		held: { label: 'Held RAM', token: '--chart-thermal-ice' }
	};
	const processes = [{ key: 'model', label: 'Model server' }, { key: 'worker', label: 'Worker' }] as const;
	type Memory = NonNullable<MemoryDay['reading']>;
	type Key = ReadoutLine & { mark?: 'outline' | 'dash' };
	const name = $derived(kind === 'end' ? 'memory-held' : 'closest-to-memory');
	const unit = $derived(kind === 'end' ? 'Held RAM (GiB)' : 'Machine RAM (GiB)');
	const ceiling = $derived(limit * BYTES_PER_GIB);
	const calendar = $derived(daysInWindow({ start: range.from, end: range.to }));
	const days = $derived(memoryTimeline(rows, calendar, kind));
	const samples = $derived(new Map(days.map(({ date, reading }) => [date, reading])));
	const columns = $derived(days.map(({ date }) => `${shortDate(date)} UTC`));
	let inspected = $state<string | null>(null);
	let picked = $state<string | null>(null);
	let measured = $state<number | null>(null);
	const frame = useChartFrame(() => chart);
	const width = $derived(chartWidth(measured, chart.width_px));
	const box = $derived(frame(width, chart.height_px));
	const formatter = $derived(new Intl.NumberFormat(chart.number_format.locale, { maximumFractionDigits: 2 }));
	function gib(bytes: number) {
		const shown = formatter.format(bytes / BYTES_PER_GIB);
		return bytes > 0 && shown === formatter.format(0) ? `<${formatter.format(0.01)} GiB` : `${shown} GiB`;
	}
	const invalid = 'No memory reading recorded.';
	const readout = $derived(readoutOf({ type: 'dateSeries', columns,
		series: [{ label: 'Capacity', swatch: null, values: days.map(({ reading }) => reading?.capacity ?? null), format: gib }],
		notMeasured: invalid, resting: 'newest' }));
	const pickedIndex = $derived(picked === null ? -1 : calendar.indexOf(picked));
	const shownDate = $derived(inspected !== null && samples.has(inspected) ? inspected :
		calendar[pickedIndex >= 0 ? pickedIndex : readout.resting]);
	const current = $derived(shownDate === undefined ? null : samples.get(shownDate) ?? null);
	const resting = $derived(pickedIndex >= 0 ? pickedIndex : readout.resting);
	const drawn = $derived(days.map(({ date, reading }) => ({
		date, parts: reading === null ? [] : memoryMarkParts(memoryParts(reading).parts, ceiling)
	})));
	const geometry = $derived(dateSeries(MEMORY_PARTS.map((key) => ({
		...names[key], ...(key === 'held' ? { fill: `url(#${gradient})` } : {}),
		points: drawn.map(({ date, parts }) => {
			const bytes = parts.find((part) => part.key === key)?.bytes;
			return { date, value: bytes === undefined ? null : bytes / BYTES_PER_GIB };
		})
	})), {
		frame: box, stacked: true, markBarZeros: true, domain: [0, limit], padding: barGap,
		density: chart.tick_density, valueTicks: chart.tick_density, number_format: chart.number_format,
		rule: { declined: 'These memory samples do not compare model settings.' }
	}));

	function keyOf(reading: Memory): Key[] {
		return [
			...memoryParts(reading).parts.map(({ key, bytes }) => ({
				label: names[key].label, value: gib(bytes), swatch: key === 'held' ? THERMAL_STRIP : `var(${names[key].token})`
			})),
			{ label: reading.kind === 'end' ? 'Available' : 'Min. available', value: gib(reading.available),
				swatch: 'var(--chart-axis)', mark: 'outline' },
			{ label: 'Capacity', value: gib(reading.capacity), swatch: 'var(--chart-axis)', mark: 'dash' }
		];
	}
	function notice(reading: Memory): string {
		const { parts, disagreement } = memoryParts(reading);
		const aboveGuide = reading.capacity > ceiling
			? `Capacity exceeds the ${gib(ceiling)} guide by ${gib(reading.capacity - ceiling)}. Plot clipped; check the reported reading.` : '';
		const unsplit = disagreement !== null
			? `Anonymous readings exceed held RAM by ${gib(disagreement)}. No split shown.`
			: parts[0].key === 'unsplit' ? 'Anonymous memory breakdown not recorded.' : '';
		return [aboveGuide, unsplit].filter(Boolean).join(' ');
	}
	function detailsOf(reading: Memory) {
		const warning = notice(reading);
		return [
			...keyOf(reading),
			{ label: 'Article', value: reading.item, swatch: null },
			...(reading.kind === 'end'
				? [{ label: 'Article end', value: `${new Date(reading.at).toISOString().slice(11, 19)} UTC`, swatch: null },
					...(reading.swap === null ? [] : [{
						label: 'Swap in use', swatch: null,
						value: `${formatNumber(reading.swap.used / 2 ** 20, chart.number_format, { si: false })} MiB of ${gib(reading.swap.capacity)}`
					}])]
				: [{ label: 'Source', value: reading.source, swatch: null }]),
			...(warning ? [{ label: 'Reading note', value: warning, swatch: null }] : [])
		];
	}
	const hover = $derived({ name, footnote: false, readout: days.map(({ reading }, i) =>
		reading === null
			? factsOf(columns[i], [{ label: 'Memory', value: null }], invalid)
			: factsOf(columns[i], detailsOf(reading), 'Not recorded')) });
	const subject = $derived(shownDate === undefined ? '' : `${shortDate(shownDate)} UTC`);
	const key = $derived(current === null ? [] : keyOf(current));
	const context = $derived(current === null ? invalid : notice(current));
</script>

<Panel id={name} {title} heading="h3" wide chartHeading>
	{#snippet titleHelp()}
		<ChartMethod label={kind === 'end' ? 'How to read machine memory' : 'How to read article memory'}>
			{#if kind === 'end'}
				<p>Each day shows the most RAM held at an article ending. The stack separates anonymous (non-file-backed) RAM. The resident bars use the same sample but include shared and mapped pages. Do not add them to the stack or each other.</p>
			{:else}
				<p>Each day shows the article with the least RAM available during its work. Warmer fill means more RAM held by the machine, not more RAM used by that article.</p>
			{/if}
			<p>The gap up to the dashed capacity mark is available RAM. The plot stops at {gib(ceiling)} and flags larger capacities without changing the recorded reading.</p>
			{#if current}
				<p>{subject}: {#if current.item}article {current.item}.{/if}
					{#if current.kind === 'end'}Ended {new Date(current.at).toISOString().slice(11, 19)} UTC.
					{:else if current.source}Source: {current.source}.{/if}</p>
			{/if}
		</ChartMethod>
	{/snippet}
	<div class="memory-timeline" data-memory-limit={limit} data-panel-question="is it working"
		use:observeWidth={(px) => measured = px}>
		<p class="unit" data-comparison={unit}>{unit}</p>
		<DateSeries {geometry} {readout} {hover} {name} {width} height={box.height}
			label={kind === 'end' ? 'Held and available RAM at article end by UTC day' : 'Held RAM and least available RAM during work by UTC day'}
			empty={emptyState('quiet', invalid)} sharedReadout lede roundStackTops tintPicked picked={resting}
			onInspect={(column) => { inspected = column === null ? null : calendar[column]; }}
			onPick={(column) => { picked = calendar[column]; }} plotBackground={bounds}>
		</DateSeries>
		{#if geometry}
			<CompactChartKey groups={[key]} {subject} note={context} />
			{#if current?.kind === 'end'}
				{@const reading = current}
				<section class="residents" aria-label="Process resident memory">
					<p>Total resident RAM &middot; Same sample, including shared and mapped pages. Do not add the bars.</p>
					{#each processes as process (process.key)}
						{@const bytes = reading.resident[process.key]}
						{@const resident = bytes === null ? 'Not recorded' : gib(bytes)}
						{@const anonymous = reading.anonymous[process.key]}
						<div class="resident" data-resident={process.key} use:hoverReadout={{ name: 'resident-memory',
							readout: factsOf(`${process.label}, ${subject}`, [
								{ label: 'Total resident RAM', value: bytes === null ? null : resident },
								{ label: 'Anonymous RAM', value: anonymous === null ? null : gib(anonymous) }
							], 'Not recorded'), footnote: false }}>
							<strong>{process.label}</strong>
							<span class="track" aria-hidden="true"><span style:background={THERMAL_STRIP}
								style:--unfilled={`${100 * (1 - Math.min(1, (bytes ?? 0) / Math.min(reading.capacity, ceiling)))}%`}></span></span>
							<span>{resident}</span>
						</div>
					{/each}
				</section>
			{/if}
		{/if}
	</div>
</Panel>

{#snippet bounds(plot: SeriesGeometry)}
	<line x1={plot.frame.left} x2={plot.frame.right} y1={plot.frame.top} y2={plot.frame.top} class="guide" />
	{#if kind === 'minimum'}
		<defs>
			<linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={plot.frame.bottom} y2={plot.frame.top}>
				{#each THERMAL_STOPS as stop (stop.share)}<stop offset={stop.share} stop-color={stop.paint} />{/each}
			</linearGradient>
		</defs>
	{/if}
	{#each days as { date, reading }, index (date)}
		{#if reading !== null}
			{@const y = plot.axis.scale(Math.min(reading.capacity, ceiling) / BYTES_PER_GIB)}
			{@const x = plot.columns[index] - plot.bandwidth / 2}
			<line x1={x} x2={x + plot.bandwidth} y1={y} y2={y} class:above={reading.capacity > ceiling}
				data-memory-capacity={date} stroke-dasharray="2 2" />
		{/if}
	{/each}
{/snippet}

<style>
	.memory-timeline { display: grid; gap: var(--console-control-gap); }
	.unit { margin: 0; font-size: var(--console-small-size); font-weight: var(--console-panel-title-weight); }
	line { stroke: var(--chart-axis); stroke-width: var(--console-chart-axis-width); }
	line.guide { stroke-width: var(--console-chart-line-width); }
	line.above { stroke: var(--chart-run-failed); stroke-width: var(--console-chart-line-width); }
	.residents { display: grid; gap: var(--space-1); font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	.residents p { margin: 0; color: var(--color-text-secondary); }
	.resident { display: grid; grid-template-columns: minmax(6em, max-content) minmax(0, 1fr) minmax(7em, max-content);
		gap: var(--console-control-gap); align-items: center; max-inline-size: var(--measure); }
	.track, .track span { display: block; block-size: var(--space-2); border-radius: var(--console-control-radius); }
	.track { background: var(--color-surface-sunken); }
	.track span { clip-path: inset(0 var(--unfilled) 0 0); }
</style>
