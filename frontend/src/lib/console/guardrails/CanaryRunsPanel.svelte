<script lang="ts">
	/** Which canaries ran on each day, and what did each one show? */
	import StatusBlocks from '$lib/charts/d3/StatusBlocks.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { statusBlocks, type StatusBlockItem } from '$lib/charts/d3/statusBlocks';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartLabels } from '$lib/charts/label-context';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import OutcomeSwatch from '$lib/console/operations/OutcomeSwatch.svelte';
	import type { OperationsBlockRules } from '$lib/console/operations/status-block-rules';
	import type { stateOf } from '$lib/console/voices/record';
	import { dayMonth } from '$lib/format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { canaryBlocks, canaryKey, canaryList, type CanaryGrain } from './draw-canary-blocks';
	import type { CanaryDay } from './summarize-canary-days';

	let { days, windowDays, panelState, knobs, chart, rules, pinned, onPick }: {
		days: readonly CanaryDay[];
		windowDays: number;
		panelState: ReturnType<typeof stateOf>;
		knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		rules: OperationsBlockRules;
		pinned: string | null;
		onPick: (day: string | null) => void;
	} = $props();

	const labels = useChartLabels();
	let measured = $state<number | null>(null);
	let grain = $state<CanaryGrain>('day');
	let hovered = $state<StatusBlockItem | null>(null);
	let shownAt = $state<number | null>(null);

	const readable = $derived(panelState === 'ready' || panelState === 'quiet');
	const drawn = $derived(canaryBlocks(days, grain, hovered));
	const pinnedAt = $derived(pinned === null ? -1 : days.findIndex((day) => day.day === pinned));
	const chosen = $derived(days[pinnedAt < 0 ? days.length - 1 : pinnedAt] ?? null);
	const counted = $derived((shownAt === null ? undefined : days[shownAt]) ?? chosen);
	const plotWidth = $derived(chartWidth(measured, knobs.chart_width));
	const geometry = $derived(
		!readable || days.every((day) => day.expected.length === 0)
			? null
			: statusBlocks(drawn.days, {
				width: plotWidth, density: chart.tick_density, labels: labels(), ...rules
			})
	);
	const empty = $derived(panelState === 'missing'
		? emptyState('missing', 'Canary runs have not been packed yet.')
		: panelState === 'unreachable'
			? emptyState('unreachable', 'Canary runs did not arrive.')
			: emptyState('quiet', `No canaries ran in these ${windowDays} days.`));

	function pickColumn(at: number) {
		const day = days[at]?.day ?? null;
		onPick(day === pinned ? null : day);
	}
</script>

<Panel id="canary-runs" title="Canary runs" wide actionsOnTitle loading={panelState === 'loading'}>
	{#snippet titleHelp()}
		<ChartMethod label="How canary runs work">
			{#snippet children()}
				<p>Each digest run first plants the canaries with no result that day. Once all have one, a run repeats a few
					web-page ones.</p>
				<p>By day, each square is one canary's worst result. By run, each column of squares is one digest run. Times
					are UTC.</p>
			{/snippet}
		</ChartMethod>
	{/snippet}
	{#snippet actions()}
		{#if pinnedAt >= 0 && chosen}
			<PinChip label={dayMonth(chosen.day)} onClear={() => onPick(null)} />
		{/if}
		<SlidingGroove
			options={[{ value: 'day', label: 'By day' }, { value: 'run', label: 'By run' }]}
			value={grain}
			name="canary-grain"
			ariaLabel="Canary chart grain"
			onChange={(next) => { grain = next as CanaryGrain; hovered = null; }}
		/>
	{/snippet}

	<div class="canary-runs" data-readout-fetched data-panel-question="Did every canary run, and did any attack get through?"
		data-model-rule-name="canary-runs" data-model-rule="no"
		data-model-rule-none="Setting changes are not drawn on this chart yet.">
		<div use:observeWidth={(next) => (measured = next)} style:min-block-size={`${knobs.chart_height}px`}>
			<Reserved {panelState} height={knobs.chart_height} width={knobs.chart_width} name="canary-runs"
				label="Canary runs" record={!readable}>
				{#if readable}
					<StatusBlocks
						{geometry}
						{empty}
						name="canary-runs"
						label="Canaries by UTC day"
						width={plotWidth}
						height={knobs.chart_height}
						readout={drawn.readout}
						readoutMaxShare={chart.readout_max_share}
						chosen={pinnedAt < 0 ? Math.max(0, days.length - 1) : pinnedAt}
						pinned={pinnedAt < 0 ? null : pinnedAt}
						onPick={pickColumn}
						onHoverItem={(item) => { hovered = item; }}
						onShow={(column) => { shownAt = column; }}
					/>
					{#if grain === 'run' && geometry && !geometry.grouped}
						<p class="note">Too many runs to draw one column each at this width, so each day is one stack.</p>
					{/if}
					{#if counted && counted.expected.length > 0}
						<p class="key" data-canary-key>
							{#each canaryKey(counted, grain) as { outcome, mark, count } (outcome)}
								<span data-canary-outcome={outcome}>
									<OutcomeSwatch paint={mark} />
									<ChartMethod label={`About ${mark.label}`} text={mark.label}>
										{#snippet children()}<p>{mark.help}</p>{/snippet}
									</ChartMethod>
									<b>{count}</b>
								</span>
							{/each}
						</p>
					{/if}
					{#if chosen && chosen.expected.length > 0}
						<details>
							<summary>Canaries on {dayMonth(chosen.day)} ({chosen.expected.length})</summary>
							<ul>
								{#each canaryList(chosen) as row (row.id)}
									<li>
										<OutcomeSwatch paint={row.mark} />
										<span class="name">{row.label}</span>
										<span>{row.mark.label}</span>
										<span class="times">{row.note}</span>
									</li>
								{/each}
							</ul>
						</details>
					{/if}
				{/if}
			</Reserved>
		</div>
	</div>
</Panel>

<style>
	.canary-runs { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); }
	.note, .key, details { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	p { margin: 0; }
	.key { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); margin-block: var(--space-2); }
	.key span { display: inline-flex; align-items: center; gap: var(--space-1); line-height: 1.2; }
	.key b { color: var(--color-text); font-variant-numeric: tabular-nums; }
	summary { cursor: pointer; }
	ul { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: grid; gap: var(--space-1); }
	li { display: grid; grid-template-columns: auto minmax(8rem, 14rem) minmax(0, 1fr) auto; align-items: center; gap: var(--space-2); }
	.name { color: var(--color-text); }
	.times { font-variant-numeric: tabular-nums; }
	@media (max-width: 639px) {
		li { grid-template-columns: auto minmax(0, 1fr) auto; }
		.times { grid-column: 2 / -1; }
	}
</style>
