<script lang="ts">
	/** How is one question shown with the answer to it? */
	import { base } from '$app/paths';
	import type { HeldChatModel } from '$lib/chat/hold-chat-model.svelte';
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import ChatRunLine from '$lib/components/ChatRunLine.svelte';
	import ChatSources from '$lib/components/ChatSources.svelte';
	import ChatStages from '$lib/components/ChatStages.svelte';
	import ChatTrace from '$lib/components/ChatTrace.svelte';
	import ChatTurnActions from '$lib/components/ChatTurnActions.svelte';
	import { dayMonth } from '$lib/format';
	import { storyHref } from '$lib/links';
	import { decideOutcome } from '../../../../packages/curious-chat/src/decide-outcome';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
	import { orderCitedStories } from '../../../../packages/curious-chat/src/order-cited-stories';
	import { writeAnswerCopy } from '../../../../packages/curious-chat/src/write-answer-copy';

	type Feedback = NonNullable<ExportedTurn['feedback']>;

	let {
		turn,
		helperPercent,
		loading,
		canAsk,
		onrate,
		onwiden,
		onretry,
		onsave
	}: {
		turn: ShownTurn;
		helperPercent: number | null;
		/** The model on its way down, while one is. */
		loading: Extract<HeldChatModel['status'], { kind: 'loading' }> | null;
		/** False while another question is being answered. */
		canAsk: boolean;
		onrate: (thumb: Feedback['thumb'], reason: Feedback['reason']) => void;
		onwiden: () => void;
		onretry: () => void;
		onsave?: () => void;
	} = $props();

	const supported = $derived(decideOutcome(turn.sentences).shown);
	// The stories in the order the reader meets them, so the first is [1]. A count and the closest
	// stories cite nothing, so they list every story, the quoted ones first.
	const order = $derived.by(() => {
		const all = turn.sources.map((_, index) => index + 1);
		if (turn.outcome === 'count') return all;
		if (turn.outcome === 'related') return [...new Set([...turn.quotes.map((quote) => quote.story), ...all])];
		return orderCitedStories(supported);
	});
	const shown = $derived(new Map(order.map((number, index) => [number, index + 1])));
	const caption = $derived(
		turn.outcome === 'count' ? 'Newest matches' : turn.outcome === 'related' ? 'Closest stories' : ''
	);
	// Without the checking models nothing the model writes can be shown.
	const unchecked = $derived(turn.record.trace?.helpers.verifier === null);
	// Both honest non-answers name the days searched, so asking further back visibly changes something.
	const searched = $derived(
		turn.record.window
			? `in the stories from ${dayMonth(turn.record.window.from)} to ${dayMonth(turn.record.window.to)}`
			: null
	);
	const notConfirmed = $derived(
		unchecked
			? "The checking tools didn't load, so no answer is shown. These stories come closest."
			: `I couldn't confirm an answer ${searched ?? 'to that'}. These stories come closest.`
	);
	const nothingFound = $derived(
		searched
			? `I didn't find that ${searched}. Try other words, or look further back.`
			: 'Those dates are outside what chat can search.'
	);
	const inShownOrder = (cites: number[]) => [...cites].sort((a, b) => shown.get(a)! - shown.get(b)!);
	// An overview is one story a sentence, so it reads as a list.
	const listed = $derived(turn.outcome === 'answered' && turn.record.kind === 'overview');

	function copyText(): string {
		const numbers = (cites: number[]) => inShownOrder(cites).map((number) => shown.get(number)!);
		const sentences = supported.map((sentence) => ({ text: sentence.text, cites: numbers(sentence.cites) }));
		const note = turn.outcome === 'count' ? turn.record.answer : nothingFound;
		const paragraphs =
			turn.outcome === 'answered'
				? listed
					? sentences.map((sentence) => [sentence])
					: [sentences]
				: turn.outcome === 'related'
					? [
							[{ text: notConfirmed, cites: [] }],
							...turn.quotes.map((quote) => [{ text: `"${quote.text}"`, cites: numbers([quote.story]) }])
						]
					: [[{ text: note, cites: [] }]];
		const sources = order.map((number) => {
			const { title, source_name, date, item_id } = turn.sources[number - 1];
			return { title, source_name, url: new URL(storyHref(base, date, item_id), location.href).href };
		});
		return writeAnswerCopy(paragraphs, sources);
	}
</script>

