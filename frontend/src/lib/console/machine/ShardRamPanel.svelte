<script lang="ts">
	/** Show paired runner RAM and individually sampled process peaks, which are not additive. */
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { formatNumber } from '$lib/number-format';
	import { stateOf, type Answer } from '$lib/console/voices/record';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot from './HardwarePlot.svelte';
	import { hardwareSlots, HARDWARE_GRAINS, type HardwareGrain } from './hardware-slots';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { KIB_PER_GIB, ramEnvelope, type ShardRam } from './shard-ram';

	let { answer, rows, calendar, chart, limit, guide, rule, notes, polarity }: {
		answer: Answer; rows: readonly ShardRam[]; calendar: readonly string[]; chart: ChartConfig;
		limit: number; guide: number; rule: ModelRule; notes: readonly string[]; polarity: MovementPolarity;
	} = $props();
	const HELP = [
		'Each bar is the most RAM any measured shard used, inside that shard\'s capacity. The short line marks the lowest shard peak.',
		'Least RAM left belongs to the tightest shard, which can differ from the highest bar.'
	];
	let grain = $state<HardwareGrain>('run');
	let shardId = $state<string | null>(null);
	const slots = $derived(hardwareSlots(rows, calendar, grain, (row) => row));
	const envelopes = $derived(slots.map((slot) => ramEnvelope(slot.rows, limit)));
	const selection = useHardwareSelection(() => slots, (index) => envelopes[index]?.highest != null);
	const active = $derived(selection.active ?? -1);
	const current = $derived(envelopes[active]);
	const detail = $derived(current?.tight.find((shard) => shard.id === shardId) ?? current?.tight[0]);
	const processScale = $derived(detail ? Math.max(detail.capacity, ...detail.processes.map((proc) => proc.kib)) : 0);
	const movement = $derived(slots.map(({ date }, index) => ({ day: date, value: envelopes[index].tight[0]?.available ?? null })));
	const hasReadings = $derived(rows.length > 0 && movement.some((entry) => entry.value !== null));
	const numeric = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const gib = (value: number) => `${numeric(value)} GiB`;
	const readable = (kib: number) => kib >= KIB_PER_GIB ? gib(kib / KIB_PER_GIB) : `${numeric(kib / 1024)} MiB`;
	const series = $derived.by((): SeriesInput[] => [
		{ label: 'Paired runner capacity', token: '--chart-measure', outline: true, unit: ' GiB',
			points: slots.map(({ date, key }, i) => ({ date, key, value: (envelopes[i].highest?.capacity ?? 0) / KIB_PER_GIB || null })) },
		{ label: 'Highest measured RAM used', token: '--chart-measure', unit: ' GiB',
			points: slots.map(({ date, key }, i) => ({ date, key, value: envelopes[i].highest ? envelopes[i].highest!.used / KIB_PER_GIB : null })) }
	]);
	const events = $derived(envelopes.map((entry, index) => entry.highest === null ? [] : [
		{ label: 'Lowest measured RAM used', value: readable(entry.lowest!), swatch: null },
		{ label: 'Least RAM left', value: readable(entry.tight[0].available), swatch: null },
		{ label: 'Paired shard readings', value: String(slots[index].rows.length), swatch: null }
	]));
	const reserve = $derived({ width: chart.width_px, height: chart.height_px, record: true });
</script>

