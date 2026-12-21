<script lang="ts">
	/** Draws a `partsOfOne` geometry: each row one track, its parts laid along it in a fixed order.
	 *
	 * Markup, not paths: a part is a length along a track, and a length is what
	 * CSS draws best. Stacked parts sit end to end; overlapping parts are
	 * brackets that each start at the origin, one above the next, so none
	 * hides another and no row claims a total the parts do not make. The key
	 * names every part in order, because a hue is never the only thing that
	 * says which part is which.
	 */
	import EmptyState from './EmptyState.svelte';
	import type { EmptyDrawing } from './empty';
	import type { PartsGeometry } from './partsOfOne';
	import { factsOf, markReadout, recordsOf, type ReadoutFacts } from '$lib/charts/readout';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { percentOf } from '$lib/charts/rank';
	import type { Snippet } from 'svelte';

	let {
		geometry,
		empty,
		name,
		label,
		width,
		height,
		readout = null,
		readoutMaxShare = 1,
		separateSegments = false,
		showTotal = true,
		activeIndex = null,
		restingIndex = 0,
		hint = 'Point at a row to read it. Up and Down step through the rows, Escape returns to the active date.',
		rowTotal,
		rowNote
	}: {
		geometry: PartsGeometry | null;
		empty: EmptyDrawing | null;
		name: string;
		label: string;
		width: number;
		height: number;
		readout?: readonly ReadoutFacts[] | null;
		readoutMaxShare?: number;
		separateSegments?: boolean;
		showTotal?: boolean;
		activeIndex?: number | null;
		restingIndex?: number;
		hint?: string;
		rowTotal?: Snippet<[number]>;
		rowNote?: Snippet<[number]>;
	} = $props();
	let selected = $state<number | null>(null);
	const records = $derived(recordsOf(readout ?? (geometry?.rows ?? []).map((row) => factsOf(
		row.label, row.segments.map((segment) => ({
			label: segment.label, value: segment.value, format: String, swatch: `var(${segment.token})`
		})), 'No part was measured.'
	))));
	const shownIndex = $derived.by(() => {
		if (records.length === 0) return 0;
		const raw = selected ?? activeIndex ?? restingIndex;
		return Math.min(records.length - 1, Math.max(0, raw));
	});
</script>

{#if geometry === null}
	{#if empty}<EmptyState drawing={empty} {height} {width} {name} {label} />{/if}
{:else}
	<div
		class="parts"
		data-chart-type="partsOfOne"
		data-chart-name={name}
		data-parts-overlapping={geometry.overlapping ? 'yes' : 'no'}
		data-readout-records={readout === null ? undefined : records.length}
		data-readout-none={readout === null ? 'This kept parts chart keeps its key without a separate reading strip; agreed with Susan' : undefined}
	>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<ol class="parts-rows" aria-label={label} tabindex={readout === null ? undefined : 0} onpointerleave={() => (selected = null)} use:markReadout={{ count: records.length, walk: 'list', hover: { name, readout: records }, onSelect: (index) => selected = index }}>
			{#each geometry.rows as row, index (row.label)}
				<li class="parts-row" class:active={readout !== null && index === shownIndex} data-readout-at={index} data-parts-row-active={readout !== null && index === shownIndex ? 'true' : undefined}>
					<span class="parts-name">{row.label}</span>
					<span
						class="parts-track"
						class:overlapping={geometry.overlapping}
						class:separated={separateSegments}
						class:empty-track={row.total === 0 && rowTotal !== undefined}
					>
						<span class="parts-fills" class:overlapping={geometry.overlapping}
							class:chart-bar-stack={!geometry.overlapping}
							style:--chart-filled-width={percentOf((row.total ?? geometry.max) / geometry.max)}>
						{#each row.segments.filter((segment) => segment.value > 0) as segment (segment.label)}
							<span
								class="parts-segment"
								class:chart-bar={geometry.overlapping}
								class:emphasized={segment.emphasized}
								aria-label={`${segment.label}: ${segment.value}`}
								style="inset-inline-start: {segment.start}; inline-size: {segment.size}; background: var({segment.token})"
							></span>
						{/each}
						</span>
					</span>
					{#if rowTotal}<span class="parts-total">{@render rowTotal(index)}</span>
					{:else if showTotal && row.total !== null}<span class="parts-total">{row.total}</span>{/if}
					{#if rowNote}<div class="parts-context">{@render rowNote(index)}</div>{/if}
				</li>
			{/each}
		</ol>
		{#if readout !== null}
			<ChartReadout readout={records[shownIndex] ?? null} {name} maxShare={readoutMaxShare} resting={selected === null && activeIndex === null} {hint} />
		{:else}
			<ul class="parts-key" aria-label="{label} - the parts, in order">
				{#each geometry.key as part (part.label)}
					<li><span class="swatch" style="background: var({part.token})"></span>{part.label}</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}

<style>
	.parts {
		container-type: inline-size;
		display: grid;
		gap: var(--space-3);
	}

	.parts-key {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-xs);
		color: var(--color-text-secondary);
	}

	.parts-key li {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}

	.swatch {
		inline-size: var(--space-3);
		block-size: var(--space-3);
		border-radius: var(--radius-sm);
	}

	.parts-rows {
		display: grid;
		grid-template-columns: minmax(8.5rem, auto) minmax(0, 1fr) auto;
		column-gap: var(--space-3);
		row-gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.parts-row {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: subgrid;
		align-items: center;
		row-gap: var(--space-1);
		font-size: var(--text-sm);
	}

	.parts-name {
		min-inline-size: 0;
		overflow-wrap: break-word;
		color: var(--color-text-secondary);
	}

	.parts-row.active .parts-name {
		color: var(--color-text);
		font-weight: 500;
	}

	.parts-row.active .parts-total {
		color: var(--color-text);
		font-weight: 500;
	}

	.parts-context {
		grid-column: 1 / -1;
		color: var(--color-text-secondary);
	}

	.parts-track {
		position: relative;
		min-inline-size: 0;
		block-size: var(--space-4);
		background: var(--chart-grid);
		border-radius: var(--radius-sm);
	}
	.parts-track.empty-track { background: transparent; }

	.parts-segment {
		position: absolute;
		inset-block: 0;
	}

	.parts-fills { position: absolute; inset: 0; }
	.parts-fills.overlapping { display: contents; }

	.parts-track.separated .parts-segment {
		border-inline-end: 1px solid var(--color-surface);
	}

	.parts-segment.emphasized {
		outline: 2px dashed var(--color-text);
		outline-offset: -2px;
	}

	/* A bracket each, stacked one lane apart, so a short part is never under a
	   long one. */
	.parts-track.overlapping {
		block-size: auto;
		min-block-size: var(--space-4);
		display: grid;
		gap: 1px;
	}

	.parts-track.overlapping .parts-segment {
		position: relative;
		inset-block: auto;
		block-size: var(--space-1);
	}

	.parts-total {
		text-align: end;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
		color: var(--color-text-secondary);
	}

	@container (max-width: 28rem) {
		.parts-rows {
			grid-template-columns: minmax(0, 1fr) auto;
			column-gap: var(--space-2);
			row-gap: var(--space-3);
		}

		.parts-row {
			grid-template-columns: minmax(0, 1fr) auto;
		}

		.parts-track {
			grid-column: 1 / -1;
			order: 2;
		}

		.parts-context {
			order: 3;
		}
	}
</style>
