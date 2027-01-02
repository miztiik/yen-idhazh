/** Which colour does each ledger take, so one ledger looks the same in both ledger charts? */
import { SEGMENT_PALETTE, type ChartToken } from '../../charts/theme';

/**
 * A ledger among the `largest` keeps its size-rank colour; the others take the free colours in list
 * order. Both lists hold at most one entry per colour.
 */
export function ledgerColours(list: readonly string[], largest: readonly string[]): Map<string, ChartToken> {
	const taken = new Set(list.map((label) => largest.indexOf(label)));
	const free = SEGMENT_PALETTE.filter((_, at) => !taken.has(at));
	return new Map(list.map((label) => {
		const at = largest.indexOf(label);
		return [label, at >= 0 ? SEGMENT_PALETTE[at]! : free.shift()!];
	}));
}
