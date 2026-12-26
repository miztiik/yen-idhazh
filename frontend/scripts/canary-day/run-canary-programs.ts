/** How does the canary builder run the producer program that owns each file it writes? */
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import type { RowIdentity, WriterIdentity } from '../../../packages/common-contracts/src/schemas/envelope.schema';
import { publishedLedgers } from '../published-ledgers.mjs';
import { daysAfter, DATE, FIXTURE_SHA, fixtureWriter, REPO, SCORE_RUN_ID } from './declare-canary-day';

export const DIGEST_FIXTURE = 'backend/digest-publication/src/write-canary-digest-fixture.ts';
const LEDGER_BRIDGE = 'services/gardener/src/write-canary-ledger-fixtures.ts';
const LEDGER_PACKER = 'services/gardener/src/pack-fixture-ledgers.ts';

// The console reads these from packed files only, so the fixture packs them.
export const PACKED_LEDGERS: readonly string[] = publishedLedgers();
// Two days after the attack day, the first day the declared rule admits it. A fixed
// day rather than the clock, so every build packs the same way.
export const PACKED_ON = daysAfter(DATE, 2);
// The declared budget paces a daily wake; the fixture is packed whole, once.
const PACK_EVERY_DAY = 100_000;

export type LedgerName = RowIdentity['ledger'];

export type LedgerWrite = Readonly<{
	ledger: LedgerName;
	covers: string;
	writer: WriterIdentity;
	rows: readonly object[];
}>;

// The builder runs under Bun; a spec imports these modules under Node.
const BUN = process.versions.bun ? process.execPath : 'bun';

/** Run one TypeScript program from the repository root and return what it prints. */
export function runProgram(program: string, args: readonly string[], input?: unknown, timeout?: number): string {
	return execFileSync(BUN, ['run', '--no-install', join(REPO, ...program.split('/')), ...args], {
		cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout,
		...(input === undefined ? {} : { input: JSON.stringify(input) }),
		stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'inherit']
	});
}

export function askProgram<Answer>(program: string, args: readonly string[], input?: unknown, timeout?: number): Answer {
	return JSON.parse(runProgram(program, args, input, timeout)) as Answer;
}

/** File rows through the ledger writer, which checks each against its declared contract and key. */
export function fileLedgerWrites(state: string, writes: readonly LedgerWrite[]): number {
	const rows = writes.reduce((total, write) => total + write.rows.length, 0);
	if (rows === 0) return 0;
	const { filed } = askProgram<{ filed: number }>(LEDGER_BRIDGE, [], {
		operation: 'write', state_root: resolve(state), files: writes
	});
	if (filed !== rows) throw new Error(`the ledger writer filed ${filed} of ${rows} canary rows`);
	return filed;
}

/** One ledger's settled rows on the named days, beside their stored identities. */
export function readLedgerRows<Row>(
	state: string, ledger: LedgerName, days: readonly string[]
): { identity: RowIdentity; row: Row }[] {
	return askProgram<{ rows: { identity: RowIdentity; row: Row }[] }>(LEDGER_BRIDGE, [], {
		operation: 'read', state_root: resolve(state), ledger, days
	}).rows;
}

/** File the run count of each named day's manifest through the run-shards recorder. */
export function fileRunShards(digest: string, state: string, days: readonly string[]): number {
	if (days.length === 0) return 0;
	return askProgram<{ records: number }>(LEDGER_BRIDGE, [], {
		operation: 'write-run-shards', digest_root: resolve(digest), state_root: resolve(state), days,
		writer: fixtureWriter(SCORE_RUN_ID)
	}).records;
}

/** File the run records through the service that owns their row. */
export function fileRunRecords(program: string, state: string, ...args: string[]): number {
	return askProgram<{ records: number }>(
		program, ['--state-root', resolve(state), '--date', DATE, ...args]
	).records;
}

/**
 * Pack every fixture day with the compaction a wake runs, each ledger under its
 * own declaration made live. Its folders are under `state/`, so the tree packed
 * is the one that holds `state`.
 */
export function packCanaryLedgers(state: string): void {
	runProgram(LEDGER_PACKER, [
		'--repo-root', resolve(state, '..'), '--ledgers', PACKED_LEDGERS.join(','), '--today', PACKED_ON,
		'--run-id', SCORE_RUN_ID, '--git-sha', FIXTURE_SHA, '--max-periods', String(PACK_EVERY_DAY)
	]);
}
