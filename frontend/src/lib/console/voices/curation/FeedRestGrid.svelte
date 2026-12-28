<script lang="ts">
	/** Keep resting history and next eligibility visible beside one another. */
	import DateTileGrid from '$lib/charts/d3/DateTileGrid.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import { clockUtc, dayMonth } from '$lib/format';
	import type { Row } from '$lib/data/ledger';
	import { slotLabel } from '$lib/console/machine/hardware-slots';
	import { useHardwareSelection } from '$lib/console/machine/hardware-selection.svelte';
	import type { ChartConfig } from '$lib/server/config';

	let { rows, held, days, names, chart }: {
		rows: readonly Row[]; held: readonly [string, Row][]; days: readonly string[];
		names: Readonly<Record<string, string>>; chart: ChartConfig;
	} = $props();
	const slots = $derived(days.map((date) => ({ date, key: date, runId: null })));
	const selected = useHardwareSelection(() => slots, () => true);
	const at = $derived(selected.active ?? 0);
	const label = $derived(slotLabel(slots, at));
	const laneDays = $derived(new Map(rows.flatMap((row) =>
		typeof row.date === 'string' && typeof row.feed_id === 'string' ? [[`${row.feed_id}:${row.date}`, row] as const] : [])));
	const marks = [
		{ label: 'Resting', swatch: 'var(--operation-deferred)', mark: undefined },
		{ label: 'Eligible', swatch: 'var(--chart-axis)', mark: 'outline' },
		{ label: 'Retired', swatch: 'var(--operation-failed)', mark: 'stripe-diagonal' },
		{ label: 'Not recorded', swatch: 'var(--color-rule-strong)', mark: 'dash' }
	] as const;
	const name = (id: string) => names[id] ?? id;
	const feedsByName = $derived(Map.groupBy(held, ([id]) => name(id)));
	const lanes = $derived(held.map(([id]) => ({
		name: (feedsByName.get(name(id))?.length ?? 0) > 1 ? `${name(id)} (${id})` : name(id),
		cells: days.map((day) => {
			const row = laneDays.get(`${id}:${day}`);
			if (row?.availability === 'resting') return { state: 'reported' as const, completionSwatch: marks[0].swatch,
				text: typeof row.rest_until === 'string' ? `Resting until ${dayMonth(row.rest_until.slice(0, 10))}, ${clockUtc(row.rest_until)}` : 'Resting' };
			if (row?.availability === 'eligible') return { state: 'checked' as const, text: 'Eligible' };
			if (row?.availability === 'retired') return { state: 'failed' as const, text: 'Retired' };
			return { state: 'unreported' as const, text: 'Not recorded' };
		})
	})));
	const dates = $derived(held.map(([, row]) => typeof row.rest_until === 'string' ? dayMonth(row.rest_until.slice(0, 10)) : 'Not recorded'));
</script>

<div class="grid-heading"><h4>Resting feeds</h4><span title="Saved next eligible UTC date">Eligible from</span></div>
<DateTileGrid {days} {lanes} name="resting-feeds" label="Resting feeds by UTC day" chosen={at} pinned={selected.held}
	onPick={selected.pin} onClear={selected.clear} onHoverDay={(day) => selected.inspect(day === null ? null : days.indexOf(day))}
	width={chart.width_px} density={chart.tick_density} maxShare={chart.readout_max_share} rowNotes={dates}
	columnLabel={dayMonth} cellHover showReadout={false} />
{#snippet context()}<PinChip label={label} onClear={selected.clear} />{/snippet}
<CompactChartKey subject={`Resting feeds, ${label}`} groups={[marks.map((mark) => ({ ...mark, value: '' }))]}
	context={selected.heldDay === null ? undefined : context} />

<style>
	.grid-heading { display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-2); }
	h4 { margin: 0; }
	span { color: var(--color-text-secondary); font-size: var(--console-small-size); }
</style>
