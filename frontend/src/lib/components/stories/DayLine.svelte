<script lang="ts">
	/** When did each newsroom file, across the story's days? */
	import { clockUtc, dayMonth } from '$lib/format';
	import { sourceTone } from '$lib/reader-tones';
	import { daySpan, daysOn, hourMarks, midnights, share, stackDots } from '$lib/stories/lay-out-day-line';
	import type { Report } from '$lib/stories/read-stories';

	let {
		reports,
		date,
		live,
		lit,
		onLight,
		onPick
	}: {
		/** Timed reports, oldest first. */
		reports: Report[];
		date: string;
		/** A current edition draws where "now" is and what of today is still to come. */
		live: boolean;
		lit: string | null;
		onLight: (id: string | null) => void;
		onPick: (id: string) => void;
	} = $props();

	/** One dot's side, in px: the drawing's own unit. */
	const SIZE = 10;
	const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	const weekday = (day: string) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]!;

	let width = $state(0);
	let now = $state<number | null>(null);
	$effect(() => {
		now = live ? Date.now() : null;
	});

	const times = $derived(reports.map((report) => Date.parse(report.time!)));
	const line = $derived(daySpan(times, date));
	const x = (at: number) => share(line, at) * Math.max(0, width - SIZE);
	const middle = (at: number) => x(at) + SIZE / 2;
	const lefts = $derived(times.map(x));
	const levels = $derived(stackDots(lefts, SIZE));
	const rows = $derived(Math.max(3, ...levels.map((level) => level + 1)));
	const marked = $derived(reports.findIndex((report) => report.item_id === lit));
	const nowShown = $derived(now !== null && now > line.start && now < line.end);

	/** The dot nearest the pointer, a row apart counting half. */
	function nearest(event: MouseEvent): Report {
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const px = event.clientX - box.left;
		const py = box.bottom - event.clientY;
		const gap = (index: number) =>
			Math.hypot(lefts[index]! + SIZE / 2 - px, (levels[index]! * (SIZE + 2) + 3 + SIZE / 2 - py) / 2);
		let best = 0;
		for (let index = 1; index < reports.length; index += 1) if (gap(index) < gap(best)) best = index;
		return reports[best]!;
	}
</script>

<figure class="axis">
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_mouse_events_have_key_events -->
	<div
		class="plot"
		class:focus={marked >= 0}
		bind:clientWidth={width}
		style:block-size="{rows * (SIZE + 2) + 20}px"
		onmousemove={(event) => onLight(nearest(event).item_id)}
		onmouseleave={() => onLight(null)}
		onclick={(event) => onPick(nearest(event).item_id)}
	>
		{#if width > 0}
			{#each midnights(line) as at (at)}
				<span class="midnight" style:left="{middle(at)}px"></span>
			{/each}
			{#if nowShown}
				<span class="later" style:left="{middle(now!)}px"></span>
				<span class="now" class:edge={middle(now!) > width - 70} style:left="{middle(now!)}px">
					<em>now {clockUtc(new Date(now!).toISOString()).slice(0, 5)}</em>
				</span>
			{/if}
			{#each reports as report, index (report.item_id)}
				<i
					class="dot newsroom"
					class:on={report.item_id === lit}
					style:--swatch={sourceTone(report.source_id).bg}
					style:left="{lefts[index]}px"
					style:bottom="{levels[index]! * (SIZE + 2) + 3}px"
				></i>
			{/each}
			{#if marked >= 0}
				{@const report = reports[marked]!}
				<span class="guide newsroom" style:--swatch={sourceTone(report.source_id).bg} style:transform="translateX({lefts[marked]! + SIZE / 2}px)">
					<em style:translate="{-share(line, times[marked]!) * 100}% 0">{clockUtc(report.time!).slice(0, 5)} {report.source_name}</em>
				</span>
			{/if}
		{/if}
	</div>
	<figcaption>
		<div>
			{#each hourMarks(line) as mark (mark.at)}
				<span style:left="{middle(mark.at)}px">{mark.label}</span>
			{/each}
		</div>
		<div>
			{#each daysOn(line) as day (day.date)}
				{@const wide = x(day.to) - x(day.from)}
				<b style:left="{middle(day.from)}px" style:max-inline-size="{wide}px">
					{wide > 80 ? `${weekday(day.date)} ${dayMonth(day.date)}` : `${weekday(day.date)} ${Number(day.date.slice(8))}`}
				</b>
			{/each}
		</div>
	</figcaption>
</figure>

<style>
	.axis {
		min-inline-size: 0;
		margin: 0;
	}
	.plot {
		position: relative;
		border-block-end: 1px solid var(--color-rule-strong);
		cursor: crosshair;
	}
	.dot {
		position: absolute;
		z-index: 1;
		inline-size: 10px;
		block-size: 10px;
		border-radius: 3px;
		background: var(--newsroom);
		transition:
			transform var(--dur-fast) var(--ease-standard),
			opacity var(--dur-fast) var(--ease-standard),
			box-shadow var(--dur-fast) var(--ease-standard);
	}
	/* The lit report glows in its newsroom's colour and the rest step back. */
	.focus .dot {
		opacity: 0.35;
	}
	.focus .dot.on {
		z-index: 2;
		opacity: 1;
		transform: scale(1.5);
		box-shadow:
			0 0 0 3px color-mix(in srgb, var(--newsroom) 28%, transparent),
			0 0 12px 2px color-mix(in srgb, var(--newsroom) 65%, transparent);
	}
	.guide {
		position: absolute;
		inset-block: 0;
		inset-inline-start: 0;
		inline-size: 0;
		border-inline-start: 1px solid var(--newsroom);
		pointer-events: none;
		transition: transform var(--dur-base) var(--ease-standard);
	}
	.guide em {
		position: absolute;
		inset-block-start: -2px;
		z-index: 3;
		border: 1px solid var(--newsroom);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		padding: 1px var(--space-2);
		color: var(--color-text);
		font-size: 0.65625rem;
		font-style: normal;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.midnight {
		position: absolute;
		inset-block: 1rem 0;
		border-inline-start: 1px dashed var(--color-rule-strong);
	}
	.now {
		position: absolute;
		inset-block: 1rem -1px;
		inline-size: 0;
		border-inline-start: 2px solid var(--color-accent);
	}
	.now em {
		position: absolute;
		inset-block-start: -0.95rem;
		inset-inline-start: -1px;
		transform: translateX(-50%);
		color: var(--color-accent);
		font-size: 0.65625rem;
		font-style: normal;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.now.edge em {
		inset-inline-start: 1px;
		transform: translateX(-100%);
	}
	/* The part of today still to come. */
	.later {
		position: absolute;
		inset-block: 1rem 0;
		inset-inline-end: 0;
		background: repeating-linear-gradient(
			135deg,
			transparent 0 4px,
			color-mix(in srgb, var(--color-rule-strong) 45%, transparent) 4px 5px
		);
	}
	figcaption {
		display: grid;
		gap: 2px;
		margin-block-start: var(--space-1);
		color: var(--color-text-tertiary);
		font-size: 0.625rem;
		font-variant-numeric: tabular-nums;
	}
	figcaption div {
		position: relative;
		block-size: 0.875rem;
	}
	figcaption span {
		position: absolute;
		transform: translateX(-50%);
	}
	figcaption b {
		position: absolute;
		overflow: hidden;
		color: var(--color-text-secondary);
		font-size: 0.6875rem;
		white-space: nowrap;
	}
</style>
