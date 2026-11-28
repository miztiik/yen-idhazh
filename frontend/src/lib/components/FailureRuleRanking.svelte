<script lang="ts">
	/** Reason counts and daily trends from the failure rows the stage returned. */
	import { failureRules, type FailureRuleRow } from '$lib/console/failure-rules';
	import type { TimeWindow } from '$lib/charts/viewport';
	import { rank, tailSentence, type RankedDisplay } from '$lib/charts/rank';
	import { rankedGeometry } from '$lib/charts/d3/rankedList';
	import { gridStep, type GridPick } from '$lib/charts/readout';
	import { sparklineMarks, sparklineReadout } from '$lib/charts/sparkline';
	import { grouped as formatGrouped } from '$lib/charts/series';
	import { useNumberFormat } from '$lib/number-format-context';
	import { plural } from '$lib/format';
	import RankedList from './RankedList.svelte';
	import Sparkline from './Sparkline.svelte';
	import ChartReadout from './ChartReadout.svelte';

	let { rows, window, stage, max, readoutMaxShare }: {
		rows: readonly FailureRuleRow[];
		window: TimeWindow;
		stage: string;
		max: number;
		readoutMaxShare: number;
	} = $props();
	const numberFormat = useNumberFormat();
	const grouped = (value: number) => formatGrouped(value, numberFormat);

	const counts = $derived(failureRules(rows, window, stage));
	const ranked = $derived(rank(counts.reasons.map((reason) => ({
		key: reason.key, value: reason.count, tiebreak: Date.parse(`${reason.last}T00:00:00Z`),
		row: {
			label: reason.label,
			value: `${grouped(reason.count)} of ${plural(counts.failed, 'failure', 'failures')}`,
			context: `at ${stage}; last ${reason.last}`
		} satisfies RankedDisplay
	})), max));
	const tail = $derived(tailSentence(ranked, { one: 'reason', many: 'reasons', unitOne: 'failure', unitMany: 'failures' }));
	const trends = $derived(new Map(counts.reasons.map((reason) => [
		reason.key, sparklineMarks(reason.daily.map((value, index) => ({ date: counts.dates[index], value })))
	])));
	let picked = $state<GridPick | null>(null);
	const active = $derived(ranked.rows[picked?.row ?? 0]);
	const marks = $derived(active === undefined ? undefined : trends.get(active.key));
	const readout = $derived(marks === undefined || marks.empty ? null : sparklineReadout(
		marks, { label: active.row.label, format: (value) => plural(value, 'failure', 'failures') }, []
	));
	$effect(() => {
		void window.start;
		void window.end;
		void stage;
		picked = null;
	});
	function step(event: KeyboardEvent) {
		if (event.target !== event.currentTarget) return;
		const next = gridStep(event.key, picked ?? { row: 0, column: 0 }, ranked.rows.length, counts.dates.length);
		if (next === undefined) return;
		event.preventDefault();
		event.stopPropagation();
		picked = next;
	}
</script>

<p class="mt-1 text-[0.8125rem] text-text-tertiary" data-failed-rule-divisor>
	{plural(counts.failed, 'recorded failure', 'recorded failures')} at {stage} in this window.
	These are failure rows, not distinct articles. The query contains no item or source identities.
</p>
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="mt-3" data-failure-ledger data-failure-ranking="reasons"
	role="group" aria-label="Daily failures by reason" tabindex={ranked.rows.length > 0 ? 0 : undefined}
	onkeydown={step} data-readout-columns={readout === null ? undefined : counts.dates.length}>
	<RankedList geometry={rankedGeometry(ranked)} caption="Most recorded failures by reason"
		maxText="{grouped(ranked.max)} failures" measured={counts.rows > 0}
		unmeasuredNote="Nothing was recorded for this stage in this window."
		emptyNote={counts.failed > 0 ? 'No failure at this stage names a reason.' : 'No row failed at this stage in this window.'}
		{tail}>
		{#snippet trend(row)}
			<Sparkline marks={trends.get(row.key) ?? sparklineMarks([])}
				label="Daily failures for {row.row.label}"
				series={{ label: row.row.label, format: (value) => plural(value, 'failure', 'failures') }}
				strip={{ selected: picked !== null && ranked.rows[picked.row]?.key === row.key ? picked.column : null,
					onSelect: (column) => picked = column === null ? null : { row: ranked.rows.findIndex((entry) => entry.key === row.key), column } }} />
		{/snippet}
	</RankedList>
	{#if readout !== null}
		<ChartReadout {readout} at={picked?.column ?? null} name="failed-rule-trends"
			maxShare={readoutMaxShare}
			hint="Point at a line to read a day. Up and Down step through reasons; Left and Right step through days." />
	{/if}
</div>
<p class="mt-2 text-[0.8125rem] text-text-tertiary" data-failed-rule-unknown>
	Reason not recorded: {grouped(counts.unknown)} of {plural(counts.failed, 'failure', 'failures')} at {stage}.
</p>
