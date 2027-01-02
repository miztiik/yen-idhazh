<script lang="ts">
	/** Which ledgers are growing fastest, or are largest, and are they still compacted? */
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import DeltaBadge from '$lib/components/DeltaBadge.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import RankedList from '$lib/components/RankedList.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import Sparkline from '$lib/components/Sparkline.svelte';
	import { rankedGeometry } from '$lib/charts/d3/rankedList';
	import { rank, type RankedDisplay } from '$lib/charts/rank';
	import { sparklineMarks, sparklineReadout } from '$lib/charts/sparkline';
	import { movementVerdict, type MovementPolarity } from '$lib/charts/theme';
	import { daysInWindow, type TimeWindow } from '$lib/charts/viewport';
	import { rowsOf } from '$lib/console/voices/record';
	import { configuredCatalog } from '$lib/data/configured-catalog';
	import { dayMonth, plural } from '$lib/format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { formatStorageBytes } from './corpus-run-rows';
	import { gardenerReports } from './gardener-reports';
	import { ledgerColours } from './ledger-colours';
	import { compactionCoverage } from './ledger-coverage';
	import {
		countLedgers, growthRows, largestFirst, ledgerSeries, ledgersForView, percentChange, trackedLedgers,
		type GrowthRow, type LedgerStorageRules, type LedgerView
	} from './ledger-storage';
	import LedgerTrendChart from './LedgerTrendChart.svelte';
	import type { OperationReading, PackedThrough } from './operation-reads.svelte';

	let {
		viewport,
		today,
		reading,
		packing,
		knobs,
		chart,
		rules,
		polarity
	}: {
		viewport: TimeWindow | null;
		today: string | null;
		reading: OperationReading;
		packing: PackedThrough;
		knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		rules: LedgerStorageRules;
		polarity: MovementPolarity;
	} = $props();

	const VIEWS = [{ value: 'growth', label: 'Growth' }, { value: 'size', label: 'Size' }] as const;
	const ledgers = trackedLedgers(configuredCatalog);
	let view = $state<LedgerView>('growth');
	let all = $state(false);
	let picked = $state<{ task: string; column: number } | null>(null);

	const calendar = $derived(viewport === null ? [] : daysInWindow(viewport));
	const reports = $derived(gardenerReports(rowsOf(reading.answer)));
	const series = $derived(ledgerSeries(calendar, reports.byDay, ledgers));
	const rows = $derived(growthRows(series, calendar));
	const listed = $derived(countLedgers(rows));
	const states = $derived(today === null || typeof packing === 'string' ? new Map()
		: new Map(compactionCoverage(ledgers, packing, reports.byDay, today, rules).entries.map((entry) => [entry.label, entry])));
	const byTask = $derived(new Map(rows.map((row) => [row.task, row])));
	const top = $derived(ordered(false, rules.topShown).rows.map(({ key }) => byTask.get(key)!));
	const ranked = $derived(all ? ordered(true, 0) : null);
	const colours = $derived(ledgerColours(top.map(({ label }) => label),
		largestFirst(series, calendar).slice(0, rules.stackSeries).map(({ label }) => label)));
	const marks = $derived(new Map(rows.map((row) =>
		[row.task, sparklineMarks(calendar.map((date, day) => ({ date, value: row.bytes[day] ?? null })))])));
	const shown = $derived(byTask.get(picked?.task ?? ranked?.rows[0]?.key ?? ''));
	const readout = $derived.by(() => {
		const line = shown === undefined ? undefined : marks.get(shown.task);
		return line === undefined || line.empty ? null
			: sparklineReadout(line, { label: shown!.label, format: formatStorageBytes }, []);
	});
	const emptyNote = $derived(rows.length === 0
		? 'No ledger size is recorded in this window. The Gardener records one a ledger at each daily wake.'
		: rows.every(({ growth }) => growth.pct === null) ? 'Growth needs two days of readings.' : 'No ledger grew in this window.');
	const panelState = $derived(viewport === null || reading.answer === 'pending' ? 'loading' : 'ready');

	function ordered(everyone: boolean, cap: number) {
		return rank(ledgersForView(rows, view, rules, everyone).map(({ row, magnitude }) => ({
			key: row.task, value: magnitude, tiebreak: row.growth.last, row: display(row)
		})), cap);
	}

	function growthText({ growth }: GrowthRow): string {
		if (growth.pct === null) return growth.last === 0 ? 'empty' : 'new';
		return percentChange(growth.pct);
	}

	function direction(pct: number | null) {
		return pct === null || pct === 0 ? 'flat' : pct > 0 ? 'up' : 'down';
	}

	/** Why a ledger is not being compacted, or null where it is. */
	function stalled(label: string): string | null {
		const held = states.get(label);
		return held?.state === 'failed' ? `did not finish ${dayMonth(held.failedDay!)}`
			: held?.state === 'behind' ? `${plural(held.daysBehind!, 'day', 'days')} behind` : null;
	}

	function display(row: GrowthRow): RankedDisplay {
		const why = stalled(row.label);
		return {
			label: row.label,
			value: `${formatStorageBytes(row.growth.last)}, ${growthText(row)}`,
			context: [why, `was ${formatStorageBytes(row.growth.first)} on ${dayMonth(row.growth.firstDay)}`]
				.filter((part) => part !== null).join(' \u00b7 '),
			status: why === null ? null : 'not compacted'
		};
	}
