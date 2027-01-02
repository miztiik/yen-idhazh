<script lang="ts">
	/** What shard outcomes and task explanations belong to the inspected Gardener attempt? */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import type { CompactWrite } from '$lib/data/compact-write-footer';
	import { isDay } from '$lib/data/slice-shapes';
	import { longDate } from '$lib/format';
	import { numberFormatter } from '$lib/number-format';
	import { useNumberFormat } from '$lib/number-format-context';
	import { formatStorageBytes } from './corpus-run-rows';
	import { periodLabel } from './gardener-activity';
	import GardenerMark from './GardenerMark.svelte';
	import {
		attemptTime,
		describeGardenerTasks,
		GARDENER_ATTEMPT_WORD,
		GARDENER_HELP_COPY,
		HISTORY_SQUASH_TASK,
		type GardenerDaySummary,
		type TaskReport
	} from './gardener-reports';

	let {
		summary,
		previewAttempt,
		pinnedAttempt,
		onHoverAttempt,
		onPickAttempt,
		dayWrites,
		squashed
	}: {
		summary: GardenerDaySummary;
		previewAttempt: string | null;
		pinnedAttempt: string | null;
		onHoverAttempt: (key: string | null) => void;
		onPickAttempt: (key: string) => void;
		dayWrites: readonly CompactWrite[];
		squashed: boolean;
	} = $props();

	let selectedShard = $state<number | null>(null);
	let attemptPane = $state<HTMLDivElement>();
	let detailPane = $state<HTMLDivElement>();
	const format = numberFormatter(useNumberFormat());
	const exact = (value: number) => format(value, { exact: true });
	const monthlyWrites = $derived(dayWrites.filter((write) => write.period === 'monthly'));
	const yearlyWrites = $derived(dayWrites.filter((write) => write.period === 'yearly'));
	const activeAttempt = $derived(
		summary.attempts.find(({ key }) => key === previewAttempt) ?? summary.attempts[0]
	);
	$effect(() => {
		void activeAttempt?.key;
		selectedShard = null;
	});
	$effect(() => {
		void summary.day;
		if (attemptPane) attemptPane.scrollTop = 0;
	});
	$effect(() => {
		void summary.day;
		void activeAttempt?.key;
		void selectedShard;
		if (detailPane) detailPane.scrollTop = 0;
	});
	const scopedTasks = $derived(
		(activeAttempt?.reports ?? []).filter((task) => selectedShard === null ||
			(task.job === 'run-tasks' && task.shard === selectedShard))
	);
	const taskReports = $derived(describeGardenerTasks(scopedTasks));

	function taskFacts(task: TaskReport): string {
		const facts: string[] = [];
		if (task.durationMs !== null) facts.push(`${exact(task.durationMs)} ms`);
		if (task.checked !== null) facts.push(`${exact(task.checked)} seen`);
		if (task.selected !== null) facts.push(`${exact(task.selected)} selected`);
		if (task.deleted !== null) facts.push(`${exact(task.deleted)} ${task.dryRun ? 'would be removed' : 'removed'}`);
		if (task.bytes !== null && task.bytes > 0) {
			facts.push(`${formatStorageBytes(task.bytes)} ${task.dryRun ? 'would be freed' : 'freed'}`);
		}
		if (task.through !== null) facts.push(`Through ${longDate(task.through)}`);
		return facts.join(' \u00b7 ');
	}
</script>

