<script lang="ts">
	/** Which newsrooms reported a story, and when in the day? */
	import { clockUtc, dayMonth } from '$lib/format';
	import { sourceTone } from '$lib/reader-tones';
	import { describeNewsroomCount } from '$lib/stories/describe-newsroom-count';
	import type { Report } from '$lib/stories/read-stories';
	import { stackSquares } from '$lib/stories/stack-squares';

	let {
		reports,
		newsrooms,
		total,
		live,
		date,
		slotHours,
		columnMax
	}: {
		reports: Report[];
		/** Newsrooms on this day; the squares are theirs. */
		newsrooms: number;
		/** Newsrooms over the story's two days, the figure the card leads with. */
		total: number;
		live: boolean;
		date: string;
		slotHours: number;
		columnMax: number;
	} = $props();

	const count = $derived(describeNewsroomCount(newsrooms, total, live ? 'today' : `on ${dayMonth(date)}`));

	/** One square and the gaps between squares, in px: the drawing's own units. */
	const SIZE = 7;
	const stack = $derived(stackSquares(reports.map((report) => report.time), date, slotHours, columnMax));
	// The evening-before column stands apart from the day's.
	const left = (column: number) => column * (SIZE + 2) + (stack.eveningBefore && column > 0 ? 4 : 0);

	let chart = $state<HTMLElement | null>(null);
	let tip = $state<{ report: Report; offset: number } | null>(null);

	function show(report: Report, x: number) {
		const box = chart!.getBoundingClientRect();
		const width = Math.min(300, window.innerWidth - 24);
		const start = Math.min(Math.max(box.left + x - 12, 12), window.innerWidth - width - 12);
		tip = { report, offset: start - box.left };
	}

	const when = (report: Report) =>
		report.time === null
			? ''
			: ` \u00b7 ${report.time.startsWith(date) ? '' : `${dayMonth(report.time.slice(0, 10))} `}${clockUtc(report.time)}`;
</script>

{#if total < 2}
	{@const only = reports[0]!}
	<span class="line solo">
		<i class="newsroom dot" style:--swatch={sourceTone(only.source_id).bg} aria-hidden="true"></i>
		{only.source_name}
	</span>
{:else}
	<span class="line">
		<span
			class="chart"
			bind:this={chart}
			style:inline-size="{left(stack.columns - 1) + SIZE}px"
			style:block-size="{stack.rows * (SIZE + 1) - 1}px"
			aria-hidden="true"
		>
			{#each stack.squares as square (square.report)}
				{@const report = reports[square.report]!}
				<i
					class="square newsroom"
					role="presentation"
					style:--swatch={sourceTone(report.source_id).bg}
					style:left="{left(square.column)}px"
					style:bottom="{square.level * (SIZE + 1)}px"
					onmouseenter={() => show(report, left(square.column))}
					onmouseleave={() => (tip = null)}
				></i>
			{/each}
			{#each stack.overflow as more (more.column)}
				<span class="more" style:left="{left(more.column) - 2}px" style:bottom="{more.level * (SIZE + 1)}px">+{more.count}</span>
			{/each}
			{#if stack.eveningBefore}
				<span class="evening" style:left="{SIZE + 2}px"></span>
			{/if}
			{#if tip}
				<span class="tip" role="tooltip" style:left="{tip.offset}px">
					<span class="who">
						<i class="newsroom dot" style:--swatch={sourceTone(tip.report.source_id).bg}></i>
						{tip.report.source_name}{when(tip.report)}
					</span>
					<span>{tip.report.title}</span>
				</span>
			{/if}
		</span>
		<span>{count}</span>
	</span>
{/if}

<style>
	.line {
		position: relative;
		z-index: 1;
		display: inline-flex;
		flex: none;
		align-items: flex-end;
		gap: var(--space-3);
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		line-height: 1rem;
		white-space: nowrap;
	}
	.solo {
		align-items: center;
		gap: var(--space-2);
	}
	.dot {
		display: inline-block;
		flex: none;
		inline-size: 7px;
		block-size: 7px;
		border-radius: 2px;
		background: var(--newsroom);
	}
	.chart {
		position: relative;
		display: inline-block;
		flex: none;
		margin-block-end: 3px;
	}
	/* The day's line the squares stand on. */
	.chart::after {
		content: '';
		position: absolute;
		inset: auto -1px -3px;
		block-size: 1px;
		background: var(--color-rule-strong);
	}
	.square {
		position: absolute;
		inline-size: 7px;
		block-size: 7px;
		border-radius: 2px;
		background: var(--newsroom);
		transition: transform var(--dur-fast) var(--ease-standard);
	}
	.square:hover {
		z-index: 1;
		transform: scale(1.35);
	}
	.more {
		position: absolute;
		inline-size: 11px;
		color: var(--color-text-tertiary);
		font-size: 0.5625rem;
		font-weight: 700;
		line-height: 7px;
		text-align: center;
	}
	.evening {
		position: absolute;
		inset-block: 0 -3px;
		border-inline-start: 1px dashed var(--color-rule-strong);
	}
	.tip {
		position: absolute;
		inset-block-end: calc(100% + var(--space-2));
		z-index: 40;
		display: grid;
		gap: var(--space-1);
		inline-size: min(18.75rem, calc(100vw - 1.5rem));
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-lg);
		background: var(--color-surface-raised);
		padding: var(--space-2) var(--space-3);
		box-shadow: var(--shadow-lg);
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		white-space: normal;
		pointer-events: none;
	}
	.who {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text);
		font-size: var(--text-xs);
		font-weight: 700;
	}
</style>
