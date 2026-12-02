/** What a run's article census can say about parked queue waits. */
import { expect, test } from '@playwright/test';
import { queueWaitHistory } from '../src/lib/console/pipelines/queue-wait';
import type { Row } from '../src/lib/data/ledger';

test('pools recorded waits across shards, keeps real zero, and leaves each unmeasured run as a gap', () => {
	const older = '2030-06-14-12';
	const gap = '2030-06-15-9';
	const newer = '2030-06-15-10';
	function item(itemId: string, wait: Row[string], shard: Row[string], runId = newer): Row {
		return { run_id: runId, item_id: itemId, queue_wait_ms: wait, machine_shard: shard };
	}
	const runs = queueWaitHistory([
		item('longest', 100_000, null),
		item('missing', null, 2),
		item('short', 1000, 2),
		item('medium', 2000, 2),
		item('none', null, null, gap),
		item('longer', 3000, 17),
		item('blank', ' ', 17),
		item('zero', 0, 2),
		item('negative', -1, 2),
		item('older-zero', 0, 0, older),
		item('long', 4000, 17),
		item('invalid', 'Infinity', '')
	]);
	expect(runs.map((run) => run.runId)).toEqual([older, gap, newer]);
	expect(runs[0]).toMatchObject({ recorded: 1, measured: 1, stats: { medianMs: 0, p95Ms: 0, maxMs: 0 } });
	expect(runs[1]).toMatchObject({ recorded: 1, measured: 0, stats: null });
	expect(runs[2]).toMatchObject({
		recorded: 10, measured: 6, stats: { medianMs: 2500, p95Ms: 76000, maxMs: 100_000 }
	});
	expect(runs[2].shards.map(({ shard, measured, items }) => [shard, measured, items.map(({ itemId }) => itemId)]))
		.toEqual([[null, 1, ['longest', 'invalid']], [17, 2, ['long', 'longer', 'blank']],
			[2, 3, ['medium', 'short', 'zero', 'missing', 'negative']]]);
});
