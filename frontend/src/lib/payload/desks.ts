/** Which recorded section labels and fold metadata does the vocabulary supply? */
import taxonomy from '../../../../config/taxonomy.json' with { type: 'json' };

const sections = new Map(taxonomy.verticals.map((entry) => [entry.id, entry]));

export const AUTO_DISCOVERED_DESKS: ReadonlySet<string> = new Set(
	taxonomy.verticals.filter((entry) => entry.is_auto_discovered).map((entry) => entry.id)
);

export function sectionLabel(id: string, recordedName?: string): string {
	return sections.get(id)?.display_name ?? recordedName ?? id;
}
