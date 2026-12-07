/** Read only the exact approved Summaries declarations through the ledger door. */
import * as queries from '../queries/model';
import { sliceOnce, type PanelQuery, type Range } from '../queries/window';
import { groupingReadings } from './story-grouping';
import { selectedTopStoryReadings, selectionRunReadings } from './top-stories-rows';
import type { SliceResult } from '../../data/ledger';

export function modelSlice(query: PanelQuery, range: Range) {
	switch (query.name) {
		case 'modelThroughputQuery': return sliceOnce(queries.modelThroughputQuery, range);
		case 'itemCostQuery': return sliceOnce(queries.itemCostQuery, range);
		case 'callEndingQuery': return sliceOnce(queries.callEndingQuery, range);
		case 'faithfulnessQuery': return sliceOnce(queries.faithfulnessQuery, range);
		case 'scoreCostQuery': return sliceOnce(queries.scoreCostQuery, range);
		case 'summaryLengthQuery': return sliceOnce(queries.summaryLengthQuery, range);
		case 'summaryInputQuery': return sliceOnce(queries.summaryInputQuery, range);
		case 'articleInputCutsQuery': return sliceOnce(queries.articleInputCutsQuery, range);
		case 'storyGroupingQuery': return sliceOnce(queries.storyGroupingQuery, range).then((answer): SliceResult => {
			if (answer.state !== 'ok' || groupingReadings(answer.rows) !== null) return answer;
			console.warn('[ledger] story-grouping contains invalid or repeated observations for the requested UTC period.');
			return { state: 'unreachable', rows: [], at: range.from, fault: null };
		});
		case 'selectionRunsQuery': return sliceOnce(queries.selectionRunsQuery, range).then((answer): SliceResult => {
			if (answer.state !== 'ok' || selectionRunReadings(answer.rows) !== null) return answer;
			console.warn('[ledger] selection-runs contains invalid or repeated observations for the requested UTC period.');
			return { state: 'unreachable', rows: [], at: range.from, fault: null };
		});
		case 'selectedTopStoriesQuery': return sliceOnce(queries.selectedTopStoriesQuery, range).then((answer): SliceResult => {
			if (answer.state !== 'ok' || selectedTopStoryReadings(answer.rows) !== null) return answer;
			console.warn('[ledger] selected-top-stories contains invalid or repeated observations for the requested UTC period.');
			return { state: 'unreachable', rows: [], at: range.from, fault: null };
		});
		default: throw new Error(`No declared Summaries query is named ${query.name}.`);
	}
}
