/** Draw request-outcome counts without expanding grouped counts into individual requests. */
import { SEGMENT_PALETTE } from '../../../charts/theme';
import type { summarizeArticleRequests } from './request-evidence';
import type { TrendPart } from './trend';

export function requestOutcomeTrend(summaries: readonly ReturnType<typeof summarizeArticleRequests>[], limit: number): TrendPart[] {
	const failures = new Map<string, number>();
	for (const row of summaries) for (const [reason, count] of row.failures) failures.set(reason, (failures.get(reason) ?? 0) + count);
	const leaders = [...failures].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, limit);
	const parts: TrendPart[] = [
		{ label: 'Responses without a request failure', token: '--chart-measure', values: summaries.map((row) => row.total === null ? null : row.succeeded) },
		...leaders.map(([label], index): TrendPart => ({
			label, token: label.startsWith('HTTP 403:') ? '--chart-run-failed'
				: label.startsWith('HTTP 429:') ? '--operation-deferred' : SEGMENT_PALETTE[index % SEGMENT_PALETTE.length],
			values: summaries.map((row) => row.total === null ? null : row.failures.get(label) ?? 0)
		}))
	];
	const other = summaries.map((row) => row.total === null ? null
		: row.failed - leaders.reduce((sum, [reason]) => sum + (row.failures.get(reason) ?? 0), 0));
	if (other.some((value) => value !== null && value > 0)) parts.push({ label: 'Other request failures', token: '--chart-axis', values: other });
	parts.push({ label: 'Outcome not recorded', token: '--chart-8', values: summaries.map((row) => row.unclassified) });
	return parts;
}
