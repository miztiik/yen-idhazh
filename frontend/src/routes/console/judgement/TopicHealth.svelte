<script lang="ts">
	/** Is the topic tree sound today: which targets are missed, are rules broken, and what merged or split? */
	import Panel from '$lib/components/Panel.svelte';
	import { countDays } from '$lib/console/span-words';
	import {
		metricTarget, metricValue, type BrokenRules, type MetricReading
	} from '$lib/console/judgement/summarize-topic-metrics';
	import type { stateOf } from '$lib/console/voices/record';
	import { clockUtc, longDate, plural } from '$lib/format';
	import type { NumberFormatConfig } from '$lib/number-format';
	import type { TopicTreeView } from '../../../../../packages/common-contracts/src/schemas/topic-tree-view.schema';
	import TopicGlyph from './TopicGlyph.svelte';

	let { state: panelState, readings, broken, view, windowDays, numbers, onRetry }: {
		state: ReturnType<typeof stateOf>;
		readings: readonly MetricReading[];
		broken: BrokenRules;
		view: TopicTreeView | null;
		windowDays: number;
		numbers: NumberFormatConfig;
		onRetry: () => void;
	} = $props();

	const measured = $derived(readings.filter((reading) => reading.now !== null));
	const missed = $derived(readings.filter((reading) => reading.offTarget));
	const changed = $derived.by(() => {
		const count = (op: 'merge' | 'split', level: 'event' | 'topic') =>
			(view?.changes ?? []).filter((change) => change.op === op && change.level === level).length;
		return [
			{ label: 'Events merged', value: count('merge', 'event') },
			{ label: 'Events split', value: count('split', 'event') },
			{ label: 'Topics merged', value: count('merge', 'topic') },
			{ label: 'Topics split', value: count('split', 'topic') }
		];
	});
</script>

<Panel id="topic-health" title="Tree health" wide state={panelState} loading={panelState === 'loading'}
	comparison="today's tree against its rules">
	{#snippet children()}
		<div class="health" data-panel-question="Is the tree sound today?">
			<p class="off-target" data-off-target={missed.length}>
				{#if panelState === 'loading'}
					Reading the topic record.
				{:else if panelState === 'unreachable'}
					The topic record did not arrive. <button type="button" onclick={onRetry}>Try again</button>
				{:else if measured.length === 0}
					<TopicGlyph kind="none" label="Not measured" />
					No metric has been measured in {countDays(windowDays)}. The topic job files its first with a nightly run.
				{:else if missed.length === 0}
					<TopicGlyph kind="good" label="Every target met" />
					Every measured target is met.
				{:else}
					<!-- A watch row never earns the verdict colour. -->
					<TopicGlyph kind={missed.every((reading) => reading.metric.role === 'watch') ? 'hollow' : 'bad'} label="Targets missed" />
					Off target:
					{#each missed as reading, at (reading.metric.id)}
						<span class="miss" data-off-metric={reading.metric.id}>{reading.metric.name} <strong>{metricValue(reading.metric, reading.now!.value, numbers)}</strong>
							({metricTarget(reading.metric, numbers)}){at < missed.length - 1 ? ';' : '.'}</span>{' '}
					{/each}
				{/if}
			</p>

			<div class="cards">
				<section class="card rules" data-lede data-broken-rules={broken.asOf === null ? 'unmeasured' : broken.count}>
					<h3>Rules broken</h3>
					{#if broken.asOf === null}
						<p class="figure">&ndash;</p>
						<p class="note">No tree rule has been measured yet.</p>
					{:else}
						<p class="figure" class:bad={broken.count > 0}>
							<TopicGlyph kind={broken.count > 0 ? 'bad' : 'good'} label={broken.count > 0 ? 'Broken' : 'Sound'} />
							{broken.count}
						</p>
						<p class="note">
							{#if broken.count === 0}
								Each event has one main (primary) topic.
							{:else}
								{#each broken.parts.filter((part) => part.count > 0) as part (part.name)}
									<span>{part.name}: {part.count}. </span>
								{/each}
							{/if}
						</p>
						<p class="when">As of {longDate(broken.asOf)} (UTC)</p>
					{/if}
				</section>

				<section class="card" data-tree-changes={view === null ? 'none' : view.changes.length}>
					<h3>Merges and splits</h3>
					{#if view === null}
						<p class="note">They show once a night has drafted the tree view.</p>
					{:else}
						<dl>
							{#each changed as row (row.label)}
								<dt>{row.label}</dt>
								<dd>{row.value}</dd>
							{/each}
						</dl>
						<p class="when">Over {countDays(view.days.length)}, drafted {longDate(view.generated_at.slice(0, 10))} at {clockUtc(view.generated_at)}</p>
					{/if}
				</section>
			</div>
			{#if measured.length > 0}
				<p class="note">{plural(measured.length, 'metric', 'metrics')} measured in {countDays(windowDays)}.</p>
			{/if}
		</div>
	{/snippet}
</Panel>

<style>
	.health { display: grid; gap: var(--console-panel-gap); }
	.off-target {
		margin: 0;
		font-size: var(--text-base);
		line-height: 1.7;
		color: var(--color-text);
	}
	/* Inline, so a narrow screen keeps the mark beside the first words. */
	.off-target :global(svg) { margin-inline-end: var(--space-2); }
	.miss strong { font-variant-numeric: tabular-nums; }
	.cards { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--console-panel-gap); }
	.card {
		display: grid;
		gap: var(--space-1);
		align-content: start;
		padding: var(--console-panel-padding);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-panel-radius);
		background: var(--color-surface-sunken);
	}
	h3 { margin: 0; font-size: var(--console-small-size); font-weight: 500; color: var(--color-text-secondary); }
	.figure {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-family: var(--font-data);
		font-size: var(--text-3xl);
		line-height: 1.1;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.figure :global(svg) { inline-size: var(--space-5); block-size: var(--space-5); }
	.figure.bad { color: var(--band-low); }
	.note, .when { margin: 0; font-size: var(--console-small-size); color: var(--color-text-secondary); }
	.when { color: var(--color-text-tertiary); }
	dl { display: grid; grid-template-columns: 1fr auto; gap: var(--space-1) var(--space-3); margin: 0; font-size: var(--text-sm); }
	dt { color: var(--color-text-secondary); }
	dd { margin: 0; font-family: var(--font-data); font-variant-numeric: tabular-nums; color: var(--color-text); }
	button {
		padding: 0 var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		cursor: pointer;
	}
	@media (max-width: 639px) {
		.cards { grid-template-columns: minmax(0, 1fr); }
	}
</style>
