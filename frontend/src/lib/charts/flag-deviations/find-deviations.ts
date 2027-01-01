/** Which readings sit far from the mean of the readings before them? */
import { deviation, mean } from 'd3-array';
import type { DeviationSide } from './draw-mark';

export interface Baseline {
	/** Which side of the earlier mean a flagged reading sits on; null when not flagged. */
	readonly side: DeviationSide | null;
	/** Distance in sample standard deviations; null when the earlier readings never varied. */
	readonly z: number | null;
	readonly mean: number;
	readonly stddev: number;
	readonly priorCount: number;
}

export interface DeviationRules {
	readonly history: number;
	readonly minimum: number;
	readonly multiplier: number;
}

/** A sample spread needs whole counts of at least two readings, and the minimum must fit the history. */
export function deviationRulesHold(history: number, minimum: number, multiplier: number): boolean {
	return Number.isSafeInteger(history) && Number.isSafeInteger(minimum) && minimum >= 2 && minimum <= history &&
		Number.isFinite(multiplier) && multiplier > 0;
}

/** Each reading against up to `history` earlier ones; a null is a gap, neither compared nor counted. */
export function findDeviations(values: readonly (number | null)[], rules: DeviationRules): (Baseline | null)[] {
	const earlier: number[] = [];
	return values.map((value) => {
		if (value === null) return null;
		const history = earlier.slice(-rules.history);
		earlier.push(value);
		if (history.length < rules.minimum) return null;
		const centre = mean(history)!;
		const spread = deviation(history)!;
		return {
			side: Math.abs(value - centre) <= rules.multiplier * spread ? null : value > centre ? 'high' : 'low',
			z: spread > 0 ? (value - centre) / spread : null,
			mean: centre, stddev: spread, priorCount: history.length
		};
	});
}
