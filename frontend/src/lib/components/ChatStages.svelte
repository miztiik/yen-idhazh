<script lang="ts">
	/** What is the chat doing with a question that has no answer yet, stage by stage? */
	import type { ShownTurn, TurnPhase } from '$lib/chat/hold-conversation.svelte';
	import ChatDots from '$lib/components/ChatDots.svelte';
	import Icon from '$lib/icons/Icon.svelte';

	/** `helperPercent` is the share of the checking models' download that has arrived; null when not loading. */
	let { turn, helperPercent }: { turn: ShownTurn; helperPercent: number | null } = $props();

	const ORDER: TurnPhase[] = [
		'waiting', 'measuring', 'helpers', 'query', 'searching', 'ranking', 'writing', 'checking'
	];
	const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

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
			at > ORDER.indexOf('searching') && turn.found !== null
				? `Found ${counted(turn.found, 'story', 'stories')}`
				: null,
			at > ORDER.indexOf('ranking') && turn.sources.length > 0 ? `Kept the closest ${turn.sources.length}` : null,
			at > ORDER.indexOf('writing') ? `Wrote a draft of ${counted(turn.words, 'word', 'words')}` : null
		].filter((line) => line !== null);
	});
	const current = $derived(
		{
			waiting: 'Getting the model',
			measuring: 'Finishing the last answer',
			helpers: helperPercent === null ? 'Getting the checking tools' : `Getting the checking tools - ${helperPercent}%`,
			query: 'Understanding your question',
			searching: 'Searching stories',
			ranking: 'Choosing the closest stories',
			writing: turn.words > 0 ? `Writing a draft - ${counted(turn.words, 'word', 'words')}` : 'Reading the stories',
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
	<p class="current"><ChatDots />{current}<span class="elapsed" aria-hidden="true">{elapsed} s</span></p>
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
	/* As wide as the dots, so every line's words start in one column. */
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
</style>
