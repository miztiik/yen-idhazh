<script lang="ts">
	/** How is one question shown with the answer to it? */
	import { base } from '$app/paths';
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import ChatDots from '$lib/components/ChatDots.svelte';
	import ChatRunLine from '$lib/components/ChatRunLine.svelte';
	import ChatSources from '$lib/components/ChatSources.svelte';
	import ChatStages from '$lib/components/ChatStages.svelte';
	import ChatTrace from '$lib/components/ChatTrace.svelte';
	import ChatTurnActions from '$lib/components/ChatTurnActions.svelte';
	import { dayMonth } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';
	import { storyHref } from '$lib/links';
	import { decideOutcome } from '../../../../packages/curious-chat/src/decide-outcome';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
	import { orderCitedStories } from '../../../../packages/curious-chat/src/order-cited-stories';

	type Feedback = NonNullable<ExportedTurn['feedback']>;

	let {
		turn,
		helperPercent,
		canRecall,
		canAsk,
		onrecall,
		onrate,
		onwiden,
		onretry
	}: {
		turn: ShownTurn;
		helperPercent: number | null;
		canRecall: boolean;
		/** False while another question is being answered. */
		canAsk: boolean;
		onrecall: () => void;
		onrate: (thumb: Feedback['thumb'], reason: Feedback['reason']) => void;
		onwiden: () => void;
		onretry: () => void;
	} = $props();

	// A model that ran out of room while thinking, or was stopped first, leaves nothing to show.
	const NO_ANSWER = "The model didn't write an answer.";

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
			<ChatStages {turn} {helperPercent} />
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
						<p class="words">{turn.record.answer}</p>
					{:else if turn.outcome === 'answered'}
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
		{#if turn.byCode || turn.record.model}
			<ChatRunLine
				model={turn.byCode ? null : turn.writtenBy}
				timings={turn.record.timings}
				totalMs={turn.record.total_ms}
			/>
		{/if}
		<ChatTurnActions
			{turn}
			canRecall={!turn.memory && canRecall && turn.record.kind === 'question'}
			{canAsk}
			{onrecall}
			{onrate}
			{onwiden}
			{onretry}
		/>
	{:else if turn.phase === 'failed'}
		<ChatTurnActions {turn} canRecall={false} {canAsk} {onrecall} {onrate} {onwiden} {onretry} />
	{/if}

	{#if turn.memory}
		<aside class="memory" aria-label="From the model, not the digest">
			<p class="memory-head">
				<Icon id="sparkle" size={14} /> From the model, not the digest <span class="tag">No sources</span>
			</p>
			{#if turn.memory.text}
				<p class="words">{turn.memory.text}{#if !turn.memory.done}<span class="caret" aria-hidden="true"></span>{/if}</p>
			{:else if turn.memory.done}
				<p role="status" class="status">{NO_ANSWER}</p>
			{:else}
				<p role="status" class="status waiting"><ChatDots />Thinking</p>
			{/if}
			{#if turn.memory.cutOff}<p class="status">Cut off at the length limit</p>{/if}
			<p class="caption">May be out of date.</p>
		</aside>
		{#if turn.memory.timings}
			<ChatRunLine model={turn.writtenBy} timings={turn.memory.timings} />
		{/if}
	{/if}
</article>

<style>
	.turn {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.question,
	.answer,
	.memory {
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
	.answer,
	.memory {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		color: var(--color-text);
	}
	.answer {
		container-type: inline-size;
	}
	.memory {
		gap: var(--space-2);
		border: 1px solid transparent;
		border-radius: var(--radius-xl);
		border-end-start-radius: var(--radius-sm);
		background:
			linear-gradient(var(--color-surface), var(--color-surface)) padding-box,
			var(--gradient-wordmark) border-box;
		padding: var(--space-3);
	}
	.memory-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.tag {
		border-radius: var(--radius-full);
		background: var(--color-tint-warn);
		padding-inline: var(--space-2);
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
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
	.quotes {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		max-inline-size: var(--measure);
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
	.body .cite-mark {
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
	.waiting {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.caret {
		display: inline-block;
		inline-size: 0.5rem;
		block-size: 1em;
		margin-inline-start: 0.15rem;
		border-radius: var(--radius-sm);
		background: var(--color-accent);
		vertical-align: -0.15em;
		animation: blink 1s steps(2, start) infinite;
	}
	@keyframes blink {
		to {
			visibility: hidden;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.caret {
			animation: none;
		}
	}
</style>
