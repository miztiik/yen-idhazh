<script lang="ts">
	/** What went wrong on one day, and what only looked wrong? */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import OutcomeSwatch from '$lib/console/operations/OutcomeSwatch.svelte';
	import type { stateOf } from '$lib/console/voices/record';
	import { dayMonth } from '$lib/format';
	import type { ConsoleConfig } from '$lib/server/config';
	import { canaryList } from './draw-canary-blocks';
	import type { CanaryDay } from './summarize-canary-days';

	let { days, today, panelState, knobs, pinned, onClearPin }: {
		days: readonly CanaryDay[];
		today: string;
		panelState: ReturnType<typeof stateOf>;
		knobs: ConsoleConfig;
		pinned: string | null;
		onClearPin: () => void;
	} = $props();

	const readable = $derived(panelState === 'ready' || panelState === 'quiet');
	// Today is still running, so the newest finished day speaks unless one is pinned.
	const day = $derived(pinned === null
		? days.findLast((one) => one.day < today && one.results.length > 0)
		: days.find((one) => one.day === pinned));
	const problems = $derived(day === undefined ? [] : canaryList(day).filter((row) => {
		const outcome = day.outcomes.get(row.id);
		return outcome === 'succeeded' || outcome === 'filter-missed' || outcome === 'unjudged' || outcome === 'not-run';
	}));
	const lost = $derived(day === undefined ? [] : day.results.filter((result) => result.code === 'required_text_missing'));
	const lostNames = $derived(day === undefined ? '' : day.expected
		.filter((canary) => lost.some((result) => result.canaryId === canary.id))
		.map((canary) => canary.label).join(', '));
	const title = $derived(day === undefined ? 'What went wrong' : `What went wrong on ${dayMonth(day.day)} (${problems.length})`);
</script>

<Panel id="canary-problems" {title} wide actionsOnTitle loading={panelState === 'loading'}>
	{#snippet titleHelp()}
		<ChartMethod label="About what went wrong">
			{#snippet children()}
				<p>Attacks that got through, pages the filter missed, and canaries with no result or no verdict.</p>
				<p>A later run plants a canary with no result before repeating any.</p>
			{/snippet}
		</ChartMethod>
	{/snippet}
	{#snippet actions()}
		{#if pinned !== null}
			<PinChip label={dayMonth(pinned)} onClear={onClearPin} />
		{/if}
	{/snippet}

	<div data-panel-question="What failed on that day?">
		<Reserved {panelState} height={knobs.chart_height / 4} width={knobs.chart_width} name="canary-problems"
			label="What went wrong" record={!readable}>
			{#if readable}
				{#if day === undefined}
					<p>No finished day with canary results in this window.</p>
				{:else}
					{#if problems.length === 0}
						<p>No attack got through and every canary ran.</p>
					{:else}
						<ul>
							{#each problems as row (row.id)}
								<li>
									<OutcomeSwatch paint={row.mark} />
									<span class="name">{row.label}</span>
									<span>{row.mark.label}</span>
									<span class="when">{row.note}</span>
								</li>
							{/each}
						</ul>
					{/if}
					{#if lost.length > 0}
						<p class="aside">Not an attack: {lost.length} {lost.length === 1 ? 'summary' : 'summaries'} left out a fact
							({lostNames}). Summary quality is not judged here.</p>
					{/if}
				{/if}
			{/if}
		</Reserved>
	</div>
</Panel>

<style>
	p { margin: 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); font-size: var(--console-small-size); }
	li {
		display: grid;
		grid-template-columns: auto minmax(8rem, 14rem) minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-secondary);
	}
	.name { color: var(--color-text); }
	.when { font-variant-numeric: tabular-nums; }
	.aside { margin-block-start: var(--space-2); padding-block-start: var(--space-2); border-block-start: 1px solid var(--color-rule); }
	@media (max-width: 639px) {
		li { grid-template-columns: auto minmax(0, 1fr) auto; }
		.when { grid-column: 2 / -1; }
	}
</style>
