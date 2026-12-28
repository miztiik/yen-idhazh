<script lang="ts">
	/** Which link asks Curious chat about one story?
	 *
	 * It carries the story's address, never its words: the chat reads the headline
	 * from our own published day, so a crafted link cannot put text in the box.
	 */
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import ChatGlyph from './ChatGlyph.svelte';

	let { date, itemId, ringed = false }: { date: string; itemId: string; ringed?: boolean } = $props();
</script>

{#if page.data.ui?.chat_page}
	<a
		href="{base}/curious-chat/?story={date}/{itemId}"
		class="ask"
		class:ringed
		aria-label="Ask about this story"
		title="Ask about this story"
	>
		<ChatGlyph size={18} />
	</a>
{/if}

<style>
	.ask {
		position: relative;
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		inline-size: 2.25rem;
		block-size: 2.25rem;
		border-radius: var(--radius-full);
	}
	.ask::after {
		content: '';
		position: absolute;
		inset: -4px;
	}
	.ringed {
		border: 1px solid var(--color-rule-strong);
	}
	.ask:hover {
		background: var(--tint-accent);
	}
	.ringed:hover {
		border-color: var(--color-accent);
	}
</style>
