/** Which settled item-health cells account for parked wait in the selected window? */
import type { DeclaredPanelQuery } from './declared-query';

export const queueWaitQuery = {
	name: 'queueWaitQuery', ledger: 'item-health',
	columns: ['run_id', 'item_id', 'source_id', 'machine_shard', 'queue_wait_ms'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;