</script>

<Panel id="ledger-ranking" title="Top ledgers" wide actionsOnTitle question="which ledger is growing fastest, or is largest?"
	modelRule={{ name: 'ledger-ranking', reason: 'Ledger sizes, not how anything was written.' }} state={panelState}
	help={[
		'Growth ranks by the percent change of compact files between the first and last reading in the window, and draws each day as change since the first. Size ranks by the sizes themselves and draws them on a log axis.',
		`A triangle marks a day whose growth was more than ${rules.deviationSd} sample standard deviation from that ledger's average daily growth in the window: pointing up for more, down for less. It needs ${rules.deviationMinChanges} days of growth.`,
		`The growth ranking leaves out ledgers under ${formatStorageBytes(rules.growthMinBytes)}.`,
		'A ledger is flagged not compacted when it is behind or its last compaction did not finish.'
	]}>
	{#snippet actions()}
		<SlidingGroove name="ledger-ranking-view" ariaLabel="Rank ledgers by" options={VIEWS} value={view}
			onChange={(value) => { view = value; picked = null; }} />
	{/snippet}
	{#if panelState === 'loading'}
		<p class="quiet">Reading ledger sizes.</p>
	{:else}
		<div class="ledger-ranking" data-ledger-ranking={view}>
			{#if top.length === 0}
				<p class="quiet">{emptyNote}</p>
			{:else}
				<ul class="pills" aria-label={view === 'growth' ? 'Fastest growing ledgers' : 'Largest ledgers'}>
					{#each top as row (row.task)}
						<li data-ledger-pill={row.label} style:--ledger="var({colours.get(row.label)})">
							<span class="dot" aria-hidden="true"></span>
							<span class="name">{row.label}</span>
							<span class="tabular-nums">{formatStorageBytes(row.growth.last)}</span>
							<DeltaBadge text={growthText(row)} {polarity} verdict={movementVerdict(row.growth.pct, polarity)}
								direction={direction(row.growth.pct)} />
							{#if stalled(row.label) !== null}<span class="warn">not compacted</span>{/if}
						</li>
					{/each}
				</ul>
				<LedgerTrendChart {calendar} rows={top} {colours} {view} {rules} {knobs} {chart} />
			{/if}
			{#if rows.length > rules.topShown}
				<button type="button" class="more" aria-expanded={all} onclick={() => (all = !all)}>
					{all ? 'Hide the full list' : `Show all ${listed.ledgers} ledgers${listed.andTests}`}
				</button>
			{/if}
			{#if ranked !== null}
				<div data-readout-columns={readout === null ? undefined : readout.columns.length}>
					<RankedList geometry={rankedGeometry(ranked)}
						caption={view === 'growth' ? 'All ledgers by growth' : 'All ledgers by size'}
						maxText={view === 'growth' ? percentChange(ranked.max) : formatStorageBytes(ranked.max)}
						measured={rows.length > 0} unmeasuredNote={emptyNote} {emptyNote}>
						{#snippet figure(entry)}
							{@const row = byTask.get(entry.key)}
							{#if row}
								<span class="reading">
									<span>{formatStorageBytes(row.growth.last)}</span>
									<DeltaBadge text={growthText(row)} {polarity} verdict={movementVerdict(row.growth.pct, polarity)}
										direction={direction(row.growth.pct)} />
								</span>
							{/if}
						{/snippet}
						{#snippet trend(entry)}
							<Sparkline marks={marks.get(entry.key)!} width={140} label="Daily compact size of {entry.row.label}"
								series={{ label: entry.row.label, format: formatStorageBytes }}
								strip={{ selected: picked?.task === entry.key ? picked.column : null,
									onSelect: (column) => (picked = column === null ? null : { task: entry.key, column }) }} />
						{/snippet}
					</RankedList>
					{#if readout !== null}
						<ChartReadout {readout} at={picked?.column ?? null} name="ledger-ranking" maxShare={chart.readout_max_share} hint="" />
					{/if}
				</div>
			{/if}
		</div>
	{/if}
</Panel>

<style>
	.quiet { margin: 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.ledger-ranking { display: grid; gap: var(--space-2); min-inline-size: 0; }
	.pills { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
	.pills li {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
		border: 1px solid color-mix(in oklab, var(--ledger) 55%, transparent);
		border-radius: var(--radius-full);
		background: color-mix(in oklab, var(--ledger) 12%, transparent);
		font-size: var(--console-small-size);
		min-inline-size: 0;
	}
	.dot { flex: none; inline-size: 0.625rem; block-size: 0.625rem; border-radius: 50%; background: var(--ledger); }
	.name { font-weight: 500; overflow-wrap: anywhere; }
	.warn { color: var(--chart-run-warning); }
	.reading { display: inline-flex; align-items: center; justify-content: flex-end; gap: var(--space-2); white-space: nowrap; }
	.more { justify-self: start; font-size: var(--console-small-size); color: var(--color-text-secondary); text-decoration: underline; }
</style>
