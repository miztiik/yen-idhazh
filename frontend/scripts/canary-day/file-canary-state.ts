/** Which ledger rows complete the fixture's state tree, and when is it packed? */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { publishedWindowDays } from '../published-ledgers.mjs';
import { DATE, daysAfter } from './declare-canary-day';
import { filePublishedRows } from './file-published-rows';
import { fileServingRows } from './file-serving-rows';
import { fileStagedRows, fileUnpackedDay } from './file-staged-rows';
import { writeTopicTreeView } from './file-topic-tree';
import { fileRunShards, PACKED_LEDGERS, PACKED_ON, packCanaryLedgers, type LedgerName } from './run-canary-programs';

/** The window's days whose manifest the fixture wrote. */
function manifestDays(digest: string): string[] {
	const window = publishedWindowDays();
	return Array.from({ length: window }, (_, index) => daysAfter(DATE, index - window + 1))
		.filter((day) => existsSync(join(digest, ...day.split('-'), 'run.json')));
}

export function fileCanaryState(digest: string, state: string, staged: string, withServing: boolean): void {
	const filed: Partial<Record<LedgerName, number>> = {
		...fileStagedRows(state, staged), ...filePublishedRows(state)
	};
	if (withServing) filed['task-performance'] = fileServingRows(state);
	fileRunShards(digest, state, manifestDays(digest));
	writeTopicTreeView(state);
	packCanaryLedgers(state);
	if (withServing) filed['task-performance']! += fileServingRows(state, true);
	filed['item-health'] = (filed['item-health'] ?? 0) + fileUnpackedDay(state);
	for (const [ledger, count] of Object.entries(filed)) {
		console.log(`filed ${count} ${ledger} fixture rows through the ledger door`);
	}
	console.log(`packed ${PACKED_LEDGERS.join(', ')} as of ${PACKED_ON}`);
}
