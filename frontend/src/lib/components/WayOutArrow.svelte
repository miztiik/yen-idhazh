<script lang="ts">
	/** Which arrow says a link leads elsewhere, and how does it answer the pointer? */
	import Icon from '$lib/icons/Icon.svelte';
</script>

<span class="way-out"><Icon id="arrow-up-right" size={16} /></span>

<style>
	/* Quiet at rest. Under the pointer or keyboard focus on its link it takes the
	   link's colour, turns bold and flies out by its corner and back; the clip
	   hides it while it is away. */
	.way-out {
		display: inline-flex;
		flex: none;
		overflow: hidden;
		color: var(--color-text-tertiary);
		transition: color var(--dur-fast) var(--ease-standard);
	}
	:global(a:hover) .way-out,
	:global(a:focus-visible) .way-out {
		color: inherit;
	}
	:global(a:hover) .way-out :global(.icon),
	:global(a:focus-visible) .way-out :global(.icon) {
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
