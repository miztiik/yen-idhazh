<script lang="ts">
	import type { feedsFailed } from './feeds-failed';
	import type { feedFailurePreview } from './feed-failure-preview';
	import type { stateOf } from './record';
	import Panel from '../../components/Panel.svelte';
	import PinChip from '../../components/PinChip.svelte';
	import { dayMonth } from '../../format';
	import FeedDayGrid from './FeedDayGrid.svelte';
	import FeedTiles from './FeedTiles.svelte';
	import FeedFailurePreview from './FeedFailurePreview.svelte';
	let { view, fallback, articleState, pairedLost, waiting, width, height, tileMinPx, tickDensity, readoutMaxShare, minAttempts, notes, feedNotes, days }: {
		view: ReturnType<typeof feedsFailed> | null; fallback: ReturnType<typeof feedFailurePreview>; articleState: ReturnType<typeof stateOf>; pairedLost: boolean; waiting: string | null;
		width: number; height: number; tileMinPx: number; tickDensity: number; readoutMaxShare: number; minAttempts: number; notes: string[]; feedNotes: string[]; days: number;
	} = $props();

	const GRID_HELP = [
		'Each row is one of the feeds that failed on the most days, most first. Each column is a UTC day.',
		'A feed name opens its counts. Pick a day to keep it pinned.'
	];
	let pinned = $state<string | null>(null);
	const pinnedShown = $derived(pinned !== null && fallback.state === 'read' && fallback.calendar.includes(pinned) ? pinned : null);
	const articleNote = $derived(
		articleState === 'loading' ? null :
		pairedLost ? 'Feed reads for the article days did not arrive.' :
		articleState === 'missing' ? 'Article fetches are not published yet; showing feed reads only.' :
		articleState === 'unreachable' ? 'Article fetches did not arrive; showing feed reads only.' :
		articleState === 'quiet' ? waiting === null ? 'No article fetches were recorded in this span; showing feed reads only.' :
			'No article fetches overlap these feed reads; showing feed reads only.' : null
	);
	const feedOnly = $derived(articleNote !== null);
	const comparison = $derived(feedOnly ? 'feeds by days with a failure' : 'feed reads against article fetches');
	const spanWords = $derived(days === 1 ? 'this one day' : `these ${days} days`);
	const trailingNotes = $derived([
		...(!feedOnly && articleState !== 'loading' ? feedNotes : []),
		...notes
	]);
</script>
{#snippet scriptless()}
	<noscript>
		<h4>Feed failures</h4>
		<p>Article fetches need JavaScript; showing feed reads only.</p>
		<FeedFailurePreview view={fallback}/>
	</noscript>
{/snippet}
{#snippet feedDays(read: Extract<typeof fallback, { state: 'read' }>)}
	<FeedDayGrid view={read} pinned={pinnedShown} onPick={(day) => { pinned = day; }} {width} density={tickDensity} maxShare={readoutMaxShare}/>
{/snippet}
<Panel id="feeds-failed" title={feedOnly ? 'Feed failures' : 'Feeds and articles that failed'} heading="h3" question="what happened"
	{comparison} note={`Comparison: ${comparison} - ${spanWords}.`}
	modelRule={{ name: 'feeds-failed', reason: 'source outcomes, not a model trend' }}
	windowed={{ name: 'feeds-failed', days }}
	state={feedOnly ? 'ready' : articleState}
	reserved={{ width, height, name: 'feeds-failed', label: 'Feed and article failures', kind: 'tileStrip', emptyStyle: 'empty' }}
	partialNotes={trailingNotes}
	actionsOnTitle
	help={feedOnly ? GRID_HELP : []}
	{scriptless}>
	{#snippet actions()}
		{#if feedOnly && pinnedShown !== null}
			<PinChip label={dayMonth(pinnedShown)} onClear={() => { pinned = null; }} />
		{/if}
	{/snippet}
	{#if waiting}<p class="notes">{waiting}</p>{/if}
	{#if feedOnly}
		<p class="notes">{articleNote}</p>
		<FeedFailurePreview view={fallback} grid={feedDays}/>
	{:else if view}
		<p data-lede>{view.lede}</p>
		<FeedTiles {view} {width} {height} {tileMinPx} {readoutMaxShare} {minAttempts}/>
		{#if view.feedWaiting}<p class="notes">{view.feedWaiting}</p>{/if}
	{/if}
</Panel>
