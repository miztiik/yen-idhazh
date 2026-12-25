/** Which sources are not supplying articles, and what did their complete-day offers yield? */
import type { SourceHealthView, SourceHealthRow } from '../../server/payload';
import { rankedList } from '../../charts/d3/rankedList';

const AVAILABILITY = [
	['answering', 'answering with articles', 'nothing'],
	['failing', 'its last read failed', 'the digest is short of what it carries until it answers again'],
	['resting', 'resting after repeated failures', 'nothing it carries reaches the digest until the run asks it again'],
	['never_asked', 'unread in this record', 'nothing from it is reaching the digest'],
	['unavailable', 'its saved history does not settle its state', 'nothing is withheld on this account']
] as const;
const ORDER: Record<string, number> = { retired: 3, unavailable: 2, never_asked: 2, resting: 1, failing: 0 };
export function sourceHealth(view: SourceHealthView | null, cap: number) {
	if (view === null) return null;
	const reason = (row: SourceHealthRow) => row.retired ? 'retired' : row.availability !== 'answering' ? row.availability : null;
	const held = view.sources.filter((row) => reason(row) !== null).sort((a, b) => ORDER[reason(b)!] - ORDER[reason(a)!] || a.source_id.localeCompare(b.source_id));
	const notes = held.slice(0, cap).map((row) => ({
		...row, withheld: row.retired ? 'no run asks this address again until its configured address changes' : AVAILABILITY.find(([id]) => id === reason(row))?.[2] ?? 'nothing it carries reaches the digest'
	}));
	const availability = AVAILABILITY.map(([id, label, withheld]) => ({ id, label, withheld, count: view.sources.filter((row) => row.availability === id).length })).filter(fact => fact.id !== 'unavailable' || fact.count > 0);
	const yields = view.sources.filter((row) => row.opportunities > 0);
	const geometry = rankedList(yields.map((row) => ({
		label: row.source_id, value: view.yield_readable ? row.publications / row.opportunities : row.publications,
		context: `${row.publications} published of ${row.opportunities} offered; ${row.source_failures} source-owned failures`,
		status: view.yield_readable ? undefined : `Counts only: ${view.complete_dates} of ${view.min_complete_days} complete days`
	})), { max: cap });
	if (geometry && view.yield_readable) for (const row of geometry.rows) row.row.value = `${Math.round(row.value * 100)}%`;
	return {
		view, notes, geometry, availability,
		totals: view.sources.reduce((all, row) => ({ offered: all.offered + row.opportunities, published: all.published + row.publications, failures: all.failures + row.source_failures }), { offered: 0, published: 0, failures: 0 }),
		withheld: held.filter((row) => row.availability !== 'unavailable' || row.retired).length,
		hidden: Math.max(0, held.length - cap), retired: view.sources.filter((row) => row.retired).length,
		headline: view.sources.length === 0 ? 'This run published an empty source census.' : view.headline_sentence,
		maxText: geometry ? view.yield_readable ? `${Math.round(geometry.max * 100)}% published out of offered` : `${geometry.max} publications` : ''
	};
}
