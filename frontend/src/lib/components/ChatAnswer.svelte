<script lang="ts">
	/** How is one question shown with the answer to it? */
	import { MediaQuery } from 'svelte/reactivity';
	import { base } from '$app/paths';
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import ChatRunLine from '$lib/components/ChatRunLine.svelte';
	import ChatSources from '$lib/components/ChatSources.svelte';
	import ChatTrace from '$lib/components/ChatTrace.svelte';
	import ChatTurnActions from '$lib/components/ChatTurnActions.svelte';
	import { dayMonth, plural } from '$lib/format';
	import { storyHref } from '$lib/links';
	import type { BrowserChatSettings } from '../../../../packages/curious-chat/src/declare-chat-config';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
	import { splitEmphasis } from '../../../../packages/curious-chat/src/emphasis';
	import { layOutAnswer } from '../../../../packages/curious-chat/src/lay-out-answer';
	import { orderCitedStories } from '../../../../packages/curious-chat/src/order-cited-stories';
	import { writeAnswerCopy } from '../../../../packages/curious-chat/src/write-answer-copy';

	type Feedback = NonNullable<ExportedTurn['feedback']>;

	let {
		turn,
		name,
		download,
		settings,
		canAsk,
		onrate,
		onwiden,
		onretry,
		onsave
	}: {
		turn: ShownTurn;
		/** What readers call the chat. */
		name: string;
		/** The model or helpers on their way down, while they are. */
		download: { percent: number | null; mb: number } | null;
		/** How each step is named and shown. */
		settings: BrowserChatSettings;
		/** False while another question is being answered. */
		canAsk: boolean;
		onrate: (thumb: Feedback['thumb'], reason: Feedback['reason']) => void;
		onwiden: () => void;
		onretry: () => void;
		onsave?: () => void;
	} = $props();

	const answered = $derived(turn.outcome !== 'count' && turn.outcome !== 'nothing_found');
	const blocks = $derived(answered ? layOutAnswer(turn.answer) : []);
	const ascending = (numbers: number[]) => [...numbers].sort((a, b) => a - b);
	const cited = $derived(ascending(orderCitedStories(turn.answer)));
	// An answer that cites nothing lists what it was written from, so it can still be checked.
	const uncited = $derived(
		(turn.outcome === 'answered' || turn.outcome === 'declined') && turn.phase === 'done' && cited.length === 0
	);
	// The listed stories' numbers in the prompt, in its order; the list and checks count them from 1. A count lists every match.
	const order = $derived(turn.outcome === 'count' || uncited ? turn.sources.map((_, index) => index + 1) : cited);
	// A list that grew under the words would push them about, so it arrives when the answer ends.
	const listed = $derived(turn.phase === 'done' && order.length > 0);
	const sourcesLabel = $derived(
		turn.outcome === 'count'
			? plural(order.length, 'newest match', 'newest matches')
			: turn.outcome === 'declined'
				? plural(order.length, 'closest story', 'closest stories')
				: plural(order.length, 'source', 'sources')
	);
	// Naming the days searched makes asking further back visibly change something.
	const searchedDays = $derived.by(() => {
		const window = turn.record.window;
		if (!window) return null;
		return window.from === window.to
			? dayMonth(window.from)
			: `${dayMonth(window.from)} to ${dayMonth(window.to)}`;
	});
	const nothingFound = $derived(
		searchedDays
			? `Nothing from ${searchedDays} answers that.`
			: `Those dates are outside what ${name} can search.`
	);
	// A model can write nothing at all, and a blank answer reads as broken.
	const wordless = $derived(turn.phase === 'done' && answered && turn.answer === '' && !turn.stopped);
	const notice = $derived(
		turn.outcome === 'nothing_found'
			? nothingFound
			: wordless
				? `${name} couldn't put an answer together. Try asking it another way.`
				: null
	);
	function copyText(): string {
		const sources = order.map((number) => {
			const { title, source_name, date, item_id } = turn.sources[number - 1];
			return { title, source_name, url: new URL(storyHref(base, date, item_id), location.href).href };
		});
		return writeAnswerCopy(notice ?? turn.answer, sources);
	}
	// A wide screen keeps the sources open beside the answer.
	const wide = new MediaQuery('(min-width: 64rem)');
</script>

