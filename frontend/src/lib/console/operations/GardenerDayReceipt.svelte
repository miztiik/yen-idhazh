<script lang="ts">
	/** What shard outcomes, rollup packs, and task explanations belong to the inspected Gardener day? */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import type { CompactWrite } from '$lib/data/compact-write-footer';
	import { dayMonth, longDate } from '$lib/format';
	import { periodLabel } from './gardener-activity';
	import GardenerMark from './GardenerMark.svelte';
	import {
		describeGardenerTasks,
		GARDENER_HELP_COPY,
		type GardenerDaySummary,
		type TaskReport
	} from './gardener-reports';

	let {
		summary,
		tasks,
		dayWrites,
		eventDays,
		onStepDay
	}: {
		summary: GardenerDaySummary;
		tasks: readonly TaskReport[];
		dayWrites: readonly CompactWrite[];
		eventDays: readonly string[];
		onStepDay: (day: string) => void;
	} = $props();

	let selectedShard = $state<number | null>(null);
	$effect(() => {
		void summary.day;
		selectedShard = null;
	});

	const monthlyWrites = $derived(dayWrites.filter((write) => write.period === 'monthly'));
	const yearlyWrites = $derived(dayWrites.filter((write) => write.period === 'yearly'));
	const describedEvents = $derived(
		describeGardenerTasks(tasks).filter((ev) => selectedShard === null || ev.shard === selectedShard)
	);
	const eventIndex = $derived(eventDays.indexOf(summary.day));

	function helpForBadge(key: 'limit' | 'deferred' | 'failed' | 'recovered'): string {
		return GARDENER_HELP_COPY[key];
	}

	function step(direction: -1 | 1) {
		if (eventDays.length === 0) return;
		let nextIdx = eventDays.indexOf(summary.day);
		if (nextIdx < 0) {
			if (direction < 0) {
				const earlier = [...eventDays].reverse().find((day) => day < summary.day);
				nextIdx = earlier ? eventDays.indexOf(earlier) : eventDays.length - 1;
			} else {
				const later = eventDays.find((day) => day > summary.day);
				nextIdx = later ? eventDays.indexOf(later) : 0;
			}
		} else {
			nextIdx = (nextIdx + direction + eventDays.length) % eventDays.length;
		}
		const target = eventDays[nextIdx];
		if (target) onStepDay(target);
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
					{summary.exhausted} / {summary.live} tasks finished
				{/if}
			</span>
		</div>

		<div class="caret-nav" role="group" aria-label="Step between days with events">
			<button
				type="button"
				class="caret-btn"
				disabled={eventDays.length === 0}
				onclick={() => step(-1)}
				aria-label="Previous day with events"
			>
				&lsaquo;
			</button>
			<span class="caret-center">
				{#if eventDays.length === 0}
					0 event days
				{:else if eventIndex >= 0}
					<strong>{dayMonth(summary.day)}</strong> &middot; {eventIndex + 1} of {eventDays.length} with events
				{:else}
					<strong>{dayMonth(summary.day)}</strong> &middot; jump {eventDays.length} event {eventDays.length === 1 ? 'day' : 'days'}
				{/if}
			</span>
			<button
				type="button"
				class="caret-btn"
				disabled={eventDays.length === 0}
				onclick={() => step(1)}
				aria-label="Next day with events"
			>
				&rsaquo;
			</button>
		</div>
	</header>

	<div class="receipt-body">
		<div class="shard-col-box">
			<div class="sub-caption">
				<span>Shards (S0..S{summary.expectedShards - 1})</span>
				{#if selectedShard !== null}
					<button type="button" class="show-all-btn" onclick={() => { selectedShard = null; }}>Show all</button>
				{:else}
					<span>Click to filter</span>
				{/if}
			</div>
			<div class="shard-pills">
				{#each summary.shardStates as st, shardIdx (shardIdx)}
					<button
						type="button"
						class="shard-pill"
						class:selected={selectedShard === shardIdx}
						onclick={() => { selectedShard = selectedShard === shardIdx ? null : shardIdx; }}
					>
						<GardenerMark kind={st} size={10} />
						<span>S{shardIdx}</span>
					</button>
				{/each}
			</div>
		</div>

		<div class="events-col-box">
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
			{:else}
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

				{#each describedEvents as ev, idx (`${ev.shard}-${ev.task}-${ev.badgeKey}-${idx}`)}
					<div class="event-item">
						<div class="event-title-line">
							<span class="event-mark"><GardenerMark kind={ev.mark} size={11} /></span>
							<strong>Shard {ev.shard}</strong>
							<span class="event-task-code">{ev.task}</span>
							<span>&middot;</span>
							<ChartMethod label={`Explain ${ev.badgeWord} for ${ev.task}`} text={ev.badgeWord}>
								{#snippet children()}
									<strong><GardenerMark kind={ev.mark} size={11} />{ev.badgeWord}</strong>
									<p>{helpForBadge(ev.badgeKey)}</p>
								{/snippet}
							</ChartMethod>
						</div>
						<div class="event-desc">{ev.explain}</div>
					</div>
				{/each}

				{#if describedEvents.length === 0 && (selectedShard !== null || (monthlyWrites.length === 0 && yearlyWrites.length === 0))}
					<div class="event-item">
						<div class="event-title-line">
							<span class="event-mark"><GardenerMark kind="complete" size={11} /></span>
							<strong>
								<ChartMethod label="Explain Completed state" text="All active tasks exhausted">
									{#snippet children()}
										<strong><GardenerMark kind="complete" size={11} />Completed</strong>
										<p>{GARDENER_HELP_COPY.complete}</p>
									{/snippet}
								</ChartMethod>
							</strong>
						</div>
						<div class="event-desc">
							{selectedShard !== null ? `Shard S${selectedShard}` : `All ${summary.shardsReported} shards`} completed {summary.exhausted} of {summary.live} scheduled tasks cleanly with zero errors, deferrals, or cap stops.
						</div>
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
		background: color-mix(in srgb, var(--color-surface-sunken) 48%, var(--color-surface));
		padding: 10px 14px;
		display: grid;
		grid-template-rows: auto 1fr;
		gap: 9px;
		block-size: 9.25rem;
		min-inline-size: 0;
		max-inline-size: 100%;
	}
	@media (max-width: 720px) {
		.day-receipt {
			block-size: 13.75rem;
			padding: 10px;
		}
	}

	.receipt-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
		padding-block-end: 7px;
		border-block-end: 1px solid var(--color-rule);
		min-block-size: 1.8125rem;
		min-inline-size: 0;
	}
	@media (max-width: 720px) {
		.receipt-head {
			flex-direction: column;
			align-items: stretch;
			gap: 6px;
		}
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

	.caret-nav {
		display: inline-flex;
		align-items: center;
		background: var(--color-surface);
		border: 1px solid var(--color-rule);
		border-radius: 999px;
		block-size: 1.5625rem;
		padding: 1px;
		flex: none;
		min-inline-size: 0;
		max-inline-size: 100%;
	}
	@media (max-width: 720px) {
		.caret-nav {
			display: flex;
			inline-size: 100%;
			justify-content: space-between;
		}
	}
	.caret-btn {
		appearance: none;
		border: 0;
		background: transparent;
		color: var(--color-text-secondary);
		inline-size: 1.5rem;
		block-size: 1.3125rem;
		border-radius: 999px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		font-size: 0.9rem;
		line-height: 1;
		padding: 0;
	}
	.caret-btn:hover:not(:disabled) {
		background: var(--color-surface-sunken);
		color: var(--color-text);
	}
	.caret-btn:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.caret-center {
		padding-inline: var(--space-2);
		font-size: var(--console-small-size);
		color: var(--color-text-secondary);
		white-space: nowrap;
		min-inline-size: 8.5rem;
		text-align: center;
		font-variant-numeric: tabular-nums;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	@media (max-width: 720px) {
		.caret-center {
			min-inline-size: 0;
			flex: 1 1 auto;
		}
	}
	.caret-center strong {
		color: var(--color-text);
		font-weight: 600;
	}

	.receipt-body {
		display: grid;
		grid-template-columns: minmax(195px, 0.78fr) minmax(0, 1.55fr);
		gap: 14px;
		min-block-size: 0;
		overflow: hidden;
	}
	@media (max-width: 720px) {
		.receipt-body {
			grid-template-columns: 1fr;
			grid-template-rows: auto 1fr;
			gap: 7px;
		}
	}

	.shard-col-box {
		display: grid;
		align-content: start;
		gap: 5px;
		overflow-y: auto;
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
		overflow-y: auto;
		display: grid;
		align-content: start;
		gap: 5px;
	}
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
</style>
