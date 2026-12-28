<script lang="ts">
	/** One story as a card: its headline, what is under it, and the way to open it. */
	import ClassifierPills from '$lib/components/ClassifierPills.svelte';
	import type { HotPill } from '$lib/data/load-hot-stories';
	import { paragraphsOf } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';
	import type { Story } from '$lib/stories/read-stories';
	import type { Snippet } from 'svelte';

	let {
		story,
		open,
		hot = null,
		lead = false,
		listed = false,
		linkClosed = true,
		onToggle,
		meta,
		children
	}: {
		story: Story;
		open: boolean;
		/** The hot topic or event this story wears, on the home page only. */
		hot?: HotPill | null;
		/** The day's first story is drawn large, with its summary. */
		lead?: boolean;
		/** While the top stories are read aloud, the voice marks its words here. */
		listed?: boolean;
		/** False where the stream may not draw the story, so a closed card links nowhere. */
		linkClosed?: boolean;
		onToggle: () => void;
		meta: Snippet;
		children?: Snippet;
	} = $props();

	/** A closed card opens wherever it is pressed but its pill; the headline of an open one goes to the story. */
	function press(event: MouseEvent) {
		if (open || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
		// A press on the pill asks why the story is hot, not for the card.
		if (event.target instanceof Element && event.target.closest('[data-item-classifiers]')) return;
		event.preventDefault();
		onToggle();
	}
</script>

<!-- The toggle button is the keyboard's way in; pressing the card is a shortcut to it. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<article
	class="story"
	class:lead
	class:open
	data-story={story.item_id}
	data-story-id={listed ? story.item_id : undefined}
	onclick={press}
>
	<button
		type="button"
		class="toggle"
		aria-expanded={open}
		aria-label={open ? 'Hide who reported it' : 'Show who reported it'}
		onclick={(event) => {
			event.stopPropagation();
			onToggle();
		}}
	>
		<Icon id="choice-list" size={16} />
	</button>
	<div>
		{#if hot}
			<div class="marks"><ClassifierPills {hot} /></div>
		{/if}
		<h3>
			{#if open || linkClosed}
				<a href="#{story.item_id}" data-read-text="0">{story.title}</a>
			{:else}
				<span data-read-text="0">{story.title}</span>
			{/if}
		</h3>
		{#if lead}
			<p class="summary">
				{#each paragraphsOf(story.summary) as paragraph, part (part)}
					<span data-read-text={part + 1}>{paragraph}</span>{' '}
				{/each}
			</p>
		{/if}
	</div>
	{@render meta()}
	{@render children?.()}
</article>

<style>
	.story {
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: var(--space-3);
		min-inline-size: 0;
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-xl);
		background: var(--color-surface);
		padding: var(--space-3) var(--space-4);
		box-shadow: var(--shadow-sm);
		cursor: pointer;
		scroll-margin-block-start: calc(var(--header-height) + 4rem);
		transition:
			border-color var(--dur-fast) var(--ease-standard),
			transform var(--dur-fast) var(--ease-standard);
	}
	.story:hover {
		border-color: color-mix(in srgb, var(--color-accent) 55%, var(--color-rule));
		transform: translateY(-1px);
	}
	.story.open {
		cursor: auto;
		transform: none;
	}
	h3 {
		padding-inline-end: 2.125rem;
		font-size: var(--text-base);
		font-weight: 600;
		line-height: 1.4;
		text-wrap: pretty;
	}
	.marks {
		display: flex;
		margin-block-end: var(--space-2);
	}
	/* The pill's line already clears the toggle. */
	.marks + h3 {
		padding-inline-end: 0;
	}
	h3 a {
		color: var(--color-text);
	}
	.open h3 a:hover {
		text-decoration: underline;
	}
	.lead {
		padding: var(--space-4);
	}
	.lead h3 {
		font-size: var(--text-xl);
		font-weight: 700;
		line-height: 1.3;
	}
	.summary {
		display: -webkit-box;
		overflow: hidden;
		margin-block-start: var(--space-2);
		color: var(--color-text-secondary);
		font-size: var(--text-base);
		line-height: var(--leading-base);
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	/* Every card has its toggle in the same corner, open or closed. */
	.toggle {
		position: absolute;
		inset-block-start: var(--space-2);
		inset-inline-end: var(--space-2);
		z-index: 2;
		display: grid;
		place-items: center;
		inline-size: 1.875rem;
		block-size: 1.875rem;
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		color: var(--color-text-tertiary);
		cursor: pointer;
	}
	.toggle::after {
		content: '';
		position: absolute;
		inset: -7px;
	}
	.toggle :global(.icon) {
		transition: transform var(--dur-base) var(--ease-standard);
	}
	.toggle:hover {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.toggle[aria-expanded='true'] {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-on-accent);
	}
	.toggle[aria-expanded='true'] :global(.icon) {
		transform: rotate(180deg);
	}
	/* Matches frame.breakpoints_px[1]; media queries cannot read CSS tokens. */
	@media (min-width: 1024px) {
		.lead {
			padding: var(--space-5);
		}
		.lead h3 {
			font-size: var(--text-2xl);
		}
	}
</style>
