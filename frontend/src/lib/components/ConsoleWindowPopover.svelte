<script lang="ts">
	/** Present the five-preset StoneGroove window selector in a compact popover below the mobile top bar. */
	import { onDestroy, tick } from 'svelte';
	import { plural } from '$lib/format';
	import WindowControl from './WindowControl.svelte';

	const CLOSE_AFTER_SELECT_MS = 180;

	let {
		open,
		days,
		presets,
		busy = false,
		ready = false,
		onSelect,
		onClose
	}: {
		open: boolean;
		days: number;
		presets: readonly number[];
		busy?: boolean;
		ready?: boolean;
		onSelect: (days: number) => void;
		onClose: (options?: { restoreFocus?: boolean }) => void;
	} = $props();

	let popoverEl = $state<HTMLElement | null>(null);
	let closeTimer: ReturnType<typeof setTimeout> | null = null;

	function clearCloseTimer() {
		if (closeTimer !== null) {
			clearTimeout(closeTimer);
			closeTimer = null;
		}
	}

	onDestroy(clearCloseTimer);

	$effect(() => {
		if (!open) {
			clearCloseTimer();
			return;
		}
		void tick().then(() => {
			const checked = popoverEl?.querySelector<HTMLInputElement>('input[type="radio"]:checked');
			const first = popoverEl?.querySelector<HTMLInputElement>('input[type="radio"]');
			(checked ?? first)?.focus();
		});
	});

	function handleSelect(nextDays: number) {
		onSelect(nextDays);
		clearCloseTimer();
		const reduced =
			typeof window !== 'undefined' &&
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (reduced) {
			onClose({ restoreFocus: true });
			return;
		}
		closeTimer = setTimeout(() => {
			closeTimer = null;
			onClose({ restoreFocus: true });
		}, CLOSE_AFTER_SELECT_MS);
	}

	function handleKeydown(event: KeyboardEvent) {
		if (!open) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			clearCloseTimer();
			onClose({ restoreFocus: true });
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="popover-backdrop"
		data-window-popover-backdrop
		aria-hidden="true"
		onclick={() => {
			clearCloseTimer();
			onClose({ restoreFocus: true });
		}}
	></div>
	<div
		id="console-window-popover"
		class="window-popover"
		role="dialog"
		aria-label="Time window"
		data-mobile-window-popover
		bind:this={popoverEl}
	>
		<div class="popover-head">
			<span class="popover-title">Time window</span>
			<span class="popover-meta tabular-nums" data-popover-window-line>{plural(days, 'day', 'days')} (UTC)</span>
		</div>
		<WindowControl
			{days}
			{presets}
			{busy}
			{ready}
			onChange={handleSelect}
			compact
			fullWidth
			size="comfortable"
			inputName="console-window-mobile"
		/>
	</div>
{/if}

<style>
	.popover-backdrop {
		position: fixed;
		inset: 0;
		z-index: 44;
		background: transparent;
	}

	.window-popover {
		position: fixed;
		inset-block-start: calc(var(--console-toolbar-height, 48px) + 6px);
		inset-inline: var(--gutter);
		z-index: 45;
		display: grid;
		gap: 0.55rem;
		padding: 0.7rem 0.75rem 0.75rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-panel-radius);
		background: var(--color-surface);
		box-shadow: var(--shadow-lg);
	}

	.popover-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.popover-title {
		font-size: var(--console-control-size);
		line-height: var(--console-control-leading);
		font-weight: 500;
		color: var(--color-text);
	}

	.popover-meta {
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		color: var(--color-text-tertiary);
		white-space: nowrap;
	}
</style>
