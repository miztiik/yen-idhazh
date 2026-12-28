<script lang="ts">
	/** What did each newsroom's headline say, day by day? */
	import { base } from '$app/paths';
	import { clockUtc, dayMonth } from '$lib/format';
	import { storyHref } from '$lib/links';
	import { sourceTone } from '$lib/reader-tones';
	import type { Report } from '$lib/stories/read-stories';

	let {
		reports,
		date,
		ours,
		rowsFirst,
		lit,
		unfolded,
		onLight,
		onUnfold
	}: {
		/** Every report of the story, earlier days included, oldest first. */
		reports: Report[];
		date: string;
		/** Our story on the latest earlier day, linked beside that day's name. */
		ours: { date: string; item_id: string } | null;
		/** How many of a day's first reports show before the rest fold. */
		rowsFirst: number;
		lit: string | null;
		unfolded: ReadonlySet<string>;
		onLight: (id: string | null) => void;
		onUnfold: (day: string) => void;
	} = $props();

	const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	const heading = (day: string) => `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${dayMonth(day)}`;

	const dayOf = (report: Report) => report.time?.slice(0, 10) ?? report.date;
	const days = $derived([...new Set([...(ours ? [ours.date] : []), ...reports.map(dayOf)])].sort());

	/** A long day keeps its first reports and its latest; the middle folds. */
	function split(day: string) {
		const list = reports.filter((report) => dayOf(report) === day);
		const keep = days.length > 1 ? Math.max(1, rowsFirst - 1) : rowsFirst;
		if (list.length <= keep + 1 || unfolded.has(day)) return { head: list, hidden: 0, tail: [] };
		return { head: list.slice(0, keep), hidden: list.length - keep - 1, tail: list.slice(-1) };
	}
	const position = (report: Report) =>
		reports.length < 2 ? '' : report === reports[0] ? ' \u00b7 first' : report === reports.at(-1) ? ' \u00b7 latest' : '';
</script>

{#snippet row(report: Report)}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events, a11y_mouse_events_have_key_events -->
	<li
		class="newsroom"
		class:on={report.item_id === lit}
		data-report={report.item_id}
		style:--swatch={sourceTone(report.source_id).bg}
		onmouseenter={() => onLight(report.item_id)}
		onmouseleave={() => onLight(null)}
		onclick={() => onLight(report.item_id)}
	>
		<p class="title">
			{#if report.time}<time datetime={report.time}>{clockUtc(report.time).slice(0, 5)}</time>{/if}{report.title}
		</p>
		<p class="by">{report.source_name}{position(report)}</p>
	</li>
{/snippet}

<ol class="timeline">
	{#each days as day, at (day)}
		{@const part = split(day)}
		<li class="day">
			<span>{heading(day)}{at === 0 ? ' \u00b7 UTC' : ''}</span>
			{#if ours && day === ours.date}
				<a href={storyHref(base, ours.date, ours.item_id)}>Our story that day &rarr;</a>
			{/if}
		</li>
		{#each part.head as report (report.item_id)}
			{@render row(report)}
		{/each}
		{#if part.hidden > 0}
			<li class="fold">
				<button type="button" onclick={() => onUnfold(day)}>
					Show {part.hidden} more newsroom{part.hidden > 1 ? 's' : ''}
				</button>
			</li>
		{/if}
		{#each part.tail as report (report.item_id)}
			{@render row(report)}
		{/each}
	{/each}
</ol>

<style>
	.timeline {
		position: relative;
		display: grid;
		gap: var(--space-3);
		margin: 0;
		padding: 0 0 0 1.125rem;
		list-style: none;
		text-align: start;
	}
	.timeline::before {
		content: '';
		position: absolute;
		inset-block: var(--space-2);
		inset-inline-start: 4px;
		inline-size: 1px;
		background: var(--color-rule-strong);
	}
	li {
		position: relative;
		border-radius: var(--radius-lg);
		scroll-margin-block: 5rem 0;
		transition: background-color var(--dur-fast) var(--ease-standard);
	}
	li.newsroom::before {
		content: '';
		position: absolute;
		inset-block-start: 6px;
		inset-inline-start: -17px;
		inline-size: 7px;
		block-size: 7px;
		border-radius: 2px;
		background: var(--newsroom);
		transition:
			transform var(--dur-fast) var(--ease-standard),
			box-shadow var(--dur-fast) var(--ease-standard);
	}
	li.on {
		background: color-mix(in srgb, var(--newsroom) 14%, transparent);
		box-shadow: 0 0 0 0.375rem color-mix(in srgb, var(--newsroom) 14%, transparent);
	}
	li.on::before {
		transform: scale(1.5);
		box-shadow: 0 0 8px 2px color-mix(in srgb, var(--newsroom) 65%, transparent);
	}
	.day {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-1) var(--space-3);
		color: var(--color-text-secondary);
		font-size: 0.6875rem;
		font-weight: 800;
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
	}
	.day::before {
		content: '';
		position: absolute;
		inset-block-start: 4px;
		inset-inline-start: -18px;
		inline-size: 9px;
		block-size: 9px;
		border: 2px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface);
	}
	.day a {
		color: var(--color-accent);
		font-size: var(--text-xs);
		font-weight: 700;
		letter-spacing: 0;
		text-transform: none;
	}
	.title {
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.45;
		text-wrap: pretty;
	}
	.title time {
		margin-inline-end: var(--space-2);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.by {
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		line-height: 1.4;
	}
	.fold button {
		background: none;
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		font-weight: 700;
		cursor: pointer;
	}
	.fold button:hover {
		color: var(--color-accent);
	}
</style>
