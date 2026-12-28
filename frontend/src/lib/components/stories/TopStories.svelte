<script lang="ts">
	/** Which stories lead today, why, and who reported each? */
	import { findHotPill, type HotPills } from '$lib/data/load-hot-stories';
	import { clockUtc } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';
	import type { DigestLead } from '$lib/payload/types';
	import type { StoryBoardConfig } from '$lib/server/config';
	import { describeStory } from '$lib/speech/describe-story';
	import { LISTENING, type Listening } from '$lib/speech/listening-context';
	import { reasonTag, storySignal } from '$lib/stories/describe-signals';
	import { outlineOpenCard } from '$lib/stories/outline-open-card';
	import type { Story } from '$lib/stories/read-stories';
	import { getContext, tick } from 'svelte';
	import SoundMeter from '../SoundMeter.svelte';
	import NewsroomLine from './NewsroomLine.svelte';
	import StoryCard from './StoryCard.svelte';
	import StoryDetail from './StoryDetail.svelte';

	let {
		stories,
		earlier,
		leads,
		generatedAt,
		live,
		sectionNames,
		knobs,
		hot,
		restingHeight = $bindable(0)
	}: {
		/** The day's leading stories, in their published order. */
		stories: Story[];
		/** Stories that led earlier today, newest drop-out first. */
		earlier: Story[];
		/** Every lead the day records, earlier ones included. */
		leads: readonly DigestLead[];
		generatedAt: string | null | undefined;
		/** A current edition signals what is new and still moving. */
		live: boolean;
		sectionNames: Readonly<Record<string, string>>;
		knobs: StoryBoardConfig;
		hot?: HotPills;
		/** How tall the cards are with none open, for a column that ends level with them. */
		restingHeight?: number;
	} = $props();

	const LIST = 'top-stories';
	const listening = getContext<Listening | undefined>(LISTENING);

	let view = $state<'now' | 'earlier'>('now');
	let openId = $state<string | null>(null);
	let columns = $state(1);
	let host = $state<HTMLElement | null>(null);
	let outline = $state('');

	const cards = $derived(view === 'now' ? stories : earlier.slice(0, knobs.earlier_max));
	const openAt = $derived(cards.findIndex((story) => story.item_id === openId));
	// The panel opens under the open card's whole row, so no card moves sideways.
	const panelAt = $derived(
		openAt < 0 ? -1 : openAt === 0 ? 0 : Math.min(cards.length - 1, Math.ceil(openAt / columns) * columns)
	);
	const listed = $derived(listening?.list === LIST);
	const listFor = $derived(listed && listening?.playing === true);

	// Matches frame.breakpoints_px[1], where the four smaller cards sit two across.
	$effect(() => {
		const wide = window.matchMedia('(min-width: 1024px)');
		const sync = () => (columns = wide.matches ? 2 : 1);
		sync();
		wide.addEventListener('change', sync);
		return () => wide.removeEventListener('change', sync);
	});

	function draw() {
		if (host && openId === null) restingHeight = host.offsetHeight;
		const card = host?.querySelector('.story.open');
		const panel = host?.querySelector('.story-panel');
		if (!host || !card || !panel) {
			outline = '';
			return;
		}
		const origin = host.getBoundingClientRect();
		// Inset by half the stroke, so the line lands on the pixel grid.
		const box = (element: Element) => {
			const rect = element.getBoundingClientRect();
			return {
				left: rect.left - origin.left + 0.75,
				top: rect.top - origin.top + 0.75,
				right: rect.right - origin.left - 0.75,
				bottom: rect.bottom - origin.top - 0.75
			};
		};
		outline = outlineOpenCard(box(card), box(panel));
	}

	$effect(() => {
		if (!host) return;
		const observer = new ResizeObserver(draw);
		observer.observe(host);
		return () => observer.disconnect();
	});

	$effect(() => {
		void openId;
		void columns;
		void cards;
		void tick().then(draw);
	});

	async function toggle(id: string) {
		if (openId === id) {
			openId = null;
			return;
		}
		openId = id;
		await tick();
		const card = host?.querySelector(`[data-story="${CSS.escape(id)}"]`);
		const panel = host?.querySelector('.story-panel');
		if (!card || !panel) return;
		const top = card.getBoundingClientRect().top;
		const stuck = document.querySelector('[data-filter-bar]')?.getBoundingClientRect().bottom ?? 0;
		// A headline under the bars comes out first; scrolling up brings the header back, so clear it too.
		if (top < stuck) {
			window.scrollBy({ top: top - stuck - 80, behavior: 'smooth' });
			return;
		}
		const hidden = panel.getBoundingClientRect().bottom - window.innerHeight + 16;
		if (hidden > 0) window.scrollBy({ top: Math.min(hidden, top - 70), behavior: 'smooth' });
	}

	function escape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || openId === null || event.defaultPrevented) return;
		const id = openId;
		openId = null;
		host?.querySelector<HTMLElement>(`[data-story="${CSS.escape(id)}"] .toggle`)?.focus();
	}

	function show(next: 'now' | 'earlier') {
		openId = null;
		view = next;
	}

	const leadOf = (id: string): DigestLead => leads.find((lead) => lead.item_id === id) ?? { item_id: id, reason: '' };
	const listen = () => listening?.pressList(LIST, cards.map(describeStory));
