/** Fetch the registry and apply reader-specific choices to its shared validation. */
import type { Fetcher } from './fetched-bytes';
import {
	parseLedgerCatalog,
	type LedgerCatalog,
	type LedgerCatalogEntry
} from '../../../../packages/common-contracts/src/ledger-catalog.ts';

export {
	LEDGER_CONFIG_FIELDS,
	LEDGER_ENTRY_FIELDS,
	LEDGER_FAMILY_FIELDS,
	LEDGER_GRAINS,
	LEDGER_LIFECYCLE_STATUSES,
	LEDGER_SEGMENT_PATTERN,
	parseLedgerCatalog
} from '../../../../packages/common-contracts/src/ledger-catalog.ts';
export type {
	LedgerCatalog,
	LedgerCatalogEntry,
	LedgerCatalogFamily
} from '../../../../packages/common-contracts/src/ledger-catalog.ts';

export async function fetchLedgerCatalog(fetcher: Fetcher, prefix: string): Promise<LedgerCatalog> {
	const response = await fetcher(`${prefix.replace(/\/+$/, '')}/config/ledgers.json`, { cache: 'no-store' });
	if (!response.ok) throw new Error(`config/ledgers.json did not arrive (${response.status})`);
	return parseLedgerCatalog(await response.json());
}

/** Remove unavailable consent choices without treating a public registry as an access control. */
export function consentedSelection(catalog: LedgerCatalog, selected: readonly string[]): { names: string[]; notice: string | null } {
	const names = selected.filter((name) => catalog.get(name)?.publish_to_data_explorer === true);
	const removed = selected.filter((name) => !names.includes(name));
	return { names, notice: removed.length === 0 ? null : `Removed ledgers not enabled for the Data explorer: ${removed.join(', ')}.` };
}

export function offersExample(catalog: LedgerCatalog, example: { ledgers: readonly string[] }): boolean {
	return example.ledgers.every((name) => catalog.get(name)?.publish_to_data_explorer === true);
}
