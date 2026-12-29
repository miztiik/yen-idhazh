<script lang="ts">
	/** Which stories does an answer list as its sources, and where does each live? */
	import { base } from '$app/paths';
	import type { SourceStory } from '$lib/chat/hold-conversation.svelte';
	import WayOutArrow from '$lib/components/WayOutArrow.svelte';
	import { dayMonth } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';
	import { storyHref } from '$lib/links';

	let { sources, label, open = false }: {
		sources: SourceStory[];
		label: string;
		/** True to show the list at once. */
		open?: boolean;
	} = $props();

	// The seals run through the colour range: red for the first source listed, ice blue for the last.
	const heat = (index: number) => (sources.length < 2 ? 1 : 1 - index / (sources.length - 1));
</script>

<details class="chat-disclosure cited" {open}>
	<summary>
		<span class="stack" aria-hidden="true">
			{#each sources.slice(0, 3) as story, index (story)}<i class="seal" style:--heat={heat(index)}></i>{/each}
		</span>
		{label}
		<span class="chevron" aria-hidden="true"><Icon id="choice-list" size={12} /></span>
	</summary>
	<ol class="sources" aria-label="Sources">
		{#each sources as story, index (`${story.date}/${story.item_id}`)}
			<li>
				<!-- A new tab, so reading a source never unloads the chat's model. -->
				<a
					href={storyHref(base, story.date, story.item_id)}
					target="_blank"
					rel="noopener"
					title={story.title}
					style:--heat={heat(index)}
				>
					<span class="seal">{index + 1}</span>
					<span class="text">
						<span class="title">{story.title}</span>
						<span class="from">{story.source_name} &middot; {dayMonth(story.date)}</span>
					</span>
					<WayOutArrow />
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
	a,
	.stack .seal {
		--seal: color-mix(in oklch longer hue, var(--thermal-hot) calc(var(--heat) * 100%), var(--thermal-cold));
	}
	/* A tinted, ringed mark that carries the source's number. */
	.seal {
		display: inline-grid;
		flex: none;
		place-items: center;
		inline-size: 1.125rem;
		block-size: 1.125rem;
		border: 1px solid color-mix(in oklab, var(--seal) 55%, transparent);
		border-radius: var(--radius-full);
		background: color-mix(in oklab, var(--seal) 18%, transparent);
		color: color-mix(in oklab, var(--seal) 65%, var(--color-text));
		font-size: 0.625rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		transition:
			background-color var(--dur-fast) var(--ease-standard),
			border-color var(--dur-fast) var(--ease-standard),
			color var(--dur-fast) var(--ease-standard);
	}
	/* The first three sources as overlapping rings, until the list shows them all. */
	.stack {
		display: inline-flex;
	}
	.stack .seal {
		inline-size: 0.625rem;
		block-size: 0.625rem;
		background: color-mix(in oklab, var(--seal) 30%, var(--color-bg));
	}
	.stack .seal + .seal {
		margin-inline-start: -0.3rem;
	}
	.cited[open] .stack {
		display: none;
	}
	.sources {
		padding-inline: var(--space-2);
	}
	/* One quiet line a story: the answer is what a reader came for. */
	a {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2rem;
		border-radius: var(--radius-md);
		padding-inline: var(--space-2);
		color: var(--color-text-secondary);
		line-height: var(--leading-sm);
		transition: background-color var(--dur-fast) var(--ease-standard);
	}
	a:hover,
	a:focus-visible {
		background: color-mix(in oklab, var(--seal) 10%, transparent);
		color: var(--color-text);
	}
	a:hover .title,
	a:focus-visible .title {
		text-decoration: underline;
	}
	a:hover .seal,
	a:focus-visible .seal {
		border-color: var(--seal);
		background: var(--seal);
		color: var(--color-bg);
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
		a .seal,
		a :global(.way-out) {
			margin-block-start: 0.1rem;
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
