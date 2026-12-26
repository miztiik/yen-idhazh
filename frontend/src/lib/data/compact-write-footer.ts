/** What can a published Parquet footer establish about a compact write? */
import type { FOOTER_METADATA_KEYS } from '../../../../packages/common-contracts/src/schemas/envelope.schema.ts';
import type { Period } from './compact-index';
import type { QueryEngine } from './slice-query';
import { isDay, type LedgerName } from './slice-shapes';

export interface CompactWrite {
	ledger: LedgerName;
	period: Period;
	covers: string;
	writtenAt: number;
	runId: string;
	attempt: number;
	job: 'run-tasks' | 'operator';
	shard: number;
	inputs: number | null;
	rows: number;
	bytes: number;
}

export const COMPACT_WRITE_FOOTER_KEYS = [
	'envelope_version', 'tier', 'ledger', 'period', 'covers', 'written_at_ms', 'run_id', 'attempt', 'job', 'shard', 'producer',
	'built_from', 'writer'
] as const satisfies readonly (typeof FOOTER_METADATA_KEYS)[number][];

const PLACEHOLDERS = COMPACT_WRITE_FOOTER_KEYS.map(() => '?').join(', ');
const PLANNER_ENVELOPE_VERSION = '2026-10-31';
const PLANNER_PARQUET_WRITER = 'idhazh_typescript.ledger.parquet';
const WRITE_KEYS = ['written_at_ms', 'run_id', 'attempt', 'job', 'shard', 'producer', 'built_from'] as const;

export async function compactWriteFooter(
	engine: QueryEngine, file: string, member: Pick<CompactWrite, 'ledger' | 'period' | 'covers' | 'rows' | 'bytes'>,
	planner: boolean
): Promise<CompactWrite | 'undated' | null> {
	const cells = await engine.rows(
		`SELECT decode(key) AS key, decode(value) AS value FROM parquet_kv_metadata(?) WHERE decode(key) IN (${PLACEHOLDERS})`,
		[file, ...COMPACT_WRITE_FOOTER_KEYS]
	);
	const footer = new Map<string, string>();
	for (const { key, value } of cells) {
		if (typeof key !== 'string' || typeof value !== 'string' || footer.has(key)) return null;
		footer.set(key, value);
	}
	const version = footer.get('envelope_version');
	if (version === undefined || !isDay(version.split('T')[0]) ||
		footer.get('tier') !== 'compact' || footer.get('ledger') !== member.ledger ||
		footer.get('period') !== member.period || footer.get('covers') !== member.covers) return null;
	if (planner && version === PLANNER_ENVELOPE_VERSION && footer.get('writer') === PLANNER_PARQUET_WRITER) {
		return WRITE_KEYS.every((key) => !footer.has(key)) ? 'undated' : null;
	}

	const decimal = (key: string) => {
		const text = footer.get(key);
		const value = text === undefined || !/^\d+$/.test(text) ? NaN : Number(text);
		return Number.isSafeInteger(value) ? value : null;
	};
	const writtenAt = decimal('written_at_ms');
	const attempt = decimal('attempt');
	const shard = decimal('shard');
	const runId = footer.get('run_id');
	const runDay = runId === undefined ? undefined : /^(\d{4}-\d{2}-\d{2})-\d+$/.exec(runId)?.[1];
	const job = footer.get('job');
	const stamp = writtenAt === null ? null : new Date(writtenAt);
	if ((job !== 'run-tasks' && job !== 'operator') || footer.get('producer') !== 'gardener.tasks.compaction' ||
		runId === undefined || !isDay(runDay) || attempt === null || attempt < 1 || shard === null ||
		writtenAt === null || stamp === null || !Number.isFinite(stamp.getTime()) || !isDay(stamp.toISOString().slice(0, 10))) return null;
	return { ...member, writtenAt, runId, attempt, job, shard, inputs: decimal('built_from') };
}
