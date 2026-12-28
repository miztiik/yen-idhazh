<script lang="ts">
	/** Which stories does an answer cite, and where does each live? */
	import { base } from '$app/paths';
	import type { SourceStory } from '$lib/chat/hold-conversation.svelte';
	import { dayMonth } from '$lib/format';
	import { storyHref } from '$lib/links';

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
			<li>
				<!-- A new tab, so reading a source never closes the chat and its model. -->
				<a href={storyHref(base, story.date, story.item_id)} target="_blank" rel="noopener" title={story.title}>
					{#if numbered}<span class="cite-mark">{index + 1}</span>{/if}
					<span class="text">
						<span class="title">{story.title}</span>
						<span class="from">{story.source_name} &middot; {dayMonth(story.date)}</span>
					</span>
				</a>
			</li>
		{/each}
	</ol>
</div>

<style>
	.cited {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		border-block-start: 1px solid var(--color-rule);
		padding-block-start: var(--space-2);
		min-inline-size: 0;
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
	/* One quiet line a story: the answer is what a reader came for. */
	a {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 1.75rem;
		border-radius: var(--radius-sm);
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
	}
	a:hover {
		color: var(--color-text);
	}
	a:hover .title {
		text-decoration: underline;
	}
	.text {
		display: flex;
		flex: 1;
		align-items: baseline;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	.title,
	.from {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title {
		min-inline-size: 0;
	}
	.from {
		flex: none;
		max-inline-size: 45%;
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
	}
	/* A narrow answer gives the title the whole line and names the source under it. */
	@container (max-width: 32rem) {
		a {
			align-items: flex-start;
			padding-block: var(--space-1);
		}
		.cite-mark {
			margin-block-start: 0.15rem;
		}
		.text {
			flex-direction: column;
			align-items: stretch;
			gap: 0;
		}
		.from {
			max-inline-size: none;
		}
	}
</style>
