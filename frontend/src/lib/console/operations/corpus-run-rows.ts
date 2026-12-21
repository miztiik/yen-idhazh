/** Which harvest receipts confirm stored articles and replacements in a named UTC month? */
import { statusBlockStyle, type StatusBlockStyle } from '../../charts/d3/status-block-style';
import type { TimeWindow } from '../../charts/viewport';
import { isDay, type Row } from '../../data/slice-shapes';
import { dayMonth, MONTHS } from '../../format';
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
				.some((value) => value != null && corpusCount(value) === null)) {
			ignored++;
			continue;
		}
		runs.push(row);
	}
	runs.sort((a, b) => String(a.observed_at_utc).localeCompare(String(b.observed_at_utc)) ||
		String(a.run_id).localeCompare(String(b.run_id)) || Number(a.attempt) - Number(b.attempt));
	return { runs, ignored };
}

export function corpusProgress(runs: readonly Row[], viewport: TimeWindow) {
	const available = runs.filter((run) => String(run.date) <= viewport.end);
	const visible = available.filter((run) => String(run.date) >= viewport.start);
	const latest = visible.at(-1) ?? null;
	const stored = available.findLast((run) => corpusCount(run.rows_after) !== null) ?? null;
	const month = viewport.end.slice(0, 7);
	const monthly = available.filter((run) => run.rotation_month === month &&
		corpusCount(run.month_replaced_after) !== null && corpusCount(run.month_target_rows) !== null);
	const progress = monthly.reduce<Row | null>((best, run) => best === null ||
		Number(run.month_replaced_after) >= Number(best.month_replaced_after) ? run : best, null);
	const previousMonth = available.findLast((run) => typeof run.rotation_month === 'string' &&
		run.rotation_month < month && corpusCount(run.month_replaced_after) !== null &&
		corpusCount(run.month_target_rows) !== null) ?? null;
	const previous = available.filter((run) => previousMonth !== null && run.rotation_month === previousMonth.rotation_month &&
		corpusCount(run.month_replaced_after) !== null && corpusCount(run.month_target_rows) !== null)
		.reduce<Row | null>((best, run) => best === null ||
			Number(run.month_replaced_after) >= Number(best.month_replaced_after) ? run : best, null);
	return { latest, stored, month, progress, previous, visible: [...visible].reverse() };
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

/** Format the 1st of the following UTC month at 00:00 UTC. */
export function nextMonthReset(ym: string): string {
	const [year, month] = ym.split('-').map(Number);
	if (!year || !month) return '';
	const next = new Date(Date.UTC(year, month, 1));
	return `${dayMonth(next.toISOString().slice(0, 10))} 00:00 UTC`;
}

/** Short UTC month-year heading like "Dec 2026". */
export function monthNameUtc(ym: string): string {
	const [year, month] = ym.split('-').map(Number);
	if (!year || !month || month < 1 || month > 12) return ym;
	return `${MONTHS[month - 1]!.slice(0, 3)} ${year}`;
}

/** Human-readable stored byte size. */
export function formatStorageBytes(bytes: number | null): string {
	if (bytes === null) return 'Unknown';
	if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
	if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
	return `${bytes} B`;
}
