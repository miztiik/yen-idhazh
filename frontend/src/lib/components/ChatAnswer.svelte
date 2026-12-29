<script lang="ts">
	/** How is one question shown with the answer to it? */
	import { base } from '$app/paths';
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import ChatChecks from '$lib/components/ChatChecks.svelte';
	import ChatRunLine from '$lib/components/ChatRunLine.svelte';
	import ChatSources from '$lib/components/ChatSources.svelte';
	import ChatStep from '$lib/components/ChatStep.svelte';
	import ChatTrace from '$lib/components/ChatTrace.svelte';
	import ChatTurnActions from '$lib/components/ChatTurnActions.svelte';
	import { dayMonth, plural } from '$lib/format';
	import { storyHref } from '$lib/links';
	import type { BrowserChatSettings } from '../../../../packages/curious-chat/src/declare-chat-config';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
	import { layOutAnswer, type AnswerSpan } from '../../../../packages/curious-chat/src/lay-out-answer';
	import { orderCitedStories } from '../../../../packages/curious-chat/src/order-cited-stories';
	import { writeAnswerCopy } from '../../../../packages/curious-chat/src/write-answer-copy';

	type Feedback = NonNullable<ExportedTurn['feedback']>;

	let {
		turn,
		name,
		download,
		trace,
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
		/** Which steps are shown, and how. */
		trace: BrowserChatSettings['trace'];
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
	// Numbered as in the prompt, so the sources, checks and the model's own words agree. A count lists every match.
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
	// A sentence's last word and its numbers wrap together, so a number never starts a line.
	const lastWord = (text: string) => text.trimEnd().lastIndexOf(' ') + 1;

	function copyText(): string {
		const sources = order.map((number) => {
			const { title, source_name, date, item_id } = turn.sources[number - 1];
			return { title, source_name, url: new URL(storyHref(base, date, item_id), location.href).href };
		});
		return writeAnswerCopy(notice ?? turn.answer, order, sources);
	}
</script>

{#snippet cite(number: number)}
	{@const story = turn.sources[number - 1]}
	<a
		class="cite-mark"
		href={storyHref(base, story.date, story.item_id)}
		target="_blank"
		rel="noopener"
		aria-label="Source {number}: {story.title} (opens in a new tab)"
		title={story.title}>{number}</a
	>
{/snippet}

{#snippet words(spans: AnswerSpan[])}
	{#each spans as span, at (at)}
		{#if span.cites.length > 0}
			{span.text.slice(0, lastWord(span.text))}<span class="keep"
				>{span.text.slice(lastWord(span.text)).trimEnd()}{#each ascending(span.cites) as number (number)}{@render cite(
						number
					)}{/each}</span
			>
		{:else}
			{span.text}
		{/if}
	{/each}
{/snippet}

<article class="turn" aria-busy={turn.phase !== 'done' && turn.phase !== 'failed'}>
	<h2 class="question">{turn.record.question}</h2>

	<div class="answer">
		<ChatTrace {turn} {trace} {download} />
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
							<ul class="points">
								{#each block.lines as line, row (row)}
									<li>{@render words(line)}</li>
								{/each}
							</ul>
						{:else}
							<p class="words">{@render words(block.lines[0])}</p>
						{/if}
					{/each}
				{/if}
				{#if turn.stopped}<p class="status">Stopped</p>{/if}
				{#if turn.cutOff}<p class="status">Cut off at the length limit</p>{/if}
			</div>
			{#if listed}
				<ChatSources sources={turn.sources} {order} label={sourcesLabel} />
			{/if}
			<ChatChecks sentences={turn.checks} checking={turn.checking} {trace} />
			{#if turn.writing?.reply && trace.raw_reply !== 'hidden'}
				<ChatStep
					label="The model's exact words"
					live={turn.phase !== 'done'}
					mode={trace.raw_reply}
					lines={trace.lines}
					version={turn.writing.reply.length}
				>
					<pre class="raw">{turn.writing.reply}</pre>
				</ChatStep>
			{/if}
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
	.words,
	.points {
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
	.points {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding-inline-start: var(--space-5);
		list-style: disc;
	}
	.keep {
		white-space: nowrap;
	}
	.raw {
		font-family: var(--font-data);
		font-size: var(--text-xs);
		white-space: pre-wrap;
	}
	.words .cite-mark,
	.points .cite-mark {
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