</script>

<svelte:window onkeydown={escape} />

<section class="top-stories" aria-labelledby="top-stories-heading" data-leading>
	<div class="head">
		<h2 id="top-stories-heading">Top stories</h2>
		{#if listening?.supported}
			<button
				type="button"
				class="round listen"
				aria-pressed={listFor}
				aria-label={listFor ? 'Stop listening to the top stories' : 'Listen to the top stories'}
				title="Listen to the top stories"
				onclick={listen}
			>
				{#if listFor}
					<SoundMeter />
					<span class="on-hover"><Icon id="stop" size={16} /></span>
				{:else}
					<Icon id="read-aloud" size={16} />
				{/if}
			</button>
		{/if}
		{#if earlier.length > 0 && knobs.earlier_max > 0}
			<span class="which">
				{view === 'now' ? (live ? 'Now' : 'Top five') : live ? 'Earlier today' : 'Earlier that day'}
			</span>
			<button type="button" class="round" aria-label="Earlier top stories" disabled={view === 'earlier'} onclick={() => show('earlier')}>
				<Icon id="go-back" size={16} />
			</button>
			<button type="button" class="round forward" aria-label="Current top stories" disabled={view === 'now'} onclick={() => show('now')}>
				<Icon id="go-back" size={16} />
			</button>
		{/if}
	</div>

	{#key view}
		<div class="cards" class:slide={view === 'earlier'} bind:this={host}>
			{#if outline}
				<svg class="joined" aria-hidden="true"><path d={outline} /></svg>
			{/if}
			{#each cards as story, index (story.item_id)}
				{@const lead = leadOf(story.item_id)}
				{@const tag = reasonTag(lead, story.section === null ? null : (sectionNames[story.section] ?? null))}
				{@const signal =
					view === 'now'
						? storySignal({
								lead,
								leads,
								reports: story.reports,
								generatedAt,
								live,
								justInHours: knobs.just_in_hours,
								unfoldingHours: knobs.unfolding_hours
							})
						: null}
				<StoryCard
					{story}
					hot={findHotPill(hot, story.date, story.item_id)}
					lead={index === 0}
					open={story.item_id === openId}
					listed={listed === true}
					onToggle={() => void toggle(story.item_id)}
				>
					{#snippet meta()}
						<div class="why">
							<NewsroomLine
								reports={story.reports}
								newsrooms={story.newsrooms}
								total={story.storyNewsrooms}
								{live}
								date={story.date}
								slotHours={knobs.chart_slot_hours}
								columnMax={knobs.chart_column_max}
							/>
							<span class="signals">
								{#if tag}
									<span class="tag" title={tag.title}>
										<span style:color="var(--glyph-tone-{tag.tone})"><Icon id={tag.icon} size={14} /></span>
										{tag.text}
									</span>
								{/if}
								{#if signal?.kind === 'just-in'}
									<span class="new" title="Joined the top stories at {clockUtc(signal.at)}">Just in</span>
								{:else if signal?.kind === 'unfolding'}
									<span class="moving" title="Latest report {clockUtc(signal.at)}">
										<i class="beacon ripple" aria-hidden="true"></i>Still unfolding
									</span>
								{/if}
							</span>
						</div>
					{/snippet}
				</StoryCard>
				{#if index === panelAt}
					<div class="story-panel">
						{#key openId}
							{#if openAt >= 0}
								<StoryDetail
									story={cards[openAt]!}
									{live}
									rowsFirst={knobs.timeline_rows_first}
									withSummary={openAt !== 0}
								/>
							{/if}
						{/key}
					</div>
				{/if}
			{/each}
		</div>
	{/key}
</section>

<style>
	.top-stories {
		margin-block-end: var(--space-5);
		font-family: var(--font-story);
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: 2.25rem;
		margin-block-end: var(--space-3);
	}
	h2 {
		font-size: var(--text-xl);
		font-weight: 300;
		line-height: var(--leading-lg);
		white-space: nowrap;
	}
	/* The pager sits at the far end, away from the heading and its Listen button. */
	.which {
		margin-inline-start: auto;
		color: var(--color-accent);
		font-size: var(--text-xs);
		font-weight: 600;
		white-space: nowrap;
	}
	.round {
		position: relative;
		display: inline-grid;
		flex: none;
		place-items: center;
		inline-size: 2rem;
		block-size: 2rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.round::after {
		content: '';
		position: absolute;
		inset: -6px;
	}
	.round:hover:not(:disabled) {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.round:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.listen[aria-pressed='true'] {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-on-accent);
	}
	.on-hover {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		opacity: 0;
		transition: opacity var(--dur-fast) var(--ease-standard);
	}
	/* While playing, a pointer or the keyboard shows that a press stops it. */
	@media (hover: hover) {
		.listen:hover .on-hover {
			opacity: 1;
		}
		.listen:hover :global(.meter) {
			opacity: 0;
		}
	}
	.listen:focus-visible .on-hover {
		opacity: 1;
	}
	.listen:focus-visible :global(.meter) {
		opacity: 0;
	}
	.forward :global(.icon) {
		transform: scaleX(-1);
	}
	.cards {
		position: relative;
		display: grid;
		align-items: stretch;
		gap: var(--space-3);
		min-inline-size: 0;
	}
	.cards :global(.story.lead) {
		grid-column: 1 / -1;
	}
	/* The open card and its panel are one shape, outlined behind both. */
	.cards :global(.story.open) {
		border-color: transparent;
		background: transparent;
		box-shadow: none;
		transition: none;
	}
	/* Not named `outline`, which the utility stylesheet draws as a box of its own. */
	.joined {
		position: absolute;
		inset: 0;
		inline-size: 100%;
		block-size: 100%;
		overflow: visible;
		pointer-events: none;
		filter: drop-shadow(0 8px 14px rgba(0, 0, 0, 0.12));
		animation: appear var(--dur-base) var(--ease-standard);
	}
	.joined path {
		fill: var(--color-surface);
		stroke: var(--color-accent);
		stroke-width: 1.5;
	}
	.story-panel {
		position: relative;
		grid-column: 1 / -1;
		min-inline-size: 0;
		padding: var(--space-4);
		animation: appear var(--dur-base) var(--ease-standard);
	}
	.why {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
	}
	.signals {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
		margin-inline-start: auto;
		font-size: var(--text-xs);
		line-height: 1rem;
		white-space: nowrap;
	}
	.tag,
	.moving {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	.tag {
		color: var(--color-text-tertiary);
	}
	.new {
		border-radius: var(--radius-full);
		background: color-mix(in srgb, var(--color-accent) 16%, transparent);
		padding: 3px var(--space-2);
		color: var(--color-accent);
		font-weight: 700;
	}
	.moving {
		color: var(--story-hot);
		font-weight: 700;
	}
	.slide {
		animation: slide var(--dur-base) var(--ease-standard);
	}
	@keyframes appear {
		from {
			opacity: 0;
		}
	}
	@keyframes slide {
		from {
			transform: translateX(-18px);
			opacity: 0.3;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.joined,
		.story-panel,
		.slide {
			animation: none;
		}
	}
	/* Matches frame.breakpoints_px[1]; media queries cannot read CSS tokens. */
	@media (min-width: 1024px) {
		.cards {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		h2 {
			font-size: var(--text-2xl);
		}
		.story-panel {
			padding: var(--space-5);
		}
	}
</style>
