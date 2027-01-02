/** Which harvest receipts are valid, and how are their outcomes, counts and times named? */
import { statusBlockStyle, type StatusBlockStyle } from '../../charts/d3/status-block-style';
import { isDay, type Row } from '../../data/slice-shapes';
import { dayMonth } from '../../format';
import { numberOf } from '../voices/record';

export const corpusOutcomeLabels = {
	applied: 'Corpus updated',
	unchanged: 'Eligible articles added nothing new',
	no_eligible_articles: 'No articles could be kept',
	no_older_articles: 'No older articles left to replace',
	monthly_limit_reached: 'Monthly replacement limit reached',
	no_input: 'No files arrived',
	corpus_changed: 'Another run updated the corpus',
	failed: 'Corpus update failed'
} as const;
export type CorpusStatus = keyof typeof corpusOutcomeLabels;

export const corpusFaultLabels = {
	missing_input: 'Input files missing', invalid_input: 'Input could not be verified',
	input_limit: 'Input exceeded its limit', invalid_snapshot: 'Stored corpus could not be verified',
	snapshot_limit: 'Corpus exceeded its size limit', timeout: 'Time limit reached',
	interrupted: 'Work interrupted', write_failed: 'Update could not be written', internal: 'Internal failure'
} as const;
export type CorpusFaultReason = keyof typeof corpusFaultLabels;

export const corpusCountLabels = {
	new_rows: 'Articles admitted', evicted_rows: 'Older articles replaced', observed_items: 'Files assessed',
	eligible_articles: 'Distinct eligible articles', invalid_items: 'Invalid files',
	fetch_failed_items: 'Fetch failures', extract_failed_items: 'Extraction failures',
	quality_rejected_items: 'Quality rejections', truncated_candidates: 'Eligible articles already truncated'
} as const;

/** Days since the held articles joined, youngest to oldest. */
export const corpusAgeColumns = ['age_days_min', 'age_days_p25', 'age_days_median', 'age_days_p75', 'age_days_max'] as const;

export type CorpusBucket = 'updated' | 'unchanged' | 'contended' | 'failed';

export const corpusBucketStyle = {
	updated: statusBlockStyle.written,
	unchanged: statusBlockStyle.neutral,
	contended: statusBlockStyle.deferred,
	failed: statusBlockStyle.failed
} satisfies Record<CorpusBucket, StatusBlockStyle>;

export function corpusBucketOf(status: CorpusStatus): CorpusBucket {
	if (status === 'applied') return 'updated';
	if (status === 'corpus_changed') return 'contended';
	if (status === 'failed') return 'failed';
	return 'unchanged';
}

export function corpusCount(value: Row[string] | undefined): number | null {
	const found = numberOf(value);
	return found !== null && Number.isSafeInteger(found) && found >= 0 ? found : null;
}

/** Sum one count column over receipts; null when none of them reported it. */
export function sumCorpusCounts(runs: readonly Row[], column: string): number | null {
	const counts = runs.map((run) => corpusCount(run[column])).filter((count): count is number => count !== null);
	return counts.length === 0 ? null : counts.reduce((sum, count) => sum + count, 0);
}

export function parseCorpusRuns(rows: readonly Row[]) {
	const runs: Row[] = [];
	let ignored = 0;
	for (const row of rows) {
		const stamp = row.observed_at_utc;
		if (!isDay(row.date) || typeof stamp !== 'string' || !stamp.endsWith('Z') ||
			!Number.isFinite(Date.parse(stamp)) || stamp.slice(0, 10) !== row.date ||
			typeof row.run_id !== 'string' || row.run_id.length === 0 ||
			corpusCount(row.attempt) === null || Number(row.attempt) < 1 ||
			!Object.hasOwn(corpusOutcomeLabels, String(row.status)) ||
			!['read', 'partial', 'unknown', 'not_read'].includes(String(row.input_coverage)) ||
			!['scheduled', 'manual'].includes(String(row.trigger)) ||
			(row.fault_reason != null && !Object.hasOwn(corpusFaultLabels, String(row.fault_reason))) ||
			(row.rotation_month != null && (typeof row.rotation_month !== 'string' || !isDay(`${row.rotation_month}-01`))) ||
			(row.capacity_rows != null && corpusCount(row.capacity_rows) === 0) ||
			[row.rows_before, row.rows_after, row.stored_bytes, row.capacity_rows, row.month_target_rows, row.month_replaced_after,
				...Object.keys(corpusCountLabels).map((key) => row[key])]
				.some((value) => value != null && corpusCount(value) === null) ||
			corpusAgeColumns.some((key) => row[key] != null && !((numberOf(row[key]) ?? -1) >= 0))) {
			ignored++;
			continue;
		}
		runs.push(row);
	}
	runs.sort((a, b) => String(a.observed_at_utc).localeCompare(String(b.observed_at_utc)) ||
		String(a.run_id).localeCompare(String(b.run_id)) || Number(a.attempt) - Number(b.attempt));
	return { runs, ignored };
}

/** Return the next scheduled UTC harvest slot strictly after `clockMs`, or null when unconfigured. */
export function nextScheduledSlot(clockMs: number, slotsMin: readonly number[]): string | null {
	if (!Number.isFinite(clockMs) || slotsMin.length === 0) return null;
	const now = new Date(clockMs);
	const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
	const next = slotsMin.find((slot) => slot > minutes);
	const targetDate = new Date(Date.UTC(
		now.getUTCFullYear(),
		now.getUTCMonth(),
		now.getUTCDate() + (next === undefined ? 1 : 0)
	));
	const slotMin = next ?? slotsMin[0]!;
	const hh = String(Math.floor(slotMin / 60)).padStart(2, '0');
	const mm = String(slotMin % 60).padStart(2, '0');
	return `${dayMonth(targetDate.toISOString().slice(0, 10))} ${hh}:${mm} UTC`;
}

/** Human-readable stored byte size. */
export function formatStorageBytes(bytes: number | null): string {
	if (bytes === null) return 'Unknown';
	if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
	if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
	return `${bytes} B`;
}
