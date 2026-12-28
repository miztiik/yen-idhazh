<script lang="ts">
	/** Which stories are still developing, and how fast is each one moving? */
	import { findHotPill, type HotPills } from '$lib/data/load-hot-stories';
	import Icon from '$lib/icons/Icon.svelte';
	import type { StoryBoardConfig } from '$lib/server/config';
	import type { Developing } from '$lib/stories/describe-developing';
	import { tick, untrack } from 'svelte';
	import NewsroomLine from './NewsroomLine.svelte';
	import StoryCard from './StoryCard.svelte';
	import StoryDetail from './StoryDetail.svelte';

	let {
		stories,
		live,
		room,
		knobs,
		hot
	}: {
		stories: Developing[];
		live: boolean;
		/** The height the top stories' cards take, which a wide screen fills. Null while one is open. */
		room: number | null;
		knobs: StoryBoardConfig;
		hot?: HotPills;
	} = $props();

	let openId = $state<string | null>(null);
	let folded = $state(true);
	let showAll = $state(false);
	let wide = $state(false);
	let shown = $state(0);
	let measuring = $state(false);
	let fill = $state<number | null>(null);
	let roomy = $state(false);
	let list = $state<HTMLElement | null>(null);

	const growing = $derived(stories.filter((entry) => entry.pace === 'growing').length);
	const visible = $derived(showAll || measuring ? stories.length : shown || knobs.developing_folded_shown);

	// Matches frame.breakpoints_px[1], where this column sits beside the top stories.
	$effect(() => {
		const query = window.matchMedia('(min-width: 1024px)');
		const sync = () => (wide = query.matches);
		sync();
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	});

	/** As many cards as end level with the top stories; fewer, with summaries, when there is room to spare. */
	async function fit(height: number) {
		measuring = true;
		fill = null;
		roomy = false;
		await tick();
		const slots = [...(list?.querySelectorAll<HTMLElement>('.slot') ?? [])];
		const gap = list ? Number.parseFloat(getComputedStyle(list).rowGap) || 0 : 0;
		let used = -gap;
		let count = 0;
		while (count < slots.length && used + gap + slots[count]!.offsetHeight <= height) {
			used += gap + slots[count]!.offsetHeight;
			count += 1;
		}
		shown = Math.max(1, count);
		roomy = count === slots.length && height - used > 60 * slots.length;
		fill = height;
		measuring = false;
	}

	$effect(() => {
		const height = room;
		const beside = wide && !showAll;
		void stories;
		// A pill adds a line to its card.
		void hot;
		untrack(() => {
			// The columns stay put while a story is open.
			if (openId !== null) return;
			if (beside && height !== null && height > 0 && stories.length > 0) void fit(height);
			else {
				fill = null;
				roomy = false;
				shown = knobs.developing_folded_shown;
			}
		});
	});

	function toggle(id: string) {
		openId = openId === id ? null : id;
		// An opened story may grow past the matched height.
		if (openId !== null) fill = null;
	}

	function fold() {
		folded = !folded;
		if (folded) openId = null;
	}

	function escape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || openId === null || event.defaultPrevented) return;
		const id = openId;
		openId = null;
		list?.querySelector<HTMLElement>(`[data-story="${CSS.escape(id)}"] .toggle`)?.focus();
	}
</script>

<svelte:window onkeydown={escape} />