{#snippet cite(number: number)}
	{@const story = turn.sources[number - 1]}
	<a
		class="cite-mark"
		href={storyHref(base, story.date, story.item_id)}
		target="_blank"
		rel="noopener"
		aria-label="Source {shown.get(number)}: {story.title} (opens in a new tab)"
		title={story.title}>{shown.get(number)}</a
	>
{/snippet}

<article class="turn" aria-busy={turn.phase !== 'done' && turn.phase !== 'failed'}>
	<h2 class="question">{turn.record.question}</h2>

	<div class="answer">
		{#if turn.phase === 'failed'}
			<p role="status" class="status">That one didn't work.</p>
			<p class="caption">{turn.record.error}</p>
		{:else if turn.outcome === null}
			<ChatStages {turn} {helperPercent} {loading} />
			{#if turn.sources.length > 0}
				<ChatSources
					sources={turn.sources}
					order={turn.sources.map((_, index) => index + 1)}
					caption="Reading these stories"
					numbered={false}
				/>
			{/if}
		{:else}
			{#if turn.phase === 'done' && turn.record.trace && turn.outcome !== 'count'}
				<ChatTrace trace={turn.record.trace} read={turn.sources.length} />
			{/if}
			<div class={['said', { beside: order.length > 0 && turn.outcome !== 'count' }]}>
				<div class="body">
					{#if turn.outcome === 'count'}
						{#if turn.count !== null && turn.record.window}
							<p class="count">{turn.count.toLocaleString('en-GB')}</p>
						{/if}
						<p class="words">{turn.record.answer}</p>
					{:else if turn.outcome === 'answered'}
						{#if listed}
							<ul class="rows">
								{#each supported as sentence, at (at)}
									<li>
										<span class="marks"
											>{#each inShownOrder(sentence.cites) as number (number)}{@render cite(number)}{/each}</span
										>
										<span>{sentence.text}</span>
									</li>
								{/each}
							</ul>
						{:else}
							<p class="words">
								{#each supported as sentence, at (at)}
									{@const last = sentence.text.lastIndexOf(' ') + 1}
									<!-- A sentence's last word and its numbers wrap together, so a number never starts a line. -->
									{sentence.text.slice(0, last)}<span class="keep"
										>{sentence.text.slice(last)}{#each inShownOrder(sentence.cites) as number (number)}{@render cite(
												number
											)}{/each}</span
									>{' '}
								{/each}
							</p>
						{/if}
						{#if turn.leftOut > 0}
							<p class="status">Some of the draft couldn't be checked against the stories, so it's left out.</p>
						{/if}
					{:else if turn.outcome === 'related'}
						<p class="words">{notConfirmed}</p>
						<ul class="quotes">
							{#each turn.quotes as quote, at (at)}
								<li>{@render cite(quote.story)} <q>{quote.text}</q></li>
							{/each}
						</ul>
					{:else}
						<p class="words">{nothingFound}</p>
					{/if}
					{#if turn.stopped}<p class="status">Stopped early</p>{/if}
					{#if turn.cutOff}<p class="status">Cut off at the length limit</p>{/if}
				</div>
				{#if order.length > 0}
					<ChatSources sources={turn.sources} {order} {caption} />
				{/if}
			</div>
		{/if}
	</div>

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
	.said {
		display: grid;
		gap: var(--space-3);
	}
	/* Where the answer has room, its stories sit beside it. */
	@container (min-width: 60rem) {
		.said.beside {
			grid-template-columns: minmax(0, var(--measure)) minmax(16rem, 1fr);
			align-items: start;
			gap: var(--space-6);
		}
	}
	.words {
		max-inline-size: var(--measure);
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
	.rows,
	.quotes {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		max-inline-size: var(--measure);
	}
	/* Each story's number stands in a column of its own, before its sentence. */
	.rows li {
		display: grid;
		grid-template-columns: 1.75rem minmax(0, 1fr);
		align-items: start;
	}
	.marks {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.125rem;
		padding-block-start: 0.3rem;
	}
	.quotes li {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		border-inline-start: 2px solid var(--color-rule-strong);
		padding-inline-start: var(--space-3);
		color: var(--color-text-secondary);
	}
	.keep {
		white-space: nowrap;
	}
	.words .cite-mark,
	.quotes .cite-mark {
		margin-inline-start: 0.125rem;
		vertical-align: 0.3em;
	}
	.status,
	.caption {
		color: var(--color-text-tertiary);
		font-size: var(--text-sm);
	}
	.caption {
		font-size: var(--text-xs);
	}
</style>
