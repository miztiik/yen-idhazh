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
	'merged-stories': [queries.storyGroupingQuery]
};
export const titles: Readonly<Record<string, string>> = {
	'model-cards': 'Model figures by recorded day', 'model-throughput': 'Model tokens per second',
	'item-cost': 'What one item cost the model',
	'call-ending': 'Model calls cut off at the length limit',
	faithfulness: 'Summary faithfulness, day by day',
	'score-cost': 'What checking one summary cost', 'summary-length': 'How long summaries came out',
	'merged-stories': 'Articles folded in the digest'
};
export function modelRuleFor(id: string, shell: ConsoleShell, range: Range) {
	if (['item-cost', 'score-cost'].includes(id)) {
		return { declined: 'One ranking or distribution pools the window and has no dated change position.' } as const;
	}
	return settingsRules(shell, range, id === 'faithfulness' ? 'score' : 'none', 'the saved part of this window');
}
