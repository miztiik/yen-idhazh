/** Which cells were recorded, and which UTC days does the answer actually cover? */
import type { Row, SliceResult, LedgerReach } from '../../data/ledger';
import type { PanelIssue, PanelSource } from '../../data/slice-shapes';
import type { Range } from '../queries/window';
import { factsOf, recordsOf, readoutOf, type ReadoutFacts } from '../../charts/readout';
import { shortDate } from '../../format';
import { utcSpan } from '../window-coverage';

export type Answer = SliceResult | LedgerReach | 'pending';
export const numberOf = (value: Row[string] | undefined): number | null =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export const wordOf = (value: Row[string] | undefined, fallback = 'not recorded'): string =>
	typeof value === 'string' && value.length > 0 ? value : fallback;
export const rowsOf = (answer: Answer): Row[] => answer !== 'pending' && 'rows' in answer && answer.state === 'ok' ? answer.rows : [];
export const stateOf = (answer: Answer) => answer === 'pending' ? 'loading' as const : answer.state === 'ok' ? 'ready' as const : answer.state;
export function datesOf(range: Range): string[] {
	const found: string[] = [];
	for (let at = Date.parse(`${range.from}T00:00:00Z`); at <= Date.parse(`${range.to}T00:00:00Z`); at += 86_400_000) {
		found.push(new Date(at).toISOString().slice(0, 10));
	}
	return found;
}
/** The dates a read could not confirm, in words. */
export function coverageNotes(answer: Answer): string[] {
	if (answer === 'pending' || !('rows' in answer)) return [];
	const notes: string[] = [];
	for (const issue of answer.coverage?.issues ?? []) {
		notes.push(`${PANEL_SOURCE[issue.source]} unavailable for ${utcSpan({ start: issue.from, end: issue.to })}: ${ISSUE_REASON[issue.reason]}.`);
	}
	const tail = answer.coverage?.unknownTail;
	if (tail) notes.push(`${PANEL_SOURCE[tail.source]} could not confirm newer dates: ${ISSUE_REASON[tail.reason]}.`);
	return notes;
}
export function evidenceOf(answer: Answer, range: Range | null, { listLost = true } = {}): string[] {
	if (answer === 'pending' || !('rows' in answer) || range === null) return [];
	const notes = coverageNotes(answer);
	if (answer.state !== 'ok' && answer.state !== 'quiet') return notes;
	if (answer.through !== null && answer.through < range.to) notes.push(`The record stops on ${answer.through}; later days are not quiet days.`);
	if (listLost && answer.lostDays.length > 0) notes.push(`${answer.lostDays.length} days lost their record: ${answer.lostDays.join(', ')}.`);
	const missing = Object.values(answer.setAside).reduce((sum, count) => sum + count, 0);
	if (missing > 0) notes.push(`${missing} files were set aside unread; the counts may be short.`);
	return notes;
}

const PANEL_SOURCE: Record<PanelSource, string> = { staged: 'Site files', archive: 'Packed archive', live: 'Live snapshot' };
const ISSUE_REASON: Record<PanelIssue['reason'], string> = {
	'index-unavailable': 'the index could not be read',
	'watermark-unverified': 'packed coverage could not be verified',
	'day-unlisted': 'no index lists those dates',
	'bridge-limit': 'the dates are outside the recent archive window',
	'yearly-pack': 'the dates are held in a full-year file',
	budget: 'the files exceed the read limit',
	'file-missing': 'the file did not arrive',
	'file-unreadable': 'the file could not be read'
};

/** Unavailable marks include read failures without rewriting the index's lost-day evidence. */
export function unavailableDaysOf(answer: Answer, calendar: readonly string[]): string[] {
	if (answer === 'pending' || !('rows' in answer)) return [];
	const lost = new Set('lostDays' in answer ? answer.lostDays : []);
	const gaps = answer.coverage?.issues ?? [];
	return calendar.filter((day) => lost.has(day) || gaps.some(({ from, to }) => day >= from && day <= to));
}
export function readingRecords(rows: readonly { title: string; facts: readonly { label: string; value: string }[] }[]) {
	return recordsOf(rows.map((row) => factsOf(row.title, [...row.facts], 'not recorded')));
}
export function dayReadout(records: readonly ReadoutFacts[]) {
	return readoutOf({
		type: 'tileStrip', columns: records.map((record) => record.subject.replace(/\b\d{4}-\d{2}-\d{2}\b/g, shortDate)), series: [],
		events: { lines: records.map((record) => [
			{ label: 'UTC day', value: record.subject.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ?? record.subject, swatch: null },
			...record.facts.map((fact) => ({ label: fact.label, value: fact.value ?? record.notMeasured, swatch: null }))
		]) },
		notMeasured: 'not recorded', resting: 'last'
	});
}
