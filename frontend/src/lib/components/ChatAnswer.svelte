<script lang="ts">
	/** How is one question shown with the answer to it? */
	import { base } from '$app/paths';
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import ChatRunLine from '$lib/components/ChatRunLine.svelte';
	import ChatSources from '$lib/components/ChatSources.svelte';
	import ChatTurnActions from '$lib/components/ChatTurnActions.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { storyHref } from '$lib/links';
	import { sourceTone } from '$lib/reader-tones';
	import type { SentenceFlag } from '../../../../packages/curious-chat/src/check-answer';
	import { cleanStreamedText } from '../../../../packages/curious-chat/src/clean-streamed-text';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
	import { orderCitedStories } from '../../../../packages/curious-chat/src/order-cited-stories';

	type Feedback = NonNullable<ExportedTurn['feedback']>;

	let {
		turn,
		canRecall,
		onrecall,
		onrate
	}: {
		turn: ShownTurn;
		canRecall: boolean;
		onrecall: () => void;
		onrate: (thumb: Feedback['thumb'], reason: Feedback['reason']) => void;
	} = $props();

	// A model that ran out of room while thinking, or was stopped first, leaves nothing to show.
	const NO_ANSWER = "The model didn't write an answer.";

	const WAITS: Partial<Record<ShownTurn['phase'], string>> = {
		waiting: 'Getting the model',
		finding: 'Searching the digest'
	};
	// Each dot's turn, as the grid lists them: the bottom row first, the right column leading.
	const DOT_ORDER = [7, 6, 5, 4, 3, 2, 1, 0];

	const FLAG_WORDS: Record<SentenceFlag, string> = {
		uncited_sentence: 'No story is cited for this.',
		unsupported_sentence: 'The cited story may not say this.',
		unsupported_number: 'A number here is not in the cited story.'
	};

	// A count's sentence cites nothing; the headlines it counted are its sources.
	const order = $derived(
		turn.record.kind === 'count'
			? turn.sources.map((_, index) => index + 1)
			: orderCitedStories(turn.sentences ?? [])
	);
	const shown = $derived(new Map(order.map((number, index) => [number, index + 1])));
	const unconfirmed = $derived((turn.sentences ?? []).filter((sentence) => sentence.flags.length > 0).length);
	const streamed = $derived(cleanStreamedText(turn.streamed));
	const inShownOrder = (cites: number[]) => [...cites].sort((a, b) => shown.get(a)! - shown.get(b)!);
</script>

