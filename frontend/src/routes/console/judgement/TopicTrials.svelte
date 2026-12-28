<script lang="ts">
	/** Did each tried setting gain beyond chance, and was it kept? */
	import { trialGains } from '$lib/charts/d3/trialGains';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { factsOf, markReadout, recordsOf } from '$lib/charts/readout';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import { LEVEL_TITLES } from '$lib/console/judgement/summarize-topic-metrics';
	import { TRIAL_WORDS, type TopicTrial } from '$lib/console/judgement/summarize-topic-trials';
	import type { stateOf } from '$lib/console/voices/record';
	import { longDate } from '$lib/format';
	import { formatNumber, type NumberFormatConfig } from '$lib/number-format';
	import type { MetricLevel } from '../../../../../packages/common-contracts/src/schemas/config-files/topic-metrics.schema';
	import TopicWaiting from './TopicWaiting.svelte';

	let { state: panelState, trials, numbers, onRetry }: {
		state: ReturnType<typeof stateOf>;
		trials: readonly TopicTrial[];
		numbers: NumberFormatConfig;
		onRetry: () => void;
	} = $props();

	const PLOT_HEIGHT = 24;
	const DOT = 5;
	let measured = $state<number | null>(null);
	let selected = $state<number | null>(null);
	const width = $derived(chartWidth(measured, 240));
	const geometry = $derived(trialGains(trials.map((trial) => trial.gain), width, DOT + 2));
	const signed = (value: number) => `${value > 0 ? '+' : ''}${formatNumber(value, numbers, { si: false })}`;
	const levelName = (level: string) => LEVEL_TITLES[level as MetricLevel] ?? level;
	const paint = (trial: TopicTrial) => trial.direction === 'better' ? 'var(--fill-high)'
		: trial.direction === 'worse' ? 'var(--fill-low)' : 'var(--chart-measure)';
	const records = $derived(recordsOf(trials.map((trial) => factsOf(
		`${levelName(trial.level)}: ${trial.words}`,
		[
			{ label: 'Gain on the climb number', value: trial.gain === null ? null : signed(trial.gain.value) },
			{ label: 'Likely range', value: trial.gain === null ? null : `${signed(trial.gain.low)} to ${signed(trial.gain.high)}` },
			{ label: 'Status', value: TRIAL_WORDS[trial.status] },
			{ label: 'Filed', value: longDate(trial.date) }
		],
		'not judged yet'
	))));
	const record = $derived(records[selected ?? 0] ?? null);
</script>

<Panel id="topic-trials" title="Setting trials" wide state={panelState} loading={panelState === 'loading'}
	comparison="each trial's gain against no change">
	{#if trials.length > 0}
		<p class="intro" data-panel-question="Did a tried setting group better than the one in force?">
			Each dot is the gain on the level's climb number; the line is its likely range. Right of the middle line is better.
			A setting is kept only when the whole range is better and every check stays within its limit.
		</p>
		<div class="trials" data-chart-type="trialGains" data-readout-records>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<ol tabindex="0" aria-label="Setting trials, newest first. Up and Down step through them."
				use:markReadout={{ count: trials.length, walk: 'list', selected, onSelect: (at) => (selected = at), hover: { name: 'topic-trials', readout: records } }}>
				{#each trials as trial, at (trial.id)}
					<li data-readout-at={at} data-trial={trial.status} class:picked={selected === at}>
						<div class="what">
							<span class="level">{levelName(trial.level)}</span>
							<span class="words">{trial.words}</span>
						</div>
						<div class="plot" use:observeWidth={(next) => { if (at === 0) measured = next; }}>
							<svg {width} height={PLOT_HEIGHT} viewBox="0 0 {width} {PLOT_HEIGHT}" aria-hidden="true">
								<line class="zero" x1={geometry.zero} x2={geometry.zero} y1="2" y2={PLOT_HEIGHT - 2} />
								{#if geometry.marks[at]}
									{@const mark = geometry.marks[at]!}
									<line x1={mark.low} x2={mark.high} y1={PLOT_HEIGHT / 2} y2={PLOT_HEIGHT / 2} stroke={paint(trial)} stroke-width="2" data-interval />
									<circle cx={mark.x} cy={PLOT_HEIGHT / 2} r={DOT} fill={trial.status === 'active' ? paint(trial) : 'var(--color-surface)'}
										stroke={paint(trial)} stroke-width="2" data-gain={trial.direction ?? 'unclear'} />
									{#if trial.status === 'active'}
										<path class="tick" d={`M${mark.x - 2.5},${PLOT_HEIGHT / 2}l1.8,1.8l3.2,-3.6`} />
									{/if}
								{/if}
							</svg>
						</div>
						<div class="status">
							<span class="verdict">{TRIAL_WORDS[trial.status]}</span>
							<span class="date">{longDate(trial.date)}</span>
						</div>
					</li>
				{/each}
			</ol>
			<ChartReadout readout={record} name="topic-trials" maxShare={1} resting={selected === null}
				hint="Point at a trial to read it. Up and Down step through them." />
		</div>
	{:else}
		<TopicWaiting shape="rows" height={160} loading={panelState === 'loading'}
			sentence={panelState === 'loading' ? 'Reading the trial record.' : panelState === 'unreachable'
				? 'The trial record did not arrive.'
				: 'No setting has been tried yet. A trial starts once enough nights have been judged.'}
			onRetry={panelState === 'unreachable' ? onRetry : null} />
	{/if}
</Panel>

<style>
	.intro { margin: 0 0 var(--space-3); color: var(--color-text-secondary); font-size: var(--console-small-size); }
	ol { margin: 0; padding: 0; list-style: none; }
	ol:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	li {
		display: grid;
		grid-template-columns: minmax(0, 14rem) minmax(0, 1fr) minmax(0, 9rem);
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-1) var(--space-2);
		border-block-end: 1px solid var(--color-rule);
		font-size: var(--console-small-size);
	}
	li.picked { background: var(--color-surface-sunken); }
	.what, .status { display: grid; min-inline-size: 0; }
	.level { color: var(--color-text-tertiary); font-size: var(--text-xs); }
	.words { color: var(--color-text); overflow-wrap: anywhere; }
	.plot { min-inline-size: 0; }
	svg { display: block; max-inline-size: 100%; }
	.zero { stroke: var(--color-rule-strong); stroke-width: 1; stroke-dasharray: 2 2; }
	.tick { fill: none; stroke: var(--color-surface); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
	.verdict { color: var(--color-text); }
	.date { color: var(--color-text-tertiary); font-size: var(--text-xs); }
	@media (max-width: 639px) {
		li { grid-template-columns: minmax(0, 1fr) auto; }
		.plot { grid-column: 1 / -1; grid-row: 2; }
	}
</style>
