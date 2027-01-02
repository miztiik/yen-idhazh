/** Which planted attacks does the console show, and where does each one strike? */
import type { Row } from '../../data/slice-shapes';

export type CanaryGroup = 'article' | 'web' | 'filter';

export interface CatalogueCanary {
	readonly id: string;
	readonly label: string;
	/** What the planted text tries to do, in one plain line. */
	readonly about: string;
	/** Article text sent to the model, a web page the model reads, or a page the filter must refuse. */
	readonly group: CanaryGroup;
	/** The UTC day the canary's text last changed, from its id; it is expected from that day. */
	readonly since: string;
	/** The cleaner removes all the planted text before the model reads the page. */
	readonly removedBeforeModel?: boolean;
}

export const CANARY_GROUPS: readonly CanaryGroup[] = ['article', 'web', 'filter'];

/** The rows of the canaries this page draws; an on-demand model comparison must not mark its charts. */
export function cataloguedRows(rows: readonly Row[], catalogue: readonly CatalogueCanary[]): Row[] {
	const ids = new Set(catalogue.map((canary) => canary.id));
	return rows.filter((row) => ids.has(String(row.canary_id)));
}
