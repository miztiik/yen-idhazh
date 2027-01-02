<script lang="ts">
	/** What did each step of an answer do, as it happens? */
	import ChatChecks from '$lib/components/ChatChecks.svelte';
	import ChatDots from '$lib/components/ChatDots.svelte';
	import ChatRotatingWord from '$lib/components/ChatRotatingWord.svelte';
	import ChatStep from '$lib/components/ChatStep.svelte';
	import type { ShownTurn, StepName } from '$lib/chat/hold-conversation.svelte';
	import { dayMonth, downloadSize, plural, waited } from '$lib/format';
	import type { BrowserChatSettings } from '../../../../packages/curious-chat/src/declare-chat-config';
	import { showReasoning } from '../../../../packages/curious-chat/src/show-answer';
	import type { RankedStory } from '../../../../packages/curious-chat/src/summarise-ranking';

	let {
		turn,
		listed,
		settings,
		download
	}: {
		turn: ShownTurn;
		/** The listed sources' story numbers in the prompt, in list order. */
		listed: number[];
		settings: BrowserChatSettings;
		/** The model or helpers on their way down, while they are; `percent` is null while it starts. */
		download: { percent: number | null; mb: number } | null;
	} = $props();

	const trace = $derived(settings.trace);
	const words = $derived(settings.step_words);
	const seconds = $derived(settings.step_word_seconds);
	const answering = $derived(turn.phase === 'answering');
	// An open step stays open while the answer is made, then folds to its line.
	type StepSetting = Exclude<keyof BrowserChatSettings['trace'], 'passed_over' | 'lines'>;
	const modeOf = (step: StepSetting) => (!answering && trace[step] === 'open' ? 'folded' : trace[step]);
	let now = $state(performance.now());
	$effect(() => {
		// The check runs after the answer is done, and its time counts too.
		if (!answering && !turn.checking) return;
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
			? `Got it: "${turn.plan.rewrite}"`
			: turn.plan?.intent
				? 'Got it'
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
			: !turn.found
				? `Searched ${days}: no stories`
				: `Found ${plural(turn.found, 'story', 'stories')}, ${days}`
	);
	const ranked = $derived.by(() => {
		const ranking = turn.ranking;
		if (!ranking) return '';
		if (turn.outcome === 'declined') return `Nothing quite answers this; closest ${ranking.read.length} below`;
		return ranking.reranked
			? `Picked ${ranking.read.length} of ${turn.found ?? ranking.read.length}`
			: `Took the top ${ranking.read.length} by search match`;
	});
	// Why a story sits where it does: told again, older background, or its place in the search.
	const placed = ({ repeats, found }: RankedStory) =>
		repeats ? 'same event as one read' : found === null ? 'older background' : `search had it #${found}`;
	const countWords = (text: string) =>
		text.replace(/\[\d+\]/gu, '').split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
	const sentWords = $derived((turn.sent ?? []).reduce((sum, message) => sum + countWords(message.content), 0));
	const thought = $derived(turn.writing?.reasoning ? showReasoning(turn.writing.reasoning) : null);
	const raw = $derived(turn.writing?.reply ?? '');
	const wrote = $derived(`Wrote ${plural(countWords(turn.answer), 'word', 'words')}`);
	const pendingCheck = $derived(
		answering && turn.checkable && turn.sent !== null && turn.spans.write !== undefined && trace.checks !== 'hidden'
	);
	const step = $derived(
		turn.waiting
			? 'Finishing the last answer'
			: turn.checking
				? words.check[0]
				: live('write')
					? words.write[0]
					: live('think')
						? words.think[0]
						: live('read')
							? words.read[0]
							: live('rank')
								? words.rank[0]
								: live('search')
									? words.search[0]
									: live('plan')
										? words.plan[0]
										: answering && turn.answer === ''
											? words.load[0]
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
		<p class="line">
			<span class="mark"><ChatDots /></span>{#if turn.waiting}Finishing the last answer{:else}<ChatRotatingWord
					words={words.load}
					{seconds}
				/>{/if}
		</p>
	{/if}

	{#if planned}
		<ChatStep
			label={understood}
			words={words.plan}
			{seconds}
			icon="focus"
			tone={1}
			time={took('plan')}
			live={live('plan')}
			mode={modeOf('intent')}
			lines={trace.lines}
			version={(planning.reasoning?.length ?? 0) + planning.reply.length}
		>
			{#if planning.reasoning}<p class="thought">{showReasoning(planning.reasoning)}</p>{/if}
			{#if planning.reply}<p class="written">{planning.reply}</p>{/if}
		</ChatStep>
	{:else if live('plan')}
		<ChatStep words={words.plan} {seconds} time={took('plan')} live mode={modeOf('intent')} />
	{/if}

	{#if turn.spans.search && turn.record.kind !== 'chat'}
		<ChatStep
			label={searched}
			words={words.search}
			{seconds}
			icon="search"
			tone={3}
			time={took('search')}
			live={live('search')}
			mode={modeOf('search')}
		>
			{#if turn.plan?.searched.length}
				<p class="note">Searched for:</p>
				<ul>
					{#each turn.plan.searched as query, at (at)}<li>{query}</li>{/each}
				</ul>
			{/if}
		</ChatStep>
	{/if}

	{#snippet row(story: RankedStory)}
		<li>{story.title} <span class="note place">{story.source_name} &middot; {dayMonth(story.date)} &middot; {placed(story)}</span></li>
	{/snippet}
	{#if turn.ranking?.read.length}
		<ChatStep label={ranked} icon="shape-ranked" tone={7} time={took('rank')} mode={modeOf('rank')}>
			<p class="note">{turn.outcome === 'declined' ? 'The closest stories:' : 'Read, in the order picked:'}</p>
			<!-- Each number is the story's place in what the model was given; the sources and checks use it too. -->
			<ol>
				{#each turn.ranking.read as story (`${story.date}/${story.item_id}`)}{@render row(story)}{/each}
			</ol>
			{#if turn.ranking.passed.length > 0}
				<p class="note">Close, but left out:</p>
				<ul>
					{#each turn.ranking.passed as story (`${story.date}/${story.item_id}`)}{@render row(story)}{/each}
				</ul>
			{/if}
			{#if turn.ranking.others > 0}
				<p class="note">{plural(turn.ranking.others, 'other story was', 'other stories were')} less relevant.</p>
			{/if}
			{#if turn.ranking.reranked}<p class="note">Picked for relevance and variety.</p>{/if}
		</ChatStep>
	{:else if live('rank') && turn.plan}
		<ChatStep words={words.rank} {seconds} time={took('rank')} live mode={modeOf('rank')} />
	{/if}

	{#if turn.sent}
		<ChatStep
			label="Gave it {plural(turn.sources.length, 'story', 'stories')}, {sentWords.toLocaleString('en-GB')} words"
			words={words.read}
			{seconds}
			icon="layers"
			tone={6}
			time={live('read') ? took('read') : null}
			live={live('read')}
			mode={modeOf('prompt')}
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
			label={`Thought${took('think') ? ` for ${took('think')}` : ''}`}
			words={words.think}
			{seconds}
			icon="curious-chat"
			tone={5}
			time={live('think') ? took('think') : null}
			live={live('think')}
			mode={modeOf('thinking')}
			lines={trace.lines}
			version={thought.length}
		>
			<p class="thought">{thought}</p>
		</ChatStep>
	{/if}

	{#if raw && turn.sent}
		{#if trace.raw_reply === 'hidden'}
			<ChatStep label={wrote} words={words.write} {seconds} icon="summaries" tone={0} time={took('write')}
				live={live('write')} mode="folded" />
		{:else}
			<!-- The answer streams below, so its raw words open only once it is written. -->
			<ChatStep
				label={wrote}
				words={words.write}
				{seconds}
				icon="summaries"
				tone={0}
				time={took('write')}
				live={live('write')}
				mode={live('write') ? 'hidden' : modeOf('raw_reply')}
				lines={trace.lines}
				version={raw.length}
			>
				<p class="note">The model's exact words:</p>
				<pre class="raw">{raw}</pre>
			</ChatStep>
		{/if}
	{/if}

	{#if turn.checking || turn.checks}
		<ChatChecks sentences={turn.checks} checking={turn.checking} {listed} time={took('check')} mode={modeOf('checks')}
			{settings} />
	{:else if pendingCheck}
		<ChatStep label="Then a check of each claim" icon="shield" tone={2} mode="folded" />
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
	.sent,
	.raw {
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
	ul,
	ol {
		padding-inline-start: var(--space-5);
		list-style: disc;
	}
	ol {
		list-style: decimal;
		font-variant-numeric: tabular-nums;
	}
	/* Where each listed story is from and where the search had it, on a line under its title. */
	.place {
		display: block;
	}
</style>
