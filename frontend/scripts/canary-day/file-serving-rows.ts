/** Which serving observations does the canary pair with its hosts, leave unpaired or add after packing? */
import type { RowIdentity } from '../../../packages/common-contracts/src/schemas/envelope.schema';
import {
	SERVING_SERIES, TASK_PERFORMANCE_VERSION
} from '../../../packages/common-contracts/src/schemas/task-performance.schema';
import { DATE, daysAfter, fixtureWriter, YESTERDAY } from './declare-canary-day';
import { fileLedgerWrites, readLedgerRows, type LedgerWrite } from './run-canary-programs';

const PIPELINE = 'digest';
const SERVE_SUMMARIZER = 'serve-summarizer';
const JUDGE_TASK = 'judge-content-similarity-judge';
const SERVE_JUDGE = 'serve-content-similarity-judge';

type Observation = readonly [
	day: string, run: number, shard: number, attempt: number, linked: boolean, tokens: number, seconds: number | null,
	contextPeak?: number
];

const EARLIER = daysAfter(DATE, -40);

function observations(late: boolean): readonly Observation[] {
	if (late) return [[EARLIER, 1, 0, 1, true, 5000, 5]];
	return [
		[DATE, 2, 0, 1, true, 2400, 80, 1049], // Replaces the same host's old pair.
		[DATE, 1, 0, 1, true, 9000, null], // The new row is present but incomplete.
		[DATE, 1, 1, 2, true, 7000, 10], // A different attempt cannot fill speed.
		[YESTERDAY, 1, 1, 1, false, 8000, 10] // A null link cannot replace a legacy pair.
	];
}

function servingRow(
	writer: ReturnType<typeof fixtureWriter>, day: string, subject: string, hostUnitId: string | null,
	readings: Readonly<Record<string, number | null>>
) {
	return {
		version: TASK_PERFORMANCE_VERSION, date: day, run_id: writer.run_id, shard: writer.shard,
		pipeline_name: writer.pipeline_name, task_name: writer.task_name, task_kind: 'model-serving',
		outcome: 'success', subject_id: subject, host_unit_id: hostUnitId, ...readings
	};
}

/**
 * Paired, incomplete and unmatched serving observations against the hosts the
 * ledger already holds; `late` adds the one that lands after packing.
 */
export function fileServingRows(state: string, late = false): number {
	const observed = observations(late);
	const stored = readLedgerRows(state, 'host-fingerprint', [...new Set(observed.map(([day]) => day))].sort());
	const hosts = new Map<string, RowIdentity>(stored.flatMap(({ identity }) => (
		identity.job === 'work' || (identity.pipeline_name === PIPELINE && identity.task_name === 'work')
			? [[`${identity.run_id}/${identity.shard}`, identity] as const] : []
	)));
	const writes: LedgerWrite[] = observed.map(([day, run, shard, attempt, linked, tokens, seconds, contextPeak]) => {
		const runId = `${day}-${run}`;
		const host = hosts.get(`${runId}/${shard}`);
		if (host === undefined) throw new Error(`The serving canary has no host for ${runId} shard ${shard}.`);
		const writer = fixtureWriter(runId, {
			job: null, attempt, shard, pipeline_name: PIPELINE, task_name: SERVE_SUMMARIZER
		});
		const row = servingRow(writer, day, 'summarizer', linked ? host.unit_id : null, {
			[SERVING_SERIES.promptTokens]: tokens, [SERVING_SERIES.promptSeconds]: seconds,
			[SERVING_SERIES.contextPeak]: contextPeak ?? null
		});
		return { ledger: 'task-performance', covers: day, writer, rows: [row] };
	});
	if (!late) {
		const judge = stored.find(({ identity }) => (
			identity.pipeline_name === 'council' && identity.task_name === JUDGE_TASK
		))?.identity;
		if (judge === undefined) throw new Error('The serving canary has no Council judge host.');
		const writer = fixtureWriter(judge.run_id, {
			job: null, attempt: judge.attempt, shard: judge.shard, pipeline_name: 'council', task_name: SERVE_JUDGE
		});
		const row = servingRow(writer, DATE, 'canary', judge.unit_id, {
			[SERVING_SERIES.promptTokens]: 400, [SERVING_SERIES.promptSeconds]: 10,
			[SERVING_SERIES.generationTokens]: 120, [SERVING_SERIES.generationSeconds]: 30,
			[SERVING_SERIES.contextPeak]: 488
		});
		writes.push({ ledger: 'task-performance', covers: DATE, writer, rows: [row] });
	}
	return fileLedgerWrites(state, writes);
}
