<script lang="ts">
	/** Keep a configured panel order, with an optional heading, group anchor, and lazy visibility activation. */
	import { onMount, type Snippet } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		id,
		title,
		panels,
		heading = true,
		defer = false,
		rootMargin = '300px 0px',
		onVisible,
		children
	}: {
		id: string;
		title: string;
		/** How many panels the config put in this group. Drawn as an attribute so
		 * a check can hold the DOM to what the config declared rather than to
		 * whatever happened to render. */
		panels: number;
		/** Off where the route's tabs already name the group. */
		heading?: boolean;
		/** Defer below-the-fold work until this group nears the viewport or is targeted by hash navigation. */
		defer?: boolean;
		rootMargin?: string;
		onVisible?: () => void;
		children: Snippet;
	} = $props();

	let sectionEl = $state<HTMLElement | null>(null);
	let revealed = $state(false);
	const visible = $derived(!defer || revealed);

	function activate() {
		if (revealed) return;
		revealed = true;
		onVisible?.();
	}

	function targetsGroup(hash: string): boolean {
		if (!hash.startsWith('#') || hash.length < 2) return false;
		let target: string;
		try {
			target = decodeURIComponent(hash.slice(1));
		} catch {
			target = hash.slice(1);
		}
		if (target === id) return true;
		if (sectionEl === null) return false;
		const byId = document.getElementById(target);
		if (byId !== null && sectionEl.contains(byId)) return true;
		const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
			? CSS.escape(target) : target.replaceAll('"', '\\"');
		return sectionEl.querySelector(`[data-console-panel-id="${escaped}"]`) !== null;
	}

	$effect(() => {
		if (!defer && !revealed) activate();
	});

	onMount(() => {
		if (!defer || revealed) return;
		if (typeof IntersectionObserver === 'undefined' || targetsGroup(window.location.hash)) {
			activate();
			return;
		}
		const onHashChange = () => {
			if (targetsGroup(window.location.hash)) {
				observer.disconnect();
				window.removeEventListener('hashchange', onHashChange);
				activate();
			}
		};
		window.addEventListener('hashchange', onHashChange);
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					observer.disconnect();
					window.removeEventListener('hashchange', onHashChange);
					activate();
				}
			},
			{ rootMargin }
		);
		if (sectionEl !== null) observer.observe(sectionEl);
		return () => {
			window.removeEventListener('hashchange', onHashChange);
			observer.disconnect();
		};
	});
</script>

<section
	class="panel-group"
	{id}
	bind:this={sectionEl}
	data-console-group={title ? id : undefined}
	data-console-group-panels={panels}
	data-console-group-deferred={defer && !visible ? 'true' : undefined}
>
	{#if heading && title !== ''}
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
	.panel-group:first-of-type {
		margin-block-start: 0;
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
		.group-title { margin-block-end: var(--console-control-padding-block); padding-block-end: var(--console-control-padding-block); }
	}
</style>
