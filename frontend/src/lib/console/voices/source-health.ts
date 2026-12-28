/** Which sources are not supplying articles, and why? */
import type { SourceHealthView, SourceHealthRow } from '../../server/payload';

const AVAILABILITY = [
	['answering', 'Answering'], ['failing', 'Failed last read'], ['resting', 'Resting'], ['never_asked', 'Never read'], ['unavailable', 'Unknown']
] as const;
const ORDER: Record<string, number> = { retired: 3, unavailable: 2, never_asked: 2, resting: 1, failing: 0 };
export function sourceHealth(view: SourceHealthView | null, cap: number) {
	if (view === null) return null;
	const reason = (row: SourceHealthRow) => row.retired ? 'retired' : row.availability !== 'answering' ? row.availability : null;
	const held = view.sources.filter((row) => reason(row) !== null).sort((a, b) => ORDER[reason(b)!] - ORDER[reason(a)!] || a.source_id.localeCompare(b.source_id));
	const named = held.slice(0, cap).map((row) => ({
		title: row.title, state: row.retired ? 'retired' : AVAILABILITY.find(([id]) => id === row.availability)![1].toLowerCase()
	}));
	const availability = AVAILABILITY.map(([id, label]) => ({ id, label, count: view.sources.filter((row) => row.availability === id).length })).filter(fact => fact.id !== 'unavailable' || fact.count > 0);
	return {
		view, named, availability,
		withheld: held.filter((row) => row.availability !== 'unavailable' || row.retired).length,
		hidden: Math.max(0, held.length - cap), retired: view.sources.filter((row) => row.retired).length
	};
}
