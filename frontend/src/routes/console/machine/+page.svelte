<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { panelSourceNotes } from '$lib/console/source-notes';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import WindowControlSource from '$lib/components/WindowControlSource.svelte';
	import WindowCoverage from '$lib/components/WindowCoverage.svelte';
	import RouteStatus from '$lib/components/RouteStatus.svelte';
	import { consoleKnobs, readWriteMetricDefault, routeConsole, routeKnobs, tokenDeviationRules } from '$lib/console/route-console';
	import { heldSlice, routeReach, rangeFor, sliceOnce, retryAsks, tallyAsks, windowRange, type Range, type PanelQuery, type RouteReach } from '$lib/console/queries/window';
	import type { LedgerReach, Row, SliceResult } from '$lib/data/ledger';
	import { readSession } from '$lib/data/read-session';
	import { partialCoverage } from '$lib/data/slice-shapes';
	import * as queries from '$lib/console/queries/machine';
	import { tokenDeviationsOnce, type TokenHistory } from '$lib/console/queries/token-deviations';
	import { PANEL_QUERIES, countersFrom, coversHardwareDay, processors, textRows } from '$lib/console/machine/records';
	import { COUNT_QUERIES, MACHINE_QUERY_GROUPS, countHostsQuery, countItemsQuery, machineCountRange, matchingHardwareRange, tokenHistoryQuery } from '$lib/console/machine/query-groups';
	import { describeRefusedRuns } from '$lib/console/machine/refused-runs';
	import { formatNumber } from '$lib/number-format';
	import { measurementOff, recordingNotes, type RecordRead } from '$lib/console/recording';
	import { settingsRules } from '$lib/console/settings-moved';
	import { machineKeys, machineRamp } from '$lib/charts/machine-colour';
	import { fleetJobs } from '$lib/charts/fleet';
	import { articleCost } from '$lib/console/machine/article-cost';
	import { daysInWindow } from '$lib/charts/viewport';
	import { rangeBounds, sameBounds, utcSpan } from '$lib/console/window-coverage';
	import { datesOf, evidenceOf, stateOf } from '$lib/console/voices/record';
	import RecordFrame from '$lib/console/machine/RecordFrame.svelte';
	import MachineCharts from '$lib/console/machine/MachineCharts.svelte';
	import ContextHeadroomPanel from '$lib/console/machine/ContextHeadroomPanel.svelte';
	import ArticleCostPanel from '$lib/console/machine/ArticleCostPanel.svelte';
	import MemoryTimeline from '$lib/console/machine/MemoryTimeline.svelte';
	import PlatformMixPanel from '$lib/console/machine/PlatformMixPanel.svelte';
	import PromptReusePanel from '$lib/console/machine/PromptReusePanel.svelte';
	import SlowerOnSameWork from '$lib/console/machine/SlowerOnSameWork.svelte';
	import ReadWritePanel from '$lib/console/machine/ReadWritePanel.svelte';

	let { data } = $props();
	const shared = consoleKnobs();
	const groups = routeConsole('machine').panel_groups;
	const configured = routeKnobs('machine', [
		'slower_machines_min_articles',
		'memory_plot_limit_gib', 'memory_bar_gap_share', 'context_min_values', 'read_write_default_metric',
		'read_write_history_runs', 'read_write_min_prior_runs', 'read_write_stddev_multiplier'
	]);
	const knobs = { ...configured, fleet_top_kinds: shared.fleet_top_kinds };
	const deviationRules = tokenDeviationRules(knobs);
	const tokenOptions = $derived({
		...deviationRules, settingsFrom: data.settingsMoved?.compared_from ?? null,
		settingsThrough: data.read ? data.band.verdict.date : null,
		changeDays: data.settingsMoved?.changes.map((change) => change.date) ?? []
	});
	const cfg = $derived(data.machineConfig);
	const presets = shared.window_presets;
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const windowDays = $derived(choice.days);
	let ready = $state(false);
	let generation = $state(0);
	let reaches = $state.raw<Record<string, RouteReach>>({});
	let ranges = $state.raw<Record<string, Range>>({});
	let answers = $state.raw<Partial<Record<string, SliceResult | LedgerReach>>>({});
	let tokenHistory = $state<TokenHistory | null>(null);
	let tokenHistoryRange = $state<Range | null>(null);
	const asked: readonly PanelQuery[] = [
		...MACHINE_QUERY_GROUPS.flatMap((group) => [...group.queries]),
		queries.articleCostHostsQuery, queries.servingSpeedQuery
	];
	let requestedDays: number | null = null;
	let requestedGeneration = 0;
	onMount(() => {
		ready = true;
	});
	function show(days: number) {
		choice.select(days);
	}
	function partialAnswer(answer: SliceResult | LedgerReach | undefined): boolean {
		return answer !== undefined && 'coverage' in answer && partialCoverage(answer.coverage);
	}
	function retry() {
		retryAsks(asked.filter((query) => {
			const answer = answers[query.name];
			return answer?.state === 'missing' || answer?.state === 'unreachable' || partialAnswer(answer) ||
				(query === queries.runShardsQuery && countFault !== null);
		}));
		generation++;
	}
	$effect(() => {
		const days = windowDays;
		const fresh = telemetryGeneration();
		void generation;
		const historyOptions = tokenOptions;
		if (!ready) return;
		let active = true;
		const session = readSession();
		const current = () => active && session === readSession();
		const previousRanges = untrack(() => ranges);
		const retryWindow = requestedDays === days && requestedGeneration === fresh;
		requestedDays = days;
		requestedGeneration = fresh;
		const retained = retryWindow ? untrack(() => Object.fromEntries(
			Object.entries(answers).filter(([, answer]) =>
				(answer?.state === 'ok' || answer?.state === 'quiet') && !partialAnswer(answer))
				.filter(([name]) => name !== queries.runShardsQuery.name || countFault === null)
		)) : {};
		answers = retained;
		if (!retryWindow) reaches = {};
		ranges = Object.fromEntries(Object.entries(previousRanges).filter(([name]) => name in retained));
		tokenHistory = null;
		tokenHistoryRange = null;

		const hostReach = routeReach([queries.platformMixQuery.ledger]);
		async function readQuery(query: PanelQuery, plan: () => Range | LedgerReach | Promise<Range | LedgerReach>) {
			try {
				const range = await plan();
				if (!current()) return;
				if ('from' in range && query.name in retained &&
					sameBounds(rangeBounds(range), rangeBounds(previousRanges[query.name]))) return;
				if (query.name in retained) {
					answers = { ...answers, [query.name]: undefined };
					const remaining = { ...ranges };
					delete remaining[query.name];
					ranges = remaining;
				}
				const result = 'state' in range ? range : heldSlice(query, range) ?? await sliceOnce(query, range);
				if (!current()) return;
				if ('from' in range) ranges = { ...ranges, [query.name]: range };
				answers = { ...answers, [query.name]: result };
			} catch (error) {
				if (!current()) return;
				console.warn('[machine] The published record did not arrive.', query.name, error);
				answers = { ...answers, [query.name]: { state: 'unreachable' } };
			}
		}
		async function readHistory(found: RouteReach) {
			try {
				const range = rangeFor(tokenHistoryQuery, days, found, presets);
				if ('state' in range) {
					tokenHistory = { state: range.state, readings: [], incomplete: false };
					return;
				}
				tokenHistoryRange = range;
				const result = await tokenDeviationsOnce(range, historyOptions);
				if (current()) tokenHistory = result;
			} catch (error) {
				if (!current()) return;
				console.warn('[machine] Earlier token history did not arrive.', error);
				tokenHistory = { state: 'unreachable', readings: [], incomplete: false };
			}
		}
		void Promise.all(MACHINE_QUERY_GROUPS.map(async (group) => {
			try {
				const found = await (group.id === 'host' ? hostReach : routeReach(group.ledgers));
				if (!current()) return;
				reaches = { ...reaches, [group.id]: found };
				const reads = group.queries.map((query) => readQuery(query, () => rangeFor(query, days, found, presets)));
				if (group.id === 'item') {
					const query = queries.articleCostHostsQuery;
					reads.push(readHistory(found), readQuery(query, async () =>
						matchingHardwareRange(rangeFor(queries.articleCostQuery, days, found, presets),
							(await hostReach).ledgers[query.ledger] ?? { state: 'unreachable' })));
				}
				if (group.id === 'host') {
					const query = queries.servingSpeedQuery;
					const hosts = rangeFor(queries.platformMixQuery, days, found, presets);
					if ('from' in hosts) reads.push(readQuery(query, async () => {
						const serving = await routeReach([query.ledger]);
						if (current()) reaches = { ...reaches, serving };
						return matchingHardwareRange(hosts, serving.ledgers[query.ledger] ?? { state: 'unreachable' });
					}));
				}
				await Promise.all(reads);
			} catch (error) {
				if (!current()) return;
				console.warn('[machine] The published record did not arrive.', group.id, error);
				const failed = group.id === 'item' ? [...group.queries, queries.articleCostHostsQuery] : group.queries;
				if (group.id === 'item') tokenHistory = { state: 'unreachable', readings: [], incomplete: false };
				answers = { ...answers, ...Object.fromEntries(failed.filter((query) => !(query.name in retained))
					.map((query) => [query.name, { state: 'unreachable' }])) };
			}
		}));
		return () => { active = false; };
	});
	function rows(name: string): Row[] {
		const answer = answers[name];
		return answer !== undefined && 'rows' in answer ? answer.rows : [];
	}
	function panelState(id: string) {
		const needed = id === 'article-cost' ? [queries.articleCostQuery] : PANEL_QUERIES[id];
		return tallyAsks(needed.map((query) => answers[query.name] ?? 'pending')).state;
	}
	function covers(name: string, day: string) {
		return coversHardwareDay(answers[name] ?? 'pending', ranges[name], day);
	}
	const countRange = $derived(reaches.count === undefined ? null : machineCountRange(reaches.count, windowDays));
	const counter = $derived.by(() => {
		const span = countRange;
		if (span === null || !datesOf(span).every((day) => COUNT_QUERIES.every(({ name }) => covers(name, day)))) return null;
		const inSpan = (row: Row) => typeof row.date === 'string' && row.date >= span.from && row.date <= span.to;
		try {
			return { counts: countersFrom(rows(countHostsQuery.name).filter(inSpan), rows(countItemsQuery.name).filter(inSpan),
				rows(queries.runShardsQuery.name).filter(inSpan)) };
		} catch (error) {
			return { fault: error instanceof Error ? error.message : 'The count record could not be read.' };
		}
	});
	const countFault = $derived(counter?.fault ?? null);
	const countedRuns = $derived(counter?.counts?.runs.length);
	const refused = $derived(describeRefusedRuns(counter?.counts?.refused ?? []));
	const tokenRange = $derived(ranges[queries.readAgainstWrittenQuery.name]);
	const itemWindow = $derived(rangeBounds(tokenRange));
	const displayedHistory = $derived(tokenHistory !== null && gaps(queries.readAgainstWrittenQuery.name).length > 0
		? { ...tokenHistory, incomplete: true } : tokenHistory);
	const countSuffix = $derived(countedRuns === undefined || countRange === null ? ''
		: `${formatNumber(countedRuns, cfg.chart.number_format, { exact: true })} ${countedRuns === 1 ? 'run' : 'runs'} counted` +
			(sameBounds(rangeBounds(countRange), itemWindow) ? '.' : ` for ${utcSpan({ start: countRange.from, end: countRange.to })}.`));
	const hostRange = $derived.by(() => {
		const widest = ranges[queries.platformMixQuery.name];
		return widest === undefined ? null : windowRange(windowDays, widest.to, widest.from);
	});
	const routeAnswers = $derived(asked.filter((query) => query.name !== queries.servingSpeedQuery.name)
		.map((query) => {
			const answer = answers[query.name];
			return partialAnswer(answer) || (query === queries.runShardsQuery && countFault !== null)
				? { state: 'unreachable' as const } : answer ?? 'pending' as const;
		}));
	const routeState = $derived(tallyAsks(routeAnswers).state);
	const countUnavailable = $derived(routeState !== 'loading' && countedRuns === undefined && countFault === null);
	const partialRecord = 'See Data sources for coverage.';
	function gaps(name: string) {
		return evidenceOf(answers[name] ?? 'pending', ranges[name] ?? null);
	}
	function hostState(name: string) {
		const query = queries.articleCostHostsQuery.name;
		const state = stateOf(answers[query] ?? 'pending');
		if (state === 'loading' || state === 'missing' || state === 'unreachable') return state;
		return rows(name).some(({ date }) => typeof date === 'string' && !covers(query, date)) ? 'unreachable' : state;
	}
	const jobs = $derived(fleetJobs(rows('platformMixQuery'), rows(queries.servingSpeedQuery.name)));
	const keys = $derived(machineKeys(jobs.map((job) => ({
		fingerprint: job.fingerprint, fingerprintVersion: job.fingerprintVersion, cpuModel: job.cpuModel
	}))));
	const ramp = $derived(machineRamp(jobs.map((job) => ({
		machine: keys({ fingerprint: job.fingerprint, fingerprintVersion: job.fingerprintVersion, cpuModel: job.cpuModel }), rate: job.rate
	})), { stops: shared.machine_colour_stops, floor: shared.machine_colour_floor_share }));
	const memoryRange = $derived(ranges[queries.memoryHeldQuery.name]);
	const articleMemoryRange = $derived(ranges[queries.closestToMemoryQuery.name]);
	const healthDates = $derived([...new Set(rows('closestToMemoryQuery').flatMap(({ date }) =>
		typeof date === 'string' && covers('closestToMemoryQuery', date) ? [date] : []))]);
	const hostDates = $derived(new Set(rows('platformMixQuery').map((row) => String(row.date))));
	const firstHostDate = $derived([...hostDates].sort()[0] ?? null);
	const hostAnswer = $derived(answers.platformMixQuery);
	const explicitlyLost = $derived(hostAnswer && 'lostDays' in hostAnswer ? hostAnswer.lostDays : []);
	const servedHostDates = $derived(healthDates.filter((date) => covers('platformMixQuery', date)));
	const lost = $derived(healthDates.filter((date) => hostRange !== null && date >= hostRange.from && date <= hostRange.to &&
		!hostDates.has(date) && (explicitlyLost.includes(date) ||
			(firstHostDate !== null && date >= firstHostDate && covers('platformMixQuery', date)))).map((date) => ({
		date, articles: new Set(rows('closestToMemoryQuery').filter((row) => row.date === date).map((row) => row.item_id)).size
	})).filter((day) => day.articles > 0));
	function recordRead(answer: SliceResult | LedgerReach | undefined, held: LedgerReach | undefined): RecordRead {
		if (held?.state === 'missing') return { state: 'not-packed' };
		if (held?.state !== 'ok' || answer === undefined || !('lostDays' in answer) ||
			answer.through === null || partialAnswer(answer) || Object.keys(answer.setAside).length > 0) {
			return { state: 'unreadable', at: null, fault: null };
		}
		return { state: 'read', first: held.first, through: answer.through,
			lastRows: held.lastRows, lostDays: answer.lostDays, setAside: answer.setAside };
	}
	const hostRead = $derived(recordRead(hostAnswer, reaches.host?.ledgers['host-fingerprint']));
	const open = $derived({ start: hostRange?.from ?? '', end: hostRange?.to ?? '', days: windowDays });
	const hostFrom = $derived(ranges[queries.platformMixQuery.name]?.from ?? '');
	const recordNotes = $derived(recordingNotes({ enabled: cfg.recording, recorded: [...hostDates],
		window: servedHostDates, reads: [hostRead], from: hostFrom,
		open, lost, figures: 'machine record' }));
	const off = $derived(measurementOff({ enabled: cfg.recording, recorded: [...hostDates], read: hostRead, open,
		offered: hostRange === null ? [] : presets.map((days) => {
			const one = windowRange(days, hostRange.to, hostFrom);
			return { start: one.from, end: one.to, days };
		}) }));
	function servingCovers(date: string) { return covers(queries.servingSpeedQuery.name, date); }
	const servedSpeedDates = $derived(servedHostDates.filter(servingCovers));
	const servingRead = $derived(recordRead(answers[queries.servingSpeedQuery.name],
		reaches.serving?.ledgers[queries.servingSpeedQuery.ledger]));
	const serverNotes = $derived(recordingNotes({ enabled: cfg.recording,
		recorded: [...new Set(jobs.filter((job) => job.rate !== null).map((job) => job.date))],
		window: servedSpeedDates, reads: [hostRead, servingRead], from: hostFrom,
		open, figures: 'server figures', coveredElsewhere: servedSpeedDates, missing: 'server-counters' }));
	const lostSentence = $derived(lost.length ? `${lost.reduce((n, day) => n + day.articles, 0)} dated article records have no machine record on ${lost.map((day) => day.date).join(', ')}. The article work was recorded; no machine measurement can be inferred.` : null);
	const recordingGaps = $derived(Boolean((ready && off) || recordNotes.startedMidWindow ||
		serverNotes.startedMidWindow || serverNotes.coveredElsewhere || lostSentence));
	const evidence = $derived(recordingGaps || countFault !== null || refused !== null);
	const sameWorkRange = $derived(ranges[queries.slowerOnSameWorkQuery.name]);
	const promptRange = $derived(ranges[queries.promptReuseQuery.name]);
	const promptAnswer = $derived(answers[queries.promptReuseQuery.name] ?? 'pending');
	const promptNotes = $derived(gaps(queries.promptReuseQuery.name));
	const sourceNotes = $derived([
		...asked.flatMap((query) => panelSourceNotes(query.ledger, answers[query.name] ?? 'pending', ranges[query.name])),
		...(tokenHistory?.sourceNotes ?? [])
	]);
	const sourceGaps = $derived([...new Set([
		...asked.flatMap((query) => gaps(query.name).map((note) => `${query.ledger}: ${note}`)),
		...(tokenHistory?.gaps ?? []).map((note) => `${queries.readAgainstWrittenQuery.ledger}: ${note}`)
	])].join(' ') || undefined);
	const contextRange = $derived(ranges[queries.contextHeadroomQuery.name]);
	const sameWorkCalendar = $derived(sameWorkRange === undefined ? [] : daysInWindow({ start: sameWorkRange.from, end: sameWorkRange.to }));
	const sameWorkRule = $derived(settingsRules(data, { from: sameWorkRange?.from ?? '', to: sameWorkRange?.to ?? '' }, 'none'));
	function panelCoverage(id: string) {
		if (id === 'prompt-reuse' && promptNotes.length > 0) return [];
		const windows = PANEL_QUERIES[id].flatMap((query) => {
			const wanted = id === 'platform-mix' ? hostRange : ranges[query.name];
			if (wanted == null) return [];
			const served = panelSourceNotes(query.ledger, answers[query.name] ?? 'pending', wanted)
				.filter(({ from, to }) => from <= wanted.to && to >= wanted.from);
			if (served.length === 0) return [];
			const from = served[0].from > wanted.from ? served[0].from : wanted.from;
			const last = served.at(-1)!.to;
			const to = last < wanted.to ? last : wanted.to;
			return from <= to ? [{ span: { start: from, end: to }, source: query.ledger }] : [];
		});
		return windows.filter(({ span }, index) => !windows.slice(0, index).some((other) => sameBounds(span, other.span)));
	}
	const titles: Readonly<Record<string, string>> = {
		'slower-machines': 'Time for the same work by CPU', 'platform-mix': 'Which machines ran our jobs, day by day',
		'slower-on-same-work': 'Whether a run is getting slower on the same work',
		'closest-to-memory': 'Articles with the least memory left', 'memory-held': "What is holding the machine's memory",
		'context-headroom': 'Summary prompt use and room left', 'article-cost': 'What one article costs the machine',
		'prompt-reuse': 'How much of each prompt was already cached', 'read-against-written': 'What a run reads against what it writes'
	};
