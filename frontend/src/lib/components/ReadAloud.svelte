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
	import SentenceRing from './SentenceRing.svelte';
	import SoundMeter from './SoundMeter.svelte';

	let { item }: { item: DigestViewItem } = $props();
	const listening = getContext<Listening | undefined>(LISTENING);
	let mounted = $state(false);
	onMount(() => void (mounted = true));

	const current = $derived(listening?.story === item.item_id);
	const phase = $derived(!current ? 'idle' : listening!.playing ? 'playing' : 'paused');
	const LABELS = {
		idle: 'Read this summary aloud',
		playing: 'Pause reading',
		paused: 'Resume reading'
	} as const;
</script>

{#if mounted && listening?.supported}
	<button
		type="button"
		onclick={() => listening.press(describeStory(item))}
		class="inline-flex min-h-11 min-w-16 items-center justify-center gap-1.5 text-text-tertiary hover:text-accent"
		aria-label={LABELS[phase]}
		data-listen-state={phase}
	>
		{#if phase === 'idle'}
			<Icon id="read-aloud" size={14} />
			Listen
		{:else}
			<span class="ringed">
				<span class="disc">
					{#if phase === 'playing'}
						<SoundMeter />
						<span class="on-hover"><Icon id="pause" size={12} /></span>
					{:else}
						<Icon id="play" size={12} />
					{/if}
				</span>
				{#if listening.sentences > 0}
					<SentenceRing
						diameter={20}
						count={listening.sentences}
						at={listening.sentence}
						running={phase === 'playing'}
						share={(still) => listening.sentenceShare(still)}
					/>
				{/if}
			</span>
		{/if}
	</button>
{/if}

<style>
	.ringed {
		position: relative;
		display: grid;
	}

	.disc {
		position: relative;
		display: grid;
		place-items: center;
		inline-size: 1.25rem;
		block-size: 1.25rem;
		border-radius: var(--radius-full);
		background: var(--color-tint-accent);
		color: var(--color-accent);
	}

	.on-hover {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		opacity: 0;
		transition: opacity var(--dur-fast) var(--ease-standard);
	}

	.disc :global(.meter) {
		transition: opacity var(--dur-fast) var(--ease-standard);
	}

	/* A pointer or the keyboard shows what a press would do; a tap keeps the wave. */
	@media (hover: hover) {
		button:hover .on-hover {
			opacity: 1;
		}

		button:hover .disc :global(.meter) {
			opacity: 0;
		}
	}

	button:focus-visible .on-hover {
		opacity: 1;
	}

	button:focus-visible .disc :global(.meter) {
		opacity: 0;
	}
</style>
