<script lang="ts">
	/** Show how much RAM the tightest measured shards had left, and which processes peaked. */
	import { scaleLinear } from 'd3-scale';
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import PillBar from '$lib/components/PillBar.svelte';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { dayMonth } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import { stateOf, type Answer } from '$lib/console/voices/record';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot from './HardwarePlot.svelte';
	import { hardwareSlots, headlineLabel, slotLabel, HARDWARE_GRAINS, type HardwareGrain } from './hardware-slots';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { processRole } from './process-roles';
	import { KIB_PER_GIB, ramEnvelope, type ProcessPeak, type ShardRam } from './shard-ram';

	let { answer, rows, calendar, chart, limit, guide, runnerGib, smallProcessMib, rule, notes, polarity }: {
		answer: Answer; rows: readonly ShardRam[]; calendar: readonly string[]; chart: ChartConfig;
		limit: number; guide: number; runnerGib: number; smallProcessMib: number;
		rule: ModelRule; notes: readonly string[]; polarity: MovementPolarity;
	} = $props();
	const HELP = [
		'Each bar is the highest peak across measured shards and the short line is the lowest. They are shard peaks, not readings inside one shard. Least RAM left is what the tightest shard had available, which can be a different shard.',
		'Process peaks can overlap because memory is shared: read each bar on its own and do not add them. 1 GB is 1024 MB.'
	];
	let grain = $state<HardwareGrain>('run');
	let shardId = $state<string | null>(null);
	const slots = $derived(hardwareSlots(rows, calendar, grain, (row) => row));
	const runSlots = $derived(hardwareSlots(rows, calendar, 'run', (row) => row));
	const envelopes = $derived(slots.map((slot) => ramEnvelope(slot.rows, limit)));
	const selection = useHardwareSelection(() => slots, (index) => envelopes[index]?.highest != null);
	const active = $derived(selection.active ?? -1);
	const current = $derived(envelopes[active]);
	const detail = $derived(current?.tight.find((shard) => shard.id === shardId) ?? current?.tight[0]);
	const movement = $derived(slots.map(({ date }, index) =>
		({ day: date, value: envelopes[index].tight[0]?.available ?? null, label: headlineLabel(slots, index) })));

	const numeric = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const inGib = (kib: number) => kib / KIB_PER_GIB;
	const gb = (gib: number) => `${numeric(gib)} GB`;
	const room = (kib: number) => kib >= KIB_PER_GIB ? gb(inGib(kib))
		: kib > 0 && kib / 1024 < 0.1 ? '<0.1 MB' : `${numeric(kib / 1024)} MB`;
	const shardName = (shard: ShardRam) => `${shard.pipeline} / ${shard.task} \u00b7 shard ${shard.shard}`;
	const runName = (shard: ShardRam) =>
		slotLabel(runSlots, runSlots.findIndex((slot) => slot.date === shard.date && slot.runId === shard.runId));

	const series = $derived.by((): SeriesInput[] => [{
		label: 'Highest measured RAM used', token: '--chart-measure', unit: ' GB',
		points: slots.map(({ date, key }, i) => {
			const used = envelopes[i].highest?.used;
			return used === undefined ? { date, key, value: null } : { date, key, value: inGib(used), shown: room(used) };
		})
	}]);
	const ceiling = $derived(Math.max(runnerGib, ...envelopes.map((entry) => inGib(entry.highest?.capacity ?? 0))));
	const events = $derived(envelopes.map((entry, index) => entry.highest === null ? [] : [
		{ label: 'Least RAM left', value: room(entry.tight[0].available), swatch: null },
		{ label: 'Lowest / highest shard peak', value: `${room(entry.lowest!)} / ${room(entry.highest.used)}`, swatch: null },
		{ label: 'Measured shards', value: String(slots[index].rows.length), swatch: null }
	]));

	const repeated = $derived(new Set(detail?.processes
		.filter((proc, i, all) => all.findIndex(({ role }) => role === proc.role) !== i).map(({ role }) => role)));
	const processName = ({ role, slot }: ProcessPeak) =>
		`${processRole(role).label}${repeated.has(role) ? `, slot ${slot}` : ''}`;
	// Small processes get their own scale, or their bars would be too short to compare.
	const processGroups = $derived.by(() => {
		if (!detail) return [];
		const floor = smallProcessMib * 1024;
		const large = detail.processes.filter((proc) => proc.kib >= floor);
		const small = detail.processes.filter((proc) => proc.kib < floor);
		const smallTop = scaleLinear().domain([0, Math.max(1, ...small.map((proc) => proc.kib / 1024))]).nice().domain()[1];
		return [
			{ name: 'large', rows: large, max: Math.max(detail.capacity, ...large.map((proc) => proc.kib)) },
			{ name: 'small', rows: small, max: smallTop * 1024 }
		].filter((group) => group.rows.length > 0);
	});

	const firstDay = $derived(rows.reduce<string | null>((first, { date }) => first === null || date < first ? date : first, null));
	const startNote = $derived(grain === 'day' && firstDay !== null && calendar[0] !== undefined && calendar[0] < firstDay
		? [`Paired shard RAM readings start ${dayMonth(firstDay)} UTC.`] : []);
	const reserve = $derived({ width: chart.width_px, height: chart.height_px, record: true });
