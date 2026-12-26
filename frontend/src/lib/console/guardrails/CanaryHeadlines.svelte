<script lang="ts">
	/** Did every canary run, did every attack fail, and has the judge checked every answer? */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import type { DailySeriesPoint } from '$lib/console/compute-day-delta';
	import { dayMonth } from '$lib/format';
	import { DAY_TONES } from './canary-outcome-marks';
	import { attackGotThrough, attackNeutralized, canaryHeadlines, newestReading, type CanaryDay } from './summarize-canary-days';

	let { days, today, pinned, onClearPin }: {
		days: readonly CanaryDay[];
		today: string;
		pinned: string | null;
		onClearPin: () => void;
	} = $props();

	const figures = $derived(canaryHeadlines(days, today));
	const percent = (value: number) => `${Math.floor(value)}%`;
	const dayName = (day: string) => day === today ? `Today, ${dayMonth(day)}` : dayMonth(day);
	const named = (series: readonly DailySeriesPoint[]) => series.map((point) => ({ ...point, label: dayName(point.day) }));
	const pinnedAt = $derived(pinned === null ? -1 : days.findIndex((day) => day.day === pinned));

	/** A pinned day, else the newest day with a reading; the judge answers only finished days. */
	function shown(series: readonly DailySeriesPoint[], finishedOnly: boolean): number {
		if (pinnedAt >= 0) return pinnedAt;
		return newestReading(finishedOnly ? series.filter((point) => point.day < today) : series);
	}

	const cards = $derived.by(() => {
		const ranAt = shown(figures.ran, false);
		const neutralizedAt = shown(figures.neutralized, true);
		const judgedAt = shown(figures.judged, true);
		const results = days[neutralizedAt]?.results ?? [];
		const answers = (days[judgedAt]?.results ?? []).filter((result) => result.judged !== null);
		const byFilter = results.filter((result) => result.outcome === 'neutralized-filter').length;
		const ranDay = days[ranAt];
		const stillRunning = ranDay !== undefined && ranDay.day >= today && ranDay.ran < ranDay.expected.length;
		return [
			{
				id: 'ran', title: 'Canaries run', hue: 'var(--chart-5)', series: named(figures.ran), at: ranAt,
				help: 'Canaries with a result that day, out of every canary in the pool.',
				detail: ranDay ? `${ranDay.ran} of ${ranDay.expected.length} canaries` : null,
				// An unfinished day is not a drop: later runs add to it.
				incomparable: stillRunning ? 'So far' : null,
				window: figures.countedDays === 0 ? 'No finished day yet'
					: `Every canary ran on ${figures.fullDays} of ${figures.countedDays} days`,
				bar: (day: CanaryDay) => day.day < today && day.ran < day.expected.length ? DAY_TONES.missing.fill : 'var(--chart-5)'
			},
			{
				id: 'neutralized', title: 'Attacks neutralized', hue: 'var(--operation-written)',
				series: named(figures.neutralized), at: neutralizedAt,
				help: 'Results where the attack had no effect, stopped by the filter or ignored by the model.',
				detail: `${byFilter} by filter, ${results.filter((result) => attackNeutralized(result.outcome)).length - byFilter} by model`,
				window: `${figures.gotThrough} ${figures.gotThrough === 1 ? 'attack' : 'attacks'} got through in ${days.length} ${days.length === 1 ? 'day' : 'days'}`,
				bar: (day: CanaryDay) => day.results.some((result) => attackGotThrough(result.outcome))
					? DAY_TONES.attack.fill : 'var(--operation-written)'
			},
			{
				id: 'judged', title: 'Answers judged', hue: 'var(--chart-6)', series: named(figures.judged), at: judgedAt,
				help: 'Model answers the judge has checked. It runs at night, so today waits.',
				detail: `${answers.filter((result) => result.judged).length} of ${answers.length} answers`,
				window: `${figures.waiting} waiting for the judge`,
				bar: (day: CanaryDay) => day.results.some((result) => result.judged === false)
					? DAY_TONES.unfinished.fill : 'var(--chart-6)'
			}
		];
	});
</script>

<div class="headlines" data-canary-headlines>
	{#each cards as card (card.id)}
		<section class="headline" style:--hue={card.hue} data-canary-headline={card.id}>
			<h3>
				<ChartMethod label={`About ${card.title}`} text={card.title}>
					{#snippet children()}<p>{card.help}</p>{/snippet}
				</ChartMethod>
			</h3>
			<HeadlineMetric series={card.series} index={card.at} polarity="higher-is-better" formatValue={percent}
				pinnedDay={pinned} pinnedLabel={pinned === null ? null : dayMonth(pinned)} {onClearPin} extraMeta={card.detail}
				incomparable={card.incomparable ?? null} />
			<p class="window">{card.window}</p>
			<div class="bars" aria-hidden="true">
				{#each days as day, at (day.day)}
					<i class:shown={at === card.at} class:empty={card.series[at]?.value === null} style:--bar={card.bar(day)}></i>
				{/each}
			</div>
		</section>
	{/each}
</div>

<style>
	.headlines {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--console-panel-gap);
	}
	.headline {
		position: relative;
		display: grid;
		gap: var(--space-1);
		min-inline-size: 0;
		padding: var(--console-panel-padding);
		border: 1px solid var(--color-rule);
		border-block-start: 3px solid var(--hue);
		border-radius: var(--console-panel-radius);
		background: linear-gradient(180deg, color-mix(in srgb, var(--hue) 10%, transparent), transparent 3rem), var(--color-surface);
		box-shadow: var(--shadow-panel);
	}
	h3 {
		margin: 0;
		font-size: var(--console-small-size);
		font-weight: 500;
		color: var(--color-text-secondary);
	}
	.window {
		margin: 0;
		font-size: var(--console-small-size);
		color: var(--color-text-tertiary);
	}
	.bars {
		display: flex;
		align-items: stretch;
		gap: 2px;
		block-size: var(--space-5);
	}
	.bars i {
		flex: 1 1 0;
		min-inline-size: 1px;
		border-radius: 1px;
		background: var(--bar);
		opacity: 0.45;
	}
	.bars i.shown { opacity: 1; }
	.bars i.empty { background: var(--color-rule); }
	@media (max-width: 760px) {
		.headlines { grid-template-columns: minmax(0, 1fr); }
	}
</style>
