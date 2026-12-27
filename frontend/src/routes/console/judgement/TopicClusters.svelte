<script lang="ts">
	/** Which reports did each story cluster of one day hold, and does the judge agree? */
	import { clusterSquares } from '$lib/charts/d3/clusterSquares';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { factsOf, markReadout, recordsOf } from '$lib/charts/readout';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import type { ViewAnswer } from '$lib/console/judgement/load-topic-records';
	import { clockUtc, longDate, plural } from '$lib/format';
	import type { ReportMark, ViewReport } from '../../../../../packages/common-contracts/src/schemas/topic-tree-view.schema';
	import TopicWaiting from './TopicWaiting.svelte';

	let { answer, square, onRetry }: { answer: ViewAnswer; square: number; onRetry: () => void } = $props();

	const GAP = 3;
	const MARK_WORDS: Record<ReportMark, string> = {
		agreed: 'The judge agrees', intruder: 'Does not belong', missing: 'Belongs here but is elsewhere', unjudged: 'Not judged'
	};
	const uid = $props.id();
	let chosen = $state<string | null>(null);
	let selected = $state<number | null>(null);
	let measured = $state<number | null>(null);

	const view = $derived(answer.state === 'ready' ? answer.view : null);
	const dates = $derived((view?.cluster_days ?? []).map((day) => day.date).reverse());
	const shown = $derived((view?.cluster_days ?? []).find((day) => day.date === (chosen ?? dates[0])) ?? null);
	const width = $derived(chartWidth(measured, 320));
	const rows = $derived.by(() => {
		if (shown === null) return [];
		const groups = [
			...shown.clusters.map((cluster) => ({ id: cluster.cluster_id, name: cluster.name, reports: cluster.reports, left: cluster.reports_left_out, missed: false })),
			...shown.missed_groups.map((reports, at) => ({ id: `missed-${at}`, name: reports[0]!.title, reports, left: 0, missed: true }))
		];
		let start = 0;
		return groups.map((group) => {
			const row = { ...group, start, layout: clusterSquares(group.reports.length, { width, size: square, gap: GAP }) };
			start += group.reports.length;
			return row;
		});
	});
	const reports = $derived(rows.flatMap((row) => row.reports.map((report) => ({ report, row }))));
	const records = $derived(recordsOf(reports.map(({ report, row }) => factsOf(report.title, [
		{ label: 'Source', value: report.source },
		{ label: 'Published', value: `${longDate(report.at.slice(0, 10))}, ${clockUtc(report.at)}` },
		{ label: 'Judge', value: MARK_WORDS[report.mark] },
		{ label: 'Cluster', value: row.missed ? 'none: each stands alone' : row.name }
	], 'not recorded'))));

	function summary(held: readonly ViewReport[]): string {
		const counts = (['agreed', 'intruder', 'missing', 'unjudged'] as const)
			.map((mark) => [mark, held.filter((report) => report.mark === mark).length] as const)
			.filter(([, count]) => count > 0)
			.map(([mark, count]) => `${count} ${MARK_WORDS[mark].toLowerCase()}`);
		return `${held.length} ${plural(held.length, 'report', 'reports')}: ${counts.join(', ')}.`;
	}

	/** Up and Down move to the same place in the neighbouring cluster; Left and Right step along the reports. */
	function jump(event: KeyboardEvent) {
		if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || reports.length === 0) return;
		event.preventDefault();
		const at = selected ?? 0;
		const index = rows.findIndex((row) => at >= row.start && at < row.start + row.reports.length);
		const next = rows[index + (event.key === 'ArrowUp' ? -1 : 1)];
		if (next) selected = next.start + Math.min(at - rows[index]!.start, next.reports.length - 1);
	}
</script>

