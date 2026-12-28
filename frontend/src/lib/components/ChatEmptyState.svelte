<script lang="ts">
	/** What does the chat offer before the first question? */
	import ChatGlyph from '$lib/components/ChatGlyph.svelte';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		suggestions,
		onpick
	}: { suggestions: { text: string; icon: string }[]; onpick: (text: string) => void } = $props();
</script>

<div class="empty">
	<span aria-hidden="true"><ChatGlyph size={56} /></span>
	<h2>What would you like to know?</h2>
	<p>Answers cite their sources.</p>
	<ul>
		{#each suggestions as suggestion (suggestion.text)}
			<li>
				<button type="button" onclick={() => onpick(suggestion.text)}>
					<Icon id={suggestion.icon} size={16} /> {suggestion.text}
				</button>
			</li>
		{/each}
	</ul>
</div>

<style>
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-3);
		margin-block: auto;
		text-align: center;
	}
	h2 {
		font-family: var(--font-reading);
		font-size: var(--text-2xl);
		line-height: var(--leading-2xl);
		font-weight: 700;
		text-wrap: balance;
	}
	p {
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
	}
	ul {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-2);
		margin-block-start: var(--space-2);
	}
	button {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2.5rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		padding-inline: var(--space-4);
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	button:hover {
		border-color: var(--color-accent);
		background: var(--color-tint-accent);
	}
	button :global(.icon) {
		color: var(--color-accent);
	}
</style>
