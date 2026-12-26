<script lang="ts">
	/** Hold one digest across the judge panels and read only that attempt's details. */
	import { onMount } from 'svelte';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import type { RouteTabItem } from '$lib/components/RouteTabs.svelte';
	import { daysInWindow } from '$lib/charts/viewport';
	import { judgeCanaries } from '$lib/console/judge-canaries';
	import {
		exactJudgeDay, judgeDayAbsence, judgeModelRule, latestJudgeReadings, matchesJudgeAttempt,
		recordedJudgeModel, selectedJudgeDate,
		type JudgeIdentity, type JudgeReading
	} from '$lib/console/judge-observations';
	import {
		judgeDayQuery, judgeDrawTrialQuery, judgeHistoryQuery, precedingJudgeDraw, reachJudgeHistory
	} from '$lib/console/queries/judgement';
	import { provideJudgeSourceStatus, registerJudgeSource, useJudgeTrialAnswer } from '$lib/console/judge-trial-read.svelte';
	import { panelReadQueries, providePanelControls } from '$lib/console/panel-controls';
	import { refreshPanelQueries } from '$lib/console/refresh-panel-queries';
	import { retryAsks, sliceOnce, type Range } from '$lib/console/queries/window';
	import { useTelemetryGeneration } from '$lib/console/window-slot';
	import type { ConsolePanelGroup, judgeObservationRules } from '$lib/console/route-console';
	import { rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import type { LedgerReach, Row } from '$lib/data/ledger';
	import { readSession } from '$lib/data/read-session';
	import { longDate } from '$lib/format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import JudgeCanaryChart from './JudgeCanaryChart.svelte';
	import JudgeCoverage from './JudgeCoverage.svelte';
	import JudgeDigestDetails from './JudgeDigestDetails.svelte';
	import JudgeDrawHistogram from './JudgeDrawHistogram.svelte';
	import JudgeMetricTrend from './JudgeMetricTrend.svelte';
	import JudgeScoreRanges from './JudgeScoreRanges.svelte';
	import JudgeVisualTrial from './JudgeVisualTrial.svelte';
	import PairScoreDrift from './PairScoreDrift.svelte';

	let { windowDays, presets, onWindowChange, group, rules, knobs, chart, assemblyFloor, tabs, onTabSelect }: {
		windowDays: number;
		presets: readonly number[];
		onWindowChange: (days: number) => void;
		group: ConsolePanelGroup;
		rules: ReturnType<typeof judgeObservationRules>;
		knobs: ConsoleConfig;
		chart: ChartConfig;
		assemblyFloor: number;
		tabs: readonly RouteTabItem[];
		onTabSelect: (id: string) => void;
	} = $props();

	let ready = $state(false);
	let held = $state<string | null>(null);
	let historyRetry = $state(0);
	let detailRetry = $state(0);
	let history = $state.raw<{
		days: number; generation: number; range: Range | null; reach: LedgerReach;
		answer: Answer; readings: ReadonlyMap<string, JudgeReading>
	} | null>(null);
	let day = $state.raw<{ identity: JudgeIdentity; answer: Answer; row: Row | null } | null>(null);
	const telemetryGeneration = useTelemetryGeneration();
	const sourceStatus = provideJudgeSourceStatus();

	const current = $derived(history?.days === windowDays && history.generation === telemetryGeneration() ? history : null);
	const range = $derived(current?.range ?? null);
	const viewport = $derived(range === null ? null : { start: range.from, end: range.to });
	const calendar = $derived(viewport === null ? [] : daysInWindow(viewport));
	const reach = $derived(current?.reach ?? null);
	const through = $derived(reach?.state === 'ok' ? reach.through : null);
	const historyAnswer = $derived(current?.answer ?? 'pending');
	const noReadings = new Map<string, JudgeReading>();
	const readings = $derived(current?.readings ?? noReadings);
	const selected = $derived(selectedJudgeDate(calendar, held, readings));
	const selectedReading = $derived(selected === null ? undefined : readings.get(selected));
	const model = $derived(recordedJudgeModel(selectedReading));
	const modelRule = $derived(judgeModelRule(calendar, readings));
	const modelChange = $derived(modelRule.changes.at(-1));
	const identity = $derived(selectedReading?.identity ?? null);
	const legacyCanaries = $derived(rules.trialBins == null && selectedReading ? judgeCanaries(selectedReading.cells) : null);
	const detailAnswer = $derived(identity !== null && day?.identity === identity ? day.answer : 'pending');
	const detail = $derived(day?.identity === identity ? day.row : null);
	const noExactDetail = $derived(detailAnswer !== 'pending' && detail === null &&
		(detailAnswer.state === 'ok' || detailAnswer.state === 'quiet'));
	const detailStanding = $derived(noExactDetail ? { state: 'unreachable' } as const : detailAnswer);
	const historyState = $derived(stateOf(historyAnswer));
	const detailState = $derived(identity !== null ? stateOf(detailStanding) :
		historyState === 'quiet' ? 'ready' : historyState);
	const answers = $derived(identity === null ? [historyAnswer] : [historyAnswer, detailStanding]);
	registerJudgeSource({ ledger: judgeHistoryQuery.ledger, read: () => historyAnswer, range: () => range });
	registerJudgeSource({ ledger: judgeDayQuery.ledger, read: () => detailAnswer,
		range: () => identity === null ? null : { from: identity.date, to: identity.date, days: 1, asked: 1 }
	});
	const noteFor = (date: string | null) => judgeDayAbsence(date, historyAnswer, reach, 'No judge reading was recorded.');
	const dayNote = $derived(identity === null ? noteFor(selected) : noExactDetail
		? judgeDayAbsence(selected, detailAnswer, reach, 'The selected run and attempt did not arrive.')
		: judgeDayAbsence(selected, detailAnswer, reach));
	const priorRange = $derived(identity === null ? null : precedingJudgeDraw(identity.date));
	const priorDate = $derived(priorRange?.from ?? null);
	const priorDraw = useJudgeTrialAnswer(judgeDrawTrialQuery, () => {
		if (priorRange === null || reach === null) return null;
		if (reach.state !== 'ok') return reach;
		return priorRange.from < reach.first ? { state: 'quiet' } : priorRange;
	}, (range) => sliceOnce(judgeDrawTrialQuery, range));
	const previous = $derived(priorDate === null ? null
		: latestJudgeReadings(rowsOf(priorDraw.answer)).get(priorDate)?.cells ?? null);
	const previousNote = $derived(judgeDayAbsence(priorDate, priorDraw.answer, reach, 'No draw was recorded.'));
	const drawHistory = useJudgeTrialAnswer(judgeDrawTrialQuery, () => {
		if (rules.trialBins == null || reach === null) return null;
		return range ?? (reach.state === 'ok' ? { state: 'quiet' } : reach);
	}, (range) => sliceOnce(judgeDrawTrialQuery, range));
	const drawRows = $derived.by(() => {
		const matched = new Map<string, Row>();
		for (const row of rowsOf(drawHistory.answer)) {
			if (typeof row.date !== 'string') continue;
			const reading = readings.get(row.date);
			if (reading && matchesJudgeAttempt(row, reading.identity)) matched.set(row.date, row);
		}
		return matched;
	});

	onMount(() => { ready = true; });

	$effect(() => {
		const days = windowDays;
		void historyRetry;
		const generation = telemetryGeneration();
		if (!ready) return;
		let active = true;
		const session = readSession();
		const stillCurrent = () => active && session === readSession() &&
			days === windowDays && generation === telemetryGeneration();
		history = null;
		async function load() {
			const { reach, range } = await reachJudgeHistory(days);
			if (!stillCurrent()) return;
			const answer = range === null ? reach : await sliceOnce(judgeHistoryQuery, range);
			if (!stillCurrent()) return;
			const readings = latestJudgeReadings(rowsOf(answer));
			if (range !== null && (answer.state === 'ok' || answer.state === 'quiet')) {
				held = selectedJudgeDate(daysInWindow({ start: range.from, end: range.to }), held, readings);
			}
			history = { days, generation, range, reach, answer, readings };
		}
		void load().catch((error: unknown) => {
			if (!stillCurrent()) return;
			console.warn('[judgement] The judge observations could not be read.', error);
			const unavailable = { state: 'unreachable' } as const;
			history = { days, generation, range: null, reach: unavailable, answer: unavailable, readings: noReadings };
		});
		return () => { active = false; };
	});

	$effect(() => {
		const picked = identity;
		void detailRetry;
		day = null;
		if (picked === null) return;
		let active = true;
		const session = readSession();
		const { date } = picked;
		const stillPicked = () => active && session === readSession() && picked === identity;
		void sliceOnce(judgeDayQuery, { from: date, to: date, days: 1, asked: 1 }).then((answer) => {
			if (!stillPicked()) return;
			const row = exactJudgeDay(rowsOf(answer), picked);
			if (row === null && (answer.state === 'ok' || answer.state === 'quiet')) {
				console.warn('[judgement] The selected run and attempt are not in the digest record.');
			}
			day = { identity: picked, answer, row };
		}).catch((error: unknown) => {
			if (!stillPicked()) return;
			console.warn('[judgement] The selected digest could not be read.', error);
			day = { identity: picked, answer: { state: 'unreachable', rows: [], at: date, fault: null }, row: null };
		});
		return () => { active = false; };
	});

	function pick(date: string) {
		if (calendar.includes(date)) held = date;
	}
	function retry() {
		if (historyState === 'unreachable') {
			retryAsks([judgeHistoryQuery]);
			historyRetry++;
		}
		if (detailState === 'unreachable' && identity !== null) {
			retryAsks([judgeDayQuery]);
			detailRetry++;
		}
	}
	providePanelControls((id) => {
		if (id === 'judge-cutoff-trend' || id === 'judge-calibration-trend') {
			const displayed = current;
			if (displayed?.range == null) return undefined;
			const visibleRange = displayed.range;
			return {
				queries: panelReadQueries([displayed.answer]),
				refresh: () => {
					const revision = historyRetry;
					return refreshPanelQueries([{ id, query: judgeHistoryQuery, range: visibleRange, displayed: displayed.answer }],
						() => displayed === current && revision === historyRetry,
						(next) => {
							const answer = next.get(id);
							if (answer === undefined) return false;
							const readings = new Map(latestJudgeReadings(rowsOf(answer)));
							for (const [date, reading] of readings) {
								const prior = displayed.readings.get(date)?.identity;
								if (prior !== undefined && matchesJudgeAttempt(reading.cells, prior)) {
									readings.set(date, { ...reading, identity: prior });
								}
							}
							history = { ...displayed, answer, readings };
						});
				}
			};
		}
		if (id === 'judge-score-ranges') {
			const picked = identity;
			const displayed = day;
			if (picked === null || displayed?.identity !== picked) return undefined;
			const { date } = picked;
			return {
				queries: displayed.row === null ? [] : panelReadQueries([displayed.answer]),
				refresh: () => {
					const revision = detailRetry;
					return refreshPanelQueries([{
						id, query: judgeDayQuery, range: { from: date, to: date, days: 1, asked: 1 }, displayed: displayed.answer
					}],
						() => picked === identity && displayed === day && revision === detailRetry,
						(next) => {
							const answer = next.get(id);
							if (answer === undefined) return false;
							const row = exactJudgeDay(rowsOf(answer), picked);
							if (row === null) return false;
							day = { identity: picked, answer, row };
						});
				}
			};
		}
		return undefined;
	});
</script>

<ConsoleRouteFrame route="judgement" days={windowDays} {presets} {ready} busy={answers.includes('pending')}
	sourceStatus={sourceStatus()} {onWindowChange} {answers} {through} recordScope={group.title}
	shimmerAfterMs={knobs.shimmer_after_ms} onRetry={retry} {tabs} activeTab="similarity" tabsLabel="Judgement sections"
	{onTabSelect}>
	<div role="tabpanel" aria-labelledby="route-tab-similarity">
	<PanelGroup id={group.id} title={group.title} panels={group.panels.length}>
		<div class="digest-control">
			<label>
				Selected digest (UTC)
				<select value={selected ?? ''} disabled={selected === null || historyState === 'loading'} onchange={(event) => pick(event.currentTarget.value)}>
					{#each calendar as date (date)}<option value={date}>{longDate(date)}</option>
					{:else}<option value="">{historyState === 'loading' ? 'Reading digest dates...' : 'No digest dates available'}</option>
					{/each}
				</select>
			</label>
			{#if selectedReading}
				<p>Judge model for selected digest: <strong>{model ?? 'Not recorded'}</strong></p>
			{/if}
			{#if modelChange}
				<p>{modelChange.words}. First observed on the {longDate(modelChange.date)} UTC digest.</p>
			{/if}
		</div>
		{#each group.panels as id (id)}
			{#if id === 'judge-coverage'}
				<JudgeCoverage {calendar} {windowDays} {readings} {selected} {detail} {historyState} rule={modelRule}
					trialDraws={rules.trialBins == null ? null : drawRows} {dayNote} {noteFor} {knobs} {chart} onPick={pick} />
			{:else if id === 'judge-cutoff-trend' || id === 'judge-calibration-trend'}
				<JudgeMetricTrend {id} {calendar} {readings} {selected} {historyState} rule={modelRule} {noteFor} {knobs} {chart} onPick={pick} />
			{:else if id === 'judge-score-ranges'}
				<JudgeDrawHistogram {detail} {detailState} {dayNote} {knobs} {chart} {assemblyFloor} date={selected}
					tailShare={rules.drawTailShare} {previous} previousDate={priorDate} {previousNote}
					onPreviousRetry={stateOf(priorDraw.answer) === 'unreachable' ? priorDraw.retry : undefined} />
				<JudgeScoreRanges {selected} {detail} {detailState} {dayNote} thin={rules.thin} {knobs} {chart}
					trial={rules.trialBins != null} />
				{#if rules.trialBins != null && viewport !== null && selected !== null && reach !== null}
					<JudgeVisualTrial {viewport} {calendar} {reach} {readings} {selected} {identity} {detail}
						{drawRows} drawAnswer={drawHistory.answer} onDrawRetry={drawHistory.retry}
						binCount={rules.trialBins} contextShare={rules.trialContextShare} thin={rules.thin} {chart} {knobs} onPick={pick} />
				{/if}
			{:else if id === 'pair-score-drift'}
				<PairScoreDrift {calendar} {windowDays} {readings} {selected} {detail} {historyState} {dayNote}
					{noteFor} low={rules.low} high={rules.high} {knobs} {chart} onPick={pick} />
			{/if}
		{/each}
		{#if rules.trialBins != null && selected !== null}
			<JudgeCanaryChart {calendar} {selected} {readings} {noteFor} {knobs} {chart} onPick={pick} />
		{/if}
		<JudgeDigestDetails {selected} {identity} {detail} {dayNote} {chart} canaries={legacyCanaries} />
	</PanelGroup>
	</div>
</ConsoleRouteFrame>

<style>
	.digest-control {
		grid-column: 1 / -1;
		display: grid;
		justify-items: start;
		gap: var(--space-2);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	.digest-control p {
		margin: 0;
		color: var(--color-text-secondary);
		overflow-wrap: anywhere;
	}
	label {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	select {
		max-inline-size: 100%;
		min-block-size: var(--console-control-min-height);
		padding-inline: var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
	}
	select:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
</style>
