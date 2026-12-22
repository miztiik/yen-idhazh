<script lang="ts">
	/** Offer a local reread and the ledger queries that fed this panel. */
	import { onDestroy } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import type { PanelControls } from '$lib/console/panel-controls';
	import PanelQueryPopover from '$lib/components/PanelQueryPopover.svelte';

	let { controls, title }: { controls: PanelControls; title: string } = $props();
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
	{#if controls.refresh}
		<button type="button" data-panel-refresh title="Refresh" aria-label="Refresh" aria-disabled={busy}
			onclick={refresh}>
			<Icon id="list-refresh" size={18} />
		</button>
	{/if}
	{#if controls.queries?.length}
		<PanelQueryPopover queries={controls.queries} {title} />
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
	.record-actions :global([data-panel-refresh]),
	.record-actions :global([data-panel-query-toggle]) {
		display: inline-grid;
		place-items: center;
		inline-size: var(--console-control-min-height);
		block-size: var(--console-control-min-height);
		padding: 0;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.record-actions :global(button:hover),
	.record-actions :global(button[aria-expanded='true']) {
		background: var(--color-surface-sunken);
		color: var(--color-text);
	}
	.record-actions :global(button:focus-visible) {
		outline: var(--console-chart-line-width) solid var(--color-focus);
		outline-offset: var(--space-1);
	}
	button[aria-disabled='true'] { cursor: progress; }
	span {
		position: absolute;
		z-index: 1;
		inset-block-start: calc(100% + var(--space-1));
		inset-inline-end: 0;
		inline-size: max-content;
		max-inline-size: calc(100dvw - 2 * var(--gutter) - 2 * var(--console-panel-padding));
		pointer-events: none;
	}
	span.visible {
		padding: var(--space-1) var(--space-2);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-raised);
		color: var(--color-text);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		box-shadow: var(--shadow-md);
	}
	span.unavailable { color: var(--band-low); }
</style>
