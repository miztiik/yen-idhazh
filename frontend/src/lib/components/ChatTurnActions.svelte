<script lang="ts">
	/** What can a reader do with an answer, and how was it made? */
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import type { ExportedTurn } from '../../../../packages/digest-chat/src/declare-chat-export';
	import { describeAnswerRun } from '../../../../packages/digest-chat/src/describe-answer-run';

	type Feedback = NonNullable<ExportedTurn['feedback']>;

	let {
		turn,
		unconfirmed,
		canRecall,
		onrecall,
		onrate
	}: {
		turn: ShownTurn;
		unconfirmed: number;
		canRecall: boolean;
		onrecall: () => void;
		onrate: (thumb: Feedback['thumb'], reason: Feedback['reason']) => void;
	} = $props();

	const REASONS: [NonNullable<Feedback['reason']>, string][] = [
		['wrong', 'Wrong'],
		['not_in_stories', 'Not in the stories'],
		['missed_something', 'Missed something'],
		['too_slow', 'Too slow']
	];

	const run = $derived(
		describeAnswerRun(turn.byCode ? null : turn.writtenBy, turn.record.timings, turn.record.total_ms)
	);
</script>

<div class="actions">
	<button
		type="button"
		class="round-button"
		aria-label="Helpful"
		aria-pressed={turn.record.feedback?.thumb === 'up'}
		onclick={() => onrate('up', null)}><Icon id="thumbs-up" size={14} /></button
	>
	<button
		type="button"
		class="round-button"
		aria-label="Not helpful"
		aria-pressed={turn.record.feedback?.thumb === 'down'}
		onclick={() => onrate('down', null)}><Icon id="thumbs-down" size={14} /></button
	>
	{#if canRecall}
		<button type="button" class="ask-model" onclick={onrecall}><Icon id="sparkle" size={14} /> Ask the model</button>
	{/if}
	{#if unconfirmed > 0}
		<span class="unconfirmed-count" title="Underlined sentences could not be confirmed in a cited story"
			>{unconfirmed} unconfirmed</span
		>
	{/if}
	<span class="run">{run}</span>
</div>

{#if turn.record.feedback?.thumb === 'down'}
	<div class="reasons" role="group" aria-label="What was wrong">
		{#each REASONS as [reason, words] (reason)}
			<button type="button" aria-pressed={turn.record.feedback.reason === reason} onclick={() => onrate('down', reason)}
				>{words}</button
			>
		{/each}
	</div>
{/if}

<style>
	.actions,
	.reasons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.ask-model {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		block-size: 1.75rem;
		border: 0;
		border-radius: var(--radius-full);
		background: var(--gradient-wordmark);
		padding-inline: var(--space-3);
		color: var(--color-bg);
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
	}
	.ask-model:hover {
		filter: brightness(1.1);
	}
	.unconfirmed-count {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}
	.unconfirmed-count::before {
		content: '';
		inline-size: 0.5rem;
		block-size: 0.5rem;
		border-radius: var(--radius-full);
		background: var(--band-medium);
	}
	.run {
		margin-inline-start: auto;
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}
	.reasons button {
		block-size: 1.75rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: transparent;
		padding-inline: var(--space-3);
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		cursor: pointer;
	}
	.reasons button[aria-pressed='true'] {
		border-color: var(--color-accent);
		background: var(--color-tint-accent);
		color: var(--color-text);
	}
</style>