<!-- Decoration beside a waiting sentence: dots that fill and drain for as long as it waits. -->
{#snippet dots()}
	<span class="dots" aria-hidden="true">
		{#each DOT_ORDER as step, at (step)}
			<span style:--step={step} style:--col={at % 2} style:--row={Math.floor(at / 2)}></span>
		{/each}
	</span>
{/snippet}

<article class="turn" aria-busy={turn.phase !== 'done' && turn.phase !== 'failed'}>
	<h2 class="question">{turn.record.question}</h2>

	<div class="answer">
		{#if turn.sentences}
			<div class={['said', { beside: order.length > 0 }]}>
				<div>
					{#if turn.sentences.length === 0}<p class="status">{NO_ANSWER}</p>{/if}
					<p class="words">
						{#each turn.sentences as sentence, at (at)}
							{@const flags = sentence.flags.map((flag) => FLAG_WORDS[flag]).join(' ') || undefined}
							{@const last = sentence.text.lastIndexOf(' ') + 1}
							<!-- A sentence's last word and its numbers wrap together, so a number never starts a line. -->
							<span class={{ unconfirmed: sentence.flags.length > 0 }} title={flags}>{sentence.text.slice(0, last)}</span
							><span class="keep"
								><span class={{ unconfirmed: sentence.flags.length > 0 }} title={flags}
									>{sentence.text.slice(last)}</span
								>{#each inShownOrder(sentence.cites) as number (number)}{@const story = turn.sources[number - 1]}<a
										class="cite-mark"
										style:--cite-fill={sourceTone(story.source_id).bg}
										style:--cite-text={sourceTone(story.source_id).text}
										href={storyHref(base, story.date, story.item_id)}
										aria-label="Source {shown.get(number)}: {story.title}"
										title={story.title}>{shown.get(number)}</a
									>{/each}</span
							>{' '}
						{/each}
					</p>
					{#if turn.stopped}<p class="status">Stopped early</p>{/if}
					{#if turn.cutOff}<p class="status">Cut off at the length limit</p>{/if}
				</div>
				{#if order.length > 0}
					<ChatSources sources={turn.sources} {order} caption={turn.record.kind === 'count' ? 'Newest matches' : ''} />
				{/if}
			</div>
		{:else if turn.phase === 'failed'}
			<p role="status" class="status">Couldn't answer: {turn.record.error}</p>
		{:else if streamed}
			<p class="words">{streamed}<span class="caret" aria-hidden="true"></span></p>
		{:else}
			<!-- One line for every wait, so the dots keep moving while its words change. -->
			<p role="status" class="status waiting">{@render dots()}{WAITS[turn.phase] ?? 'Thinking'}</p>
		{/if}
	</div>

	{#if turn.phase === 'done'}
		<ChatRunLine
			model={turn.byCode ? null : turn.writtenBy}
			timings={turn.record.timings}
			totalMs={turn.record.total_ms}
		/>
		<ChatTurnActions
			{turn}
			{unconfirmed}
			canRecall={!turn.memory && canRecall && turn.record.kind === 'question'}
			{onrecall}
			{onrate}
		/>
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
				<p role="status" class="status waiting">{@render dots()}Thinking</p>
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
		border-radius: var(--radius-xl);
		padding: var(--space-3);
		font-size: var(--text-base);
		line-height: var(--leading-base);
		overflow-wrap: anywhere;
	}
	.question {
		align-self: flex-end;
		max-inline-size: min(85%, 90ch);
		border-end-end-radius: var(--radius-sm);
		background: var(--color-accent);
		color: var(--color-on-accent);
		font-family: var(--font-reading);
		font-weight: 500;
	}
	.answer,
	.memory {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		border-end-start-radius: var(--radius-sm);
		color: var(--color-text);
	}
	.answer {
		container-type: inline-size;
		border: 1px solid var(--color-rule);
		background: var(--color-surface);
		box-shadow: var(--shadow-sm);
	}
	.memory {
		gap: var(--space-2);
		border: 1px solid transparent;
		background:
			linear-gradient(var(--color-surface), var(--color-surface)) padding-box,
			var(--gradient-wordmark) border-box;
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
	/* Where the bubble is wide, its stories sit beside the answer and take the room left. */
	@container (min-width: 60rem) {
		.said.beside {
			grid-template-columns: minmax(0, 90ch) minmax(18rem, 1fr);
			align-items: start;
			gap: var(--space-5);
		}
	}
	.words {
		max-inline-size: 90ch;
	}
	.keep {
		white-space: nowrap;
	}
	.words .cite-mark {
		margin-inline-start: 0.125rem;
		vertical-align: 0.15em;
	}
	.unconfirmed {
		text-decoration: underline dotted var(--band-medium);
		text-decoration-thickness: 2px;
		text-underline-offset: 0.3em;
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
	.dots {
		display: grid;
		flex: none;
		grid-template-columns: repeat(2, 0.25rem);
		grid-auto-rows: 0.25rem;
		gap: 0.125rem 0.25rem;
		/* A dot drops in at the top edge and leaves at the bottom one. */
		overflow: hidden;
		/* Centred on the capitals rather than on the line box. */
		position: relative;
		inset-block-start: 0.0625rem;
	}
	/* Each dot drops into place, waits, then drops out, a twentieth after the one before: the grid
	   fills, holds all eight, empties and fills again. */
	.dots span {
		/* This dot's place in the mark, so each shows its own patch of one gradient. */
		--x: calc(var(--col) * -0.5rem);
		--y: calc(var(--row) * -0.375rem);
		border-radius: var(--radius-full);
		/* The logo's gradient. With motion reduced it lies still across the whole mark. */
		background: var(--gradient-wordmark) var(--x) var(--y) / 0.75rem 1.375rem no-repeat;
		/* What shows when motion is reduced: every dot in place, evenly lit. */
		opacity: 0.5;
		animation:
			dot-fill var(--dur-shimmer) ease-in-out infinite,
			dot-flow calc(var(--dur-shimmer) * 2) ease-in-out infinite alternate;
		animation-delay: calc((var(--step) - 20) * var(--dur-shimmer) / 20), 0s;
	}
	/* The gradient drifts gently across the mark, as the logo's does in the bar. It is a quarter
	   larger than the mark, so the dots show most of its colours at once. */
	@keyframes dot-flow {
		from {
			background-size: 0.9375rem 1.71875rem;
			background-position: var(--x) var(--y);
		}
		to {
			background-size: 0.9375rem 1.71875rem;
			background-position: calc(var(--x) - 0.1875rem) calc(var(--y) - 0.34375rem);
		}
	}
	@keyframes dot-fill {
		0% {
			opacity: 0.4;
			transform: translateY(-0.75rem);
		}
		10%,
		55% {
			opacity: 1;
			transform: translateY(0);
		}
		65% {
			opacity: 0;
			transform: translateY(0.75rem);
		}
		100% {
			opacity: 0;
			transform: translateY(-0.75rem);
		}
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
