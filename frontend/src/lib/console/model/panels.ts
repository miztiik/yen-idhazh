import * as queries from '../queries/model';
import type { PanelQuery, Range } from '../queries/window';
import type { ConsoleShell } from '../band';
import { settingsRules } from '../settings-moved';

export const panelQueries: Readonly<Record<string, readonly PanelQuery[]>> = {
	'model-throughput': [queries.modelThroughputQuery], 'item-cost': [queries.itemCostQuery],
	'call-ending': [queries.callEndingQuery],
	faithfulness: [queries.faithfulnessQuery],
	'score-cost': [queries.scoreCostQuery],
	'summary-length': [queries.summaryLengthQuery],
	'summary-input': [queries.summaryInputQuery, queries.articleInputCutsQuery],
	'merged-stories': [queries.storyClustersQuery],
	'top-stories-coverage': [queries.selectionRunsQuery],
	'top-stories-reasons': [queries.selectedTopStoriesQuery, queries.selectionRunsQuery],
	'top-stories-cuts': [queries.selectionRunsQuery]
};
export const titles: Readonly<Record<string, string>> = {
	'model-cards': 'Model figures by recorded day', 'model-throughput': 'Model tokens per second',
	'item-cost': 'What one item cost the model',
	'call-ending': 'Model calls cut off at the length limit',
	faithfulness: 'Summary faithfulness, day by day',
	'score-cost': 'What checking one summary cost', 'summary-length': 'How long summaries came out',
	'summary-input': 'Article input length',
	'merged-stories': 'Story groups in the digest',
	'top-stories-coverage': 'Top stories selected and multi-outlet recall',
	'top-stories-reasons': 'Why top stories won',
	'top-stories-cuts': 'Candidate omissions and cap tax'
};
export function modelRuleFor(id: string, shell: ConsoleShell, range: Range) {
	if (id === 'item-cost') {
		return { declined: 'One ranking pools the window and has no dated change position.' } as const;
	}
	return settingsRules(shell, range, id === 'faithfulness' || id === 'score-cost' ? 'score' : 'none', 'the saved part of this window');
}
