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
	// A page may ask for its own distance, in window heights, before the button shows.
	const viewports = $derived(typeof page.data.topViewports === 'number' ? page.data.topViewports : null);
	const shown = $derived(viewports === null ? markerPassed : scrollY > innerHeight * viewports);
	let observer: IntersectionObserver | undefined;

	// The console's top bar is sticky, so it never leaves the window; its sentinel does.
	afterNavigate(() => {
		observer?.disconnect();
		markerPassed = false;
		const marker = document.querySelector('[data-console-scroll-sentinel]')
			?? document.querySelector('[data-site-header]');
		if (marker === null) return;
		observer = new IntersectionObserver((entries) => {
			markerPassed = !entries[entries.length - 1]!.isIntersecting;
		});
		observer.observe(marker);
	});
	onDestroy(() => observer?.disconnect());

	function goTop() {
		const heading = document.querySelector<HTMLElement>('main h1');
		heading?.setAttribute('tabindex', '-1');
		heading?.focus({ preventScroll: true });
		const motionOff = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-base')) === 0;
		window.scrollTo({ top: 0, behavior: motionOff || prefersReducedMotion() ? 'instant' : 'smooth' });
	}
</script>

<svelte:window bind:scrollY bind:innerHeight />

{#if shown}
	<button type="button" class="back-to-top" aria-label="Back to top" title="Back to top" data-back-to-top onclick={goTop}>
		<Icon id="go-top" size={16} />
	</button>
{/if}

<style>
	.back-to-top {
		position: fixed;
		z-index: 20;
		inset-block-end: calc(var(--space-4) + env(safe-area-inset-bottom));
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
			color var(--dur-fast) var(--ease-standard);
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
