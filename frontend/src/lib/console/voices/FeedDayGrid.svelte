<script lang="ts">
	/** Which of the most-failing feeds failed on each UTC day? */
	import DateTileGrid from '$lib/charts/d3/DateTileGrid.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import { longDate, plural } from '$lib/format';
	import { failedDaysText, failedReadsText, type feedFailurePreview } from './feed-failure-preview';

	type View = Extract<ReturnType<typeof feedFailurePreview>, { state: 'read' }>;
	type Day = View['preview'][number]['byDay'][number];

	let { view, pinned, onPick, width, density, maxShare }: {
		view: View;
		pinned: string | null;
		onPick: (day: string | null) => void;
		width: number;
		density: number;
		maxShare: number;
	} = $props();

	const PAINT = {
		failed: { state: 'reported', completionSwatch: 'var(--chart-run-failed)' },
		empty: { state: 'reported', completionSwatch: 'var(--chart-run-warning)' },
		delivered: { state: 'checked', completionSwatch: undefined },
		idle: { state: 'unreported', completionSwatch: undefined }
	} as const;

	function dayText(day: Day): string {
		if (day === null) return 'Not recorded';
		if (day.kind === 'failed') return `Failed ${day.failed} of ${plural(day.reads, 'read', 'reads')}: ${day.reasons.join('; ')}`;
		return { empty: 'Answered with nothing', delivered: 'Answered with entries', idle: 'Refused or rested' }[day.kind];
	}

	let hovered = $state<string | null>(null);
	const pinnedAt = $derived(pinned === null ? -1 : view.calendar.indexOf(pinned));
	const chosenAt = $derived(pinnedAt < 0 ? view.calendar.length - 1 : pinnedAt);
	const shownAt = $derived(hovered === null ? chosenAt : view.calendar.indexOf(hovered));
	const lanes = $derived(view.preview.map((row) => ({
		name: row.id,
		help: `${failedDaysText(row)}. ${failedReadsText(row)}`,
		helpOnName: true,
		inReadout: false,
		cells: row.byDay.map((day) => ({ ...PAINT[day?.kind ?? 'idle'], text: dayText(day) }))
	})));
	const failing = $derived(view.calendar.map((_, at) => view.preview.flatMap((row) => {
		const day = row.byDay[at];
		return day?.kind === 'failed' || day?.kind === 'empty'
			? [{ label: row.id, value: dayText(day), swatch: PAINT[day.kind].completionSwatch }] : [];
	})));
	/** Gives the readout a reading of its own, so a quiet day does not read as missing evidence. */
	const tally = $derived([{
		label: 'Shown feeds failing',
		swatch: null,
		values: view.calendar.map((_, at) => view.preview.some((row) => row.byDay[at] !== null) ? failing[at]!.length : null),
		format: (count: number) => `${count} of ${view.preview.length}`
	}]);
	const key = $derived.by(() => {
		const kinds = view.preview.map((row) => row.byDay[shownAt]?.kind ?? 'idle');
		const count = (kind: keyof typeof PAINT) => String(kinds.filter((found) => found === kind).length);
		return [[
			{ label: 'Failed', swatch: PAINT.failed.completionSwatch, value: count('failed') },
			{ label: 'Answered with nothing', swatch: PAINT.empty.completionSwatch, value: count('empty') }
		], [
			{ label: 'Answered with entries', swatch: 'var(--chart-axis)', mark: 'outline' as const, value: count('delivered') },
			{ label: 'Not asked or not recorded', swatch: 'var(--color-rule-strong)', mark: 'dash' as const, value: count('idle') }
		]];
	});

	function pickColumn(at: number) {
		const day = view.calendar[at] ?? null;
		onPick(day === pinned ? null : day);
	}
</script>

<div class="feed-days">
	<DateTileGrid days={view.calendar} {lanes} extraSeries={tally} activityNotes={failing} name="feeds-failed"
		label="Feeds that failed on the most days, by UTC day" chosen={chosenAt} pinned={pinnedAt < 0 ? null : pinnedAt}
		onPick={pickColumn} onHoverDay={(day) => { hovered = day; }} {width} {density} {maxShare}/>
	<CompactChartKey subject="Shown feeds on {longDate(view.calendar[shownAt]!)}" groups={key}/>
</div>

<style>
	.feed-days { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); margin-block: var(--space-3); }
</style>
