<script lang="ts">
	/** Show the latest harvest outcome beside dated, verified corpus progress. */
	import type { TimeWindow } from '$lib/charts/viewport';
	import Panel from '$lib/components/Panel.svelte';
	import { partialCoverage } from '$lib/data/slice-shapes';
	import { evidenceOf, rowsOf, stateOf } from '$lib/console/voices/record';
	import { corpusCountLabels, corpusFaultLabels, corpusOutcomeLabels, corpusProgress, parseCorpusRuns } from './corpus-run-rows';
	import { utcTime } from './gardener-activity';
	import type { OperationReading } from './operation-reads.svelte';
	import { numberFormatter } from '$lib/number-format';
	import { useNumberFormat } from '$lib/number-format-context';

	let { viewport, days, reading, confirmed }: {
		viewport: TimeWindow | null; days: number; reading: OperationReading; confirmed: OperationReading;
	} = $props();
	const incomplete = $derived(reading.answer === 'pending' || reading.answer.state === 'unreachable' || reading.answer.state === 'missing' ||
		('coverage' in reading.answer && partialCoverage(reading.answer.coverage)));
	const parsed = $derived.by(() => {
		const held = incomplete ? rowsOf(confirmed.answer) : [];
		const rows = new Map([...held, ...rowsOf(reading.answer)]
			.map((row) => [`${row.date}/${row.run_id}/${row.attempt}`, row]));
		return parseCorpusRuns([...rows.values()]);
	});
	const progress = $derived(viewport === null ? null : corpusProgress(parsed.runs, viewport));
	const notes = $derived(evidenceOf(reading.answer, reading.range));
	const state = $derived(viewport === null ? 'loading' : stateOf(reading.answer));
	const formatter = numberFormatter(useNumberFormat());
	const formatCount = (value: unknown) => typeof value === 'number' ? formatter(value, { exact: true }) : 'Unknown';
	const outcome = (value: unknown) => corpusOutcomeLabels[value as keyof typeof corpusOutcomeLabels];
	const fault = (value: unknown) => corpusFaultLabels[value as keyof typeof corpusFaultLabels];
	$effect(() => {
		if (parsed.ignored) console.warn(`[operations] ${parsed.ignored} invalid corpus harvest receipts were skipped.`);
	});
</script>

<Panel id="corpus-harvester" title="Corpus harvester" note="Recorded harvest outcomes and verified article storage, in UTC" wide>
	<div class="corpus-panel" data-corpus-state={state} data-readout-fetched
		data-panel-question="What changed in the corpus, and how much of this month's replacement goal is verified?"
		data-model-rule-name="corpus-harvester" data-model-rule="no"
		data-model-rule-none="These are stored article counts, not model setting changes.">
		{#if state === 'loading'}<p role="status">Loading corpus harvest receipts.</p>{/if}
		{#if progress?.latest}
			<p class="outcome" data-corpus-outcome>
				<strong>{outcome(progress.latest.status)}</strong>
				<time datetime={String(progress.latest.observed_at_utc)}>{utcTime(String(progress.latest.observed_at_utc))}</time>
			</p>
		{:else if state !== 'loading'}
			<p data-corpus-outcome>{incomplete || state === 'missing' ? 'Corpus outcome unknown. No receipt is available.' : `No harvest receipt recorded in these ${days} days.`}</p>
		{/if}
		{#if incomplete && parsed.runs.length > 0}
			<p class="note">Evidence incomplete. Showing dated last confirmed readings, not current totals.</p>
		{:else if state === 'missing'}
			<p class="note">No receipts have been packed yet. Missing evidence is not zero articles.</p>
		{/if}
		<div class="readings">
			<div class="reading" data-corpus-stored>
				<h3>Articles stored</h3>
				<p class="count">{formatCount(progress?.stored?.rows_after)} / {formatCount(progress?.stored?.capacity_rows)} <span>capacity</span></p>
				{#if progress?.stored}<p class="note">Last confirmed <time datetime={String(progress.stored.observed_at_utc)}>{utcTime(String(progress.stored.observed_at_utc))}</time></p>{/if}
			</div>
			<div class="reading" data-corpus-month>
				<h3>Older articles replaced - {progress?.month ?? 'UTC month pending'} UTC</h3>
				<p class="count">{formatCount(progress?.progress?.month_replaced_after)} / {formatCount(progress?.progress?.month_target_rows)} <span>monthly goal</span></p>
				{#if progress?.progress}
					{#if typeof progress.progress.capacity_rows === 'number' && progress.progress.capacity_rows > 0}
						<p class="note">{formatter(Number(progress.progress.month_replaced_after) / progress.progress.capacity_rows * 100, { si: false })}% of {formatCount(progress.progress.capacity_rows)} capacity replaced.</p>
					{/if}
					<p class="note">Last confirmed <time datetime={String(progress.progress.observed_at_utc)}>{utcTime(String(progress.progress.observed_at_utc))}</time></p>
				{:else if progress?.previous}
					<p class="note">Last confirmed: {formatCount(progress.previous.month_replaced_after)} / {formatCount(progress.previous.month_target_rows)} goal in {String(progress.previous.rotation_month)} UTC,
						<time datetime={String(progress.previous.observed_at_utc)}>{utcTime(String(progress.previous.observed_at_utc))}</time>. Not this month's progress.</p>
				{/if}
			</div>
		</div>
		{#if progress && progress.visible.length > 0}
			<details>
				<summary>Attempts and rejection details ({progress.visible.length} recorded in {days} days)</summary>
				<ul>
					{#each progress.visible as run (`${run.date}/${run.run_id}/${run.attempt}`)}
						<li>
							<p><strong>{outcome(run.status)}</strong> - <time datetime={String(run.observed_at_utc)}>{utcTime(String(run.observed_at_utc))}</time></p>
							<p class="note">Run {String(run.run_id)}, attempt {String(run.attempt)}, {String(run.trigger)}. Digest {String(run.digest_date)} UTC.
								Input {String(run.input_coverage).replaceAll('_', ' ')}.{run.fault_reason ? ` ${fault(run.fault_reason)}.` : ''}</p>
							<dl class="counts">
								{#each Object.entries(corpusCountLabels) as [key, label]}
									<div><dt>{label}</dt><dd>{formatCount(run[key])}</dd></div>
								{/each}
							</dl>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
		{#if parsed.ignored}<p class="note">Some corpus receipts could not be read.</p>{/if}
		{#each notes as note (note)}<p class="note">{note}</p>{/each}
	</div>
</Panel>

<style>
	.corpus-panel { display: grid; gap: var(--space-3); overflow-wrap: anywhere; }
	p, h3, dl, dd { margin: 0; }
	.outcome { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); }
	.outcome time, .note { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.readings { display: flex; flex-wrap: wrap; gap: var(--space-3); }
	.reading { flex: 1 1 auto; padding: var(--space-3); background: var(--color-surface-raised); border: 1px solid var(--color-rule); border-radius: var(--console-control-radius); }
	h3 { font-size: var(--console-body-size); }
	.count { font-variant-numeric: tabular-nums; font-size: var(--console-panel-title-size); }
	.count span { font-size: var(--console-small-size); color: var(--color-text-secondary); }
	summary { cursor: pointer; }
	ul { margin: 0; padding-inline-start: var(--space-4); }
	li { margin-block-start: var(--space-3); }
	.counts { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); font-size: var(--console-small-size); }
	.counts div { display: flex; gap: var(--space-1); }
	dt { color: var(--color-text-secondary); }
	dd { font-variant-numeric: tabular-nums; }
</style>
