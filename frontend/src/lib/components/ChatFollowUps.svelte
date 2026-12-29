<script lang="ts">
	/** What could the reader ask next? */
	let { questions, onpick }: { questions: string[]; onpick: (text: string) => void } = $props();
</script>

<ul aria-label="Ask next">
	{#each questions as text (text)}
		<li><button type="button" onclick={() => onpick(text)}>{text}</button></li>
	{/each}
</ul>

<style>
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
