<script lang="ts">
	/** Keep a configured panel order, with an optional heading and group anchor. */
	import type { Snippet } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		id,
		title,
		panels,
		children
	}: {
		id: string;
		title: string;
		/** How many panels the config put in this group. Drawn as an attribute so
		 * a check can hold the DOM to what the config declared rather than to
		 * whatever happened to render. */
		panels: number;
		children: Snippet;
	} = $props();
</script>

<section class="panel-group" {id} data-console-group={title ? id : undefined} data-console-group-panels={panels}>
	{#if title !== ''}
		<h2 class="group-title">{title}</h2>
		<a class="group-top" href="#console-top" aria-label="Back to top" title="Back to top" data-console-group-top>
			<Icon id="go-top" size={14} />
		</a>
	{/if}
	<div class="panel-grid">{@render children()}</div>
</section>

<style>
	/* No border, no tint and no card. The panels inside already carry an edge
	   each, and a box around three boxes is the nesting that makes a console
	   read as a form. What separates one group from the next is space and one
	   clear section heading. */
	.panel-group {
		position: relative;
		margin-top: var(--console-group-gap);
	}
	.panel-grid { display: grid; gap: var(--console-panel-gap); min-inline-size: 0; }
	.panel-grid > :global(*) { min-inline-size: 0; }
	.panel-grid :global(.panel-block) { margin-top: 0; }
	@media (min-width: 1400px) {
		.panel-grid { grid-template-columns: repeat(var(--console-columns-wide), minmax(0, 1fr)); }
		.panel-grid > :global(:has([data-panel-verdict='route'])),
		.panel-grid > :global(:has(.panel-block.wide)) { grid-column: 1 / -1; }
	}

	/* A clear step above the panel titles under it, keeping H1 > H2 > H3 > H4.
	   The room at its end is where the back-to-top anchor sits on the same line. */
	.group-title {
		margin: 0 0 var(--space-2);
		padding-bottom: var(--space-2);
		padding-inline-end: var(--space-8);
		border-bottom: 1px solid var(--color-rule);
		font-family: var(--font-display);
		font-size: var(--console-group-title-size);
		line-height: var(--console-group-title-leading);
		font-weight: var(--console-group-title-weight);
		letter-spacing: var(--console-group-title-tracking);
		color: var(--color-text);
	}

	/* Quiet monochrome circular return control on the heading's trailing end. */
	.group-top {
		position: absolute;
		inset-block-start: 0;
		inset-inline-end: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		inline-size: calc(var(--console-group-title-leading) + var(--space-1));
		block-size: calc(var(--console-group-title-leading) + var(--space-1));
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		text-decoration: none;
		transition: border-color var(--dur-fast) var(--ease-standard),
			background var(--dur-fast) var(--ease-standard),
			color var(--dur-fast) var(--ease-standard);
	}

	.group-top:hover {
		border-color: var(--color-rule-strong);
		background: var(--color-surface-raised);
		color: var(--color-text);
	}
	@media (max-width: 1023px) {
		.panel-group:first-of-type { margin-block-start: var(--console-control-gap); }
		.group-title { margin-block-end: var(--console-control-padding-block); padding-block-end: var(--console-control-padding-block); }
	}
</style>
