<script lang="ts">
	/** Is every ledger being compacted, and how has the number of ledgers moved? */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import DeltaBadge from '$lib/components/DeltaBadge.svelte';
	import KpiCard from '$lib/components/KpiCard.svelte';
	import Sparkline from '$lib/components/Sparkline.svelte';
	import type { SwatchMark } from '$lib/charts/readout';
	import { sparklineMarks } from '$lib/charts/sparkline';
	import { configuredCatalog } from '$lib/data/configured-catalog';
	import { dayMonth, plural } from '$lib/format';
	import type { ChartConfig } from '$lib/server/config';
	import GardenerMark from './GardenerMark.svelte';
	import type { gardenerReports } from './gardener-reports';
	import {
		cleanupCoverage, compactionCoverage, compactionDays, registeredDays, uncompactedLedgers,
		type CoverageEntry, type CoverageState
	} from './ledger-coverage';
	import { trackedLedgers, type LedgerStorageRules } from './ledger-storage';
	import type { OperationReading, PackedThrough } from './operation-reads.svelte';

	let {
		calendar,
		today,
		reports,
		answer,
		packing,
		chart,
		rules
	}: {
		calendar: readonly string[];
		today: string | null;
		reports: ReturnType<typeof gardenerReports>;
		answer: OperationReading['answer'];
		packing: PackedThrough;
		chart: Pick<ChartConfig, 'readout_max_share'>;
		rules: LedgerStorageRules;
	} = $props();

	// Listed worst first.
	const STATES: Record<Exclude<CoverageState, 'current' | 'empty'>, { mark: SwatchMark; rank: number }> = {
		failed: { mark: 'failed', rank: 0 },
		'cleanup-failed': { mark: 'failed', rank: 1 },
		behind: { mark: 'deferred', rank: 2 },
		unknown: { mark: 'unavailable', rank: 3 },
		'dry-run': { mark: 'deferred', rank: 4 },
		uncleaned: { mark: 'unavailable', rank: 5 },
		cleaned: { mark: 'complete', rank: 6 }
	};
	type Lagging = CoverageEntry & { state: keyof typeof STATES };

	const ledgers = trackedLedgers(configuredCatalog);
	const uncompacted = uncompactedLedgers(configuredCatalog);
	const total = configuredCatalog.entries.length;
	const noRule = { declined: 'ledger counts, not how anything was written' };
	const coverage = $derived(today === null || typeof packing === 'string' ? null
		: compactionCoverage(ledgers, packing, reports.byDay, today, rules, uncompacted));
	// With no packed day anywhere, missing and unreachable indexes read alike, so nothing is judged.
	const judged = $derived(coverage?.found ? coverage : null);
	const lagging = $derived((judged?.entries ?? cleanupCoverage(uncompacted, reports.byDay))
		.filter((entry): entry is Lagging => entry.state !== 'current' && entry.state !== 'empty')
		.sort((a, b) => STATES[a.state].rank - STATES[b.state].rank));
	const missing = $derived(judged === null ? 0 : judged.total - judged.compacted);
	const verdict = $derived(missing === 0 ? 'good'
		: lagging.some(({ state }) => STATES[state].rank <= STATES.unknown.rank) ? 'bad'
			: lagging.some(({ state }) => state !== 'cleaned') ? 'watch' : 'neutral');
	const share = $derived(judged === null ? '-' : `${Math.floor((judged.compacted / judged.total) * 100)}%`);
	const indexNote = $derived(judged !== null ? null
		: packing === 'pending' ? 'Reading the compact indexes.' : 'No compacted data could be read.');
	const registered = $derived(registeredDays(calendar, configuredCatalog));
	const added = $derived(registered[0] === undefined ? null : total - registered[0].total);
	const compacted = $derived(sparklineMarks(compactionDays(calendar, reports.byDay, ledgers)
		.map(({ day, compacted: value }) => ({ date: day, value }))));
	const counts = $derived(sparklineMarks(registered.map(({ day, total: value }) => ({ date: day, value }))));
	const answered = $derived(answer === 'pending' ? 'pending' : answer.state);
	// Without task reports, what the Gardener did to an uncompacted ledger is not known.
	const cleanupRead = $derived(answered === 'ok' || answered === 'quiet');

	function why({ state, daysBehind, failedDay }: Lagging): string {
		if (!cleanupRead && (state === 'cleaned' || state === 'dry-run' || state === 'uncleaned')) {
			return answered === 'pending' ? 'never compacted, checking cleanup' : 'never compacted, cleanup unknown';
		}
		switch (state) {
			case 'failed': return `compaction did not finish (${dayMonth(failedDay!)})`;
			case 'behind': return `${plural(daysBehind!, 'day', 'days')} behind`;
			case 'unknown': return 'index could not be read';
			case 'cleanup-failed': return `never compacted, cleanup did not finish (${dayMonth(failedDay!)})`;
			case 'dry-run': return 'never compacted, cleanup is a dry run';
			case 'uncleaned': return 'never compacted, no cleanup';
			case 'cleaned': return 'never compacted, old files deleted';
		}
	}
