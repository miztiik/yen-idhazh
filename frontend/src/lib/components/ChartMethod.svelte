<script lang="ts">
	/** Explain a chart on demand with a compact circled information mark. */
	import { onDestroy, type Snippet } from 'svelte';
	import { hoverPosition } from '$lib/charts/readout-hover';

	let { label, text = undefined, size = 11, children }: {
		label: string;
		text?: string;
		size?: number;
		children: Snippet<[() => void]>;
	} = $props();
	const id = $props.id();
	let button: HTMLButtonElement;
	let panel: HTMLElement;
	let expanded = $state(false);
	let pinned = false;
	let dismissal: ReturnType<typeof setTimeout>;

	function place() {
		const at = button.getBoundingClientRect();
		const bounds = panel.getBoundingClientRect();
		const vw = document.documentElement.clientWidth;
		const vh = window.innerHeight;
		if (text !== undefined) {
			const pad = 8;
			const left = Math.max(pad, Math.min(at.left, vw - bounds.width - pad));
			const below = at.bottom + 6;
			const above = at.top - bounds.height - 6;
			const top = Math.max(pad, below + bounds.height <= vh - pad ? below : above);
			panel.style.left = `${left}px`;
			panel.style.top = `${top}px`;
			return;
		}
		const gap = parseFloat(getComputedStyle(panel).paddingInlineStart);
		const { left, top } = hoverPosition({ x: at.right - bounds.width, y: at.bottom }, bounds,
			{ width: vw, height: vh }, gap);
		panel.style.left = `${left}px`;
		panel.style.top = `${top}px`;
	}
	function show() {
		clearTimeout(dismissal);
		if (!panel.matches(':popover-open')) panel.showPopover();
		place();
	}
	function hide() {
		clearTimeout(dismissal);
		if (panel.matches(':popover-open')) panel.hidePopover();
		pinned = false;
	}
	function linger() {
		if (pinned) return;
		clearTimeout(dismissal);
		const ms = parseFloat(getComputedStyle(button).getPropertyValue('--dur-base'));
		dismissal = setTimeout(hide, ms);
	}
	onDestroy(() => { clearTimeout(dismissal); });
</script>

<button
	type="button"
	class:text-trigger={text !== undefined}
	bind:this={button}
	aria-label={label}
	aria-controls={id}
	aria-expanded={expanded}
	data-chart-method
	onpointerenter={(event) => { if (event.pointerType !== 'touch') show(); }}
	onpointerleave={linger}
	onclick={(event) => { event.stopPropagation(); if (pinned) hide(); else { pinned = true; show(); } }}
>
	{#if text !== undefined}
		{text}
	{:else}
		<span class="info-mark" style:font-size={`${size}px`} aria-hidden="true">i</span>
	{/if}
</button>
<aside bind:this={panel} {id} popover="auto" aria-label={label}
	onpointerenter={() => clearTimeout(dismissal)} onpointerleave={linger}
	ontoggle={(event) => { expanded = event.newState === 'open'; if (!expanded) pinned = false; }}>
	{@render children(hide)}
</aside>
<svelte:window onresize={() => { if (expanded) place(); }} onscroll={() => { if (expanded) hide(); }} />

<style>
	button[data-chart-method] {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		inline-size: 1.0625rem;
		block-size: 1.0625rem;
		padding: 0;
		border: 1px solid var(--color-text-tertiary);
		border-radius: 50%;
		background: transparent;
		color: var(--color-text-secondary);
		position: relative;
		vertical-align: middle;
		line-height: 1;
		cursor: help;
	}
	button[data-chart-method].text-trigger {
		display: inline-flex;
		align-items: center;
		inline-size: auto;
		block-size: auto;
		border: 0;
		border-radius: 2px;
		font: inherit;
		line-height: 1.2;
		color: inherit;
		text-decoration: underline dotted var(--color-rule-strong);
		text-underline-offset: 3px;
		text-decoration-thickness: 1px;
		cursor: help;
	}
	button[data-chart-method]:not(.text-trigger)::before {
		content: '';
		position: absolute;
		inset: -0.3125rem;
		border-radius: 50%;
	}
	button[data-chart-method]:not(.text-trigger)::after {
		content: '';
		position: absolute;
		inset: -1px;
		border-radius: inherit;
		background: var(--gradient-wordmark);
		-webkit-mask-image: radial-gradient(
			farthest-side,
			transparent calc(100% - 1px),
			#000 calc(100% - 1px)
		);
		mask-image: radial-gradient(
			farthest-side,
			transparent calc(100% - 1px),
			#000 calc(100% - 1px)
		);
		opacity: 0;
		pointer-events: none;
	}
	.info-mark {
		font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
		font-style: italic;
		font-weight: 600;
		line-height: 1;
	}
	button[data-chart-method]:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); }
	button[data-chart-method]:not(.text-trigger):focus-visible,
	button[data-chart-method]:not(.text-trigger):hover,
	button[data-chart-method]:not(.text-trigger)[aria-expanded='true'] {
		border-color: transparent;
	}
	button[data-chart-method]:not(.text-trigger):focus-visible::after,
	button[data-chart-method]:not(.text-trigger):hover::after,
	button[data-chart-method]:not(.text-trigger)[aria-expanded='true']::after {
		opacity: 1;
	}
	button[data-chart-method]:not(.text-trigger):focus-visible .info-mark,
	button[data-chart-method]:not(.text-trigger):hover .info-mark,
	button[data-chart-method]:not(.text-trigger)[aria-expanded='true'] .info-mark {
		background: var(--gradient-wordmark);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	button[data-chart-method].text-trigger:hover,
	button[data-chart-method].text-trigger[aria-expanded='true'] { color: var(--color-text); text-decoration-color: var(--color-text); }
	@media (pointer: coarse) {
		button[data-chart-method]:not(.text-trigger)::before { inset: -0.5625rem; }
	}
	aside {
		position: fixed;
		inset: auto;
		margin: 0;
		inline-size: max-content;
		max-inline-size: min(20rem, calc(100dvw - 2 * var(--console-panel-gap)));
		padding: 9px 12px;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-panel-radius);
		background: var(--color-surface-raised);
		color: var(--color-text);
		box-shadow: var(--shadow-md);
		font-size: var(--console-small-size);
		line-height: 1.45;
		font-weight: 400;
		white-space: normal;
		overflow-wrap: break-word;
		overflow: visible;
		text-align: start;
	}
	aside :global(strong) {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-block-end: 3px;
		font-weight: 600;
		color: var(--color-text);
	}
	aside :global(p) {
		margin: 0;
		color: var(--color-text-secondary);
		white-space: normal;
	}
	aside :global(p + p) { margin-block-start: var(--space-2); }
</style>
