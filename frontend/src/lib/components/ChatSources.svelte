<script lang="ts">
	/** Which stories does an answer cite, and where does each live? */
	import { base } from '$app/paths';
	import type { SourceStory } from '$lib/chat/hold-conversation.svelte';
	import { dayMonth } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';
	import { storyHref } from '$lib/links';

	/** `numbered` is false while the answer that will number them is still being written. */
	let {
		sources,
		order,
		label,
		numbered = true
	}: { sources: SourceStory[]; order: number[]; label: string; numbered?: boolean } = $props();

	// The dots run through the colour range: red for the first source listed, ice blue for the last.
	const heat = (index: number) => (order.length < 2 ? 1 : 1 - index / (order.length - 1));
</script>

<details class="chat-disclosure cited">
	<summary>
		<span class="stack" aria-hidden="true">
			{#each order.slice(0, 3) as number, index (number)}<i class="dot" style:--heat={heat(index)}></i>{/each}
		</span>
		{label}
		<span class="chevron" aria-hidden="true"><Icon id="choice-list" size={12} /></span>
	</summary>
	<ol class="sources" aria-label="Sources">
		{#each order as number, index (number)}
			{@const story = sources[number - 1]}
			<li>
				<!-- A new tab, so reading a source never unloads the chat's model. -->
				<a href={storyHref(base, story.date, story.item_id)} target="_blank" rel="noopener" title={story.title}>
					<i class="dot" style:--heat={heat(index)} aria-hidden="true"></i>
					{#if numbered}<span class="cite-mark">{index + 1}</span>{/if}
					<span class="text">
						<span class="title">{story.title}</span>
						<span class="from">{story.source_name} &middot; {dayMonth(story.date)}</span>
					</span>
				</a>
			</li>
		{/each}
	</ol>
</details>

<style>
	.cited {
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
	}
	summary:hover {
		color: var(--color-text);
	}
	.dot {
		flex: none;
		inline-size: 0.625rem;
		block-size: 0.625rem;
		border-radius: var(--radius-full);
		background: color-mix(in oklch longer hue, var(--thermal-hot) calc(var(--heat) * 100%), var(--thermal-cold));
	}
	/* The first three stories as overlapping dots. */
	.stack {
		display: inline-flex;
	}
	.stack .dot {
		box-sizing: content-box;
		border: 2px solid var(--color-bg);
	}
	.stack .dot + .dot {
		margin-inline-start: -0.3rem;
	}
	.sources {
		padding-inline: var(--space-2);
	}
	/* One quiet line a story: the answer is what a reader came for. */
	a {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 1.75rem;
		color: var(--color-text-secondary);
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
		a .dot {
			margin-block-start: 0.4rem;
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
