<script lang="ts" generics="T extends string | number">
	/** A row of choice tiles: every choice on the page at once, one of them picked, or none while
	 * the caller has no value to give.
	 *
	 * Radio buttons rather than a menu, so a reader compares the choices without
	 * opening anything. The whole tile is the target, not the dot inside it, and
	 * it keeps the 2.75rem touch floor both ways. Pills are the compact form for
	 * a panel's own filter row, the size of the panel's header buttons. A caller
	 * that passes an array of picks gets checkboxes, each turned on and off on
	 * its own.
	 *
	 * A tile shows a short word and says a whole one: `14D` to the eye and
	 * `14 days` to a screen reader. The shown word is hidden from the reader and
	 * the spoken one from the eye, so the tile is never heard as "14D days".
	 *
	 * With nothing picked, the first radio is the group's one Tab stop, from either
	 * side, as the picked tile is once there is one.
	 *
	 * The group's name belongs to the caller, who draws the fieldset and its
	 * legend around these tiles and decides whether the legend is seen.
	 */
	import Icon from '$lib/icons/Icon.svelte';
	import type { IconId } from '$lib/icons/generated';

	let {
		name,
		items,
		selected,
		disabled = false,
		tileAttribute,
		pill = false,
		onChange
	}: {
		/** The group's name, shared by every input in it. */
		name: string;
		/** `figure` is a number printed in bold after the shown word. */
		items: readonly { value: T; shown: string; spoken: string; figure?: string; icon?: IconId; swatch?: string | null }[];
		/** The picked value, null for none, or every picked value. */
		selected: T | readonly T[] | null;
		disabled?: boolean;
		/** The data attribute each tile carries its value in, so a page and a test
		 * find one tile by what it means rather than by where it stands. */
		tileAttribute: `data-${string}`;
		pill?: boolean;
		onChange: (value: T) => void;
	} = $props();

	const many = $derived(Array.isArray(selected));
	const isSelected = (value: T) => Array.isArray(selected) ? selected.includes(value) : value === selected;
</script>

<div class="choice-tiles" data-pill={pill || undefined}>
	{#each items as item, index (item.value)}
		<label
			class="choice-tile"
			{...{ [tileAttribute]: item.value }}
			data-selected={isSelected(item.value)}
		>
			<input
				class="choice-input"
				type={many ? 'checkbox' : 'radio'}
				{name}
				value={item.value}
				checked={isSelected(item.value)}
				tabindex={selected === null && index > 0 ? -1 : undefined}
				{disabled}
				onchange={(event) => {
					onChange(item.value);
					// A refused toggle leaves the box flipped, and an unchanged `checked` is never rewritten.
					if (many) event.currentTarget.checked = isSelected(item.value);
				}}
			/>
			{#if item.icon === 'shape-series'}<Icon id="shape-series" />{/if}
			{#if item.icon === 'shape-ranked'}<Icon id="shape-ranked" />{/if}
			{#if item.icon === 'shape-scatter'}<Icon id="shape-scatter" />{/if}
			{#if item.icon === 'shape-distribution'}<Icon id="shape-distribution" />{/if}
			{#if item.icon === 'shape-side-by-side'}<Icon id="shape-side-by-side" />{/if}
			{#if item.icon === 'shape-days'}<Icon id="shape-days" />{/if}
			{#if item.icon === 'shape-flow'}<Icon id="shape-flow" />{/if}
			{#if item.swatch}<span class="choice-swatch" aria-hidden="true" style:background={item.swatch}></span>{/if}
			<span class="choice-word" data-shown={item.shown}>
				<span class="choice-shown" aria-hidden="true">{item.shown}</span>
			</span>
			{#if item.figure}<span class="choice-figure" aria-hidden="true">{item.figure}</span>{/if}
			<span class="sr-only">{item.spoken}</span>
		</label>
	{/each}
</div>

<style>
	.choice-tiles {
		display: flex;
		flex-wrap: wrap;
		gap: var(--console-control-gap, var(--space-1));
	}

	/* The side padding is the small step, so a three-character word still fits
	   inside the 2.75rem floor: the content box is 34px wide, and a word of three
	   characters at the tile's size and weight 600 measured 25.6px in Segoe UI on
	   2026-10-02. */
	.choice-tile {
		position: relative;
		display: flex;
		min-block-size: var(--console-control-min-height, 2.75rem);
		min-inline-size: var(--console-control-min-height, 2.75rem);
		align-items: center;
		justify-content: center;
		padding: var(--console-control-padding-block, var(--space-1)) var(--console-control-padding-inline, var(--space-1));
		border: 1px solid var(--color-rule);
		border-radius: var(--console-control-radius, var(--radius-md));
		background: var(--color-surface);
		text-align: center;
		cursor: pointer;
	}

	.choice-tiles[data-pill] .choice-tile {
		flex-wrap: wrap;
		justify-content: flex-start;
		text-align: start;
		gap: var(--space-1);
		min-block-size: var(--console-panel-action, 1.875rem);
		min-inline-size: 0;
		padding: 0.2rem 0.54rem;
		border-radius: var(--radius-full);
		background: var(--color-surface-sunken);
	}

	@media (max-width: 639px) {
		.choice-tiles[data-pill] .choice-tile {
			min-block-size: var(--console-panel-action-phone, 2rem);
		}
	}

	/* Border, tint and weight: the picked tile says so three ways, and none of
	   them is the tint alone. */
	.choice-tile[data-selected='true'],
	.choice-tiles[data-pill] .choice-tile[data-selected='true'] {
		border-color: var(--color-accent);
		background: var(--console-selected, var(--tint-accent));
	}

	.choice-swatch {
		flex: none;
		inline-size: 0.5rem;
		aspect-ratio: 1;
		border-radius: var(--radius-full);
	}

	.choice-tile:has(.choice-input:disabled) {
		cursor: default;
		opacity: 0.55;
	}

	/* The ring is on the tile, because the input itself is a 1px square. */
	.choice-tile:has(.choice-input:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}

	.choice-input {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip-path: inset(50%);
	}

	.choice-word {
		display: grid;
		place-items: center start;
		font-size: var(--console-control-size, var(--text-sm));
		line-height: var(--console-control-leading, var(--leading-sm));
		letter-spacing: var(--console-control-tracking, normal);
		font-variant-numeric: tabular-nums;
		color: var(--color-text);
		white-space: nowrap;
	}

	/* The hidden weight-600 copy sizes the cell, and the shown word starts where that copy starts,
	   so a word that changes weight never moves its start: centred, it moved by half the
	   difference, which a wide system face makes a shift the browser reports. */
	.choice-word::before,
	.choice-word > span {
		grid-area: 1 / 1;
	}

	.choice-word::before {
		content: attr(data-shown);
		visibility: hidden;
		font-weight: var(--console-panel-title-weight, 600);
	}

	.choice-shown {
		font-weight: var(--console-control-weight, 400);
	}

	.choice-tile[data-selected='true'] .choice-shown {
		font-weight: var(--console-panel-title-weight, 600);
	}

	.choice-figure {
		font-size: var(--console-control-size, var(--text-sm));
		font-weight: var(--console-panel-title-weight, 600);
		font-variant-numeric: tabular-nums;
		color: var(--color-text);
		white-space: nowrap;
	}
</style>
