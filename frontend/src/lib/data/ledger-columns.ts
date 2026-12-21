/** Which columns can the current question safely fetch before Run? */

import { columnsOf, createOwnedView, dropOwnedViews, explainMissedFile, planQuestion, preflight, quoteIdent, serial } from './ask-reader';
import type { PageKeeper } from './page-keeper';
import { LOG_PREFIX, storedLedgerName } from './slice-reader';
import type { Column, DateStamp, LedgerName } from './slice-shapes';

/** Price the whole selection before fetching even one ledger's column source. */
export function readColumns(
	keeper: PageKeeper,
	ledgers: readonly LedgerName[],
	from: DateStamp,
	to: DateStamp,
	maxFetchBytes: number,
	maxFiles: number,
	liveKeeper?: PageKeeper
): Promise<Column[]> {
	return serial(async () => {
		const planned = await planQuestion(keeper, ledgers, from, to, false, liveKeeper);
		if ('state' in planned) {
			keeper.warn(`${LOG_PREFIX} column rail: ${JSON.stringify(planned)}`);
			return [];
		}
		const refusal = preflight(planned.cost, maxFiles, maxFetchBytes);
		if (refusal !== null) {
			keeper.warn(`${LOG_PREFIX} column rail: ${JSON.stringify(refusal)}`);
			return [];
		}
		const columns: Column[] = [];
		for (const one of planned.ledgers) {
			if (one.emptySource.length === 0) continue;
			const source = one.emptySource[0]!;
			const sourceKeeper = source.tier === 'live' ? liveKeeper : keeper;
			if (sourceKeeper === undefined) continue;
			const files = [source.file];
			try {
				const holding = await sourceKeeper.hold(files);
				if ('failed' in holding) {
					sourceKeeper.warn(`${LOG_PREFIX} ${one.ledger}: ${explainMissedFile(files[holding.failed]!, holding.shortfall)}; no columns listed`);
					continue;
				}
				try {
					await dropOwnedViews(holding.engine);
					await createOwnedView(
						holding.engine, one.ledger, holding.names.map((name) => ({ name, window: null })), true,
						storedLedgerName(keeper.catalog, one.ledger)
					);
					columns.push(...columnsOf(await holding.engine.rows(`DESCRIBE ${quoteIdent(one.ledger)}`, [])).map((column) => ({ ...column, name: `${one.ledger}.${column.name}` })));
				} finally {
					await dropOwnedViews(holding.engine);
					await holding.done();
				}
			} catch (error) {
				sourceKeeper.warn(`${LOG_PREFIX} ${one.ledger}: the query engine could not describe its ${source.tier} file (${String(error)})`);
			}
		}
		return columns;
	});
}
