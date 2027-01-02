/** Which registered ledgers does the Gardener compact, and what happens to the others? */
import { shiftDay } from '../../data/slice';
import type { LedgerCatalog } from '../../data/ledger-catalog';
import type { TaskReport } from './gardener-reports';
import type { LedgerStorageRules, TrackedLedger } from './ledger-storage';

export type CoverageState =
	| 'current' | 'empty' | 'behind' | 'failed' | 'unknown'
	| 'cleaned' | 'dry-run' | 'cleanup-failed' | 'uncleaned';

export interface CoverageEntry {
	readonly label: string;
	readonly state: CoverageState;
	readonly daysBehind: number | null;
	readonly failedDay: string | null;
}

export interface PackedLedger {
	readonly ledger: string;
	readonly through: string | null;
	readonly readable: boolean;
}

export interface UncompactedLedger {
	readonly ledger: string;
	readonly label: string;
}

const dayMs = 86_400_000;

/** Registered ledgers that no compaction packs: they are kept as a file a day or a folder tree. */
export function uncompactedLedgers(catalog: LedgerCatalog): UncompactedLedger[] {
	return catalog.entries
		.filter((entry) => entry.grain !== 'raw-and-compact')
		.map((entry) => ({ ledger: entry.name, label: entry.prefix }));
}

/** Registered ledgers on each day, counted from the day their family was onboarded. */
export function registeredDays(calendar: readonly string[], catalog: LedgerCatalog) {
	return calendar.map((day) => ({
		day,
		total: catalog.families.reduce((sum, family) => family.onboarded <= day ? sum + family.ledgers.length : sum, 0)
	}));
}

function unfinished(report: TaskReport): boolean {
	return report.stop === 'failed' || report.stop === 'deferred';
}

function latestByTask(reports: Iterable<TaskReport>): Map<string, TaskReport> {
	const latest = new Map<string, TaskReport>();
	for (const report of reports) {
		const prior = latest.get(report.task);
		if (prior === undefined || report.endedAt >= prior.endedAt) latest.set(report.task, report);
	}
	return latest;
}

/** How many tracked ledgers the Gardener compacted on each day, null where it reported none. */
export function compactionDays(
	calendar: readonly string[],
	byDay: ReadonlyMap<string, readonly TaskReport[]>,
	ledgers: readonly TrackedLedger[]
): { day: string; compacted: number | null }[] {
	const tasks = new Set(ledgers.map(({ task }) => task));
	return calendar.map((day) => {
		const latest = [...latestByTask((byDay.get(day) ?? []).filter(({ task, dryRun }) => tasks.has(task) && !dryRun)).values()];
		return { day, compacted: latest.length === 0 ? null : latest.filter((report) => !unfinished(report)).length };
	});
}

/** A cleanup task carries its ledger's name, so its newest report says what happens to that ledger. */
export function cleanupCoverage(
	ledgers: readonly UncompactedLedger[],
	byDay: ReadonlyMap<string, readonly TaskReport[]>
): CoverageEntry[] {
	const latest = latestByTask([...byDay.values()].flat());
	return ledgers.map(({ ledger, label }) => {
		const report = latest.get(ledger);
		const state: CoverageState = report === undefined ? 'uncleaned' : unfinished(report) ? 'cleanup-failed'
			: report.dryRun ? 'dry-run' : 'cleaned';
		return { label, state, daysBehind: null, failedDay: state === 'cleanup-failed' ? report!.endedAt.slice(0, 10) : null };
	});
}

/**
 * Every ledger counts toward the total. One is compacted when its newest packed day is recent
 * and its last compaction did not fail or defer; one never compacted is listed with its cleanup.
 */
export function compactionCoverage(
	ledgers: readonly TrackedLedger[],
	packed: readonly PackedLedger[],
	byDay: ReadonlyMap<string, readonly TaskReport[]>,
	today: string,
	rules: LedgerStorageRules,
	uncompacted: readonly UncompactedLedger[] = []
) {
	const reports = [...byDay.values()].flat();
	const through = new Map(packed.map((entry) => [entry.ledger, entry]));
	const latest = latestByTask(reports.filter(({ dryRun }) => !dryRun));
	const oldest = shiftDay(today, -rules.behindAfterDays);
	const entries: CoverageEntry[] = ledgers.map(({ task, ledger, label }) => {
		const held = through.get(ledger);
		const report = latest.get(task);
		const failed = report !== undefined && unfinished(report);
		const daysBehind = held?.through == null || held.through >= oldest ? null
			: Math.round((Date.parse(oldest) - Date.parse(held.through)) / dayMs);
		const state: CoverageState = failed ? 'failed'
			: held === undefined || !held.readable ? 'unknown'
				: held.through === null ? 'empty'
					: daysBehind === null ? 'current' : 'behind';
		return { label, state, daysBehind, failedDay: failed ? report.endedAt.slice(0, 10) : null };
	});
	const compacted = entries.filter(({ state }) => state === 'current' || state === 'empty').length;
	entries.push(...cleanupCoverage(uncompacted, byDay));
	// A missing index and an unreachable one read alike, so with no packed day anywhere there is nothing to judge.
	return { entries, compacted, total: entries.length, found: packed.some((entry) => entry.through !== null) };
}
