/** Which verdict of DuckDB's applies to one plotted token total, without recalculating it. */
import type { Baseline } from '../../charts/flag-deviations/find-deviations';
import type { RunTokenWork } from '../../charts/machine';
import type { TokenAssessment, TokenHistory } from '../queries/token-deviations';

/** Why the query declines to compare a total; any other reason breaks the contract. */
const UNCOMPARED: ReadonlySet<string> = new Set([
	'incomplete-history', 'no-reading', 'day-open', 'settings-unavailable', 'change-day',
	'unknown-setup', 'insufficient-history', 'baseline-unavailable'
]);

export function tokenAssessmentKey(date: string, runId: string, trace: TokenAssessment['trace']): string {
	return JSON.stringify([date, runId, trace]);
}

export function tokenBaseline(
	run: RunTokenWork, trace: TokenAssessment['trace'], history: TokenHistory | null,
	readings: ReadonlyMap<string, TokenAssessment>
): Baseline | null {
	const value = run.total[trace];
	if (value === null || history === null || history.state !== 'ok' || history.incomplete) return null;
	const row = readings.get(tokenAssessmentKey(run.date, run.runId, trace));
	// A verdict counted over different articles from the plotted total does not describe it.
	if (row === undefined || row.value !== value || row.measured !== run.measured || row.recorded !== run.recorded) return null;
	if (row.reason !== null) {
		if (!UNCOMPARED.has(row.reason)) throw new Error(`Unknown token assessment reason: ${row.reason}`);
		return null;
	}
	if (row.warning === null || row.priorCount === null || row.priorMean === null || row.priorStddev === null) {
		throw new Error('An assessed token reading has no baseline.');
	}
	return {
		side: row.warning ? (value > row.priorMean ? 'high' : 'low') : null,
		z: row.priorStddev > 0 ? (value - row.priorMean) / row.priorStddev : null,
		mean: row.priorMean, stddev: row.priorStddev, priorCount: row.priorCount
	};
}
