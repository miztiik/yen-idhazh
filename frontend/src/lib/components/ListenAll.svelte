<script lang="ts">
	/** Which button reads the page's stories from the top? */
	import { getContext, onMount } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { plural } from '$lib/format';
	import { LISTENING, type Listening } from '$lib/speech/listening-context';

	let { count }: { count: number } = $props();
	const listening = getContext<Listening | undefined>(LISTENING);
	let mounted = $state(false);
	onMount(() => void (mounted = true));

	const label = $derived(
		listening?.story
			? listening.playing ? 'Pause' : 'Resume'
			: `Listen to ${plural(count, 'story', 'stories')}`
	);
</script>

{#if mounted && listening?.supported && count > 0}
	<div class="listen-all">
		<button type="button" data-listen-all onclick={() => listening.pressAll()}>
			<Icon id={listening.playing ? 'pause' : 'play'} size={16} />
			{label}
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
		display: inline-flex;
		align-items: center;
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

	p {
		margin: 0;
	}
</style>
