<script lang="ts">
	/** Render a zero-layout-shift headline numeral with day-over-day movement pill and pin chip. */
	import DeviationIcon from '$lib/charts/flag-deviations/DeviationIcon.svelte';
	import { deviationPaint, type DeviationSide } from '$lib/charts/flag-deviations/draw-mark';
	import { computeDayDelta, type DailySeriesPoint } from '$lib/console/compute-day-delta';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { dayMonth } from '$lib/format';
	import PinChip from '$lib/components/PinChip.svelte';

	let {
		series,
		index,
		polarity = 'no-agreed-direction',
		pinnedDay = null,
		pinnedLabel = null,
		onClearPin,
		formatValue = (value: number) => String(value),
		unit = null,
		formatDelta,
		formatDay = (iso: string) => dayMonth(iso),
		emptyText = '-',
		extraMeta = null,
		flag = null,
		deviation = null,
		caption = null,
		incomparable = null,
		hideDay = false,
		showComparison = true
	}: {
		series: readonly DailySeriesPoint[];
		index: number;
		polarity?: MovementPolarity;
		pinnedDay?: string | null;
		pinnedLabel?: string | null;
		onClearPin?: () => void;
		formatValue?: (value: number) => string;
		/** What the numeral counts or is out of, beside it in small text. */
		unit?: string | null;
		/** Print the absolute change when the displayed unit is clearer than percent. */
		formatDelta?: (change: number) => string;
		formatDay?: (iso: string) => string;
		emptyText?: string;
		/** A further fact about the shown reading, after the comparison. */
		extraMeta?: string | null;
		/** Why the shown reading needs a second look; it outranks the good or bad colour. */
		flag?: string | null;
		/** Where the reading sits against its baseline, coloured by the measure's direction. */
		deviation?: { readonly side: DeviationSide; readonly label: string } | null;
		/** What the numeral counts, printed under it. */
		caption?: string | null;
		/** Why the prior reading cannot be compared; it replaces the movement. */
		incomparable?: string | null;
		/** True where the panel already names the shown reading. */
		hideDay?: boolean;
		/** False when a group already prints the comparison dates. */
		showComparison?: boolean;
	} = $props();

	const delta = $derived(computeDayDelta(series, index, polarity));
	const numeral = $derived(delta.value === null ? emptyText : formatValue(delta.value));
	const override = $derived(delta.value === null || delta.previous === null ? null : incomparable);
	const badgeText = $derived.by(() => {
		if (delta.value === null) return 'No reading';
		if (delta.previousDay === null) return 'Start of window';
		if (delta.previous === null) return 'No prior day';
		if (formatDelta !== undefined) return formatDelta(delta.value - delta.previous);
		if (delta.value === delta.previous) return '0%';
		if (delta.previous === 0) return 'Prior 0';
		if (delta.deltaPct === null) return 'Flat';
		if (delta.deltaPct === 0) return '0%';
		const rounded = Math.round(delta.deltaPct);
		if (rounded === 0) return delta.deltaPct > 0 ? '+<1%' : '-<1%';
		return `${rounded > 0 ? '+' : ''}${rounded}%`;
	});
	const shownBadge = $derived(flag === null ? override ?? badgeText : `${override ?? badgeText} \u00b7 ${flag}`);
	const verdict = $derived(flag !== null ? 'watch' : override !== null ? 'neutral' : delta.verdict);
	const labelOf = (at: number, day: string) => series[at]?.label ?? formatDay(day);
	// The prior value is kept apart so a narrow screen cannot break it inside a unit.
	const comparison = $derived.by(() => {
		if (delta.previousDay === null) return { lead: 'first day in window', prior: null };
		const priorLabel = (delta.previousDay === delta.currentDay ? series[index - 1]?.sameDayLabel : undefined)
			?? labelOf(index - 1, delta.previousDay);
		if (delta.previous === null) return { lead: `vs ${priorLabel} (no reading)`, prior: null };
		return { lead: `vs ${priorLabel}`, prior: override === null ? `(${formatValue(delta.previous)})` : null };
	});
	const currentDayLabel = $derived(hideDay || delta.currentDay === null ? null :
		series[index]?.label ?? `${formatDay(delta.currentDay)} UTC`);
</script>

