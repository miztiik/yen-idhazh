/** Which explicit query-door session owns the page's cached answers? */
import { configuredCatalog } from './configured-catalog';
import { hasLiveLedger } from './live-overlay';
import type { LedgerName } from './slice-shapes';

let session = Symbol('ledger read session');
let liveSession = Symbol('live ledger read session');

export function readSession(ledger?: LedgerName): symbol {
	return ledger !== undefined && hasLiveLedger(configuredCatalog, ledger) ? liveSession : session;
}

export function renewLiveReadSession(): void {
	liveSession = Symbol('live ledger read session');
}

export function renewReadSession(): void {
	session = Symbol('ledger read session');
	renewLiveReadSession();
}
