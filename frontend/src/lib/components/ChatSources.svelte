<script lang="ts">
	/** Which stories does an answer cite, and where does each live? */
	import { base } from '$app/paths';
	import type { SourceStory } from '$lib/chat/hold-conversation.svelte';
	import { dayMonth } from '$lib/format';
	import { storyHref } from '$lib/links';
	import { sourceTone } from '$lib/reader-tones';

	/** `numbered` is false while the answer that will number them is still being written. */
	let {
		sources,
		order,
		caption,
		numbered = true
	}: { sources: SourceStory[]; order: number[]; caption: string; numbered?: boolean } = $props();
</script>

<div class="cited">
	{#if caption}<p>{caption}</p>{/if}
	<ol class="sources" aria-label="Sources">
		{#each order as number, index (number)}
			{@const story = sources[number - 1]}
			{@const tone = sourceTone(story.source_id)}
			<li>
				<!-- A new tab, so reading a source never closes the chat and its model. -->
				<a href={storyHref(base, story.date, story.item_id)} target="_blank" rel="noopener">
					<span class="cite-mark" style:--cite-fill={tone.bg} style:--cite-text={tone.text}
						>{numbered ? index + 1 : ''}</span
					>
					<span class="title">{story.title}</span>
					<span class="from">{story.source_name} &middot; {dayMonth(story.date)}</span>
				</a>
			</li>
		{/each}
	</ol>
</div>

<style>
	.cited {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		border-block-start: 1px solid var(--color-rule);
		padding-block-start: var(--space-3);
	}
	/* The same width at which `ChatAnswer` puts the stories beside the answer. */
	@container (min-width: 60rem) {
		:global(.said.beside) > .cited {
			border-block-start: 0;
			border-inline-start: 1px solid var(--color-rule);
			padding-block-start: 0;
			padding-inline-start: var(--space-4);
		}
	}
	p {
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}
	.sources {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	/* Cards share the room a row has, and a row always fills it. */
	li {
		flex: 1 1 14rem;
	}
	a {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: var(--space-1) var(--space-2);
		block-size: 100%;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		padding: var(--space-2) var(--space-3);
	}
	a:hover {
		border-color: var(--color-accent);
	}
	.title {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		color: var(--color-text);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
	}
	.from {
		grid-column: 2;
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
	}
</style>