<section class="developing" class:folded aria-labelledby="developing-heading">
	<!-- The chevron button is the keyboard's way in; the whole bar is a phone's. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="head" onclick={() => !wide && fold()}>
		<h2 id="developing-heading">Developing</h2>
		<span class="summary" class:hot={growing > 0}>
			{#if growing > 0}
				<i class="beacon" class:ripple={live} aria-hidden="true"></i>{growing} growing
			{:else}
				{stories.length} {stories.length === 1 ? 'story' : 'stories'}
			{/if}
		</span>
		<button
			type="button"
			class="fold"
			aria-expanded={!folded}
			aria-controls="developing-list"
			aria-label={folded ? 'Show developing stories' : 'Hide developing stories'}
			onclick={(event) => {
				event.stopPropagation();
				fold();
			}}
		>
			<Icon id="choice-list" size={16} />
		</button>
	</div>
	<div
		id="developing-list"
		class="list"
		class:fill={fill !== null}
		class:roomy
		bind:this={list}
		style:block-size={fill === null ? null : `${fill}px`}
	>
		{#each stories as entry, index (entry.story.item_id)}
			<div class="slot {entry.pace}" class:extra={index >= visible}>
				<StoryCard
					story={entry.story}
					hot={findHotPill(hot, entry.story.date, entry.story.item_id)}
					open={openId === entry.story.item_id}
					linkClosed={false}
					onToggle={() => toggle(entry.story.item_id)}
				>
					{#snippet meta()}
						<p class="brief">{entry.story.summary}</p>
						<div class="meta">
							<span class="status">
								<span class="state">
									<i
										class="beacon"
										class:ripple={live && entry.pace === 'growing'}
										class:cooling={live && entry.pace === 'cooling'}
										aria-hidden="true"
									></i>{entry.word}
								</span>
								<span class="note">{entry.note}</span>
							</span>
							<NewsroomLine
								reports={entry.story.reports}
								newsrooms={entry.story.newsrooms}
								total={entry.story.storyNewsrooms}
								{live}
								date={entry.story.date}
								slotHours={knobs.chart_slot_hours}
								columnMax={knobs.chart_column_max}
							/>
						</div>
					{/snippet}
					{#if openId === entry.story.item_id}
						<StoryDetail story={entry.story} {live} rowsFirst={knobs.timeline_rows_first} withSummary />
					{/if}
				</StoryCard>
			</div>
		{:else}
			<p class="quiet">Nothing developing yet.</p>
		{/each}
	</div>
	{#if stories.length > visible || showAll}
		<button type="button" class="more" onclick={() => (showAll = !showAll)}>
			{showAll ? 'Show fewer' : `Show ${stories.length - visible} more`}
		</button>
	{/if}
</section>

<style>
	.developing {
		position: relative;
		min-inline-size: 0;
		margin-block-end: var(--space-5);
		font-family: var(--font-story);
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: 3rem;
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-xl);
		background: var(--color-surface);
		padding-inline: var(--space-4) var(--space-2);
		cursor: pointer;
	}
	h2 {
		margin-inline-end: auto;
		font-size: var(--text-xl);
		font-weight: 300;
		line-height: var(--leading-lg);
		white-space: nowrap;
	}
	.summary {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		font-weight: 700;
	}
	.summary.hot {
		color: var(--story-hot);
	}
	.fold {
		display: grid;
		place-items: center;
		inline-size: 2rem;
		block-size: 2rem;
		border-radius: var(--radius-full);
		background: none;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.fold[aria-expanded='true'] :global(.icon) {
		transform: rotate(180deg);
	}
	.list {
		display: grid;
		gap: var(--space-2);
		margin-block-start: var(--space-3);
	}
	.folded .list,
	.folded .more {
		display: none;
	}
	.slot.extra {
		display: none;
	}
	.slot {
		display: grid;
	}
	.slot.growing {
		--pace: var(--story-hot);
		--edge: 42%;
		--wash: 6%;
	}
	.slot.holding {
		--pace: var(--story-warm);
		--edge: 24%;
		--wash: 3%;
	}
	.slot.cooling {
		--pace: var(--story-cool);
		--edge: 22%;
		--wash: 3%;
	}
	.slot :global(.story) {
		gap: var(--space-2);
		border-color: color-mix(in srgb, var(--pace) var(--edge), var(--color-rule));
		background: color-mix(in srgb, var(--pace) var(--wash), var(--color-surface));
	}
	.slot :global(.story.open) {
		border-color: var(--color-accent);
	}
	.slot :global(h3) {
		font-size: var(--text-sm);
	}
	.brief {
		display: none;
		overflow: hidden;
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
	.roomy :global(.story:not(.open) .brief) {
		display: -webkit-box;
	}
	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
		font-size: var(--text-xs);
		line-height: 1rem;
	}
	.status,
	.state {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	.state {
		color: var(--pace);
		font-weight: 700;
	}
	.note {
		color: var(--color-text-secondary);
		white-space: nowrap;
	}
	/* Cards share the spare height when the column is matched to the top stories'. */
	.list.fill {
		display: flex;
		flex-direction: column;
	}
	.fill .slot {
		flex: 1 0 auto;
		max-block-size: 13.75rem;
	}
	.quiet {
		color: var(--color-text-tertiary);
		font-size: var(--text-sm);
	}
	.more {
		display: block;
		inline-size: 100%;
		margin-block-start: var(--space-2);
		border-radius: var(--radius-lg);
		background: none;
		padding: var(--space-2);
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.more:hover {
		background: var(--tint-accent);
	}
	/* Matches frame.breakpoints_px[1]; media queries cannot read CSS tokens. */
	@media (min-width: 1024px) {
		.head {
			min-block-size: 2.25rem;
			border: 0;
			background: none;
			padding: 0;
			cursor: auto;
		}
		h2 {
			font-size: var(--text-2xl);
		}
		.summary,
		.fold {
			display: none;
		}
		.folded .list {
			display: grid;
		}
		.folded .list.fill {
			display: flex;
		}
		/* "Show more" sits in the header, so the cards end level with the top stories. */
		.more,
		.folded .more {
			position: absolute;
			inset-block-start: var(--space-1);
			inset-inline-end: 0;
			display: block;
			inline-size: auto;
			margin: 0;
			padding: var(--space-1) var(--space-2);
			font-size: var(--text-xs);
		}
	}
</style>
