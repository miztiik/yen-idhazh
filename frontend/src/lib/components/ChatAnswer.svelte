<script lang="ts">
	/** How is one question shown with its cited answer, the model's memory and the reader's verdict? */
	import { base } from '$app/paths';
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import { longDate } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';
	import { storyHref } from '$lib/links';
	import type { SentenceFlag } from '../../../../packages/digest-chat/src/check-answer';
	import type { ExportedTurn } from '../../../../packages/digest-chat/src/declare-chat-export';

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

	const FLAG_WORDS: Record<SentenceFlag, string> = {
		uncited_sentence: 'No story is cited for this.',
		unsupported_sentence: 'The cited story may not say this.',
		unsupported_number: 'A number here is not in the cited story.'
	};
	const REASONS: [NonNullable<Feedback['reason']>, string][] = [
		['wrong', 'Wrong'],
		['not_in_stories', 'Not in the stories'],
		['missed_something', 'Missed something'],
		['too_slow', 'Too slow']
	];

	// A count's sentence cites nothing; the headlines it counted are its sources.
	const numbered = $derived(
		turn.record.kind === 'count'
			? turn.sources.map((_, index) => index + 1)
			: [...new Set((turn.sentences ?? []).flatMap((sentence) => sentence.cites))].sort((a, b) => a - b)
	);
</script>

<article class="flex flex-col gap-3" aria-busy={turn.phase === 'finding' || turn.phase === 'writing'}>
	<h2 class="self-end rounded-lg bg-surface-sunken px-4 py-2 font-semibold text-text">{turn.record.question}</h2>
	<div class="panel flex flex-col gap-3 p-4">
		{#if turn.sentences}
			{#if turn.stopped}
				<p class="text-sm text-text-secondary">Stopped early, so the answer is incomplete.</p>
			{/if}
			<p class="measure text-text">
				{#each turn.sentences as sentence, at (at)}
					<span
						class={{ unconfirmed: sentence.flags.length > 0 }}
						title={sentence.flags.map((flag) => FLAG_WORDS[flag]).join(' ') || undefined}>{sentence.text}</span
					>{#each sentence.cites as number (number)}<a
							class="text-accent"
							href={storyHref(base, turn.sources[number - 1].date, turn.sources[number - 1].item_id)}
							title={turn.sources[number - 1].title}>[{number}]</a
						>{/each}{' '}
				{/each}
			</p>
			{#if turn.sentences.some((sentence) => sentence.flags.length > 0)}
				<p class="text-sm text-text-tertiary">Underlined sentences could not be confirmed in a cited story.</p>
			{/if}
			{#if numbered.length > 0}
				{#if turn.record.kind === 'count'}
					<p class="text-sm text-text-tertiary">The newest matches:</p>
				{/if}
				<ol class="flex flex-col gap-1 border-t border-rule pt-2 text-sm" aria-label="Sources">
					{#each numbered as number (number)}
						{@const story = turn.sources[number - 1]}
						<li>
							<span class="text-text-tertiary">[{number}]</span>
							<a class="text-accent underline" href={storyHref(base, story.date, story.item_id)}>{story.title}</a>
							<span class="text-text-tertiary">- {story.source_name}, {longDate(story.date)}</span>
						</li>
					{/each}
				</ol>
			{/if}
		{:else if turn.phase === 'finding'}
			<p role="status" class="text-text-secondary">Finding stories&hellip;</p>
		{:else if turn.phase === 'writing'}
			<p class="measure whitespace-pre-wrap text-text">{turn.streamed || 'Reading the stories\u2026'}</p>
		{:else}
			<p role="status" class="text-text-secondary">Could not answer: {turn.record.error}</p>
		{/if}

		{#if turn.memory}
			<aside class="rounded-lg bg-tint-warn p-3">
				<p class="text-sm font-semibold text-text">From the model's memory - no source, may be out of date</p>
				<p class="measure mt-1 whitespace-pre-wrap text-text">{turn.memory.text || '\u2026'}</p>
			</aside>
		{/if}

		{#if turn.phase === 'done'}
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<button
					type="button"
					class="chat-button"
					aria-label="Helpful"
					aria-pressed={turn.record.feedback?.thumb === 'up'}
					onclick={() => onrate('up', null)}><Icon id="thumbs-up" size={16} /></button
				>
				<button
					type="button"
					class="chat-button"
					aria-label="Not helpful"
					aria-pressed={turn.record.feedback?.thumb === 'down'}
					onclick={() => onrate('down', null)}><Icon id="thumbs-down" size={16} /></button
				>
				{#if turn.record.feedback?.thumb === 'down'}
					{#each REASONS as [reason, words] (reason)}
						<button
							type="button"
							class="chat-button"
							aria-pressed={turn.record.feedback.reason === reason}
							onclick={() => onrate('down', reason)}>{words}</button
						>
					{/each}
				{/if}
				{#if !turn.memory && canRecall && turn.record.kind === 'question'}
					<button type="button" class="chat-button" onclick={onrecall}>Also ask the model's memory</button>
				{/if}
			</div>
			<p class="text-sm text-text-tertiary">
				{turn.byCode
					? 'Answered without the model'
					: `Written by ${turn.writtenBy} on this device, which can misread a story: check the cited ones`}
				{#if turn.record.timings.first_word_ms !== null}
					&middot; first word after {(turn.record.timings.first_word_ms / 1000).toFixed(1)} s, {turn.record.timings
						.decode_tps ?? '-'} tokens a second
				{/if}
			</p>
		{/if}
	</div>
</article>

<style>
	.unconfirmed {
		text-decoration: underline dotted var(--color-text-tertiary);
		text-underline-offset: 0.25em;
	}
</style>
