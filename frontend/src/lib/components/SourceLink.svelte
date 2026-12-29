<script lang="ts">
	/** The reader's exit and their means of verification. Never buried.
	 *
	 * Activating it is also the only thing that marks an item read. Not scroll
	 * dwell: a wrong guess there silently hides something unread, and the reader
	 * cannot tell it happened.
	 */
	import Icon from '$lib/icons/Icon.svelte';

	let {
		url,
		label = 'Read the original',
		onRead
	}: { url: string; label?: string; onRead?: () => void } = $props();
</script>

<a
	href={url}
	target="_blank"
	rel="noopener noreferrer"
	onclick={() => onRead?.()}
	class="inline-flex min-h-11 items-center gap-1 text-accent hover:underline"
>
	{label}
	<span class="way-out"><Icon id="arrow-up-right" size={16} /></span>
</a>

<style>
	/* The arrow rests quiet; under the pointer or keyboard focus it turns bold and
	   flies out by its corner and back. The clip hides it while it is away. */
	.way-out {
		display: inline-flex;
		overflow: hidden;
		color: var(--color-text-tertiary);
		transition: color var(--dur-fast) var(--ease-standard);
	}
	a:hover .way-out,
	a:focus-visible .way-out {
		color: inherit;
	}
	a:hover .way-out :global(.icon),
	a:focus-visible .way-out :global(.icon) {
		stroke-width: 3.25;
		animation: fly-out calc(var(--dur-base) * 2) var(--ease-standard);
	}
	@keyframes fly-out {
		45% {
			transform: translate(100%, -100%);
		}
		46% {
			transform: translate(-100%, 100%);
		}
	}
</style>
