<script lang="ts">
	/** What can a reader do with an answer? */
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';

	type Feedback = NonNullable<ExportedTurn['feedback']>;

	let {
		turn,
		canRecall,
		canAsk,
		onrecall,
		onrate,
		onwiden,
		onretry
	}: {
		turn: ShownTurn;
		canRecall: boolean;
		/** False while another question is being answered. */
		canAsk: boolean;
		onrecall: () => void;
		onrate: (thumb: Feedback['thumb'], reason: Feedback['reason']) => void;
		onwiden: () => void;
		onretry: () => void;
	} = $props();

	const REASONS: [NonNullable<Feedback['reason']>, string][] = [
		['wrong', 'Wrong'],
		['not_in_stories', 'Not in the stories'],
		['missed_something', 'Missed something'],
		['too_slow', 'Too slow']
	];
</script>

<div class="actions">
	{#if turn.phase === 'failed'}
		{#if canAsk}<button type="button" class="chip" onclick={onretry}>Try again</button>{/if}
	{:else}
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
		{#if canAsk && turn.widerDays !== null}
			<button type="button" class="chip" onclick={onwiden}>Search the last {turn.widerDays} days</button>
		{/if}
		{#if canRecall}
			<button type="button" class="ask-model" onclick={onrecall}><Icon id="sparkle" size={14} /> Ask the model</button>
		{/if}
	{/if}
</div>

{#if turn.record.feedback?.thumb === 'down'}
	<div class="reasons" role="group" aria-label="What was wrong">
		{#each REASONS as [reason, words] (reason)}
			<button
				type="button"
				class="chip"
				aria-pressed={turn.record.feedback.reason === reason}
				onclick={() => onrate('down', reason)}>{words}</button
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
	/* An outline, so asking the model's memory never outshines the checked answer. */
	.ask-model {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		block-size: 1.75rem;
		border: 1px solid transparent;
		border-radius: var(--radius-full);
		background:
			linear-gradient(var(--color-bg), var(--color-bg)) padding-box,
			var(--gradient-wordmark) border-box;
		padding-inline: var(--space-3);
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		cursor: pointer;
	}
	.ask-model:hover {
		color: var(--color-text);
	}
	.chip {
		block-size: 1.75rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: transparent;
		padding-inline: var(--space-3);
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		cursor: pointer;
	}
	.chip[aria-pressed='true'] {
		border-color: var(--color-accent);
		background: var(--color-tint-accent);
		color: var(--color-text);
	}
</style>
