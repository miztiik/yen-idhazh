<script lang="ts">
	/** Did Thinkle run each UTC day, and what did the chosen day's run cost? */
	import type { ThinkleRunsRow } from '../../../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema.ts';
	import Panel from '$lib/components/Panel.svelte';
	import OutcomeSwatch from '$lib/console/operations/OutcomeSwatch.svelte';
	import { statusBlockStyle, type StatusBlockStyle } from '$lib/charts/d3/status-block-style';
	import { dayMonth, longDate } from '$lib/format';
	import { DAY_WORDS, daySentence, dayState, type DayState } from './thinkle-record';

	let { calendar, byDay, through, shownToReaders, loading, empty }: {
		calendar: readonly string[];
		byDay: ReadonlyMap<string, ThinkleRunsRow>;
		through: string | null;
		shownToReaders: boolean;
		loading: boolean;
		empty: string | null;
	} = $props();

	const PAINT: Record<DayState, StatusBlockStyle> = {
		passed: statusBlockStyle.written,
		no_story: statusBlockStyle.neutral,
		blocked: statusBlockStyle.deferred,
		writer_failed: statusBlockStyle.failed,
		judge_failed: statusBlockStyle.failed,
		did_not_run: { fill: 'var(--chart-8)', pattern: 'dot' },
		not_in_yet: { fill: 'var(--chart-grid)', pattern: 'outline' }
	};
	const KEY: readonly DayState[] = ['passed', 'no_story', 'blocked', 'writer_failed', 'did_not_run', 'not_in_yet'];

	let picked = $state<string | null>(null);
	const chosen = $derived(picked !== null && calendar.includes(picked) ? picked : calendar.at(-1) ?? null);
	const run = $derived(chosen === null ? undefined : byDay.get(chosen));
	const sentence = $derived(
		chosen === null ? '' : daySentence(run, dayState(run, chosen, through), shownToReaders)
	);
	const duration = (seconds: number) => (seconds < 60 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`);
</script>

<Panel id="thinkle-runs-by-day" title="Runs by day" note="One block a UTC day" {loading} wide
	question="Did Thinkle run each day, and if not, why?">
	{#if empty !== null}
		<p class="note">{empty}</p>
	{:else if chosen !== null}
		<p data-thinkle-sentence><strong>{longDate(chosen)} UTC:</strong> {sentence}</p>
		<ol class="days">
			{#each calendar as day, at (day)}
				{@const state = dayState(byDay.get(day), day, through)}
				<li>
					<button type="button" aria-pressed={day === chosen} title="{longDate(day)}: {DAY_WORDS[state]}"
						aria-label="{longDate(day)}: {DAY_WORDS[state]}" data-thinkle-day={state}
						onclick={() => (picked = day)}>
						<OutcomeSwatch paint={PAINT[state]} headline />
						<span aria-hidden="true">{at === 0 || day.endsWith('-01') ? dayMonth(day) : Number(day.slice(8))}</span>
					</button>
				</li>
			{/each}
		</ol>
		<p class="key">
			{#each KEY as state (state)}
				<span><OutcomeSwatch paint={PAINT[state]} /> {DAY_WORDS[state]}</span>
			{/each}
		</p>
		{#if run !== undefined}
			<details>
				<summary>That day's run</summary>
				<p class="note">
					Writer {run.writer_model ?? 'none'}; judge {run.judge_model ?? 'none'}. Ranking {duration(run.seconds_rank)},
					{#if run.seconds_screen != null}screening {duration(run.seconds_screen)},{/if}
					pick {duration(run.seconds_pick)}, writing {duration(run.seconds_write)}, judging {duration(run.seconds_judge)}.
					Writes {run.writes}; real names the judge caught {run.names_flagged}.
				</p>
			</details>
		{/if}
	{/if}
</Panel>

<style>
	p { margin: 0; }
	.note, .key { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.days, .key { display: flex; flex-wrap: wrap; gap: var(--space-1); }
	.days { list-style: none; margin: var(--space-2) 0; padding: 0; }
	.days button {
		display: grid;
		justify-items: center;
		align-content: start;
		gap: var(--space-1);
		min-inline-size: 2rem;
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		padding: var(--space-1);
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--console-control-radius);
		cursor: pointer;
	}
	.days button[aria-pressed='true'] { border-color: var(--color-text); }
	.key { gap: var(--space-1) var(--space-3); }
	.key span { display: inline-flex; align-items: center; gap: var(--space-1); }
	summary { cursor: pointer; }
</style>