{#snippet mark(x: number, y: number, kind: ReportMark, at: number | null)}
	<g transform="translate({x},{y})" data-readout-at={at} data-mark={kind} class:picked={at !== null && selected === at}>
		<rect class="square {kind}" width={square} height={square} rx="2" />
		{#if kind === 'agreed'}
			<path class="glyph" d={`M${square * 0.22},${square * 0.52}l${square * 0.2},${square * 0.2}l${square * 0.36},-${square * 0.42}`} />
		{:else if kind === 'intruder'}
			<path class="glyph" d={`M${square * 0.2},${square * 0.8}L${square * 0.8},${square * 0.2}`} />
		{/if}
	</g>
{/snippet}

<Panel id="topic-clusters" title="Clusters on a day" wide state={answer.state} loading={answer.state === 'loading'}
	comparison="each story cluster's reports against the judge's answers">
	{#if view !== null && shown !== null}
		<p class="intro" data-panel-question="Does each story cluster hold one story, and all of it?">
			Each square is one report, in time order, in the clusters holding two or more. Pick a day; the window control does
			not move these.
		</p>
		<div class="days" role="group" aria-label="Day">
			{#each dates as date (date)}
				<button type="button" aria-pressed={shown.date === date} onclick={() => { chosen = date; selected = null; }}>{longDate(date)}</button>
			{/each}
		</div>
		<ul class="key" aria-label="Key">
			{#each ['agreed', 'intruder', 'missing', 'unjudged'] as const as kind (kind)}
				<li><svg width={square} height={square} aria-hidden="true">{@render mark(0, 0, kind, null)}</svg> {MARK_WORDS[kind]}</li>
			{/each}
		</ul>
		{#if rows.length === 0}
			<p class="note">No story cluster of this day holds two or more reports.</p>
		{:else}
			<div data-chart-type="clusterSquares" data-readout-records>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
				<ol tabindex="0" aria-describedby={`${uid}-keys`} onkeydown={jump}
					use:markReadout={{ count: reports.length, walk: 'row', selected, onSelect: (at) => (selected = at), hover: { name: 'topic-clusters', readout: records } }}>
					{#each rows as row, index (row.id)}
						<li data-cluster={row.id} class:missed={row.missed}>
							<span class="name">{row.missed ? 'Left apart' : row.name}</span>
							<div class="squares" use:observeWidth={(next) => { if (index === 0) measured = next; }}>
								<svg width={width} height={row.layout.height} role="img" aria-label={summary(row.reports)}>
									{#each row.reports as report, at (report.story_id)}
										{@render mark(row.layout.squares[at]!.x, row.layout.squares[at]!.y, report.mark, row.start + at)}
									{/each}
								</svg>
								{#if row.left > 0}<span class="more">and {row.left} more</span>{/if}
							</div>
						</li>
					{/each}
				</ol>
				<ChartReadout readout={records[selected ?? 0] ?? null} name="topic-clusters" maxShare={1} resting={selected === null}
					hint="Point at a square to read its report. Left and Right step through reports, Up and Down through clusters." />
			</div>
			<p id={`${uid}-keys`} class="screen">Left and Right step through reports, Up and Down through clusters.</p>
		{/if}
		<p class="note">
			{shown.stood_alone} {plural(shown.stood_alone, 'report', 'reports')} stood alone.
			{#if shown.clusters_left_out > 0}{shown.clusters_left_out} smaller {plural(shown.clusters_left_out, 'cluster', 'clusters')} not listed.{/if}
		</p>
	{:else}
		<TopicWaiting shape="squares" height={200} loading={answer.state === 'loading'}
			sentence={answer.state === 'loading' ? 'Reading the tree view.'
				: answer.state === 'unreachable' ? 'The tree view did not arrive.'
				: answer.state === 'refused' ? 'The tree view could not be read.'
				: 'Story clusters appear once a night has drafted the tree view.'}
			onRetry={answer.state === 'unreachable' ? onRetry : null} />
	{/if}
</Panel>

<style>
	.intro, .note { margin: 0 0 var(--space-2); color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.days { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-block-end: var(--space-2); }
	.days button {
		padding: var(--console-control-padding-block) var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		cursor: pointer;
	}
	.days button[aria-pressed='true'] { background: var(--color-surface-sunken); color: var(--color-text); border-color: var(--color-text-secondary); }
	.days button:focus-visible, ol:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	.key { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: 0 0 var(--space-2); padding: 0; list-style: none; font-size: var(--text-xs); color: var(--color-text-secondary); }
	.key li { display: inline-flex; align-items: center; gap: var(--space-1); }
	ol { margin: 0; padding: 0; list-style: none; }
	ol li {
		display: grid;
		grid-template-columns: minmax(0, 18rem) minmax(0, 1fr);
		align-items: start;
		gap: var(--space-3);
		padding-block: var(--space-1);
		border-block-end: 1px solid var(--color-rule);
		font-size: var(--console-small-size);
	}
	li.missed .name { color: var(--color-text-tertiary); font-style: italic; }
	.name { color: var(--color-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.squares { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-inline-size: 0; }
	.squares svg { display: block; max-inline-size: 100%; overflow: visible; }
	.more { color: var(--color-text-tertiary); font-size: var(--text-xs); }
	.square.agreed { fill: var(--fill-high); }
	.square.intruder { fill: var(--fill-low); }
	.square.missing { fill: var(--color-surface); stroke: var(--fill-low); stroke-width: 1.5; stroke-dasharray: 3 2; }
	.square.unjudged { fill: var(--chart-8); }
	.glyph { fill: none; stroke: var(--color-surface); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
	g.picked .square { stroke: var(--color-text); stroke-width: 2; }
	.screen { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
	@media (max-width: 639px) {
		ol li { grid-template-columns: minmax(0, 1fr); gap: var(--space-1); }
		.name { white-space: normal; }
	}
</style>
