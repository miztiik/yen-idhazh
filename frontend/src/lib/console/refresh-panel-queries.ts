/** Reread only a panel's declared bounds, and publish complete answers together. */
import { readSession } from '../data/read-session';
import type { LedgerReach } from '../data/ledger-reach';
import { partialCoverage, type DateStamp, type LedgerName, type SliceResult } from '../data/slice-shapes';
import { coalesceLedgerQueries, type CoalescedAsk } from './coalesce-ledger-queries';
import type { PanelRefresh } from './panel-controls';

type DisplayedReading = SliceResult | LedgerReach | 'pending';

interface RefreshAsk<Id extends string> extends CoalescedAsk<Id> {
	readonly displayed?: DisplayedReading;
}

export function preservesPanelReading(answer: SliceResult, displayed: DisplayedReading | undefined, to: DateStamp): boolean {
	if (answer.state === 'missing' || answer.state === 'unreachable' || partialCoverage(answer.coverage)) return false;
	if (displayed === undefined || displayed === 'pending' || !('lostDays' in displayed)) return true;
	if (displayed.through !== null) {
		const through = displayed.through < to ? displayed.through : to;
		if (answer.through === null || answer.through < through || answer.first > displayed.first) return false;
	}
	const knownLosses = new Set(displayed.lostDays);
	return answer.lostDays.every((day) => knownLosses.has(day)) &&
		Object.entries(answer.setAside).every(([period, count]) => count <= (displayed.setAside[period] ?? 0));
}

export async function refreshPanelQueries<Id extends string>(
	target: readonly RefreshAsk<Id>[] | {
		readonly ledgers: readonly LedgerName[];
		plan(): Promise<readonly RefreshAsk<Id>[] | 'unchanged'>;
	},
	stillCurrent: () => boolean,
	publish: (answers: ReadonlyMap<Id, SliceResult>) => void | false
): Promise<PanelRefresh> {
	const session = readSession();
	const active = () => stillCurrent() && session === readSession();
	const ledgers = [...new Set('plan' in target ? target.ledgers : target.map(({ query }) => query.ledger))];
	if (!active() || ledgers.length === 0) return 'superseded';
	try {
		const { recheckPanelInputs } = await import('../data/ledger');
		if (!active()) return 'superseded';
		const available = await recheckPanelInputs(ledgers);
		if (!active()) return 'superseded';
		if (!available) return 'unavailable';
		const ledgerSessions = ledgers.map((ledger) => readSession(ledger));
		const current = () => active() && ledgers.every((ledger, index) => readSession(ledger) === ledgerSessions[index]);
		const asks = 'plan' in target ? await target.plan() : target;
		if (!current()) return 'superseded';
		if (asks === 'unchanged') return 'unchanged';
		if (asks.length === 0) return 'unavailable';
		const reads = coalesceLedgerQueries(asks, undefined, true);
		const settled = await Promise.all(asks.map(async ({ id }) => [id, await reads.get(id)!.promise] as const));
		if (!current()) return 'superseded';
		if (settled.some(([, answer], i) => !preservesPanelReading(answer, asks[i].displayed, asks[i].range.to))) {
			return 'unavailable';
		}
		return publish(new Map(settled)) === false ? 'unavailable' : 'refreshed';
	} catch (error) {
		if (!active()) return 'superseded';
		console.warn('[console] Panel refresh could not reread its ledger records.', ledgers, error);
		return 'unavailable';
	}
}