<div class="headline-metric" class:compact={!showComparison} class:captioned={caption !== null} data-headline-metric
	data-headline-pinned={pinnedDay ?? undefined}>
	<div class="headline-primary">
		<span class="headline-num" data-kpi-value data-headline-value>{numeral}</span>
		{#if unit !== null}{' '}<span class="headline-unit">{unit}</span>{/if}
		<span
			class="delta-badge"
			data-movement-verdict={verdict}
			data-delta-direction={delta.direction}
			data-polarity={polarity}
		>
			{#if override === null && (delta.direction === 'up' || delta.direction === 'down')}
				<span class="delta-arrow {delta.direction}" aria-hidden="true"></span>
			{/if}
			{shownBadge}
		</span>
		{#if deviation !== null}
			{@const paint = deviationPaint(deviation.side, polarity)}
			<span class="delta-badge deviation-badge" data-deviation-badge={deviation.side} style:--deviation-paint={paint}>
				<DeviationIcon side={deviation.side} paint="var(--deviation-paint)" />{deviation.label}
			</span>
		{/if}
	</div>
	{#if caption !== null}<span class="headline-caption">{caption}</span>{/if}
	{#snippet context(shownDay: string | null)}
		<span class="delta-context">
			{#if shownDay !== null}{shownDay} &middot;{' '}{/if}{comparison.lead}{#if comparison.prior !== null}{' '}<span class="delta-prior">{comparison.prior}</span>{/if}{#if extraMeta}{' \u00b7 '}{extraMeta}{/if}
		</span>
	{/snippet}
	{#if showComparison}<div class="headline-meta" data-steady-slot>
		{#if pinnedDay !== null && onClearPin !== undefined}
			<PinChip label={pinnedLabel ?? formatDay(pinnedDay)} onClear={onClearPin} />
			{@render context(delta.currentDay !== pinnedDay ? currentDayLabel : null)}
		{:else}
			{@render context(currentDayLabel)}
		{/if}
	</div>{/if}
</div>

<style>
	/* A panel reserves these rows while it loads, so they are shared. */
	:global(:root) {
		--headline-value-row: 2.15rem;
		--headline-meta-row: 1.35rem;
		--headline-row-gap: 0.2rem;
	}
	.headline-metric {
		display: grid;
		grid-template-rows: var(--headline-value-row) var(--headline-meta-row);
		gap: var(--headline-row-gap);
		min-inline-size: 0;
	}
	.headline-primary {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-inline-size: 0;
		white-space: nowrap;
	}
	.headline-num {
		display: inline-block;
		font-family: var(--font-data);
		font-variant-numeric: tabular-nums;
		font-size: var(--console-value-size, 1.75rem);
		line-height: 1;
		font-weight: 500;
		letter-spacing: -0.025em;
		color: var(--color-text);
		text-box-trim: trim-both;
		text-box-edge: cap alphabetic;
	}
	.headline-unit {
		font-size: var(--console-small-size, var(--text-xs));
		color: var(--color-text-secondary);
		align-self: flex-end;
		margin-block-end: 0.35rem;
	}
	.delta-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.28rem;
		padding: 0.2rem 0.52rem;
		border: 1px solid transparent;
		border-radius: var(--radius-full);
		font-family: var(--font-data);
		font-variant-numeric: tabular-nums;
		font-size: var(--console-small-size, var(--text-xs));
		line-height: 1;
		font-weight: 500;
		white-space: nowrap;
	}
	.delta-badge[data-movement-verdict='good'] {
		color: var(--headline-delta-good, var(--movement-good));
		background: var(--headline-delta-good-bg, color-mix(in srgb, var(--movement-good) 14%, transparent));
		border-color: var(--headline-delta-good-border, transparent);
	}
	.delta-badge[data-movement-verdict='bad'] {
		color: var(--headline-delta-bad, var(--movement-bad));
		background: var(--headline-delta-bad-bg, color-mix(in srgb, var(--movement-bad) 14%, transparent));
		border-color: var(--headline-delta-bad-border, transparent);
	}
	.delta-badge[data-movement-verdict='neutral'] {
		color: var(--color-text-secondary);
		background: var(--console-sub-active-bg, var(--tint-neutral));
	}
	.delta-badge[data-movement-verdict='watch'] {
		color: var(--chart-run-warning);
		background: color-mix(in srgb, var(--chart-run-warning) 16%, transparent);
		border-color: color-mix(in srgb, var(--chart-run-warning) 46%, transparent);
	}
	.deviation-badge {
		color: var(--deviation-paint);
		background: color-mix(in srgb, var(--deviation-paint) 14%, transparent);
		border-color: color-mix(in srgb, var(--deviation-paint) 42%, transparent);
	}
	.headline-caption {
		font-size: var(--text-sm);
		line-height: 1.2;
		color: var(--color-text-secondary);
	}
	.headline-metric.captioned { grid-template-rows: var(--headline-value-row) auto var(--headline-meta-row); }
	.delta-arrow {
		display: inline-block;
		inline-size: 0;
		block-size: 0;
		border-inline: 0.24em solid transparent;
	}
	.delta-arrow.up {
		border-block-end: 0.36em solid currentColor;
	}
	.delta-arrow.down {
		border-block-start: 0.36em solid currentColor;
	}
	.headline-meta {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		min-inline-size: 0;
		white-space: nowrap;
		overflow: hidden;
	}
	.delta-context {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		font-family: var(--font-data);
		font-variant-numeric: tabular-nums;
		font-size: var(--console-small-size, var(--text-xs));
		line-height: 1.2;
		color: var(--color-text-tertiary);
	}
	.delta-prior {
		white-space: nowrap;
	}
	@media (max-width: 639px) {
		.headline-metric { grid-template-rows: minmax(var(--headline-value-row), auto) minmax(var(--headline-meta-row), auto); }
		.headline-metric.captioned { grid-template-rows: minmax(var(--headline-value-row), auto) auto minmax(var(--headline-meta-row), auto); }
		.headline-primary { flex-wrap: wrap; row-gap: var(--space-1); white-space: normal; }
		/* The chip flows inside the text and the first line always has room for it, so pinning adds no line. */
		.headline-meta { display: block; white-space: normal; font-size: var(--console-small-size, var(--text-xs)); line-height: 1.2; }
		.headline-meta::before { content: ''; display: inline-block; block-size: var(--headline-meta-row); vertical-align: middle; }
		.headline-meta :global(.pin-chip) { margin-inline-end: 0.45rem; vertical-align: middle; }
	}
	.headline-metric.compact { grid-template-rows: minmax(var(--headline-value-row), auto); }
	.headline-metric.compact.captioned { grid-template-rows: minmax(var(--headline-value-row), auto) auto; }
</style>
