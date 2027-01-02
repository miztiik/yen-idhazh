/** On which days did a ledger grow unusually fast or slowly for itself? */
import type { DeviationSide } from '../../charts/flag-deviations/draw-mark';

export interface LedgerDeviation {
	readonly side: DeviationSide;
	/** Percent growth over the reading before. */
	readonly change: number;
	readonly mean: number;
	readonly sd: number;
}

/**
 * Marks a day whose growth is more than `multiplier` sample standard deviations from the mean
 * daily growth of the readings shown. Fewer than `minimumChanges` daily changes mark nothing.
 */
export function ledgerDeviations(
	bytes: readonly (number | null)[],
	multiplier: number,
	minimumChanges: number
): (LedgerDeviation | null)[] {
	let prior: number | null = null;
	const changes = bytes.map((value) => {
		const change = value === null || prior === null || prior === 0 ? null : ((value - prior) / prior) * 100;
		if (value !== null) prior = value;
		return change;
	});
	const read = changes.filter((change) => change !== null);
	if (read.length < minimumChanges) return changes.map(() => null);
	const mean = read.reduce((sum, change) => sum + change, 0) / read.length;
	const sd = Math.sqrt(read.reduce((sum, change) => sum + (change - mean) ** 2, 0) / (read.length - 1));
	// The small margin keeps rounding noise on an even series from marking it.
	return changes.map((change) => change === null || Math.abs(change - mean) <= multiplier * sd + 1e-9 ? null
		: { side: change > mean ? 'high' : 'low', change, mean, sd });
}
