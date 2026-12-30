<script lang="ts">
	/** What could the reader ask next? */
	import ChatRotatingWord from '$lib/components/ChatRotatingWord.svelte';

	let { questions, thinking, words, seconds, onpick }: {
		questions: string[];
		/** True while the model writes the questions. */
		thinking: boolean;
		/** What it is doing meanwhile, a name at a time. */
		words: string[];
		seconds: number;
		onpick: (text: string) => void;
	} = $props();
</script>

{#if thinking}
	<p class="sr-only" role="status">{words[0]}</p>
	<p aria-hidden="true"><ChatRotatingWord {words} {seconds} />...</p>
{:else}
	<ul aria-label="Ask next">
		{#each questions as text (text)}
			<li><button type="button" onclick={() => onpick(text)}>{text}</button></li>
		{/each}
	</ul>
{/if}

<style>
	p:not(.sr-only) {
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
	}
	ul {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	button {
		min-block-size: 2rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		padding-inline: var(--space-3);
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	button:hover {
		border-color: var(--color-accent);
		color: var(--color-text);
	}
</style>
