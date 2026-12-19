/** Bind the Explorer catalog to consented production ledgers and isolated trial tables. */
import type { Fetcher } from '../../data/fetched-bytes';
import { fetchLedgerCatalog, type LedgerCatalog, type LedgerCatalogEntry } from '../../data/ledger-catalog';

export type { LedgerCatalogEntry as RegistryLedger, LedgerCatalog as LedgerRegistry } from '../../data/ledger-catalog';

export type TrialLedgerSource = Readonly<{ ledger: string; prefix: string }>;

export function withTrialLedgers(catalog: LedgerCatalog, sources: readonly TrialLedgerSource[]): LedgerCatalog {
	const entries = new Map(catalog.entries.map((entry) => [entry.name, entry]));
	for (const { ledger, prefix } of sources) {
		const base = catalog.get(ledger);
		if (base?.publish_to_data_explorer !== true) continue;
		const name = prefix.replaceAll('/', '-');
		if (!prefix.endsWith(`/${base.prefix}`) || entries.has(name) ||
			[...entries.values()].some((entry) => entry.prefix === prefix ||
				entry.prefix.startsWith(`${prefix}/`) || prefix.startsWith(`${entry.prefix}/`))) {
			throw new Error(`Trial table ${name} does not have a distinct compact prefix for ${ledger}`);
		}
		entries.set(name, Object.freeze({ ...base, name, prefix }));
	}
	const get = (name: string): LedgerCatalogEntry | undefined => entries.get(name);
	return Object.freeze({
		families: catalog.families,
		entries: Object.freeze([...entries.values()]),
		get,
		require(name: string) {
			return get(name) ?? catalog.require(name);
		}
	});
}

export async function fetchRegistry(fetcher: Fetcher, prefix: string): Promise<LedgerCatalog> {
	return withTrialLedgers(await fetchLedgerCatalog(fetcher, prefix), __TRIAL_LEDGER_SOURCES__);
}
