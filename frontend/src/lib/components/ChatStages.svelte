<script lang="ts">
	/** What is the chat doing with a question that has no answer yet, stage by stage? */
	import type { HeldChatModel } from '$lib/chat/hold-chat-model.svelte';
	import type { ShownTurn, TurnPhase } from '$lib/chat/hold-conversation.svelte';
	import ChatDots from '$lib/components/ChatDots.svelte';
	import { downloadSize, plural } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';

	/** `helperPercent` is the share of the checking models' download that has arrived; null when not loading. */
	let {
		turn,
		helperPercent,
		loading
	}: {
		turn: ShownTurn;
		helperPercent: number | null;
		/** The model on its way down, while one is. */
		loading: Extract<HeldChatModel['status'], { kind: 'loading' }> | null;
	} = $props();

	const ORDER: TurnPhase[] = [
		'waiting', 'measuring', 'helpers', 'query', 'searching', 'ranking', 'writing', 'checking'
	];

	let now = $state(performance.now());
	$effect(() => {
		const timer = setInterval(() => (now = performance.now()), 1000);
		return () => clearInterval(timer);
	});
	const elapsed = $derived(Math.max(0, Math.round((now - turn.openedAt) / 1000)));

	// What each finished stage found, oldest first, then the stage under way.
	const done = $derived.by(() => {
		const at = ORDER.indexOf(turn.phase);
		return [
			at > ORDER.indexOf('query') && turn.rewrite ? `Searched for "${turn.rewrite}"` : null,
			at > ORDER.indexOf('searching') && turn.found !== null ? `Found ${plural(turn.found, 'story', 'stories')}` : null,
			at > ORDER.indexOf('ranking') && turn.sources.length > 0 ? `Kept the closest ${turn.sources.length}` : null,
			at > ORDER.indexOf('writing') ? `Wrote a draft of ${plural(turn.words, 'word', 'words')}` : null
		].filter((line) => line !== null);
	});
	// Only the model's own download is measured, so only it draws a bar.
	const download = $derived(turn.phase === 'waiting' ? loading : null);
	const current = $derived(
		{
			waiting: !download
				? 'Getting the model'
				: download.percent === null
					? `Starting ${download.name}`
					: `Downloading ${download.name} - ${download.percent}% of ${downloadSize(download.mb)}`,
			measuring: 'Finishing the last answer',
			helpers: helperPercent === null ? 'Getting the checking tools' : `Getting the checking tools - ${helperPercent}%`,
			query: 'Understanding your question',
			searching: 'Searching stories',
			ranking: 'Choosing the closest stories',
			writing: turn.words > 0 ? `Writing a draft - ${plural(turn.words, 'word', 'words')}` : 'Reading the stories',
			checking: 'Checking it against the stories',
			done: '',
			failed: ''
		}[turn.phase]
	);
</script>

<div role="status" class="stages">
	{#each done as line (line)}
		<p><span class="mark"><Icon id="check" size={12} /></span>{line}</p>
	{/each}
	<p class="current">
		<span class="mark"><ChatDots /></span>{current}<span class="elapsed" aria-hidden="true">{elapsed} s</span>
	</p>
	{#if download && download.percent !== null}
		<span class="bar" aria-hidden="true"><span style:inline-size="{download.percent}%"></span></span>
	{/if}
</div>

<style>
	.stages {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		color: var(--color-text-tertiary);
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}
	p {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	/* One slot for a tick or the dots, so every line's words start in one column. */
	.mark {
		display: inline-flex;
		justify-content: center;
		inline-size: 0.75rem;
		color: var(--color-done);
	}
	.current {
		color: var(--color-text-secondary);
	}
	.elapsed {
		color: var(--color-text-tertiary);
	}
	/* Under the words, not under the dots. */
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
</style>
