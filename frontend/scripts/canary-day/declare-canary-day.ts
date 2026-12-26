/** Which fixed UTC days, run identity and writer does every canary file share? */
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { WriterIdentity } from '../../../packages/common-contracts/src/schemas/envelope.schema';

export const REPO = fileURLToPath(new URL('../../..', import.meta.url));

export const DATE = '2026-08-20';
export const YESTERDAY = '2026-08-19';
// Quiet days before the attack day: the console's run strip is a time axis, and
// an axis of one column cannot be read, scrolled or mislabelled.
export const HISTORY_DAYS = 19;
export const SCORE_RUN_ID = `${DATE}-1`;
// Forty hex zeroes cannot be mistaken for a real commit.
export const FIXTURE_SHA = '0'.repeat(40);
export const PRODUCER = 'utilities.build_canary_day';

export function daysAfter(date: string, count: number): string {
	return new Date(Date.parse(`${date}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
}

/** Every quiet day before the attack day, oldest first. */
export const EARLIER_DAYS: readonly string[] = Array.from(
	{ length: HISTORY_DAYS }, (_, index) => daysAfter(DATE, index - HISTORY_DAYS)
);

export function sha256Hex(data: string | Uint8Array): string {
	return createHash('sha256').update(data).digest('hex');
}

/** One process builds the whole fixture, so each file is one attempt of one shard. */
export function fixtureWriter(runId: string, cells: Partial<WriterIdentity> = {}): WriterIdentity {
	return {
		run_id: runId, attempt: 1, job: 'assemble', pipeline_name: null, task_name: null, shard: 0,
		producer: PRODUCER, git_sha: FIXTURE_SHA, ...cells
	};
}
