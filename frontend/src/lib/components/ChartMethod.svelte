<script lang="ts">
	/** Explain a chart on demand with the same information mark as Gardener. */
	import { onDestroy, type Snippet } from 'svelte';
	import { hoverPosition } from '$lib/charts/readout-hover';

	let { label, children }: { label: string; children: Snippet<[() => void]> } = $props();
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

<button type="button" bind:this={button} aria-label={label} aria-controls={id} aria-expanded={expanded}
	onpointerenter={(event) => { if (event.pointerType !== 'touch') show(); }} onpointerleave={linger}
	onclick={() => { if (pinned) hide(); else { pinned = true; show(); } }}>
	<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
		<circle cx="8" cy="8" r="7" />
		<path d="M8 7v5m0-8v1" />
	</svg>
</button>
<aside bind:this={panel} {id} popover="auto" aria-label={label}
	onpointerenter={() => clearTimeout(dismissal)} onpointerleave={linger}
	ontoggle={(event) => { expanded = event.newState === 'open'; if (!expanded) pinned = false; }}>
	{@render children(hide)}
</aside>
<svelte:window onresize={() => { if (expanded) place(); }} onscroll={() => { if (expanded) hide(); }} />

<style>
	button { display: grid; place-items: center; inline-size: var(--space-5); block-size: var(--space-5); border-radius: var(--console-control-radius); color: var(--color-text-secondary); cursor: pointer; }
	button:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); }
	button:hover, button[aria-expanded='true'] { color: var(--color-text); background: var(--color-surface-sunken); }
	svg { inline-size: var(--space-3); block-size: var(--space-3); }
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
