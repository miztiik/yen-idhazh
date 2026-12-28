<script lang="ts">
	/** What happened to one story, who reported it when, and where can it be read? */
	import { loadDay } from '$lib/assist/day';
	import AskAboutStory from '$lib/components/AskAboutStory.svelte';
	import ShareStory from '$lib/components/ShareStory.svelte';
	import { byTime, type Report, type Story } from '$lib/stories/read-stories';
	import { readEarlierReports } from '$lib/stories/read-earlier-reports';
	import { tick } from 'svelte';
	import DayLine from './DayLine.svelte';
	import StoryTimeline from './StoryTimeline.svelte';

	let {
		story,
		live,
		rowsFirst,
		withSummary = false
	}: {
		story: Story;
		live: boolean;
		rowsFirst: number;
		/** False where the card above already shows the summary. */
		withSummary?: boolean;
	} = $props();

	let earlier = $state.raw<Report[]>([]);
	// Earlier days are read only when a story that ran before is opened.
	$effect(() => {
		const shown = story;
		earlier = [];
		void readEarlierReports(shown, loadDay).then((found) => {
			if (shown === story) earlier = found;
		});
	});

	const reports = $derived([...earlier, ...story.reports].sort(byTime));
	const timed = $derived(reports.filter((report) => report.time !== null));
	const ours = $derived(
		story.ranEarlier.reduce<{ date: string; item_id: string } | null>(
			(latest, entry) => (latest === null || entry.date > latest.date ? entry : latest),
			null
		)
	);

	let lit = $state<string | null>(null);
	let unfolded = $state.raw<ReadonlySet<string>>(new Set());
	let list = $state<HTMLElement | null>(null);

	async function pick(id: string) {
		const report = reports.find((one) => one.item_id === id);
		if (!report) return;
		unfolded = new Set([...unfolded, report.time?.slice(0, 10) ?? report.date]);
		lit = id;
		await tick();
		list?.querySelector(`[data-report="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
	}
</script>

<div class="detail">
	{#if withSummary}
		<p class="summary">{story.summary}</p>
	{/if}
	{#if timed.length >= 2}
		<DayLine reports={timed} date={story.date} {live} {lit} onLight={(id) => (lit = id)} onPick={(id) => void pick(id)} />
	{/if}
	<div bind:this={list}>
		<StoryTimeline
			{reports}
			date={story.date}
			{ours}
			{rowsFirst}
			{lit}
			{unfolded}
			onLight={(id) => (lit = id)}
			onUnfold={(day) => (unfolded = new Set([...unfolded, day]))}
		/>
	</div>
	<div class="actions">
		<a class="read" href="#{story.item_id}">Read the full story &rarr;</a>
		<AskAboutStory date={story.date} itemId={story.item_id} ringed />
		<ShareStory date={story.date} itemId={story.item_id} title={story.title} />
	</div>
</div>

<style>
	.detail {
		display: grid;
		gap: var(--space-4);
		min-inline-size: 0;
	}
	.summary {
		display: -webkit-box;
		overflow: hidden;
		color: var(--color-text-secondary);
		line-height: var(--leading-base);
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}
	.read {
		display: inline-flex;
		align-items: center;
		min-block-size: 2.375rem;
		border-radius: var(--radius-full);
		background: var(--color-accent);
		padding-inline: var(--space-4);
		color: var(--color-on-accent);
		font-size: var(--text-sm);
		font-weight: 700;
	}
	.read:hover {
		background: var(--color-accent-strong);
	}
</style>
