<script lang="ts">
	/** Count productive feeds and check failures without turning a saved rest into a check. */
	import { hardwareSlots, type HardwareGrain } from '$lib/console/machine/hardware-slots';
	import type { Range } from '$lib/console/queries/window';
	import type { ChartConfig } from '$lib/server/config';
	import { datesOf, evidenceOf, numberOf, rowsOf, type Answer } from '../record';
	import { useCurationGrain } from './curation-grain.svelte';
	import { feedChecks, feedFailure, orderedFeedRows, recordedRun } from './feed-evidence';
	import { failureTrend, type TrendPart } from './trend';
	import CurationTrend from './CurationTrend.svelte';
	import FeedRecoveryPanels from './FeedRecoveryPanels.svelte';

	let { answer, range, chart, names, cap, reasons }: {
		answer: Answer; range: Range | null; chart: ChartConfig;
		names: Readonly<Record<string, string>>; cap: number; reasons: number;
	} = $props();
	const dates = $derived(range === null ? [] : datesOf(range));
	const feedRows = $derived(orderedFeedRows(rowsOf(answer)));
	const shown = $derived(feedRows.filter((row) => typeof row.date === 'string' && range !== null && row.date >= range.from && row.date <= range.to));
	const checks = $derived(new Set(feedChecks(shown)));
	const slotsFor = (grain: HardwareGrain) => hardwareSlots(shown, dates, grain, (row) => ({ date: row.date, runId: recordedRun(row) }));
	const statusGrain = useCurationGrain();
	const statusSlots = $derived(slotsFor(statusGrain.value));
	const work = $derived(statusSlots.map((slot) => slot.rows.filter((row) => checks.has(row))));
	const latest = $derived(statusSlots.map((slot) => new Map(slot.rows.map((row) => [row.feed_id, row]))));
	const status: TrendPart[] = $derived([
		{ label: 'Live', token: '--chart-run-planned', values: work.map((rows) => rows.length ? new Set(rows
			.filter((row) => row.check_result === 'valid-feed' && (numberOf(row.items) ?? 0) > 0).map((row) => row.feed_id)).size : null) },
		{ label: 'Resting', token: '--operation-deferred', dash: '6 3', values: latest.map((rows) =>
			rows.size ? [...rows.values()].filter((row) => row.availability === 'resting').length : null) },
		{ label: 'Retired', token: '--chart-run-failed', dash: '2 3', values: latest.map((rows) =>
			rows.size ? [...rows.values()].filter((row) => row.availability === 'retired').length : null) }
	]);
	const failureGrain = useCurationGrain();
	const failureSlots = $derived(slotsFor(failureGrain.value));
	const failed = $derived(failureSlots.map((slot) => {
		const checked = slot.rows.filter((row) => checks.has(row));
		return checked.length ? checked.flatMap((row) => feedFailure(row) ?? []) : null;
	}));
	const notes = $derived(evidenceOf(answer, range));
</script>

<CurationTrend id="feed-health" title="Feed status" {answer} {notes} slots={statusSlots} {chart} grain={statusGrain} parts={status} log stacked={false}
	headlines={status.map(({ label, values }, index) => ({ label, values, polarity: index === 0 ? 'higher-is-better' : 'lower-is-better' }))}
	facts={work.map((rows) => rows.length ? [{ label: 'Recorded checks', value: String(rows.length) }] : [])}
	help={["Live counts distinct feeds with a valid read and at least one entry. Resting and retired are each feed's last recorded state in the slot, not parts of that same count.", 'The count axis is logarithmic, with recorded zero on its own baseline.']} />

<CurationTrend id="feeds-failed" title="Feed check failures" {answer} {notes} slots={failureSlots} {chart} grain={failureGrain}
	parts={failureTrend(failed, reasons, 'Failed or empty')}
	headlines={[{ label: 'Failed or empty checks', values: failed.map((rows) => rows?.length ?? null), polarity: 'lower-is-better' }]}
	help={['A failed feed read or a valid feed with no entries counts once per recorded check. A resting feed with no request does not count.', `The top ${reasons} reasons are named; any remaining failures are included as Other reasons.`]} />

<FeedRecoveryPanels {answer} {notes} {dates} rows={feedRows} {shown} {chart} {names} {cap} {reasons}/>
