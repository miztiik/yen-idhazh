<script lang="ts">
	/** Distinguish a check after rest from an eligibility date, and show why those checks failed. */
	import { grouped } from '$lib/charts/series';
	import type { Row } from '$lib/data/ledger';
	import { dayMonth } from '$lib/format';
	import { hardwareSlots, type HardwareGrain } from '$lib/console/machine/hardware-slots';
	import type { ChartConfig } from '$lib/server/config';
	import type { Answer } from '../record';
	import { useCurationGrain } from './curation-grain.svelte';
	import { feedRecovery, recordedRun } from './feed-evidence';
	import { failureTrend, type TrendPart } from './trend';
	import CurationTrend from './CurationTrend.svelte';
	import FeedRestGrid from './FeedRestGrid.svelte';

	let { answer, notes, dates, rows, shown, chart, names, cap, reasons }: {
		answer: Answer; notes: readonly string[]; dates: readonly string[]; rows: readonly Row[]; shown: readonly Row[];
		chart: ChartConfig; names: Readonly<Record<string, string>>; cap: number; reasons: number;
	} = $props();
	const recoveryGrain = useCurationGrain();
	const failureGrain = useCurationGrain();
	const lifecycle = $derived(feedRecovery(rows));
	const days = $derived(new Set(dates));
	const returned = $derived(lifecycle.recoveries.filter(({ date }) => days.has(date)));
	const failed = $derived(returned.filter((row) => row.result === 'Failed check'));
	const recentFailures = $derived([...Map.groupBy(failed.toSorted((a, b) => b.at.localeCompare(a.at)), ({ feed }) => feed)
		.values()].slice(0, reasons).map(([latest]) => latest!));
	const resting = $derived([...lifecycle.latest].filter(([, row]) => row.availability === 'resting')
		.sort(([, a], [, b]) => String(a.rest_until ?? '~').localeCompare(String(b.rest_until ?? '~'))));
	const retirements = $derived(lifecycle.retirements.filter(({ date }) => days.has(date)));

	function slotsFor(grain: HardwareGrain) {
		const returnedBySlot = new Map(hardwareSlots(returned, dates, grain, (row) => row).map(({ key, rows }) => [key, rows]));
		return hardwareSlots(shown, dates, grain, (row) => ({ date: row.date, runId: recordedRun(row) }))
			.map(({ rows, ...slot }) => ({ ...slot, reported: rows.length > 0, rows: returnedBySlot.get(slot.key) ?? [] }));
	}
	const recoverySlots = $derived(slotsFor(recoveryGrain.value));
	const failureSlots = $derived(slotsFor(failureGrain.value));
	const failureReasons = $derived(failureSlots.map(({ rows, reported }) =>
		reported ? rows.flatMap((row) => row.reason ?? []) : null));
	const recoveryParts: TrendPart[] = $derived(([
		['Returned with entries', '--chart-run-planned'], ['Answered without entries', '--operation-deferred'],
		['Failed check', '--chart-run-failed'], ['Entries not recorded', '--chart-axis']
	] as const).flatMap(([label, token]) => {
		if (label === 'Entries not recorded' && !returned.some((row) => row.result === label)) return [];
		return [{ label, token, values: recoverySlots.map(({ rows, reported }) =>
			reported ? rows.filter((row) => row.result === label).length : null) }];
	}));
	const name = (id: string) => names[id] ?? id;
	const count = (value: number) => grouped(value, chart.number_format);
</script>

<CurationTrend id="feed-recovery" title="Feed recovery" {answer} {notes} slots={recoverySlots} {chart} parts={recoveryParts} grain={recoveryGrain}
	headlines={[{ label: 'Failed after rest', polarity: 'lower-is-better', values: recoverySlots.map(({ rows, reported }) =>
		reported ? rows.filter((row) => row.result === 'Failed check').length : null) }]}
	help={['A recovery is an actual check at or after an earlier saved rest deadline for the same address. A deadline is not a check. Only transitions visible in the record are counted.']}>
	{#snippet footer()}
		{#if dates.length > 0}
			<div class="recovery-detail">
				<div>
					{#if resting.length === 0}<h4>Resting feeds</h4><p>No recorded rests are still in effect.</p>
					{:else}
						<FeedRestGrid rows={shown} held={resting.slice(0, cap)} days={dates} {names} {chart}/>
						{#if resting.length > cap}<p>{count(cap)} of {count(resting.length)}, earliest eligibility first.</p>{/if}
					{/if}
				</div>
				<div>
					<h4>New feed retirements</h4>
					{#if retirements.length === 0}<p>No new retirements recorded.</p>
					{:else}
						<table><thead><tr><th scope="col">Feed</th><th scope="col">Decision</th></tr></thead>
							<tbody>{#each retirements.slice(0, cap) as retirement (`${retirement.feed}:${retirement.time}`)}
								<tr><td>{name(retirement.feed)} <span>{retirement.reason === 'confirmed-recovery-failures' ? 'Confirmed recovery failures' : retirement.reason}</span></td>
									<td><time datetime={retirement.time}>{dayMonth(retirement.date)}</time></td>
								</tr>
							{/each}</tbody>
						</table>
					{/if}
				</div>
			</div>
		{/if}
	{/snippet}
</CurationTrend>

<CurationTrend id="feed-recovery-failures" title="Why recovery checks failed" {answer} {notes} slots={failureSlots} {chart} grain={failureGrain}
	parts={failureTrend(failureReasons, reasons, 'Failed after rest')}
	facts={failureReasons.map((group) => group === null ? [] : [{ label: 'All failed checks', value: count(group.length) }])}
	help={[`Only failed checks after a recorded rest are counted, not every feed failure. The top ${reasons} reasons are named; any remaining failures are included as Other reasons.`, `The list shows up to ${reasons} recent feeds with their last failed recovery in this window.`]}>
	{#snippet footer()}
		{#if recentFailures.length > 0}
			<table class="recent-failures">
				<caption>Latest failed checks after rest</caption>
				<thead><tr><th scope="col">Feed</th><th scope="col">Recorded reason</th><th scope="col">Date</th></tr></thead>
				<tbody>{#each recentFailures as failure (failure.feed)}
					<tr><td>{name(failure.feed)}</td><td>{failure.reason}</td>
						<td><time datetime={failure.at}>{dayMonth(failure.date)}</time></td>
					</tr>
				{/each}</tbody>
			</table>
		{/if}
	{/snippet}
</CurationTrend>

<style>
	.recovery-detail { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: var(--space-4); margin-top: var(--space-4); }
	h4, p { margin: 0 0 var(--space-2); }
	p { color: var(--color-text-secondary); }
	table { width: 100%; border-collapse: collapse; font-size: var(--console-body-size); }
	th, td { padding: var(--space-1) var(--space-1) var(--space-1) 0; text-align: left; border-bottom: 1px solid var(--color-rule); overflow-wrap: anywhere; }
	th:last-child, td:last-child { text-align: right; white-space: nowrap; }
	td span { display: block; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.recent-failures { margin-top: var(--space-4); }
	caption { text-align: left; font-weight: var(--console-panel-title-weight); margin-bottom: var(--space-1); }
</style>
