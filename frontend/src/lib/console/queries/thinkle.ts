/** Which days of Thinkle runs does the console ask for? */
import type { DeclaredPanelQuery } from './declared-query';

export const thinkleRunsQuery = {
	name: 'thinkleRunsQuery', ledger: 'thinkle-runs',
	columns: ['date', 'run_id', 'status', 'block_reason', 'items_in_day', 'items_set_aside', 'items_eligible',
		'items_sent', 'pick_by', 'picks', 'pick_reason', 'written_item_id', 'writes', 'names_flagged', 'is_satire',
		'punches_down', 'hidden_adds', 'funny', 'bite', 'clarity', 'fit', 'composite', 'writer_model', 'judge_model',
		'seconds_rank', 'seconds_pick', 'seconds_write', 'seconds_judge', 'stories', 'items_screened', 'seconds_screen'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;
