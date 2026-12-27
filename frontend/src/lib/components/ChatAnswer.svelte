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
		{:else if turn.phase === 'writing'}
			{#if streamed}
				<p class="words">{streamed}<span class="caret" aria-hidden="true"></span></p>
			{:else}
				<p role="status" class="status">Thinking&hellip;</p>
			{/if}
		{:else if turn.phase === 'failed'}
			<p role="status" class="status">Couldn't answer: {turn.record.error}</p>
		{:else}
			<p role="status" class="status">{turn.phase === 'waiting' ? 'Getting the model' : 'Searching the digest'}&hellip;</p>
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
			{:else}
				<p role="status" class="status">{turn.memory.done ? NO_ANSWER : 'Thinking…'}</p>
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
