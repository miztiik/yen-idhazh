<script lang="ts">
	/** What happened in one event: its checked answers, how fast it fades and how its story clusters connect? */
	import { eventThread } from '$lib/charts/d3/eventThread';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { factsOf, markReadout, recordsOf } from '$lib/charts/readout';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { countDays } from '$lib/console/span-words';
	import { clockUtc, dayMonth, longDate, plural } from '$lib/format';
	import type { ChartConfig } from '$lib/server/config';
	import type { ViewEvent } from '../../../../../packages/common-contracts/src/schemas/topic-tree-view.schema';

	let { event, relationVersion, height, chart, onClose }: {
		event: ViewEvent;
		relationVersion: string | null;
		height: number;
		chart: ChartConfig;
		onClose: () => void;
	} = $props();

	const ASKS: Record<ViewEvent['five_w1h'][number]['ask'], string> = {
		who: 'Who', what: 'What', whom: 'Whom', where: 'Where', when: 'When', why: 'Why', how: 'How', why_how: 'Why and how'
	};
	let measured = $state<number | null>(null);
	let selected = $state<number | null>(null);

	const width = $derived(chartWidth(measured, chart.width_px));
	const geometry = $derived(eventThread(
		event.clusters.map((cluster) => ({ id: cluster.cluster_id, at: cluster.at, reports: cluster.reports })),
		event.links.map((link) => ({ kind: link.kind, source: link.source_id, target: link.target_id, weight: link.weight, version: link.weight_version })),
		{ width, height, radius: { min: 5, max: 11 }, relationVersion }
	));
	const clusterOf = $derived(new Map(event.clusters.map((cluster) => [cluster.cluster_id, cluster])));
	const picked = $derived(selected === null ? null : geometry.nodes[selected]?.id ?? null);
	const arcs = $derived(geometry.arcs.filter((arc) => arc.strongest || arc.source === picked || arc.target === picked));

	/** A follows link runs from the later cluster to the earlier one. */
	function linkWords(id: string): string[] {
		return event.links.flatMap((link) => {
			const other = link.source_id === id ? link.target_id : link.target_id === id ? link.source_id : null;
			const name = other === null ? undefined : clusterOf.get(other)?.name;
			if (name === undefined) return [];
			if (link.kind === 'related') return [`related to "${name}"`];
			return [link.source_id === id ? `follows "${name}"` : `followed by "${name}"`];
		});
	}

	const records = $derived(recordsOf(geometry.nodes.map((node) => {
		const cluster = clusterOf.get(node.id)!;
		return factsOf(cluster.name, [
			{ label: 'First report', value: `${longDate(cluster.at.slice(0, 10))}, ${clockUtc(cluster.at)}` },
			{ label: 'Reports', value: cluster.reports, format: String },
			...(cluster.event_id === event.event_id ? [] : [{ label: 'In the event', value: cluster.event_name }]),
			{ label: 'Links', value: linkWords(node.id).join('; ') || 'none' }
		], 'not recorded');
	})));
</script>

