<script lang="ts">
	/** Offer the ledger queries that fed this panel, then a local reread. */
	import { onDestroy } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import type { PanelControls } from '$lib/console/panel-controls';

	let { controls, title }: { controls: PanelControls; title: string } = $props();
	// A false build flag drops the query popover from the site.
	const loadQueryPopover = __SHOW_PANEL_QUERY__
		? () => import('$lib/components/PanelQueryPopover.svelte').then(
				(module) => module.default,
				(error: unknown) => {
					console.warn('[console] The query panel could not be loaded.', error);
					return null;
				}
			)
		: null;
	let busy = $state(false);
	let status = $state('');
	let unavailable = $state(false);
	let dismiss: ReturnType<typeof setTimeout> | undefined;
	let mounted = true;
	const failedRefresh = 'Could not refresh. Previous readings are unchanged.';

	onDestroy(() => { mounted = false; clearTimeout(dismiss); });
	async function refresh() {
		if (busy || controls.refresh === undefined) return;
		clearTimeout(dismiss);
		busy = true;
		unavailable = false;
		status = 'Refreshing...';
		try {
			const result = await controls.refresh();
			if (!mounted) return;
			unavailable = result === 'unavailable';
			status = result === 'refreshed' ? 'Refreshed'
				: result === 'unchanged' ? 'No new data'
				: result === 'unavailable' ? failedRefresh : '';
		} catch (error) {
			console.warn('[console] Panel refresh failed.', title, error);
			if (!mounted) return;
			unavailable = true;
			status = failedRefresh;
		} finally {
			if (mounted) {
				busy = false;
				dismiss = setTimeout(() => { status = ''; }, __EXPLORER_CONFIG__.notice_ms);
			}
		}
	}
</script>

<div class="record-actions" data-panel-controls>
	{#if loadQueryPopover && controls.queries?.length}
		{#await loadQueryPopover()}
			<span class="action-slot" aria-hidden="true"></span>
		{:then Popover}
			{#if Popover}<Popover queries={controls.queries} {title} />{/if}
		{/await}
	{/if}
	{#if controls.refresh}
		<button type="button" data-panel-refresh title="Refresh" aria-label="Refresh" aria-disabled={busy}
			onclick={refresh}>
			<Icon id="panel-refresh" size={14} />
		</button>
	{/if}
	<span role="status" class:visible={status !== ''} class:unavailable data-panel-refresh-status>{status}</span>
</div>

<style>
	.record-actions {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: var(--console-control-gap);
	}
	.record-actions [data-panel-refresh],
	.record-actions :global([data-panel-query-toggle]),
	.action-slot {
		flex: none;
		inline-size: var(--console-panel-action);
		block-size: var(--console-panel-action);
	}
	.record-actions [data-panel-refresh],
	.record-actions :global([data-panel-query-toggle]) {
		display: inline-grid;
		place-items: center;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.record-actions [data-panel-refresh]:hover,
	.record-actions :global([data-panel-query-toggle]:hover) {
		border-color: var(--color-rule-strong);
		background: var(--color-surface-sunken);
		color: var(--color-text);
	}
	.record-actions :global([data-panel-query-toggle][aria-expanded='true']) {
		border-color: var(--color-accent);
		background: var(--color-surface-sunken);
		color: var(--color-accent-strong);
	}
	.record-actions [data-panel-refresh]:focus-visible,
	.record-actions :global([data-panel-query-toggle]:focus-visible) {
		outline: var(--console-chart-line-width) solid var(--color-focus);
		outline-offset: var(--space-1);
	}
	.record-actions [data-panel-refresh] { position: relative; }
	.record-actions [data-panel-refresh][aria-disabled='true'] { cursor: progress; }
	/* While a refresh runs, a beam circles the button's outline. The ring is the border box minus the content box,
	   which the browser smooths on both edges; a radial mask's hard stop would leave it jagged. */
	.record-actions [data-panel-refresh][aria-disabled='true']::after {
		content: '';
		position: absolute;
		inset: -1px;
		padding: 2px;
		border-radius: inherit;
		background: var(--gradient-wordmark);
		-webkit-mask: conic-gradient(transparent, #000), linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
		mask: conic-gradient(transparent, #000), linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
		-webkit-mask-composite: source-in, xor, source-over;
		mask-composite: intersect, exclude, add;
		animation: refresh-orbit 1.35s linear infinite;
	}
	@keyframes refresh-orbit {
		to { transform: rotate(1turn); }
	}
	@media (prefers-reduced-motion: reduce) {
		.record-actions [data-panel-refresh][aria-disabled='true']::after {
			-webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
			mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
			-webkit-mask-composite: xor;
			mask-composite: exclude;
			opacity: 0.65;
			animation: none;
		}
	}
	@media (max-width: 639px) {
		.record-actions [data-panel-refresh],
		.record-actions :global([data-panel-query-toggle]),
		.action-slot {
			inline-size: var(--console-panel-action-phone);
			block-size: var(--console-panel-action-phone);
		}
	}
	[role='status'] {
		position: absolute;
		z-index: 1;
		inset-block-start: calc(100% + var(--space-1));
		inset-inline-end: 0;
		inline-size: max-content;
		max-inline-size: calc(100dvw - 2 * var(--gutter) - 2 * var(--console-panel-padding));
		pointer-events: none;
	}
	[role='status'].visible {
		padding: var(--space-1) var(--space-2);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-raised);
		color: var(--color-text);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		box-shadow: var(--shadow-md);
	}
	[role='status'].unavailable { color: var(--band-low); }
</style>
