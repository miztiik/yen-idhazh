/** Read only the exact approved Summaries declarations through the ledger door. */
import * as queries from '../queries/model';
import { clusterJudgePurityQuery, storyGroupingQuery } from '../queries/judgement';
import { sliceOnce, type PanelQuery, type Range } from '../queries/window';
import { coalesceLedgerQueries, type CoalescedAsk, type CoalescedRead } from '../coalesce-ledger-queries';
import { groupingReadings, storyGroupingReadings } from './story-grouping';
import { selectedTopStoryReadings, selectionRunReadings } from './top-stories-rows';
import type { SliceResult } from '../../data/ledger';

const approvedQueries: Readonly<Record<string, PanelQuery>> = {
	modelThroughputQuery: queries.modelThroughputQuery,
	itemCostQuery: queries.itemCostQuery,
	callEndingQuery: queries.callEndingQuery,
	faithfulnessQuery: queries.faithfulnessQuery,
	scoreCostQuery: queries.scoreCostQuery,
	summaryLengthQuery: queries.summaryLengthQuery,
	summaryInputQuery: queries.summaryInputQuery,
	articleInputCutsQuery: queries.articleInputCutsQuery,
	storyClustersQuery: queries.storyClustersQuery,
	storyGroupingQuery,
	clusterJudgePurityQuery,
	selectionRunsQuery: queries.selectionRunsQuery,
	selectedTopStoriesQuery: queries.selectedTopStoriesQuery
};

export function approvedModelQuery(name: string): PanelQuery {
	const declared = approvedQueries[name];
	if (declared === undefined) throw new Error(`No declared Summaries query is named ${name}.`);
	return declared;
}

export function validateModelSlice(query: PanelQuery, range: Range, answer: SliceResult): SliceResult {
	if (answer.state !== 'ok') return answer;
	if (query.name === 'storyClustersQuery' && groupingReadings(answer.rows) === null) {
		console.warn('[ledger] story-clusters contains invalid or repeated observations for the requested UTC period.');
		return { state: 'unreachable', rows: [], at: range.from, fault: null };
	}
	if (query.name === 'storyGroupingQuery' && storyGroupingReadings(answer.rows) === null) {
		console.warn('[ledger] story-grouping contains invalid or repeated observations for the requested UTC period.');
		return { state: 'unreachable', rows: [], at: range.from, fault: null };
	}
	if (query.name === 'selectionRunsQuery' && selectionRunReadings(answer.rows) === null) {
		console.warn('[ledger] selection-runs contains invalid or repeated observations for the requested UTC period.');
		return { state: 'unreachable', rows: [], at: range.from, fault: null };
	}
	if (query.name === 'selectedTopStoriesQuery' && selectedTopStoryReadings(answer.rows) === null) {
		console.warn('[ledger] selected-top-stories contains invalid or repeated observations for the requested UTC period.');
		return { state: 'unreachable', rows: [], at: range.from, fault: null };
	}
	return answer;
}

export function modelSliceKey(query: PanelQuery, range: Range): string {
	return `${query.name}:${range.readFrom ?? range.from}:${range.to}`;
}

export function modelSlice(query: PanelQuery, range: Range): Promise<SliceResult> {
	switch (query.name) {
		case 'modelThroughputQuery': return sliceOnce(queries.modelThroughputQuery, range);
		case 'itemCostQuery': return sliceOnce(queries.itemCostQuery, range);
		case 'callEndingQuery': return sliceOnce(queries.callEndingQuery, range);
		case 'faithfulnessQuery': return sliceOnce(queries.faithfulnessQuery, range);
		case 'scoreCostQuery': return sliceOnce(queries.scoreCostQuery, range);
		case 'summaryLengthQuery': return sliceOnce(queries.summaryLengthQuery, range);
		case 'summaryInputQuery': return sliceOnce(queries.summaryInputQuery, range);
		case 'articleInputCutsQuery': return sliceOnce(queries.articleInputCutsQuery, range);
		case 'storyClustersQuery': return sliceOnce(queries.storyClustersQuery, range).then((answer) =>
			validateModelSlice(queries.storyClustersQuery, range, answer));
		case 'storyGroupingQuery': return sliceOnce(storyGroupingQuery, range).then((answer) =>
			validateModelSlice(storyGroupingQuery, range, answer));
		case 'clusterJudgePurityQuery': return sliceOnce(clusterJudgePurityQuery, range).then((answer) =>
			validateModelSlice(clusterJudgePurityQuery, range, answer));
		case 'selectionRunsQuery': return sliceOnce(queries.selectionRunsQuery, range).then((answer) =>
			validateModelSlice(queries.selectionRunsQuery, range, answer));
		case 'selectedTopStoriesQuery': return sliceOnce(queries.selectedTopStoriesQuery, range).then((answer) =>
			validateModelSlice(queries.selectedTopStoriesQuery, range, answer));
		default: throw new Error(`No declared Summaries query is named ${query.name}.`);
	}
}

/** Lazily run one coalesced batch on first lookup so sibling Query components share one scan. */
export function createCoalescedModelReader(planAsks: () => readonly CoalescedAsk[]): (query: PanelQuery, range: Range) => Promise<SliceResult> {
	let reads: ReadonlyMap<string, CoalescedRead> | null = null;
	return (query, range) => {
		const declared = approvedModelQuery(query.name);
		const id = modelSliceKey(declared, range);
		if (reads === null) {
			const unique = new Map<string, CoalescedAsk>();
			for (const ask of planAsks()) {
				const approved = approvedModelQuery(ask.query.name);
				const key = modelSliceKey(approved, ask.range);
				if (!unique.has(key)) unique.set(key, { id: key, query: approved, range: ask.range });
			}
			reads = coalesceLedgerQueries([...unique.values()]);
		}
		const entry = reads.get(id);
		if (entry === undefined) return modelSlice(declared, range);
		const answer = entry.held !== null ? Promise.resolve(entry.held) : entry.promise;
		return answer.then((result) => validateModelSlice(declared, range, result));
	};
}