<section class="day-receipt" aria-label={`Gardener receipt for ${longDate(summary.day)}`} data-gardener-receipt>
	<header class="receipt-head">
		<div class="receipt-day-info">
			<span class="receipt-date">{longDate(summary.day)}</span>
			<span class="status-pill" data-tone={summary.tone}>
				<GardenerMark kind={summary.state} size={9.5} />
				{summary.word}
			</span>
			<span class="receipt-count">
				{#if summary.unavailable || summary.outside}
					{summary.detail}
				{:else}
					{summary.exhausted} / {summary.live} tasks finished{#if summary.runs > 0}{' '}&middot; {summary.runs} {summary.runs === 1 ? 'attempt' : 'attempts'} reported{/if}
				{/if}
			</span>
		</div>
	</header>

	<div class="receipt-body">
		<div class="attempt-col-box" bind:this={attemptPane} aria-label="Reported attempts, newest first">
			<div class="sub-caption attempt-caption">
				<strong>Attempts</strong><span>Last report &middot; UTC</span>
			</div>
			{#if summary.unavailable || summary.outside || summary.runs === 0}
				<p class="event-desc">No attempt reports to inspect.</p>
			{:else}
				{#each summary.attempts as attempt (attempt.key)}
					<button
						type="button"
						class="attempt-pick"
						class:inspected={previewAttempt === attempt.key}
						aria-pressed={pinnedAttempt === attempt.key}
						data-attempt-key={attempt.key}
						onpointerenter={(event) => {
							if (event.pointerType !== 'touch') onHoverAttempt(attempt.key);
						}}
						onpointerleave={() => onHoverAttempt(null)}
						onclick={() => onPickAttempt(attempt.key)}
					>
						<time datetime={attempt.endedAt}>{attemptTime(attempt.endedAt, summary.day)}</time>
						<span class="attempt-state">
							<GardenerMark kind={attempt.state} size={9.5} />
							{GARDENER_ATTEMPT_WORD[attempt.state]}
						</span>
					</button>
				{/each}
			{/if}
		</div>

		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Give the scrollable report pane a keyboard stop.) -->
		<div class="events-col-box" bind:this={detailPane} role="region" aria-label="Task reports" tabindex="0">
			{#if summary.unavailable}
				<div class="event-item">
					<div class="event-title-line">
						<span class="event-mark"><GardenerMark kind="unavailable" size={11} /></span>
						<strong>
							<ChartMethod label="Explain Unavailable state" text="Telemetry unavailable">
								{#snippet children()}
									<strong><GardenerMark kind="unavailable" size={11} />Unavailable</strong>
									<p>{GARDENER_HELP_COPY.unavailable}</p>
								{/snippet}
							</ChartMethod>
						</strong>
					</div>
					<div class="event-desc">Could not load the compact Gardener summary file for {longDate(summary.day)}. Retry fetch or check connectivity.</div>
				</div>
			{:else if summary.outside}
				<div class="event-item">
					<div class="event-title-line">
						<span class="event-mark"><GardenerMark kind="awaiting" size={11} /></span>
						<strong>
							<ChartMethod label="Explain Awaiting data state" text={summary.word}>
								{#snippet children()}
									<strong><GardenerMark kind="awaiting" size={11} />{summary.word}</strong>
									<p>{GARDENER_HELP_COPY.awaiting}</p>
								{/snippet}
							</ChartMethod>
						</strong>
					</div>
					<div class="event-desc">{summary.detail}. Today's summary pack appears once reporting shards finish.</div>
				</div>
			{:else if summary.runs === 0}
				<div class="event-item">
					<div class="event-title-line">
						<span class="event-mark"><GardenerMark kind="no-run" size={11} /></span>
						<strong>
							<ChartMethod label="Explain No run state" text="No Gardener run recorded">
								{#snippet children()}
									<strong><GardenerMark kind="no-run" size={11} />No run recorded</strong>
									<p>{GARDENER_HELP_COPY.noRun}</p>
								{/snippet}
							</ChartMethod>
						</strong>
					</div>
					<div class="event-desc">Action needed - expected daily wake produced zero shard records on {longDate(summary.day)}. Inspect workflow runs.</div>
				</div>
			{:else if activeAttempt}
				<div class="run-detail" data-inspected-attempt={activeAttempt.key}>
					<div class="event-title-line">
						<strong class="run-time">{attemptTime(activeAttempt.endedAt, summary.day)}</strong>
						<span class="attempt-state">
							<GardenerMark kind={activeAttempt.state} size={9.5} />
							{GARDENER_ATTEMPT_WORD[activeAttempt.state]}
						</span>
					</div>
					<p class="run-identity">
						Run <code>{activeAttempt.runId}</code> &middot; Attempt {activeAttempt.attempt}
						&middot; {activeAttempt.shardsReported} / {summary.expectedShards} shard slots reported
					</p>
					<div class="sub-caption">
						<span>Shards (S0..S{summary.expectedShards - 1})</span>
						{#if selectedShard !== null}
							<button type="button" class="show-all-btn" onclick={() => { selectedShard = null; }}>Show all</button>
						{:else}
							<span>Select a shard to filter</span>
						{/if}
					</div>
					<div class="shard-pills">
						{#each activeAttempt.shardStates as st, shardIdx (shardIdx)}
							<button
								type="button"
								class="shard-pill"
								class:selected={selectedShard === shardIdx}
								aria-pressed={selectedShard === shardIdx}
								onclick={() => { selectedShard = selectedShard === shardIdx ? null : shardIdx; }}
							>
								<GardenerMark kind={st} size={10} />
								<span>S{shardIdx}</span>
							</button>
						{/each}
					</div>
				</div>

				{#if monthlyWrites.length > 0 && selectedShard === null}
					<div class="event-item">
						<div class="event-title-line">
							<span class="event-mark"><GardenerMark kind="monthly" size={11} /></span>
							<strong>
								<ChartMethod label="Explain Monthly archive rollup" text="Monthly archive rollup">
									{#snippet children()}
										<strong><GardenerMark kind="monthly" size={12} />Monthly rollup</strong>
										<p>{GARDENER_HELP_COPY.monthly}</p>
									{/snippet}
								</ChartMethod>
							</strong>
							<span>&middot; {monthlyWrites.length} {monthlyWrites.length === 1 ? 'pack' : 'packs'} written</span>
						</div>
						<div class="event-desc">
							Compacted closed daily files covering {periodLabel('monthly', monthlyWrites[0]!.covers)} into monthly Parquet packs{#if monthlyWrites.some((w) => w.job === 'operator')} (manual compaction){/if}.
						</div>
					</div>
				{/if}

				{#if yearlyWrites.length > 0 && selectedShard === null}
					<div class="event-item">
						<div class="event-title-line">
							<span class="event-mark"><GardenerMark kind="yearly" size={11} /></span>
							<strong>
								<ChartMethod label="Explain Yearly archive rollup" text="Yearly archive rollup">
									{#snippet children()}
										<strong><GardenerMark kind="yearly" size={12} />Yearly rollup</strong>
										<p>{GARDENER_HELP_COPY.yearly}</p>
									{/snippet}
								</ChartMethod>
							</strong>
							<span>&middot; {yearlyWrites.length} {yearlyWrites.length === 1 ? 'pack' : 'packs'} written</span>
						</div>
						<div class="event-desc">
							Compacted closed monthly files covering {periodLabel('yearly', yearlyWrites[0]!.covers)} into yearly Parquet packs{#if yearlyWrites.some((w) => w.job === 'operator')} (manual compaction){/if}.
						</div>
					</div>
				{/if}

				{#if squashed && selectedShard === null && !taskReports.some(({ report }) => report.task === HISTORY_SQUASH_TASK)}
					<div class="event-item">
						<div class="event-title-line">
							<span class="event-mark"><GardenerMark kind="squash" size={11} /></span>
							<strong>History squash</strong>
						</div>
						<div class="event-desc">{GARDENER_HELP_COPY.squash}</div>
					</div>
				{/if}

				{#each taskReports as entry (`${entry.report.job}/${entry.report.shard}/${entry.report.task}`)}
					{@const task = entry.report}
					{@const facts = taskFacts(task)}
					<div class="event-item task-report" data-task-outcome={entry.mark} data-task-name={task.task}>
						<div class="event-title-line">
							<span class="event-mark"><GardenerMark kind={entry.mark} size={11} /></span>
							<strong>{task.job === 'history' ? 'History' : `Shard ${task.shard}`}</strong>
							<span class="event-task-code">{task.task}</span>
							<span>&middot;</span>
							{#if entry.help !== null}
								<ChartMethod label={`Explain ${entry.word} for ${task.task}`} text={entry.word}>
									{#snippet children()}
										<strong><GardenerMark kind={entry.mark} size={11} />{entry.word}</strong>
										<p>{entry.help}</p>
									{/snippet}
								</ChartMethod>
								{#if task.dryRun}<span class="task-facts">Dry run</span>{/if}
							{:else}
								<span>{entry.word}</span>
							{/if}
						</div>
						{#if entry.explain}<div class="event-desc">{entry.explain}</div>{/if}
						{#if facts}<div class="event-desc task-facts">{facts}</div>{/if}
						{#each task.recovery as note}
							<div class="event-desc recovery-note">
								<GardenerMark kind="recovered" size={9.5} />
								<span>Recovery: {note.label} ({isDay(note.subject) ? longDate(note.subject) : note.subject}).</span>
							</div>
						{/each}
					</div>
				{/each}

				{#if taskReports.length === 0}
					<div class="event-item">
						<div class="event-desc">No task reports for this shard on this attempt.</div>
					</div>
				{/if}
			{/if}
		</div>
	</div>
</section>

<style>
	.day-receipt {
		border: 1px solid var(--color-rule);
		border-radius: var(--console-panel-radius);
		padding: 10px 14px;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		gap: 9px;
		block-size: 21rem;
		min-inline-size: 0;
		max-inline-size: 100%;
	}
	@media (max-width: 720px) {
		.day-receipt {
			block-size: 34rem;
			padding: 10px;
		}
	}

	.receipt-head {
		display: flex;
		align-items: center;
		padding-block-end: 7px;
		border-block-end: 1px solid var(--color-rule);
		min-block-size: 1.8125rem;
		min-inline-size: 0;
	}

	.receipt-day-info {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
		white-space: nowrap;
		overflow: hidden;
	}
	.receipt-date {
		font-size: var(--console-body-size);
		font-weight: 600;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.receipt-count {
		font-size: var(--console-small-size);
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.status-pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 8px;
		border-radius: 999px;
		font-size: var(--console-small-size);
		font-weight: 500;
		line-height: 1;
		white-space: nowrap;
		flex: none;
	}
	.status-pill[data-tone='good'] {
		color: var(--headline-delta-good);
		background: var(--headline-delta-good-bg);
	}
	.status-pill[data-tone='warn'] {
		color: var(--color-text);
		background: color-mix(in srgb, var(--operation-partial) 22%, transparent);
	}
	.status-pill[data-tone='bad'] {
		color: var(--headline-delta-bad);
		background: var(--headline-delta-bad-bg);
	}
	.status-pill[data-tone='neutral'] {
		color: var(--color-text-secondary);
		background: var(--color-surface-sunken);
	}

	.receipt-body {
		display: grid;
		grid-template-columns: minmax(195px, 0.78fr) minmax(0, 1.55fr);
		gap: 14px;
		min-block-size: 0;
	}
	@media (max-width: 720px) {
		.receipt-body {
			grid-template-columns: 1fr;
			grid-template-rows: minmax(0, 2fr) minmax(0, 3fr);
			gap: 7px;
		}
	}

	.attempt-col-box,
	.run-detail {
		display: grid;
		align-content: start;
		gap: 5px;
	}
	.attempt-col-box,
	.events-col-box {
		min-block-size: 0;
		overflow-y: auto;
		scrollbar-gutter: stable;
		scrollbar-width: thin;
		scrollbar-color: var(--color-rule-strong) transparent;
	}
	.attempt-pick {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-2);
		min-block-size: 1.875rem;
		text-align: start;
		padding: var(--space-1) var(--space-2);
		background: transparent;
		border: 0;
		border-radius: var(--radius-sm);
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}
	.attempt-pick time, .run-time { font-variant-numeric: tabular-nums; font-weight: 600; }
	.attempt-pick time { font-size: var(--console-body-size); }
	.attempt-pick .attempt-state { font-size: var(--console-small-size); font-weight: 400; }
	.attempt-pick.inspected {
		outline: 1px solid var(--color-rule-strong);
		outline-offset: -1px;
	}
	.attempt-pick:focus-visible { outline: 2px solid var(--color-focus); outline-offset: -2px; }
	.attempt-state { display: inline-flex; align-items: center; gap: var(--space-1); color: var(--color-text-secondary); }
	.run-detail { padding-block-end: var(--space-2); border-block-end: 1px solid var(--color-rule); }
	.run-identity { margin: 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.run-identity code { color: var(--color-text); }
	.attempt-caption { gap: var(--space-2); padding-inline: var(--space-2); }
	.attempt-caption strong { color: var(--color-text); font-weight: 570; }
	@media (max-width: 720px) {
		.receipt-day-info { flex-wrap: wrap; }
		.receipt-count { flex-basis: 100%; white-space: normal; }
	}
	.sub-caption {
		font-size: var(--console-small-size);
		color: var(--color-text-tertiary);
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.show-all-btn {
		border: 0;
		background: none;
		color: var(--operation-written);
		font: inherit;
		cursor: pointer;
		padding: 0;
	}
	.shard-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.shard-pill {
		appearance: none;
		border: 1px solid var(--color-rule);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--console-small-size);
		font-weight: 500;
		line-height: 1;
		padding: 3.5px 6.5px;
		border-radius: 5px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		cursor: pointer;
		font-variant-numeric: tabular-nums;
	}
	.shard-pill:hover {
		border-color: var(--color-rule-strong);
	}
	.shard-pill.selected {
		border-color: var(--pin-band-side);
		background: var(--pin-band-fill);
	}

	.events-col-box {
		border-inline-start: 1px solid var(--color-rule);
		padding-inline-start: 14px;
		display: grid;
		align-content: start;
		gap: 5px;
	}
	.events-col-box:focus-visible { outline: 2px solid var(--color-focus); outline-offset: -2px; }
	@media (max-width: 720px) {
		.events-col-box {
			border-inline-start: 0;
			padding-inline-start: 0;
			border-block-start: 1px solid var(--color-rule);
			padding-block-start: 6px;
		}
	}
	.event-item {
		display: grid;
		gap: 2px;
		font-size: var(--console-small-size);
		line-height: 1.35;
	}
	.event-title-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
		line-height: 1.25;
		color: var(--color-text);
	}
	.event-mark {
		inline-size: 12px;
		block-size: 12px;
		flex: 0 0 12px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}
	.event-task-code {
		font-family: var(--console-code-face, monospace);
		font-size: 0.72rem;
		line-height: 1.25;
		color: var(--color-text);
	}
	.event-desc {
		padding-inline-start: 17px;
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
	}
	.task-report { padding-block: var(--space-1); }
	.task-facts { color: var(--color-text-secondary); font-variant-numeric: tabular-nums; }
	.recovery-note { display: flex; align-items: baseline; gap: var(--space-1); }
</style>
