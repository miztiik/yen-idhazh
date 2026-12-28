<script lang="ts">
	/** Which button reads this story aloud, and is it reading now?
	 *
	 * The voice and player load only when a reader presses a button, so nothing
	 * is on the digest's critical path. No voice on this browser, no button.
	 */
	import { getContext, onMount } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { describeStory } from '$lib/speech/describe-story';
	import { LISTENING, type Listening } from '$lib/speech/listening-context';
	import type { DigestViewItem } from '$lib/payload/types';

	let { item }: { item: DigestViewItem } = $props();
	const listening = getContext<Listening | undefined>(LISTENING);
	let mounted = $state(false);
	onMount(() => void (mounted = true));

	const current = $derived(listening?.story === item.item_id);
	const phase = $derived(!current ? 'idle' : listening!.playing ? 'playing' : 'paused');
	const LABELS = {
		idle: ['Listen', 'Read this summary aloud'],
		playing: ['Pause', 'Pause reading'],
		paused: ['Resume', 'Resume reading']
	} as const;
</script>

{#if mounted && listening?.supported}
	<button
		type="button"
		onclick={() => listening.press(describeStory(item))}
		class="inline-flex min-h-11 items-center gap-1.5 text-text-tertiary hover:text-accent"
		class:current
		aria-label={LABELS[phase][1]}
		data-listen-state={phase}
	>
		{#if phase === 'idle'}
			<Icon id="read-aloud" size={14} />
		{:else}
			<span class="bars" aria-hidden="true"><i></i><i></i><i></i></span>
		{/if}
		{LABELS[phase][0]}
	</button>
{/if}

<style>
	button.current {
		color: var(--color-accent);
		font-weight: 600;
	}

	.bars {
		display: inline-flex;
		align-items: flex-end;
		gap: 2px;
		block-size: 0.75rem;
	}

	.bars i {
		inline-size: 3px;
		block-size: 100%;
		background: currentColor;
		transform: scaleY(0.4);
		transform-origin: bottom;
	}

	button[data-listen-state='playing'] .bars i {
		animation: speaking-level 0.6s ease-in-out infinite alternate;
	}

	.bars i:nth-child(2) {
		animation-delay: -0.4s;
	}

	.bars i:nth-child(3) {
		animation-delay: -0.2s;
	}

	@keyframes speaking-level {
		to {
			transform: scaleY(1);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.bars i {
			animation: none !important;
		}
	}
</style>
