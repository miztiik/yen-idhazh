<script lang="ts">
	/** What could the reader ask next? */
	let { questions, thinking, onpick }: {
		questions: string[];
		/** True while the model writes the questions. */
		thinking: boolean;
		onpick: (text: string) => void;
	} = $props();
</script>

{#if thinking}
	<p role="status">Thinking of what to ask next...</p>
{:else}
	<ul aria-label="Ask next">
		{#each questions as text (text)}
			<li><button type="button" onclick={() => onpick(text)}>{text}</button></li>
		{/each}
	</ul>
{/if}

<style>
	p {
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
