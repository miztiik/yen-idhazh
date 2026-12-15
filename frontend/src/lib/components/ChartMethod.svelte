<script lang="ts">
	/** Explain a chart on demand with the shared Lucide information icon. */
	import { onDestroy, type Snippet } from 'svelte';
	import { hoverPosition } from '$lib/charts/readout-hover';
	import Icon from '$lib/icons/Icon.svelte';

	let { label, text = undefined, size = 12, children }: {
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
		const gap = parseFloat(getComputedStyle(panel).paddingInlineStart);
		const { left, top } = hoverPosition({ x: at.right - bounds.width, y: at.bottom }, bounds,
			{ width: document.documentElement.clientWidth, height: window.innerHeight }, gap);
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
		<Icon id="info" {size} />
	{/if}
</button>
<aside bind:this={panel} {id} popover="auto" aria-label={label}
	onpointerenter={() => clearTimeout(dismissal)} onpointerleave={linger}
	ontoggle={(event) => { expanded = event.newState === 'open'; if (!expanded) pinned = false; }}>
	{@render children(hide)}
</aside>
<svelte:window onresize={() => { if (expanded) place(); }} onscroll={() => { if (expanded) hide(); }} />

<style>
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		inline-size: 1.125rem;
		block-size: 1.125rem;
		padding: 0;
		border: 0;
		border-radius: var(--console-control-radius);
		background: transparent;
		color: var(--color-text-tertiary);
		vertical-align: middle;
		line-height: 0;
		cursor: pointer;
	}
	button.text-trigger {
		display: inline;
		inline-size: auto;
		block-size: auto;
		border-radius: 2px;
		font: inherit;
		line-height: inherit;
		color: inherit;
		text-decoration: underline dotted var(--color-rule-strong);
		text-underline-offset: 3px;
		text-decoration-thickness: 1px;
		cursor: help;
	}
	button:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); }
	button:not(.text-trigger):hover, button:not(.text-trigger)[aria-expanded='true'] { color: var(--color-text); background: var(--color-surface-sunken); }
	button.text-trigger:hover, button.text-trigger[aria-expanded='true'] { color: var(--color-text); text-decoration-color: var(--color-text); }
	aside {
		position: fixed;
		inset: auto;
		margin: 0;
		inline-size: max-content;
		max-inline-size: min(var(--zone-aside), calc(100dvw - 2 * var(--console-panel-gap)));
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface-raised);
		color: var(--color-text);
		box-shadow: var(--shadow-md);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	aside :global(p) { margin: 0; }
	aside :global(p + p) { margin-block-start: var(--space-2); }
</style>
