<script lang="ts">
	/** Which events grew, faded, merged or split over the view's days, under which topics? */
	import { dayAt, eventBands, type BandChange, type BandInput } from '$lib/charts/d3/eventBands';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { factsOf, gridStep, type GridPick } from '$lib/charts/readout';
	import { createHoverReadout } from '$lib/charts/readout-hover';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import type { ViewAnswer } from '$lib/console/judgement/load-topic-records';
	import { countDays } from '$lib/console/span-words';
	import { dayMonth, longDate } from '$lib/format';
	import type { ChartConfig } from '$lib/server/config';
	import type { ViewChange, ViewEvent } from '../../../../../packages/common-contracts/src/schemas/topic-tree-view.schema';
	import TopicEventThread from './TopicEventThread.svelte';
	import TopicWaiting from './TopicWaiting.svelte';

	let { answer, bandMax, threadHeight, chart, onRetry }: {
		answer: ViewAnswer;
		bandMax: number;
		threadHeight: number;
		chart: ChartConfig;
		onRetry: () => void;
	} = $props();

	const LABEL = 18;
	const ROW_GAP = 8;
	const END_ROOM = 60;
	const AXIS = 18;
	const CHAR = 7;
	// A second topic takes at most this share of a row's label, so the event's own name stays readable.
	const ALSO_SHARE = 0.4;

	let measured = $state<number | null>(null);
	let pick = $state<GridPick | null>(null);
	let opened = $state<string | null>(null);

	const view = $derived(answer.state === 'ready' ? answer.view : null);
	const days = $derived(view?.days ?? []);
	const eventsById = $derived(new Map((view?.events ?? []).map((event) => [event.event_id, event])));
	const topicKey = (id: string | null) => `topic:${id ?? ''}`;
	const names = $derived(new Map([
		...(view?.topics ?? []).map((topic) => [topicKey(topic.topic_id), topic.name] as const),
		...(view?.events ?? []).map((event) => [event.event_id, event.name] as const)
	]));
	const rows = $derived<BandInput[]>((view?.topics ?? []).flatMap((topic) => [
		{ key: topicKey(topic.topic_id), kind: 'topic' as const, activity: topic.activity, states: [] },
		...(view?.events ?? []).filter((event) => event.topic_id === topic.topic_id).map((event) => ({
			key: event.event_id, kind: 'event' as const, activity: event.activity, states: event.states
		}))
	]));
	const eventKeys = $derived(rows.filter((row) => row.kind === 'event').map((row) => row.key));
	const changes = $derived<BandChange[]>((view?.changes ?? []).map((change) => ({
		key: change.change_id, op: change.op, day: change.day,
		from: change.from.map((one) => change.level === 'topic' ? topicKey(one.id) : one.id),
		into: change.into.map((one) => change.level === 'topic' ? topicKey(one.id) : one.id)
	})));
	// A merged band ends in its curve, so it takes no state word.
	const mergedAway = $derived(new Set(changes.filter((change) => change.op === 'merge').flatMap((change) => change.from)));
	const width = $derived(chartWidth(measured, chart.width_px));
	const geometry = $derived(eventBands(rows, changes, {
		days, width, labelHeight: LABEL, bandMax, rowGap: ROW_GAP, endRoom: END_ROOM
	}));
	// Weekly date labels, counted back from the newest day.
	const ticks = $derived(days.map((day, at) => ({ day, at })).filter(({ at }) => (days.length - 1 - at) % 7 === 0));
	const picked = $derived(pick ?? (eventKeys.length > 0 ? { row: 0, column: days.length - 1 } : null));
	const pickedEvent = $derived(picked === null ? null : eventsById.get(eventKeys[picked.row] ?? '') ?? null);
	const shapeOf = $derived(new Map(geometry.rows.map((shape) => [shape.key, shape])));

	function stateOn(event: ViewEvent, day: string): string | null {
		return event.states.filter((state) => state.from <= day).at(-1)?.state ?? null;
	}

	const record = $derived.by(() => {
		if (pickedEvent === null || picked === null) return null;
		const day = days[picked.column]!;
		const activity = pickedEvent.activity[picked.column] ?? null;
		return factsOf(pickedEvent.name, [
			{ label: 'Day', value: `${longDate(day)} (UTC)` },
			{ label: 'Activity', value: activity, format: (value) => value.toFixed(1) },
			{ label: 'State', value: activity === null ? null : stateOn(pickedEvent, day) },
			{ label: 'Reports', value: pickedEvent.reports, format: String },
			{ label: 'Also in', value: pickedEvent.also_in?.name ?? 'none' }
		], 'not yet reported');
	});

	const sentences = $derived((view?.changes ?? []).map((change) => ({ id: change.change_id, text: sentence(change) })));
	function sentence(change: ViewChange): string {
		const list = (named: ViewChange['from']) => named.map((one) => `"${one.name}"`).join(' and ');
		const thing = change.level === 'topic' ? 'topic' : 'event';
		return change.op === 'merge'
			? `${dayMonth(change.day)}: the ${thing} ${list(change.from)} merged into ${list(change.into)}, as ${change.reason}.`
			: `${dayMonth(change.day)}: the ${thing} ${list(change.into)} split from ${list(change.from)}, as ${change.reason}.`;
	}

	const clip = (text: string, room: number) => {
		const most = Math.max(8, Math.floor(room / CHAR));
		return text.length <= most ? text : `${text.slice(0, most - 3)}...`;
	};

	/** An event's name and second topic, cut to share one row. */
	function labelOf(name: string, second: string | undefined, room: number) {
		if (second === undefined) return { name: clip(name, room), also: '' };
		const also = clip(`also in ${second}`, Math.max(room * ALSO_SHARE, room - (name.length + 1) * CHAR));
		return { name: clip(name, room - (also.length + 1) * CHAR), also };
	}

	function toggleThread(at: number) {
		const id = eventKeys[at];
		if (id === undefined) return;
		opened = opened === id ? null : id;
	}

	function keys(event: KeyboardEvent) {
		if (event.key === 'Enter' && picked !== null) {
			event.preventDefault();
			toggleThread(picked.row);
			return;
		}
		if (event.key === 'Escape' && opened !== null) {
			event.preventDefault();
			opened = null;
			return;
		}
		const next = gridStep(event.key, picked ?? { row: 0, column: days.length - 1 }, eventKeys.length, days.length);
		if (next === undefined) return;
		event.preventDefault();
		pick = next;
	}

	/** The row and day under the pointer, for an event row only. */
	function under(event: MouseEvent): GridPick | null {
		if (!(event.target instanceof Element) || !(event.currentTarget instanceof SVGSVGElement)) return null;
		const key = event.target.closest('[data-event]')?.getAttribute('data-event');
		const row = key === null || key === undefined ? -1 : eventKeys.indexOf(key);
		if (row < 0) return null;
		const box = event.currentTarget.getBoundingClientRect();
		return { row, column: dayAt(geometry.xs, ((event.clientX - box.left) * geometry.width) / box.width) };
	}

	/** The console's hover tooltip for the same reading the strip prints. */
	function tooltip(node: SVGSVGElement) {
		const hover = createHoverReadout(node, { name: 'topic-lineage', readout: null });
		const move = (event: PointerEvent) => {
			const next = under(event);
			if (next === null) return hover.hide();
			pick = next;
			const shown = record;
			hover.update({ name: 'topic-lineage', readout: shown });
			hover.show(event, 0);
		};
		node.addEventListener('pointermove', move);
		node.addEventListener('pointerleave', hover.hide);
		return {
			destroy() {
				node.removeEventListener('pointermove', move);
				node.removeEventListener('pointerleave', hover.hide);
				hover.destroy();
			}
		};
	}
