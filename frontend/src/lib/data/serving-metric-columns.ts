/** Normalize old Task Performance files before either query door exposes their columns. */
import {
	LEGACY_SERVING_COLUMNS,
	SERVING_SERIES
} from '../../../../packages/common-contracts/src/serving-series.ts';

export { SERVING_SERIES };
export const SERVING_COLUMN_NAMES: ReadonlySet<string> = new Set(Object.values(SERVING_SERIES));

export function nativeServingColumns(
	source: string,
	present: ReadonlySet<string>
): { source: string; columns: ReadonlySet<string> } {
	const excluded: string[] = [];
	const aliases: string[] = [];
	const columns = new Set(present);
	for (const [older, native] of Object.entries(LEGACY_SERVING_COLUMNS)) {
		if (!present.has(older)) continue;
		const oldColumn = `"${older}"`;
		const nativeColumn = `"${native}"`;
		excluded.push(oldColumn);
		columns.delete(older);
		if (present.has(native)) {
			excluded.push(nativeColumn);
			aliases.push(`coalesce(${nativeColumn}, ${oldColumn}) AS ${nativeColumn}`);
		} else {
			aliases.push(`${oldColumn} AS ${nativeColumn}`);
		}
		columns.add(native);
	}
	return aliases.length === 0 ? { source, columns: present } : {
		source: `(SELECT * EXCLUDE (${excluded.join(', ')}), ${aliases.join(', ')} FROM ${source})`,
		columns
	};
}
