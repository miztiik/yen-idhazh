<script lang="ts">
	/** What did each step before the answer do, as it happens? */
	import ChatDots from '$lib/components/ChatDots.svelte';
	import ChatStep from '$lib/components/ChatStep.svelte';
	import type { ShownTurn, StepName } from '$lib/chat/hold-conversation.svelte';
	import { dayMonth, downloadSize, plural, waited } from '$lib/format';
	import type { BrowserChatSettings } from '../../../../packages/curious-chat/src/declare-chat-config';

	let {
		turn,
		trace,
		download
	}: {
		turn: ShownTurn;
		trace: BrowserChatSettings['trace'];
		/** The model or helpers on their way down, while they are; `percent` is null while it starts. */
		download: { percent: number | null; mb: number } | null;
	} = $props();

	const answering = $derived(turn.phase === 'answering');
	let now = $state(performance.now());
	$effect(() => {
		if (!answering) return;
		const timer = setInterval(() => (now = performance.now()), 1000);
		return () => clearInterval(timer);
	});
	const live = (step: StepName) => turn.spans[step]?.to === null;
	const took = (step: StepName) => {
		const span = turn.spans[step];
		const ms = span ? (span.to ?? now) - span.from : 0;
		return ms >= 1000 ? waited(ms) : null;
	};

	// Only a model that plans is asked, so only it has something understood to show.
	const planned = $derived(turn.planning !== null || turn.plan?.model_reply != null);
	const planning = $derived(
		turn.planning ?? { reasoning: turn.plan?.reasoning ?? null, reply: turn.plan?.model_reply ?? '' }
	);
	const understood = $derived(
		turn.plan?.rewrite
			? `Understood as "${turn.plan.rewrite}"`
			: turn.plan?.intent
				? 'Understood'
				: 'Searched your words as typed'
	);
	const days = $derived.by(() => {
		const window = turn.window;
		if (!window) return 'the news';
		const span = window.from === window.to ? dayMonth(window.from) : `${dayMonth(window.from)} to ${dayMonth(window.to)}`;
		return turn.background ? `${span}, background from ${dayMonth(turn.background.from)}` : span;
	});
	const searched = $derived(
		turn.count !== null
			? 'Counted the headlines'
			: turn.outcome === 'declined'
				? `Searched ${days}: no story answers`
				: turn.sources.length === 0
					? `Searched ${days}: no stories`
					: `Searched ${days}: read ${turn.sources.length} of ${plural(turn.found ?? 0, 'story', 'stories')}`
	);
	const sentWords = $derived(
		(turn.sent ?? []).reduce((sum, message) => sum + message.content.split(/\s+/u).filter(Boolean).length, 0)
	);
	const thought = $derived(turn.writing?.reasoning ?? null);
	const step = $derived(
		turn.waiting
			? 'Finishing the last answer'
			: live('think')
				? 'Thinking'
				: live('read')
					? 'Reading the stories'
					: live('search')
						? 'Searching the news'
						: live('plan')
							? "Working out what you're asking"
							: answering && turn.answer === ''
								? 'Getting the model ready'
								: ''
	);
</script>

<p class="sr-only" role="status">{step}</p>
<div class="trace">
	{#if download && download.percent !== null}
		<p class="line">
			<span class="mark"><ChatDots /></span>Downloading once: {download.percent}% of {downloadSize(download.mb)}
		</p>
		<span class="bar" aria-hidden="true"><span style:inline-size="{download.percent}%"></span></span>
	{:else if turn.waiting || (answering && turn.answer === '' && !turn.spans.plan)}
		<p class="line"><span class="mark"><ChatDots /></span>{step}</p>
	{/if}

	{#if planned}
		<ChatStep
			label={live('plan') ? "Working out what you're asking" : understood}
			time={took('plan')}
			live={live('plan')}
			mode={trace.intent}
			lines={trace.lines}
			version={(planning.reasoning?.length ?? 0) + planning.reply.length}
		>
			{#if planning.reasoning}<p class="thought">{planning.reasoning}</p>{/if}
			{#if planning.reply}<p class="written">{planning.reply}</p>{/if}
		</ChatStep>
	{:else if live('plan')}
		<ChatStep label="Working out what you're asking" time={took('plan')} live mode={trace.intent} lines={trace.lines} />
	{/if}

	{#if turn.spans.search && turn.record.kind !== 'chat'}
		<ChatStep
			label={live('search') ? 'Searching the news' : searched}
			time={took('search')}
			live={live('search')}
			mode={trace.search}
			version={turn.sources.length}
		>
			{#if turn.plan?.searched.length}
				<p class="note">Searched for:</p>
				<ul>
					{#each turn.plan.searched as query, at (at)}<li>{query}</li>{/each}
				</ul>
			{/if}
			{#if turn.sources.length > 0}
				<p class="note">{turn.outcome === 'declined' ? 'The closest stories:' : 'Read:'}</p>
				<ol>
					{#each turn.sources as source (`${source.date}/${source.item_id}`)}
						<li>{source.title} <span class="note">{source.source_name} &middot; {dayMonth(source.date)}</span></li>
					{/each}
				</ol>
			{/if}
			{#if turn.found !== null && turn.found > turn.sources.length && turn.count === null}
				<p class="note">{plural(turn.found - turn.sources.length, 'more story', 'more stories')} found, not read.</p>
			{/if}
		</ChatStep>
	{/if}

	{#if turn.sent}
		<ChatStep
			label={live('read') ? 'Reading the stories' : `Sent the model ${sentWords.toLocaleString('en-GB')} words`}
			time={live('read') ? took('read') : null}
			live={live('read')}
			mode={trace.prompt}
			lines={trace.lines}
			version={turn.sent.length}
		>
			{#each turn.sent as message, at (at)}
				<p class="note">{message.role === 'system' ? 'Instructions' : 'Question and stories'}</p>
				<pre class="sent">{message.content}</pre>
			{/each}
		</ChatStep>
	{/if}

	{#if thought}
		<ChatStep
			label={live('think') ? 'Thinking' : `Thought${took('think') ? ` for ${took('think')}` : ''}`}
			time={live('think') ? took('think') : null}
			live={live('think')}
			mode={trace.thinking}
			lines={trace.lines}
			version={thought.length}
		>
			<p class="thought">{thought}</p>
		</ChatStep>
	{/if}
</div>

<style>
	.trace {
		display: flex;
		flex-direction: column;
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2rem;
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}
	.mark {
		display: inline-flex;
		justify-content: center;
		inline-size: 0.75rem;
	}
	.bar {
		display: block;
		inline-size: min(calc(100% - 0.75rem - var(--space-2)), 22rem);
		block-size: 0.25rem;
		margin-inline-start: calc(0.75rem + var(--space-2));
		overflow: hidden;
		border-radius: var(--radius-full);
		background: var(--color-rule);
	}
	.bar span {
		display: block;
		block-size: 100%;
		background: var(--gradient-wordmark);
	}
	/* The model's words and web text are shown as they are, never as markup. */
	.thought,
	.written {
		font-family: var(--font-reading);
		white-space: pre-wrap;
	}
	.sent {
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		padding: var(--space-2);
		font-family: var(--font-data);
		font-size: var(--text-xs);
		white-space: pre-wrap;
	}
	.note {
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}
	ul {
		padding-inline-start: var(--space-4);
		list-style: disc;
	}
	ol {
		padding-inline-start: var(--space-5);
		list-style: decimal;
	}
</style>
