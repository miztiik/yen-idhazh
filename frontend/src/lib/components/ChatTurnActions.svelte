<script lang="ts">
	/** What can a reader do with an answer? */
	import type { Snippet } from 'svelte';
	import type { ShownTurn } from '$lib/chat/hold-conversation.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';

	type Feedback = NonNullable<ExportedTurn['feedback']>;

	let {
		turn,
		canAsk,
		copyText,
		onrate,
		onwiden,
		onretry,
		onsave,
		children
	}: {
		turn: ShownTurn;
		/** False while another question is being answered. */
		canAsk: boolean;
		copyText: () => string;
		onrate: (thumb: Feedback['thumb'], reason: Feedback['reason']) => void;
		onwiden: () => void;
		onretry: () => void;
		/** Saves the whole conversation; given to the newest answer only, so it follows the thread down. */
		onsave?: () => void;
		/** The facts about the answer, at the end of the row. */
		children?: Snippet;
	} = $props();

	const REASONS: [NonNullable<Feedback['reason']>, string][] = [
		['wrong', 'Wrong'],
		['not_in_stories', 'Not in the stories'],
		['missed_something', 'Missed something'],
		['too_slow', 'Too slow']
	];

	let copied = $state<boolean | null>(null);
	let shownFor: ReturnType<typeof setTimeout> | undefined;

	async function copy() {
		try {
			await navigator.clipboard.writeText(copyText());
			copied = true;
		} catch {
			copied = false;
		}
		clearTimeout(shownFor);
		shownFor = setTimeout(() => (copied = null), 2000);
	}
</script>

<div class="actions">
	{#if turn.phase === 'failed'}
		{#if canAsk}<button type="button" class="chip" onclick={onretry}>Try again</button>{/if}
	{:else}
		<button type="button" class="act" aria-label="Copy answer" title="Copy answer" onclick={copy}
			><Icon id={copied ? 'check' : 'copy'} size={16} /></button
		>
		<button
			type="button"
			class="act"
			aria-label="Helpful"
			title="Helpful"
			aria-pressed={turn.record.feedback?.thumb === 'up'}
			onclick={() => onrate('up', null)}><Icon id="thumbs-up" size={16} /></button
		>
		<button
			type="button"
			class="act"
			aria-label="Not helpful"
			title="Not helpful"
			aria-pressed={turn.record.feedback?.thumb === 'down'}
			onclick={() => onrate('down', null)}><Icon id="thumbs-down" size={16} /></button
		>
		{#if onsave}
			<button type="button" class="act" aria-label="Save this conversation" title="Save this conversation" onclick={onsave}
				><Icon id="download" size={16} /></button
			>
		{/if}
		{#if canAsk && turn.widerDays !== null}
			<button type="button" class="chip" onclick={onwiden}>Search further back</button>
		{/if}
		<span class="sr-only" role="status">{copied ? 'Copied' : ''}</span>
		{#if copied === false}<span class="failed" role="status">This browser did not let the page copy.</span>{/if}
		{@render children?.()}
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
		gap: var(--space-1);
	}
	.reasons {
		gap: var(--space-2);
	}
	/* Bare marks, no rings: quiet until pointed at, so the answer stays the thing to read. */
	.act {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		inline-size: 2rem;
		block-size: 2rem;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-tertiary);
		cursor: pointer;
	}
	.act:hover {
		color: var(--color-text);
	}
	.act[aria-pressed='true'] {
		color: var(--color-accent);
	}
	.failed {
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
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
