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
	import { spreadPaint } from '$lib/charts/d3/spread-paint';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { dayMonth } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import { stateOf, type Answer } from '$lib/console/voices/record';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot, { linePlotReserve } from './HardwarePlot.svelte';
	import { hardwareSlots, headlineNames, slotLabel, HARDWARE_GRAINS, type HardwareGrain } from './hardware-slots';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { processRole } from './process-roles';
	import { KIB_PER_GIB, ramEnvelope, type ProcessPeak, type ShardRam } from './shard-ram';

	let { answer, rows, calendar, chart, limit, guide, runnerGib, smallProcessMib, rule, notes, polarity }: {
		answer: Answer; rows: readonly ShardRam[]; calendar: readonly string[]; chart: ChartConfig;
		limit: number; guide: number; runnerGib: number; smallProcessMib: number;
		rule: ModelRule; notes: readonly string[]; polarity: MovementPolarity;
	} = $props();
	const HELP = [
		'The line is the least RAM any measured shard had left; the shading reaches the shard with the most left. The axis is logarithmic: equal steps are equal ratios.',
		'Process peaks can overlap because memory is shared: read each bar on its own and do not add them. 1 GB is 1024 MB.'
	];
	let grain = $state<HardwareGrain>('run');
	let shardId = $state<string | null>(null);
	const slots = $derived(hardwareSlots(rows, calendar, grain, (row) => row));
	const runSlots = $derived(hardwareSlots(rows, calendar, 'run', (row) => row));
	const envelopes = $derived(slots.map((slot) => ramEnvelope(slot.rows, limit)));
	const selection = useHardwareSelection(() => slots, (index) => envelopes[index]?.most != null);
	const active = $derived(selection.active ?? -1);
	const current = $derived(envelopes[active]);
	const detail = $derived(current?.tight.find((shard) => shard.id === shardId) ?? current?.tight[0]);
	const movement = $derived(slots.map(({ date }, index) =>
		({ day: date, value: envelopes[index].tight[0]?.available ?? null, ...headlineNames(slots, index) })));

	const numeric = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const inGib = (kib: number) => kib / KIB_PER_GIB;
	const gb = (gib: number) => `${numeric(gib)} GB`;
	const room = (kib: number) => kib >= KIB_PER_GIB ? gb(inGib(kib))
		: kib > 0 && kib / 1024 < 0.1 ? '<0.1 MB' : `${numeric(kib / 1024)} MB`;
	const shardName = (shard: ShardRam) => `${shard.pipeline} / ${shard.task} \u00b7 shard ${shard.shard}`;
	const runName = (shard: ShardRam) =>
		slotLabel(runSlots, runSlots.findIndex((slot) => slot.date === shard.date && slot.runId === shard.runId));

	const series = $derived.by((): SeriesInput[] => [{
		label: 'RAM left, least to most', token: '--chart-measure', unit: ' GB', spreadLabels: 'in-reading',
		points: slots.map(({ date, key }, i) => {
			const { tight, most } = envelopes[i];
			if (most === null) return { date, key, value: null };
			const least = inGib(tight[0].available);
			// A log axis cannot shade down to zero.
			return { date, key, value: least, shown: `${room(tight[0].available)} to ${room(most)}`,
				spread: least > 0 ? { low: least, high: inGib(most) } : undefined };
		})
	}]);
	const events = $derived(envelopes.map(({ most }, index) =>
		most === null ? [] : [{ label: 'Measured shards', value: String(slots[index].rows.length), swatch: null }]));
	const references = $derived([
		{ label: 'Runner capacity', gib: runnerGib, paint: 'var(--chart-context-limit)' },
		{ label: 'Room guide, not a limit', gib: guide, paint: 'var(--color-text-secondary)' }
	]);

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
	const reserve = $derived(linePlotReserve(chart));
</script>

<Panel id="shard-memory" title="Shard memory headroom and process peaks" heading="h3"
	help={HELP} state={stateOf(answer)} partialNotes={[...notes, ...startNote]} reserved={reserve}>
	{#snippet actions()}
		<SlidingGroove name="memory-grain" ariaLabel="Shard memory grain" options={HARDWARE_GRAINS} value={grain}
			onChange={(value) => { grain = value; selection.clear(); shardId = null; }} />
	{/snippet}
	{#snippet headline()}
		{#if current?.most != null}
			<HeadlineMetric series={movement} index={active} {polarity}
				pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear}
				formatValue={(value) => `${room(value)} least RAM left`}
				extraMeta={`tightest shard had ${gb(inGib(current.tight[0].capacity))} usable`} />
		{/if}
	{/snippet}
	{#if current?.most != null && detail}
		<HardwarePlot name="shard-memory" label="Least RAM left across measured shards, in GB"
			{chart} {slots} {series} {selection} {rule} {events} log extent={references.map(({ gib }) => gib)}
			valueFormat={numeric}>
			{#snippet marks(geometry)}
				<g pointer-events="none">
					{#each references as { label, gib, paint } (label)}
						{@const y = geometry.axis.scale(gib)}
						<line x1={geometry.frame.left} x2={geometry.frame.right} y1={y} y2={y} stroke={paint} stroke-dasharray="2 2" />
					{/each}
				</g>
			{/snippet}
		</HardwarePlot>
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
								<PillBar share={one.available / one.capacity} color="var(--chart-measure)" />
								<span class="figure">
									<strong>{room(one.available)} left</strong>
									<small>of {gb(inGib(one.capacity))} usable</small>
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
		<CompactChartKey subject="Memory marks" groups={[[
			{ label: 'Least RAM left', value: room(current.tight[0].available), swatch: 'var(--chart-measure)' },
			{ label: 'Most RAM left', value: room(current.most), swatch: spreadPaint('--chart-measure') },
			...references.map(({ label, gib, paint }) => ({ label, value: gb(gib), swatch: paint, mark: 'dash' as const }))
		]]} />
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
