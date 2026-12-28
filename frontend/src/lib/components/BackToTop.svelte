<script lang="ts">
	/** How does a reader get back to the top of any page? */
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { onDestroy } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { prefersReducedMotion } from '$lib/charts/d3/motion';

	let markerPassed = $state(false);
	let scrollY = $state(0);
	let innerHeight = $state(0);
	let scrollingUp = $state(false);
	let lastY = 0;
	// A page may ask for its own distance, in window heights, before the button can show.
	const viewports = $derived(typeof page.data.topViewports === 'number' ? page.data.topViewports : null);
	const past = $derived(viewports === null ? markerPassed : scrollY > innerHeight * viewports);
	let observer: IntersectionObserver | undefined;

	// A sticky bar never leaves the window, so a sentinel in its place is watched instead.
	afterNavigate(() => {
		observer?.disconnect();
		markerPassed = false;
		scrollingUp = false;
		lastY = window.scrollY;
		const marker = document.querySelector('[data-console-scroll-sentinel]')
			?? document.querySelector('[data-scroll-sentinel]')
			?? document.querySelector('[data-site-header]');
		if (marker === null) return;
		observer = new IntersectionObserver((entries) => {
			markerPassed = !entries[entries.length - 1]!.isIntersecting;
		});
		observer.observe(marker);
	});
	onDestroy(() => observer?.disconnect());

	function trackDirection() {
		if (window.scrollY === lastY) return;
		scrollingUp = window.scrollY < lastY;
		lastY = window.scrollY;
	}

	function goTop() {
		const heading = document.querySelector<HTMLElement>('main h1');
		heading?.setAttribute('tabindex', '-1');
		heading?.focus({ preventScroll: true });
		const motionOff = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-base')) === 0;
		window.scrollTo({ top: 0, behavior: motionOff || prefersReducedMotion() ? 'instant' : 'smooth' });
	}
</script>

<svelte:window bind:scrollY bind:innerHeight onscroll={trackDirection} />

{#if past}
	<button type="button" class="back-to-top" class:resting={!scrollingUp} aria-label="Back to top" title="Back to top" data-back-to-top onclick={goTop}>
		<Icon id="go-top" size={16} />
	</button>
{/if}

<style>
	.back-to-top {
		position: fixed;
		z-index: 20;
		/* Above the listening player when it is open. */
		inset-block-end: max(
			calc(var(--space-4) + env(safe-area-inset-bottom)),
			calc(var(--listen-dock-top, 0px) + var(--space-2))
		);
		inset-inline-end: calc(var(--space-3) + env(safe-area-inset-right));
		display: inline-flex;
		align-items: center;
		justify-content: center;
		inline-size: 2rem;
		block-size: 2rem;
		padding: 0;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface-raised);
		box-shadow: var(--shadow-md);
		color: var(--color-text-secondary);
		cursor: pointer;
		transition: border-color var(--dur-fast) var(--ease-standard),
			color var(--dur-fast) var(--ease-standard),
			opacity var(--dur-fast) var(--ease-standard);
	}
	/* Out of the way while the reader moves down the page; Tab still reaches it. */
	.back-to-top.resting:not(:focus-visible) {
		opacity: 0;
		pointer-events: none;
	}
	.back-to-top::after {
		content: '';
		position: absolute;
		inset: -6px;
	}
	.back-to-top:hover {
		border-color: var(--color-accent);
		color: var(--color-accent-strong);
	}
</style>