</script>

<Panel id="topic-lineage" title="Lineage" wide state={answer.state} loading={answer.state === 'loading'}
	comparison="each day's activity against the days before it">
	{#if view !== null && rows.length > 0}
		<p class="intro" data-panel-question="Which stories are growing, and which have faded?">
			Events with two or more reports, under their main topics; "also in" names a second topic an event clearly fits.
			Thickness is that day's activity: a report weighs less as it ages. These {countDays(days.length)} end on
			{longDate(days.at(-1)!)} (UTC); the window control does not move them.
		</p>
		<ul class="key" aria-label="Key">
			<li><svg width="22" height="10" aria-hidden="true"><circle cx="5" cy="5" r="3.5" class="ring" /></svg> emerging</li>
			<li><svg width="22" height="10" aria-hidden="true"><rect width="22" height="8" y="1" class="band active" /></svg> active</li>
			<li><svg width="22" height="10" aria-hidden="true"><rect width="22" height="8" y="1" class="band fading" /></svg> fading</li>
			<li><svg width="22" height="10" aria-hidden="true"><path d="M0,5h22" class="hairline" /></svg> dormant</li>
		</ul>
		<div class="lineage" use:observeWidth={(next) => (measured = next)} data-chart-type="eventBands" data-readout-records>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
			<svg width={geometry.width} height={geometry.height + AXIS} viewBox="0 0 {geometry.width} {geometry.height + AXIS}"
				role="group" tabindex="0" aria-label="Event lineage. Up and Down choose an event, Left and Right choose a day, Enter opens its thread, Escape closes it."
				onkeydown={keys} onclick={(event) => { const next = under(event); if (next) { pick = next; toggleThread(next.row); } }}
				use:tooltip>
				{#each geometry.rows as shape (shape.key)}
					{@const event = eventsById.get(shape.key)}
					{@const indent = shape.kind === 'topic' ? 0 : 10}
					{@const label = labelOf(names.get(shape.key) ?? '', event?.also_in?.name, geometry.width - 10)}
					<g data-row={shape.kind} data-event={event?.event_id} class:opened={event !== undefined && event.event_id === opened}>
						<rect class="hit" x="0" y={shape.top} width={geometry.width} height={shape.height} />
						<text class={shape.kind} x={indent} y={shape.top + 13}>
							{label.name}{#if label.also}<tspan class="also" dx="6">{label.also}</tspan>{/if}
							<title>{names.get(shape.key)}{event?.also_in ? `, also in ${event.also_in.name}` : ''}</title>
						</text>
						{#each shape.segments as segment, at (at)}
							<path d={segment.path} class={shape.kind === 'topic' ? 'total' : segment.hairline ? 'hairline' : `band ${segment.state}`}
								data-state={shape.kind === 'topic' ? undefined : segment.state} />
						{/each}
						{#if shape.ring}<circle class="ring" cx={shape.ring.x} cy={shape.ring.y} r="4" />{/if}
						{#if shape.end && event && !mergedAway.has(shape.key)}
							<text class="word" x={Math.min(shape.end.x, geometry.width - END_ROOM + 6)} y={shape.end.y + 4}>{event.state}</text>
						{/if}
					</g>
				{/each}
				{#each geometry.curves as curve (curve.key)}
					<path class="curve" d={curve.path} data-change={curve.op} />
				{/each}
				{#if picked !== null && shapeOf.get(eventKeys[picked.row] ?? '')}
					{@const shape = shapeOf.get(eventKeys[picked.row]!)!}
					<line class="cursor" x1={geometry.xs[picked.column]} x2={geometry.xs[picked.column]} y1={shape.top + LABEL}
						y2={shape.top + shape.height - ROW_GAP} />
				{/if}
				{#each ticks as tick (tick.day)}
					<text class="tick" x={geometry.xs[tick.at]} y={geometry.height + 13} text-anchor="middle">{dayMonth(tick.day)}</text>
				{/each}
			</svg>
		</div>
		<ChartReadout readout={record} name="topic-lineage" maxShare={chart.readout_max_share} resting={pick === null}
			hint="Point at a band to read a day; click or press Enter to open its thread." />
		{#if sentences.length > 0}
			<ul class="changes" data-topic-changes={sentences.length}>
				{#each sentences as row (row.id)}<li>{row.text}</li>{/each}
			</ul>
		{/if}
		{#if opened !== null && eventsById.get(opened)}
			<TopicEventThread event={eventsById.get(opened)!} relationVersion={view.relation_version} height={threadHeight}
				{chart} onClose={() => (opened = null)} />
		{/if}
	{:else}
		<TopicWaiting shape="bands" height={280} loading={answer.state === 'loading'}
			sentence={answer.state === 'loading' ? 'Reading the tree view.'
				: answer.state === 'unreachable' ? 'The tree view did not arrive.'
				: answer.state === 'refused' ? 'The tree view could not be read.'
				: view !== null ? 'No event has two or more reports yet.'
				: 'The lineage appears once a night has drafted the tree view.'}
			onRetry={answer.state === 'unreachable' ? onRetry : null} />
	{/if}
</Panel>

<style>
	.intro { margin: 0 0 var(--space-2); color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.key { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: 0 0 var(--space-2); padding: 0; list-style: none; font-size: var(--text-xs); color: var(--color-text-secondary); }
	.key li { display: inline-flex; align-items: center; gap: var(--space-1); }
	.lineage { min-inline-size: 0; }
	svg { display: block; max-inline-size: 100%; overflow: visible; }
	.lineage svg:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	.hit { fill: transparent; }
	g[data-event] { cursor: pointer; }
	g.opened .hit { fill: var(--color-surface-sunken); }
	text { font-size: var(--text-xs); }
	text.topic { fill: var(--color-text); font-weight: 600; }
	text.event { fill: var(--color-text-secondary); }
	.word { fill: var(--color-text-tertiary); }
	.also { fill: var(--color-text-tertiary); }
	.tick { fill: var(--color-text-tertiary); }
	.band { fill: var(--chart-measure); }
	.band.fading { fill: color-mix(in oklab, var(--chart-measure) 40%, var(--color-surface)); }
	.total { fill: color-mix(in oklab, var(--chart-measure) 22%, var(--color-surface)); stroke: var(--chart-measure); stroke-width: 1; }
	.hairline { fill: none; stroke: var(--chart-measure); stroke-width: 1; }
	.ring { fill: var(--color-surface); stroke: var(--chart-measure); stroke-width: 2; }
	.curve { fill: none; stroke: var(--chart-measure); stroke-width: 1.5; stroke-dasharray: 3 3; }
	.cursor { stroke: var(--color-text); stroke-width: 1; }
	.changes { margin: var(--space-2) 0 0; padding-inline-start: var(--space-4); font-size: var(--console-small-size); color: var(--color-text-secondary); }
</style>
