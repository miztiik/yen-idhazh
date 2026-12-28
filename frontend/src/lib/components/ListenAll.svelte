<script lang="ts">
	/** Which button reads the page's stories from the top? */
	import { getContext, onMount } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { plural } from '$lib/format';
	import { LISTENING, type Listening } from '$lib/speech/listening-context';
	import SoundMeter from './SoundMeter.svelte';

	let { count }: { count: number } = $props();
	const listening = getContext<Listening | undefined>(LISTENING);
	let mounted = $state(false);
	onMount(() => void (mounted = true));

	const reading = $derived(!!listening?.story);
	const label = $derived(
		reading ? (listening!.playing ? 'Pause' : 'Resume') : `Listen to ${plural(count, 'story', 'stories')}`
	);
</script>

{#if mounted && listening?.supported && count > 0}
	<div class="listen-all">
		<button
			type="button"
			data-listen-all
			class:reading
			aria-label={reading ? label : undefined}
			onclick={() => listening.pressAll()}
		>
			{#if !reading}
				<Icon id="play" size={16} />
				{label}
			{:else if listening.playing}
				<SoundMeter />
				<span class="on-hover"><Icon id="pause" size={18} /></span>
			{:else}
				<Icon id="play" size={18} />
			{/if}
		</button>
		{#if listening.firstUse}
			<p>First play downloads a voice, about 8 MB, kept on this device.</p>
		{/if}
	</div>
{/if}

<style>
	.listen-all {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		margin-block-start: var(--space-4);
		color: var(--color-text-tertiary);
		font-size: var(--text-sm);
	}

	button {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		min-block-size: 2.75rem;
		padding-inline: var(--space-4);
		border: 1px solid var(--color-accent);
		border-radius: var(--radius-full);
		background: var(--color-accent);
		color: var(--color-on-accent);
		font-weight: 600;
		cursor: pointer;
	}

	button:hover {
		background: var(--color-accent-strong);
		border-color: var(--color-accent-strong);
	}

	.reading {
		inline-size: 2.75rem;
		padding-inline: 0;
	}

	.on-hover {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		opacity: 0;
		transition: opacity var(--dur-fast) var(--ease-standard);
	}

	@media (hover: hover) {
		button:hover .on-hover {
			opacity: 1;
		}

		button:hover :global(.meter) {
			opacity: 0;
		}
	}

	button:focus-visible .on-hover {
		opacity: 1;
	}

	button:focus-visible :global(.meter) {
		opacity: 0;
	}

	p {
		margin: 0;
	}
</style>
