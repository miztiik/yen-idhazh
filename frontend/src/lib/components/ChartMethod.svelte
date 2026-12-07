<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

	let { label, children }: { label: string; children: Snippet<[() => void]> } = $props();
	const id = $props.id();
	const revealDelay = 180;
	const dismissDelay = 240;
	let trigger: HTMLButtonElement;
	let help: HTMLElement;
	let native = $state(false);
	let expanded = $state(false);
	let pinned = false;
	let timer: ReturnType<typeof setTimeout>;

	function isExpanded() {
		return native ? help.matches(':popover-open') : expanded;
	}

	function place() {
		if (!isExpanded()) return;
		const root = document.documentElement;
		const anchor = trigger.getBoundingClientRect();
		const gap = parseFloat(getComputedStyle(help).paddingBlockStart);
		const { width, height } = help.getBoundingClientRect();
		const below = anchor.bottom + gap;
		const top = below + height <= root.clientHeight - gap ? below : anchor.top - height - gap;
		help.style.left = `${Math.max(gap, Math.min(anchor.right - width, root.clientWidth - width - gap))}px`;
		help.style.top = `${Math.max(gap, top)}px`;
	}

	function show() {
		clearTimeout(timer);
		if (native && !isExpanded()) {
			// Older DOM typings omit the options argument. The source makes the
			// trigger part of native light-dismiss and focus restoration.
			const options: { source: HTMLElement } = { source: trigger };
			(help.showPopover as (options: { source: HTMLElement }) => void)(options);
		} else if (!native) {
			help.hidden = false;
		}
		expanded = true;
		place();
	}

	function close() {
		clearTimeout(timer);
		if (native && isExpanded()) help.hidePopover();
		else if (!native) help.hidden = true;
		pinned = expanded = false;
	}

	function toggle() {
		if (isExpanded() && pinned) close();
		else { pinned = true; show(); }
	}

	function preview(event: PointerEvent) {
		if ((event.pointerType !== 'mouse' && event.pointerType !== 'pen') || event.buttons) return;
		clearTimeout(timer);
		if (!isExpanded()) timer = setTimeout(show, revealDelay);
	}

	function leave() {
		clearTimeout(timer);
		if (!pinned && !help.contains(document.activeElement)) timer = setTimeout(close, dismissDelay);
	}

	onMount(() => {
		native = typeof help.showPopover === 'function';
		function outside(event: PointerEvent) {
			const target = event.target as Node;
			if (help.contains(target) || trigger.contains(target)) return;
			clearTimeout(timer);
			if (!native && isExpanded()) close();
		}
		function escape(event: KeyboardEvent) {
			if (event.key !== 'Escape') return;
			clearTimeout(timer);
			if (native || !isExpanded()) return;
			const restore = help.contains(document.activeElement);
			close();
			if (restore) trigger.focus({ preventScroll: true });
		}
		function scroll(event: Event) {
			if (help.contains(event.target as Node)) return;
			clearTimeout(timer);
			if (pinned) place();
			else if (isExpanded()) close();
		}
		document.addEventListener('pointerdown', outside);
		document.addEventListener('keydown', escape);
		window.addEventListener('scroll', scroll, true);
		window.addEventListener('resize', place);
		return () => {
			clearTimeout(timer);
			document.removeEventListener('pointerdown', outside);
			document.removeEventListener('keydown', escape);
			window.removeEventListener('scroll', scroll, true);
			window.removeEventListener('resize', place);
		};
	});
</script>

<button type="button" bind:this={trigger} class="info-button" aria-label={label} aria-controls={id}
	aria-expanded={expanded} popovertarget={native ? id : undefined} onclick={(event) => { event.preventDefault(); toggle(); }}
	onpointerenter={preview} onpointerleave={leave}>
	<!-- The Hardware preview's circled i. -->
	<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true" focusable="false">
		<circle cx="8" cy="8" r="7" />
		<path d="M8 7v5m0-8v1" />
	</svg>
</button>
<!-- svelte-ignore a11y_no_noninteractive_tabindex (The named region scrolls with the keyboard when the method exceeds the viewport.) -->
<div bind:this={help} {id} class="method-help" class:fallback={!native}
	popover={native ? 'auto' : undefined} hidden={!native && !expanded}
	role="region" tabindex="0" aria-label={label} onpointerenter={() => clearTimeout(timer)} onpointerleave={leave}
	onfocusin={() => { clearTimeout(timer); pinned = true; }}
	ontoggle={() => {
		if (!native) return;
		expanded = isExpanded();
		if (!expanded) { clearTimeout(timer); pinned = false; }
	}}>
	{@render children(close)}
</div>

<style>
	.info-button {
		display: inline-grid;
		flex: none;
		place-items: center;
		vertical-align: middle;
		inline-size: var(--space-5);
		block-size: var(--space-5);
		padding: 0;
		border: 0;
		border-radius: var(--console-control-radius);
		background: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.info-button:is(:hover, [aria-expanded='true']) {
		background: var(--color-surface-sunken);
		color: var(--color-text);
	}
	.info-button svg { inline-size: var(--space-3); block-size: var(--space-3); color: inherit; }
	:where(.info-button, .method-help):focus-visible {
		outline: var(--console-chart-line-width) solid var(--color-focus);
		outline-offset: var(--console-chart-axis-width);
	}
	.method-help {
		position: fixed;
		inset: auto;
		box-sizing: border-box;
		inline-size: max-content;
		max-inline-size: min(calc(var(--zone-aside) + var(--space-8)), calc(100vw - 2 * var(--console-panel-gap)));
		max-block-size: calc(100vh - 2 * var(--console-panel-gap));
		overflow: auto;
		overscroll-behavior: contain;
		overflow-wrap: anywhere;
		margin: 0;
		padding: var(--console-control-gap) var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface-raised);
		box-shadow: var(--shadow-md);
		font: var(--console-body-weight) var(--console-body-size)/var(--console-body-leading) var(--font-reading);
		letter-spacing: var(--console-body-tracking);
		color: var(--color-text);
	}
	.method-help.fallback { z-index: 5; }
	.method-help :global(p) { margin: var(--console-control-padding-block) 0 0; color: var(--color-text-secondary); }
	@media (pointer: coarse) {
		.info-button { inline-size: var(--console-control-min-height); block-size: var(--console-control-min-height); }
	}
</style>
