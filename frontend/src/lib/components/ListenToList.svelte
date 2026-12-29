<script lang="ts">
	/** Which button reads a named list of stories aloud, and is it reading now? */
	import { getContext, onMount } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { LISTENING, type Listening } from '$lib/speech/listening-context';
	import type { ReadingStory } from '$lib/speech/read-stories-aloud';

	let {
		list,
		name,
		stories
	}: {
		/** The reading session's name for this list. */
		list: string;
		/** What the button's label calls the list. */
		name: string;
		stories: () => readonly ReadingStory[];
	} = $props();
	const listening = getContext<Listening | undefined>(LISTENING);
	let mounted = $state(false);
	onMount(() => void (mounted = true));

	const phase = $derived.by(() => {
		if (listening?.list !== list || listening.story === null) return 'idle';
		if (!listening.playing) return 'paused';
		return listening.loading ? 'loading' : 'playing';
	});
	const label = $derived(
		{ idle: 'Listen to', loading: 'Pause', playing: 'Pause', paused: 'Resume' }[phase] + ` ${name}`
	);
</script>

{#if mounted && listening?.supported}
	<button
		type="button"
		class={phase}
		aria-label={label}
		title={label}
		data-listen-list={phase}
		onclick={() => listening.pressList(list, stories())}
	>
		<span class="art"><Icon id="speaker-waves" size={16} /></span>
		{#if phase !== 'idle'}
			<span class="swap"><Icon id={phase === 'paused' ? 'play' : 'pause'} size={16} /></span>
		{/if}
	</button>
{/if}

<style>
	button {
		position: relative;
		display: inline-grid;
		place-items: center;
		inline-size: 1.75rem;
		block-size: 1.75rem;
		margin-inline-start: var(--space-2);
		padding: 0;
		border: 0;
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--color-accent);
		/* The middle of the lowercase letters beside it. */
		vertical-align: middle;
		cursor: pointer;
	}

	button::after {
		content: '';
		position: absolute;
		inset: -0.5rem;
	}

	button:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}

	/* A grid, so the heading's line height cannot push the icon off centre. */
	.art {
		display: grid;
	}

	.swap {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		opacity: 0;
		transition: opacity var(--dur-fast) var(--ease-standard);
	}

	/* A pointer or the keyboard shows what a press would do; a tap keeps the wave. */
	@media (hover: hover) {
		button:hover .swap {
			opacity: 1;
		}

		button:not(.idle):hover .art {
			opacity: 0;
		}
	}

	button:focus-visible .swap {
		opacity: 1;
	}

	button:not(.idle):focus-visible .art {
		opacity: 0;
	}

	/* The icon's first path is the speaker; the three after it are its waves. */
	button :global(.icon path:nth-of-type(n + 2)) {
		opacity: 0;
	}

	.idle :global(.icon path:nth-of-type(2)) {
		opacity: 1;
	}

	.paused :global(.icon path:nth-of-type(n + 2)) {
		opacity: 0.45;
	}

	.loading :global(.icon path:nth-of-type(n + 2)) {
		animation: pulse 900ms ease-in-out infinite alternate;
	}

	/* One light travels outward; a negative first delay shows it the moment reading starts. */
	.playing :global(.icon path:nth-of-type(n + 2)) {
		opacity: 0.15;
		animation: glow 3s ease-in-out infinite;
		animation-delay: -360ms;
	}

	.playing :global(.icon path:nth-of-type(3)) {
		animation-delay: 150ms;
	}

	.playing :global(.icon path:nth-of-type(4)) {
		animation-delay: 660ms;
	}

	@keyframes glow {
		0% {
			opacity: 0.15;
		}
		20% {
			opacity: 1;
		}
		50%,
		100% {
			opacity: 0.15;
		}
	}

	@keyframes pulse {
		from {
			opacity: 0.15;
		}
		to {
			opacity: 0.55;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		button :global(.icon path) {
			animation: none !important;
		}

		.playing :global(.icon path:nth-of-type(n + 2)) {
			opacity: 1;
		}
	}
</style>