<section class="thread" aria-labelledby="topic-thread-title" data-topic-thread={event.event_id}>
	<header>
		<h3 id="topic-thread-title">{event.name}</h3>
		<button type="button" onclick={onClose}>Close</button>
	</header>
	<p class="about">
		{event.state}; {plural(event.reports, 'report', 'reports')}.
		{#if event.also_in}Also in the topic "{event.also_in.name}".{/if}
		{#if event.half_life_days !== null}
			Half-life {countDays(Math.max(1, Math.round(event.half_life_days)))}: a report counts half as much after that long.
		{/if}
	</p>
	{#if event.five_w1h.length > 0}
		<dl class="answers" data-event-answers={event.five_w1h.length}>
			{#each event.five_w1h as answer (answer.ask)}
				<dt>{ASKS[answer.ask]}</dt>
				<dd>{answer.text}</dd>
			{/each}
		</dl>
		<p class="source">Read from the event's reports; a model writes why and how.</p>
	{/if}

	{#if event.clusters.length > 0}
		<div class="drawing" use:observeWidth={(next) => (measured = next)} data-chart-type="eventThread" data-readout-records>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<svg width={geometry.width} height={geometry.height} viewBox="0 0 {geometry.width} {geometry.height}" role="group" tabindex="0"
				aria-label="Story clusters by time: follows links above the line, related links below. Left and Right step through the clusters."
				use:markReadout={{ count: geometry.nodes.length, walk: 'row', selected, onSelect: (at) => (selected = at), hover: { name: 'topic-thread', readout: records } }}>
				<line class="axis" x1="0" x2={geometry.width} y1={geometry.axis} y2={geometry.axis} />
				{#each arcs as arc (arc.key)}
					<path class="arc {arc.kind}" d={arc.path} stroke-width={arc.width} data-link={arc.kind} />
				{/each}
				{#each geometry.nodes as node, at (node.id)}
					<circle cx={node.x} cy={node.y} r={node.r} data-readout-at={at} data-cluster={node.id}
						class:outside={clusterOf.get(node.id)!.event_id !== event.event_id} class:picked={selected === at} />
				{/each}
				{#if geometry.nodes.length > 0}
					<text class="tick" x="0" y={geometry.height - 2}>{dayMonth(event.clusters[0]!.at.slice(0, 10))}</text>
					<text class="tick" x={geometry.width} y={geometry.height - 2} text-anchor="end">{dayMonth(event.clusters.at(-1)!.at.slice(0, 10))}</text>
				{/if}
			</svg>
		</div>
		<ol class="dated">
			{#each event.clusters as cluster (cluster.cluster_id)}
				<li>
					<time datetime={cluster.at}>{dayMonth(cluster.at.slice(0, 10))}, {clockUtc(cluster.at)}</time>
					<span class="name">{cluster.name}</span>
					<span class="count">{plural(cluster.reports, 'report', 'reports')}{cluster.event_id === event.event_id ? '' : `, in "${cluster.event_name}"`}</span>
					{#each linkWords(cluster.cluster_id) as words, at (at)}<span class="link">{words}</span>{/each}
				</li>
			{/each}
		</ol>
		<div class="strip">
			<ChartReadout readout={records[selected ?? 0] ?? null} name="topic-thread" maxShare={chart.readout_max_share} resting={selected === null}
				hint="Point at a circle to read it. Left and Right step through them." />
		</div>
		{#if event.clusters_left_out > 0}
			<p class="source">{plural(event.clusters_left_out, 'older story cluster', 'older story clusters')} not drawn.</p>
		{/if}
	{/if}
</section>

<style>
	.thread { display: grid; gap: var(--space-2); margin-block-start: var(--space-3); padding-block-start: var(--space-3); border-block-start: 1px solid var(--color-rule-strong); }
	header { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
	h3 { margin: 0; font-size: var(--text-base); color: var(--color-text); overflow-wrap: anywhere; }
	button {
		padding: var(--console-control-padding-block) var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		cursor: pointer;
	}
	.about, .source { margin: 0; font-size: var(--console-small-size); color: var(--color-text-secondary); }
	.source { color: var(--color-text-tertiary); }
	.answers { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-1) var(--space-3); margin: 0; font-size: var(--text-sm); }
	.answers dt { color: var(--color-text-tertiary); }
	.answers dd { margin: 0; color: var(--color-text); overflow-wrap: anywhere; }
	svg { display: block; max-inline-size: 100%; overflow: visible; }
	svg:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	.axis { stroke: var(--chart-axis); stroke-width: 1; }
	.arc { fill: none; stroke: var(--chart-measure); stroke-linecap: round; }
	.arc.related { stroke-dasharray: 4 3; }
	circle { fill: var(--chart-measure); stroke: var(--color-surface); stroke-width: 2; }
	circle.outside { fill: var(--color-surface); stroke: var(--chart-measure); }
	circle.picked { stroke: var(--color-text); }
	.tick { font-size: var(--text-xs); fill: var(--color-text-tertiary); }
	.dated { display: none; }
	@media (max-width: 639px) {
		/* Matches frame.breakpoints_px[0]: a narrow column lists the clusters by date instead. */
		.drawing, .strip { display: none; }
		.dated { display: grid; gap: var(--space-2); margin: 0; padding: 0; list-style: none; font-size: var(--console-small-size); }
		.dated li { display: grid; padding-inline-start: var(--space-3); border-inline-start: 2px solid var(--chart-measure); }
		.dated time, .dated .count, .dated .link { color: var(--color-text-tertiary); }
		.dated .name { color: var(--color-text); overflow-wrap: anywhere; }
	}
</style>