</script>

<svelte:head><title>Hardware &mdash; Console &mdash; {data.ui.site_title}</title><meta name="robots" content="noindex" /></svelte:head>
{#snippet promptEvidence()}
	{#if promptNotes.length > 0}
		<p class="partial-evidence" data-prompt-reuse-partial><strong>Partial record.</strong> {partialRecord}</p>
	{/if}
{/snippet}

<RouteStatus route="machine" answers={routeAnswers} days={windowDays} through={reaches.item?.through ?? reaches.host?.through ?? null}
	shimmerAfterMs={shared.shimmer_after_ms} onRetry={retry} settledSuffix={countSuffix}>
<div data-machine-start={countRange?.from ?? ''} data-machine-end={countRange?.to ?? ''} data-machine-run-count={countedRuns}>
	<WindowControlSource route="machine" days={windowDays} {presets} {ready} {sourceNotes} sourceStatus={sourceGaps}
		onChange={show} busy={routeAnswers.includes('pending')} />
	{#if countUnavailable}
		<p class="partial-evidence" data-machine-count-standing>Run count unavailable for the selected dates.</p>
	{:else if countSuffix && routeState !== 'ok' && routeState !== 'loading'}
		<p class="partial-evidence" data-machine-count-standing>{countSuffix}</p>
	{/if}
	{#if evidence}
	<details class="machine-evidence" data-machine-evidence>
		<summary>
			{#if recordingGaps}{ready && off ? 'Measurement is off' : 'Recording gaps'}{refused || countFault ? '; ' : '.'}{/if}
			{#if refused}{formatNumber(refused.runs.length, cfg.chart.number_format, { exact: true })} {refused.runs.length === 1 ? 'run excluded' : 'runs excluded'} from run count. {refused.runs.length === 1 ? 'Its' : 'Their'} articles still count.{/if}
			{#if countFault} Run count unavailable.{/if}
		</summary>
		<div class="machine-evidence-body">
	{#if countFault}<p data-machine-count-refusal>{countFault} No planned count can be used until this record is corrected.</p>{/if}
	{#if ready && off}<p data-recording="machine-off">{off}</p>{/if}
	{#if recordNotes.startedMidWindow}<p data-recording="machine-started">{recordNotes.startedMidWindow}</p>{/if}
	{#if serverNotes.startedMidWindow}<p data-recording="server-started">{serverNotes.startedMidWindow}</p>{/if}
	{#if serverNotes.coveredElsewhere}<p data-recording="server-elsewhere">{serverNotes.coveredElsewhere}</p>{/if}
	{#if lostSentence}<p data-recording="machine-destroyed">{lostSentence}</p>{/if}
	{#if refused}
		<div data-machine-refused={refused.runs.length}><p>{refused.head}</p>
			{#each refused.runs as run (run.runId)}<p data-refused-run={run.runId}>{run.runId}: {run.says}</p>{/each}
		</div>
	{/if}
		</div>
	</details>
	{/if}
	{#each groups as group (group.id)}
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length}>
			{#each group.panels as id (id)}
				<RecordFrame {id} title={titles[id]} state={panelState(id)} height={cfg.chart.height_px} width={cfg.chart.width_px} {retry}
					windowed={id === 'slower-on-same-work' || id === 'memory-held' || id === 'closest-to-memory' ? { name: id, days: windowDays } : undefined}>
					{#snippet coverage()}
						{#if id === 'prompt-reuse' && promptAnswer !== 'pending' && promptAnswer.state === 'quiet'}
							{@render promptEvidence()}
						{/if}
						{#if id !== 'prompt-reuse' && id !== 'article-cost' && PANEL_QUERIES[id].some(({ name }) => gaps(name).length > 0)}
							<p class="partial-evidence"><strong>Partial record.</strong> {partialRecord}</p>
						{/if}
						{@const spans = panelCoverage(id)}
						{#each spans as entry (entry.source)}
							<WindowCoverage span={entry.span} common={itemWindow} source={spans.length > 1 ? entry.source : undefined} />
						{/each}
					{/snippet}
					{#if id === 'platform-mix'}
						<PlatformMixPanel {ramp} start={open.start} end={open.end} {windowDays} {lost} {jobs} recording={cfg.recording}
							chart={cfg.chart} knobs={shared} {servingCovers}
							servingState={stateOf(answers[queries.servingSpeedQuery.name] ?? 'pending')} />
					{:else if id === 'article-cost'}
						<ArticleCostPanel cost={articleCost(textRows(rows('articleCostQuery')), processors(rows('articleCostHostsQuery')))}
							days={windowDays} {windowDays} chart={cfg.chart} hostState={hostState('articleCostQuery')}
							notes={PANEL_QUERIES[id].some(({ name }) => gaps(name).length > 0) ? [`Partial record. ${partialRecord}`] : []} />
					{:else if id === 'memory-held'}
						{#if memoryRange !== undefined}
							<MemoryTimeline kind="end" title={titles[id]} rows={rows('memoryHeldQuery')} range={memoryRange}
								chart={cfg.chart} limit={knobs.memory_plot_limit_gib} barGap={knobs.memory_bar_gap_share} />
						{/if}
					{:else if id === 'closest-to-memory'}
						{#if articleMemoryRange !== undefined}
							<MemoryTimeline kind="minimum" title={titles[id]} rows={rows('closestToMemoryQuery')} range={articleMemoryRange}
								chart={cfg.chart} limit={knobs.memory_plot_limit_gib} barGap={knobs.memory_bar_gap_share} />
						{/if}
					{:else if id === 'context-headroom'}
						{#if contextRange !== undefined}
							<ContextHeadroomPanel rows={rows(queries.contextHeadroomQuery.name)} title={titles[id]} range={contextRange}
								chart={cfg.chart} minValues={knobs.context_min_values} {windowDays} />
						{/if}
					{:else if id === 'read-against-written'}
						<ReadWritePanel rows={rows('readAgainstWrittenQuery')} chart={cfg.chart} shell={data}
							initialMetric={readWriteMetricDefault(knobs.read_write_default_metric)}
							history={displayedHistory} historyRange={tokenHistoryRange} {deviationRules}
							start={tokenRange?.from ?? ''} end={tokenRange?.to ?? ''} {windowDays} />
					{:else if id === 'prompt-reuse'}
						{#if promptRange !== undefined}
							<PromptReusePanel answer={promptAnswer} title={titles[id]} chart={cfg.chart} shell={data}
								range={promptRange} {windowDays} evidence={promptEvidence} partial={promptNotes.length > 0} />
						{/if}
					{:else if id === 'slower-on-same-work'}
						<Panel {id} title={titles[id]} heading="h3">
							<div>
								<SlowerOnSameWork rows={rows(queries.slowerOnSameWorkQuery.name)} calendar={sameWorkCalendar}
									knobs={shared} chart={cfg.chart} rule={sameWorkRule} />
							</div>
						</Panel>
					{:else}
						<MachineCharts {id} title={titles[id]} rows={rows(PANEL_QUERIES[id][0].name)}
							hostRows={id === 'slower-machines' ? rows('articleCostHostsQuery') : []}
							hostState={id === 'slower-machines' ? hostState('slowerMachinesQuery') : undefined}
							chart={cfg.chart} {knobs} />
					{/if}
				</RecordFrame>
			{/each}
		</PanelGroup>
	{/each}
</div>
</RouteStatus>

<style>
	.machine-evidence {
		margin-block: var(--console-control-gap);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-control-radius);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	summary {
		min-block-size: var(--console-control-min-height);
		padding: var(--console-control-padding-block) var(--console-control-padding-inline);
		align-content: center;
		color: var(--color-accent);
		cursor: pointer;
	}
	.machine-evidence-body { display: grid; gap: var(--console-control-padding-block); padding: var(--console-panel-padding); border-block-start: 1px solid var(--color-rule); }
	.machine-evidence-body p { margin: 0; }
	.partial-evidence { color: var(--color-text-secondary); font-size: var(--console-small-size); line-height: var(--console-small-leading); }
</style>