{#snippet words(line: string)}
	{#each splitEmphasis(line) as run, at (at)}
		{#if run.mark === 'bold'}<strong>{run.text}</strong>{:else if run.mark === 'italic'}<em>{run.text}</em>{:else}{run.text}{/if}
	{/each}
{/snippet}

<article class="turn" aria-busy={turn.phase !== 'done' && turn.phase !== 'failed'}>
	<h2 class="question">{turn.record.question}</h2>

	<div class="answer">
		<ChatTrace {turn} {settings} {download} listed={order} />
		{#if turn.phase === 'failed'}
			<p role="status" class="status">That didn't work.</p>
			<p class="caption">{turn.record.error}</p>
		{:else if turn.phase === 'done' || turn.answer !== ''}
			{#if turn.newestDay}
				<p class="status">Today's stories aren't out yet. These are from {dayMonth(turn.newestDay)}.</p>
			{/if}
			<div class="body">
				{#if turn.outcome === 'count'}
					{#if turn.count !== null && turn.record.window}
						<p class="count">{turn.count.toLocaleString('en-GB')}</p>
					{/if}
					<p class="words">{turn.answer}</p>
				{:else if notice}
					<p class="words">{notice}</p>
				{:else}
					{#each blocks as block, at (at)}
						{#if block.list}
							<svelte:element this={block.start === undefined ? 'ul' : 'ol'} class="points" start={block.start}>
								{#each block.lines as line, row (row)}
									<li>{@render words(line)}</li>
								{/each}
							</svelte:element>
						{:else if block.heading}
							<h3 class="section">{@render words(block.lines[0])}</h3>
						{:else}
							<p class="words" class:lede={at === 0 && blocks.length > 1}>{@render words(block.lines[0])}</p>
						{/if}
					{/each}
				{/if}
				{#if turn.stopped}<p class="status">Stopped</p>{/if}
				{#if turn.cutOff}<p class="status">Cut off at the length limit</p>{/if}
			</div>
		{/if}
	</div>

	{#if listed}
		<div class="sources">
			<ChatSources sources={order.map((number) => turn.sources[number - 1])} label={sourcesLabel} open={wide.current} />
		</div>
	{:else if turn.phase === 'answering' && turn.sources.length > 0}
		<!-- Beside the steps on a wide screen, so the wait has something to read; the ranking step covers a narrow one. -->
		<aside class="sources reading">
			<p>Reading these</p>
			<ul>
				{#each turn.sources as source (`${source.date}/${source.item_id}`)}
					<li>{source.title}<span>{source.source_name} &middot; {dayMonth(source.date)}</span></li>
				{/each}
			</ul>
		</aside>
	{/if}

	{#if turn.phase === 'done'}
		<ChatTurnActions {turn} {canAsk} {copyText} {onrate} {onwiden} {onretry} {onsave}>
			{#if turn.count !== null || turn.record.model}
				<ChatRunLine
					model={turn.count === null ? turn.writtenBy : null}
					timings={turn.record.timings}
					rewrite={turn.record.trace?.query?.timings ?? null}
					totalMs={turn.record.total_ms}
				/>
			{/if}
		</ChatTurnActions>
	{:else if turn.phase === 'failed'}
		<ChatTurnActions {turn} {canAsk} {copyText} {onrate} {onwiden} {onretry} />
	{/if}
</article>

<style>
	.turn {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.question,
	.answer {
		font-size: var(--text-base);
		line-height: var(--leading-base);
		overflow-wrap: anywhere;
	}
	/* The reader's words sit in a quiet tint; the answer is read straight off the page. */
	.question {
		align-self: flex-end;
		max-inline-size: min(85%, 36rem);
		border-radius: var(--radius-xl);
		border-end-end-radius: var(--radius-sm);
		background: var(--color-tint-accent);
		padding: var(--space-2) var(--space-4);
		font-family: var(--font-reading);
	}
	.answer {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		container-type: inline-size;
		color: var(--color-text);
	}
	.words,
	.points {
		max-inline-size: var(--measure);
	}
	/* The first paragraph answers, so it reads a step larger. */
	.lede {
		font-size: var(--text-lg);
		line-height: var(--leading-lg);
	}
	/* A section heading: weight and space set it apart, and the lede stays the largest line. */
	.section {
		margin-block: var(--space-4) 0;
		max-inline-size: var(--measure);
		color: var(--color-text);
		font-size: var(--text-base);
		line-height: var(--leading-base);
		font-weight: 700;
	}
	.section:first-child {
		margin-block-start: 0;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.count {
		font-family: var(--font-reading);
		font-size: var(--text-3xl);
		font-weight: 700;
		line-height: var(--leading-3xl);
		font-variant-numeric: tabular-nums;
	}
	.points {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding-inline-start: var(--space-5);
		list-style: disc;
	}
	ol.points {
		list-style: decimal;
	}
	strong {
		font-weight: 700;
	}
	.status,
	.caption {
		color: var(--color-text-tertiary);
		font-size: var(--text-sm);
	}
	.caption {
		font-size: var(--text-xs);
	}
	.sources {
		container-type: inline-size;
	}
	.reading {
		display: none;
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
	}
	.reading li {
		padding-block: var(--space-1);
	}
	.reading p,
	.reading span {
		display: block;
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}
	/* A wide screen puts the sources beside the answer, which keeps its reading width. */
	@media (min-width: 64rem) {
		.turn {
			display: grid;
			grid-template-columns: minmax(0, var(--measure)) minmax(16rem, 1fr);
			grid-template-rows: auto auto 1fr;
			column-gap: var(--space-6);
		}
		.turn > :global(*) {
			grid-column: 1;
		}
		.question {
			justify-self: end;
		}
		.turn > .sources {
			grid-column: 2;
			grid-row: 1 / span 3;
			position: sticky;
			inset-block-start: calc(var(--header-height) + var(--space-3));
			align-self: start;
		}
		.reading {
			display: block;
		}
	}
</style>