</script>

<Panel id="shard-memory" title="Shard memory headroom and process peaks" heading="h3"
	help={HELP} state={stateOf(answer)} partialNotes={[...notes, ...startNote]} reserved={reserve}>
	{#snippet actions()}
		<SlidingGroove name="memory-grain" ariaLabel="Shard memory grain" options={HARDWARE_GRAINS} value={grain}
			onChange={(value) => { grain = value; selection.clear(); shardId = null; }} />
	{/snippet}
	{#snippet headline()}
		{#if current?.highest}
			<HeadlineMetric series={movement} index={active} {polarity}
				pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear}
				formatValue={(value) => `${room(value)} least RAM left`}
				extraMeta={`tightest shard had ${gb(inGib(current.tight[0].capacity))} usable`} />
		{/if}
	{/snippet}
	{#if current?.highest && detail}
		<HardwarePlot name="shard-memory" label="Highest measured RAM used, in GB"
			{chart} {slots} {series} {selection} {rule} {events} stacked domain={[0, ceiling]} valueFormat={numeric}>
			{#snippet overlay(geometry)}
				{@const limitAt = geometry.axis.scale(runnerGib)}
				<g pointer-events="none">
					{#each envelopes as entry, index (slots[index].key)}
						{#if entry.highest && entry.lowest !== null}
							{@const x = geometry.columns[index]}
							{@const half = geometry.bandwidth / 2}
							{@const capacityAt = geometry.axis.scale(inGib(entry.highest.capacity))}
							{@const low = geometry.axis.scale(inGib(entry.lowest))}
							{@const guideAt = geometry.axis.scale(Math.max(0, inGib(entry.highest.capacity) - guide))}
							<rect x={x - half} y={limitAt} width={half * 2} height={Math.max(0, capacityAt - limitAt)}
								fill="var(--chart-memory-held)" fill-opacity="0.45" />
							<line x1={x - half} x2={x + half} y1={low} y2={low} stroke="var(--color-text)" stroke-width="1.15" />
							<line x1={x - half} x2={x + half} y1={guideAt} y2={guideAt} stroke="var(--chart-run-warning)" stroke-dasharray="2 2" />
						{/if}
					{/each}
					<line x1={geometry.frame.left} x2={geometry.frame.right} y1={limitAt} y2={limitAt}
						stroke="var(--chart-context-limit)" stroke-dasharray="2 2" />
				</g>
			{/snippet}
		</HardwarePlot>
		<CompactChartKey subject="Memory marks" groups={[[
			{ label: 'Highest shard peak', value: room(current.highest.used), swatch: 'var(--chart-measure)' },
			{ label: 'Lowest shard peak', value: room(current.lowest!), swatch: 'var(--color-text)', mark: 'dash' },
			{ label: 'Held by the system', value: room(Math.max(0, runnerGib * KIB_PER_GIB - current.highest.capacity)), swatch: 'var(--chart-memory-held)' },
			{ label: 'Runner capacity', value: gb(runnerGib), swatch: 'var(--chart-context-limit)', mark: 'dash' },
			{ label: 'Room guide, not a limit', value: gb(guide), swatch: 'var(--chart-run-warning)', mark: 'dash' }
		]]} />
		<div class="memory-detail">
			<div class="memory-split">
				<section class="memory-column">
					<h4>{current.tight.length} of {slots[active].rows.length} measured shards &middot; least RAM left</h4>
					<ul>
						{#each current.tight as one (one.id)}
							<li><button type="button" class="shard-row" aria-pressed={one.id === detail.id} onclick={() => shardId = one.id}>
								<span class="name">
									<span class="title">{shardName(one)}</span>
									<small>{one.cpu ?? 'CPU not recorded'}{grain === 'day' ? ` \u00b7 ${runName(one)}` : ''}</small>
								</span>
								<PillBar share={one.used / one.capacity} color="var(--chart-measure)" />
								<span class="figure">
									<strong>{room(one.available)} left</strong>
									<small>{numeric(inGib(one.used))} of {gb(inGib(one.capacity))} used</small>
								</span>
							</button></li>
						{/each}
					</ul>
				</section>
				<section class="memory-column">
					<h4>Process peaks &middot; {shardName(detail)}</h4>
					{#each processGroups as group (group.name)}
						<ul>
							{#each group.rows as proc (`${proc.role}/${proc.slot}`)}
								<li class="process-row">
									<span class="name"><span><span class="swatch" style:background={`var(${processRole(proc.role).token})`} aria-hidden="true"></span>{processName(proc)}</span></span>
									<PillBar share={proc.kib / group.max} color={`var(${processRole(proc.role).token})`} />
									<strong>{room(proc.kib)}</strong>
								</li>
							{/each}
						</ul>
						<p class="scale">0 to {room(group.max)}</p>
					{:else}<p>No sampled process peaks recorded for this shard.</p>{/each}
					<p class="scale">Process inventory: {detail.inventory ?? 'not recorded'}. Bars can overlap; do not add them.</p>
				</section>
			</div>
		</div>
	{:else}<p>No paired shard RAM readings in this window.</p>{/if}
</Panel>

<style>
	.memory-detail, .memory-column { container-type: inline-size; min-inline-size: 0; }
	.memory-split {
		display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: var(--space-4);
		margin-block-start: var(--space-3); padding-block-start: var(--space-3); border-block-start: 1px solid var(--color-rule);
	}
	h4 { margin-block-end: var(--space-2); }
	ul { list-style: none; margin: 0; padding: 0; }
	.shard-row, .process-row { display: grid; align-items: center; gap: var(--space-2); inline-size: 100%; }
	.shard-row {
		grid-template-columns: minmax(11.5rem, 14rem) minmax(0, 1fr) 8rem; padding: var(--space-2);
		text-align: start; border: 1px solid transparent; border-radius: var(--radius-sm);
	}
	.shard-row[aria-pressed='true'] { border-color: var(--color-accent); background: var(--console-selected-bg); }
	.process-row { grid-template-columns: minmax(11.2rem, 13.5rem) minmax(0, 1fr) 5.2rem; padding: var(--space-1) var(--space-2); }
	.name, .figure { display: grid; min-inline-size: 0; overflow-wrap: anywhere; }
	.title { font-weight: 500; }
	.figure, .process-row strong { text-align: end; font-variant-numeric: tabular-nums; }
	.swatch { display: inline-block; inline-size: 0.625rem; block-size: 0.625rem; margin-inline-end: var(--space-1); border-radius: 2px; }
	small, .scale { font-size: var(--console-small-size, var(--text-xs)); color: var(--color-text-secondary); }
	@container (max-width: 48rem) { .memory-split { grid-template-columns: minmax(0, 1fr); } }
	@container (max-width: 30rem) {
		.shard-row, .process-row { grid-template-columns: minmax(0, 1fr); }
		.figure, .process-row strong { text-align: start; }
	}
</style>