</script>

{#snippet compactedHeading()}
	<ChartMethod label="About Compacted" text="Compacted">
		{#snippet children()}
			<strong>Compacted</strong>
			<p>Share of all registered ledgers. One is compacted when its newest packed day is recent and its last compaction finished, or when no day is old enough to pack yet.</p>
			<p>Ledgers kept as one file a day or as a folder of files are never compacted. Each is listed with what the Gardener does instead.</p>
		{/snippet}
	</ChartMethod>
{/snippet}
{#snippet compactedHeadline()}
	<p class="headline">
		<span class="figure" data-kpi-value>{share}</span>
		{#if judged !== null}
			<DeltaBadge arrow={false} direction="flat" polarity="higher-is-better" {verdict}
				text={missing === 0 ? 'All compacted' : `${missing} not compacted`} />
		{/if}
	</p>
{/snippet}
{#snippet compactedTrend()}
	<Sparkline marks={compacted} width={188} height={22} label="Ledgers compacted each day"
		series={{ label: 'Compacted', format: (value) => `${value} compacted` }}
		strip={{ name: 'gardener-compacted', maxShare: chart.readout_max_share, hint: '', compact: true }} />
{/snippet}
<KpiCard label="Compacted" value={share} note={indexNote} rule={noRule} heading={compactedHeading}
	headline={compactedHeadline} trend={compactedTrend} />

{#snippet ledgersHeading()}
	<ChartMethod label="About Ledgers" text="Ledgers">
		{#snippet children()}
			<strong>Ledgers</strong>
			<p>Registered ledgers, counted each day from when their family was added.</p>
		{/snippet}
	</ChartMethod>
{/snippet}
{#snippet ledgersHeadline()}
	<p class="headline">
		<span class="figure" data-kpi-value>{total}</span>
		{#if added !== null}
			<DeltaBadge polarity="no-agreed-direction" verdict="neutral"
				direction={added > 0 ? 'up' : added < 0 ? 'down' : 'flat'}
				text={added === 0 ? `No change since ${dayMonth(registered[0]!.day)}`
					: `${added > 0 ? '+' : ''}${added} since ${dayMonth(registered[0]!.day)}`} />
		{/if}
	</p>
{/snippet}
{#snippet ledgersTrend()}
	<Sparkline marks={counts} width={188} height={22} label="Registered ledgers each day"
		series={{ label: 'Ledgers', format: (value) => plural(value, 'ledger', 'ledgers') }}
		strip={{ name: 'gardener-ledgers', maxShare: chart.readout_max_share, hint: '', compact: true }} />
{/snippet}
<KpiCard label="Ledgers" value={String(total)} rule={noRule} heading={ledgersHeading}
	headline={ledgersHeadline} trend={ledgersTrend} />

{#if lagging.length > 0}
	<ul class="not-compacted" aria-label="Ledgers not compacted" data-compaction-coverage>
		{#each lagging as entry (entry.label)}
			<li data-coverage-state={entry.state}>
				<GardenerMark kind={answered === 'pending' && entry.state === 'uncleaned' ? 'awaiting' : STATES[entry.state].mark} />
				<span class="text"><span class="name">{entry.label}</span> <span class="why">{why(entry)}</span></span>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.headline { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: 0; }
	.figure {
		font-family: var(--font-data);
		font-size: var(--console-value-size);
		line-height: var(--console-value-leading);
		font-weight: var(--console-value-weight);
		font-variant-numeric: tabular-nums;
	}
	/* Placed after every card in the row, whatever the column count. */
	.not-compacted {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-4);
		grid-column: 1 / -1;
		order: 1;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--console-small-size);
	}
	.not-compacted li { display: flex; align-items: baseline; gap: var(--space-2); min-inline-size: 0; }
	.text { min-inline-size: 0; overflow-wrap: anywhere; }
	.name { margin-inline-end: var(--space-1); font-weight: 500; }
	.why { color: var(--color-text-secondary); }
</style>