<Panel id="shard-memory" title="Shard memory headroom (GiB)" heading="h3"
	help={HELP} state={stateOf(answer)} partialNotes={notes} reserved={reserve}>
	{#snippet actions()}
		<SlidingGroove name="memory-grain" ariaLabel="Shard memory grain" options={HARDWARE_GRAINS} value={grain}
			onChange={(value) => { grain = value; selection.clear(); shardId = null; }} />
	{/snippet}
	{#snippet headline()}
		{#if hasReadings}
			<HeadlineMetric series={movement} index={active} {polarity}
				pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear}
				formatValue={(value) => `${readable(value)} least RAM left`} />
		{/if}
	{/snippet}
	{#if hasReadings}
		<HardwarePlot name="shard-memory" label="Highest measured RAM used and paired capacity"
			{chart} {slots} {series} {selection} {rule} {events} overlaid valueFormat={numeric}>
			{#snippet marks(geometry)}
				{#each envelopes as entry, index (slots[index].key)}
					{#if entry.highest && entry.lowest !== null}
						{@const x = geometry.columns[index]}
						{@const half = geometry.bandwidth / 2}
						{@const low = geometry.axis.scale(entry.lowest / KIB_PER_GIB)}
						{@const guideAt = geometry.axis.scale(Math.max(0, entry.highest.capacity / KIB_PER_GIB - guide))}
						<line x1={x - half} x2={x + half} y1={low} y2={low} stroke="var(--color-text)" />
						<line x1={x - half} x2={x + half} y1={guideAt} y2={guideAt} stroke="var(--chart-run-warning)" stroke-dasharray="2 2" />
					{/if}
				{/each}
			{/snippet}
		</HardwarePlot>
		<CompactChartKey subject="Memory marks" groups={[[
			{ label: 'Highest used', value: current?.highest ? readable(current.highest.used) : 'Not recorded', swatch: 'var(--chart-measure)' },
			{ label: 'Lowest used', value: current?.lowest == null ? 'Not recorded' : readable(current.lowest), swatch: 'var(--color-text)' },
			{ label: 'Room guide, not a limit', value: gib(guide), swatch: 'var(--chart-run-warning)', mark: 'dash' }
		]]} />
		{#if current && detail}
			<div class="details-grid">
				<div>
					<h4>{current.tight.length} of {slots[active].rows.length} measured shards, least RAM left</h4>
					<ul class="shards">
						{#each current.tight as one (one.id)}
							<li><button type="button" aria-pressed={one.id === detail.id} onclick={() => shardId = one.id}>
								<span><strong>{one.pipeline}/{one.task} / shard {one.shard}</strong><small>{one.cpu ?? 'CPU not recorded'} / attempt {one.attempt}</small></span>
								<span><strong>{readable(one.available)} left</strong><small>{readable(one.used)} used of {readable(one.capacity)}</small></span>
							</button></li>
						{/each}
					</ul>
				</div>
				<div>
					<h4>Sampled process peaks</h4>
					<p>Inventory: {detail.inventory ?? 'not recorded'}. Peaks may overlap or occur at different times; do not add them.</p>
					{#if detail.processes.length > 0}
						<ul class="processes">
							{#each detail.processes as proc (`${proc.role}/${proc.slot}`)}
								<li>
									<span>{proc.role}, slot {proc.slot}</span><strong>{readable(proc.kib)}</strong>
									<span class="process-track" aria-hidden="true"><span style:inline-size={`${100 * proc.kib / processScale}%`}></span></span>
								</li>
							{/each}
						</ul>
					{:else}<p>No sampled process peaks recorded for this shard.</p>{/if}
				</div>
			</div>
		{/if}
	{:else}<p>No paired shard RAM readings in this window.</p>{/if}
</Panel>

<style>
	.details-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
	ul { list-style: none; margin: 0; padding: 0; }
	.shards button, .processes li { display: flex; justify-content: space-between; gap: var(--space-2); inline-size: 100%; padding: var(--space-2); text-align: start; border-block-end: 1px solid var(--color-rule); }
	.shards button[aria-pressed='true'] { background: var(--color-surface-raised); }
	.shards span { display: grid; overflow-wrap: anywhere; }
	.processes li { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
	.process-track { grid-column: 1 / -1; block-size: var(--space-1); background: var(--color-surface-sunken); }
	.process-track > span { display: block; block-size: 100%; background: var(--chart-measure); }
	small { color: var(--color-text-secondary); }
	@media (max-width: 48rem) { .details-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
